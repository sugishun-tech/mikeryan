// Test-only adapter for browser_feed.py --node. Real WebSocket, cryptography,
// settings, repository, moderation, FeedView and Posts; fixed-height DOM fixture.
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {installDOM} from './helpers/dom-fixture.js';
import {FeedView, feedFilters} from '../js/feed/view.js';
import {Moderation} from '../js/feed/moderation.js';
import {Settings, validateSettings} from '../js/settings/store.js';
import {NetworkClient} from '../js/network/client.js';
import {Repository} from '../js/core/repository.js';
import {Storage} from '../js/core/storage.js';
import {Posts} from '../js/ui/posts.js';
import {el} from '../js/ui/dom.js';

installDOM({after() {}});
const settings=new Settings(), session={pubkey:null};
const input=JSON.parse(process.argv[2]);
assert.equal(input.relays.length,1);
assert.match(input.relays[0],/^ws:\/\/127\.0\.0\.1:\d+\/$/);
settings.value=validateSettings(input);
const network=new NetworkClient(), repo=new Repository(new Storage(),network,settings);
const app={settings,session,repo,moderation:new Moderation(settings,repo,session),identity:{mount:()=>el('span')}};
app.posts=new Posts(app);
const feed=new FeedView(app,document.body,{key:'global',filters:feedFilters(app,'global')});
const rows=()=>feed.list.children.filter(node=>node.classList.contains('post'));
document.getElementById=()=>null;
document.querySelector=()=>null;
feed.list.querySelector=selector=>feed.list.children.find(node=>node.classList.contains(selector.slice(1)));
feed.list.querySelectorAll=rows;
Object.defineProperties(Node.prototype,{
  firstElementChild:{get(){return this.children[0]??null;}},
  nextElementSibling:{get(){return this.parentNode?.children[this.parentNode.children.indexOf(this)+1]??null;}},
});
Node.prototype.insertBefore=function(node,reference) {
  if(node.tagName==='#FRAGMENT'){
    for(const item of [...node.children])this.insertBefore(item,reference);
    return;
  }
  if(node===reference)return;
  node.remove();
  const index=reference?this.children.indexOf(reference):this.children.length;
  assert.ok(index>=0);
  this.children.splice(index,0,node);
  node.parentNode=this;
};
Object.assign(window, {
  innerHeight:540,scrollY:0,
  scrollTo({top}){this.scrollY=Math.max(0,top);},
  scrollBy({top}){this.scrollTo({top:this.scrollY+top});}
});
Node.prototype.getBoundingClientRect=function(){
  const top=this===feed.start?56-window.scrollY:this===feed.toolbar?56:145+rows().indexOf(this)*380-window.scrollY;
  return {top,bottom:top+(this===feed.toolbar?50:380)};
};
try{
  await feed.init();
  for await (const line of createInterface({input:process.stdin})){
    const {action,track}=JSON.parse(line);
    const card=()=>rows().find(n=>n.dataset.eventId===track);
    if(action==='scroll')window.scrollBy({top:card().getBoundingClientRect().top-100});
    else if(action){
      feed.buttons[action].click();
      await feed.operation;
    }
    const state={raw:[...feed.pager.events.keys()],visible:rows().map(n=>n.dataset.eventId),
      firstInViewport:feed.scrollAnchor()?.id,
      top:card()?.getBoundingClientRect().top,scrollY:window.scrollY,status:feed.status.textContent};
    console.log(JSON.stringify(state));
  }
}finally{network.localPool?.close();}
