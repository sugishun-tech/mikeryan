import { DEFAULTS, LIMITS } from '../core/config.js?v=1.3.12';
import { local } from '../core/storage.js?v=1.3.12';
import { Emitter, lines, normalizeRelay, parseJSON, unique, isHex, parseMuteRule } from '../core/utils.js?v=1.3.12';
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
  for (const key of ['hideIncompleteProfiles','loadImages','verifyNip05','allowVerifiedNip05','fastFeed','preconnectRelays']) {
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
    fastFeed: input.fastFeed ?? (Number(merged.requestGapMs)===DEFAULTS.requestGapMs),
    preconnectRelays: merged.preconnectRelays,
    // A blank line in JSON has the same meaning as in the settings form.
    // RegExp('') would otherwise hide every unverified author.
    muteDisplayNamePatterns: array(merged.muteDisplayNamePatterns).filter(s=>s.trim()),
    muteContentPatterns: array(merged.muteContentPatterns).filter(s=>s.trim()),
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
  currentBatchSize() {
    // Another tab may have saved the count since this feed was created.
    // Do not replace this tab's relay list, mute rules or pending edits.
    const raw=local.get('settings');
    const confirmed=this.legacyFallback && local.get('batch-choice')===String(this.legacyFallback);
    if(raw!==null && (raw!==this.lastSaved || confirmed)){
      this.lastSaved=raw;
      this.legacyFallback=null;
      const count=parseBatchSize(parseJSON(raw)?.batchSize);
      if(count!==null && count!==this.value.batchSize)this.value={...this.value,batchSize:count};
    }
    return this.value.batchSize;
  }
  async load() {
    this.migrated = false; this.warning = '';
    this.legacyFallback=null;
    this.lastSaved=local.get('settings');
    let value = parseJSON(this.lastSaved);
    const old=legacySettings();
    const legacySize=parseBatchSize(old?.batchSize);
    const possibleCopy=value && legacySize!==null && value.batchSize===legacySize &&
      local.get('batch-choice')!==String(legacySize);
    if (!value) { value = old; this.migrated = !!value; }
    if (!value || this.migrated || possibleCopy) {
      // An origin-wide legacy size can also belong to a different site.
      // 1.3.7–9 copied it into the path's settings on the first launch.
      let site;
      try {
        const res=await fetch(new URL('../../default.json',import.meta.url),{cache:'no-cache'});
        if(res.ok)site=await res.json();
      } catch {}
      if (!site && this.migrated && old.batchSize!=null) {
        // Retry migration on the next visit, without writing a stale size.
        value={...value,batchSize:DEFAULTS.batchSize};
        this.warning='初期設定を読めないため取得件数は一時的に30件。旧設定の保存は保留。';
      } else if(site) {
        const size=parseBatchSize(site.batchSize);
        if(possibleCopy) {
          // Only reconsider a byte-for-byte copy of the old migration.
          // Do not rewrite an existing preference. Explicit saves take
          // precedence, even when choosing the old size again.
          if(size!==null && size!==legacySize){
            try {
              const previous=validateSettings(old.relays?old:{...site,...old});
              // Older migrated settings predate the two connection preferences.
              if(!Object.hasOwn(value,'fastFeed'))delete previous.fastFeed;
              if(!Object.hasOwn(value,'preconnectRelays'))delete previous.preconnectRelays;
              if(JSON.stringify(previous)===this.lastSaved){
                this.legacyFallback=legacySize;
                value={...value,batchSize:size};
                this.warning=`旧設定の${legacySize}件と一致したため、サイト設定の${size}件を使用。取得件数は設定画面で変更可能。`;
              }
            } catch {}
          }
        } else {
          value={...site,...value};
          if(size!==null)value.batchSize=size;
        }
      }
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
    const raw=JSON.stringify(value);
    if (!local.set('settings', raw)) throw new Error('設定を保存できません。ブラウザーのサイトデータ保存を許可してください');
    // Mark choices that are indistinguishable from a legacy copy on disk.
    if(parseBatchSize(legacySettings()?.batchSize)===value.batchSize)
      local.set('batch-choice',String(value.batchSize));
    this.legacyFallback=null;
    this.lastSaved=raw;
    this.value = value; this.emit('change', value); return value;
  }
  reset() { return this.save(DEFAULTS); }
}
