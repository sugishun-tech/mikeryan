import { RelayConnection } from './relay.js?v=1.3.12';
import { LIMITS } from '../core/config.js?v=1.3.12';
import { isHex, canonicalFilters, chunks, normalizeRelay, sortEvents, stableJSON, unique } from '../core/utils.js?v=1.3.12';
import { missingProfileFilters, missingReplacementFilters } from './profile-batch.js?v=1.3.12';
import { readPage } from './page.js?v=1.3.12';
import { verifyEvent } from '../core/crypto.js?v=1.3.12';

export class RelayPool {
  constructor(storage, options = {}) { this.storage = storage; this.options = options; this.connections = new Map(); this.inflight = new Map(); this.coalesced = 0; this.epoch = 0; }
  connection(url, gap = 1200) {
    if (!this.connections.has(url)) this.connections.set(url, new RelayConnection(url, this.storage, { ...this.options, gap }));
    const conn = this.connections.get(url); conn.gap = Math.max(gap, this.options.gap ?? 0); return conn;
  }
  urls(relays) { const urls = unique(relays.map(normalizeRelay).filter(Boolean)); if (!urls.length || urls.length > LIMITS.relays) throw new Error('リレー設定が不正です'); return urls; }
  async preconnect({relays,gap}) {
    // A manual query arriving during the handshake shares connect(). No REQ,
    // subscription, auth response, or reconnect timer is created here.
    await Promise.all(this.urls(relays).map(async url=>{
      const conn=this.connections.get(url) ?? this.connection(url,gap);
      const epoch=conn.epoch;
      await conn.ready;
      if(conn.epoch!==epoch || conn.queued || conn.connecting || conn.socket?.readyState===1 ||
         conn.health.until>Date.now())return;
      try { await conn.connect(); }
      catch { /* Connection failures already appear in relay diagnostics. */ }
      finally { if(conn.epoch===epoch && !conn.queued)conn.armIdle(); }
    }));
  }
  async query({ relays, filters, gap = 1200, profileBatch = false, page = false, fastFeed = false, muteFor = null }) {
    const urls = this.urls(relays), normalized = canonicalFilters(filters);
    if (!normalized.length) return { events: [], complete: true, errors: [] };
    if (normalized.length > 400) throw new Error('一度の問い合わせが大きすぎます。フォロー数を減らすか、個別のプロフィールを開いてください');
    for (const f of normalized) {
      if (!Number.isInteger(f.limit) || f.limit < 1 || f.limit > LIMITS.maxPageLimit) throw new Error('取得上限が不正です');
      if (Object.values(f).some(v => Array.isArray(v) && !v.length)) throw new Error('空の検索条件は利用できません');
    }
    if(muteFor!=null && (!page || !isHex(muteFor) || normalized.length!==1 || urls.length!==1 ||
      !normalized[0].kinds?.length || normalized[0].kinds.some(k=>![1,6,7,16].includes(k))))
      throw new Error('投稿と公開ミュートの同時取得条件が不正です');
    const pace={fast:fastFeed===true && (page || profileBatch),gap:Math.max(gap,this.options.gap??0)};
    const key = `query:${stableJSON([urls, normalized, profileBatch, page, muteFor])}`;
    if (this.inflight.has(key)) { this.coalesced++; return this.inflight.get(key); }
    const task = (async () => {
      const events = [], errors = [], ignored = [], sources = [];
      let mutes;
      // One short-lived verification table for this page request, including
      // parallel peers and boundary repairs. It never outlives the query.
      const checks = page || profileBatch ? new Map() : null;
      let completed = 0;
      // Every relay finishes independently. The fastest relay cannot truncate the others.
      await Promise.all(urls.map(async url => {
        const receivedEvents = [], receivedSources = [];
        for (const group of chunks(normalized, page ? 1 : LIMITS.filters)) {
          try {
            const connection = this.connection(url, gap);
            if (page) {
              const result = await readPage(connection, group[0], checks, pace, muteFor);
              if(muteFor)mutes=result.mutes;
              receivedEvents.push(...result.events); receivedSources.push({relay: url, ...result.source});
              continue;
            }
            const received = await connection.query(group, checks, pace);
            receivedEvents.push(...received);
            if (profileBatch) {
              // Bounded repair stages, per relay: a different relay cannot
              // hide missing identities here. Any refusal stops these repairs.
              for (const repair of chunks(missingProfileFilters(group, received), LIMITS.filters)) {
                const repaired = await connection.query(repair, checks, pace);
                receivedEvents.push(...repaired);
                // Some relays apply a subscription-wide cap or process only
                // the first filter. Isolate still-missing exact replacements.
                for (const single of missingReplacementFilters(repair, repaired)) {
                  receivedEvents.push(...await connection.query([single], checks, pace));
                }
              }
              for (const single of missingReplacementFilters(group, received, {excludeProfiles: true})) {
                receivedEvents.push(...await connection.query([single], checks, pace));
              }
            }
          }
          catch (e) {
            if (e.ignored) {
              // Coverage from an unfinished relay cannot establish a page
              // boundary. No repair, batch, or resend follows its refusal.
              if (!page) events.push(...receivedEvents);
              ignored.push({relay: url, reason: e.message});
            } else {
              events.push(...receivedEvents, ...(e.partial ?? []));
              errors.push({relay: url, reason: e.message});
            }
            return;
          }
        }
        completed++; events.push(...receivedEvents); sources.push(...receivedSources);
      }));
      // A single successful page is already sorted and unique in readPage.
      const ordered = page && sources.length===1 && !errors.length ? events : sortEvents(events);
      const result = { events: ordered, complete: errors.length === 0 && completed > 0, errors,
        ...(ignored.length ? {ignored} : {}), ...(mutes?{mutes}:{}), ...(page ? {sources, orderedUnique:true} : {}) };
      return result;
    })();
    this.inflight.set(key, task);
    try { return await task; } finally { if (this.inflight.get(key) === task) this.inflight.delete(key); }
  }
  async publish({ relays, event, gap = 1200 }) {
    // Capture both destinations and bytes before the first async check.
    // The local fallback shares references with the caller, unlike postMessage.
    const urls = this.urls(relays), epoch = this.epoch;
    event = structuredClone(event);
    if (!(await verifyEvent(event))) throw new Error('署名またはイベントIDが不正です');
    if (epoch !== this.epoch) throw new Error('接続を終了したため送信を中止しました');
    const key = `publish:${event.id}:${stableJSON(urls)}`;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const task = (async () => {
      const results = await Promise.all(urls.map(async relay => {
        try { await this.connection(relay, gap).publish(event); return { relay, accepted: true }; }
        catch (e) { return { relay, accepted: false, reason: e.message, ...(e.ignored ? {ignored: true, retryable: false} : {retryable: true}) }; }
      }));
      return { results, accepted: results.filter(r => r.accepted).length, total: results.length };
    })();
    this.inflight.set(key, task);
    try { return await task; } finally { if (this.inflight.get(key) === task) this.inflight.delete(key); }
  }
  async authInfo({ relay }) {
    relay = this.urls([relay])[0]; const c = this.connections.get(relay);
    // Inspect only the socket that advertised a challenge. Reading the
    // diagnostic must not clear its idle timeout or open a new connection.
    c?.checkCooldown();
    return { relay, challenge: c?.socket?.readyState === 1 ? c.challenge : null };
  }
  async authenticate({ relay, event }) {
    relay = this.urls([relay])[0]; const c = this.connections.get(relay), socket = c?.socket;
    event = structuredClone(event);
    if (!c?.challenge || socket?.readyState !== 1 || event?.kind !== 22242 ||
        !await verifyEvent(event) || c.socket !== socket ||
        !event.tags.some(t => t[0] === 'relay' && t[1] === relay) ||
        !event.tags.some(t => t[0] === 'challenge' && t[1] === c.challenge))
      throw new Error('リレー認証イベントが不正です');
    return c.publish(event, true);
  }
  stats() { return { relays: [...this.connections.values()].map(c => c.snapshot()), coalesced: this.coalesced }; }
  close() { this.epoch++; this.inflight.clear(); for (const c of this.connections.values()) c.close(); }
}
