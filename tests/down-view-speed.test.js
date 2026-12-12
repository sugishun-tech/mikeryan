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
