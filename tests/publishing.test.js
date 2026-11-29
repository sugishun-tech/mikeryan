/** Publication and delivery-state regressions; no real relays or account. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Social } from '../js/social/service.js';
import { isRetryableDelivery, normalizeDelivery } from '../js/social/delivery.js';
import { Emitter } from '../js/core/utils.js';

const owner='1'.repeat(64), target='2'.repeat(64);
const relays=['wss://a.example/','wss://b.example/','wss://c.example/'];
const event={id:'3'.repeat(64),pubkey:owner,created_at:100,kind:1,content:'post',tags:[]};
const refusal=relay=>({relay,accepted:false,ignored:true,retryable:false,reason:'blocked: kind is not allowed'});
function harness(publish=async({relays})=>({results:relays.map(relay=>({relay,accepted:true}))})) {
  const values=new Map(),calls=[],signs=[],notices=[],deliveries=[],published=[];
  const storage={get:async key=>structuredClone(values.get(key)),set:async(key,value)=>{values.set(key,structuredClone(value));return true;}};
  const session={pubkey:owner,epoch:0,sign:async template=>{const signed={...event,...template};signs.push(signed);return signed;}};
  const repo=new Emitter();repo.generation=0;repo.replacements=new Map();repo.published=async value=>published.push(value);
  repo.replacement=async()=>null;
  const settings={value:{relays:[...relays],readRelayCount:1,requestGapMs:800}};
  const social=new Social(repo,session,settings,storage,{publish:async payload=>{calls.push(structuredClone(payload));return publish(payload);}});
  social.on('notice',notice=>notices.push(notice));social.on('delivery',result=>deliveries.push(result));
  return {social,repo,storage,settings,calls,signs,notices,deliveries,published,values};
}

test('A post is signed once and distributed to all distinct configured relays regardless of read count',async()=>{
  const h=harness();h.settings.value.relays.push('wss://A.example');
  const result=await h.social.post('post');
  assert.equal(h.signs.length,1);assert.equal(h.calls.length,1);assert.deepEqual(h.calls[0].relays,relays);
  assert.deepEqual(h.calls[0].event,result);assert.equal(h.deliveries[0].accepted,3);
});

test('A refused relay neither fails an accepted post nor creates a retry or partial-failure notice',async()=>{
  const h=harness(async({relays})=>({results:relays.map((relay,i)=>i?{relay,accepted:true}:refusal(relay))}));
  assert.equal((await h.social.sendSigned(event)).id,event.id);
  assert.equal(h.calls.length,1);assert.equal(h.notices.length,0);assert.equal(h.published.length,1);
  assert.deepEqual(await h.storage.get(`outbox:${owner}`),[]);
  assert.equal(h.deliveries[0].accepted,2);assert.equal(h.deliveries[0].ignored,1);assert.equal(h.deliveries[0].pending,0);
});

test('All refused destinations return no sent event, produce no error, and do not enter retry storage',async()=>{
  const h=harness(async({relays})=>({results:relays.map(refusal)}));
  assert.equal(await h.social.sendSigned(event),null);
  assert.equal(h.published.length,0);assert.equal(h.calls.length,1);assert.equal(h.notices.length,1);
  assert.match(h.notices[0],/送信は完了していません/);
  assert.deepEqual(await h.storage.get(`outbox:${owner}`),[]);
});

test('Manual retry sends the original signed event only to uncertain destinations',async()=>{
  let round=0;
  const h=harness(async({relays})=>({results:++round===1
    ? [{relay:relays[0],accepted:true},refusal(relays[1]),{relay:relays[2],accepted:false,reason:'timeout'}]
    : relays.map(relay=>({relay,accepted:true}))}));
  const sent=await h.social.post('post');await h.social.retry(sent);
  assert.equal(h.signs.length,1);assert.equal(h.calls.length,2);
  assert.deepEqual(h.calls[1].relays,[relays[2]]);assert.deepEqual(h.calls[1].event,h.calls[0].event);
  assert.deepEqual(await h.storage.get(`outbox:${owner}`),[]);
  assert.equal(h.deliveries[1].ignored,1);assert.equal(h.deliveries[1].accepted,2);
});

test('Legacy refused outbox rows are removed without a retry on upgrade',async()=>{
  const h=harness();
  await h.storage.set(`outbox:${owner}`,[{event,time:1,results:[{relay:relays[0],accepted:false,reason:'blocked: unsupported kind 7'}]}]);
  await h.social.retry(event);assert.equal(h.calls.length,0);
  assert.deepEqual(await h.storage.get(`outbox:${owner}`),[]);
});

test('Rate-limited and policy-denied results are terminal while socket failures stay retryable',()=>{
  for(const reason of ['rate-limited: slow down','auth-required: log in','restricted: owner only','kind 7 is not allowed'])
    assert.equal(isRetryableDelivery({accepted:false,reason}),false,reason);
  for(const reason of ['timeout','socket disconnected','worker stopped'])
    assert.equal(isRetryableDelivery({accepted:false,reason}),true,reason);
  assert.equal(isRetryableDelivery({accepted:false,retryable:true,reason:'restricted: local queue limit'}),true);
  const local=normalizeDelivery({relay:relays[0],accepted:false,retryable:true,reason:'restricted: local queue limit'});
  assert.equal(local.retryable,true);assert.equal(isRetryableDelivery(normalizeDelivery(local)),true);
  assert.deepEqual(normalizeDelivery({relay:relays[0],accepted:true,retryable:false,reason:'duplicate: saved'}),{relay:relays[0],accepted:true});
});

test('Provisional outbox updates cannot resurrect a terminal refusal',async()=>{
  const h=harness();
  await h.social.updateOutbox(event,[refusal(relays[0]),{relay:relays[1],accepted:false,reason:'timeout'}]);
  const result=await h.social.updateOutbox(event,[{relay:relays[0],accepted:false,reason:'送信結果を確認中'}]);
  assert.equal(result.results.find(r=>r.relay===relays[0]).ignored,true);
});

test('A transport exception preserves the signed event and performs no automatic retry',async()=>{
  const h=harness(async()=>{throw Error('worker stopped');});
  await assert.rejects(h.social.sendSigned(event),/受理を確認できません/);
  assert.equal(h.calls.length,1);
  const box=await h.storage.get(`outbox:${owner}`);assert.equal(box.length,1);
  assert.equal(box[0].event.id,event.id);assert.equal(box[0].results.filter(isRetryableDelivery).length,3);
});

test('A local display failure after acceptance does not turn a sent post into a failed post',async()=>{
  const h=harness();h.repo.published=async()=>{throw Error('metadata unavailable');};
  assert.equal((await h.social.sendSigned(event)).id,event.id);assert.equal(h.calls.length,1);
  assert.match(h.notices[0],/送信は完了/);assert.deepEqual(await h.storage.get(`outbox:${owner}`),[]);
});

test('A refused follow update preserves known following state and clears the busy marker',async()=>{
  const h=harness(async({relays})=>({results:relays.map(refusal)}));
  const current={...event,kind:3,tags:[['p',target]]};h.repo.replacement=async()=>current;
  h.social.following=new Set([target]);h.social.followingKnown=true;
  assert.equal(await h.social.toggleFollow(target),null);
  assert.deepEqual([...h.social.following],[target]);assert.equal(h.social.pending.size,0);
});

test('A refused public relay edit leaves the old relay list intact',async()=>{
  const h=harness(async({relays})=>({results:relays.map(refusal)}));
  const current={...event,kind:10002,tags:[['r',relays[0],'read']]};h.repo.replacement=async()=>current;
  const result=await h.social.changeRelay(owner,{action:'add',url:relays[1],mode:'write'});
  assert.equal(result.changed,false);assert.equal(result.rejected,true);
  assert.deepEqual(result.entries,[{url:relays[0],mode:'read'}]);
});
