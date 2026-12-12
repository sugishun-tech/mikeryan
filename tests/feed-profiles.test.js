import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {Repository} from '../js/core/repository.js';
import {DEFAULTS} from '../js/core/config.js';
import {sortEvents} from '../js/core/utils.js';

const data=JSON.parse(readFileSync(new URL('./fixtures/traffic.json',import.meta.url)));
const settings={value:{...DEFAULTS}};

test('An already-warm feed touches each actual author once and bypasses the per-author query path',async()=>{
  const repo=new Repository(null,null,settings,{profileCache:{}});
  for(const event of data.profiles)repo.installProfile({event});
  const posts=[data.pages[1][4],data.pages[1][0],data.pages[1][4]];
  const authors=[posts[0].pubkey,posts[1].pubkey];
  let lookups=0;
  const read=repo.readAfterCache.bind(repo);
  repo.readAfterCache=(...args)=>{lookups++;return read(...args);};
  const info=await repo.decorate(posts,{onCached:()=>assert.fail('No outstanding author')});
  assert.equal(lookups,0);
  assert.deepEqual(info,{complete:true,errors:[],events:sortEvents(data.profiles.filter(e=>authors.includes(e.pubkey)))});
  assert.deepEqual([...repo.profileRecords.keys()].slice(-2),authors);
  assert.equal(repo.pending.size,0);
});

test('Grouped replies keep each identity, kind, version and exact filter separate',async()=>{
  const [a,b]=data.profiles;
  const contact={...a,id:'f'.repeat(64),kind:3};
  const events=[a,b,contact,data.updated];
  let requests=0;
  const repo=new Repository(null,{query:async()=>{requests++;return {events,complete:true,errors:[]};}},
    settings,{profileCache:{put:async event=>({event})}});
  const single=(profile,extra={})=>({authors:[profile.pubkey],kinds:[0],limit:1,...extra});
  const filters=[[single(a)],[single(a,{kinds:[3]})],[single(b)],
    [single(a,{ids:[a.id]})],[single(a),single(b)],[single(a,{authors:[a.pubkey,b.pubkey],limit:2})]];
  const tasks=filters.map(group=>repo.batchQuery(group));
  clearTimeout(repo.batchTimer);
  await repo.flushBatch();
  const results=await Promise.all(tasks);
  assert.equal(requests,1);
  assert.deepEqual(results.map(r=>r.events),[[a,data.updated],[contact],[b],[a],[a,b,data.updated],[a,b,data.updated]]);
});

test('Changing views during a disk lookup never sends an old page to the new relay scope',async()=>{
  let release,requests=0;
  const repo=new Repository(null,{query:async()=>{requests++;return {events:[],complete:true,errors:[]};}},
    settings,{profileCache:{get:()=>new Promise(resolve=>{release=resolve;})}});
  const read=repo.decorate([data.pages[0][0]],{onCached:()=>assert.fail('old view')});
  repo.beginView();
  release(null);
  assert.equal((await read).complete,false);
  assert.equal(requests,0);
  assert.equal(repo.profileLoads.size,0);
});
