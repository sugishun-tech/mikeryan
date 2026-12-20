import { relayEntries, relayListTags, changeRelayTags } from '../profiles/relay-list.js?v=1.3.12';
import { APP_NAME, OUTBOX_RETENTION, storagePrefix } from '../core/config.js?v=1.3.12';
import { Emitter, compareEvents, isHex, latest, nowSeconds, normalizeRelay, parseJSON, replyTags, unique } from '../core/utils.js?v=1.3.12';
import { snapshotSignedEvent } from '../auth/session.js?v=1.3.12';
import { verifyEvent } from '../core/crypto.js?v=1.3.12';
import { ReactionReplies } from './reaction-replies.js?v=1.3.12';
import { isRetryableDelivery, normalizeDelivery, retryRelays } from './delivery.js?v=1.3.12';
const pubkeys = event => unique((event?.tags ?? []).filter(t=>t[0]==='p' && isHex(t[1])).map(t=>t[1]));
const REACTION_REPLY = Symbol('notification reaction reply');
const checkOutgoing = (event, permission) => { if (event.kind === 7 && permission !== REACTION_REPLY) throw new Error('いいねの送信は通知のリアクション専用ボタンから行ってください'); };
export { pubkeys };
export class Social extends Emitter {
  constructor(repository, session, settings, storage, network) {
    super(); this.repo=repository;this.session=session;this.settings=settings;this.storage=storage;this.network=network;
    this.following=new Set();this.followingKnown=false;this.pending=new Set();this.writeQueue=Promise.resolve();this.outboxQueue=Promise.resolve();this.deliveries=new Map();
    this.actions=new Map();
    this.reactionReplies=new ReactionReplies(this,(event,relays,results,onDelivery)=>this.sendSigned(event,relays,results,REACTION_REPLY,onDelivery));
    this.repo.on('replace',({event})=>{if(event.pubkey===this.session.pubkey && event.kind===3){this.following=new Set(pubkeys(event));this.followingKnown=true;this.emit('following',this.following);}});
  }
  beginView() { this.following=new Set();this.followingKnown=false;this.emit('following',this.following);this.reactionReplies.beginView(); }
  async loadAccount({feed=false}={}) {
    const key=this.session.pubkey;if(!key)return;
    const generation=this.repo.generation;
    // Home needs both lists. The owner's profile is decorative and can
    // share the page's metadata REQ instead of delaying the post query.
    const lists=[this.repo.replacement(3,key,{required:true,feed}),this.repo.replacement(10000,key,{required:true,feed})];
    if(feed)this.repo.flushReadyBatch();
    else lists.push(this.repo.profile(key));
    const [contacts]=await Promise.all(lists);
    if(this.session.pubkey!==key||generation!==this.repo.generation)return;
    this.following=new Set(pubkeys(latest([contacts,this.repo.replacements?.get(`3:${key}`)])));this.followingKnown=true;this.emit('following',this.following);
  }
  sessionContext() {
    return {pubkey:this.session.pubkey, epoch:this.session.epoch, relays:JSON.stringify(this.settings.value.relays)};
  }
  sameSession(context) { return !!context.pubkey && this.session.pubkey === context.pubkey && this.session.epoch === context.epoch; }
  checkSession(context) {
    if (!context.pubkey) throw new Error('ログインしてください');
    if (this.session.loginPromise || !this.sameSession(context)) throw new Error('操作中にアカウントが変更されました。元のアカウントで操作し直してください');
    if (context.relays !== JSON.stringify(this.settings.value.relays)) throw new Error('送信先リレーが変更されました。設定を確認して操作し直してください');
  }
  async publish(template, context = this.sessionContext()) {
    checkOutgoing(template);
    this.checkSession(context);
    const event=await this.session.sign({...template,tags:[...(template.tags??[]).filter(t=>t[0]!=='client'),['client',APP_NAME]]});
    this.checkSession(context);
    if (event.pubkey !== context.pubkey) throw new Error('署名したアカウントが一致しません');
    return this.sendSigned(event);
  }
  /** Serialize read-modify-write locally and, where available, across tabs.
   * Only signed user-authored deliveries enter this store, never fetched lists.
   */
  updateOutbox(event, results) {
    const task = async () => {
      const key=`outbox:${event.pubkey}`, stored=await this.storage.get(key);
      const outbox=Array.isArray(stored)?stored:[];
      const previous=outbox.find(item=>item?.event?.id===event.id);
      const merged=new Map();
      for (const raw of [...(previous?.results??[]),...results]) {
        const result=normalizeDelivery(raw);if(!result)continue;
        const old=merged.get(result.relay);
        // Neither a provisional send nor a lost acknowledgement can undo an
        // accepted result or requeue an explicit terminal relay refusal.
        if (!old?.accepted && (result.accepted || !old?.ignored || result.ignored)) merged.set(result.relay,result);
      }
      const delivery=[...merged.values()], remaining=outbox.filter(item=>item?.event?.id!==event.id);
      if (!delivery.length || delivery.some(isRetryableDelivery)) remaining.push({event,results:delivery,time:previous?.time??Date.now()});
      const persistent=await this.storage.set(key,remaining.slice(-30),OUTBOX_RETENTION)!==false;
      if (!persistent && this.session.pubkey===event.pubkey) this.emit('notice','再送情報を永続保存できません。このタブを閉じる前に保存許可・容量を確認してください');
      return {results:delivery,persistent};
    };
    const run=this.outboxQueue.then(()=>globalThis.navigator?.locks
      ? navigator.locks.request(`${storagePrefix()}outbox:${event.pubkey}`,task) : task());
    this.outboxQueue=run.catch(()=>{});return run;
  }
  sendSigned(event, relays = this.settings.value.relays, acceptedResults = [], permission, onDelivery) {
    try { checkOutgoing(event,permission); } catch (error) { return Promise.reject(error); }
    const context=this.sessionContext(), generation=this.repo.generation;
    const signed=snapshotSignedEvent(event), targets=[...relays];
    return this.#delivery(signed,()=>this.#transmit(signed,targets,acceptedResults,onDelivery,context,generation));
  }
  // Serialize the entire delivery, not just individual outbox writes. A late
  // timeout in a second tab must never recreate a row removed after an OK.
  // Reaction replies already hold a separate account lock across the send.
  #delivery(event,task) {
    if(this.deliveries.has(event.id))return this.deliveries.get(event.id);
    const locks=globalThis.navigator?.locks;
    const run=event.kind!==7 && locks
      ? locks.request(`${storagePrefix()}delivery:${event.id}`,{ifAvailable:true},lock=>{
          if(!lock)throw new Error('別のタブで同じ投稿を送信中です。完了後に送信結果を確認してください');
          return task();
        })
      : task();
    const job=run.finally(()=>{if(this.deliveries.get(event.id)===job)this.deliveries.delete(event.id);});
    this.deliveries.set(event.id,job);return job;
  }
  async #transmit(event,relays,acceptedResults,onDelivery,context,generation) {
    this.checkSession(context);
    if (event.pubkey!==context.pubkey) throw new Error('別アカウントの送信は再実行できません');
    const targets=unique(relays.map(normalizeRelay));
    if (!targets.length || targets.includes(null)) throw new Error('送信先リレーが不正です');
    // Persist BEFORE transport: a crashed worker or lost OK must not lose the
    // exact signed event, or encourage composing a duplicate post.
    await this.updateOutbox(event,[...acceptedResults,...targets.map(relay=>({relay,accepted:false,reason:'送信結果を確認中'}))]);
    this.checkSession(context);
    let response;
    try { response=await this.network.publish({event,relays:targets,gap:this.settings.value.requestGapMs}); }
    catch(error) { response={results:targets.map(relay=>({relay,accepted:false,retryable:true,reason:error?.message||'送信結果を確認できません'}))}; }
    // Count only explicit acknowledgements for the requested destinations.
    // A missing or malformed result leaves a retryable entry, even if the
    // provisional outbox write has since been evicted by another tab.
    const reports=Array.isArray(response?.results) ? response.results : [];
    const outcomes=targets.map(relay=>({relay,accepted:false,retryable:true,reason:'送信結果を確認できません'}));
    for(const report of reports) {
      if(typeof report?.accepted==='boolean' && targets.includes(normalizeRelay(report.relay)))outcomes.push(report);
    }
    const saved=await this.updateOutbox(event,[...acceptedResults,...outcomes]);
    const result={results:saved.results,accepted:saved.results.filter(r=>r.accepted).length,total:saved.results.length,
      pending:saved.results.filter(isRetryableDelivery).length,ignored:saved.results.filter(r=>r.ignored).length};
    if(onDelivery)await onDelivery(result);
    // Complete the original account's receipts even after logout, without
    // surfacing a delivery status or triggering a render for another user.
    if(!this.sameSession(context))return result.accepted ? event : null;
    this.emit('delivery',result);
    if (!result.accepted && !result.pending) {
      this.emit('notice','このイベントを受理したリレーがないため、送信は完了していません。拒否したリレーには再送しません');
      return null;
    }
    if (!result.accepted) throw new Error(saved.persistent
      ? 'どのリレーにも受理を確認できませんでした。署名済みイベントを設定の「未完了の送信」に保存しました。新しく投稿し直す前に、そちらから再送してください'
      : 'どのリレーにも受理を確認できず、再送情報の永続保存にも失敗しました。このタブを閉じず、設定の「未完了の送信」から再送してください');
    if (this.sameSession(context) && generation===this.repo.generation) {
      try { await this.repo.published(event); }
      catch(error) { if(this.sameSession(context))this.emit('notice',`送信は完了しましたが、画面への反映に失敗しました: ${error?.message??'表示更新失敗'}`); }
    }
    if (result.pending && this.sameSession(context)) this.emit('notice',`${result.accepted}リレーに保存しました。結果未確認の${result.pending}リレーは設定画面から再送できます`);
    return event;
  }
  shareAction(key,task) {
    if(this.actions.has(key))return this.actions.get(key);
    const job=task().finally(()=>this.actions.delete(key));
    this.actions.set(key,job);return job;
  }
  async retry(event,displayed) {
    checkOutgoing(event);
    const context=this.sessionContext();this.checkSession(context);
    if(event.pubkey!==context.pubkey)throw new Error('別アカウントの送信は再実行できません');
    const selected=snapshotSignedEvent(event), generation=this.repo.generation;
    return this.#delivery(selected,async()=>{
      const rows=await this.storage.get(`outbox:${context.pubkey}`);
      this.checkSession(context);
      const item=rows?.find(row=>row?.event?.id===selected.id);
      if(!item)return null;
      const stored=snapshotSignedEvent(item.event);
      if(JSON.stringify(stored)!==JSON.stringify(selected) || !await verifyEvent(stored))
        throw new Error('保存済みの送信内容または署名を検証できないため、再送を中止しました');
      this.checkSession(context);
      const failed=retryRelays(item.results,displayed);
      if(!failed.length){await this.updateOutbox(stored,item.results);return item.results.some(r=>r.accepted)?stored:null;}
      return this.#transmit(stored,failed,item.results.filter(r=>!isRetryableDelivery(r)),null,context,generation);
    });
  }
  post(content, parent=null) {
    const text=String(content).trim();if(!text)throw new Error('本文を入力してください');
    // Navigation can recreate a second enabled composer for the same draft
    // before the first signature or acknowledgement arrives.
    const context=this.sessionContext();
    const key=JSON.stringify([context,parent?.id,text]);
    return this.shareAction(key,()=>this.publish({kind:1,content:text,tags:parent?replyTags(parent,context.pubkey):[]},context));
  }
  exclusive(kind,task,context=this.sessionContext()) {
    const pubkey=context.pubkey;if(!pubkey)return Promise.reject(new Error('ログインしてください'));
    const run=this.writeQueue.then(async()=>{
      this.checkSession(context);
      const locked=()=>{this.checkSession(context);return task(pubkey,context);};
      return globalThis.navigator?.locks ? navigator.locks.request(`${storagePrefix()}write:${pubkey}:${kind}`,locked) : locked();
    });this.writeQueue=run.catch(()=>{});return run;
  }
  async writeSource(kind,key) {
    const observed=this.repo.replacements?.get(`${kind}:${key}`);
    const remote=await this.repo.replacement(kind,key,{fresh:true,all:true,required:true});
    // Still consult every configured relay. A stale/empty complete reply may
    // not undo a newer, signed state already observed during this operation.
    return latest([remote,observed,this.repo.replacements?.get(`${kind}:${key}`)]);
  }
  async toggleFollow(target) {
    if(!isHex(target)||target===this.session.pubkey)throw new Error('フォロー対象が不正です');
    if(this.pending.has(`follow:${target}`))return;this.pending.add(`follow:${target}`);this.emit('followBusy',target);
    try{return await this.exclusive(3,async (key,context)=>{
      const current=await this.writeSource(3,key);this.checkSession(context);
      const exists=pubkeys(current).includes(target);
      const tags=(current?.tags??[]).filter(t=>!(t[0]==='p'&&t[1]===target));if(!exists)tags.push(['p',target]);
      const event=await this.publish({kind:3,created_at:Math.max(nowSeconds(),(current?.created_at??0)+1),tags,content:current?.content??''},context);
      if(!event)return null;
      if(this.sameSession(context)){this.following=new Set(pubkeys(event));this.followingKnown=true;this.emit('following',this.following);}return !exists;
    });}finally{this.pending.delete(`follow:${target}`);this.emit('followBusy',target);}
  }
  editProfile(fields,context=this.sessionContext()) {
    fields=structuredClone(fields);
    return this.exclusive(0,async (key,scope)=>{
      const current=await this.writeSource(0,key);this.checkSession(scope);
      const profile=current?parseJSON(current.content,null):{};
      if(!profile||typeof profile!=='object'||Array.isArray(profile))throw new Error('既存プロフィールのJSONが不正です');
      for(const k of ['name','display_name','about','picture','banner','nip05','website','lud16']){
        if(fields[k]===undefined)continue;const value=String(fields[k]).trim();if(value)profile[k]=value;else delete profile[k];
      }
      return this.publish({kind:0,created_at:Math.max(nowSeconds(),(current?.created_at??0)+1),content:JSON.stringify(profile),tags:current?.tags??[]},scope);
    },context);
  }
  async list(kind,owner) { return pubkeys(await this.repo.replacement(kind,owner)); }
  async followingBack(owner, candidates, {evidence = []} = {}) {
    if (!isHex(owner)) throw new Error('公開鍵が不正です');
    const keys = unique(candidates).filter(isHex), generation = this.repo.generation;
    // A reverse-index result is already a verified kind:3 event. Do not throw
    // it away when an author lookup is missing, older, or partially offline.
    // These records are view-local evidence, never a persistent list cache.
    const requested = new Set(keys), seeds = new Map();
    for (const event of evidence) if (event?.kind === 3 && requested.has(event.pubkey)) {
      seeds.set(event.pubkey, latest([seeds.get(event.pubkey), event]));
    }
    const reads = await Promise.allSettled(keys.map(key => this.repo.replacementRead(3, key)));
    if (generation !== this.repo.generation) throw new Error('表示先が変更されました');
    const back = new Set();
    back.contacts = new Map(); back.unknown = new Set(); back.incomplete = new Set(); back.errors = [];
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i], read = reads[i];
      const result = read.status === 'fulfilled' ? read.value : {events:[], complete:false, errors:[{reason:read.reason?.message ?? '取得失敗'}]};
      const current = latest([seeds.get(key), ...(result.events ?? []), this.repo.replacements?.get(`3:${key}`)]
        .filter(event => event?.kind === 3 && event.pubkey === key));
      if (current) {
        back.contacts.set(key, current);
        await this.repo.accept(current);
        if (pubkeys(current).includes(owner)) back.add(key);
      } else back.unknown.add(key);
      // No event is NOT a signed empty list. Keep it distinguishable from an
      // explicit unfollow, and retain retry controls without hiding other users.
      const observed = latest((result.events ?? []).filter(event => event?.kind === 3 && event.pubkey === key));
      if (!result.complete || !observed || (current && compareEvents(observed, current) > 0)) back.incomplete.add(key);
      back.errors.push(...(result.errors ?? []));
    }
    back.complete = back.incomplete.size === 0;
    return back;
  }
  async relaySource(owner, options={}) {
    const modern=await this.repo.replacement(10002,owner,options);
    const contacts=modern?null:await this.repo.replacement(3,owner,options);
    return {modern,contacts,entries:relayEntries(modern,contacts)};
  }
  async relays(owner) { return (await this.relaySource(owner,{required:true})).entries; }
  changeRelay(owner, change) {
    if(owner!==this.session.pubkey)return Promise.reject(new Error('自分の公開リレーだけ変更できます'));
    return this.exclusive(10002,async (key,context)=>{
      const modern=await this.writeSource(10002,key);
      const contacts=modern?null:await this.writeSource(3,key);
      this.checkSession(context);
      const patch=changeRelayTags(relayListTags(modern,contacts),change);
      if(!patch.changed)return {event:modern,entries:relayEntries(modern,contacts),changed:false};
      const event=await this.publish({kind:10002,created_at:Math.max(nowSeconds(),(modern?.created_at??0)+1),
        tags:patch.tags,content:modern?.content??''},context);
      if(!event)return {event:modern,entries:relayEntries(modern,contacts),changed:false,rejected:true};
      return {event,entries:relayEntries(event),changed:true};
    });
  }
}
