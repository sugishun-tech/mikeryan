// node scripts/benchmark-down-view.mjs [--baseline /path/to/1.3.7] [--samples 3] [--output file.json]
// One user-initiated Down. The DOM, profile store and relay are in memory.
// Keep production timing, signature verification, moderation and rendering order.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import {fakeRelay} from '../tests/helpers/relay-fixture.js';

const {values: {baseline, output, samples}} = parseArgs({options: {
  baseline: {type: 'string'}, output: {type: 'string'}, samples: {type: 'string', default: '3'}
}});
const count = Number(samples);
assert.ok(Number.isInteger(count) && count > 0 && count <= 99 && count % 2, 'Use an odd sample count from 1 to 99');
const root = fileURLToPath(new URL('..', import.meta.url));
const d = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/traffic.json')));
const url = 'wss://bench.example/', gap = 1200;
const versions = await Promise.all([baseline, root].filter(Boolean).map(async dir => {
  const load = name => import(pathToFileURL(path.resolve(dir, 'js', name)).href);
  const [{FeedView, feedFilters}, {RelayPool}, {Repository}, {ProfileCache}, {Moderation}, {DEFAULTS, VERSION}] =
    await Promise.all(['feed/view.js', 'network/pool.js', 'core/repository.js', 'profiles/cache.js',
      'feed/moderation.js', 'core/config.js'].map(load));
  return {FeedView, feedFilters, RelayPool, Repository, ProfileCache, Moderation, DEFAULTS, VERSION};
}));

// This fixture exercises inserts and appends. No browser layout or paint.
class Element {
  children = []; dataset = {}; isConnected = true; classList = {contains: () => false};
  get firstElementChild() { return this.children[0]; }
  get nextElementSibling() { return this.parent.children[this.parent.children.indexOf(this) + 1]; }
  setAttribute() {} removeAttribute() {} addEventListener() {} querySelector() { return null; }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
  insertBefore(node, before) {
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
    node.parent = this;
  }
}
globalThis.Node = Element;
globalThis.document = {createElement: () => new Element(), createTextNode: () => new Element()};
globalThis.window = {scrollY: 0};

async function run({FeedView, feedFilters, RelayPool, Repository, ProfileCache, Moderation, DEFAULTS}, {cap, warm}) {
  const h = fakeRelay({Pool: RelayPool, events: [...d.pages.flat(), ...d.profiles], caps: {[url]: cap}});
  try {
    const settings = {on() {}, value: {...DEFAULTS, relays: [url], requestGapMs: gap, verifyNip05: false}};
    const disk = new Map();
    const profileCache = new ProfileCache({indexedDB: null, localStorage: {
      getItem: k => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v)
    }});
    const repo = new Repository(h.storage, h.pool, settings, {profileCache});
    await repo.rememberProfiles(warm === 20 ? d.profiles.slice(0, 30) : d.profiles, [url]);
    assert.equal(d.pages[2].filter(e => repo.profileRecords.has(e.pubkey)).length, warm);
    const session = {pubkey: null};
    const posts = {render(event) { const node = new Element(); node.dataset.eventId = event.id; return node; }};
    const app = {settings, repo, session, moderation: new Moderation(settings, repo, session), posts};
    const feed = new FeedView(app, new Element(), {filters: feedFilters(app, 'global')});
    for (const e of d.pages.slice(0, 2).flat()) feed.pager.events.set(e.id, e);
    assert.equal(feed.pager.edge('older').id, d.pages[1].at(-1).id);
    feed.render();
    assert.equal(feed.nodes.size, 60);
    let firstMs, firstRows;
    const render = feed.render.bind(feed);
    feed.render = options => {
      render(options);
      if (firstMs === undefined && feed.list.children.length > 60) {
        firstMs = performance.now() - start;
        firstRows = feed.list.children.length - 60;
      }
    };
    const start = performance.now();
    await feed.read('older');
    const fullMs = performance.now() - start;
    assert.ok(firstRows > 0);
    assert.deepEqual(feed.list.children.map(n => n.dataset.eventId), d.pages.flat().map(e => e.id));
    assert.equal(h.pool.stats().relays[0].invalid, 0);
    return {firstMs: +firstMs.toFixed(2), fullMs: +fullMs.toFixed(2), firstRows, req: h.requests().length};
  } finally { await h.close(); }
}

const cases = [{cap: 10, warm: 30}, {cap: 30, warm: 30}, {warm: 20}, {warm: 30}];
const runs = cases.flatMap(scenario => versions.map(impl => ({scenario, impl, results: []})));
for (let i = 0; i < count; i++) {
  // Stagger CPU work while the other isolated pools wait on their REQ timers.
  const order = i % 2 ? runs.slice().reverse() : runs;
  await Promise.all(order.map(async (item, j) => {
    await sleep(j * 125);
    item.results.push(await run(item.impl, item.scenario));
  }));
}
const records = runs.map(({scenario: {cap, warm}, impl, results}) => {
  const median = key => results.map(r => r[key]).sort((a, b) => a - b)[count >> 1];
  return {cap: cap ?? 'none', warm, version: impl.VERSION, req: median('req'), firstRows: median('firstRows'),
    firstMs: median('firstMs'), fullMs: median('fullMs'), samples: results};
});
console.table(records.map(({samples, ...row}) => row));
if (output) fs.writeFileSync(output, JSON.stringify({
  node: process.version, requestGapMs: gap,
  conditions: 'Down, 30 signed notes, one in-process fixture relay, 60 existing rows. Warm is the number of cached authors on the next page. Medians of independent staggered runs. First time ends after the first feed render adding eligible rows. Full time ends on feed.read completion. Includes REQ pacing, signature checks and profile queries. No real network, NIP-05, browser paint, layout or card content.',
  records
}, null, 2) + '\n');
