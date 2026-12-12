import test from 'node:test';
import assert from 'node:assert/strict';
import { FeedView } from '../js/feed/view.js';
import { Moderation } from '../js/feed/moderation.js';
import { Repository } from '../js/core/repository.js';
import { DEFAULTS } from '../js/core/config.js';
import { Emitter } from '../js/core/utils.js';
import { installDOM } from './helpers/dom-fixture.js';

const key=n=>n.toString(16).padStart(64,'0');
const note=(n,author=1,at=5000-n)=>({id:key(n),kind:1,pubkey:key(author),created_at:at,content:'投稿',tags:[]});

function setup(t){
  installDOM(t);
  const settings=new Emitter(),session={pubkey:key(0)};
  settings.value={...DEFAULTS,muteContentPatterns:[]};
  const repo=new Repository(null,null,settings,{profileCache:{}});
  const app={repo,settings,session,moderation:new Moderation(settings,repo,session),posts:{
    render(event){
      const node=document.createElement('article');node.dataset.eventId=event.id;
      Object.defineProperty(node,'nextElementSibling',{get(){
        return this.parentNode?.children[this.parentNode.children.indexOf(this)+1]??null;
      }});
      return node;
    }
  }};
  const view=new FeedView(app,document.body,{key:'global',filters:[{kinds:[1]}]});
  const list=view.list,append=list.append.bind(list),check=view.visible.bind(view);
  const stats={checks:0,writes:0};
  Object.defineProperty(list,'firstElementChild',{get:()=>list.children[0]??null});
  list.append=(...nodes)=>{stats.writes++;append(...nodes);};
  list.insertBefore=(node,before)=>{
    stats.writes++;node.remove();
    const index=before?list.children.indexOf(before):list.children.length;
    assert.ok(index>=0,'the insertion anchor must be mounted');
    list.children.splice(index,0,node);node.parentNode=list;
  };
  view.visible=event=>{stats.checks++;return check(event);};
  const profile=(author,{id=author,complete=true,verified=false}={})=>repo.installProfile({
    event:{id:key(id+10000),kind:0,pubkey:key(author),content:complete?'{"name":"name","display_name":"Name"}':'{}'},
    verification:verified?{state:'valid'}:null
  });
  const render=(added,reset=false)=>{
    stats.checks=stats.writes=0;
    if(reset)view.pager.events.clear();
    for(const event of added)view.pager.events.set(event.id,event);
    view.render({added,reset});
    const mounted=list.children.map(node=>node.dataset.eventId).filter(Boolean);
    assert.deepEqual(mounted,view.visibleEvents.map(event=>event.id));
    return mounted.map(id=>parseInt(id,16));
  };
  return {view,repo,profile,render,stats};
}

test('Down with a new author checks only 30 more rows and appends them in one DOM operation',t=>{
  const {view,profile,render,stats}=setup(t);
  profile(1);
  render(Array.from({length:3000},(_,i)=>note(i+1)),true);
  const first=view.nodes.get(key(1));
  profile(2);
  const page=Array.from({length:30},(_,i)=>note(3001+i,2));
  assert.equal(render(page).length,3030);
  assert.deepEqual(stats,{checks:30,writes:1});
  assert.equal(view.nodes.get(key(1)),first);
});

test('Down still rechecks old hidden rows on metadata, verification, eviction and public mute changes',t=>{
  const {view,repo,profile,render}=setup(t);
  profile(1,{complete:false});
  assert.deepEqual(render([note(1)],true),[]);
  profile(1,{complete:false,verified:true});
  profile(2);
  assert.deepEqual(render([note(2,2)]),[1,2]);
  profile(1,{complete:false,verified:false});
  assert.deepEqual(render([note(3,2)]),[2,3]);
  profile(1,{id:3});
  assert.deepEqual(render([note(4,2)]),[1,2,3,4]);
  repo.replacements.delete('0:'+key(1));repo.profileRecords.delete(key(1));repo.profileEpoch++;
  assert.deepEqual(render([note(5,2)]),[2,3,4,5]);
  repo.replacements.set('10000:'+key(0),{tags:[['p',key(2)]]});
  assert.deepEqual(render([note(6,2)]),[]);
  assert.equal(view.list.children.length,1);
  assert.ok(view.list.firstElementChild.classList.contains('empty-state'));
  profile(3);
  assert.deepEqual(render([note(7,3)],true),[7]);
  assert.deepEqual([...view.renderedAuthors.keys()],[key(3)]);
});

test('An older page can append a run, merge a late tied ID, and skip duplicates and muted rows',t=>{
  const {profile,render}=setup(t);profile(1);
  assert.deepEqual(render([note(1),note(4,1,4000)],true),[1,4]);
  assert.deepEqual(render([note(6,1,4000),note(5,1,4000),note(3,1,4000),
    note(6,1,4000),note(7,2,3999),note(8,1,3998)]),[1,3,4,5,6,8]);
});

function gate(){
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  return {release,waiting};
}
const idle=()=>new Promise(resolve=>setImmediate(resolve));
const visibleIds=view=>view.visibleEvents.map(e=>parseInt(e.id,16));
function preview(t){
  const {view,profile,repo,render}=setup(t);
  const authorRead=gate(),answer=gate(),disks=[];
  profile(1);profile(2,{complete:false});
  render([note(1)],true);
  const rows=[note(2,3),note(3),note(4,2),note(5,4),note(6,5),note(7,3)];
  repo.replacements.set('10000:'+key(0),{tags:[['p',key(5)]]});
  repo.profileCache.get=async pk=>{
    disks.push(pk);
    if(pk!==key(4))return null;
    return {event:{id:key(400),kind:0,pubkey:pk,content:'{"name":"four","display_name":"four"}'}};
  };
  repo.network={query:async request=>{
    if(request.page)return {complete:true,events:rows,errors:[]};
    authorRead.release(request);
    return answer.waiting;
  }};
  return {view,repo,profile,answer,authorRead,rows,disks};
}
test('Down paints only eligible cached authors while the single unknown profile batch is pending',async t=>{
  const {view,repo,profile,answer,authorRead,disks}=preview(t);
  const read=view.read('older');
  const request=await authorRead.waiting;
  assert.deepEqual(request.filters,[{kinds:[0],authors:[key(3)],limit:1}]);
  assert.deepEqual(disks,[key(3),key(4)]);
  assert.deepEqual(visibleIds(view),[1,3,5]);
  assert.ok(view.buttons.older.disabled);
  assert.match(view.status.textContent,/2件を先に表示/);
  const node=view.nodes.get(key(3));
  profile(3);
  answer.release({complete:true,events:[],errors:[]});
  await read;
  assert.equal(repo.pending.size,0);
  assert.equal(view.nodes.get(key(3)),node);
  assert.deepEqual(visibleIds(view),[1,2,3,5,7]);
  assert.equal(view.pager.edge('older').id,key(7));
  assert.match(view.status.textContent,/6件を取得.*2件は表示条件/);
});
test('A failed Down profile lookup rolls back the partial view and edge but keeps a concurrent post',async t=>{
  const {view,answer,authorRead}=preview(t);
  const read=view.read('older');
  await authorRead.waiting;
  await view.insert(note(99,1,8000));
  assert.deepEqual(visibleIds(view),[99,1,3,5]);
  answer.release({complete:false,events:[],errors:[{relay:'test',reason:'timeout'}]});
  await assert.rejects(read,/投稿者情報/);
  assert.deepEqual(visibleIds(view),[99,1]);
  assert.equal(view.pager.edge('older').id,key(1));
  assert.equal(view.pager.events.size,2);
  assert.ok(!view.buttons.older.disabled);
});
function delayedVerification(t){
  const {repo,profile,view,render}=setup(t);
  const check=gate(),pending=gate();
  profile(1);render([note(1)],true);
  repo.installProfile({event:{id:key(901),kind:0,pubkey:key(2),content:'{"nip05":"test@example.com"}'}});
  repo.profileCache.put=async (event,{verification})=>({event,verification});
  repo.verifier={verify:async ()=>{pending.release();return check.waiting;}};
  const rows=[note(2,2),note(3,1),note(4,2)];
  repo.network={query:async()=>({complete:true,events:rows,errors:[]})};
  return {repo,view,check,pending};
}
test('Older is usable before slow NIP-05 completes and applies verified exceptions only on success',async t=>{
  const {view,check,pending}=delayedVerification(t);
  const read=view.read('older');
  await pending.waiting;
  await idle();
  assert.equal(view.operation,null);
  assert.equal(view.buttons.older.disabled,false);
  assert.deepEqual(visibleIds(view),[1,3]);
  assert.equal(view.pager.edge('older').id,key(4));
  assert.match(view.status.textContent,/NIP-05を確認中/);
  check.release({state:'valid'});
  await read;await idle();
  assert.deepEqual(visibleIds(view),[1,2,3,4]);
  assert.doesNotMatch(view.status.textContent,/確認中|非表示/);
});
test('Older verification failure never enables an exception or leaks a hidden row',async t=>{
  const {view,check}=delayedVerification(t);
  await view.read('older');
  check.release({state:'unknown'});
  await idle();
  assert.deepEqual(visibleIds(view),[1,3]);
  assert.match(view.status.textContent,/2件は表示条件/);
  assert.doesNotMatch(view.status.textContent,/確認中/);
});
test('Older NIP-05 completing during another read does not overwrite its status, mutes or retained position',async t=>{
  const {repo,view,check}=delayedVerification(t);
  await view.read('older');
  const next=gate();
  repo.network.query=()=>next.waiting;
  const read=view.read('older');
  repo.replacements.set('10000:'+key(0),{tags:[['p',key(2)]]});
  check.release({state:'valid'});
  await idle();
  assert.match(view.status.textContent,/読み込み中/);
  next.release({complete:true,events:[],errors:[]});
  await read;
  assert.deepEqual(visibleIds(view),[1,3]);
  assert.match(view.status.textContent,/この範囲/);
  assert.equal(view.pager.edge('older').id,key(4));
});
test('A late NIP-05 result cannot restore old rows after Latest replaces them',async t=>{
  const {repo,view,check}=delayedVerification(t);
  await view.read('older');
  repo.network.query=async()=>({complete:true,events:[note(10)],errors:[]});
  window.scrollTo=()=>{};
  view.start.getBoundingClientRect=()=>({top:0});
  await view.read('latest');
  check.release({state:'valid'});
  await idle();
  assert.deepEqual(visibleIds(view),[10]);
  assert.equal(view.status.textContent,'1件を取得');
  assert.deepEqual([...view.pager.events.keys()],[key(10)]);
});

// The same profile, moderation, commit and recovery contract applies in
// every direction. No page becomes the next cursor before metadata succeeds.
for(const direction of ['older','newer','latest']){
  function staged(t){
    const {repo,profile,view,render}=setup(t);
    const pending=gate(),reply=gate();
    const initial=note(90,1,direction==='older'?900:100);
    profile(1);profile(3,{complete:false});
    render([initial],true);
    window.scrollTo=()=>{};
    view.start.getBoundingClientRect=()=>({top:0});
    repo.replacements.set('10000:'+key(0),{tags:[['p',key(4)]]});
    const rows=[note(21,1,800),note(22,2,790),note(23,1,780),note(24,3,770),note(25,4,760)];
    repo.profileCache.get=async()=>null;
    repo.network={query:async request=>{
      if(request.page)return {complete:true,events:[...rows,rows[1]].reverse(),errors:[]};
      pending.release(request);
      return reply.waiting;
    }};
    return {repo,view,pending,reply,profile,initial};
  }
  test(direction+' shares staged display, raw boundaries and transactional commit',async t=>{
    const {view,pending,reply,profile,initial}=staged(t);
    const read=view.read(direction);
    assert.deepEqual((await pending.waiting).filters,[{kinds:[0],authors:[key(2)],limit:1}]);
    assert.equal(view.pager.edge('older'),initial);
    assert.equal(view.pager.edge('newer'),initial);
    const prev=direction==='latest' ? [] : [90];
    const join=ids=>direction==='older'?[...prev,...ids]:[...ids,...prev];
    assert.deepEqual(visibleIds(view),join([21,23]));
    const first=view.nodes.get(key(21));
    await view.insert(note(100,1,1100));
    profile(2);
    reply.release({complete:true,events:[],errors:[]});
    await read;
    assert.deepEqual(visibleIds(view),[100,...join([21,22,23])]);
    assert.equal(view.nodes.get(key(21)),first);
    assert.equal(view.pager.edge('older').id,key(direction==='newer'?90:25));
    assert.equal(view.pager.edge('newer').id,key(direction==='older'?90:21));
    assert.equal(view.pager.transaction,null);
    assert.equal(view.pager.localIds.size,1);
    assert.match(view.status.textContent,/5件を取得.*2件は表示条件/);
  });
  test(direction+' restores the committed timeline and pending local post on profile failure',async t=>{
    const {view,pending,reply,initial}=staged(t);
    const read=view.read(direction);
    await pending.waiting;
    await view.insert(note(100,1,1100));
    reply.release({complete:false,events:[],errors:[{relay:'test',reason:'unavailable'}]});
    await assert.rejects(read,/投稿者情報/);
    assert.deepEqual(visibleIds(view),[100,90]);
    assert.equal(view.pager.edge('older'),initial);
    assert.equal(view.pager.edge('newer'),initial);
    assert.equal(view.pager.transaction,null);
    assert.ok(!view.buttons[direction].disabled);
  });
  test(direction+' allows another operation before NIP-05 and keeps verified exceptions pending until then',async t=>{
    const {view,repo,check}=delayedVerification(t);
    window.scrollTo=()=>{};view.start.getBoundingClientRect=()=>({top:0});
    if(direction==='newer')repo.network.query=async()=>({complete:true,events:[note(2,2,6000),note(3,1,6100)],errors:[]});
    await view.read(direction);
    assert.ok(!view.buttons[direction].disabled);
    assert.equal(view.nodes.has(key(2)),false);
    assert.match(view.status.textContent,/NIP-05を確認中/);
    check.release({state:'valid'});
    await idle();
    assert.ok(view.nodes.has(key(2)));
    assert.doesNotMatch(view.status.textContent,/確認中/);
  });
}

test('After indexing, a 10000-row timeline needs neither a global scan nor a map clone on any direction',async t=>{
  const {repo,view,profile}=setup(t);
  profile(1);
  window.scrollTo=()=>{};view.start.getBoundingClientRect=()=>({top:0});
  class Traced extends Map {
    [Symbol.iterator](){throw Error('full Map copy/iteration');}
    values(){if(this.indexed)throw Error('full history scan');return super.values();}
  }
  const events=view.pager.events=new Traced();
  for(let i=1;i<=10000;i++)events.set(key(i),note(i,1,20000-i));
  view.pager.edge('older');
  events.indexed=true;
  // This test covers the pager and transaction, not the cost of painting.
  view.render=()=>{};
  for(const [action,id,at] of [['older',10001,9999],['newer',10002,20000],['latest',10003,20001]]){
    const row=note(id,1,at);
    repo.network={query:async()=>({complete:true,events:[row],errors:[]})};
    await view.read(action);
    assert.equal(view.pager.edge(action==='older'?'older':'newer').id,key(id));
  }
  assert.equal(view.pager.events.size,1);
});

test('80 new posts are split 30/30/20 before moderation, including an entirely hidden middle page',async t=>{
  const {view,repo,profile,render}=setup(t);
  profile(1);
  const settings=view.app.settings;
  settings.value={...settings.value,mutedPubkeys:[key(2)]};
  settings.emit('change',settings.value);
  const stream=Array.from({length:81},(_,n)=>note(n+1,(n===30||n>30&&n<=60)?2:1,1000+n));
  render([stream[0]],true);
  const requests=[];
  repo.network={query:async ({filters:[f],page})=>{
    assert.ok(page,'no hidden profile requests');
    requests.push(f.since);
    const events=stream.filter(e=>e.created_at>=f.since&&e.created_at<=f.until).reverse().slice(0,f.limit);
    return {events,complete:true,errors:[]};
  }};
  const load=view.pager.load.bind(view.pager);
  view.pager.load=dir=>load(dir,null,1080);
  for(const [start,added,visible] of [[0,30,29],[30,30,0],[60,20,20],[80,0,0]]){
    const index=requests.length;
    await view.read('newer');
    assert.equal(requests[index],1000+start);
    assert.deepEqual(view.lastResult.page,stream.slice(start+1,start+1+added).reverse());
    assert.equal(view.pager.edge('newer').created_at,1000+start+added);
    assert.equal(view.limitLink.textContent,'上限30件');
    assert.equal(view.counts.textContent,`取得${added}　表示${visible}　非表示${added-visible}`);
    if(start===30)assert.match(view.status.textContent,/公開鍵ミュート30件/);
  }
  assert.equal(view.pager.events.size,81);
  assert.equal(view.nodes.size,50);
  assert.deepEqual(visibleIds(view),stream.filter(e=>e.pubkey!==key(2)).reverse().map(e=>parseInt(e.id,16)));
});

test('Each feed click freezes its effective size, then picks up a changed count on the next read',async t=>{
  const {view,repo,profile,render}=setup(t);
  profile(1);
  render([note(1)],true);
  const pending=gate(),release=gate();
  const data=Array.from({length:100},(_,i)=>note(i+1));
  let first=true,size=30;
  view.pager.setPageSize(80);
  view.app.settings.currentBatchSize=()=>size;
  repo.network={query:async({filters:[f]})=>{
    if(first){first=false;pending.release();await release.waiting;}
    return {complete:true,errors:[],events:data.filter(e=>e.created_at<=f.until).slice(0,f.limit)};
  }};
  const read=view.read('older');
  await pending.waiting;
  size=8;
  release.release();
  await read;
  assert.equal(view.pager.events.size,31);
  assert.equal(view.lastResult.limit,30);
  assert.equal(view.lastResult.page.length,30);
  await view.read('older');
  assert.equal(view.pager.events.size,39);
  assert.equal(view.lastResult.limit,8);
  assert.equal(view.lastResult.page.length,8);
});

test('NIP-05 posts appear as soon as their own check passes even when another domain is pending',async t=>{
  const {view,repo,profile,render}=setup(t);
  profile(1);render([note(1)],true);
  const a=gate(),b=gate();
  for(const n of [2,3]){
    repo.installProfile({event:{id:key(900+n),kind:0,pubkey:key(n),content:JSON.stringify({nip05:n+'@example.com'})}});
  }
  repo.profileCache.put=async(event,{verification})=>({event,verification});
  repo.verifier={verify:async(s,author)=>(author===key(2)?a:b).waiting};
  repo.network={query:async()=>({complete:true,events:[note(2,2),note(3,3)],errors:[]})};
  await view.read('older');
  assert.deepEqual(visibleIds(view),[1]);
  a.release({state:'valid'});await idle();
  assert.deepEqual(visibleIds(view),[1,2]);
  assert.match(view.status.textContent,/確認中/);
  b.release({state:'unknown'});await idle();
  assert.deepEqual(visibleIds(view),[1,2]);
  assert.doesNotMatch(view.status.textContent,/確認中/);
  assert.equal(view.pager.edge('older').id,key(3));
});
