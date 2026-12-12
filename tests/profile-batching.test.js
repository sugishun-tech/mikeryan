import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {ProfileCache} from '../js/profiles/cache.js';
import {idbFixture} from './helpers/idb-fixture.js';

const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/traffic.json',import.meta.url)));
const profiles=fixture.profiles.slice(0,30);
const modes=db=>db.calls.filter(call=>call.method==='transaction').map(call=>call.mode);
const readPage=cache=>Promise.all(profiles.map(e=>cache.get(e.pubkey)));

test('An uncached page of 30 authors shares one read and one committed write transaction',async t=>{
  const indexedDB=idbFixture();
  const cache=new ProfileCache({indexedDB,localStorage:null});
  t.after(()=>cache.close());
  assert.ok((await readPage(cache)).every(value=>value===null));
  assert.deepEqual(modes(indexedDB),['readonly']);
  const saved=await Promise.all(profiles.map(e=>cache.put(e)));
  assert.deepEqual(saved.map(record=>record.event),profiles);
  assert.deepEqual(modes(indexedDB),['readonly','readwrite']);
  assert.equal(cache.stats.writes,30);
  assert.equal(cache.memory.size,0);
  assert.equal(indexedDB.databases.get(cache.name).size,30);
});

test('Batched IndexedDB hits verify each signature and reject only a corrupted profile',async t=>{
  const indexedDB=idbFixture();
  const cache=new ProfileCache({indexedDB,localStorage:null});
  await Promise.all(profiles.map(e=>cache.put(e)));
  await cache.close();
  const stored=indexedDB.databases.get(cache.name);
  const bad=profiles[5];
  stored.get(bad.pubkey).event.content='{"name":"corrupt"}';
  const next=new ProfileCache({indexedDB,localStorage:null});
  t.after(()=>next.close());
  const hits=await readPage(next);
  assert.deepEqual(hits.map(r=>r?.event??null),profiles.map(e=>e===bad?null:e));
  assert.equal(next.stats.misses,1);
  assert.equal(next.stats.hits,29);
  assert.deepEqual(modes(indexedDB),['readwrite','readonly']);
  await next.put(bad);
  assert.deepEqual((await next.get(bad.pubkey)).event,bad);
});

test('Duplicate keys and read/write ordering never share a stale snapshot',async t=>{
  const indexedDB=idbFixture();
  const cache=new ProfileCache({indexedDB,localStorage:null});
  t.after(()=>cache.close());
  const [first,second]=profiles;
  assert.equal(first.pubkey,fixture.updated.pubkey);
  await cache.database();
  const pending=[
    cache.put(first),cache.put(second),
    cache.put(fixture.updated,{replace:true}),
    cache.get(first.pubkey),cache.get(second.pubkey),
    cache.put(first,{replace:true})
  ];
  const records=await Promise.all(pending);
  assert.deepEqual(records.map(r=>r.event.id),
    [first.id,second.id,fixture.updated.id,fixture.updated.id,second.id,fixture.updated.id]);
  assert.deepEqual(modes(indexedDB),['readwrite','readwrite','readonly','readwrite']);
});

test('A shared write abort acknowledges no disk writes and preserves every in-memory fallback',async t=>{
  const indexedDB=idbFixture();
  indexedDB.failWrites=true;
  let warnings=0;
  const cache=new ProfileCache({indexedDB,localStorage:null,onError:()=>warnings++});
  t.after(()=>cache.close());
  const records=await Promise.all(profiles.map(e=>cache.put(e)));
  assert.deepEqual(records.map(r=>r.event),profiles);
  assert.equal(warnings,1);
  assert.equal(cache.stats.writes,0);
  assert.equal(cache.memory.size,30);
  assert.equal(indexedDB.databases.get(cache.name).size,0);
  assert.deepEqual((await readPage(cache)).map(r=>r.event),profiles);
  assert.deepEqual(modes(indexedDB),['readwrite','readonly']);
});
