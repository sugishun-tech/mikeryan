import { DEFAULTS, LIMITS } from '../core/config.js?v=1.3.8';
import { local } from '../core/storage.js?v=1.3.8';
import { Emitter, lines, normalizeRelay, parseJSON, unique, isHex, parseMuteRule } from '../core/utils.js?v=1.3.8';
const array = (v, fallback = []) => Array.isArray(v) ? v : fallback;
function parseBatchSize(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
  return Number.isInteger(value) && value >= 1 && value <= LIMITS.page ? value : null;
}
export function validateSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('設定JSONはオブジェクトで指定してください');
  for (const key of ['relays','muteDisplayNamePatterns','muteContentPatterns','mutedPubkeys']) {
    if (key in input && (!Array.isArray(input[key]) || !input[key].every(v => typeof v === 'string'))) {
      throw new Error(`${key} は文字列の配列で指定してください`);
    }
  }
  for (const key of ['hideIncompleteProfiles','loadImages','verifyNip05','allowVerifiedNip05']) {
    if (key in input && typeof input[key] !== 'boolean') throw new Error(`${key} は true または false で指定してください`);
  }
  for (const key of ['readRelayCount','requestGapMs']) {
    if (key in input && (!['number','string'].includes(typeof input[key]) || String(input[key]).trim() === '' || !Number.isFinite(Number(input[key])))) {
      throw new Error(`${key} は有限の数値で指定してください`);
    }
  }
  const merged = { ...DEFAULTS, ...input };
  const batchSize = parseBatchSize(merged.batchSize);
  if (batchSize === null) throw new Error(`取得件数（batchSize）には1〜${LIMITS.page}の整数を指定`);
  const relays = unique(array(merged.relays).map(normalizeRelay).filter(Boolean));
  if (!relays.length || relays.length > LIMITS.relays) throw new Error(`有効なリレーを1〜${LIMITS.relays}件指定してください（通常は2件で十分です）`);
  const result = {
    relays,
    batchSize,
    readRelayCount: Math.max(1, Math.min(relays.length, Math.floor(Number(merged.readRelayCount) || 2))),
    requestGapMs: Math.max(800, Math.min(10000, Math.floor(Number(merged.requestGapMs) || 1200))),
    muteDisplayNamePatterns: array(merged.muteDisplayNamePatterns).map(String),
    muteContentPatterns: array(merged.muteContentPatterns).map(String),
    mutedPubkeys: unique(array(merged.mutedPubkeys).map(x => String(x).trim().toLowerCase())),
    hideIncompleteProfiles: Boolean(merged.hideIncompleteProfiles),
    loadImages: Boolean(merged.loadImages),
    verifyNip05: Boolean(merged.verifyNip05),
    allowVerifiedNip05: Boolean(merged.allowVerifiedNip05),
    theme: ['light', 'dark', 'auto'].includes(merged.theme) ? merged.theme : 'light'
  };
  if (!result.mutedPubkeys.every(key => isHex(parseMuteRule(key).value))) throw new Error('ミュート公開鍵は64桁のhexで指定してください');
  for (const rule of [...result.muteDisplayNamePatterns, ...result.muteContentPatterns]) {
    const {value: pattern, forced} = parseMuteRule(rule);
    if (forced && !pattern) throw new Error('[[@]] の前にミュート正規表現を指定してください');
    if (pattern.length > 512) throw new Error('ミュート正規表現は512文字以内にしてください');
    try { new RegExp(pattern, 'i'); } catch { throw new Error(`ミュート正規表現が不正です: ${pattern}`); }
  }
  if (result.muteDisplayNamePatterns.length + result.muteContentPatterns.length > 100) throw new Error('ミュート正規表現は合計100件までです');
  return result;
}
function legacySettings() {
  try {
    const oldRelays = lines(localStorage.getItem('nostr_relays'));
    const profileRelays = array(parseJSON(localStorage.getItem('nostr_profile_viewer_relays')));
    const relays = unique([...oldRelays, ...profileRelays].map(normalizeRelay).filter(Boolean));
    const size = localStorage.getItem('nostr_batch_size');
    const legacy = {};
    if (relays.length) legacy.relays = relays;
    if (size !== null) legacy.batchSize = size;
    for (const [key, name] of Object.entries({
      muteDisplayNamePatterns: 'nostr_mute_display_name_patterns',
      muteContentPatterns: 'nostr_mute_content_patterns',
      mutedPubkeys: 'nostr_muted_pubkeys'
    })) {
      const raw = localStorage.getItem(name);
      if (raw !== null) legacy[key] = lines(raw);
    }
    return Object.keys(legacy).length ? legacy : null;
  } catch { return null; }
}
export class Settings extends Emitter {
  constructor() { super(); this.value = validateSettings(DEFAULTS); this.migrated = false; this.warning = ''; }
  async load() {
    this.migrated = false; this.warning = '';
    let value = parseJSON(local.get('settings'));
    if (!value) { value = legacySettings(); this.migrated = !!value; }
    if (!value || (this.migrated && !value.relays)) {
      // A legacy installation can store only a page size. Keep the site's relays.
      try { const res = await fetch(new URL('../../default.json', import.meta.url)); if (res.ok) value = { ...DEFAULTS, ...await res.json(), ...value }; } catch {}
    }
    // Previous versions ignored this field. Don't discard mute or relay settings
    // because of a stale invalid size. New saves and imports are checked strictly.
    if (value && Object.hasOwn(value, 'batchSize') && parseBatchSize(value.batchSize) === null) {
      value = {...value, batchSize: DEFAULTS.batchSize};
      this.warning = `取得件数が不正なため、このタブでは${DEFAULTS.batchSize}件を使用。他の設定は変更なし。`;
    }
    try { this.value = validateSettings(value ?? DEFAULTS); } catch (error) { this.value = validateSettings(DEFAULTS); this.warning = `保存済み設定を読み込めませんでした。元の保存内容は変更していません: ${error.message}`; }
    if (this.migrated && !this.warning) { try { this.save(this.value); } catch (error) { this.warning = error.message + '。移行した設定はこのタブ内でのみ使用します'; } }
    return this.value;
  }
  save(input) {
    const value = validateSettings(input);
    if (!local.set('settings', JSON.stringify(value))) throw new Error('設定を保存できません。ブラウザーのサイトデータ保存を許可してください');
    this.value = value; this.emit('change', value); return value;
  }
  reset() { return this.save(DEFAULTS); }
}
