// node scripts/benchmark-timeline.mjs --baseline /path/to/1.3.10/mikeryan --samples 5 [--output report.json]
// Same signed target page for Up, Down and Latest. No external requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {fakeRelay} from '../tests/helpers/relay-fixture.js';

const {values:{baseline,output,samples,peers}}=parseArgs({options:{
  peers:{type:'string',default:'1'},baseline:{type:'string'},output:{type:'string'},samples:{type:'string',default:'5'}
}});
const count=Number(samples), gap=1200, nipDelay=400;
assert.ok(Number.isInteger(count) && count>0 && count<=99 && count%2,'Use an odd sample count between 1 and 99');
const root=fileURLToPath(new URL('..',import.meta.url));
const versions=await Promise.all([baseline,root].filter(Boolean).map(async dir=>{
  const load=name=>import(pathToFileURL(path.resolve(dir,'js',name+'.js')).href);
  const [{FeedView,feedFilters},{Repository},{ProfileCache},{Nip05},{RelayPool},{Moderation},{DEFAULTS,VERSION},{verifyEvent}]=
    await Promise.all(['feed/view','core/repository','profiles/cache','profiles/nip05','network/pool','feed/moderation','core/config','core/crypto'].map(load));
  return {FeedView,feedFilters,Repository,ProfileCache,Nip05,RelayPool,Moderation,DEFAULTS,VERSION,verifyEvent};
}));
const fixture=name=>JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures',name+'.json')));
const {events,keys}=fixture('events'), traffic=fixture('traffic');
const notes=events.filter(e=>e.kind===1).sort((a,b)=>b.created_at-a.created_at);
const alice=notes.filter(e=>e.pubkey===keys.alice).at(-1);
const target=[alice,...traffic.pages[0].slice(0,29)];
const targetIds=new Set(target.map(e=>e.id));
const later=notes.filter(e=>e.pubkey!==keys.alice && e.created_at>alice.created_at).slice(0,30);
const earlier=traffic.pages[2];
const profiles=[...traffic.profiles,...events.filter(e=>e.kind===0)];
const warm=new Set(earlier.concat(later).map(e=>e.pubkey));
assert.equal(later.length,30);
assert.equal(new Set(target.map(e=>e.pubkey)).size,30);
assert.equal(target.filter(e=>warm.has(e.pubkey)).length,20);
assert.ok(target.at(-1).created_at>earlier[0].created_at);

// Model ordered DOM operations only. No card content, layout, image loads or paint.
class Element {
  children=[]; dataset={}; isConnected=true; classList={contains:()=>false};
  get firstElementChild(){return this.children[0]??null;}
  get nextElementSibling(){return this.parent?.children[this.parent.children.indexOf(this)+1]??null;}
  setAttribute(){} removeAttribute(){} addEventListener(){} querySelector(){return null;}
  getBoundingClientRect(){return {top:0,bottom:0};}
  remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}
  insertBefore(node,before){
    if(node.fragment){for(const n of [...node.children])this.insertBefore(n,before);return;}
    if(node===before)return;
    node.remove();
    const i=before?this.children.indexOf(before):this.children.length;
    assert.ok(i>=0);
    this.children.splice(i,0,node);node.parent=this;
  }
  append(...nodes){for(const node of nodes)this.insertBefore(node,null);}
  prepend(...nodes){const before=this.firstElementChild;for(const node of nodes)this.insertBefore(node,before);}
  replaceChildren(...nodes){for(const node of this.children)node.parent=null;this.children=[];this.append(...nodes);}
}
globalThis.Node=Element;
globalThis.document={createElement:()=>new Element(),createTextNode:()=>new Element(),
  createDocumentFragment:()=>Object.assign(new Element(),{fragment:true})};
globalThis.window={scrollY:0,scrollTo(){},scrollBy(){}};
assert.ok(['1','2'].includes(peers));
const relays=['wss://timeline.example/','wss://timeline2.example/'].slice(0,Number(peers));
const round=x=>+x.toFixed(2);
async function measure({impl,action,mixed}){
  const {FeedView,feedFilters,Repository,ProfileCache,Nip05,RelayPool,Moderation,DEFAULTS}=impl;
  const initial=action==='older'?later:earlier;
  const expected=action==='latest'?target:action==='older'?[...later,...target]:[...target,...earlier];
  const h=fakeRelay({Pool:RelayPool,events:[...initial,...target,...profiles]});
  let noteChecks=0;
  h.pool.options.verify=event=>{
    if(event.kind===1)noteChecks++;
    return impl.verifyEvent(event);
  };
  try{
    const settings={on(){},value:{...DEFAULTS,relays,requestGapMs:gap,verifyNip05:mixed,muteContentPatterns:[]}};
    const disk=new Map(),profileCache=new ProfileCache({indexedDB:null,localStorage:{
      getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v)
    }});
    const verifier=new Nip05(h.storage,{fetcher:async url=>{
      assert.equal(new URL(url).searchParams.get('name'),'alice');
      await delay(nipDelay);
      return new Response(JSON.stringify({names:{alice:keys.alice}}));
    }});
    const repo=new Repository(h.storage,h.pool,settings,{profileCache,verifier});
    await repo.rememberProfiles(profiles.filter(p=>!mixed||warm.has(p.pubkey)),relays);
    const session={pubkey:null},posts={render(event){const node=new Element();node.dataset.eventId=event.id;return node;}};
    const app={settings,repo,session,moderation:new Moderation(settings,repo,session),posts};
    const feed=new FeedView(app,new Element(),{filters:feedFilters(app,'global')});
    for(const e of initial)feed.pager.events.set(e.id,e);
    feed.render();
    assert.equal(feed.nodes.size,30);
    const ids=()=>feed.list.children.map(n=>n.dataset.eventId);
    const render=feed.render.bind(feed);
    let firstMs,firstRows,rowsMs;
    feed.render=options=>{
      render(options);
      const t=performance.now()-start,rows=ids().filter(id=>targetIds.has(id)).length;
      if(rows && firstMs===undefined){firstMs=round(t);firstRows=rows;}
      if(rows===target.length && rowsMs===undefined)rowsMs=round(t);
    };
    const start=performance.now();
    await feed.read(action);
    const readyMs=round(performance.now()-start);
    assert.ok(Object.values(feed.buttons).every(b=>!b.disabled));
    while(mixed&&!repo.verification(keys.alice)){
      assert.ok(performance.now()-start<10000,'NIP-05 did not settle');
      await delay(1);
    }
    const settledMs=round(performance.now()-start);
    if(mixed)assert.equal(repo.verification(keys.alice).state,'valid');
    assert.equal(verifier.requests,mixed?1:0);
    assert.deepEqual(ids(),expected.map(e=>e.id));
    assert.deepEqual(new Set(feed.pager.events.keys()),new Set(expected.map(e=>e.id)));
    assert.ok(firstRows>0 && rowsMs!==undefined);
    assert.ok(h.pool.stats().relays.every(c=>!c.invalid));
    return {firstRows,firstMs,rowsMs,readyMs,settledMs,req:h.requests().length,noteChecks,nip05:verifier.requests};
  }finally{await h.close();}
}

const runs=[true,false].flatMap(mixed=>['newer','older','latest'].flatMap(action=>
  versions.map(impl=>({impl,action,mixed,times:[]}))));
for(const impl of versions)await measure({impl,action:'older',mixed:false});
for(let i=0;i<count;i++){
  // Start the timed CPU phases apart while each independent pool waits on its
  // own relay clock. Alternate the version order inside each paired trial.
  const order=runs.map((r,j)=>i%2 && versions.length===2?runs[j^1]:r);
  await Promise.all(order.map(async (item,j)=>{await delay(j*(relays.length===1?95:135));item.times.push(await measure(item));}));
}
const records=runs.map(({impl,action,mixed,times})=>{
  const medians=Object.fromEntries(Object.keys(times[0]).map(k=>[k,times.map(t=>t[k]).sort((a,b)=>a-b)[count>>1]]));
  return {action,version:impl.VERSION,known:mixed?20:30,...medians,samples:times};
});
console.table(records.map(({samples,...row})=>row));
if(output)fs.writeFileSync(output,JSON.stringify({node:process.version,peers:relays.length,samples:count,requestGapMs:gap,nipDelayMs:nipDelay,
  conditions:'Each release uses its default feed pacing. Medians, 30 existing rows and the same 30 new signed notes across all actions. In-process relays with identical data, production FeedView.read, event verification and moderation, simulated DOM and profile store. 20 known authors means 10 cold lookups and one simulated 400 ms NIP-05 response. With all profiles known, NIP-05 is off. firstMs ends on the first render with new rows, rowsMs on all 30 new rows, readyMs when read resolves with enabled buttons, settledMs after verification has also been stored. REQ includes profiles. No external network, card content, browser layout or paint.',
  records},null,2)+'\n');
