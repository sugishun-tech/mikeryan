#!/usr/bin/env node
/** Deterministic transport benchmark; every relay is an in-process socket.
 * The same original verifier can be used for both versions to isolate transport
 * duplicate handling. No connection or signed event reaches a public relay.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {RelayPool} from '../js/network/pool.js';
import {verifyEvent} from '../js/core/crypto.js';
import {VERSION} from '../js/core/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const argument = name => { const index = process.argv.indexOf(name); return index < 0 ? null : process.argv[index + 1]; };
const samples = Number(argument('--samples') ?? 7);
if (!Number.isInteger(samples) || samples < 1 || samples > 100) throw new Error('--samples must be between 1 and 100');
const output = path.resolve(argument('--output') ?? path.join(root, 'docs/transport-benchmark-results.json'));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/events.json'), 'utf8'));
const note = fixture.events.find(event => event.kind === 1);
const good = 'wss://benchmark-good.example/', bad = 'wss://benchmark-refused.example/';
const timeout = 150;
const versions = [];
let sharedVerify = verifyEvent;
if (argument('--baseline')) {
  const baseline = path.resolve(argument('--baseline'));
  const {RelayPool: BaselinePool} = await import(pathToFileURL(path.join(baseline, 'js/network/pool.js')));
  sharedVerify = (await import(pathToFileURL(path.join(baseline, 'js/core/crypto.js')))).verifyEvent;
  versions.push({label: 'original', version: JSON.parse(fs.readFileSync(path.join(baseline, 'package.json'), 'utf8')).version, Pool: BaselinePool});
}
versions.push({label: 'revised', version: VERSION, Pool: RelayPool});

async function run(Pool, scenario) {
  const messages = [], stored = new Map();
  const storage = {get: async key => stored.get(key), set: async (key, value) => { stored.set(key, value); return true; }, delete: async key => stored.delete(key)};
  let verifications = 0, sendsBeforeFirstAck = null, result;
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
    emit(message) { if (this.readyState === 1) this.onmessage?.({data: JSON.stringify(message)}); }
    send(text) {
      const message = JSON.parse(text); messages.push({relay: this.url, message});
      if (message[0] === 'REQ') {
        if (this.url === bad) {
          this.emit(scenario === 'notice-refusal' ? ['NOTICE', 'unsupported: kind 7 is not allowed'] : ['CLOSED', message[1], 'unsupported: kind 7']);
          return;
        }
        for (let i = 0; i < (scenario === 'duplicate-verification' ? 30 : 1); i++) this.emit(['EVENT', message[1], note]);
        this.emit(['EOSE', message[1]]);
      }
      if (message[0] === 'EVENT') setTimeout(() => {
        sendsBeforeFirstAck ??= messages.filter(row => row.message[0] === 'EVENT').length;
        this.emit(['OK', note.id, this.url !== bad, this.url === bad ? 'unsupported: kind 1' : '']);
      }, 2);
    }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const pool = new Pool(storage, {socketFactory: url => new Socket(url), gap: 0, timeout,
    verify: async event => { verifications++; return sharedVerify(event); }});
  try {
    const started = performance.now();
    if (scenario === 'publish-fanout') {
      result = await pool.publish({relays: [bad, good, 'wss://benchmark-third.example/'], event: note, gap: 0});
      assert.equal(result.accepted, 2); assert.equal(result.total, 3); assert.equal(sendsBeforeFirstAck, 3);
    } else {
      const relays = scenario === 'duplicate-verification' ? [good] : [bad, good];
      result = await pool.query({relays, filters: [{kinds: [1], limit: 30}], gap: 0});
      assert.equal(result.events.length, 1); assert.equal(result.events[0].id, note.id);
    }
    const elapsedMs = performance.now() - started;
    const firstVerificationCount = verifications;
    if (scenario === 'duplicate-verification') {
      await pool.query({relays: [good], filters: [{kinds: [1], limit: 30}], gap: 0});
      assert.equal(verifications, firstVerificationCount * 2); assert.equal(stored.size, 0);
    }
    return {elapsedMs, requests: messages.filter(row => row.message[0] === 'REQ').length,
      publishes: messages.filter(row => row.message[0] === 'EVENT').length,
      refusedRelayREQs: messages.filter(row => row.relay === bad && row.message[0] === 'REQ').length,
      verifications: firstVerificationCount, complete: result.complete ?? null,
      errors: result.errors?.length ?? null, ignored: result.ignored?.length ?? result.results?.filter(row => row.ignored).length ?? 0,
      accepted: result.accepted ?? null, sendsBeforeFirstAck, storedKeys: stored.size};
  } finally {
    await new Promise(resolve => setImmediate(resolve)); pool.close();
    await new Promise(resolve => setImmediate(resolve));
    for (const connection of pool.connections.values()) clearTimeout(connection.idleTimer);
  }
}
const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const rows = [];
for (const {Pool, ...version} of versions) for (const scenario of ['notice-refusal', 'closed-refusal', 'duplicate-verification', 'publish-fanout']) {
  await run(Pool, scenario); // Unreported warmup; no query data carries over.
  const results = [];
  for (let i = 0; i < samples; i++) results.push(await run(Pool, scenario));
  const elapsed = results.map(result => result.elapsedMs);
  rows.push({...version, scenario, samples, medianMs: Number(median(elapsed).toFixed(3)),
    minMs: Number(Math.min(...elapsed).toFixed(3)), maxMs: Number(Math.max(...elapsed).toFixed(3)),
    result: Object.fromEntries(Object.entries(results[0]).filter(([key]) => key !== 'elapsedMs'))});
}
const report = {conditions: {
  date: new Date().toISOString(), node: process.version,
  transport: 'Production RelayPool and RelayConnection over in-process scripted JSON sockets; no public network or relay publishing.',
  timeoutMs: timeout, productionTimeoutChanged: false,
  timing: '150 ms fixture query timeout only. One unreported warmup and independent samples; zero request gap. Timings exclude unrelated UI/browser/TLS/network work.',
  verifier: argument('--baseline') ? 'Both query variants use original baseline verifyEvent; duplicate-handling comparison excludes independent crypto improvements.' : 'Current verifyEvent.',
  duplicates: '30 identical genuinely signed EVENT frames in one subscription. A second explicit identical query must verify again; no fetched-event cache.',
  fanout: 'Three independent relay targets, two accepted and one unsupported refusal; every target must receive EVENT before the first delayed OK.',
  limits: 'Synthetic measurements demonstrate protocol completion, verification count and fanout; they do not predict public-network latency.'
}, rows};
fs.mkdirSync(path.dirname(output), {recursive: true}); fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.table(rows.map(({label, scenario, medianMs, result}) => ({label, scenario, medianMs, verifications: result.verifications, complete: result.complete, ignored: result.ignored, accepted: result.accepted})));
console.log(output);
