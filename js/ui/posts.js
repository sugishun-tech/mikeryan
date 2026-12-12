import { el, avatar, button, busy, icon, richText, copy, toast } from './dom.js?v=1.3.10';
import { cleanClient, parentId, shortKey, isHex } from '../core/utils.js?v=1.3.10';
import { profileHref, threadHref } from '../core/router.js?v=1.3.10';
import { encodeKey } from '../core/nip19.js?v=1.3.10';
import { contentPlan, referenceHref, referenceURI, repostReference } from '../content/references.js?v=1.3.10';
import { Embeds } from './embeds.js?v=1.3.10';
// Constructing locale data for every card dominates CPU time on long pages.
const fullTime = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo', year:'numeric', month:'numeric', day:'numeric', hour:'numeric', minute:'2-digit', second:'2-digit'});
const postDate = new Intl.DateTimeFormat('ja-JP', {month:'numeric', day:'numeric'});
const postTime = new Intl.DateTimeFormat('ja-JP', {hour:'2-digit', minute:'2-digit'});
export class Posts {
  constructor(app){this.app=app;this.embeds=new Embeds(app,(event,options)=>this.render(event,options));this.reactionButtons=new Set();this.offReactions=null;}
  reset(){this.embeds.reset();this.offReactions?.();this.offReactions=null;this.reactionButtons.clear();}
  beginRead(){this.embeds.beginRead();for(const entry of this.reactionButtons)if(!entry.button.isConnected)this.reactionButtons.delete(entry);}
  render(event,options={}){
    try { return this.renderCard(event,options); }
    catch {
      // One malformed event must never abort the loop which renders the feed.
      return el('article',{class:'post post-unavailable',dataset:{eventId:event?.id??''}},
        el('div',{class:'post-body'},'投稿を表示できませんでした',isHex(event?.id)?el('a',{href:threadHref(event.id)},'投稿を開く'):null));
    }
  }
  renderCard(event,{thread=false,notification=false,depth=0,embedded=false,ancestors=new Set()}={}){
    const app=this.app,profile=app.repo.peekProfile(event.pubkey);
    const card=el('article',{class:`post${thread?' thread-focus':''}${embedded?' embedded-post':''}`,dataset:{eventId:event.id,pubkey:event.pubkey}});
    const branch=new Set(ancestors);branch.add(event.id);
    if(ancestors.has(event.id))return el('div',{class:'post-unavailable'},el('a',{href:threadHref(event.id)},'循環参照のためリンクで表示'));
    if([6,16].includes(event.kind)){
      card.classList.add('repost-card');
      const header=el('div',{class:'repost-header'},icon('repost',17),el('a',{href:profileHref(event.pubkey),class:'identity-link'},app.identity.mount(event.pubkey,{handle:false})),el('span',{},'がリポスト'));
      card.append(header);
      const plan=contentPlan(event,{depth});
      if(!plan.embed){
        const reference=repostReference(event);
        card.append(el('div',{class:'post-body post-unavailable'},'これ以上の埋め込みは行いません。',el('a',{href:reference?referenceHref(reference):threadHref(event.id)},'元の投稿を開く')));
      }else card.append(this.embeds.mount(plan.embed,{depth,ancestors:branch,notification}));
      return card;
    }
    const imageLink=el('a',{href:profileHref(event.pubkey),class:'avatar-link','aria-label':'プロフィールを開く'},avatar(profile,'avatar',app.settings.value.loadImages));
    const body=el('div',{class:'post-body'}),head=el('div',{class:'post-header'},el('a',{href:profileHref(event.pubkey),class:'identity-link'},app.identity.mount(event.pubkey)));
    const target=event.kind===7 ? event.tags.filter(t=>t[0]==='e').at(-1)?.[1] : event.id;
    const timestamp=new Date(event.created_at*1000);
    head.append(el('a',{href:threadHref(target||event.id),class:'post-time',title:fullTime.format(timestamp)},postDate.format(timestamp)+' '+postTime.format(timestamp)));
    body.append(head);
    if(event.kind===7){
      body.append(el('div',{class:'notification-label'},icon('heart',18),`リアクション ${event.content||'+'}`));
      if(target)body.append(this.preview(target,'対象の投稿を表示'));
      if(notification&&!thread&&!embedded&&depth===0&&app.social?.reactionReplies?.eligible(event)){
        body.append(el('div',{class:'post-actions reaction-actions'},this.reactionButton(event)));
      }
    }
    else{
      const parent=parentId(event);if(parent&&!thread)body.append(this.preview(parent,'返信先の投稿を表示'));
      body.append(el('div',{class:'post-text'},richText(event.content)));
      const plan=contentPlan(event,{depth,images:app.settings.value.loadImages});
      if(plan.quotes.length){
        const quotes=el('div',{class:'quote-label'},icon('reply',14),el('span',{},'引用投稿'));
        for(const reference of plan.quotes){const href=referenceHref(reference);if(href)quotes.append(el('a',{href,title:reference.uri||referenceURI(reference)},reference.type==='address'?'アドレス指定の投稿':shortKey(reference.id)));}
        body.append(quotes);
      }
      if(plan.embed)body.append(this.embeds.mount(plan.embed,{depth,ancestors:branch,notification}));
      const client=cleanClient(event);if(client)body.append(el('div',{class:'client-label'},'via '+client));
      const actions=el('div',{class:'post-actions'});
      actions.append(el('a',{href:threadHref(event.id),class:'icon-button reply-action',title:'返信・スレッドを開く','aria-label':'返信・スレッドを開く'},icon('reply',19)));
      actions.append(button(icon('link',18),()=>copy('nostr:'+encodeKey('note',event.id)),'icon-button',{title:'Nostr投稿IDをコピー','aria-label':'Nostr投稿IDをコピー'}));body.append(actions);
    }
    card.append(imageLink,body);
    card.addEventListener('click',e=>{if(e.target.closest('.post')!==card||e.target.closest('a,button,input,textarea,iframe,video,select')||window.getSelection()?.toString())return;app.router.go(threadHref(target||event.id));});
    return card;
  }
  reactionButton(event){
    const app=this.app,replies=app.social.reactionReplies,pubkey=app.session.pubkey;
    let working=false;
    const heart=button(icon('heart',20),async e=>{
      e.stopPropagation();
      if(heart.disabled||working||pubkey!==app.session.pubkey)return;
      working=true;paint();
      try{await replies.like(event);}
      catch(error){toast(error.message,true);}
      finally{working=false;paint();}
    },'icon-button heart-action',{dataset:{reactionId:event.id}});
    const paint=()=>{
      const state=replies.state(event),status=state.status;
      const active=pubkey===app.session.pubkey&&replies.eligible(event);
      const liked=status==='liked',waiting=working||status==='checking'||status==='sending';
      const labels={liked:'このリアクションにいいね済み',checking:'いいねを確認中',sending:'いいねを送信中',pending:'送信結果を確認できません。設定の「未完了の送信」から再送できます',rejected:'このいいねを受理したリレーはありません。拒否されたリレーには再送しません',error:'いいねを再確認して送信'};
      const label=working?'いいねを送信中':labels[status]??'このリアクションにいいね';
      heart.disabled=!active||liked||waiting||status==='pending'||status==='rejected';
      heart.classList.toggle('liked',liked);
      heart.classList.toggle('is-pending',status==='pending');
      heart.setAttribute('aria-pressed',String(liked));
      heart.setAttribute('aria-label',label);
      heart.setAttribute('title',status==='error'&&state.error?`${label}: ${state.error}`:label);
      if(waiting)heart.setAttribute('aria-busy','true');else heart.removeAttribute('aria-busy');
    };
    this.reactionButtons.add({button:heart,event,pubkey,paint});
    if(!this.offReactions)this.offReactions=replies.on('change',change=>{
      for(const entry of this.reactionButtons){
        if(!entry.button.isConnected){this.reactionButtons.delete(entry);continue;}
        if((!change?.targetId||change.targetId===entry.event.id)&&(!change?.pubkey||change.pubkey===entry.pubkey))entry.paint();
      }
    });
    paint();return heart;
  }
  preview(id,label){
    const app=this.app,box=el('div',{class:'reply-preview'}),known=app.repo.events.get(id);
    const display=event=>{
      if(!event)return el('span',{},'設定中のリレーでは見つかりませんでした');
      const profile=app.repo.peekProfile(event.pubkey);
      if(app.moderation?.muted(event,profile))return el('span',{},'表示条件により非表示');
      const text=known
        ? `${profile.display_name||shortKey(event.pubkey)} · ${event.content.slice(0,100).replace(/\n/g,' ')}`
        : event.content.slice(0,160);
      return el('a',{href:threadHref(id)},text);
    };
    if(known)box.append(display(known));
    else{
      const b=button(label,async()=>busy(b,async()=>{
        const event=await app.repo.event(id);
        if(!box.isConnected)return;
        if(event && !app.moderation?.pubkeyMuted(event.pubkey))await app.repo.decorate([event]);
        if(box.isConnected)box.replaceChildren(display(event));
      }),'text-button');
      box.append(b);
    }
    return box;
  }
}
