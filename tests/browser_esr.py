"""Native Firefox ESR smoke test on loopback. Requires websockets >= 15 and cryptography.

Run python3 tests/browser_esr.py --site dist --width 360
Only default.json is substituted. Byte counts are UTF-8 WebSocket message payloads.
"""
import argparse
import asyncio
from contextlib import asynccontextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
from threading import Thread

import websockets
from fixture_signer import sign
from transport_integration import matches


@asynccontextmanager
async def firefox(executable):
    # Never inherit a normal profile. Block non-loopback web traffic at a dead proxy.
    prefs = {'network.proxy.type': 1, 'network.proxy.no_proxies_on': 'localhost,127.0.0.1',
             'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 1,
             'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 1,
             'network.captive-portal-service.enabled': False, 'network.connectivity-service.enabled': False,
             'datareporting.policy.dataSubmissionEnabled': False, 'network.dns.disablePrefetch': True}
    with tempfile.TemporaryDirectory() as profile:
        Path(profile, 'user.js').write_text(''.join(
            f'user_pref("{key}", {json.dumps(value)});\n' for key, value in prefs.items()))
        proc = await asyncio.create_subprocess_exec(executable, '--headless', '--no-remote', '--profile',
            profile, '--remote-debugging-port', '0', 'about:blank', stdout=asyncio.subprocess.DEVNULL)
        try:
            meta = Path(profile, 'WebDriverBiDiServer.json')
            for _ in range(200):
                if proc.returncode is not None:
                    raise RuntimeError(f'Firefox exited with {proc.returncode}')
                if meta.is_file() and meta.stat().st_size:
                    break
                await asyncio.sleep(.05)
            else:
                raise TimeoutError('No Firefox BiDi listener within 10 seconds')
            port = json.loads(meta.read_text())['ws_port']
            async with websockets.connect(f'ws://127.0.0.1:{port}/session', proxy=None) as ws:
                serial = 0

                async def call(method, **params):
                    nonlocal serial
                    serial += 1
                    await ws.send(json.dumps(dict(id=serial, method=method, params=params)))
                    reply = json.loads(await asyncio.wait_for(ws.recv(), timeout=35))
                    if reply.get('id') != serial or reply['type'] != 'success':
                        raise RuntimeError(reply)
                    return reply['result']

                yield call
                await call('browser.close')
                await asyncio.wait_for(proc.wait(), timeout=10)
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()


async def run(args):
    # Three authors, ten visible posts, ten text mutes and ten key mutes per page.
    def event(n, kind, content):
        return sign(dict(kind=kind, content=content, tags=[], created_at=1700000000+n), 3+n%3)

    profiles = [event(i, 0, '{"name":"author","display_name":"Test"}') for i in range(3)]
    notes = [event(i, 1, ('skip ' if i % 3 == 1 else '') + f'投稿 {i}') for i in range(121)]
    available = 91
    requested, closed, errors = [], [], []
    counts = dict(connections=0, requests=0, closes=0, sentBytes=0, receivedBytes=0)

    async def relay(socket):
        counts['connections'] += 1
        async for line in socket:
            counts['sentBytes'] += len(line.encode())
            op, sub, *filters = json.loads(line)
            if op == 'CLOSE':
                closed.append(sub)
                counts['closes'] += 1
                continue
            if op != 'REQ':
                errors.append(op)
                await socket.close()
                return
            requested.append(sub)
            counts['requests'] += 1
            rows = {}
            for f in filters:
                result = [e for e in notes[:available][::-1] + profiles if matches(e, f)]
                rows.update((e['id'], e) for e in result[:f['limit']])
            if args.delay_ms:
                await asyncio.sleep(args.delay_ms/1000)
            for packet in [*(['EVENT', sub, e] for e in rows.values()), ['EOSE', sub]]:
                data = json.dumps(packet, ensure_ascii=False, separators=(',', ':'))
                counts['receivedBytes'] += len(data.encode())
                await socket.send(data)

    class Site(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if not self.path.startswith('/mikeryan/'):
                return self.send_error(404)
            self.path = self.path.removeprefix('/mikeryan')
            if self.path != '/default.json':
                return super().do_GET()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(config).encode())

    assert (args.site/'index.html').is_file()
    with ThreadingHTTPServer(('127.0.0.1', 0), lambda *a: Site(*a, directory=args.site)) as http:
        async with websockets.serve(relay, '127.0.0.1', 0) as server, firefox(args.firefox) as call:
            url = f'http://127.0.0.1:{http.server_port}/mikeryan/#/global'
            endpoint = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/'
            config = dict(relays=[endpoint], batchSize=30, loadImages=False, verifyNip05=False,
                          mutedPubkeys=[profiles[2]['pubkey']], muteContentPatterns=['^skip '])
            Thread(target=http.serve_forever, kwargs={'poll_interval': .05}, daemon=True).start()
            try:
                caps = await call('session.new', capabilities={})
                tab = (await call('browsingContext.getTree'))['contexts'][0]['context']

                async def evaluate(code, context=tab):
                    result = await call('script.evaluate', target=dict(context=context), awaitPromise=True,
                        expression='(async()=>{'+code+'})().then(JSON.stringify)')
                    if result['type'] != 'success':
                        raise RuntimeError(result)
                    return json.loads(result['result']['value'])

                await call('browsingContext.setViewport', context=tab, viewport=dict(width=args.width, height=740))
                await call('browsingContext.navigate', context=tab, url=url, wait='complete')
                probe = """
                    const entry = document.querySelector('script[type=module]').src;
                    const {app} = await import(entry);
                    for (let i=0; !app.activeFeed && i<500; i++) await new Promise(r=>setTimeout(r,10));
                    if (!app.activeFeed) throw Error(document.body.innerText);
                    await app.network.ready;
                    window.esr = app;
                    return {entry, width:innerWidth, relays:app.settings.value.relays,
                        mode:app.network.mode, size:app.activeFeed.pager.events.size};
                """
                start = await evaluate(probe)
                assert start['relays'] == [endpoint] and start['width'] == args.width, start
                assert not counts['connections'] and start['size'] == 0, counts
                assert start['mode'] == 'shared-worker', start
                report = dict(firefox=caps['capabilities']['browserVersion'], width=args.width,
                              version=start['entry'].split('?v=')[-1], mode=start['mode'],
                              delayMs=args.delay_ms, actions=[])
                for action, low in [('latest', 61), ('older', 31), ('older', 1), ('newer', 1)]:
                    if action == 'newer':
                        available = 121
                    before = counts.copy()
                    result = await evaluate(f"const action='{action}';" + """
                        const feed = esr.activeFeed, t = performance.now(), added = [];
                        let firstMs;
                        const observer = new MutationObserver(changes=>{
                            for (const change of changes) for (const node of change.addedNodes)
                                if (node.matches?.('.post')) {
                                    firstMs ??= performance.now()-t;
                                    added.push(node.dataset.eventId);
                                }
                        });
                        observer.observe(feed.list,{childList:true});
                        feed.buttons[action].click();
                        await feed.operation;
                        const readyMs = performance.now()-t;
                        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                        observer.disconnect();
                        return {firstMs, readyMs, added, raw:[...feed.pager.events.keys()],
                            visible:[...feed.list.querySelectorAll(':scope > .post')].map(n=>n.dataset.eventId),
                            status:feed.status.textContent, overflow:document.documentElement.scrollWidth>innerWidth};
                    """)
                    raw = [e['id'] for e in notes[low:available][::-1]]
                    visible = [notes[i]['id'] for i in range(available-1, low-1, -1) if i % 3 == 0]
                    assert sorted(result['raw']) == sorted(raw) and result['visible'] == visible, result
                    assert set(result['added']) <= set(visible) and result['firstMs'] >= 0, result
                    assert not result['overflow'] and requested == closed and not errors, (result, errors)
                    delta = {k: counts[k]-before[k] for k in counts}
                    assert delta['requests'] == (2 if action == 'latest' else 1), delta
                    report['actions'].append(dict(action=action, fetched=len(raw), visible=len(visible),
                        firstMs=result['firstMs'], readyMs=result['readyMs'], **delta))

                snapshot = counts.copy()
                # A fresh tab should share the worker's existing counters and
                # connection while retaining its own empty, manual feed.
                other = (await call('browsingContext.create', type='tab'))['context']
                await call('browsingContext.navigate', context=other, url=url, wait='complete')
                second = await evaluate(probe, other)
                assert second['size'] == 0 and second['mode'] == 'shared-worker', second
                peer = await evaluate('return await esr.network.stats()', other)
                assert len(peer['relays']) == 1 and peer['relays'][0]['requests'] == counts['requests'], peer
                await call('browsingContext.close', context=other)
                await asyncio.sleep(1.5)
                stats = await evaluate('return await esr.network.stats()')
                assert counts == snapshot and counts['connections'] == 1 and not errors, counts
                assert stats['mode'] == 'shared-worker' and len(stats['relays']) == 1, stats
                relay_stats = stats['relays'][0]
                assert all(relay_stats[k] == v for k, v in counts.items()), (relay_stats, counts)
                assert not any(relay_stats[k] for k in ['queued', 'invalid', 'publishes']), relay_stats
                print(json.dumps(dict(report, totals=counts, sharedTabs=2, idleMs=1500, idleMessages=0)))
            finally:
                http.shutdown()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', default='firefox-esr')
    parser.add_argument('--site', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--width', type=int, default=360)
    parser.add_argument('--delay-ms', type=int, default=0, help='Loopback delay per REQ')
    asyncio.run(run(parser.parse_args()))
