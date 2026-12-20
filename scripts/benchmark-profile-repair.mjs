/** Compare profile-repair planning only. No signing, sockets or disk reads in timed loops.
 * Run node scripts/benchmark-profile-repair.mjs --baseline ../baseline [--output report.json]
 */
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import * as revised from '../js/network/profile-batch.js';

const option = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1];
};
const baseline = option('--baseline');
if (!baseline) throw Error('Pass --baseline with a local checkout of the comparison version.');
const original = await import(pathToFileURL(resolve(baseline, 'js/network/profile-batch.js')));
const versions = [
  JSON.parse(readFileSync(resolve(baseline, 'package.json'))).version,
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version
];
const actual = JSON.parse(readFileSync(new URL('../tests/fixtures/traffic.json', import.meta.url))).profiles.slice(0, 30);
const authors = count => Array.from({length:count}, (_, i) => ({kind:0, pubkey:i.toString(16).padStart(64, '0')}));
const exact = (event, kind) => ({kinds:[kind], authors:[event.pubkey], limit:1});

// Check outputs on identical inputs before measuring the common all-found case.
let comparisons = 0;
for (let n = 1; n <= 260; n += 3) {
  const events = authors(n);
  const filters = original.compactLatestFilters(events.flatMap(e => [0, 3, 10000, 10002].map(k => exact(e, k))));
  const sparse = events.flatMap((e, i) => [{...e, kind:i%2 ? 0 : 3}, {...e, kind:i%3 ? 10002 : 10000}]);
  for (const reply of [[], events, [...events, ...events], sparse]) {
    assert.deepEqual(revised.missingProfileFilters(filters, reply), original.missingProfileFilters(filters, reply));
    for (const excludeProfiles of [true, false])
      assert.deepEqual(revised.missingReplacementFilters(filters, reply, {excludeProfiles}),
        original.missingReplacementFilters(filters, reply, {excludeProfiles}));
    comparisons++;
  }
}

const samples = 7, warmup = 1000;
const rows = [];
for (const [events, calls] of [[actual, 10000], [authors(200), 1000]]) {
  const filters = original.compactProfileFilters(events.map(e => exact(e, 0)));
  const reply = JSON.parse(JSON.stringify(events));
  const measure = (impl, iterations) => {
    let repairs = 0;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) repairs += impl.missingProfileFilters(filters, reply).length;
    const elapsed = performance.now() - start;
    assert.equal(repairs, 0);
    return Number(elapsed.toFixed(3));
  };
  const inputs = [original, revised], timings = [[], []];
  for (const impl of inputs) measure(impl, warmup);
  for (let i = 0; i < samples; i++) {
    for (const j of i%2 ? [1, 0] : [0, 1]) timings[j].push(measure(inputs[j], calls));
  }
  timings.forEach((ms, j) => rows.push({version:versions[j], authors:events.length, filters:filters.length,
    calls, repairs:0, ms, medianMs:[...ms].sort((a, b) => a-b)[Math.floor(samples/2)]}));
}
const report = {node:process.version, platform:process.platform, arch:process.arch, comparisons,
  inputs:'First 30 profiles in traffic.json or deterministic 0..199 keys. Empty, complete, duplicate and mixed-kind comparisons for 1..259 keys in steps of three. No random seed.',
  timing:'Warm missingProfileFilters calls only, all authors present. Total milliseconds per sample. Original and revised alternate first position. No network, rendering or signature checks.',
  samples, warmupCallsPerVersionAndSize:warmup, rows};
const output = JSON.stringify(report, null, 2) + '\n';
if (option('--output')) writeFileSync(option('--output'), output);
process.stdout.write(output);
