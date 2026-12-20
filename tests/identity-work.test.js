import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Identity} from '../js/ui/identity.js';

test('A mutual badge refresh reads each shared owner list once and honors replacements',t=>{
  const [contacts]=JSON.parse(readFileSync(new URL('./fixtures/large-lists.json',import.meta.url)));
  const owner=contacts.pubkey, keys=contacts.tags.slice(0,30).map(tag=>tag[1]);
  assert.equal(contacts.tags.length,4000);
  let scans=0;
  const badges=keys.map(mutual=>({dataset:{owner,mutual}}));
  const replacements=new Map([['3:'+owner,{get tags(){scans++;return contacts.tags;}}]]);
  replacements.set('3:'+keys[0],{tags:[['p',owner]]});
  replacements.set('3:'+keys[1],{tags:[['e',owner]]});
  const old=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={querySelectorAll:selector=>selector==='[data-mutual]'?badges:[]};
  t.after(()=>old?Object.defineProperty(globalThis,'document',old):delete globalThis.document);
  const refresh=()=>Identity.prototype.updateFollows.call({app:{repo:{replacements}}});
  refresh();
  assert.equal(scans,1);
  assert.equal(badges[0].textContent,'相互フォロー');
  assert.equal(badges[0].hidden,false);
  assert.equal(badges[1].hidden,true);
  assert.equal(badges[2].hidden,false);
  assert.equal(badges[2].textContent,'相互未確認');
  replacements.set('3:'+owner,{tags:[]});
  refresh();
  assert.ok(badges.every(b=>b.hidden));
});
