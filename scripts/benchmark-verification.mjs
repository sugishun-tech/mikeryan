/** Production BIP-340 + event-hash verification on public signed fixtures.
 * node scripts/benchmark-verification.mjs --baseline /path/to/old/mikeryan
 * No network, event cache, signature bypass, or private user key is used.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {verifyEvent} from '../js/core/crypto.js';
import {VERSION} from '../js/core/config.js';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const arg = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1];
};
const output = path.resolve(arg('--output') ?? path.join(root, 'docs/verification-benchmark-results.json'));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/traffic.json'), 'utf8'));
const events = [...fixture.profiles, ...fixture.pages.flat(), ...fixture.reactions];
const implementations = [{version: VERSION, verify: verifyEvent, milliseconds: []}];
if (arg('--baseline')) {
  const baseline = path.resolve(arg('--baseline'));
  const module = await import(pathToFileURL(path.join(baseline, 'js/core/crypto.js')));
  const version = JSON.parse(fs.readFileSync(path.join(baseline, 'package.json'), 'utf8')).version;
  implementations.unshift({version, verify: module.verifyEvent, milliseconds: []});
}
for (const implementation of implementations)
  for (const event of events.slice(0, 12)) assert.equal(await implementation.verify(event), true);
// Alternate execution order to avoid consistently favoring one implementation.
for (let round = 0; round < 7; round++) {
  for (const implementation of round % 2 ? [...implementations].reverse() : implementations) {
    const start = performance.now();
    for (const event of events) assert.equal(await implementation.verify(event), true, event.id);
    implementation.milliseconds.push(performance.now() - start);
  }
}
const runs = implementations.map(({version, milliseconds}) => {
  const medianMs = milliseconds.toSorted((a, b) => a - b)[Math.floor(milliseconds.length / 2)];
  return {version, milliseconds, medianMs, eventsPerSecond: events.length * 1000 / medianMs};
});
const result = {
  node: process.version,
  fixture: 'tests/fixtures/traffic.json',
  eventsPerRound: events.length,
  rounds: 7,
  conditions: 'Each event is fully reverified in every round. Alternating versions in one Node process; no network or retained event-verification results. This measures local CPU/WebCrypto cost, not page loading or public-relay latency.',
  runs,
  ...(runs.length === 2 ? {medianTimeReductionPercent: (1 - runs[1].medianMs / runs[0].medianMs) * 100} : {})
};
fs.mkdirSync(path.dirname(output), {recursive: true});
fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
