import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RelayPool } from '../js/network/pool.js';
import { RelayConnection, isRelayRefusal } from '../js/network/relay.js';
import { Storage } from '../js/core/storage.js';
import { matchesFilter } from '../js/core/utils.js';

const data = JSON.parse(fs.readFileSync(new URL('./fixtures/events.json', import.meta.url)));
const note = data.events.find(event => event.kind === 1);
const metadata = data.events.find(event => event.kind === 0);
const good = 'wss://good.example/', bad = 'wss://bad.example/';
const tick = () => new Promise(resolve => setImmediate(resolve));
function wire(t, handler, options = {}) {
  const messages = [], sockets = [], storage = options.storage ?? new Storage();
  class Socket {
    constructor(url) {
      this.url = url; this.readyState = 0; sockets.push(this);
      if (!options.deferOpen) queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } });
    }
    emit(message) { if (this.readyState === 1) this.onmessage?.({data: JSON.stringify(message)}); }
    send(text) { const message = JSON.parse(text); messages.push({relay: this.url, message}); handler(this, message); }
    close() { this.readyState = 3; if (!options.deferClose) this.onclose?.(); }
  }
  const pool = new RelayPool(storage, {socketFactory: url => new Socket(url), gap: 0, timeout: 1000, verify: async () => true, ...options});
  t.after(async () => { await tick(); pool.close(); await tick(); for (const c of pool.connections.values()) clearTimeout(c.idleTimer); });
  return {pool, storage, messages, sockets};
}
function reply(socket, message, events = [note]) {
  for (const event of events) if (message.slice(2).some(filter => matchesFilter(event, filter))) socket.emit(['EVENT', message[1], event]);
  socket.emit(['EOSE', message[1]]);
}
const query = {relays: [bad, good], filters: [{kinds: [1], limit: 30}], gap: 0};

test('Policy classifier recognizes kinds/auth/payment refusals without consuming informational notices', () => {
  for (const reason of ['unsupported: kind 7', 'blocked: owner only', 'restricted: no reads', 'auth-required: login', 'pow: insufficient', 'invalid: timestamp', 'mute: ignored', 'rate-limited: wait', 'kind 7 is not allowed', 'Unsupported event kind 7', 'payment required']) assert.equal(isRelayRefusal(reason), true, reason);
  for (const reason of ['Welcome to this relay', 'This relay supports kinds 0 and 1', 'error: database unavailable', '', null, {}]) assert.equal(isRelayRefusal(reason), false, String(reason));
});

test('A forbidden kind immediately skips its relay and the healthy relay completes the page', async t => {
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    if (socket.url === bad) socket.emit(['CLOSED', message[1], 'unsupported: kind is not allowed']);
    else reply(socket, message);
  });
  const result = await h.pool.query({...query, page: true});
  assert.equal(result.complete, true); assert.deepEqual(result.errors, []); assert.deepEqual(result.events, [note]);
  assert.deepEqual(result.ignored, [{relay: bad, reason: 'unsupported: kind is not allowed'}]);
  assert.equal(result.sources.length, 1); assert.equal(result.sources[0].relay, good);
  assert.equal(h.messages.filter(row => row.relay === bad && row.message[0] === 'REQ').length, 1);
  assert.equal(h.messages.filter(row => row.relay === bad && row.message[0] === 'CLOSE').length, 0);
  assert.equal(h.pool.connections.get(bad).pending.size, 0); assert.equal(h.storage.memory.size, 0);
});

test('Plain-text kind refusal NOTICE is ignored promptly without waiting for EOSE', async t => {
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    if (socket.url === bad) socket.emit(['NOTICE', 'event kind 10002 is not permitted']); else reply(socket, message);
  });
  const result = await h.pool.query(query);
  assert.equal(result.complete, true); assert.equal(result.ignored.length, 1); assert.deepEqual(result.errors, []);
  assert.equal(h.messages.filter(row => row.relay === bad && row.message[0] === 'CLOSE').length, 1);
});

test('All ignored relays remain indeterminate and never trigger repair requests', async t => {
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') socket.emit(['CLOSED', message[1], 'blocked: owner only']); });
  const result = await h.pool.query({...query, filters: [{kinds: [0], authors: [metadata.pubkey], limit: 1}], profileBatch: true});
  assert.equal(result.complete, false); assert.deepEqual(result.errors, []); assert.deepEqual(result.events, []);
  assert.equal(result.ignored.length, 2); assert.equal(h.messages.filter(row => row.message[0] === 'REQ').length, 2);
});

test('Refused relay stops remaining filter groups and contributes no incomplete page coverage', async t => {
  let rejectedRequests = 0;
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    if (socket.url === bad && ++rejectedRequests > 1) socket.emit(['CLOSED', message[1], 'unsupported: kind']);
    else reply(socket, message, socket.url === bad ? [metadata] : []);
  });
  const result = await h.pool.query({...query, filters: [{kinds: [0], limit: 1}, {kinds: [1], limit: 1}, {kinds: [6], limit: 1}], page: true});
  assert.equal(result.complete, true); assert.deepEqual(result.events, []); assert.equal(rejectedRequests, 2);
  assert.equal(result.sources.length, 3); assert.ok(result.sources.every(source => source.relay === good));
});

test('Refusal does not wait for a pending signature verification or poison later supported kinds', async t => {
  let release, verifying = false;
  const verification = new Promise(resolve => { release = resolve; });
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    if (message[2].kinds[0] === 1) {
      socket.emit(['EVENT', message[1], note]);
      setImmediate(() => socket.emit(['CLOSED', message[1], 'unsupported: kind 1']));
    } else reply(socket, message, [metadata]);
  }, {verify: async event => { if (event.kind === 1) { verifying = true; return verification; } return true; }});
  let settled = false;
  const job = h.pool.query({...query, relays: [bad]}).then(result => { settled = true; return result; });
  for (let i = 0; i < 8 && !settled; i++) await tick();
  assert.equal(verifying, true); assert.equal(settled, true);
  const result = await job; assert.equal(result.ignored.length, 1); assert.equal(h.pool.connections.get(bad).pending.size, 0);
  const second = await h.pool.query({...query, relays: [bad], filters: [{kinds: [0], limit: 1}]});
  assert.equal(second.complete, true); assert.deepEqual(second.events, [metadata]); assert.equal(h.sockets.length, 1);
  release(true); await tick(); assert.deepEqual(result.events, []); assert.equal(h.storage.memory.size, 0);
});

test('Rate-limit refusal keeps the existing cooldown but queued operations never sleep or resend', async t => {
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') socket.emit(['CLOSED', message[1], 'rate-limited: slow down']); });
  const connection = h.pool.connection(bad, 1200);
  const first = connection.query([{kinds: [1], limit: 1}]);
  const second = connection.query([{kinds: [0], limit: 1}]);
  const result = await Promise.allSettled([first, second]);
  assert.ok(result.every(row => row.status === 'rejected' && row.reason.ignored === true && row.reason.retryable === false));
  assert.equal(h.messages.filter(row => row.message[0] === 'REQ').length, 1);
  assert.ok((await h.storage.get(`health:${bad}`)).until > Date.now());
});

test('Ordinary notices do not cancel subscriptions, and real CLOSED errors remain incomplete', async t => {
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    socket.emit(['NOTICE', 'Welcome to the relay']);
    if (socket.url === bad) socket.emit(['CLOSED', message[1], 'error: database unavailable']); else reply(socket, message);
  });
  const result = await h.pool.query(query);
  assert.equal(result.complete, false); assert.equal(result.errors.length, 1); assert.equal(result.ignored, undefined);
  assert.deepEqual(result.events, [note]);
});

test('Publication fans out to every relay independently and does not retry a denied destination', async t => {
  const sends = [];
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'EVENT') return;
    sends.push({socket, id: message[1].id});
    if (sends.length === 3) for (const {socket: target, id} of sends) target.emit(['OK', id, target.url !== bad, target.url === bad ? 'restricted: forbidden kind' : '']);
  });
  const result = await h.pool.publish({relays: [bad, good, 'wss://third.example/'], event: note, gap: 0});
  assert.equal(result.total, 3); assert.equal(result.accepted, 2); assert.equal(sends.length, 3);
  assert.deepEqual(result.results.find(row => row.relay === bad), {relay: bad, accepted: false, reason: 'restricted: forbidden kind', ignored: true, retryable: false});
  assert.equal(h.storage.memory.size, 0);
});

test('Malformed OK cannot acknowledge or fail a publication before a valid boolean response', async t => {
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'EVENT') return;
    socket.emit(['OK', message[1].id, 'true', 'accepted']);
    socket.emit(['OK', message[1].id, false, {toString: 'not a string'}]);
    socket.emit(['OK', message[1].id, false, 'unsupported: kind']);
  });
  const result = await h.pool.publish({relays: [bad], event: note, gap: 0});
  assert.equal(result.accepted, 0); assert.equal(result.results[0].ignored, true); assert.match(result.results[0].reason, /unsupported/);
});

test('A duplicate publication receipt still counts as acceptance', async t => {
  const h = wire(t, (socket, message) => { if (message[0] === 'EVENT') socket.emit(['OK', message[1].id, false, 'duplicate: already have this event']); });
  const result = await h.pool.publish({relays: [good], event: note, gap: 0}); assert.equal(result.accepted, 1);
});

test('Only verified duplicates skip signature work inside one request; later requests reverify', async t => {
  let checks = 0;
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message, Array(30).fill(note)); }, {verify: async () => { checks++; return true; }});
  await h.pool.query({...query, relays: [good]}); assert.equal(checks, 1);
  await h.pool.query({...query, relays: [good]}); assert.equal(checks, 2); assert.equal(h.storage.memory.size, 0);
});

test('An invalid first copy cannot suppress a later correctly signed copy with the same id', async t => {
  let checks = 0;
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message, [{...note, content: 'tampered'}, note]); }, {verify: async event => { checks++; return event.content === note.content; }});
  const result = await h.pool.query({...query, relays: [good]});
  assert.equal(checks, 2); assert.deepEqual(result.events, [note]);
});

test('Failure of health persistence cannot leave a relay operation pending forever', async t => {
  const storage = {get: async () => null, set: async () => { throw Error('storage failure'); }, delete: async () => { throw Error('storage failure'); }};
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') socket.emit(['CLOSED', message[1], 'error: unavailable']); }, {storage});
  const result = await h.pool.query({...query, relays: [bad]}); assert.equal(result.complete, false); assert.equal(result.errors.length, 1);
});

test('Closing during connection establishment cancels queued operations before a socket close callback', async t => {
  const h = wire(t, () => {}, {deferOpen: true, deferClose: true});
  const connection = h.pool.connection(bad, 0);
  const first = connection.query([{kinds: [1], limit: 1}]), second = connection.query([{kinds: [0], limit: 1}]);
  const outcomes = Promise.allSettled([first, second]);
  await tick(); assert.equal(h.sockets.length, 1); connection.close();
  const results = await outcomes; assert.ok(results.every(row => row.status === 'rejected'));
  assert.equal(h.messages.length, 0); assert.equal(h.sockets.length, 1); assert.equal(h.storage.memory.size, 0);
});

test('An obsolete policy cooldown is discarded without suppressing a supported kind', async t => {
  const storage = new Storage();
  await storage.set(`health:${good}`, {reason: 'unsupported: kind 7', failures: 1, until: Date.now() + 3600000});
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message); }, {storage});
  const result = await h.pool.query({...query, relays: [good]}); assert.equal(result.complete, true); assert.deepEqual(result.events, [note]);
});

test('Overlapping relays share exact page verification only inside one query and keep independent coverage',async t=>{
  let checks=0;
  const h=wire(t,(socket,message)=>{
    if(message[0]==='REQ')reply(socket,message);
  },{verify:async event=>{checks++;await tick();return event.sig===note.sig;}});
  const page={...query,filters:[{kinds:[1],limit:1}],page:true};
  for(let attempt=1;attempt<=2;attempt++){
    const result=await h.pool.query(page);
    assert.deepEqual(result.events,[note]);
    assert.equal(result.sources.length,2);
    assert.ok(result.sources.every(s=>s.count===1));
    assert.equal(checks,attempt);
  }
  assert.equal(h.storage.memory.size,0);
});

test('A matching ID on another relay cannot reuse verification of different fields or a different signature',async t=>{
  let changed;
  const {verifyEvent}=await import('../js/core/crypto.js');
  let checks=0;
  const h=wire(t,(socket,message)=>{
    if(message[0]==='REQ')reply(socket,message,[socket.url===bad?changed:note]);
  },{verify:async event=>{checks++;return verifyEvent(event);}});
  for(const patch of [{sig:'0'.repeat(128)},{content:note.content+'?'},{tags:[['p','a'.repeat(64)]]},
    {created_at:note.created_at-1},{pubkey:'1'.repeat(64)},{extra:'x'.repeat(263000)}]){
    changed={...note,...patch};
    const page=await h.pool.query({...query,filters:[{kinds:[1],limit:1}],page:true});
    assert.deepEqual(page.events,[note]);
    assert.equal(page.sources.find(s=>s.relay===bad).count,0);
    assert.equal(page.sources.find(s=>s.relay===good).count,1);
  }
  assert.equal(checks,12);
});

// Keep Date and timeout callbacks on one deterministic clock. setImmediate
// drains the real promise queue without advancing simulated relay time.
function clock(t) {
  const origin = 2_000_000_000_000, timers = new Map();
  let elapsed = 0, sequence = 0;
  t.mock.method(Date, 'now', () => origin + elapsed);
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    timers.set(++sequence, {fn, due: elapsed + delay});
    return sequence;
  });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  return {timers, elapsed: () => elapsed, async advance(ms) {
    const end = elapsed + ms;
    while (timers.size) {
      const [id, timer] = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (timer.due > end) break;
      timers.delete(id); elapsed = timer.due; timer.fn(); await tick();
    }
    elapsed = end;
  }};
}

test('Concurrent manual clicks share one fast budget, then resume ordinary pacing and idle out', async t => {
  const c = clock(t), times = [];
  const h = wire(t, (socket, message) => {
    if (message[0] === 'REQ') { times.push(c.elapsed()); reply(socket, message, []); }
  });
  const read = until => h.pool.query({relays:[good], gap:1200, page:true, fastFeed:true,
    filters:[{kinds:[1], until, limit:30}]});
  const jobs = [1, 1, 2, 3, 4, 5, 6, 7].map(read);
  await tick(); await c.advance(3600);
  assert.deepEqual(times, [0, 200, 400, 600, 1200, 2400, 3600]);
  assert.ok((await Promise.all(jobs)).every(result => result.complete));
  assert.equal(h.pool.coalesced, 1); assert.equal(h.sockets.length, 1);
  assert.equal(h.pool.stats().relays[0].closes, 7);
  await c.advance(120000);
  assert.equal(h.sockets[0].readyState, 3); assert.equal(c.timers.size, 0);
});

test('A padded rate-limit notice protects queued requests and later explicit clicks until expiry', async t => {
  const c = clock(t);
  let sent = 0;
  const h = wire(t, (socket, message) => {
    if (message[0] !== 'REQ') return;
    if (!sent++) socket.emit(['NOTICE', '  rate-limited: wait  ']);
    else reply(socket, message, []);
  });
  const read = limit => h.pool.query({relays:[bad], filters:[{kinds:[1], limit}], gap:0});
  const results = await Promise.all([read(1), read(2)]);
  assert.equal(sent, 1); assert.ok(results.every(result => !result.complete && /^rate-limited:/.test(result.ignored[0].reason)));
  const remaining = h.pool.connections.get(bad).health.until - Date.now();
  assert.ok(remaining >= 60000 && remaining < 62500);
  await c.advance(remaining - 1); assert.equal((await read(1)).complete, false); assert.equal(sent, 1);
  await c.advance(1); assert.equal(sent, 1);
  assert.equal((await read(1)).complete, true); assert.equal(sent, 2);
});

test('Closing during a pacing delay releases queued reads and leaves no idle or send timer', async t => {
  const c = clock(t);
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message, []); });
  const connection = h.pool.connection(good, 10000);
  await connection.query(query.filters);
  const jobs = Promise.allSettled([connection.query(query.filters), connection.query(query.filters)]);
  await tick(); connection.close(); await tick();
  assert.equal(c.timers.size, 0); assert.equal(connection.queued, 0);
  assert.ok((await jobs).every(row => row.status === 'rejected'));
  assert.equal(h.sockets.length, 1); assert.equal(connection.stats.requests, 1);
});

test('Closing after EOSE while checks are pending cannot restart a page repair', async t => {
  let release, settled = false;
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message); },
    {verify: () => new Promise(resolve => { release = resolve; })});
  const job = h.pool.query({...query, relays:[good], page:true}).then(r => { settled = true; return r; });
  await tick(); assert.equal(typeof release, 'function');
  h.pool.close(); await tick();
  const stopped = settled;
  release(true); await tick();
  assert.equal(stopped, true); assert.equal(h.sockets.length, 1);
  const result = await job;
  assert.equal(result.complete, false); assert.deepEqual(result.events, []); assert.deepEqual(result.sources, []);
  assert.equal(h.pool.stats().relays[0].events, 0);
});

test('Inspecting a challenge without signing never strands a socket or reconnects a stale one', async t => {
  const c = clock(t);
  const h = wire(t, () => assert.fail('No REQ or AUTH expected'));
  await h.pool.preconnect({relays:[good], gap:0});
  h.sockets[0].emit(['AUTH', 'test']);
  assert.equal((await h.pool.authInfo({relay:good})).challenge, 'test');
  await c.advance(120000);
  assert.equal(h.sockets[0].readyState, 3);
  assert.equal((await h.pool.authInfo({relay:good})).challenge, null);
  assert.equal(h.sockets.length, 1); assert.equal(c.timers.size, 0);
});

test('Queued AUTH cannot present a stale challenge or bypass a relay cooldown', async t => {
  const h = wire(t, (socket, message) => { if (message[0] === 'AUTH') socket.emit(['OK', message[1].id, true, '']); });
  await h.pool.preconnect({relays:[good], gap:0});
  const connection = h.pool.connections.get(good);
  const auth = {id:note.id, tags:[['relay',good], ['challenge','first']]};
  h.sockets[0].emit(['AUTH', 'first']);
  const waiting = connection.publish(auth, true);
  h.sockets[0].emit(['AUTH', 'second']);
  await assert.rejects(waiting, /認証/);
  await connection.penalize('rate-limited: wait', true);
  await assert.rejects(connection.publish({...auth, tags:[['relay',good], ['challenge','second']]}, true), /休止/);
  assert.equal(h.messages.length, 0); assert.equal(h.sockets.length, 1);
});

test('Local transport publishes the verified event and relay snapshot even if the caller edits both', async t => {
  const h = wire(t, (socket, message) => {
    if (message[0] === 'EVENT') socket.emit(['OK', message[1].id, true, '']);
  });
  const event = structuredClone(note), relays = [good];
  const job = h.pool.publish({event, relays, gap:0});
  event.content += '!'; event.tags.push(['client','edited']); relays[0] = bad;
  assert.equal((await job).accepted, 1);
  assert.deepEqual(h.messages, [{relay:good, message:['EVENT', note]}]);
});

test('Closing before publication verification finishes prevents late socket creation', async t => {
  const h = wire(t, () => assert.fail('Cancelled publish sent a frame'));
  const job = h.pool.publish({relays:[good], event:note, gap:0});
  h.pool.close();
  await assert.rejects(job, /送信を中止/);
  assert.equal(h.sockets.length, 0); assert.equal(h.pool.inflight.size, 0);
});

test('Opening a replacement socket never inherits an old pending challenge', async t => {
  const h = wire(t, () => assert.fail('No frames expected'), {deferClose:true});
  await h.pool.preconnect({relays:[good], gap:0});
  h.sockets[0].emit(['AUTH', 'old']);
  h.sockets[0].close();
  await h.pool.preconnect({relays:[good], gap:0});
  assert.equal(h.sockets.length, 2);
  assert.equal((await h.pool.authInfo({relay:good})).challenge, null);
  h.sockets[1].emit(['AUTH', 'new']);
  h.sockets[0].onclose();
  assert.equal((await h.pool.authInfo({relay:good})).challenge, 'new');
});

test('A rate limit received during preconnect prevents later REQ and AUTH prompts without an automatic retry', async t => {
  const c = clock(t);
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message, []); });
  await h.pool.preconnect({relays:[bad], gap:0});
  h.sockets[0].emit(['AUTH','challenge']);
  h.sockets[0].emit(['NOTICE','rate-limited: handshake quota']);
  const result = await h.pool.query({...query, relays:[bad]});
  assert.equal(result.complete, false); assert.match(result.ignored[0].reason, /^rate-limited:/);
  await assert.rejects(h.pool.authInfo({relay:bad}), /休止/);
  await c.advance(120000);
  assert.equal(h.messages.length, 0); assert.equal(h.sockets.length, 1); assert.equal(c.timers.size, 0);
});

test('A rate limit between two fast requests cancels the delayed send', async t => {
  const c = clock(t);
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message, []); });
  const read = limit => h.pool.query({relays:[bad], filters:[{kinds:[1], limit}], gap:1200, page:true, fastFeed:true});
  await read(1);
  const next = read(2);
  await tick();
  h.sockets[0].emit(['NOTICE', 'rate-limited: slow down']);
  await c.advance(200);
  assert.equal((await next).complete, false);
  assert.equal(h.pool.stats().relays[0].requests, 1);
});

test('A paused destination that never saw this event stays available for manual retry', async t => {
  const c = clock(t);
  const h = wire(t, (socket, message) => {
    if (message[0] === 'EVENT') socket.emit(['OK', message[1].id, socket.url === good,
      socket.url === good ? '' : ' rate-limited: write denied ']);
  });
  const paused = h.pool.connection(bad, 0);
  await paused.ready;
  await paused.penalize('rate-limited: previous read', true);
  const first = await h.pool.publish({relays:[bad, good], event:note, gap:0});
  assert.equal(first.accepted, 1);
  const skipped = first.results.find(result => result.relay === bad);
  assert.equal(skipped.retryable, true); assert.equal(skipped.ignored, undefined);
  assert.equal(paused.stats.publishes, 0);
  await c.advance(paused.health.until - Date.now());
  assert.equal(paused.stats.publishes, 0);
  const retry = await h.pool.publish({relays:[bad], event:note, gap:0});
  assert.equal(paused.stats.publishes, 1);
  assert.equal(retry.results[0].retryable, false); assert.equal(retry.results[0].ignored, true);
  assert.equal(h.pool.connections.get(good).stats.publishes, 1);
});

test('A late successful verification cannot erase a new cooldown announced after EOSE', async t => {
  let release;
  const h = wire(t, (socket, message) => { if (message[0] === 'REQ') reply(socket, message); },
    {verify: () => new Promise(resolve => { release = resolve; })});
  const job = h.pool.query({...query, relays:[bad]});
  await tick();
  h.sockets[0].emit(['NOTICE','rate-limited: pause after EOSE']);
  release(true);
  assert.deepEqual((await job).events, [note]);
  assert.ok(h.pool.connections.get(bad).health.until > Date.now());
  assert.equal((await h.pool.query({...query, relays:[bad]})).complete, false);
  assert.equal(h.pool.connections.get(bad).stats.requests, 1);
});
