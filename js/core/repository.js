import { matchesReference, referenceKey } from '../content/references.js?v=1.3.11';
import { Emitter, chunks, compareEvents, isHex, latest, matchesFilter, parseJSON, sortEvents, stableJSON, unique } from './utils.js?v=1.3.11';
import { LIMITS } from './config.js?v=1.3.11';
import { ProfileCache, validProfile } from '../profiles/cache.js?v=1.3.11';
import { compactLatestFilters } from '../network/profile-batch.js?v=1.3.11';

const emptyResult = () => ({events: [], complete: true, errors: []});
const relayScope = relays => stableJSON(unique(relays).sort());
// Ordinary reads continue past a refused relay. A throttled latest-list read
// is still insufficient evidence for overwriting that account's public list.
const confirmedReplacement = result => result.complete &&
  !result.ignored?.some(item => /^rate-limited\s*:/i.test(item.reason ?? ''));
const onlyIgnored = result => !result.complete && !!result.ignored?.length && !result.errors?.length;
const uniqueIssues = (results, key) => [...new Map(results.flatMap(result => result[key] ?? []).map(issue => [stableJSON(issue), issue])).values()];
function incompleteRead(result, message) {
  const error = new Error(message);
  // Required reads must still stop edits, but a policy refusal is presented
  // as an unavailable operation, never as a relay-error alert or retry hint.
  if (onlyIgnored(result)) { error.ignored = true; error.retryable = false; }
  return error;
}

/** Only kind:0 is persistent. Posts and lists belong to the current view. */
export class Repository extends Emitter {
  constructor(storage, network, settings, {profileCache, verifier} = {}) {
    super(); this.network = network; this.settings = settings;
    this.events = new Map(); this.replacements = new Map(); this.profileReads = new Map();
    this.batchQueue = []; this.batchTimer = null; this.idQueue = new Map(); this.idTimer = null;
    this.pending = new Map(); this.generation = 0; this.owner = null;
    this.profileCache = profileCache ?? new ProfileCache({onError:error=>this.emit('storageWarning',error.message)});
    this.profileEpoch = 0; this.parsedProfiles = new WeakMap();
    this.verifier = verifier; this.profileRecords = new Map(); this.profileLoads = new Map();
  }
  beginView(owner = null) {
    this.generation++; this.owner = owner; this.events.clear();
    // Lists must not survive navigation, even the current account's lists.
    for (const [key, event] of this.replacements) if (event.kind !== 0) this.replacements.delete(key);
  }
  resetSession() {
    this.generation++; this.events.clear();
    for (const [key,event] of this.replacements) if (event.kind !== 0) this.replacements.delete(key);
    // Public profile data is deliberately shared across login/logout and reloads.
  }
  async cachedProfiles(pubkeys) {
    const loads = [];
    for (const key of new Set(pubkeys)) {
      if (this.profileRecords.has(key) || !isHex(key)) continue;
      let load = this.profileLoads.get(key);
      if (!load) {
        load = this.profileCache.get(key).then(record => { if (record && !this.profileRecords.has(key)) this.installProfile(record); })
          .finally(()=>this.profileLoads.delete(key));
        this.profileLoads.set(key,load);
      }
      loads.push(load);
    }
    if (loads.length) await Promise.all(loads);
  }
  installProfile(record) {
    this.profileEpoch++;
    const event=record.event;
    this.profileRecords.delete(event.pubkey); this.profileRecords.set(event.pubkey,record);
    this.profileReads.set(event.pubkey,true); this.replacements.set(`0:${event.pubkey}`,event);
    while (this.profileRecords.size > LIMITS.sessionProfiles) {
      const keys=this.profileRecords.keys(); let key=keys.next().value;
      if(key===this.owner)key=keys.next().value;
      this.profileRecords.delete(key); this.profileReads.delete(key); this.replacements.delete(`0:${key}`);
    }
    this.emit('replace',{key:`0:${event.pubkey}`,event});
  }
  verification(pubkey) { return this.profileRecords.get(pubkey)?.verification ?? null; }
  async verifyProfiles(pubkeys,{fresh=false,onVerified}={}) {
    if (!this.verifier || !this.settings.value.verifyNip05) return;
    await Promise.all(unique(pubkeys).filter(isHex).map(async key=>{
      const record=this.profileRecords.get(key);
      if (!record || (!fresh && record.verification)) return;
      const identifier=this.parseProfile(record.event).nip05;
      if (!identifier || typeof identifier !== 'string') return;
      const id=record.event.id, pendingKey=`verify:${id}:${fresh}`;
      let job=this.pending.get(pendingKey);
      if(!job){
        job=(async()=>{
          const status=await this.verifier.verify(identifier,key);
          if(this.profileRecords.get(key)?.event.id!==id)return;
          const verification={...status,eventId:id,pubkey:key,identifier};
          const saved=await this.profileCache.put(record.event,{verification});
          if(this.profileRecords.get(key)?.event.id===id)this.installProfile(saved);
        })().finally(()=>this.pending.delete(pendingKey));
        this.pending.set(pendingKey,job);
      }
      await job;
      if(this.profileRecords.get(key)?.event.id===id && this.verification(key)?.state==='valid')onVerified?.(key);
    }));
  }
  readRelays(all = false) { const s = this.settings.value; return [...(all ? s.relays : s.relays.slice(0, s.readRelayCount))]; }
  async accept(event) {
    if (!event?.id) return;
    if (event.kind === 0 && this.profileRecords.has(event.pubkey)) return;
    this.events.set(event.id, event);
    if (this.events.size > 4000) this.events.delete(this.events.keys().next().value);
    if ([0,3,10000,10002].includes(event.kind)) {
      const key = `${event.kind}:${event.pubkey}`, current = this.replacements.get(key);
      if (!current || compareEvents(event, current) < 0) {
        if (event.kind === 0) this.profileEpoch++;
        this.replacements.set(key, event); this.emit('replace', {key, event});
      }
    }
  }
  async query(filters, {all = false, retain = true, relays = this.readRelays(all), profileBatch = false, page = false, feed = false, muteFor = null} = {}) {
    const generation = this.generation;
    const result = await this.network.query({relays, filters, profileBatch, page, gap: this.settings.value.requestGapMs,
      ...(feed && this.settings.value.fastFeed ? {fastFeed:true}:{}), ...(muteFor ? {muteFor}:{})});
    if(muteFor && result.complete){
      if(generation!==this.generation || !confirmedReplacement(result) || !Array.isArray(result.mutes))
        throw new Error('公開ミュートの確認が完了しなかったため、読み込みを中止しました');
      for(const event of result.mutes){
        if(event.kind!==10000 || event.pubkey!==muteFor)throw new Error('公開ミュートの応答が不正です');
        await this.accept(event);
      }
    }
    if (retain && generation === this.generation) await Promise.all(result.events.map(e => this.accept(e)));
    if (result.errors?.length) this.emit('warning', result.errors.map(e => `${e.relay}: ${e.reason}`).join('\n'));
    return result;
  }
  peekProfile(pubkey) {
    return this.parseProfile(this.replacements.get(`0:${pubkey}`));
  }
  parseProfile(event) {
    if (!event) return {};
    let profile = this.parsedProfiles.get(event);
    if (!profile) {
      const value = parseJSON(event.content);
      profile = Object.freeze(value && !Array.isArray(value) && typeof value === 'object' ? value : {});
      this.parsedProfiles.set(event,profile);
    }
    return profile;
  }
  knownProfile(pubkey) {
    const record=this.profileRecords.get(pubkey);
    if(!record)return null;
    this.profileRecords.delete(pubkey);this.profileRecords.set(pubkey,record);
    return record.event;
  }
  async rememberProfiles(events, relays, {fresh=false}={}) {
    const profiles = new Map();
    for (const event of events) {
      if (event.kind !== 0) continue;
      const current = profiles.get(event.pubkey);
      if (!current || compareEvents(event, current) <= 0) profiles.set(event.pubkey, event);
    }
    await Promise.all(Array.from(profiles,async ([pubkey, incoming]) => {
      const current = this.replacements.get(`0:${pubkey}`);
      const event = current && compareEvents(current,incoming) <= 0 ? current : incoming;
      if(!validProfile(event) || (!fresh && this.profileRecords.has(pubkey)))return;
      const saved=await this.profileCache.put(event,{replace:fresh});
      const installed = this.profileRecords.get(pubkey);
      if(!installed || compareEvents(saved.event,installed.event)<=0)this.installProfile(saved);
    }));
  }
  async profile(pubkey, options = {}) {
    const event=await this.replacement(0, pubkey, options.fresh?{...options,required:true}:options);
    if(options.fresh&&!validProfile(event))throw new Error('有効なプロフィールを取得できませんでした。保存済みの情報は変更していません');
    await this.verifyProfiles([pubkey],{fresh:!!options.fresh});
    return this.peekProfile(pubkey);
  }
  async profiles(pubkeys, options = {}) {
    const results = await Promise.all(unique(pubkeys).filter(isHex).map(p => this.replacementRead(0, p, options)));
    if (options.required && results.some(r => !confirmedReplacement(r)))
      throw incompleteRead({complete:false, ignored:uniqueIssues(results,'ignored'), errors:uniqueIssues(results,'errors')}, 'プロフィールの一部を確認できませんでした');
    await this.verifyProfiles(pubkeys,{fresh:!!options.fresh});
    const ignored=uniqueIssues(results,'ignored');
    return {events: sortEvents(results.flatMap(r => r.events)), complete: results.every(r => r.complete),
      errors: uniqueIssues(results,'errors'), ...(ignored.length?{ignored}:{})};
  }

  /** The profile path and the feed decoration path share in-progress reads. */
  async replacementRead(kind, pubkey, {all = false, fresh = false, required = false, feed = false} = {}) {
    if (!isHex(pubkey)) return Promise.reject(new Error('公開鍵が不正です'));
    const relays = this.readRelays(all);
    if (kind === 0) await this.cachedProfiles([pubkey]);
    return this.readAfterCache(kind,pubkey,relays,{all,fresh,required,feed});
  }
  readAfterCache(kind, pubkey, relays, {all=false, fresh=false, required=false, feed=false}={}) {
    // Writes/all-relay reads must NEVER be satisfied from session metadata.
    const known = kind === 0 && !fresh && !all && !required ? this.knownProfile(pubkey, relays) : null;
    if (known) return Promise.resolve({...emptyResult(), events: [known]});
    const key = `replace:${this.generation}:${relayScope(relays)}:${kind}:${pubkey}:${fresh}:${required}`;
    if (this.pending.has(key)) return this.pending.get(key);
    const promise = this.batchQuery([{kinds: [kind], authors: [pubkey], limit: 1}], relays, {fresh,feed})
      .finally(() => this.pending.delete(key));
    this.pending.set(key, promise); return promise;
  }
  async replacement(kind, pubkey, options = {}) {
    const result = await this.replacementRead(kind, pubkey, options);
    if (options.required && !confirmedReplacement(result)) throw incompleteRead(result, '最新のデータを全リレーで確認できませんでした。既存の設定を消さないため変更を中止しました');
    // An absent/failed forced read is not replaced with an old response.
    return latest(result.events.filter(e => e.kind === kind && e.pubkey === pubkey));
  }
  batchQuery(filters, relays = this.readRelays(), {fresh=false,feed=false}={}) {
    if (!filters.length) return Promise.resolve(emptyResult());
    return new Promise(resolve => {
      this.batchQueue.push({filters, relays, fresh, feed, generation: this.generation, resolve});
      if (!this.batchTimer) this.batchTimer = setTimeout(() => void this.flushBatch(), 60);
    });
  }
  flushReadyBatch() {
    if(!this.batchTimer)return;
    clearTimeout(this.batchTimer);
    void this.flushBatch();
  }
  async flushBatch() {
    const queue = this.batchQueue; this.batchQueue = []; this.batchTimer = null;
    const groups = new Map();
    for (const item of queue) {
      const key = `${item.generation}:${relayScope(item.relays)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    await Promise.all([...groups.values()].map(async group => {
      const {relays, generation} = group[0];
      try {
        if(generation!==this.generation){for(const item of group)item.resolve({...emptyResult(),complete:false});return;}
        const filters = compactLatestFilters(group.flatMap(item => item.filters));
        const result = await this.query(filters, {relays, profileBatch: true, retain: false, feed:group.every(item=>item.feed)});
        if (generation === this.generation) {
          await Promise.all(result.events.map(event => this.accept(event)));
          // An explicit successful refresh may replace only the requested profiles.
          // Valid positive partial metadata can be stored, but never a missing result.
          const forced=new Set(group.filter(item=>item.fresh).flatMap(item=>item.filters.filter(f=>f.kinds?.includes(0)).flatMap(f=>f.authors)));
          await this.rememberProfiles(result.events.filter(e=>!forced.has(e.pubkey)), relays);
          if(confirmedReplacement(result))await this.rememberProfiles(result.events.filter(e=>forced.has(e.pubkey)),relays,{fresh:true});
        }
        // Most callers request one exact author. Index once, retaining all
        // versions and kinds in relay order. Always apply the original filters.
        const byAuthor = group.length > 1 ? new Map() : null;
        if (byAuthor) for (const event of result.events) {
          let bucket = byAuthor.get(event.pubkey);
          if (!bucket) byAuthor.set(event.pubkey,bucket=[]);
          bucket.push(event);
        }
        for (const item of group) {
          const authors = item.filters.length === 1 && item.filters[0].authors;
          const candidates = byAuthor && authors?.length === 1 ? byAuthor.get(authors[0]) ?? [] : result.events;
          item.resolve({...result, events: candidates.filter(e => item.filters.some(f => matchesFilter(e, f)))});
        }
      } catch (error) {
        const result = {events: [], complete: false, errors: relays.map(relay => ({relay, reason: error.message}))};
        this.emit('warning', error.message);
        for (const item of group) item.resolve(result);
      }
    }));
  }
  /** Load only the metadata needed to display this page's authors. */
  async decorate(events, options) {
    const authors = unique(events.map(e => e.pubkey)).filter(isHex);
    if(isHex(options?.owner) && !authors.includes(options.owner))authors.push(options.owner);
    const progressive = typeof options?.onCached === 'function';
    const generation = this.generation;
    if (authors.some(key=>!this.profileRecords.has(key))) {
      await this.cachedProfiles(authors);
      if (generation !== this.generation) return {...emptyResult(),complete:false};
    }
    // Touch the LRU once per known author without building a resolved promise
    // and a synthetic per-author network result for every cache hit.
    const profiles = [], missing = [];
    for (const key of authors) {
      const event = this.knownProfile(key);
      if (event) profiles.push(event);
      else missing.push(key);
    }
    let results = [];
    if (missing.length) {
      if (progressive && profiles.length) options.onCached(events.filter(e=>this.profileRecords.has(e.pubkey)));
      const relays = this.readRelays();
      const reads = missing.map(author=>this.readAfterCache(0,author,relays,{feed:progressive}));
      if (progressive)this.flushReadyBatch();
      results = await Promise.all(reads);
      for (const result of results) profiles.push(...result.events);
    }
    let unverified;
    if (!progressive) await this.verifyProfiles(authors);
    else if (this.verifier && this.settings.value.verifyNip05) {
      unverified=authors.filter(key=>{
        const record=this.profileRecords.get(key);
        if(!record || record.verification)return false;
        const value=this.parseProfile(record.event).nip05;
        return typeof value==='string' && value.length>0;
      });
    }
    const errors = results.length ? uniqueIssues(results,'errors') : [];
    const ignored = results.length ? uniqueIssues(results,'ignored') : [];
    return {events: sortEvents(profiles), complete: results.every(r => r.complete), errors,
      ...(unverified?.length?{unverified}:{}),
      ...(ignored.length?{ignored}:{})};
  }
  /** NIP-19/NIP-33 coordinates. Exact d-tag filters must not be compacted. */
  async address(reference) {
    const {kind,pubkey,identifier}=reference;
    if (!isHex(pubkey) || !Number.isInteger(kind) || typeof identifier!=='string') return null;
    if (kind===0) return this.replacement(0,pubkey);
    const generation=this.generation, relays=this.readRelays();
    const key=`address:${generation}:${relayScope(relays)}:${referenceKey(reference)}`;
    if (this.pending.has(key)) return this.pending.get(key);
    const filter={kinds:[kind],authors:[pubkey],...(kind>=30000?{'#d':[identifier]}:{}),limit:1};
    const promise=this.batchQuery([filter],relays).then(result=>{
      if (generation!==this.generation) return null;
      const event=latest(result.events.filter(e=>matchesReference(e,reference)));
      if (!event && !result.complete && !onlyIgnored(result)) throw new Error('投稿の取得を完了できませんでした');
      return event;
    }).finally(()=>this.pending.delete(key));
    this.pending.set(key,promise); return promise;
  }
  async event(id) {
    if (!isHex(id)) return null;
    const generation=this.generation, relays=this.readRelays(), scope=relayScope(relays);
    const key=`id:${generation}:${scope}:${id}`;
    if (this.pending.has(key)) return this.pending.get(key);
    const promise = new Promise((resolve,reject) => {
      this.idQueue.set(key,{id,generation,relays,scope,resolve,reject});
      if (!this.idTimer) this.idTimer=setTimeout(()=>void this.flushIds(),60);
    }).finally(()=>this.pending.delete(key));
    this.pending.set(key,promise);return promise;
  }
  async flushIds() {
    const entries=[...this.idQueue.values()];this.idQueue.clear();this.idTimer=null;
    const scopes=new Map();
    for(const item of entries){
      const key=`${item.generation}:${item.scope}`;
      if(!scopes.has(key))scopes.set(key,[]);scopes.get(key).push(item);
    }
    for(const items of scopes.values())for(const group of chunks(items,100)){
      const {generation,relays}=group[0];
      try {
        if(generation!==this.generation)throw new Error('表示先が変更されたため投稿の取得を中止しました');
        const result=await this.query([{ids:group.map(item=>item.id),limit:group.length}],{relays,retain:false});
        if(generation!==this.generation)throw new Error('表示先が変更されたため投稿の取得を中止しました');
        await Promise.all(result.events.map(event=>this.accept(event)));
        for(const item of group){
          const event=result.events.find(event=>event.id===item.id);
          if(!event && !result.complete && !onlyIgnored(result))item.reject(new Error('投稿の取得を完了できませんでした。同じ取得ボタンで再試行してください'));
          else item.resolve(event??null);
        }
      }catch(error){for(const item of group)item.reject(error);}
    }
  }
  async published(event) {
    await this.accept(event);
    if (event.kind === 0) { await this.rememberProfiles([event], this.readRelays(),{fresh:true}); await this.verifyProfiles([event.pubkey]); }
    this.emit('published', event);
  }
}
