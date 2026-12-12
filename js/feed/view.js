import { EventPager } from './pagination.js?v=1.3.7';
import { chunks, compareEvents } from '../core/utils.js?v=1.3.7';
import { el, button, busy, empty, avatar, toast } from '../ui/dom.js?v=1.3.7';
import { local } from '../core/storage.js?v=1.3.7';
export function composer(app,parent=null){
  const area=el('textarea',{rows:3,placeholder:parent?'返信を投稿':'いまどうしてる？',maxLength:16000,'aria-label':parent?'返信本文':'投稿本文'});
  const draftKey=`draft:${app.session.pubkey}:${parent?.id??'post'}`;area.value=local.get(draftKey)??'';
  area.addEventListener('input',()=>local.set(draftKey,area.value));
  const send=button(parent?'返信':'ポスト',async()=>busy(send,async()=>{
    if(!app.session.pubkey){await app.login();return;}
    const submitted=area.value;if(!submitted.trim())return;
    const onPosted=app.onPosted;
    const event=await app.social.post(submitted,parent);
    if(!event)return;
    // Edits made while the signature/relay is pending belong to the next post.
    if(area.value===submitted)area.value='';
    if(local.get(draftKey)===submitted)local.remove(draftKey);
    toast('投稿しました');if(row.isConnected)onPosted?.(event);
  }),'button primary');
  const row=el('section',{class:'composer'},avatar(app.repo.peekProfile(app.session.pubkey),'avatar',app.settings.value.loadImages),el('div',{class:'composer-content'},area,el('div',{class:'composer-bottom'},send)));
  if(!app.session.pubkey){area.disabled=true;area.placeholder='ログインすると投稿できます';send.textContent='ログイン';}
  return row;
}
/** Scroll position is used only for layout. It never determines a relay filter. */
export class FeedView {
  constructor(app, host, {key, filters, notification=false, threadId=null, composerEnabled=false, moderate=true, beforeRead=null}) {
    this.app=app; this.host=host; this.key=key; this.filters=filters;
    this.notification=notification; this.threadId=threadId; this.moderate=moderate;this.beforeRead=beforeRead;
    this.dead=false; this.operation=null; this.visibleEvents=[]; this.nodes=new Map();
    this.ignoredReadRelays=null;this.readState=null;
    this.pager=new EventPager(filters=>this.queryPage(filters),filters,app.settings.value.batchSize);
    this.list=el('div',{class:'timeline'});
    this.status=el('div',{class:'feed-status',role:'status'});
    this.toolbar=el('nav',{class:'feed-toolbar','aria-label':'投稿の読み込み'});
    this.buttons={};
    for (const [direction, label, title] of [
      ['older','下','古い投稿を読み込む'],
      ['newer','上','新しい投稿を読み込む'],
      ['latest','最新','最新の投稿を読み込む']
    ]) {
      const b=button(label,()=>this.read(direction).catch(e=>toast(e.message,e.ignored!==true)),
        'button feed-read-button',{title,'aria-label':label,dataset:{direction}});
      this.buttons[direction]=b; this.toolbar.append(b);
    }
    this.start=el('div',{class:'feed-start','aria-hidden':'true'});
    host.append(this.start,this.toolbar);
    if(composerEnabled)host.append(composer(app));
    host.append(this.status,this.list);
    app.activeFeed=this;
  }
  alive(){return !this.dead && this.host.isConnected;}
  dispose(){this.dead=true;}
  init(){return Promise.resolve();}
  async queryPage(filters) {
    if(!this.alive())throw new Error('画面が変更されました');
    // A page may narrow its range several times. A refusal ends this relay's
    // part of that one button operation; it must not be resent by each probe.
    // These receipts are discarded at the end of the operation. Other kinds
    // (including profile decoration) and later manual reads remain independent.
    const ignored=this.ignoredReadRelays;
    const relays=this.app.repo.readRelays().filter(relay=>!ignored?.has(relay));
    if(!relays.length)return {events:[],complete:false,errors:[],ignored:[...(ignored?.values()??[])]};
    const result=await this.app.repo.query(filters,{relays,retain:false,page:true});
    for(const resultIgnored of result.ignored??[])ignored?.set(resultIgnored.relay,resultIgnored);
    return result;
  }
  current(direction) { return this.pager.edge(direction); }
  scrollAnchor() {
    // Top-level timeline cards are in document order. Locate the first card
    // intersecting the reading area without measuring every retained node.
    if (!this.nodes.size || !window.scrollY) return null;
    const top=Math.max(56,this.toolbar.getBoundingClientRect().bottom);
    const rows=this.list.children;
    let lo=0, hi=rows.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(rows[mid].getBoundingClientRect().bottom<=top)lo=mid+1;
      else hi=mid;
    }
    const node=rows[lo];
    return node?{id:node.dataset.eventId,top:node.getBoundingClientRect().top}:null;
  }
  restorePosition(position) {
    if(!position)return;
    const node=this.nodes.get(position.id);
    if(node)window.scrollBy({top:node.getBoundingClientRect().top-position.top,behavior:'instant'});
  }
  read(direction,{initial=false}={}) {
    if(this.operation)return this.operation;
    const anchor=direction==='latest'?null:this.pager.edge(direction);
    this.ignoredReadRelays=new Map();
    this.operation=(async()=>{
      Object.values(this.buttons).forEach(b=>{b.disabled=true;});
      const loadingPosition=this.scrollAnchor();
      this.toolbar.setAttribute('aria-busy','true');this.status.textContent='読み込み中…';
      this.restorePosition(loadingPosition);
      const checkpoint=this.pager.snapshot();
      const readState={checkpoint,insertedIds:new Set()};this.readState=readState;
      try{
        this.app.posts.beginRead?.();
        if(this.beforeRead){const filters=await this.beforeRead();if(!this.alive())return;if(filters)this.pager.baseFilters=filters;}
        const page=await this.pager.load(direction,anchor);
        if(!this.alive())return;
        await Promise.all(page.map(e=>this.app.repo.accept(e)));
        const candidates=page.filter(e=>this.candidate(e));
        let info;
        try { info=candidates.length ? await this.app.repo.decorate(candidates) : {complete:true}; }
        catch(error) { info={events:[],complete:false,errors:[{reason:error.message}]}; }
        // Unknown due to a failed metadata read is not a confirmed incomplete
        // profile. Keep the cursor retryable without changing any mute rules.
        const refusedProfiles=!info.complete && info.ignored?.length && !info.errors?.length;
        if(!info.complete && !refusedProfiles && this.moderate && !this.notification &&
           this.app.settings.value.hideIncompleteProfiles && candidates.some(e=>!this.app.repo.knownProfile(e.pubkey))) {
          throw new Error('投稿者情報の取得が未完了です。表示条件を確認できないため位置を進めず、同じページを再試行します');
        }
        if(!this.alive())return;
        let reactionWarning='';
        if(candidates.length&&this.notification&&this.app.social?.reactionReplies){
          try{await this.app.social.reactionReplies.prepare(candidates);}
          catch{reactionWarning='いいね済みの確認を完了できませんでした';}
          if(!this.alive())return;
        }
        // Capture at commit time: the reader may have scrolled while the
        // network or metadata was pending. Never jump back to the click time.
        const position=this.scrollAnchor();
        // A successful signed post can arrive while a read is pending. It is
        // part of this view even if the older query snapshot cannot contain it.
        for(const id of readState.insertedIds)this.pager.insert(checkpoint.events.get(id));
        const reset=(direction==='latest'||!anchor)&&this.pager.complete;
        if(reset || page.length || !this.pager.events.size)this.render({reset,added:page});
        const hidden=page.filter(e=>!this.nodes.has(e.id)).length;
        this.status.textContent=[this.pager.warning,
          page.length?`${page.length}件を取得${hidden?`（${hidden}件は表示条件により非表示）`:''}`:this.pager.warning?'取得未完了です。読み込みボタンで再試行できます':'この範囲に投稿はありません',
          refusedProfiles?'取得に対応するリレーがない投稿者情報は省略しました':!info.complete?'投稿者情報の一部を取得できませんでした':null,reactionWarning].filter(Boolean).join(' · ');
        if(direction==='latest'&&this.pager.complete&&!initial) window.scrollTo({top:Math.max(0,window.scrollY+this.start.getBoundingClientRect().top-56),behavior:'instant'});
        else this.restorePosition(position);
      } catch(error){
        this.pager.restore(checkpoint);
        if(this.alive()){
          const position=this.scrollAnchor();this.render();this.status.textContent=error.message;this.restorePosition(position);
        }
        throw error;
      }
      finally{this.ignoredReadRelays=null;this.readState=null;Object.values(this.buttons).forEach(b=>{b.disabled=false;});this.toolbar.removeAttribute('aria-busy');}
    })().finally(()=>{this.operation=null;});
    return this.operation;
  }
  candidate(event) {
    if(this.threadId && this.app.parentId(event)!==this.threadId)return false;
    const mod=this.app.moderation;
    if(mod.pubkeyMuted(event.pubkey))return false;
    if(!this.moderate || this.notification)return true;
    // Skip metadata work only for content which cannot become visible when
    // the author's verification status arrives.
    const allow=this.app.settings.value.allowVerifiedNip05;
    return !mod.content.some(rule=>(!allow||rule.forced)&&rule.test(event.content));
  }
  visible(event) {
    if(this.threadId && this.app.parentId(event)!==this.threadId)return false;
    if(!this.moderate)return !this.app.moderation.pubkeyMuted(event.pubkey);
    return !this.app.moderation.muted(event,this.app.repo.peekProfile(event.pubkey),{notification:this.notification});
  }
  render({reset=false,entries=this.pager.events,added=null}={}){
    if(!this.alive())return;
    if(reset){this.list.replaceChildren();this.nodes.clear();}
    this.list.querySelector('.empty-state')?.remove();
    const {repo,session,settings}=this.app;
    const mute=repo.replacements.get(`10000:${session.pubkey}`);
    const incremental=added && !reset && this.renderedSettings===settings.value &&
      this.renderedMute===mute && this.renderedEpoch===repo.profileEpoch;
    this.renderedSettings=settings.value;this.renderedMute=mute;this.renderedEpoch=repo.profileEpoch;
    if(incremental){
      // Already mounted cards keep their controls, iframe and identity state.
      // A late ID can also belong in the middle of the boundary second.
      for(const event of added){
        if(this.nodes.has(event.id) || !this.visible(event))continue;
        let lo=0,hi=this.visibleEvents.length;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(compareEvents(this.visibleEvents[mid],event)<0)lo=mid+1;
          else hi=mid;
        }
        const before=this.visibleEvents[lo],node=this.app.posts.render(event,{notification:this.notification});
        this.list.insertBefore(node,before?this.nodes.get(before.id):null);
        this.nodes.set(event.id,node);this.visibleEvents.splice(lo,0,event);
      }
    }else{
      this.visibleEvents=Array.from(entries.values()).filter(e=>this.visible(e)).sort(compareEvents);
      const ids=new Set(this.visibleEvents.map(e=>e.id));
      for(const [id,node] of this.nodes)if(!ids.has(id)){node.remove();this.nodes.delete(id);}
      let cursor=this.list.firstElementChild;
      for(const event of this.visibleEvents){
        let node=this.nodes.get(event.id);
        if(!node){node=this.app.posts.render(event,{notification:this.notification});this.nodes.set(event.id,node);}
        if(node!==cursor)this.list.insertBefore(node,cursor);else cursor=cursor.nextElementSibling;
      }
    }
    if(!this.visibleEvents.length)this.list.append(empty(entries.size?'表示できる投稿がありません':'投稿が見つかりません',entries.size?'現在の表示・ミュート条件で非表示になっています。':'設定中のリレーの範囲です。'));
  }
  async insert(event){
    if(!this.alive())return;
    const position=this.scrollAnchor(),state=this.readState;
    this.pager.insert(event);
    if(state){
      if(!state.checkpoint.events.has(event.id))state.checkpoint.localIds.add(event.id);
      state.checkpoint.events.set(event.id,event);state.insertedIds.add(event.id);
    }
    // Until a read commits, keep its existing rendered view plus authored
    // inserts. A metadata failure must not expose an unconfirmed remote page.
    this.render({entries:state?.checkpoint.events??this.pager.events});
    this.restorePosition(position);
  }
}
export function feedFilters(app,view){
  if(view==='global')return [{kinds:[1,6,16]}];
  if(view==='notifications')return [{kinds:[1,6,7,16],'#p':[app.session.pubkey]}];
  const authors=[...new Set([app.session.pubkey,...app.social.following])];
  return chunks(authors,100).map(group=>({kinds:[1,6,16],authors:group}));
}
