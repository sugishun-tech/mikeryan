import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installDOM} from './helpers/dom-fixture.js';
import {composer} from '../js/feed/view.js';

function setup(t) {
  const {document,findAll,flush}=installDOM(t);
  const storage=new Map(),sent=[];
  const old=globalThis.localStorage;
  t.after(()=>{if(old===undefined)delete globalThis.localStorage;else globalThis.localStorage=old;});
  globalThis.localStorage={
    getItem:key=>storage.get(key)??null,
    setItem:(key,value)=>storage.set(key,value),
    removeItem:key=>storage.delete(key)
  };
  document.getElementById=()=>null;
  t.mock.method(globalThis,'setTimeout',()=>0);
  const app={repo:{peekProfile:()=>({})},session:{pubkey:'a'.repeat(64)},settings:{value:{loadImages:false}},
    social:{post:async text=>{sent.push(text);return {id:'1'};}}};
  function open(parent=null) {
    const row=composer(app,parent);
    document.body.replaceChildren(row);
    const get=tag=>findAll(row,n=>n.tagName===tag)[0];
    const area=get('TEXTAREA');
    return {area,send:get('BUTTON'),type:text=>{area.value=text;area.dispatchEvent(new Event('input'));}};
  }
  return {app,open,storage,sent,flush};
}
test('Draft storage failure preserves the latest text in this tab, scoped by author and thread',async t=>{
  const {app,open,sent,flush}=setup(t);
  const post=open();post.type('saved');
  localStorage.setItem=()=>{throw Error('QuotaExceededError');};
  post.type('新しい下書き');
  const reply=open({id:'parent'});reply.type('返信');
  app.session.pubkey='b'.repeat(64);assert.equal(open().area.value,'');
  app.session.pubkey='a'.repeat(64);assert.equal(open().area.value,'新しい下書き');
  assert.equal(open({id:'parent'}).area.value,'返信');
  open().send.click();await flush();
  assert.deepEqual(sent,['新しい下書き']);assert.equal(open().area.value,'');
  assert.equal(open({id:'parent'}).area.value,'返信');
});
test('IME confirmation and pending composition never publish unfinished text',async t=>{
  const {open,sent,flush}=setup(t);
  const {area,type,send}=open();
  area.dispatchEvent(new Event('compositionstart'));type('かんじ');
  area.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter',isComposing:true}));
  send.click();await flush();assert.deepEqual(sent,[]);
  area.dispatchEvent(new Event('compositionend'));type('漢字');
  area.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter',isComposing:false}));
  assert.deepEqual(sent,[]);send.click();await flush();
  assert.deepEqual(sent,['漢字']);assert.equal(open().area.value,'');
});
test('An old detached composer cannot send from the replacement account',async t=>{
  const {app,open,sent,flush}=setup(t);
  const post=open();post.type('前のアカウント');
  app.session.pubkey='b'.repeat(64);open();post.send.click();await flush();
  assert.deepEqual(sent,[]);
});
for (const next of ['untouched','edited','different thread'])test('Late acceptance after reopening the composer: '+next,async t=>{
  const {app,open,flush}=setup(t);
  let ack;
  app.social.post=()=>new Promise(resolve=>ack=resolve);
  const post=open();post.type('内容');post.send.click();
  const current=open(next==='different thread'?{id:'other'}:null);
  if(next==='edited')current.type('次の投稿');
  if(next==='different thread')current.type('内容');
  ack({id:'sent'});await flush();
  assert.equal(current.area.value,next==='untouched'?'':next==='edited'?'次の投稿':'内容');
  assert.equal(open().area.value,next==='edited'?'次の投稿':'');
});
