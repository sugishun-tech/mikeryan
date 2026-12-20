import { APP_NAME, VERSION, DEFAULTS, LIMITS } from '../core/config.js?v=1.3.12';
import { el, button, busy, field, toast } from '../ui/dom.js?v=1.3.12';
import { validEventShape } from '../core/crypto.js?v=1.3.12';
import { lines } from '../core/utils.js?v=1.3.12';
import { validateSettings } from './store.js?v=1.3.12';
import { isRetryableDelivery, validDeliveryResults } from '../social/delivery.js?v=1.3.12';
export async function settingsView(app,host){
  app.settings.currentBatchSize?.();
  const s=app.settings.value,form=el('form',{class:'settings-form'}),inputs={};
  const add=(key,label,tag='input',attrs={})=>{const input=el(tag,{...attrs,value:Array.isArray(s[key])?s[key].join('\n'):s[key]});inputs[key]=input;form.append(field(label,input));return input;};
  form.append(el('h2',{},'アカウント'),el('p',{class:'muted-text'},`${APP_NAME} ${VERSION}`));
  const account=!app.session.pubkey ? 'ログインしていません。'
    : app.session.connected ? '拡張機能の公開鍵を確認済みです。署名のたびに再確認します。'
    : '公開鍵のみを使用中です。署名の前に拡張機能のアカウントを確認します。';
  form.append(el('p',{class:'muted-text'},account));
  const login=button(app.session.pubkey?'アカウントを切り替える':'NIP-07でログイン',()=>busy(login,()=>app.login()),'button secondary');
  const logout=()=>{
    if(!app.session.logout())toast('このタブではログアウトしました。保存に失敗したため、再読み込み時に以前の公開鍵が表示される可能性があります。',true);
    app.router.go('#/global');
  };
  form.append(el('div',{class:'setting-actions'},login,app.session.pubkey?button('ログアウト',logout,'button secondary'):null));
  form.append(el('h2',{},'リレー・通信'));
  add('relays','リレー（1行に1つ・上から読み取りに使用）','textarea',{rows:5,spellcheck:false,required:true});
  form.append(el('p',{class:'help'},'読み取りは指定した台数だけ、書き込みは全リレーへ1回ずつ送信します。未対応kindや利用条件による拒否はそのリレーを飛ばして続け、再送対象から外します。'));
  add('readRelayCount','読み取りリレー数','input',{type:'number',min:1,max:LIMITS.relays,required:true});
  add('requestGapMs','同じリレーへの要求間隔（ミリ秒）','input',{type:'number',min:800,max:10000,step:1,required:true});
  inputs.fastFeed=el('input',{type:'checkbox',name:'fastFeed',checked:s.fastFeed});
  form.append(el('label',{class:'checkbox-field'},inputs.fastFeed,'手動のタイムライン取得を高速化'),
    el('p',{class:'help'},'最初の最大4要求を最短200ミリ秒間隔で送る。続けて読むと上の設定間隔に戻る。オフなら毎回設定間隔を空ける。リレーが混雑する場合はオフにする。'));
  inputs.preconnectRelays=el('input',{type:'checkbox',name:'preconnectRelays',checked:s.preconnectRelays});
  form.append(el('label',{class:'checkbox-field'},inputs.preconnectRelays,'読み取りリレーに事前接続する'),
    el('p',{class:'help'},'ホーム・グローバル・通知を開くと、読み取り先ごとに一度だけ接続を開始する。投稿はボタンを押すまで取得しない。接続先にはIPアドレスや接続時刻が伝わる。初期値はオフ。'));
  add('batchSize','1回の取得件数','input',{type:'number',name:'batchSize',min:1,max:LIMITS.page,step:1,required:true});
  form.append(el('p',{class:'help'},`「上」「下」「最新」で取得する件数（1〜${LIMITS.page}件、初期値${DEFAULTS.batchSize}件）。ミュートなどで非表示になる投稿も1件に数える。`));
  form.append(el('h2',{},'表示・ミュート'));
  const select=el('select',{},...Object.entries({light:'ライト',dark:'ダーク',auto:'システム設定'}).map(([value,label])=>el('option',{value,selected:s.theme===value},label)));inputs.theme=select;form.append(field('テーマ',select));
  for(const [key,label]of Object.entries({loadImages:'プロフィール画像を読み込む',verifyNip05:'NIP-05を検証して認証マークを表示',allowVerifiedNip05:'NIP-05認証済みの投稿者を名前・本文・プロフィール不足のフィルターから除外',hideIncompleteProfiles:'name / display_name が揃わない投稿者を非表示にする'})){
    const input=el('input',{type:'checkbox',checked:s[key]});inputs[key]=input;form.append(el('label',{class:'checkbox-field'},input,label));
  }
  form.append(el('p',{class:'help'},'初期値は添付mynostrのミュート条件を引き継ぎます。URL・nostr:・#・かなを含まない投稿が非表示になります。NIP-05のマークは識別子と公開鍵の一致であり、実在の本人や発言内容の保証ではありません。'));
  add('muteDisplayNamePatterns','名前のミュート正規表現（1行に1つ）','textarea',{rows:3,spellcheck:false});
  add('muteContentPatterns','本文のミュート正規表現（1行に1つ）','textarea',{rows:4,spellcheck:false});
  add('mutedPubkeys','ミュート公開鍵hex（1行に1つ）','textarea',{rows:3,spellcheck:false});
  form.append(el('p',{class:'help'},'公開鍵のミュートは認証済みでも有効。名前・本文の正規表現は末尾に[[@]]を付けると認証済みにも適用（例 https[[@]]）。'));
  form.append(button('表示フィルターをすべて解除',()=>{inputs.muteDisplayNamePatterns.value='';inputs.muteContentPatterns.value='';inputs.mutedPubkeys.value='';inputs.hideIncompleteProfiles.checked=false;toast('フォームに反映しました。保存すると有効になります');},'text-button'));
  const read=()=>Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.type==='checkbox'?input.checked:['relays','muteDisplayNamePatterns','muteContentPatterns','mutedPubkeys'].includes(key)?lines(input.value):['readRelayCount','requestGapMs','batchSize'].includes(key)?Number(input.value):input.value]));
  const save=button('設定を保存',()=>busy(save,()=>{
    if(!form.reportValidity())return;
    app.settings.save(read());toast('設定を保存しました');
  }),'button primary');
  const exportButton=button('JSONエクスポート',()=>busy(exportButton,()=>{
    if(!form.reportValidity())return;
    const blob=new Blob([JSON.stringify(validateSettings(read()),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a',{href:url,download:`${APP_NAME}-settings.json`});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }),'button secondary');
  const importInput=el('input',{type:'file',accept:'.json,application/json',hidden:true});
  importInput.addEventListener('change',async()=>{try{const file=importInput.files?.[0];if(!file)return;if(file.size>262144)throw new Error('設定ファイルが大きすぎます');app.settings.save(JSON.parse(await file.text()));toast('設定をインポートしました');await app.render(app.router.route);}catch(e){toast(e.message,true);}});
  form.append(el('div',{class:'setting-actions'},save,exportButton,button('JSONインポート',()=>importInput.click(),'button secondary'),importInput));
  form.append(button('初期設定に戻す',()=>{if(confirm('リレーと表示設定を初期値へ戻しますか？')){app.settings.reset();void app.render(app.router.route);}},'text-button'));
  form.addEventListener('submit',e=>e.preventDefault());host.append(form);
  const diagnostics=el('section',{class:'settings-section'},el('h2',{},'リレー接続・エラー'));
  const output=el('div',{});const inspect=async()=>{const stats=await app.network.stats();if(!output.isConnected)return;output.replaceChildren(el('p',{class:'help'},`${stats.mode==='shared-worker'?'タブ間でリレー接続を共有':'このブラウザーではタブごとの接続'} · 同時要求の統合 ${stats.coalesced}回`));
    for(const r of stats.relays){const row=el('div',{class:'relay-status'},el('strong',{},r.relay),el('p',{},`${r.connected?'接続中':'未接続'} · REQ ${r.requests} · CLOSE ${r.closes} · EVENT送信 ${r.publishes} · 受信 ${Math.ceil(r.receivedBytes/1024)} KiB`));if(r.reason)row.append(el('p',{class:'warning'},r.reason+(r.until>Date.now()?` · ${new Date(r.until).toLocaleTimeString()}まで休止`:'')));
      if(r.authRequired){
        const auth=button('このリレーを認証',()=>busy(auth,async()=>{
          const context=app.social.sessionContext();
          app.social.checkSession(context);
          const info=await app.network.authInfo({relay:r.relay});
          if(!row.isConnected)return;
          app.social.checkSession(context);
          if(!info.challenge)throw new Error('認証チャレンジがまだ届いていません');
          if(!confirm(`${r.relay} に公開鍵を提示して認証しますか？`))return;
          const event=await app.session.sign({kind:22242,tags:[['relay',r.relay],['challenge',info.challenge]],content:''});
          if(!row.isConnected)return;
          app.social.checkSession(context);
          await app.network.authenticate({relay:r.relay,event});
          if(!row.isConnected||!app.social.sameSession(context))return;
          toast('リレー認証を完了しました');await inspect();
        }),'button secondary');row.append(auth);
      }
      output.append(row);
    }
  };
  const refresh=button('状況を更新',()=>busy(refresh,inspect),'button secondary');diagnostics.append(refresh,output);host.append(diagnostics);await inspect();
  if(!host.isConnected)return;
  const outbox=el('section',{class:'settings-section'},el('h2',{},'未完了の送信'));host.append(outbox);
  if(app.session.pubkey){
    const pubkey=app.session.pubkey,epoch=app.session.epoch;
    const stored=await app.storage.get(`outbox:${pubkey}`)??[],rows=[];
    let invalid=!Array.isArray(stored);
    for(const item of Array.isArray(stored)?stored:[]){
      if(item?.event?.kind===7)continue;
      if(item?.event?.pubkey!==pubkey || !validEventShape(item.event) || !validDeliveryResults(item.results)){
        invalid=true;continue;
      }
      if(item.results.some(isRetryableDelivery))rows.push(item);
    }
    let reactionError='';
    try{rows.push(...await app.social?.reactionReplies?.pendingRows?.()??[]);}catch(error){reactionError=error.message;}
    if(!host.isConnected||app.session.pubkey!==pubkey||app.session.epoch!==epoch)return;
    if(invalid)outbox.append(el('p',{class:'warning'},'読み取れない送信記録があります。その記録は再送できません。'));
    if(reactionError)outbox.append(el('p',{class:'warning'},reactionError));
    if(!rows.length&&!reactionError&&!invalid)outbox.append(el('p',{class:'help'},'未完了の送信はありません。'));
    for(const item of rows){const row=el('div',{class:'outbox-item'},el('p',{},`${item.event.kind===7?'リアクションへのいいね':`kind:${item.event.kind}`} · ${new Date(item.time).toLocaleString()}`),el('p',{},item.event.content.slice(0,180)),el('p',{class:'help'},item.results.filter(isRetryableDelivery).map(r=>r.relay+': '+r.reason).join('\n')));
      const retry=button('未達リレーへ再送',()=>busy(retry,async()=>{
        await (item.event.kind===7?app.social.reactionReplies.retry(item.event,item.results):app.social.retry(item.event,item.results));
        if(!host.isConnected||app.session.pubkey!==pubkey||app.session.epoch!==epoch)return;
        toast('再送結果を更新しました');await app.render(app.router.route);
      }),'button secondary');row.append(retry);outbox.append(row);
    }
  }else outbox.append(el('p',{class:'help'},'ログインすると表示できます。'));
}
