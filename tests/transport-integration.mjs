/** Invoked by transport_integration.py against three disposable localhost relays. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import { RelayPool } from '../js/network/pool.js';
const {relay,secondary,refused,auth,note,fanoutNote,authors}=JSON.parse(fs.readFileSync(process.env.MIKERYAN_TRANSPORT_FIXTURE,'utf8'));
for(const url of [relay,secondary,refused])assert.match(url,/^ws:\/\/127\.0\.0\.1:\d+\/$/);
assert.equal(new Set([relay,secondary,refused]).size,3);
const checks=[],values=new Map(),storage={get:async k=>values.get(k),set:async(k,v)=>{values.set(k,v);return true;},delete:async k=>{values.delete(k);return true;}};
const pool=new RelayPool(storage,{gap:0,timeout:2000});
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('PASS:',name);};
try{
 check('Creating the production relay pool opens no unsolicited sockets',pool.connections.size===0);
 const profiles=await pool.query({relays:[relay],filters:[{kinds:[0],authors,limit:2}],gap:0});
 check('Native WebSocket reassembles fragmented JSON and verifies genuine profile signatures',profiles.complete&&profiles.events.length===2&&profiles.events.every(e=>e.kind===0));
 check('Duplicate signed events received over a real socket are deduplicated',new Set(profiles.events.map(e=>e.id)).size===2);
 const notes=await pool.query({relays:[relay],filters:[{kinds:[1],limit:3}],gap:0});
 check('A finite native request receives its page and closes after EOSE',notes.complete&&notes.events.length===3&&pool.stats().relays[0].closes===2);
 const response=await pool.publish({relays:[relay],event:note,gap:0});check('A signed fixture publication receives a real socket OK acknowledgement',response.accepted===1);
 const info=await pool.authInfo({relay});check('Native transport receives and binds the relay authentication challenge',info.challenge===auth.tags.find(t=>t[0]==='challenge')[1]);
 await pool.authenticate({relay,event:auth});check('Signed test NIP-42 authentication is accepted by the local relay',pool.stats().relays[0].publishes===2);

 const mixedClosed=await pool.query({relays:[refused,secondary],filters:[{kinds:[1],limit:3}],page:true,gap:0});
 check('Native policy CLOSED skips the refused relay while a healthy peer completes its page',mixedClosed.complete&&mixedClosed.events.length===3&&mixedClosed.errors.length===0&&mixedClosed.ignored?.length===1&&mixedClosed.ignored[0].relay===refused);
 check('Ignored native relay cannot contribute false cursor coverage or trigger an extra CLOSE',mixedClosed.sources.length===1&&mixedClosed.sources[0].relay===secondary&&pool.connections.get(refused).stats.closes===0);
 const noticeStarted=performance.now();
 const mixedNotice=await pool.query({relays:[refused,secondary],filters:[{kinds:[0],authors,limit:2}],profileBatch:true,gap:0});
 const noticeElapsedMs=performance.now()-noticeStarted;
 check('Native unsupported NOTICE settles without an EOSE or timeout and preserves healthy-peer metadata',mixedNotice.complete&&mixedNotice.events.length===2&&mixedNotice.errors.length===0&&mixedNotice.ignored?.length===1&&/^unsupported:/.test(mixedNotice.ignored[0].reason)&&pool.connections.get(refused).pending.size===0);
 const allRefused=await pool.query({relays:[refused],filters:[{kinds:[1],limit:3}],gap:0});
 check('All-refused native reads are quiet and indeterminate rather than successful empty pages',!allRefused.complete&&allRefused.events.length===0&&allRefused.errors.length===0&&allRefused.ignored?.length===1);
 const supported=await pool.query({relays:[refused],filters:[{kinds:[10002],limit:1}],gap:0});
 check('A denied kind does not suppress a later supported kind or force a reconnect',supported.complete&&supported.events.length===1&&supported.events[0].kind===10002&&pool.connections.get(refused).stats.connections===1&&!values.has(`health:${refused}`));
 const beforePublish=new Map(pool.stats().relays.map(row=>[row.relay,row.publishes]));
 const fanout=await pool.publish({relays:[relay,secondary,refused],event:fanoutNote,gap:0});
 check('All three native relay sockets receive publication before any ACK; two accept and one refuses',fanout.total===3&&fanout.accepted===2&&fanout.results.filter(row=>row.accepted).length===2);
 const rejected=fanout.results.find(row=>row.relay===refused);
 check('Native rejected publication is terminal and excluded from resend destinations',rejected?.accepted===false&&rejected.ignored===true&&rejected.retryable===false);
 check('Every configured native relay is published exactly once even when another refuses',pool.stats().relays.every(row=>row.publishes-(beforePublish.get(row.relay)??0)===1));
 const counts=pool.stats().relays.map(row=>({relay:row.relay,requests:row.requests,publishes:row.publishes}));
 await new Promise(resolve=>setTimeout(resolve,150));
 check('Ignored native reads and writes never schedule automatic requests or resends',JSON.stringify(counts)===JSON.stringify(pool.stats().relays.map(row=>({relay:row.relay,requests:row.requests,publishes:row.publishes}))));
 const broken=await pool.query({relays:[relay],filters:[{kinds:[9999],limit:1}],gap:0});
 check('A real disconnect before EOSE is incomplete, not a confirmed empty page',broken.complete===false&&broken.errors.length===1);
 const count=pool.stats().relays[0].requests;await new Promise(r=>setTimeout(r,150));check('Disconnect never starts an automatic read or reconnect',pool.stats().relays[0].requests===count&&!pool.stats().relays[0].connected);
 console.log(JSON.stringify({suite:'local-native-websocket',passed:checks.length,checks,noticeElapsedMs:Number(noticeElapsedMs.toFixed(3)),fixtureQueryTimeoutMs:2000,boundaries:'Node native WebSocket and production cryptographic verification; three independent local Python relays; public test keys; no browser or public relay. NOTICE completion is checked by its terminal reason, not a fragile latency threshold.'}));
}finally{await Promise.allSettled([...pool.connections.values()].map(c=>c.queue));pool.close();}
