import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeRelay } from './helpers/relay-fixture.js';
import { RelayConnection } from '../js/network/relay.js';
import { DEFAULTS, storagePrefix } from '../js/core/config.js';
import { Repository } from '../js/core/repository.js';
import { Social } from '../js/social/service.js';
import { Moderation } from '../js/feed/moderation.js';
import { Settings, validateSettings } from '../js/settings/store.js';
import { sortEvents } from '../js/core/utils.js';

const {events,keys:{alice,bob}}=JSON.parse(readFileSync(new URL('./fixtures/events.json',import.meta.url)));
const mute=events.find(e=>e.kind===10000 && e.pubkey===alice);
const notes=sortEvents(events.filter(e=>e.kind===1));
const url='wss://relay.example/';
const filters=[{kinds:[1],until:notes[0].created_at,limit:5}];
const options={relays:[url],filters,gap:0,fastFeed:true,page:true,muteFor:alice};
function relay(t,opts={}){
  const h=fakeRelay({events,...opts});
  t.after(()=>h.close());
  return h;
}
test('Mixed initial page verifies the signed mute separately, excludes it from coverage and applies it before moderation',async t=>{
  const h=relay(t);
  const settings=new Settings();
  settings.value=validateSettings({relays:[url]});
  const repo=new Repository(h.storage,h.pool,settings);
  repo.beginView(alice);
  const result=await repo.query(filters,{page:true,feed:true,muteFor:alice,retain:false});
  assert.equal(result.complete,true);
  assert.equal(h.requests().length,1);
  assert.deepEqual(h.requests()[0].message.slice(2).map(f=>f.kinds),[[1],[10000]]);
  assert.deepEqual(result.events,notes.slice(0,5));
  assert.equal(result.sources[0].count,5);
  assert.equal(result.sources[0].oldest.id,notes[4].id);
  assert.deepEqual(repo.replacements.get('10000:'+alice),mute);
  const moderation=new Moderation(settings,repo,{pubkey:alice});
  assert.ok(moderation.pubkeyMuted(mute.tags.find(t=>t[0]==='p')[1]));
});
test('Missing kind 10000 on a first-filter-only response is isolated before returning posts',async t=>{
  let first=true;
  const h=relay(t,{caps:{[url]:f=>{if(f.kinds[0]===10000 && first){first=false;return 0;}return 30;}}});
  const r=await h.pool.query(options);
  assert.ok(r.complete);
  assert.deepEqual(r.mutes,[mute]);
  assert.deepEqual(r.events,notes.slice(0,5));
  assert.equal(h.requests().length,2);
  assert.deepEqual(h.requests()[1].message.slice(2),[{kinds:[10000],authors:[alice],limit:1}]);
});
test('Missing posts from a multi-filter response trigger a separate page read',async t=>{
  let empty=true;
  const h=relay(t,{caps:{[url]:f=>{if(f.kinds[0]===1 && empty){empty=false;return 0;}return 30;}}});
  const r=await h.pool.query(options);
  assert.ok(r.complete);
  assert.deepEqual(r.events,notes.slice(0,5));
  assert.deepEqual(r.mutes,[mute]);
  assert.equal(h.requests().length,2);
});
test('Empty isolated public mutes are valid, and a refused mute repair never exposes a page',async t=>{
  const h=relay(t,{events:notes});
  const r=await h.pool.query(options);
  assert.ok(r.complete);assert.deepEqual(r.mutes,[]);
  h.fail[url]=m=>m.length===3 && m[2].kinds[0]===10000?'restricted: no list access':null;
  const blocked=await h.pool.query(options);
  assert.equal(blocked.complete,false);
  assert.equal(blocked.ignored.length,1);
  assert.deepEqual(blocked.events,[]);
  assert.equal(h.requests().length,4);
});
test('An invalid mute signature prevents committing the entire mixed response',async t=>{
  const h=relay(t,{events:[...notes,{...mute,sig:'a'.repeat(128)}]});
  const result=await h.pool.query(options);
  assert.ok(!result.complete && result.errors.length);
  assert.equal(result.mutes,undefined);
  assert.deepEqual(result.events,[]);
  assert.equal(h.requests().length,1);
});
test('Account-specific page reads cannot merge with a guest or another owner',async t=>{
  const h=relay(t,{delay:4});
  const [a,b,guest]=await Promise.all([h.pool.query(options),h.pool.query({...options,muteFor:bob}),h.pool.query({...options,muteFor:null})]);
  assert.deepEqual(a.mutes,[mute]);
  assert.deepEqual(b.mutes,[]);
  assert.equal(guest.mutes,undefined);
  assert.equal(h.pool.coalesced,0);
  await assert.rejects(h.pool.query({...options,relays:[url,'wss://other.example/']}),/同時取得/);
  await assert.rejects(h.pool.query({...options,filters:[{kinds:[10000],limit:1}]}),/同時取得/);
});
test('Missing mute proof from an old adapter and a stale session both stop the page',async()=>{
  let resolve;
  const repo=new Repository(null,{query:()=>new Promise(r=>{resolve=r;})},{value:DEFAULTS});
  const request=()=>repo.query(filters,{muteFor:alice,feed:true,page:true});
  const missing=request();resolve({complete:true,events:notes});
  await assert.rejects(missing,/ミュート/);
  const stale=request();repo.beginView(bob);resolve({complete:true,events:notes,mutes:[mute]});
  await assert.rejects(stale,/ミュート/);
  assert.equal(repo.replacements.size,0);
  assert.equal(repo.events.size,0);
});
test('Home still requires contacts and mutes, flushes both together and skips own NIP-05 wait',async t=>{
  const h=relay(t);
  const settings={value:{...DEFAULTS,relays:[url],requestGapMs:0}};
  const repo=new Repository(h.storage,h.pool,settings);
  repo.profile=()=>assert.fail('self lookup must not gate Home');
  const social=new Social(repo,{pubkey:alice},settings,h.storage,h.pool);
  const work=social.loadAccount({feed:true});
  assert.equal(repo.batchTimer,null);
  await work;
  assert.ok(social.followingKnown);
  assert.deepEqual(repo.replacements.get('10000:'+alice),mute);
  assert.equal(h.requests().length,1);
  assert.deepEqual(h.requests()[0].message.slice(2).map(f=>f.kinds[0]).sort((a,b)=>a-b),[3,10000]);
});
test('Fast request credit is per connection, replenishes over time and never accelerates a regular request',t=>{
  let now=100000;
  t.mock.method(Date,'now',()=>now);
  const relay=new RelayConnection(url,{get:async()=>null},{gap:1200});
  relay.socket={readyState:1,send(){}};
  const send=fast=>{now=Math.max(now,relay.nextSend(fast,1200));relay.send(['REQ','test',...filters],fast);relay.send(['CLOSE','test']);return now-100000;};
  assert.deepEqual(Array.from({length:8},()=>send(true)),[0,200,400,600,1200,2400,3600,4800]);
  assert.equal(send(false),6000);
  assert.equal(send(false),7200);
  assert.equal(send(true),8400);
  now+=15000;
  assert.equal(send(true),23400);
  assert.equal(send(true),23600);
  assert.equal(relay.nextSend(false,2500)-now,2500);
});
test('A custom pre-existing gap is strict by default. The feed-only switch is configurable and validated',()=>{
  assert.equal(validateSettings({}).fastFeed,true);
  assert.equal(validateSettings({requestGapMs:800}).fastFeed,false);
  assert.equal(validateSettings({requestGapMs:3000}).fastFeed,false);
  assert.equal(validateSettings({fastFeed:false}).fastFeed,false);
  assert.equal(validateSettings({requestGapMs:3000,fastFeed:true}).fastFeed,true);
  assert.throws(()=>validateSettings({fastFeed:'yes'}),/fastFeed/);
});
test('Old serialized 80-row migration is recognized even before the fast setting existed',t=>{
  const old=validateSettings({batchSize:80});delete old.fastFeed;delete old.preconnectRelays;
  const raw=JSON.stringify(old);
  const map=new Map([[storagePrefix()+'settings',raw],['nostr_batch_size','80']]);
  const prior=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>map.get(k)??null}});
  t.after(()=>prior?Object.defineProperty(globalThis,'localStorage',prior):delete globalThis.localStorage);
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({batchSize:30})}));
  return new Settings().load().then(s=>{assert.equal(s.batchSize,30);assert.equal(s.fastFeed,true);});
});

test('An ordinary read cannot grant another initial burst or bypass a pending cooldown',async t=>{
  let now=100000;
  t.mock.method(Date,'now',()=>now);
  const relay=new RelayConnection(url,{get:async()=>null,set:async()=>true},{gap:1200});
  relay.socket={readyState:1,send(){}};
  const times=[true,true,true,true,true,false,true,true,true].map(fast=>{
    now=Math.max(now,relay.nextSend(fast,1200));
    relay.send(['REQ','test',...filters],fast);
    return now-100000;
  });
  assert.deepEqual(times,[0,200,400,600,1200,2400,3600,4800,6000]);
  await relay.penalize('rate-limited: wait',true);
  await assert.rejects(relay.query(filters,null,{fast:true}),/rate-limited/);
  await relay.queue;
  clearTimeout(relay.idleTimer);
});
test('A healthy session avoids storage writes. A recovered relay clears its saved penalty once',async()=>{
  const deleted=[];
  const relay=new RelayConnection(url,{get:async()=>null,set:async()=>true,delete:async k=>deleted.push(k)});
  await relay.ready;
  await relay.succeeded();
  assert.deepEqual(deleted,[]);
  await relay.penalize('error: network');
  await relay.succeeded();
  await relay.succeeded();
  assert.deepEqual(deleted,['health:'+url]);
});

test('Opt-in setup opens only the selected connections, with zero frames and one socket for a later click',async t=>{
  assert.equal(validateSettings({}).preconnectRelays,false);
  assert.equal(validateSettings({preconnectRelays:true}).preconnectRelays,true);
  assert.throws(()=>validateSettings({preconnectRelays:'true'}),/preconnectRelays/);
  const h=relay(t);
  await Promise.all([h.pool.preconnect({relays:[url,url],gap:0}),h.pool.preconnect({relays:[url],gap:0})]);
  assert.equal(h.sockets.length,1);
  assert.deepEqual(h.messages,[]);
  const c=h.pool.connections.get(url);
  assert.ok(c.idleTimer);
  assert.equal(c.lastSent,0);
  const response=await h.pool.query(options);
  assert.ok(response.complete);
  assert.equal(h.sockets.length,1);
  assert.deepEqual(h.messages.map(m=>m.message[0]),['REQ','CLOSE']);
});
test('Preconnection respects existing rate limits without sending or resetting the penalty',async t=>{
  const h=relay(t);
  await h.storage.set('health:'+url,{failures:2,reason:'rate-limited: wait',until:Date.now()+60000});
  await h.pool.preconnect({relays:[url]});
  assert.equal(h.sockets.length,0);
  assert.equal(h.pool.stats().relays[0].failures,2);
  assert.deepEqual(h.messages,[]);
});
test('Clicking during preconnection reuses the pending handshake and counts a single REQ',async t=>{
  const h=relay(t);
  const c=h.pool.connection(url,0);
  await c.ready;
  const makeSocket=c.socketFactory;
  let release;
  c.socketFactory=address=>{
    const socket=makeSocket(address);
    let ready=0;
    Object.defineProperty(socket,'readyState',{get:()=>ready,set:value=>{if(value!==1)ready=value;}});
    Object.defineProperty(socket,'onopen',{set:fn=>{release=()=>{ready=1;fn();};},get:()=>undefined});
    return socket;
  };
  const setup=h.pool.preconnect({relays:[url],gap:0});
  await Promise.resolve();
  const result=h.pool.query(options);
  await new Promise(r=>setTimeout(r,5));
  assert.equal(h.sockets.length,1);
  assert.deepEqual(h.messages,[]);
  release();
  await setup;
  assert.ok((await result).complete);
  assert.equal(h.requests().length,1);
  assert.equal(h.sockets.length,1);
});
