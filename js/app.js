import { APP_NAME } from './core/config.js?v=1.3.12';
import { nostrReference, referenceHref } from './content/references.js?v=1.3.12';
import { Storage } from './core/storage.js?v=1.3.12';
import { Settings } from './settings/store.js?v=1.3.12';
import { NetworkClient } from './network/client.js?v=1.3.12';
import { Session } from './auth/session.js?v=1.3.12';
import { Repository } from './core/repository.js?v=1.3.12';
import { Nip05 } from './profiles/nip05.js?v=1.3.12';
import { Social } from './social/service.js?v=1.3.12';
import { Moderation } from './feed/moderation.js?v=1.3.12';
import { Identity } from './ui/identity.js?v=1.3.12';
import { Posts } from './ui/posts.js?v=1.3.12';
import { Router, profileHref, threadHref } from './core/router.js?v=1.3.12';
import { FeedView, feedFilters, composer } from './feed/view.js?v=1.3.12';
import { ProfileView } from './profiles/view.js?v=1.3.12';
import { settingsView } from './settings/view.js?v=1.3.12';
import { el, button, busy, icon, avatar, loading, empty, toast } from './ui/dom.js?v=1.3.12';
import { parentId, stableJSON, matchesFilter } from './core/utils.js?v=1.3.12';
import { decodeKey } from './core/nip19.js?v=1.3.12';
class App {
  async start(){
    this.settings=new Settings();await this.settings.load();this.storage=new Storage();
    this.network=new NetworkClient();this.session=new Session();this.session.restore();
    this.nip05=new Nip05(this.storage);this.repo=new Repository(this.storage,this.network,this.settings,{verifier:this.nip05});
    this.social=new Social(this.repo,this.session,this.settings,this.storage,this.network);this.moderation=new Moderation(this.settings,this.repo,this.session);
    this.identity=new Identity(this);this.posts=new Posts(this);this.parentId=parentId;this.router=new Router(route=>this.render(route));
    this.accountKey=null;this.accountReady=Promise.resolve();this.onPosted=null;this.routeToken=0;this.lastWarning='';
    this.applyTheme();this.bind();if(this.settings.warning)toast(this.settings.warning,true);await this.repo.cachedProfiles([this.session.pubkey]);this.updateAccount();await this.router.start();
  }
  applyTheme(){document.documentElement.dataset.theme=this.settings.value.theme;}
  bind(){
    const nav=document.getElementById('navigation');
    for(const [view,label,name]of [['home','ホーム','home'],['global','グローバル','globe'],['notifications','通知','bell'],['me','プロフィール','user'],['settings','設定','settings']])nav.append(el('a',{href:'#/'+view,class:'nav-item',dataset:{view}},icon(name),el('span',{},label)));
    const back=document.getElementById('back-button');back.append(icon('back',21));back.addEventListener('click',()=>this.router.back());
    document.querySelector('.skip-link')?.addEventListener('click',event=>{
      event.preventDefault();document.getElementById('main-content').focus();
    });
    const compose=document.getElementById('compose-shortcut');
    compose.addEventListener('click',()=>busy(compose,async()=>{
      if(!this.session.pubkey){
        const route=location.hash;
        await this.login();await this.sessionView;
        if(route!==location.hash || !this.session.pubkey)return;
      }
      if(this.focusComposer())return;
      this.composeOnHome=this.session.pubkey;
      this.router.go('#/home');
    }));
    document.getElementById('mobile-search-button').append(icon('search',20));
    document.getElementById('mobile-search-button').addEventListener('click',()=>this.searchDialog());
    this.session.on('change',()=>{for(const dialog of document.querySelectorAll('dialog[data-profile-editor]'))dialog.close();this.repo.resetSession();this.accountKey=null;this.composeOnHome=null;this.updateAccount();this.sessionView=this.render(this.router.route??{view:'global'});});
    this.social.on('following',()=>this.identity.updateFollows());this.social.on('followBusy',()=>this.identity.updateFollows());
    this.social.on('notice',message=>toast(message));
    this.settings.on('change',()=>{this.applyTheme();this.accountKey=null;});
    this.repo.on('warning',message=>{if(message!==this.lastWarning){this.lastWarning=message;toast('一部のリレーとの通信を休止しました。設定画面に理由を表示します。',true);}});
    this.repo.on('storageWarning',()=>toast('プロフィールを永続保存できません。サイトデータの保存許可・容量を確認してください。今回の表示は継続します。',true));
    this.repo.on('replace',({event})=>{if(event.kind===3)this.identity.updateFollows();if(event.kind===0){if(event.pubkey===this.session.pubkey)this.updateAccount();this.identity.refresh(event.pubkey);}});
    window.addEventListener('online',()=>toast('接続が戻りました。読み込みボタンで取得できます'));
    window.addEventListener('offline',()=>toast('オフラインです。新しい投稿は取得できません。',true));
    window.addEventListener('unhandledrejection',event=>{console.error(event.reason);toast(event.reason?.message??'処理に失敗しました',true);});
  }
  focusComposer(){
    const area=document.querySelector('.composer textarea:not([disabled])');
    if(!area)return false;
    area.focus({preventScroll:true});area.scrollIntoView({block:'center'});return true;
  }
  async search(raw,active=()=>true){
    const input=String(raw).trim();if(!input)return;
    if(input.includes('@')){const key=await this.nip05.resolve(input);if(active())this.router.go(profileHref(key));return;}
    const reference=nostrReference(/^nostr:/i.test(input)?input:'nostr:'+input);if(reference){this.router.go(referenceHref(reference));return;}
    const d=decodeKey(input);this.router.go(['note','nevent'].includes(d.type)?threadHref(d.data):profileHref(d.data));
  }
  searchDialog(){
    const dialog=el('dialog',{class:'edit-dialog'}),input=el('input',{placeholder:'npub / hex / NIP-05',type:'text','aria-label':'公開鍵またはNIP-05を検索',autocomplete:'off',spellcheck:false});
    let composing=false;
    input.addEventListener('compositionstart',()=>{composing=true;});
    input.addEventListener('compositionend',()=>{composing=false;});
    const token=this.routeToken;
    const submit=button('検索',()=>busy(submit,async()=>{
      if(composing)return;
      await this.search(input.value,()=>dialog.open && token===this.routeToken);
      dialog.close();
    }),'button primary');
    const form=el('form',{},el('div',{class:'dialog-header'},el('h2',{},'ユーザー・投稿を検索'),button('閉じる',()=>dialog.close(),'text-button')),input,submit);
    form.addEventListener('submit',event=>{event.preventDefault();submit.click();});dialog.append(form);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();input.focus();
  }
  async ensureMutes(feed=false){
    const key=this.session.pubkey, generation=this.repo.generation;
    if(!key || this.mutesGeneration===generation)return;
    const mutes=this.repo.replacement(10000,key,{required:true,feed});
    if(feed)this.repo.flushReadyBatch();
    await mutes;
    if(key===this.session.pubkey && generation===this.repo.generation)this.mutesGeneration=generation;
  }
  async ensureAccount(){
    const key=this.session.pubkey;if(!key)return;
    if(this.accountKey!==key){
      this.accountKey=key;
      const job=this.social.loadAccount({feed:true}).catch(error=>{
        if(this.accountReady===job)this.accountKey=null;throw error;
      }).finally(()=>{if(this.accountReady===job)this.updateAccount();});
      this.accountReady=job;
    }
    return this.accountReady;
  }
  login(){return this.session.login();}
  updateAccount(){
    const account=document.getElementById('account');if(!account)return;const key=this.session.pubkey;
    if(!key){const login=button('NIP-07でログイン',()=>busy(login,()=>this.login()),'button primary');account.replaceChildren(login);return;}
    const profile=this.repo.peekProfile(key);account.replaceChildren(el('a',{href:profileHref(key),class:'account-link'},avatar(profile,'avatar small',this.settings.value.loadImages),el('div',{},el('strong',{},profile.display_name||profile.name||'アカウント'),el('span',{class:'user-handle'},profile.name?'@'+profile.name:key.slice(0,10)+'…'))));
  }
  async render(route){
    const focus=route.view==='home' && this.composeOnHome && this.composeOnHome===this.session.pubkey;
    this.composeOnHome=null;this.currentDraft=null;
    const token=++this.routeToken;window.scrollTo(0,0);this.onPosted=null;this.activeFeed?.dispose();this.activeFeed=null;this.identity.reset();this.posts.reset();this.repo.beginView(this.session.pubkey);this.social.beginView();this.accountKey=null;this.accountReady=Promise.resolve();const outer=document.getElementById('view'),host=el('section',{class:'view-section'});outer.replaceChildren(host);host.append(loading());
    document.title=`${({global:'グローバル',home:'ホーム',notifications:'通知',profile:'プロフィール',me:'プロフィール',settings:'設定',thread:'スレッド',address:'スレッド'})[route.view]} / ${APP_NAME}`;
    document.getElementById('page-title').textContent=({global:'グローバル',home:'ホーム',notifications:'通知',profile:'プロフィール',me:'プロフィール',settings:'設定',thread:'スレッド',address:'スレッド'})[route.view]??APP_NAME;
    for(const a of document.querySelectorAll('.nav-item'))a.classList.toggle('active',a.dataset.view===route.view||(route.view==='profile'&&route.pubkey===this.session.pubkey&&a.dataset.view==='me'));
    try{
      if(route.view==='settings'){host.replaceChildren();await settingsView(this,host);return;}
      if(['home','notifications','me'].includes(route.view)&&!this.session.pubkey){host.replaceChildren(empty('ログインが必要です','NIP-07対応の拡張機能でログインしてください。'));const login=button('NIP-07でログイン',()=>busy(login,()=>this.login()),'button primary');host.append(el('div',{class:'centered'},login));return;}
      await this.repo.cachedProfiles([this.session.pubkey]);this.updateAccount();if(token!==this.routeToken)return;
      if(route.view==='me')return this.router.replace(profileHref(this.session.pubkey));
      host.replaceChildren();
      if(route.view==='profile'){
        const page=new ProfileView(this,route,host);await page.init();if(token!==this.routeToken)return;
        this.onPosted=event=>{if(page.feed&&event.pubkey===route.pubkey)return page.feed.insert(event);};
      }else if(route.view==='thread'||route.view==='address'){
        const read=button('投稿を取得',()=>busy(read,()=>this.thread(route.reference??route.id,host,token)),'button secondary');
        host.append(read);
      }
      else{
        const filters=feedFilters(this,route.view);
        const key=route.view==='home'?`home:${this.session.pubkey}:${stableJSON([...this.social.following].sort())}`:route.view==='notifications'?`notifications:${this.session.pubkey}`:route.view;
        // Only Home depends on the contact list. With a single relay the
        // first global/notification page can include the public mute filter.
        // Multiple relays must still confirm mutes independently of any peer
        // that refuses the post kind.
        const owner=this.session.pubkey,home=route.view==='home';
        const muteFor=owner && !home && this.repo.readRelays().length===1 ? owner : null;
        const feed=new FeedView(this,host,{key,filters,owner,muteFor,
          notification:route.view==='notifications',composerEnabled:route.view!=='notifications',
          beforeRead:async()=>{
            if(home)await this.ensureAccount();
            else if(owner && !muteFor)await this.ensureMutes(true);
            return feedFilters(this,route.view);
          }});
        await feed.init();if(token!==this.routeToken)return;
        if(focus)this.focusComposer();
        if(this.settings.value.preconnectRelays){
          this.preparedRelays??=new Set();
          const relays=this.repo.readRelays().filter(url=>!this.preparedRelays.has(url));
          for(const url of relays)this.preparedRelays.add(url);
          if(relays.length)void this.network.preconnect({relays,gap:this.settings.value.requestGapMs}).catch(()=>{});
        }
        this.onPosted=event=>{if(feed.pager.baseFilters.some(f=>matchesFilter(event,f)))return feed.insert(event);};
      }
    }catch(e){if(token===this.routeToken){host.replaceChildren(empty('読み込みに失敗しました',e.message));host.append(button('もう一度試す',()=>void this.render(route),'button secondary'));}}
  }
  async thread(id,host,token){
    await this.ensureMutes();if(token!==this.routeToken)return;
    const event=await (typeof id==='object'?this.repo.address(id):this.repo.event(id));if(token!==this.routeToken)return;
    if(event)id=event.id;
    if(!event){
      host.querySelectorAll(':scope > .empty-state').forEach(node=>node.remove());
      host.append(empty('投稿が見つかりません','設定中の読み取りリレーに保存されていない可能性があります。'));return;
    }
    if(this.moderation.pubkeyMuted(event.pubkey)){
      host.querySelectorAll(':scope > .empty-state').forEach(node=>node.remove());
      host.append(empty('ミュート中の投稿者','この投稿は非表示になっています。'));return;
    }
    await this.repo.profiles([event.pubkey]);if(token!==this.routeToken)return;
    const parent=parentId(event);let target=null;
    if(parent){
      target=await this.repo.event(parent);if(token!==this.routeToken)return;
      if(target && this.moderation.pubkeyMuted(target.pubkey))target=null;
      if(target){
        await this.repo.profiles([target.pubkey]);if(token!==this.routeToken)return;
        if(this.moderation.muted(target,this.repo.peekProfile(target.pubkey)))target=null;
      }
    }
    // Commit only after every required read. A failed parent read must leave
    // the visible thread and the user's unsent reply intact and retryable.
    host.querySelectorAll(':scope > .empty-state, :scope > .thread-focus, :scope > .thread-parent, :scope > .composer, :scope > .thread-replies').forEach(node=>node.remove());
    this.activeFeed?.dispose();this.activeFeed=null;this.onPosted=null;
    if(target)host.append(el('div',{class:'thread-parent'},this.posts.render(target)));
    host.append(this.posts.render(event,{thread:true}));
    if(event.kind!==1)return;
    host.append(composer(this,event));const replies=el('section',{class:'thread-replies'},el('h2',{class:'section-title'},'返信'));host.append(replies);
    const feed=new FeedView(this,replies,{key:`thread:${id}`,filters:[{kinds:[1],'#e':[id]}],threadId:id});await feed.init();if(token!==this.routeToken)return;
    this.onPosted=reply=>{if(parentId(reply)===id)return feed.insert(reply);};
  }
}
const app=new App();
app.start().catch(error=>{console.error(error);document.getElementById('view').replaceChildren(empty('起動できませんでした',error.message));});

export { app, App };
