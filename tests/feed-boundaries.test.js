import test from 'node:test';
import assert from 'node:assert/strict';
import { EventPager } from '../js/feed/pagination.js';
import { FeedView } from '../js/feed/view.js';
import { readPage } from '../js/network/page.js';
import { matchesFilter, sortEvents, Emitter } from '../js/core/utils.js';
import { LIMITS, DEFAULTS } from '../js/core/config.js';
import { Moderation } from '../js/feed/moderation.js';
import { Posts } from '../js/ui/posts.js';
import { installDOM } from './helpers/dom-fixture.js';

const key=n=>n.toString(16).padStart(64,'0');
const note=(n,time,author=1)=>({id:key(n),kind:1,created_at:time,pubkey:key(author),content:'note '+n,tags:[]});
function wire(streams, size=30, cap=Infinity) {
  const calls=[];
  let failAfter=Infinity;
  const pager=new EventPager(async filters=>{
    const events=[], sources=[];
    for(const [relay,stream] of streams.entries())for(const filter of filters){
      const result=await readPage({query:async ([f])=>{
        calls.push({relay,...f});
        assert.ok(Number.isInteger(f.until) && (f.since==null || Number.isInteger(f.since)));
        assert.ok(f.limit>0 && f.limit<=LIMITS.maxPageLimit);
        return sortEvents(stream.filter(e=>matchesFilter(e,f))).slice(0,Math.min(cap,f.limit)).reverse();
      }},filter);
      sources.push({relay,...result.source});events.push(...result.events);
    }
    return {complete:calls.length<failAfter, events:events.reverse(),sources,errors:[]};
  },[{kinds:[1]}],size);
  return {pager,calls,fail:n=>{failAfter=n;}};
}

test('Up crosses a long gap after the first 29 rows within one click',async()=>{
  const early=Array.from({length:31},(_,i)=>note(i+1,99+i));
  const late=Array.from({length:100},(_,i)=>note(50+i,10000+i));
  const {pager,calls}=wire([[...early,...late]]);
  await pager.load('latest',null,100);
  // Count Up separately from the short two-row initial history. Latest
  // also confirms its final second is complete before reporting exhaustion.
  assert.ok(calls.length<=3);
  calls.length=0;
  assert.deepEqual(await pager.load('newer',null,10100),[late[0],...early.slice(2).reverse()]);
  assert.ok(calls.length<=4);
});

test('Up counts all 80 raw posts in 30/30/20 pages before applying any display rule',async()=>{
  const known=[note(1,1000),note(2,999)];
  for(const peers of [1,2])for(const ties of [1,80]){
    const fresh=Array.from({length:80},(_,i)=>note(100+i,1001+Math.floor(i/ties),9));
    const stream=[...known,...fresh];
    const {pager}=wire(peers===1?[stream]:[stream,stream.filter((_,i)=>i%2===0)]);
    assert.deepEqual(await pager.load('latest',null,1000),known);
    const settings=new Emitter();
    settings.value={...DEFAULTS,mutedPubkeys:[key(9)],hideIncompleteProfiles:false,muteContentPatterns:[]};
    const mod=new Moderation(settings,{verification:()=>null,replacements:new Map()},{pubkey:null});
    let left=80;
    for(const n of [30,30,20,0]){
      const page=await pager.load('newer',null,1100);
      assert.deepEqual(page,sortEvents(fresh).slice(left-n,left));
      assert.equal(page.filter(e=>!mod.muted(e)).length,0);
      left-=n;
      assert.equal(pager.events.size,known.length+80-left);
    }
  }
});

test('Up preserves the single-query path for 30 new posts plus the known anchor',async()=>{
  const rows=Array.from({length:32},(_,i)=>note(i+1,999+i));
  const {pager,calls}=wire([rows]);
  await pager.load('latest',null,1000);
  calls.length=0;
  assert.deepEqual(await pager.load('newer',null,1030),rows.slice(2).reverse());
  assert.equal(calls.length,1);
});

test('A clipped Up reply reaching only the first known ID still finds a late larger ID',async()=>{
  for(const [cap,knownIDs] of [[30,[1]],[30,[1,3]],[10,[1,3]],[30,[1,3,4]]]){
    const stream=[...knownIDs.map(id=>note(id,1000)),note(5,999)];
    const {pager}=wire([stream],30,cap);
    await pager.load('latest',null,1000);
    const late=note(2,1000);
    const newer=Array.from({length:cap-1},(_,i)=>note(10+i,1001+i));
    stream.push(late,...newer);
    assert.deepEqual(await pager.load('newer',null,1030),[...newer].reverse().concat(late));
    assert.deepEqual(await pager.load('newer',null,1030),[]);
    assert.equal(pager.events.size,stream.length);
  }
});

test('Up warns instead of jumping beyond an unresolved flood of late IDs in a previously read second',async()=>{
  const stream=[note(1,1000),note(2,999)];
  const {pager}=wire([stream],30,30);
  await pager.load('latest',null,1000);
  stream.push(...Array.from({length:80},(_,i)=>note(10+i,1000)),note(100,1001));
  assert.deepEqual(await pager.load('newer',null,1001),[]);
  assert.match(pager.warning,/件数制限/);
  assert.equal(pager.edge('newer'),stream[0]);
  assert.equal(pager.events.size,2);
});

test('A backwards clock never opens a hole in the lower timeline',async()=>{
  const stream=Array.from({length:20},(_,i)=>note(i+1,100-i));
  const {pager,calls}=wire([stream],3);
  await pager.load('latest',null,100);
  assert.deepEqual(await pager.load('older',null,95),stream.slice(3,6));
  assert.equal(calls[1].until,98);
  assert.deepEqual(await pager.load('older',null,100),stream.slice(6,9));
});

test('Burst Up with a tiny silent relay cap commits a contiguous page',async()=>{
  const stream=Array.from({length:1000},(_,i)=>note(i+1,2000-i));
  const {pager}=wire([stream],30,3);
  pager.events.set(stream[900].id,stream[900]);
  assert.deepEqual(await pager.load('newer',null,2000),stream.slice(870,900));
});

test('Partial failure of a later range must not consume earlier rows or replace Latest',async()=>{
  const stream=Array.from({length:100},(_,i)=>note(i+1,1000+i));
  const {pager,fail}=wire([stream],5);
  pager.events.set(stream[0].id,stream[0]);
  fail(2);
  assert.deepEqual(await pager.load('newer',null,1200),[]);
  assert.deepEqual([...pager.events.values()],[stream[0]]);
  fail(Infinity);
  assert.deepEqual(await pager.load('newer',null,1200),stream.slice(1,6).reverse());
  const capped=wire([stream],10,3);
  capped.pager.events.set(stream[0].id,stream[0]);
  capped.fail(4);
  assert.deepEqual(await capped.pager.load('latest',null,1200),[]);
  assert.deepEqual([...capped.pager.events.values()],[stream[0]]);
});

test('An inserted local note cannot leap over an unread remote backlog or use up a page slot',async()=>{
  const stream=Array.from({length:11},(_,i)=>note(i+1,1000+i));
  const {pager}=wire([stream],3);
  await pager.load('latest',null,1002);
  pager.insert(stream[9]);
  assert.equal(pager.edge('newer'),stream[2]);
  assert.deepEqual(await pager.load('newer',null,1010),stream.slice(3,6).reverse());
  assert.deepEqual(await pager.load('newer',null,1010),stream.slice(6,9).reverse());
  assert.deepEqual(await pager.load('newer',null,1010),[stream[10]]);
  assert.equal(pager.localIds.size,0);
  assert.deepEqual(sortEvents([...pager.events.values()]),stream.slice().reverse());
});

test('A previously unresolved server cap can be lifted without resetting the page',async()=>{
  const rows=Array.from({length:100},(_,i)=>note(i+1,100));
  const source=rows.slice(0,3);
  const {pager}=wire([source]);
  pager.events.set(rows[60].id,rows[60]);
  assert.deepEqual(await pager.load('newer',null,100),[]);
  assert.match(pager.warning,/件数制限/);
  source.push(...rows.slice(3));
  assert.deepEqual(await pager.load('newer',null,101),rows.slice(30,60));
});

test('Randomized multi-relay order, repeated ties, overlapping streams and configured page sizes',async()=>{
  let state=20261212;
  const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/2**32);
  for(let seed=0;seed<80;seed++){
    const size=[1,2,3,5,10,30,100,200][seed%8], seconds=[1,2,5,30,800,50000][Math.floor(seed/8)%6];
    const n=Math.min(350,4*size+12);
    const anchor=note(999,1000),old=note(998,999);
    const events=sortEvents(Array.from({length:n},(_,i)=>note(1+i,1001+Math.floor(random()*seconds))));
    const a=events.filter(()=>random()<.7), b=events.filter(e=>!a.includes(e)||random()<.4);
    const {pager}=wire([[...a,anchor,old],[...b,anchor,old]],size);
    pager.events.set(anchor.id,anchor);pager.events.set(old.id,old);
    for(let end=n;end>0;end-=size){
      const page=await pager.load('newer',null,1001+seconds);
      assert.deepEqual(page,events.slice(Math.max(0,end-size),end),'Up seed '+seed);
    }
    assert.equal(pager.events.size,n+2);
    assert.deepEqual(await pager.load('newer',null,1001+seconds),[],'No duplicate seed '+seed);
    const all=[...events,anchor,old];
    assert.deepEqual(await pager.load('latest',null,1001+seconds),all.slice(0,size));
    for(let i=size;i<all.length;i+=size)
      assert.deepEqual(await pager.load('older',null,1001+seconds),all.slice(i,i+size),'Down seed '+seed);
    assert.deepEqual(await pager.older(),[]);
    assert.equal(pager.exhausted,true);
  }
});

test('Explicit local and public key mutes hide verified authors, forced patterns avoid profile reads',()=>{
  const settings=new Emitter(); settings.value={...DEFAULTS,mutedPubkeys:[key(1)],muteContentPatterns:['raw[[@]]','normal']};
  const session={pubkey:key(3)},repo={verification:()=>({state:'valid'}),peekProfile:()=>({}),
    replacements:new Map([['10000:'+key(3),{tags:[['p',key(2)]]}]])};
  const moderation=new Moderation(settings,repo,session);
  const view=Object.assign(Object.create(FeedView.prototype),{moderate:true,app:{settings,repo,session,moderation}});
  for(const event of [note(3,11,1),note(4,10,2),{...note(5,12,4),content:'raw'}]){
    assert.equal(view.candidate(event),false);assert.equal(view.visible(event),false);
  }
  assert.equal(view.visible({...note(6,12,4),content:'normal'}),true);
  view.notification=true;
  assert.equal(view.visible(note(4,10,2)),false);
  view.moderate=false;
  assert.equal(view.visible(note(3,11,1)),false);
});

test('Muted preview text stays hidden on cache hits and manual fetches',async t=>{
  const dom=installDOM(t), event=note(123,20);
  const app={repo:{events:new Map([[event.id,event]]),peekProfile:()=>({}),event:async()=>event},
    moderation:{pubkeyMuted:()=>true,muted:()=>true}};
  const posts=new Posts(app);
  assert.match(posts.preview(event.id,'read').textContent,/非表示/);
  app.repo.events.clear();
  const clicked=posts.preview(event.id,'read');document.body.append(clicked);
  clicked.children[0].click();await dom.flush();
  assert.match(clicked.textContent,/非表示/);assert.ok(!clicked.textContent.includes(event.content));
  posts.reset();
});

test('Long timelines locate the scroll anchor in logarithmic layout reads',()=>{
  let measurements=0;
  const children=Array.from({length:10000},(_,i)=>({dataset:{eventId:key(i)},getBoundingClientRect(){
    measurements++;return {top:100*(i-8000)+72,bottom:100*(i-8000)+172};
  }}));
  const view=Object.assign(Object.create(FeedView.prototype),{list:{children},nodes:{size:10000},toolbar:{getBoundingClientRect:()=>({bottom:110})}});
  globalThis.window={scrollY:800000};
  try {
    assert.deepEqual(view.scrollAnchor(),{id:key(8000),top:72});
    assert.ok(measurements<=16);
  } finally { delete globalThis.window; }
});

test('Latest can distinguish a new larger ID from an unfinished second at page size one',async()=>{
  const stream=[note(10,99),note(20,100)];
  const {pager}=wire([stream],1);
  assert.deepEqual(await pager.load('latest',null,100),[stream[1]]);
  assert.equal(pager.events.size,1);
  stream.push(note(30,100));
  assert.deepEqual(await pager.load('newer',null,100),[stream[2]]);
  stream.push(note(40,100));
  await pager.load('latest',null,100);
  assert.deepEqual(await pager.load('newer',null,100),[]);
  assert.deepEqual(await pager.older(),[stream[2]]);
});

test('Late IDs at the lower second can fall on either side of the last seen ID',async()=>{
  const stream=[note(10,100),note(30,99),note(50,98)];
  const {pager}=wire([stream],2);
  await pager.load('latest',null,100);
  stream.push(note(20,99),note(40,99));
  assert.deepEqual(await pager.older(),[stream[3],stream[4]]);
  assert.deepEqual(await pager.older(),[stream[2]]);
  assert.equal(pager.events.size,5);
});

test('Down on a capped relay fills the page with inclusive, sized continuations and no exploratory REQ',async()=>{
  for(const [cap,count] of [[Infinity,1],[30,2],[15,3],[10,4]]){
    const stream=Array.from({length:100},(_,i)=>note(i+1,1000-i));
    const {pager,calls}=wire([stream],30,cap);
    await pager.load('latest',null,1000);
    calls.length=0;
    assert.deepEqual(await pager.older(),stream.slice(30,60));
    assert.equal(calls.length,count);
    assert.equal(calls[0].until,971);
    assert.ok(calls.every(c=>c.limit>1));
    if(cap===30)assert.deepEqual(calls.map(c=>c.limit),[31,2]);
  }
});
test('A relay that stops returning older rows during a continuation cannot be skipped in a merge',async()=>{
  const all=Array.from({length:100},(_,i)=>note(i+1,1000-i));
  const calls=[];
  const source=await readPage({query:async ([f])=>{
    calls.push(f);
    return all.filter(e=>matchesFilter(e,f)).slice(0,calls.length===1?25:1);
  }},{kinds:[1],until:1000,limit:31});
  assert.equal(source.source.blocked,true);
  assert.equal(source.source.exhausted,false);
  assert.deepEqual(source.events,all.slice(0,25));
  assert.deepEqual(calls.map(c=>c.until),[1000,976,975]);
});
test('Short last histories and conservative termination never turn the probe into a post',async()=>{
  for (const n of [0,1,7,8,15,29]) {
    const rows=Array.from({length:30+n},(_,i)=>note(i+1,1000-i));
    const {pager}=wire([rows],30);
    await pager.load('latest',null,1000);
    assert.deepEqual(await pager.older(),rows.slice(30));
    assert.equal(pager.exhausted,true);
    assert.equal(pager.warning,'');
  }
});

test('200 seeded capped Down histories stay contiguous across peers despite ties and overlapping tails',async()=>{
  let state=7726004;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32);
  for(let seed=0;seed<200;seed++){
    const size=[1,3,5,10,30,50,100,200][seed%8],cap=[3,6,10,15,20,30,50,100][Math.floor(seed/8)%8];
    const maxTies=Math.min(cap-1,7);
    let time=7000,run=0;
    const all=Array.from({length:Math.floor(40+random()*200)},(_,i)=>{
      if(++run>maxTies || random()<.42){time-=1+Math.floor(10*random());run=1;}
      return note(i+1,time);
    });
    const a=all.filter(()=>random()<.65),b=all.filter(row=>!a.includes(row)||random()<.3);
    const {pager}=wire(seed%2 ? [a,b] : [all],size,cap);
    let consumed=0;
    for(let i=0;i<all.length+2 && !pager.exhausted;i++){
      const page=await pager.load(i?'older':'latest',null,8000);
      assert.ok(page.length || consumed===all.length,'stalled seed '+seed);
      assert.ok(page.length<=size);
      assert.deepEqual(page,all.slice(consumed,consumed+page.length),'gap at seed '+seed+' row '+consumed);
      consumed+=page.length;
    }
    assert.equal(pager.exhausted,true,'end '+seed);
    assert.equal(consumed,all.length,'coverage '+seed);
  }
});

test('An empty history below a clipped final second must not hide the last three IDs',async()=>{
  const rows=Array.from({length:18},(_,i)=>note(i+1,1000-Math.min(11,i)));
  const {pager}=wire([rows],100,15);
  pager.events.set(rows[0].id,rows[0]);
  assert.deepEqual(await pager.older(),rows.slice(1));
  assert.equal(pager.exhausted,true);
  assert.equal(pager.edge('older').id,rows.at(-1).id);
});
