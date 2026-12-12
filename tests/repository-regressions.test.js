import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {latest, sortEvents, replyTags, parentId} from '../js/core/utils.js';
import {Repository} from '../js/core/repository.js';
import {DEFAULTS} from '../js/core/config.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/events.json', import.meta.url)));
const {alice, bob, carol} = fixture.keys;
const key = value => value.toString(16).padStart(64, '0');

test('Newest-only selection preserves timestamp, ID tie-break and duplicate semantics', () => {
  const events = Array.from({length: 600}, (_, i) => ({id: key(i), created_at: i % 17, content: String(i)}));
  const cases = [[], [null, undefined], events, [...events].reverse(),
    [...events, {...events[16], created_at: 0}], [...events, {...events[594], content: 'last duplicate'}]];
  for (const input of cases) assert.equal(latest(input), sortEvents(input)[0] ?? null);
});

test('Replying to a quote-only note roots the reply at the note itself', () => {
  const parent = {id: alice, pubkey: bob, tags: [['q', carol], ['e', carol]]};
  assert.equal(parentId(parent), null);
  assert.deepEqual(replyTags(parent, alice).filter(tag => tag[0] === 'e'), [['e', alice, '', 'root', bob]]);
});

test('A quote preceding a legacy thread reference cannot replace the thread root', () => {
  const root = key(30), quoted = key(31);
  const parent = {id: alice, pubkey: bob, tags: [['q', quoted], ['e', quoted], ['e', root, 'wss://thread.example/']]};
  assert.equal(parentId(parent), root);
  assert.deepEqual(replyTags(parent, alice).filter(tag => tag[0] === 'e'), [
    ['e', root, 'wss://thread.example/', 'root', ''], ['e', alice, '', 'reply', bob]
  ]);
});

test('A refused optional kind does not block a required replacement from a usable relay', async () => {
  const event = fixture.events.find(event => event.kind === 3 && event.pubkey === alice);
  const repo = new Repository(null, {query: async () => ({events: [event], complete: true, errors: [],
    ignored: [{relay: 'wss://notes-only.example/', reason: 'unsupported: kind 3'}]})}, {value: {...DEFAULTS}});
  assert.equal(await repo.replacement(3, alice, {required: true, all: true, fresh: true}), event);
});

test('A temporarily throttled list remains insufficient evidence for overwriting account state', async () => {
  const event = fixture.events.find(event => event.kind === 3 && event.pubkey === alice);
  const result = {events: [event], complete: true, errors: [],
    ignored: [{relay: 'wss://busy.example/', reason: 'rate-limited: slow down'}]};
  const repo = new Repository(null, {query: async () => result}, {value: {...DEFAULTS}});
  const warnings = []; repo.on('warning', value => warnings.push(value));
  assert.equal(await repo.replacement(3, alice), event, 'ordinary reads continue');
  await assert.rejects(repo.replacement(3, alice, {required: true, all: true, fresh: true}), /既存の設定/);
  assert.deepEqual(warnings, [], 'a skipped relay does not raise the relay-error toast');
});

test('Profile grouping keeps the newest per author and never persists posts or lists', async () => {
  const profiles = fixture.events.filter(event => event.kind === 0);
  const writes = [];
  const repo = new Repository(null, {}, {value: {...DEFAULTS}}, {profileCache: {
    put: async event => {writes.push(event); return {event, verification: null};}
  }});
  await repo.rememberProfiles([...fixture.events, ...profiles], []);
  const expected = new Map();
  for (const event of profiles) expected.set(event.pubkey, latest([expected.get(event.pubkey), event]));
  assert.equal(writes.length, expected.size);
  for (const event of writes) assert.equal(event.id, expected.get(event.pubkey).id);
  assert.ok(writes.every(event => event.kind === 0));
});

test('All-refused optional event lookups end quietly without retaining a negative cache', async () => {
  let calls=0;
  const repo=new Repository(null,{query:async()=>{calls++;return {events:[],complete:false,errors:[],ignored:[{relay:'wss://refused.example/',reason:'unsupported: kind'}]};}}, {value:{...DEFAULTS}});
  const warnings=[];repo.on('warning',message=>warnings.push(message));
  assert.equal(await repo.event(key(100)),null);
  assert.equal(await repo.event(key(100)),null);
  assert.equal(calls,2,'each new explicit action starts a fresh lookup');
  assert.equal(await repo.address({kind:30023,pubkey:alice,identifier:'article'}),null);
  assert.deepEqual(warnings,[]);assert.equal(repo.events.size,0);
});

test('Profile consumers retain ignored-relay details and protect required edits', async () => {
  const ignored=[{relay:'wss://notes-only.example/',reason:'unsupported: kind 0'}];
  const repo=new Repository(null,{query:async()=>({events:[],complete:false,errors:[],ignored})}, {value:{...DEFAULTS,verifyNip05:false}},
    {profileCache:{get:async()=>null}});
  const result=await repo.decorate([{pubkey:alice},{pubkey:bob}]);
  assert.equal(result.complete,false);assert.deepEqual(result.errors,[]);assert.deepEqual(result.ignored,ignored);
  const profiles=await repo.profiles([alice,bob]);assert.deepEqual(profiles.ignored,ignored);
  await assert.rejects(repo.replacement(0,alice,{required:true}),error=>error.ignored===true&&error.retryable===false);
});

test('A cold page consults persistent storage only once per unknown author', async () => {
  const lookups=[], requests=[];
  const repo=new Repository(null,{query:async payload=>{
    requests.push(payload);return {events:[],errors:[],complete:true};
  }},{value:{...DEFAULTS,verifyNip05:false}},{profileCache:{get:async p=>{lookups.push(p);return null;}}});
  await repo.decorate([{pubkey:alice},{pubkey:bob},{pubkey:alice}]);
  assert.deepEqual(lookups.sort(),[alice,bob].sort());
  assert.equal(requests.length,1);
  await repo.decorate([{pubkey:bob}]);
  assert.equal(lookups.length,3,'misses are not cached across reads');
});

test('Parsed profile follows the exact replacement and cannot keep a stale display name',async()=>{
  const repo=new Repository(null,{}, {value:DEFAULTS});
  const original=fixture.events.find(e=>e.kind===0);
  repo.installProfile({event:original});
  const before=repo.peekProfile(original.pubkey);
  assert.equal(repo.peekProfile(original.pubkey),before);
  assert.ok(Object.isFrozen(before));
  const newer={...original,id:key(50),content:'{"display_name":"更新後"}',created_at:original.created_at+1};
  repo.installProfile({event:newer});
  assert.equal(repo.peekProfile(original.pubkey).display_name,'更新後');
  assert.notEqual(repo.peekProfile(original.pubkey),before);
});
