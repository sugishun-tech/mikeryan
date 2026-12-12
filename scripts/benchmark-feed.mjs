// Logical NIP-01 requests from the production EventPager/readPage path.
// All responses are generated in memory. No network timings or signature bypass
// are measured here. Use benchmark-verification.mjs for crypto separately.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('../',import.meta.url));
const arg=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:null;
const dirs=[arg('--baseline'),root].filter(Boolean);
const implementations=await Promise.all(dirs.map(async dir=>{
  const module=name=>import(pathToFileURL(path.resolve(dir,'js',name)).href);
  const [{EventPager},{readPage},{matchesFilter,sortEvents},{VERSION}]=await Promise.all(
    ['feed/pagination.js','network/page.js','core/utils.js','core/config.js'].map(module));
  return {EventPager,readPage,matchesFilter,sortEvents,VERSION};
}));
const note=(id,created_at)=>({id:id.toString(16).padStart(64,'0'),kind:1,created_at,pubkey:'a'.repeat(64),tags:[],content:'benchmark'});
async function run({EventPager,readPage,matchesFilter,sortEvents,VERSION}, label, times, now) {
  const anchor=note(1,1000),data=sortEvents([anchor,...times.map((t,i)=>note(i+2,t))]);
  const target=data.slice(0,-1).slice(-30);let req=0,received=0;
  const connection={query:async ([filter])=>{
    req++;
    const events=data.filter(e=>matchesFilter(e,filter)).slice(0,filter.limit);
    received+=events.length;
    return events;
  }};
  const pager=new EventPager(async ([filter])=>{
    const {events,source}=await readPage(connection,filter);
    return {events,sources:[source],complete:true,errors:[]};
  },[{kinds:[1]}],30);
  pager.events.set(anchor.id,anchor);
  const page=await pager.load('newer',anchor,now);
  const exact=JSON.stringify(page.map(e=>e.id))===JSON.stringify(target.map(e=>e.id));
  if (VERSION===implementations.at(-1).VERSION)assert.ok(exact,label);
  return {label,version:VERSION,req,received,expected:target.length,added:page.length,exact};
}
const cases=[
  ['one new note',[1001],1030],
  ['30 new notes',Array.from({length:30},(_,i)=>1001+i),1040],
  ['200 new notes',Array.from({length:200},(_,i)=>1001+i),1200],
  ['long empty interval, then one note',[900000],1000000],
  ['29 early, then 100 late',[...Array.from({length:29},(_,i)=>1001+i),...Array.from({length:100},(_,i)=>10000+i)],10100],
  ['100 new notes in one second',Array(100).fill(1001),1002]
];
const records=[];
for(const args of cases)for(const impl of implementations)records.push(await run(impl,...args));
const result={node:process.version,conditions:'One explicit Up click. One compliant newest-first in-memory source, default 30, no profile traffic, no real network, no latency or rendering measurement. received includes duplicates and probes.',records};
console.table(records);
fs.writeFileSync(arg('--output')??path.join(root,'docs/feed-benchmark-results.json'),JSON.stringify(result,null,2)+'\n');
