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
