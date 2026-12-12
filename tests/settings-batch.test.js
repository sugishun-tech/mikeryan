import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, LIMITS, storagePrefix } from '../js/core/config.js';
import { Settings, validateSettings } from '../js/settings/store.js';
import { settingsView } from '../js/settings/view.js';
import { installDOM } from './helpers/dom-fixture.js';

const key = storagePrefix() + 'settings';
function browser(t, defaults = {}) {
  const values = new Map();
  const localStorage = {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, String(value))
  };
  const fetch = async () => ({ok:true, json:async () => defaults});
  for (const [name, value] of Object.entries({localStorage, fetch})) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable:true, value});
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  return values;
}

test('The settings form exposes the effective page size and counts hidden rows', async t => {
  const {document, findAll} = installDOM(t);
  const settings = {value:validateSettings({batchSize:41})};
  await settingsView({session:{}, settings, network:{stats:async () => ({relays:[]})}}, document.body);
  const [input] = findAll(document.body, node => node.getAttribute('name') === 'batchSize');
  assert.equal(input.getAttribute('type'), 'number');
  assert.equal(input.getAttribute('value'), '41');
  assert.equal(input.getAttribute('min'), '1');
  assert.equal(input.getAttribute('max'), String(LIMITS.page));
  assert.equal(input.getAttribute('step'), '1');
  assert.match(document.body.textContent, /非表示になる投稿も1件/);
});

test('Form save and JSON export use the edited count and respect browser validation', async t => {
  const {document, findAll, flush} = installDOM(t);
  const values = browser(t);
  const settings = new Settings();
  await settingsView({session:{}, settings, network:{stats:async () => ({relays:[]})}}, document.body);
  // Supply the form properties missing from the lightweight component fixture.
  for (const el of findAll(document.body, el => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) {
    el.type = el.getAttribute('type');
    el.value = el.tagName === 'SELECT' ? 'dark' : el.getAttribute('value');
    el.checked = el.getAttribute('checked') === 'true';
  }
  document.getElementById = () => null;
  t.mock.method(globalThis, 'setTimeout', () => 0);
  let exported;
  t.mock.method(URL, 'createObjectURL', blob => { exported = blob; return 'blob:test'; });
  const [form] = findAll(document.body, el => el.tagName === 'FORM');
  const button = name => findAll(form, el => el.tagName === 'BUTTON' && el.textContent === name)[0];
  const [field] = findAll(form, el => el.getAttribute('name') === 'batchSize');
  form.reportValidity = () => false;
  field.value = '4';
  button('設定を保存').click();
  button('JSONエクスポート').click();
  await flush();
  assert.equal(values.has(key), false);
  assert.equal(exported, undefined);
  form.reportValidity = () => true;
  button('設定を保存').click();
  await flush();
  assert.equal(JSON.parse(values.get(key)).batchSize, 4);
  assert.equal(settings.value.theme, 'dark');
  field.value = '58';
  button('JSONエクスポート').click();
  await flush();
  assert.equal(JSON.parse(await exported.text()).batchSize, 58);
  assert.equal(settings.value.batchSize, 4, 'export does not save pending edits');
});

test('A site default, an edited setting and an exported configuration round-trip as integers', async t => {
  const values = browser(t, {batchSize:'45', relays:['wss://fixture.example/']});
  const settings = new Settings();
  const initial = await settings.load();
  assert.equal(initial.batchSize, 45);
  assert.equal(values.has(key), false);
  const saved = settings.save({...initial, batchSize:' 9 '});
  assert.equal(saved.batchSize, 9);
  assert.deepEqual(JSON.parse(values.get(key)), saved);
  assert.deepEqual(await new Settings().load(), saved);
  assert.equal(settings.reset().batchSize, 30);
  assert.equal(validateSettings({}).batchSize, DEFAULTS.batchSize);
});

test('Bad page sizes cannot overwrite a valid saved configuration', t => {
  const values = browser(t);
  const settings = new Settings();
  const valid = settings.save({batchSize:8, theme:'dark'});
  for (const batchSize of [null, true, [4], {}, '', ' ', '0x10', '2.5', 0, -1, 1.5, NaN, Infinity, LIMITS.page + 1]) {
    assert.throws(() => settings.save({batchSize}), /batchSize/);
    assert.equal(settings.value, valid);
    assert.deepEqual(JSON.parse(values.get(key)), valid);
  }
});

test('An out-of-range historic value keeps relay and mute settings without rewriting the original', async t => {
  const values = browser(t);
  const saved = {batchSize:99999, muteContentPatterns:['abc'], relays:['wss://fixture.example/']};
  values.set(key, JSON.stringify(saved));
  const settings = new Settings();
  assert.deepEqual(await settings.load(), validateSettings({...saved, batchSize:30}));
  assert.match(settings.warning, /取得件数/);
  assert.equal(values.get(key), JSON.stringify(saved));
});

test('Legacy batch-only migration preserves site relays and mute rules, including explicit empty lists', async t => {
  const values = browser(t, {relays:['wss://fixture.example/'], muteContentPatterns:['site'], muteDisplayNamePatterns:['name']});
  values.set('nostr_batch_size', '17');
  values.set('nostr_mute_display_name_patterns', '');
  const settings = new Settings();
  const migrated = await settings.load();
  assert.equal(settings.migrated, true);
  assert.equal(migrated.batchSize, 17);
  assert.deepEqual(migrated.relays, ['wss://fixture.example/']);
  assert.deepEqual(migrated.muteContentPatterns, ['site']);
  assert.deepEqual(migrated.muteDisplayNamePatterns, []);
  values.set('nostr_batch_size', '10');
  assert.deepEqual(await settings.load(), migrated);
  assert.equal(settings.migrated, false);
});

test('A path-specific default beats an unscoped legacy 80 but preserves old relay and mute choices',async t=>{
  const values=browser(t,{batchSize:30,relays:['wss://site.example/']});
  values.set('nostr_batch_size','80');
  values.set('nostr_relays','wss://old.example/');
  values.set('nostr_mute_content_patterns','非表示');
  const s=new Settings();
  const migrated=await s.load();
  assert.equal(migrated.batchSize,30);
  assert.deepEqual(migrated.muteContentPatterns,['非表示']);
  assert.deepEqual(migrated.relays,['wss://old.example/']);
  assert.equal(JSON.parse(values.get(key)).batchSize,30);
  s.save({...migrated,batchSize:80});
  assert.equal((await new Settings().load()).batchSize,80);
});

test('Previously migrated site settings can recover without rewriting storage or overriding a later explicit 80',async t=>{
  const site={batchSize:30,relays:['wss://site.example/']};
  const values=browser(t,site);
  values.set('nostr_batch_size','80');
  const raw=JSON.stringify(validateSettings({...site,batchSize:80}));
  values.set(key,raw);
  const s=new Settings();
  await s.load();
  assert.equal(s.currentBatchSize(),30);
  assert.match(s.warning,/80件.*30件/);
  assert.equal(values.get(key),raw);
  new Settings().save({...s.value,batchSize:80});
  assert.equal(s.currentBatchSize(),80);
  assert.equal((await new Settings().load()).batchSize,80);
});

test('Pre-existing customized settings with a deliberate page size remain authoritative',async t=>{
  const values=browser(t,{batchSize:30});
  values.set('nostr_batch_size','80');
  const custom=validateSettings({batchSize:80,theme:'dark'});
  values.set(key,JSON.stringify(custom));
  assert.deepEqual(await new Settings().load(),custom);
});

test('Unavailable site defaults do not persist 80 from another application',async t=>{
  const values=browser(t);
  values.set('nostr_batch_size','80');
  const fetchDefaults=globalThis.fetch;
  Object.defineProperty(globalThis,'fetch',{configurable:true,value:async()=>({ok:false})});
  const s=new Settings();
  assert.equal((await s.load()).batchSize,30);
  assert.equal(values.has(key),false);
  assert.match(s.warning,/保留/);
  Object.defineProperty(globalThis,'fetch',{configurable:true,value:fetchDefaults});
});

test('Cross-tab refresh picks up a valid saved size without mixing in other settings',async t=>{
  const values=browser(t,{batchSize:80,theme:'dark'});
  const first=new Settings();
  await first.load();
  new Settings().save({batchSize:30,theme:'light'});
  assert.equal(first.currentBatchSize(),30);
  assert.equal(first.value.theme,'dark');
  values.set(key,'{"batchSize":-1}');
  assert.equal(first.currentBatchSize(),30);
});

test('Importing blank regex entries cannot unintentionally hide the whole timeline',()=>{
  const s=validateSettings({muteContentPatterns:['','  ',' a ','#'],muteDisplayNamePatterns:['','\t','.*']});
  assert.deepEqual(s.muteContentPatterns,[' a ','#']);
  assert.deepEqual(s.muteDisplayNamePatterns,['.*']);
});
