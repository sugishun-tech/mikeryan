/** Publication and delivery-state regressions; no real relays or account. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../js/auth/session.js';
import { Social } from '../js/social/service.js';
import { isRetryableDelivery, normalizeDelivery } from '../js/social/delivery.js';
import { Emitter } from '../js/core/utils.js';

// Recorded with tests/fixture_signer.py, default public test key, timestamp 100.
// Retry verifies the stored event before handing it to the mocked transport.
const owner='f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9', target='2'.repeat(64);
const relays=['wss://a.example/','wss://b.example/','wss://c.example/'];
const event={
  id:'f9d459229eff601e6ccdeb593ba674d1acd287740e9d48e0cce5dc3f77a096fd',
  pubkey:owner,created_at:100,kind:1,content:'post',tags:[['client','舞久雷庵']],
  sig:'86c4769a9df135c228288d2dc94de058c4e8a520eb80eac14a7a876f368a86a60f690d26e211eda54e45bd07e521a1a2b99a1fba60938e276ad23b45e9433cf8'
};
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

for(const field of ['content','tags','sig','pubkey'])test(`NIP-07: changed ${field} cannot reach the outbox or transport`,async()=>{
  const altered={...event,[field]:{content:'changed',tags:[['p',target]],sig:'0'.repeat(128),pubkey:target}[field]};
  const h=harness(),session=new Session();
  session.pubkey=owner;session.extension=async()=>({getPublicKey:async()=>owner,signEvent:async()=>altered});
  h.social.session=session;
  await assert.rejects(h.social.publish({kind:1,content:event.content,created_at:event.created_at,tags:[]}),/署名/);
  assert.equal(h.calls.length,0);assert.equal(h.values.size,0);
});

test('Late acknowledgements update only the original account outbox',async()=>{
  let start,finish;
  const started=new Promise(resolve=>{start=resolve;});
  const h=harness(()=>new Promise(resolve=>{finish=resolve;start();}));
  const job=h.social.sendSigned(event);
  await started;
  h.social.session.pubkey=target;h.social.session.epoch++;
  finish({results:[{relay:relays[0],accepted:true},{relay:relays[1],accepted:false,reason:'timeout'}]});
  assert.deepEqual(await job,event);
  const [row]=await h.storage.get(`outbox:${owner}`);
  assert.equal(row.results.filter(r=>r.accepted).length,1);
  assert.equal(row.results.filter(isRetryableDelivery).length,2);
  assert.equal(await h.storage.get(`outbox:${target}`),undefined);
  assert.equal(h.published.length,0);assert.equal(h.notices.length,0);assert.equal(h.deliveries.length,0);
});

test('Retry cannot send to a relay added to the stored record since the user saw it',async()=>{
  const h=harness();
  const shown=[{relay:relays[0],accepted:false,reason:'timeout'}];
  await h.storage.set(`outbox:${owner}`,[{event,time:1,results:[...shown,{relay:relays[1],accepted:false}]}]);
  await assert.rejects(h.social.retry(event,shown),/送信先|リレー/);
  assert.equal(h.calls.length,0);assert.equal(h.signs.length,0);
});

test('A malformed stored acknowledgement cannot authorize a retry or count as success',async()=>{
  const h=harness();
  const results=[{relay:relays[0],accepted:'false'},{relay:relays[1],accepted:false}];
  await h.storage.set(`outbox:${owner}`,[{event,time:1,results}]);
  await assert.rejects(h.social.retry(event),/送信記録|検証/);
  assert.equal(h.calls.length,0);assert.equal(h.deliveries.length,0);
});

test('A retry with one malformed sibling keeps both records until the relay confirms',async()=>{
  const h=harness(async()=>({results:[]}));
  await h.storage.set(`outbox:${owner}`,[null,{event,time:1,results:[{relay:relays[0],accepted:false}]}]);
  await assert.rejects(h.social.retry(event),/受理を確認できません/);
  assert.equal(h.calls.length,1);assert.equal((await h.storage.get(`outbox:${owner}`)).length,2);
});

for(const first of ['retry','sendSigned'])test('Two tabs cannot race a retry against '+first+' of the same signed note',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const held=new Set();
  const locks={async request(name,options,task){
    if(typeof options==='function'){task=options;options={};}
    if(held.has(name)){assert.equal(options.ifAvailable,true);return task(null);}
    held.add(name);
    try{return await task({name});}finally{held.delete(name);}
  }};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}});
  t.after(()=>descriptor?Object.defineProperty(globalThis,'navigator',descriptor):delete globalThis.navigator);
  let started,finish;
  const sending=new Promise(resolve=>started=resolve);
  const a=harness(async({relays})=>{started();await new Promise(resolve=>finish=resolve);
    return {results:relays.map(relay=>({relay,accepted:true}))};});
  const b=harness();b.social.storage=a.storage;
  const key='outbox:'+owner;
  await a.storage.set(key,[{event,time:1,results:[{relay:relays[0],accepted:false,reason:'timeout'}]}]);
  const pending=a.social[first](event);await sending;
  try{
    await assert.rejects(b.social.retry(event),/別のタブ/);
    assert.equal(b.calls.length,0);
  }finally{finish();await pending;}
  assert.deepEqual(await a.storage.get(key),[]);
  await b.social.retry(event);
  assert.equal(b.calls.length,0);
  assert.equal(held.size,0);
});
