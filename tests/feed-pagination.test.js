import test from 'node:test';
import assert from 'node:assert/strict';
import {FeedView} from '../js/feed/view.js';
import {EventPager} from '../js/feed/pagination.js';
import {matchesFilter, sortEvents} from '../js/core/utils.js';

const event=(n,time)=>({id:n.toString(16).padStart(64,'0'),kind:1,pubkey:'a'.repeat(64),created_at:time,tags:[],content:`post ${n}`});
function setup(t,data,anchor,{query,visible=true}={}) {
  const calls=[],positions=[],renders=[],scrolls=[];
  const old=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:{scrollY:400,scrollTo:value=>scrolls.push(value)}});
  t.after(()=>old?Object.defineProperty(globalThis,'window',old):delete globalThis.window);
  const feed=Object.create(FeedView.prototype);
  Object.assign(feed,{dead:false,host:{isConnected:true},operation:null,nodes:new Map(),moderate:false,notification:false,
    buttons:{older:{},newer:{},latest:{}},toolbar:{setAttribute(){},removeAttribute(){}},status:{textContent:''},
    start:{getBoundingClientRect:()=>({top:-400})},screen:anchor,position:anchor?{id:anchor.id,top:120}:null,
    app:{posts:{beginRead(){}},repo:{accept:async()=>{},decorate:async()=>({events:[],complete:true})},settings:{value:{hideIncompleteProfiles:false}}}});
  const result=filters=>({events:sortEvents(filters.flatMap(f=>sortEvents(data.filter(e=>matchesFilter(e,f))).slice(0,f.limit))),complete:true,errors:[]});
  feed.pager=new EventPager(async filters=>{calls.push(filters);return query?query(filters,result):result(filters);},[{kinds:[1]}]);
  const load=feed.pager.load.bind(feed.pager);feed.pager.load=(direction,at)=>load(direction,at,2000);
  if(anchor)feed.pager.events.set(anchor.id,anchor);
  feed.scrollAnchor=()=>feed.position;
  feed.restorePosition=position=>positions.push(position);
  feed.render=options=>{renders.push(options);feed.nodes=new Map(visible?feed.pager.events:[]);};feed.candidate=()=>true;feed.visible=()=>visible;
  return {feed,calls,positions,renders,scrolls};
}

test('Repeated up clicks advance the query boundary while the viewport card stays fixed',async t=>{
  const anchor=event(1,1000),data=[anchor,...Array.from({length:200},(_,i)=>event(i+2,1001+i))];
  const {feed,calls}=setup(t,data,anchor);
  await feed.read('newer');
  const firstBoundary=feed.pager.edge('newer'),firstCalls=calls.length;
  assert.equal(firstBoundary.created_at,1030);
  assert.deepEqual([...feed.pager.events.keys()].sort(),data.slice(0,31).map(e=>e.id).sort());
  assert.equal(feed.pager.search,null);
  await feed.read('newer');
  assert.equal(calls[firstCalls][0].since,firstBoundary.created_at);
  assert.equal(feed.pager.edge('newer').created_at,1060);
  assert.equal(feed.screen,anchor,'the viewport position is not advanced with the network cursor');
});

test('Repeated down clicks continue beyond both visible and fully hidden pages',async t=>{
  for(const visible of [true,false]){
    const anchor=event(1,1000),data=[anchor,...Array.from({length:100},(_,i)=>event(i+2,999-i))];
    const {feed,calls}=setup(t,data,anchor,{visible});
    await feed.read('older');const count=calls.length,boundary=feed.pager.edge('older');
    assert.equal(boundary.created_at,970);
    await feed.read('older');
    assert.equal(calls[count][0].until,970);
    assert.equal(feed.pager.edge('older').created_at,940);
  }
});

test('Moving the viewport does not rewind the oldest fetched boundary',async t=>{
  const anchor=event(1,1000),data=[anchor,...Array.from({length:100},(_,i)=>event(i+2,999-i))];
  const {feed,calls}=setup(t,data,anchor);
  await feed.read('older');const count=calls.length;
  feed.screen=data[10];feed.position={id:data[10].id,top:120};
  await feed.read('older');
  assert.equal(calls[count][0].until,data[30].created_at);
  assert.equal(feed.pager.events.size,61);
});

test('A reader scrolling during a request keeps the new screen position without rewinding the read boundary',async t=>{
  const anchor=event(1,1000),data=[anchor,...Array.from({length:100},(_,i)=>event(i+2,999-i))];
  let release;
  const {feed,positions}=setup(t,data,anchor,{query:(filters,result)=>new Promise(resolve=>{release=()=>resolve(result(filters));})});
  const operation=feed.read('older');
  feed.screen=data[20];feed.position={id:data[20].id,top:77};
  release();await operation;
  assert.deepEqual(positions.at(-1),{id:data[20].id,top:77});
  assert.equal(feed.pager.edge('older').created_at,970);
});

test('A failed latest read preserves screen position, timeline and continuation',async t=>{
  const anchor=event(1,1000),{feed,scrolls,renders}=setup(t,[anchor],anchor,{query:async()=>({events:[],complete:false,errors:[{reason:'offline'}]})});
  feed.pager.downSearch={anchor:anchor.id,limit:90};
  await feed.read('latest');
  assert.deepEqual(scrolls,[]);assert.equal(feed.pager.events.get(anchor.id),anchor);
  assert.equal(feed.pager.downSearch.limit,90);assert.equal(renders.length,0,'failed latest leaves mounted DOM untouched');
});

test('A successful latest read resets both directions and scrolls to the start',async t=>{
  const anchor=event(1,1000),{feed,scrolls,renders}=setup(t,[anchor,event(2,1500)],anchor);
  feed.pager.search={anchor:anchor.id,blocked:true};feed.pager.downSearch={anchor:anchor.id,limit:90};
  await feed.read('latest');
  assert.equal(feed.pager.search,null);assert.equal(feed.pager.downSearch,null);assert.equal(renders.at(-1).reset,true);assert.equal(scrolls.length,1);
});

test('Refused optional profile reads neither throw nor force the same post page to retry',async t=>{
  const anchor=event(1,1000),data=[anchor,event(2,999)];
  const {feed}=setup(t,data,anchor,{visible:false});
  feed.moderate=true;feed.app.settings.value.hideIncompleteProfiles=true;
  feed.app.repo.knownProfile=()=>null;
  feed.app.repo.decorate=async()=>({events:[],complete:false,errors:[],ignored:[{relay:'wss://notes-only.example/',reason:'unsupported: kind 0'}]});
  await feed.read('older');
  assert.equal(feed.pager.events.has(data[1].id),true);
  assert.equal(feed.pager.edge('older').id,data[1].id);
  assert.match(feed.status.textContent,/情報は省略/);
  assert.doesNotMatch(feed.status.textContent,/再試行/);
});

test('Adaptive page probes skip a refused relay for the rest of one button operation only',async t=>{
  const anchor=event(1,1000),data=[anchor,...Array.from({length:200},(_,i)=>event(i+2,1001+i))];
  const {feed}=setup(t,data,anchor),wire=[];
  const refused='wss://refused.example/',good='wss://good.example/';
  feed.app.repo.readRelays=()=>[refused,good];
  feed.app.repo.query=async(filters,{relays})=>{
    wire.push({filters,relays});
    return {events:sortEvents(filters.flatMap(f=>sortEvents(data.filter(e=>matchesFilter(e,f))).slice(0,f.limit))),
      complete:true,errors:[],...(relays.includes(refused)?{ignored:[{relay:refused,reason:'blocked: unsupported kind'}]}:{})};
  };
  let profileRelays;
  feed.app.repo.decorate=async()=>{profileRelays=feed.app.repo.readRelays();return {events:[],complete:true};};
  feed.pager.query=filters=>feed.queryPage(filters);
  await feed.read('newer');
  assert.ok(wire.length>1,'the fixture must require several adaptive probes');
  assert.deepEqual(wire[0].relays,[refused,good]);
  assert.ok(wire.slice(1).every(call=>JSON.stringify(call.relays)===JSON.stringify([good])));
  assert.deepEqual(profileRelays,[refused,good],'kind:0 decoration is independent of the feed-kind refusal');
  assert.equal(feed.ignoredReadRelays,null,'refusals are not cached across button operations');
  const before=wire.length;await feed.read('newer');
  assert.deepEqual(wire[before].relays,[refused,good],'a later explicit read re-evaluates the configured relays');
});

test('An operation with no remaining relay cannot claim a completed empty page',async t=>{
  const anchor=event(1,1000),{feed}=setup(t,[anchor],anchor);
  const relay='wss://refused.example/';feed.app.repo.readRelays=()=>[relay];
  feed.app.repo.query=()=>{throw Error('A refused relay must not be contacted again');};
  feed.ignoredReadRelays=new Map([[relay,{relay,reason:'blocked: unsupported kind'}]]);
  const result=await feed.queryPage([{kinds:[1],limit:30}]);
  assert.equal(result.complete,false);assert.deepEqual(result.events,[]);assert.equal(result.ignored.length,1);
});

test('A latest response cannot erase a post published while its request was pending',async t=>{
  const anchor=event(1,1000),remote=event(2,1500),published=event(3,2001);
  let release;
  const {feed}=setup(t,[remote],anchor,{query:(filters,result)=>new Promise(resolve=>{release=()=>resolve(result(filters));})});
  const operation=feed.read('latest');await feed.insert(published);release();await operation;
  assert.equal(feed.pager.events.get(published.id),published);
  assert.equal(feed.pager.events.get(remote.id),remote);
  assert.equal(feed.pager.events.has(anchor.id),false,'latest still replaces the old remote timeline');
  assert.equal(feed.readState,null,'operation bookkeeping must not become a post cache');
});

test('A metadata rollback preserves authored inserts without showing speculative page rows',async t=>{
  const anchor=event(1,1000),remote=event(2,1500),published=event(3,2001);
  const {feed,positions}=setup(t,[remote],anchor);
  let release,started;
  const decorating=new Promise(resolve=>{started=resolve;});
  feed.moderate=true;feed.app.settings.value.hideIncompleteProfiles=true;feed.app.repo.knownProfile=()=>null;
  feed.app.repo.decorate=()=>{started();return new Promise(resolve=>{release=()=>resolve({events:[],complete:false,errors:[{reason:'offline'}]});});};
  const painted=[];
  feed.render=({entries=feed.pager.events}={})=>painted.push([...entries.keys()]);
  const operation=feed.read('latest');await decorating;
  await feed.insert(published);
  assert.deepEqual(new Set(painted.at(-1)),new Set([anchor.id,published.id]),'an authored insert does not expose an uncommitted remote page');
  release();await assert.rejects(operation,/投稿者情報/);
  assert.deepEqual(new Set(feed.pager.events.keys()),new Set([anchor.id,published.id]));
  assert.deepEqual(new Set(painted.at(-1)),new Set([anchor.id,published.id]));
  assert.deepEqual(positions.at(-1),{id:anchor.id,top:120});
  assert.equal(feed.readState,null);
});

test('Inserting a published post preserves the current scroll anchor',async t=>{
  const anchor=event(1,1000),{feed,positions}=setup(t,[anchor],anchor);
  await feed.insert(event(2,1001));
  assert.deepEqual(positions,[{id:anchor.id,top:120}]);
});

test('Leaving a feed while notes are being accepted cancels all remaining profile work',async t=>{
  const anchor=event(1,1000),post=event(2,999);
  const {feed,renders}=setup(t,[anchor,post],anchor);
  let decorated=0;
  feed.app.repo.accept=async()=>{feed.dispose();};
  feed.app.repo.decorate=async()=>{decorated++;return {complete:true};};
  await feed.read('older');
  assert.equal(decorated,0);
  assert.equal(renders.length,0);
  assert.equal(feed.pager.edge('older'),anchor);
  assert.equal(feed.pager.transaction,null);
});

test('A stale read failure after account navigation does not surface on the new page',async t=>{
  const anchor=event(1,1000);
  let reject;
  const {feed,calls,renders}=setup(t,[anchor],anchor,{query:()=>new Promise((_,fail)=>{reject=fail;})});
  const pending=feed.read('newer');
  feed.dispose();
  reject(new Error('abandoned query'));
  await pending;
  assert.equal(feed.pager.edge('newer'),anchor);
  assert.equal(feed.pager.transaction,null);
  await feed.read('newer');
  assert.equal(calls.length,1);
  assert.equal(renders.length,0);
});
