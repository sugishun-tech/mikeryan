// node scripts/benchmark-down.mjs [--baseline /path/to/1.3.7] [--output /path/to/report.json]
// Exercise the production EventPager -> RelayPool -> readPage path. Replace
// only the relay connection with a deterministic newest-first in-memory source.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const {values: {baseline, output}} = parseArgs({options: {baseline: {type: 'string'}, output: {type: 'string'}}});
const root = fileURLToPath(new URL('..', import.meta.url));
const implementations = await Promise.all([baseline, root].filter(Boolean).map(async dir => {
  const load = name => import(pathToFileURL(path.resolve(dir, 'js', name)).href);
  const [{EventPager}, {RelayPool}, {matchesFilter, sortEvents}, {VERSION}] = await Promise.all(
    ['feed/pagination.js', 'network/pool.js', 'core/utils.js', 'core/config.js'].map(load));
  return {EventPager, RelayPool, matchesFilter, sortEvents, VERSION};
}));

const size = 30, now = 10000;
const hex = i => i.toString(16).padStart(64, '0');
const authors = Array.from({length: 150}, (_, i) => hex(1000 + i));
const grouped = [authors.slice(0, 100), authors.slice(100)].map(keys => ({kinds: [1], authors: keys}));
// The oracle is independent of production sorting and filtering. IDs increase
// monotonically, including within ties, and every row exists on at least one peer.
function notes(count, second = i => i, author = i => i % 100) {
  return Array.from({length: count}, (_, i) => ({
    id: hex(i + 1), pubkey: authors[author(i)], created_at: now - second(i),
    kind: 1, tags: [], content: 'benchmark'
  }));
}
const all = notes(180);
const cases = [
  {label: 'full page', data: all},
  {label: '7 remaining', data: notes(37)},
  {label: '15 remaining', data: notes(45)},
  {label: 'none remaining', data: notes(30)},
  {label: 'silent cap 30', data: all, sources: [{cap: 30}]},
  {label: 'silent cap 15', data: all, sources: [{cap: 15}]},
  {label: 'silent cap 10', data: all, sources: [{cap: 10}]},
  {label: '3 per second, cap 11', data: notes(180, i => Math.floor(i / 3)), sources: [{cap: 11}]},
  {label: '100 in one second', data: notes(180, i => Math.max(0, i - 99)), clicks: 3},
  // The peer repeats the same 30 IDs and conceals another 70 before the next
  // second. The only safe result here is a warning with the cursor unchanged.
  {label: '100 tied, cap 30', data: notes(180, i => Math.max(0, i - 99)), sources: [{cap: 30}], blocked: true},
  {label: 'two overlapping peers', data: all, sources: [
    {has: i => i % 4 !== 0}, {has: i => i % 4 !== 1}
  ]},
  {label: 'one sparse peer', data: all, sources: [
    {has: i => i !== 34}, {has: i => [3, 31, 34, 77].includes(i)}
  ]},
  {label: '150 authors, 2 filters', filters: grouped,
    data: notes(180, i => i, i => [3, 31, 34, 77].includes(i) ? 100 + i % 50 : i % 100)}
];

const ids = events => events.map(event => event.id);
async function run({EventPager, RelayPool, matchesFilter, sortEvents, VERSION}, scenario) {
  const {label, data, sources = [{}], clicks = 1, filters = [{kinds: [1]}], blocked = false} = scenario;
  const pool = new RelayPool(null);
  const relays = sources.map((_, i) => `wss://peer-${i}.example/`);
  let req = 0, rounds = 0, received = 0, added = 0;
  const perPass = new Array(relays.length).fill(0);
  const connections = sources.map(({cap = Infinity, has = () => true}, index) => {
    const history = data.filter((_, i) => has(i));
    return {async query(group) {
      req++;
      perPass[index]++;
      const result = sortEvents(group.flatMap(f => history.filter(e => matchesFilter(e, f)).slice(0, f.limit))).slice(0, cap);
      received += result.length;
      return result;
    }};
  });
  pool.connection = url => connections[relays.indexOf(url)];
  const pager = new EventPager(async request => {
    perPass.fill(0);
    const result = await pool.query({relays, filters: request, page: true});
    assert.deepEqual(result.errors, [], label);
    // Different peers can proceed concurrently. Each peer has its own serial
    // request queue, and EventPager waits for a full pass before continuing.
    rounds += Math.max(...perPass);
    return result;
  }, filters, size);

  const initial = await pager.load('latest', null, now);
  assert.deepEqual(ids(initial), ids(data.slice(0, size)), label + ': Latest setup');
  req = rounds = received = 0;
  for (let i = 0; i < clicks; i++) {
    const offset = size + added;
    const page = await pager.load('older', null, now);
    const expected = blocked ? [] : data.slice(offset, offset + size);
    assert.equal(pager.complete, true, label);
    assert.deepEqual(ids(page), ids(expected), label + ': next contiguous IDs');
    if (blocked) assert.ok(pager.warning, label + ': missing warning');
    added += page.length;
    assert.equal(pager.edge('older').id, data[size + added - 1].id, label + ': cursor');
    assert.deepEqual([...pager.events.keys()].sort(), ids(data.slice(0, size + added)), label + ': coverage');
  }
  return {label, version: VERSION, clicks, req, rounds, received, added, blocked, exact: true};
}
const records = [];
for (const scenario of cases) for (const implementation of implementations) records.push(await run(implementation, scenario));
console.table(records);
if (output) fs.writeFileSync(output, JSON.stringify({
  node: process.version,
  conditions: 'Down, 30 per page. Totals exclude the initial Latest click. REQ counts include repairs. Rounds sum the maximum per-peer REQ count in each parallel pass. Received includes duplicates and probes. The blocked fixture requires no advancement and a warning. Synthetic, no wall-clock, profile traffic, rendering or signature verification.',
  records
}, null, 2) + '\n');
