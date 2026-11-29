"""Native Node WebSocket/signature integration over three localhost relays.
No public relay, real account, browser extension, or user key is accessed.
Run: python3 tests/transport_integration.py (requires Python websockets).
"""
import asyncio, json, os, tempfile, time
from contextlib import AsyncExitStack
from pathlib import Path
import websockets
from fixture_signer import fixtures, sign
ROOT=Path(__file__).resolve().parents[1]


def matches(event, filt):
    return (('kinds' not in filt or event['kind'] in filt['kinds']) and
            ('authors' not in filt or event['pubkey'] in filt['authors']) and
            ('ids' not in filt or event['id'] in filt['ids']) and
            ('since' not in filt or event['created_at'] >= filt['since']) and
            ('until' not in filt or event['created_at'] <= filt['until']))


async def main():
    data=fixtures();events=data['events'];frames=[]
    notes=[event for event in events if event['kind']==1]
    fanout_note=notes[1]
    fanout_received=[];fanout_ready=asyncio.Event()

    def handler(name):
        async def relay(ws):
            await ws.send(json.dumps(['AUTH','local-test-challenge']))
            async for raw in ws:
                message=json.loads(raw);frames.append({'relay':name,'message':message})
                if message[0]=='REQ':
                    kinds=message[2].get('kinds')
                    if kinds==[9999]:
                        await ws.close(code=1011,reason='test disconnect before EOSE');break
                    if name=='refused' and kinds==[1]:
                        await ws.send(json.dumps(['CLOSED',message[1],'unsupported: kind 1 is not allowed']))
                        continue
                    if name=='refused' and kinds==[0]:
                        # Intentionally no EOSE. The client must finish on NOTICE.
                        await ws.send(json.dumps(['NOTICE','unsupported: kind 0 is not allowed']))
                        continue
                    selected={}
                    for filt in message[2:]:
                        for event in sorted((e for e in events if matches(e,filt)),key=lambda e:(-e['created_at'],e['id']))[:filt['limit']]:selected[event['id']]=event
                    for event in selected.values():
                        payload=json.dumps(['EVENT',message[1],event]);mid=len(payload)//2
                        await ws.send([payload[:mid],payload[mid:]])
                        await ws.send(payload)  # Genuine duplicate wire frame.
                    await ws.send(json.dumps(['EOSE',message[1]]))
                elif message[0] in ('EVENT','AUTH'):
                    if message[0]=='EVENT' and message[1]['id']==fanout_note['id']:
                        fanout_received.append(name)
                        if set(fanout_received)=={'primary','secondary','refused'}:fanout_ready.set()
                        # Withhold every ACK until all three real sockets receive
                        # the event. A serial fanout implementation cannot pass.
                        await fanout_ready.wait()
                    accepted=name!='refused' or message[0]=='AUTH'
                    await ws.send(json.dumps(['OK',message[1]['id'],accepted,'' if accepted else 'restricted: writes are not allowed']))
        return relay

    async with AsyncExitStack() as stack:
        urls={}
        for name in ['primary','secondary','refused']:
            server=await stack.enter_async_context(websockets.serve(handler(name),'127.0.0.1',0))
            urls[name]=f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/'
        auth=sign(dict(kind=22242,tags=[['relay',urls['primary']],['challenge','local-test-challenge']],content='',created_at=int(time.time())))
        payload={'relay':urls['primary'],'secondary':urls['secondary'],'refused':urls['refused'],
                 'auth':auth,'note':notes[0],'fanoutNote':fanout_note,'authors':[data['keys']['alice'],data['keys']['bob']]}
        with tempfile.TemporaryDirectory(prefix='mikeryan-transport-') as tmp:
            fixture=Path(tmp)/'fixture.json';fixture.write_text(json.dumps(payload))
            proc=await asyncio.create_subprocess_exec('node','tests/transport-integration.mjs',cwd=ROOT,env={**os.environ,'MIKERYAN_TRANSPORT_FIXTURE':str(fixture)},stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
            try:out,err=await asyncio.wait_for(proc.communicate(),30)
            except asyncio.TimeoutError:proc.kill();await proc.wait();raise
            print(out.decode(),end='');print(err.decode(),end='')
            if proc.returncode:raise SystemExit(proc.returncode)
            result=json.loads(out.decode().splitlines()[-1])
            result['wire_counts']={kind:sum(row['message'][0]==kind for row in frames) for kind in ['REQ','CLOSE','EVENT','AUTH']}
            result['per_relay_wire_counts']={name:{kind:sum(row['relay']==name and row['message'][0]==kind for row in frames) for kind in ['REQ','CLOSE','EVENT','AUTH']} for name in urls}
            counts={name:fanout_received.count(name) for name in urls}
            assert counts=={'primary':1,'secondary':1,'refused':1},counts
            assert sum(row['relay']=='refused' and row['message'][0]=='REQ' for row in frames)==4
            result['fanout_event_received']=counts
            result['checks'].append('Python servers observed the fanout event exactly once at each of three actual sockets')
            result['checks'].append('Refused native relay received only the four explicit REQs and no repair or automatic resend')
            result['passed']=len(result['checks'])
            path=ROOT/'tests/output/transport-results.json';path.parent.mkdir(exist_ok=True);path.write_text(json.dumps(result,indent=2)+'\n')
            print('RESULT:',result['passed'],'local native transport checks passed')


if __name__=='__main__':asyncio.run(main())
