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
