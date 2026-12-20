import { LIMITS } from '../core/config.js?v=1.3.12';
import { matchesFilter, nowSeconds } from '../core/utils.js?v=1.3.12';
import { verifyEvent, validEventShape, eventSizeLimit, isPublicList } from '../core/crypto.js?v=1.3.12';

const encoder = new TextEncoder();
/** A refusal applies to this operation, not to every kind on this relay. */
export function isRelayRefusal(reason) {
  if (typeof reason !== 'string') return false;
  const text = reason.slice(0, 2048).trim();
  return /^(blocked|restricted|auth-required|payment-required|pow|invalid|unsupported|mute|rate-limited):/i.test(text)
    || /\b(?:event[ -]+)?kinds?\b.{0,96}\b(?:not[ -]+(?:allowed|supported|accepted|permitted|allowlisted)|disallowed|unsupported|forbidden|disabled)\b/i.test(text)
    || /\b(?:unsupported|disallowed|forbidden)[ -]+(?:event[ -]+)?kinds?\b/i.test(text)
    || /\b(?:authentication|auth|payment|registration)\s+(?:is\s+)?required\b/i.test(text);
}
export class RelayError extends Error {
  constructor(message, relay, partial = [], { ignored = false } = {}) {
    super(message); this.name = 'RelayError'; this.relay = relay; this.partial = partial;
    this.ignored = ignored; this.retryable = !ignored;
  }
}
export function cooldownFor(reason, failures = 1, random = Math.random) {
  if (/^(blocked|restricted|auth-required|pow|invalid|unsupported):/i.test(reason)) return 3600000;
  const floor = /^rate-limited:/i.test(reason) ? 60000 : 5000;
  return Math.min(3600000, floor * 2 ** Math.min(Math.max(failures - 1, 0), 8)) + Math.floor(random() * 2500);
}

/** One lazy connection per relay, one bounded request at a time, no automatic retries. */
export class RelayConnection {
  constructor(url, storage, { socketFactory = url => new WebSocket(url), verify = verifyEvent, gap = 1200, timeout = LIMITS.requestTimeout } = {}) {
    this.url = url; this.storage = storage; this.socketFactory = socketFactory; this.verify = verify;
    this.gap = gap; this.timeout = timeout; this.socket = null; this.connecting = null;
    this.queue = Promise.resolve(); this.queued = 0; this.lastSent = 0; this.sequence = 0; this.epoch = 0;
    // Per-connection budget, shared across tabs and clicks. At most three
    // intervals of credit, and only for explicit feed reads. No extra sockets.
    this.feedDue = 0; this.lastFast = false;
    this.cancelConnect = null; this.wakeDelay = null; this.cancelVerification = null;
    this.pending = new Map(); this.idleTimer = null; this.challenge = null;
    this.health = { until: 0, failures: 0, reason: '' };
    this.stats = { connections: 0, requests: 0, closes: 0, publishes: 0, events: 0, invalid: 0, sentBytes: 0, receivedBytes: 0 };
    this.ready = storage.get(`health:${url}`).then(h => {
      if (!h || !Number.isFinite(h.until) || !Number.isFinite(h.failures) || typeof h.reason !== 'string') return;
      // Older versions applied an hour-long global ban after a kind refusal.
      // Keep transport/rate-limit cooldowns, but discard that obsolete ban.
      if (isRelayRefusal(h.reason) && !/^rate-limited:/i.test(h.reason) && h.ignored !== false) {
        return storage.delete(`health:${url}`);
      }
      this.health = {...h, ignored: h.ignored === true || /^rate-limited:/i.test(h.reason)};
    }).catch(() => {});
  }
  async penalize(reason, ignored = false) {
    this.health = { failures: this.health.failures + 1, reason, until: Date.now() + cooldownFor(reason, this.health.failures + 1), ignored };
    this.wakeDelay?.();
    try { await this.storage.set(`health:${this.url}`, this.health, 86400000); } catch { /* Cooldown still applies in this connection. */ }
  }
  async succeeded() {
    // Do not touch storage on the normal path, or erase a different tab's cooldown.
    if (!this.health.failures && !this.health.until && !this.health.reason) return;
    this.health = { until: 0, failures: 0, reason: '' };
    try { await this.storage.delete(`health:${this.url}`); } catch {}
  }
  checkCooldown({write = false} = {}) {
    // A locally deferred EVENT was never refused by this destination. Keep
    // it in the manual outbox, even if a previous read hit a rate limit.
    const remaining = this.health.until - Date.now();
    if (remaining > 0) throw new RelayError(`${this.health.reason}（${Math.ceil(remaining / 1000)}秒休止中）`,
      this.url, [], {ignored: !write && this.health.ignored === true});
  }
  nextSend(fast, gap) {
    const earliest=this.lastSent+gap;
    if(!fast || !this.lastFast || gap!==this.lastGap)return earliest;
    return Math.max(this.lastSent+Math.min(200,gap),this.feedDue-3*gap);
  }
  enqueue(task, { fast = false, gap = this.gap, write = false } = {}) {
    if (this.queued >= 30) return Promise.reject(new RelayError('通信待ちが多いため、この操作を中断しました', this.url));
    clearTimeout(this.idleTimer);
    this.queued++; const epoch = this.epoch;
    const run = this.queue.then(async () => {
      await this.ready;
      if (epoch !== this.epoch) throw new RelayError('error: 接続を終了しました', this.url);
      this.checkCooldown({write});
      const delay = this.nextSend(fast,gap) - Date.now();
      if (delay > 0) {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, delay);
          this.wakeDelay = () => { clearTimeout(timer); resolve(); };
        });
        this.wakeDelay = null;
        this.checkCooldown({write});
      }
      if (epoch !== this.epoch) throw new RelayError('error: 接続を終了しました', this.url);
      return task();
    });
    this.queue = run.catch(() => {}).finally(() => { this.queued--; this.armIdle(); });
    return run;
  }
  async connect() {
    clearTimeout(this.idleTimer);
    if (this.socket?.readyState === 1) return;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise((resolve, reject) => {
      let settled = false, socket;
      const fail = reason => {
        if (!settled) { settled = true; clearTimeout(timer); reject(reason instanceof RelayError ? reason : new RelayError(reason, this.url)); }
      };
      const timer = setTimeout(() => { fail('error: 接続タイムアウト'); socket?.close(); }, LIMITS.connectionTimeout);
      this.cancelConnect = () => { const error = new RelayError('error: 接続を終了しました', this.url); error.cancelled = true; fail(error); };
      try { socket = this.socketFactory(this.url); this.socket = socket; this.challenge = null; } catch (e) { fail(e.message); return; }
      socket.onopen = () => { if (settled) { socket.close(); return; } settled = true; clearTimeout(timer); this.stats.connections++; resolve(); };
      socket.onmessage = event => { if (this.socket === socket) this.onMessage(event.data); };
      socket.onerror = () => fail('error: 接続できません');
      socket.onclose = () => {
        fail('error: 接続が閉じられました');
        if (this.socket !== socket) return;
        clearTimeout(this.idleTimer); this.socket = null; this.challenge = null;
        for (const p of [...this.pending.values()]) p.fail('error: 接続が切れました');
      };
    }).catch(async error => { if (!error.cancelled) await this.penalize(error.message); throw error; }).finally(() => { this.connecting = null; this.cancelConnect = null; });
    return this.connecting;
  }
  send(message, fast=false, gap=this.gap) {
    if (this.socket?.readyState !== 1) throw new RelayError('error: 接続されていません', this.url);
    const text = JSON.stringify(message); this.stats.sentBytes += encoder.encode(text).length;
    if (message[0] !== 'CLOSE') {
      this.lastSent = Date.now();
      // An intervening ordinary request must not refill the burst budget.
      this.feedDue = (gap===this.lastGap ? Math.max(this.feedDue,this.lastSent) : this.lastSent)+gap;
      this.lastGap = gap;
      this.lastFast = fast;
    }
    this.socket.send(text);
  }
  onMessage(raw) {
    if (typeof raw !== 'string') { this.stats.invalid++; return; }
    const bytes = raw.length > LIMITS.frameBytes ? raw.length : encoder.encode(raw).length;
    if (bytes > LIMITS.frameBytes) {
      this.stats.invalid++;
      for (const p of [...this.pending.values()]) p.fail('restricted: 応答が受信サイズ上限を超えました。空の一覧としては扱いません');
      return;
    }
    this.stats.receivedBytes += bytes;
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(msg)) return;
    if (msg[0] === 'AUTH' && typeof msg[1] === 'string' && msg[1].length < 4096) { this.challenge = msg[1]; return; }
    if (msg[0] === 'NOTICE') {
      // NOTICE has no subscription id. Each connection runs only one request,
      // so a narrowly recognized refusal can end it without a timeout/retry.
      if (isRelayRefusal(msg[1])) {
        const reason = msg[1].trim();
        // A relay can announce a rate limit immediately on preconnect or
        // between two requests. Other unsolicited notices carry no scope.
        if (!this.pending.size && /^rate-limited:/i.test(reason) && this.health.until <= Date.now())
          void this.penalize(reason.slice(0, 2048), true);
        for (const p of [...this.pending.values()]) p.fail(reason, {remote: true});
      }
      return;
    }
    if (typeof msg[1] !== 'string') return;
    const pending = this.pending.get(msg[1]);
    if (!pending) return;
    if (msg[0] === 'EVENT' && pending.event) pending.event(msg[2]);
    else if (msg[0] === 'EOSE' && pending.eose) pending.eose();
    else if (msg[0] === 'CLOSED' && pending.event) {
      const reason = typeof msg[2] === 'string' ? msg[2].trim() : '';
      pending.fail(reason || 'error: リレーが購読を終了しました', {remote: true, serverClosed: true});
    } else if (msg[0] === 'OK' && pending.ok && typeof msg[2] === 'boolean' && typeof msg[3] === 'string') pending.ok(msg[2], msg[3].trim());
  }
  verifyForPage(event, checks) {
    // Inputs came from JSON.parse and passed shape and filter checks. An ID
    // alone is never proof. Compare the full object (signature and extra
    // fields included) so a changed copy must pass all original checks.
    if (!checks || isPublicList(event)) return this.verify(event);
    const prior=checks.get(event.id);
    if (prior && JSON.stringify(prior.event)===JSON.stringify(event)) return prior.result;
    if (prior || checks.size>=LIMITS.maxPageLimit) return this.verify(event);
    const result=Promise.resolve(this.verify(event));
    checks.set(event.id,{event,result});
    // Only accepted, size-checked events can remain after verification.
    const discard=()=>checks.delete(event.id);
    result.then(valid=>{if(!valid)discard();},discard);
    return result;
  }
  query(filters, checks, {fast=false,gap=this.gap}={}) {
    return this.enqueue(async () => {
      await this.connect();
      this.checkCooldown();
      const health = this.health;
      return new Promise((resolve, reject) => {
        const id = `m${++this.sequence}`; const found = new Map(); let closed = false;
        let verification = Promise.resolve(), received = 0, verificationFailed = false, discarded = false;
        const maximum = Math.min(6000, Math.max(1, filters.reduce((n,f) => n + (f.limit || 30), 0)) * 2);
        const finish = async (error = null, {remote = false, serverClosed = false, cancelled = false} = {}) => {
          if (closed) return; closed = true; clearTimeout(timer); this.pending.delete(id);
          if (!serverClosed && this.socket?.readyState === 1) { try { this.send(['CLOSE', id]); this.stats.closes++; } catch {} }
          if (cancelled || (remote && isRelayRefusal(error))) {
            // Do not wait for expensive queued signature checks after refusal.
            discarded = true;
            if (!cancelled && /^rate-limited:/i.test(error)) await this.penalize(error, true);
            reject(new RelayError(error, this.url, [], {ignored: !cancelled})); return;
          }
          // EOSE removes the wire subscription, but a cancelled page must
          // also stop here before a late check can start a repair request.
          this.cancelVerification = () => { discarded = true; reject(new RelayError('error: 接続を終了しました', this.url)); };
          await verification;
          if (discarded) return;
          if (verificationFailed && !error) error = 'error: 署名検証を完了できませんでした';
          // Preserve a newer rate-limit NOTICE received after EOSE.
          if (this.health === health) {
            if (error) await this.penalize(error);
            else await this.succeeded();
          }
          if (discarded) return;
          this.cancelVerification = null;
          if (error) reject(new RelayError(error, this.url, [...found.values()]));
          else resolve([...found.values()]);
        };
        const timer = setTimeout(() => finish('error: EOSEタイムアウト'), this.timeout);
        this.pending.set(id, {
          fail: (reason, context) => void finish(reason, context), eose: () => void finish(),
          event: event => {
            if (closed) return;
            if (++received > maximum) { void finish('restricted: 応答件数の上限を超えました'); return; }
            if (isPublicList(event) && ((event.tags?.length > LIMITS.listTags) ||
                encoder.encode(JSON.stringify(event)).length > eventSizeLimit(event))) {
              void finish('restricted: 公開リストが受信サイズ上限を超えました。空の一覧としては扱いません'); return;
            }
            const exactReplacement = [0,3,10000,10002].includes(event?.kind) &&
              filters.some(f => f.kinds?.includes(event.kind) && f.authors?.includes(event.pubkey));
            if (!validEventShape(event) || event.created_at > nowSeconds() + 600) {
              this.stats.invalid++; if (exactReplacement) verificationFailed = true; return;
            }
            if (!filters.some(f => matchesFilter(event, f))) { this.stats.invalid++; return; }
            verification = verification.then(async () => {
              // Request-local deduplication saves repeated signature work; it
              // never persists fetched events or trusts an unverified copy.
              if (discarded || found.has(event.id)) return;
              try {
                const valid = await this.verifyForPage(event, checks);
                if (discarded) return;
                if (valid) {found.set(event.id, event); this.stats.events++;}
                else {this.stats.invalid++; if (exactReplacement) verificationFailed = true;}
              } catch {this.stats.invalid++; verificationFailed = true;}
            });
          }
        });
        try { this.send(['REQ', id, ...filters],fast,gap); this.stats.requests++; }
        catch (e) { void finish(e.message); }
      });
    },{fast,gap});
  }
  publish(event, auth = false) {
    const socket = this.socket;
    return this.enqueue(async () => {
      // A challenge belongs to one live connection. Check again after
      // waiting behind other requests. Never reconnect to send old AUTH.
      if (auth) {
        if (this.socket !== socket || socket?.readyState !== 1 || !this.challenge ||
            !event.tags.some(t => t[0] === 'challenge' && t[1] === this.challenge))
          throw new RelayError('認証チャレンジが変わりました。接続状況を再確認してください', this.url);
      } else await this.connect();
      this.checkCooldown({write: true});
      return new Promise((resolve, reject) => {
        let finished = false;
        const finish = async (success, reason, {remote = false, cancelled = false} = {}) => {
          if (finished) return; finished = true; clearTimeout(timer); this.pending.delete(event.id);
          if (success || /^duplicate:/i.test(reason)) { await this.succeeded(); resolve({ relay: this.url, accepted: true }); }
          else if (cancelled || (remote && isRelayRefusal(reason))) {
            if (!cancelled && /^rate-limited:/i.test(reason)) await this.penalize(reason, true);
            reject(new RelayError(reason, this.url, [], {ignored: !cancelled}));
          }
          else { await this.penalize(reason); reject(new RelayError(reason, this.url)); }
        };
        const timer = setTimeout(() => finish(false, 'error: OK応答タイムアウト'), LIMITS.publishTimeout);
        this.pending.set(event.id, { fail: (reason, context) => void finish(false, reason, context), ok: (success, reason) => void finish(success, reason, {remote: true}) });
        try { this.send([auth ? 'AUTH' : 'EVENT', event]); this.stats.publishes++; }
        catch (e) { void finish(false, e.message); }
      });
    }, {write: true});
  }
  armIdle() {
    clearTimeout(this.idleTimer);
    if (this.socket?.readyState === 1 && !this.queued && !this.pending.size)
      this.idleTimer = setTimeout(() => this.close(), LIMITS.idleTimeout);
  }
  close() {
    clearTimeout(this.idleTimer); this.epoch++; this.cancelConnect?.(); this.wakeDelay?.();
    this.cancelVerification?.(); this.cancelVerification = null;
    for (const p of [...this.pending.values()]) p.fail('error: 接続を終了しました', {cancelled: true});
    const socket = this.socket; this.socket = null; this.challenge = null; socket?.close();
  }
  snapshot() { return { relay: this.url, connected: this.socket?.readyState === 1, queued: this.queued, ...this.stats, ...this.health, authRequired: !!this.challenge }; }
}
