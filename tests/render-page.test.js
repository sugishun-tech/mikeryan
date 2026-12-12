import test from 'node:test';
import assert from 'node:assert/strict';
import {FeedView} from '../js/feed/view.js';
import {installDOM} from './helpers/dom-fixture.js';

const hex=n=>n.toString(16).padStart(64,'0');
const note=(id,at=50000-id)=>({id:hex(id),created_at:at,pubkey:hex(1),kind:1,tags:[],content:'投稿'});
const rows=(start,count)=>Array.from({length:count},(_,i)=>note(start+i));

function fixture(t){
  installDOM(t);
  const writes=[],app={
    repo:{replacements:new Map(),profileEpoch:0,verification:()=>null,peekProfile:()=>({})},
    settings:{value:{batchSize:30}},session:{pubkey:null},moderation:{muted:e=>!!e.hidden},
    posts:{render(event){
      const node=document.createElement('article');
      node.dataset.eventId=event.id;
      node.before=(...cards)=>mount('before',node,cards);
      return node;
    }}
  };
  const view=new FeedView(app,document.body,{key:'global',filters:[{kinds:[1]}]});
  const list=view.list;
  Object.defineProperty(list,'firstElementChild',{get:()=>list.children[0]??null});
  const mount=(method,before,cards)=>{
    const index=before?list.children.indexOf(before):list.children.length;
    assert.ok(index>=0);
    writes.push([method,cards.length]);
    for(const node of cards){assert.ok(!node.isConnected);node.parentNode=list;}
    list.children.splice(index,0,...cards);
  };
  list.prepend=(...cards)=>mount('prepend',list.firstElementChild,cards);
  list.append=(...cards)=>mount('append',null,cards);
  list.replaceChildren=(...cards)=>{
    for(const node of list.children)node.parentNode=null;
    list.children.length=0;
    mount('replace',null,cards);
  };
  const entries=view.pager.events;
  function check(){
    const mounted=list.children.map(n=>n.dataset.eventId).filter(Boolean);
    const expected=[...entries.values()].filter(e=>!e.hidden)
      .sort((a,b)=>b.created_at-a.created_at||a.id.localeCompare(b.id)).map(e=>e.id);
    assert.deepEqual(mounted,expected);
    assert.deepEqual(view.visibleEvents.map(e=>e.id),expected);
    assert.equal(view.nodes.size,expected.length);
    for(const id of expected)assert.ok(view.nodes.get(id).isConnected);
  }
  const draw=(added,reset=false)=>{
    writes.length=0;
    if(reset)entries.clear();
    for(const event of added)entries.set(event.id,event);
    view.render({reset,added});
    check();
    return writes;
  };
  return {view,app,entries,draw,writes,check};
}

test('Latest, Up and Down mount each contiguous page in a single list operation',t=>{
  const {view,draw}=fixture(t);
  assert.deepEqual(draw(rows(31,30),true),[['replace',30]]);
  const old=view.nodes.get(hex(33));
  assert.deepEqual(draw(rows(1,30)),[['prepend',30]]);
  assert.deepEqual(draw(rows(61,30)),[['append',30]]);
  assert.equal(view.nodes.get(hex(33)),old);
  assert.deepEqual(draw(rows(1,90)),[]);
  assert.deepEqual(draw(rows(1,30),true),[['replace',30]]);
  assert.equal(old.isConnected,false);
});

test('Interleaved ties and duplicates mount once per gap and preserve existing nodes through rollback',t=>{
  const {view,draw,writes,entries,check}=fixture(t);
  const row=id=>note(id,700);
  draw([row(3),row(7)],true);
  const stable=view.nodes.get(hex(3));
  assert.deepEqual(draw([10,8,10,7,1,6,3,2,4].map(row)),[['prepend',2],['before',2],['append',2]]);
  for(const n of [1,2,4,6,8,10])entries.delete(hex(n));
  writes.length=0;
  view.render();check();
  assert.deepEqual(writes,[]);
  assert.equal(view.nodes.get(hex(3)),stable);
});

test('Empty state stays mounted on hidden pages and changes once when its explanation changes',t=>{
  const {view,draw}=fixture(t);
  const hidden=id=>({...note(id),hidden:true});
  assert.deepEqual(draw([],true),[['replace',1]]);
  assert.deepEqual(draw([hidden(1)]),[['replace',1]]);
  const message=view.list.firstElementChild;
  assert.deepEqual(draw([hidden(2)]),[]);
  assert.equal(view.list.firstElementChild,message);
  assert.deepEqual(draw([note(3),note(4)]),[['replace',2]]);
  assert.ok(!message.isConnected);
});

test('A failed Latest card build leaves the committed nodes intact for rollback',t=>{
  const {app,view,draw,entries,check}=fixture(t);
  const old=rows(31,30);
  draw(old,true);
  const stable=view.nodes.get(hex(36)),render=app.posts.render;
  app.posts.render=e=>{if(e.id===hex(5))throw Error('fixture failure');return render(e);};
  assert.throws(()=>draw(rows(1,30),true),/fixture failure/);
  entries.clear();for(const e of old)entries.set(e.id,e);
  view.render();check();
  assert.equal(view.nodes.get(hex(36)),stable);
});
