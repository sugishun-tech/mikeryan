import { EventPager } from './pagination.js?v=1.3.12';
import { chunks, compareEvents } from '../core/utils.js?v=1.3.12';
import { el, button, busy, empty, avatar, toast } from '../ui/dom.js?v=1.3.12';
import { local } from '../core/storage.js?v=1.3.12';
export function composer(app,parent=null){
  const area=el('textarea',{rows:3,placeholder:parent?'返信を投稿':'いまどうしてる？',maxLength:16000,'aria-label':parent?'返信本文':'投稿本文'});
  const author=app.session.pubkey,draftKey=`draft:${author}:${parent?.id??'post'}`;
  const unsaved=app.unsavedDrafts??=new Map();
  app.currentDraft={area,draftKey};
  area.value=author ? unsaved.get(draftKey)?.text??local.get(draftKey)??'' : '';
  let composing=false;
  area.addEventListener('compositionstart',()=>{composing=true;});
  area.addEventListener('compositionend',()=>{composing=false;});
  area.addEventListener('input',()=>{
    if(!author || author!==app.session.pubkey || !row.isConnected)return;
    if(local.set(draftKey,area.value)){unsaved.delete(draftKey);return;}
    // A quota failure must not roll the draft back on the next route change.
    let draft=unsaved.get(draftKey);
    if(!draft){
      draft={prior:local.get(draftKey)};
      unsaved.set(draftKey,draft);
      toast('下書きを保存できません。現在のタブ内だけに保持します。再読み込みすると失われます',true);
    }
    draft.text=area.value;
  });
  const send=button(parent?'返信':'ポスト',async()=>busy(send,async()=>{
    if(composing || !row.isConnected || author!==app.session.pubkey)return;
    if(!author){await app.login();return;}
    const submitted=area.value;if(!submitted.trim())return;
    const onPosted=app.onPosted;
    const event=await app.social.post(submitted,parent);
    if(!event)return;
    // Edits made while the signature/relay is pending belong to the next post.
    const current=app.currentDraft;
    // Navigating away and back can re-create the same textarea before OK.
    if(current?.draftKey===draftKey && current.area.value===submitted)current.area.value='';
    const fallback=unsaved.get(draftKey),saved=local.get(draftKey);
    if((!fallback || fallback.text===submitted) && (saved===submitted || saved===fallback?.prior)){
      if(local.remove(draftKey))unsaved.delete(draftKey);
      else unsaved.set(draftKey,{text:'',prior:saved});
    }else if(fallback?.text===submitted)unsaved.delete(draftKey);
    if(author!==app.session.pubkey || current?.draftKey!==draftKey || !current.area.isConnected)return;
    toast('投稿しました');
    if(row.isConnected)onPosted?.(event);
  }),'button primary');
  const row=el('section',{class:'composer'},avatar(app.repo.peekProfile(app.session.pubkey),'avatar',app.settings.value.loadImages),el('div',{class:'composer-content'},area,el('div',{class:'composer-bottom'},send)));
  if(!app.session.pubkey){area.disabled=true;area.placeholder='ログインすると投稿できます';send.textContent='ログイン';}
  return row;
}
/** Scroll position is used only for layout. It never determines a relay filter. */
export class FeedView {
  constructor(app, host, {key, filters, notification=false, threadId=null, composerEnabled=false, moderate=true, beforeRead=null, owner=null, muteFor=null}) {
    this.app=app; this.host=host; this.key=key; this.filters=filters;
    this.notification=notification; this.threadId=threadId; this.moderate=moderate;this.beforeRead=beforeRead;
    this.ownerProfile=owner;this.muteFor=muteFor;
    this.dead=false; this.operation=null; this.visibleEvents=[]; this.nodes=new Map();
    this.renderedAuthors=new Map();
    this.ignoredReadRelays=null;this.readState=null;
    this.pager=new EventPager(filters=>this.queryPage(filters),filters,app.settings.currentBatchSize?.()??app.settings.value.batchSize);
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
    this.limitLink=el('a',{class:'feed-limit',href:'#/settings','aria-label':'1回の取得件数を設定'},`上限${this.pager.size}件`);
    this.counts=el('span',{class:'feed-counts'});
    this.summary=el('div',{class:'feed-summary'},this.limitLink,this.counts);
    this.jump=button('新着へ',()=>this.jumpToNew(),'feed-jump');
    this.toolbar.append(this.summary);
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
    const result=await this.app.repo.query(filters,{relays,retain:false,page:true,feed:true,muteFor:this.muteFor});
    if(result.complete)this.muteFor=null;
    for(const resultIgnored of result.ignored??[])ignored?.set(resultIgnored.relay,resultIgnored);
    return result;
  }
  current(direction) { return this.pager.edge(direction); }
  scrollAnchor(keepStart=false) {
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
    if(!node)return null;
    const y=node.getBoundingClientRect().top;
    // A scrolled header or composer doesn't mean the reader left the top
    // of the feed. Anchoring the old first card would hide every new row.
    if(lo===0 && y>=top-1)return keepStart?{atStart:true}:null;
    return {id:node.dataset.eventId,top:y};
  }
  jumpToNew() {
    const target=this.nodes.get(this.jumpId);
    this.jump.remove();
    if(!target)return;
    const top=Math.max(56,this.toolbar.getBoundingClientRect().bottom);
    window.scrollBy({top:target.getBoundingClientRect().top-top-1,behavior:'instant'});
    if(this.lastResult)this.lastResult.jumped=true;
  }
  restorePosition(position) {
    if(!position)return;
    if(position.atStart){
      // A status message can wrap to multiple lines on narrow screens.
      // Shrinking it must not turn a top reader into a mid-list anchor.
      const first=this.list.firstElementChild;
      if(!first || !this.nodes.size)return;
      const delta=first.getBoundingClientRect().top-Math.max(56,this.toolbar.getBoundingClientRect().bottom);
      if(delta<0)window.scrollBy({top:delta-1,behavior:'instant'});
      return;
    }
    const node=this.nodes.get(position.id);
    if(node)window.scrollBy({top:node.getBoundingClientRect().top-position.top,behavior:'instant'});
  }
  previewEntries(state) {
    const kept=this.pager.events, extra=state?.preview;
    if(!extra)return kept;
    if(state.reset)return extra;
    // No history copy on an ordinary preview. Only a full reconciliation
    // after a mute/profile change ever needs to iterate the combined rows.
    return {size:kept.size+extra.size,*values(){
      yield* kept.values();
      for(const [id,e] of extra)if(!kept.has(id))yield e;
    }};
  }
  previewPage(state,ready) {
    // Notification actions require the explicit reaction-state check.
    if(!this.alive() || state!==this.readState || this.notification)return;
    // Never run name-based moderation against a temporary blank profile.
    // Leave replies with unresolved preview authors for the final render.
    const repo=this.app.repo;
    const safe=ready.filter(event=>{
      const parent=repo.events.get(this.app.parentId?.(event));
      return (!parent || repo.profileRecords.has(parent.pubkey)) && this.visible(event);
    });
    if(!safe.length)return;
    const position=this.scrollAnchor(true);
    if(state.reset)state.previousPosition=position;
    state.preview=new Map(safe.map(e=>[e.id,e]));
    if(state.reset)for(const [id,e] of state.inserts)state.preview.set(id,e);
    this.render({reset:state.reset,entries:this.previewEntries(state),added:safe});
    this.status.textContent=`${safe.length}件を先に表示 · 残りの投稿者情報を確認中…`;
    this.restorePosition(position);
  }
  showStatus(result) {
    const {page,warning,details,pending}=result;
    const reasons=new Map();
    let hidden=0,first;
    for(const e of page){
      if(this.nodes.has(e.id)){first??=e;continue;}
      hidden++;
      const reason=this.threadId && this.app.parentId(e)!==this.threadId?'対象外':
        this.app.moderation?.hiddenReason?.(e,this.app.repo.peekProfile(e.pubkey),{notification:this.notification}) || 'その他';
      reasons.set(reason,(reasons.get(reason)??0)+1);
    }
    const shown=page.length-hidden;
    if(this.counts)this.counts.textContent=`取得${page.length}　表示${shown}　非表示${hidden}`;
    if(this.jump){
      this.jumpId=first?.id;
      if(result.direction==='newer' && this.jumpId && !result.jumped && this.scrollAnchor()){
        if(!this.jump.parentNode)this.summary.append(this.jump);
      }else this.jump.remove();
    }
    const why=[...reasons].map(([reason,n])=>reason+n+'件').join('、');
    this.status.textContent=[warning,
      page.length?`${page.length}件を取得${hidden?`（${hidden}件は表示条件により非表示、${why}）`:''}`:warning?'取得未完了です。読み込みボタンで再試行できます':'この範囲に投稿はありません',
      ...details,pending?'NIP-05を確認中…':null].filter(Boolean).join(' · ');
  }
  async verifyPage(keys,result) {
    // A not-yet-verified identity gets no exception to any display rule.
    // Identity.refresh handles badges. Re-evaluate rows if a valid identity
    // now qualifies for an exception, even when it was hidden on a prior page.
    const {repo,settings}=this.app;
    let notified=false;
    const onVerified=()=>{
      notified=true;
      // One slow or inaccessible NIP-05 domain must not hold all the other
      // verified identities back. Reconcile at most once per animation frame.
      if(!this.alive() || !this.moderate || !settings.value.allowVerifiedNip05)return;
      this.refreshAfterRead=true;
      if(this.readState || this.verificationFrame || keys.length===1)return;
      this.verificationFrame=true;
      const refresh=()=>{this.verificationFrame=false;if(!this.readState)this.refreshVerified();};
      if(typeof requestAnimationFrame==='function')requestAnimationFrame(refresh);
      else queueMicrotask(refresh);
    };
    try { await repo.verifyProfiles(keys,{onVerified}); }
    catch { result.details.push('一部のNIP-05を確認できませんでした'); }
    if(!this.alive())return;
    result.pending=false;
    if(!notified && this.moderate && settings.value.allowVerifiedNip05 && keys.some(key=>repo.verification(key)?.state==='valid'))
      this.refreshAfterRead=true;
    // A different read may have a tentative Latest page. Never expose it
    // or overwrite its status while waiting for that transaction to settle.
    if(this.readState)return;
    this.refreshVerified();
    if(this.lastResult===result)this.showStatus(result);
  }
  refreshVerified() {
    if(!this.refreshAfterRead || !this.alive())return;
    this.refreshAfterRead=false;
    const position=this.scrollAnchor(true);
    this.render({added:[]});
    if(this.lastResult)this.showStatus(this.lastResult);
    this.restorePosition(position);
  }
  read(direction,{initial=false}={}) {
    if(this.operation)return this.operation;
    if(!this.alive())return Promise.resolve();
    this.ignoredReadRelays=new Map();
    this.operation=(async()=>{
      const settings=this.app.settings;
      this.pager.setPageSize(settings.currentBatchSize?.()??settings.value.batchSize??this.pager.size);
      const limit=this.pager.size;
      Object.values(this.buttons).forEach(b=>{b.disabled=true;});
      const loadingPosition=this.scrollAnchor(true);
      if(this.limitLink)this.limitLink.textContent=`上限${limit}件`;
      if(this.counts)this.counts.textContent='読み込み中…';
      this.jump?.remove();
      this.toolbar.setAttribute('aria-busy','true');this.status.textContent='読み込み中…';
      this.restorePosition(loadingPosition);
      const readState=this.readState=this.pager.beginRead();
      this.lastResult=null;
      try{
        this.app.posts.beginRead?.();
        if(this.beforeRead){const filters=await this.beforeRead();if(!this.alive())return;if(filters)this.pager.baseFilters=filters;}
        const page=await this.pager.load(direction);
        if(!this.alive())return;
        if(page.length>limit)throw new Error('取得件数が上限を超えたため、取得位置を戻しました。');
        await Promise.all(page.map(e=>this.app.repo.accept(e)));
        if(!this.alive())return;
        const candidates=page.filter(e=>this.candidate(e));
        let info;
        const owner=this.pager.complete ? this.ownerProfile : null;
        const options={owner,onCached:ready=>this.previewPage(readState,ready)};
        try {
          info=candidates.length || owner ? await this.app.repo.decorate(candidates,options) : {complete:true};
          if(owner && info.complete)this.ownerProfile=null;
        }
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
        const position=this.scrollAnchor(true);
        this.pager.commitRead();
        // A replacement preview already removed the previous timeline.
        // Reuse its mounted cards and fill the remaining gaps in place.
        const reset=readState.reset && !readState.preview;
        if(reset || page.length || !this.pager.events.size)this.render({reset,added:page});
        const result=this.lastResult={page,limit,direction,warning:this.pager.warning,pending:!!info.unverified?.length,
          details:[refusedProfiles?'取得に対応するリレーがない投稿者情報は省略しました':!info.complete?'投稿者情報の一部を取得できませんでした':null,reactionWarning]};
        this.showStatus(result);
        if(direction==='latest'&&this.pager.complete&&!initial) window.scrollTo({top:Math.max(0,window.scrollY+this.start.getBoundingClientRect().top-56),behavior:'instant'});
        else this.restorePosition(position);
        if(result.pending)void this.verifyPage(info.unverified,result);
      } catch(error){
        this.pager.rollbackRead(readState);
        // A later route or account must not inherit this operation's toast.
        if(!this.alive())return;
        if(this.counts)this.counts.textContent='取得未完了';
        this.jump?.remove();
        const position=readState.previousPosition??this.scrollAnchor(true);
        this.render();this.status.textContent=error.message;this.restorePosition(position);
        throw error;
      }
      finally{
        if(this.pager.transaction===readState)this.pager.rollbackRead(readState);
        this.ignoredReadRelays=null;this.readState=null;
        Object.values(this.buttons).forEach(b=>{b.disabled=false;});
        this.toolbar.removeAttribute('aria-busy');
        this.refreshVerified();
      }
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
  profilesUnchanged(repo) {
    if(this.renderedEpoch===repo.profileEpoch)return true;
    // A new author on an older page also advances the global profile epoch.
    // Only a change to a previous author's profile or verification can alter
    // existing visibility. Include hidden rows and detect cache evictions.
    for(const [key,prior] of this.renderedAuthors){
      if(prior.id!==repo.replacements.get('0:'+key)?.id ||
         prior.verified!==(repo.verification(key)?.state==='valid'))return false;
    }
    return true;
  }
  // A run of consecutive new cards can be mounted in one DOM operation.
  // Never move existing cards, which may own an iframe or a focused control.
  mountRun(events,before=null,replace=false) {
    // A page is at most 200 rows. A settings change can reveal a much
    // longer history at once, so bound variadic DOM calls on that path.
    if(events.length>4096){
      for(const group of chunks(events,4096)){this.mountRun(group,before,replace);replace=false;}
      return;
    }
    const cards=events.map(event=>this.app.posts.render(event,{notification:this.notification}));
    if(replace)this.list.replaceChildren(...cards);
    else if(!before)this.list.append(...cards);
    else if(before===this.list.firstElementChild && this.list.prepend)this.list.prepend(...cards);
    else if(before.before)before.before(...cards);
    else for(const node of cards)this.list.insertBefore(node,before);
    if(replace)this.nodes.clear();
    for(let i=0;i<cards.length;i++)this.nodes.set(events[i].id,cards[i]);
  }
  mergeRows(rows) {
    const current=this.visibleEvents;
    // Pagination returns sorted rows. A late ID or a staged profile can
    // still put a new run between previously mounted rows.
    for(let from=0;from<rows.length;){
      let index=current.length;
      if(index && compareEvents(rows[from],current.at(-1))<0) {
        let lo=0,hi=index;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(compareEvents(current[mid],rows[from])<0)lo=mid+1;
          else hi=mid;
        }
        index=lo;
      }
      const next=current[index];
      let end=from+1;
      while(end<rows.length && (!next || compareEvents(rows[end],next)<0))end++;
      const run=from===0 && end===rows.length ? rows : rows.slice(from,end);
      this.mountRun(run,next?this.nodes.get(next.id):null);
      current.splice(index,0,...run);
      from=end;
    }
  }
  render({reset=false,entries=this.pager.events,added=null}={}){
    if(!this.alive())return;
    const {repo,session,settings}=this.app;
    const mute=repo.replacements.get(`10000:${session.pubkey}`);
    const incremental=added && !reset && this.renderedSettings===settings.value &&
      this.renderedMute===mute && this.profilesUnchanged(repo);
    this.renderedSettings=settings.value;this.renderedMute=mute;this.renderedEpoch=repo.profileEpoch;
    if(!incremental)this.renderedAuthors.clear();
    const visible=event=>{
      const key=event.pubkey;
      if(this.moderate && !this.notification && !this.renderedAuthors.has(key)){
        this.renderedAuthors.set(key,{id:repo.replacements.get('0:'+key)?.id,
          verified:repo.verification(key)?.state==='valid'});
      }
      return this.visible(event);
    };
    const first=this.list.firstElementChild;
    const placeholder=first?.classList.contains('empty-state');
    if(incremental){
      const fresh=new Map();
      for(const event of added){
        if(!this.nodes.has(event.id) && !fresh.has(event.id) && visible(event))fresh.set(event.id,event);
      }
      if(fresh.size){
        const rows=[...fresh.values()].sort(compareEvents);
        if(placeholder){
          this.visibleEvents=rows;
          this.mountRun(rows,null,true);
        }else this.mergeRows(rows);
      }
    }else{
      this.visibleEvents=Array.from(entries.values()).filter(visible).sort(compareEvents);
      if(reset || !this.visibleEvents.length || placeholder){
        if(this.visibleEvents.length)this.mountRun(this.visibleEvents,null,true);
      }else{
        // Reconcile a changed mute, profile or rollback. Retained signed IDs
        // stay in canonical order; fill only the gaps between those nodes.
        const ids=new Set(this.visibleEvents.map(e=>e.id));
        for(const [id,node] of this.nodes)if(!ids.has(id)){node.remove();this.nodes.delete(id);}
        let pending=[];
        for(const event of this.visibleEvents){
          const node=this.nodes.get(event.id);
          if(!node)pending.push(event);
          else if(pending.length){this.mountRun(pending,node);pending=[];}
        }
        if(pending.length)this.mountRun(pending);
      }
    }
    if(!this.visibleEvents.length && (!placeholder || this.emptyFiltered!==!!entries.size)){
      this.emptyFiltered=!!entries.size;
      this.list.replaceChildren(empty(entries.size?'表示できる投稿がありません':'投稿が見つかりません',entries.size?'現在の表示・ミュート条件で非表示になっています。':'設定中のリレーの範囲です。'));
      this.nodes.clear();
    }
  }
  async insert(event){
    if(!this.alive())return;
    const position=this.scrollAnchor(true),state=this.readState;
    this.pager.insert(event);
    if(state?.reset)state.preview?.set(event.id,event);
    this.render({entries:this.previewEntries(state),added:[event]});
    this.restorePosition(position);
  }
}
export function feedFilters(app,view){
  if(view==='global')return [{kinds:[1,6,16]}];
  if(view==='notifications')return [{kinds:[1,6,7,16],'#p':[app.session.pubkey]}];
  const authors=[...new Set([app.session.pubkey,...app.social.following])];
  return chunks(authors,100).map(group=>({kinds:[1,6,16],authors:group}));
}
