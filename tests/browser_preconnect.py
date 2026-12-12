"""Check the connection preferences, the first Down and a delayed WebSocket handshake locally."""
import argparse
import asyncio
from functools import partial
from http.server import ThreadingHTTPServer
import json
import os
from threading import Thread
import time

from playwright.async_api import async_playwright
import websockets

from benchmark_cold import ROOT, CLICK, dataset, QuietHandler, matches


async def run(browser, site, prepare, strict):
    notes, keys, events = dataset()
    connections, commands, errors = [], [], []
    connected = asyncio.Event()

    async def handshake(*_):
        connections.append(time.monotonic())
        await asyncio.sleep(.5)

    async def relay(socket, *_):
        connected.set()
        async for packet in socket:
            op, sub, *fs = json.loads(packet)
            commands.append((op, time.monotonic()))
            if op == 'CLOSE':
                continue
            assert op == 'REQ'
            found = {}
            for f in fs:
                rows = sorted((e for e in events if matches(e, f)),
                              key=lambda e: (-e['created_at'], e['id']))
                for row in rows[:f['limit']]:
                    found[row['id']] = row
            for e in found.values():
                await socket.send(json.dumps(['EVENT', sub, e]))
            await socket.send(json.dumps(['EOSE', sub]))

    async with websockets.serve(relay, '127.0.0.1', 0, process_request=handshake) as ws:
        address = 'ws://127.0.0.1:%d/' % ws.sockets[0].getsockname()[1]
        config = dict(relays=[address], batchSize=30, readRelayCount=1, loadImages=False,
                      verifyNip05=False, muteContentPatterns=['^skip '], mutedPubkeys=[keys[0]])

        async def local(route):
            if route.request.url.startswith(site+'default.json'):
                await route.fulfill(json=config)
            elif route.request.url.startswith(site):
                await route.continue_()
            else:
                errors.append(route.request.url)
                await route.abort()

        page = await browser.new_page(locale='ja-JP')
        try:
            page.on('pageerror', lambda e: errors.append(str(e)))
            await page.route('**/*', local)
            await page.goto(site+'#/settings')
            setup, fast = page.locator('[name=preconnectRelays]'), page.locator('[name=fastFeed]')
            assert not await setup.is_checked() and await fast.is_checked()
            await setup.set_checked(prepare)
            await fast.set_checked(not strict)
            await page.get_by_role('button', name='設定を保存', exact=True).click()
            await page.reload()
            assert await setup.is_checked() == prepare
            assert await fast.is_checked() != strict
            assert not connections and not commands
            await page.goto(site+'#/global')
            await page.wait_for_selector('.feed-toolbar')
            await page.evaluate("""async ()=>{
                const {app}=await import(document.querySelector('script[type=module]').src);
                window.coldApp=app;
            }""")
            if prepare:
                await asyncio.wait_for(connected.wait(), timeout=4)
                await page.wait_for_function("async()=> (await coldApp.network.stats()).relays[0]?.connected")
            else:
                await page.wait_for_timeout(150)
            assert len(connections)==int(prepare)
            assert commands==[], commands
            expected = [e['id'] for e in notes[:30] if e['pubkey'] not in keys[:2]]
            result = await page.evaluate(CLICK, dict(action='older', expected=expected))
            assert len(connections)==1 and not errors, errors
            assert sorted(result['raw']) == sorted(e['id'] for e in notes[:30])
            req = [t for op,t in commands if op=='REQ']
            assert len(req)==2 and all(op in ('REQ','CLOSE') for op,t in commands)
            if strict:
                assert req[1]-req[0] >= 1.18
            print('PASS',browser.version, 'preconnect',prepare,'fast',not strict,
                  'handshake 500ms, ready',round(result['readyMs']),'ms, REQ gap',
                  round((req[1]-req[0])*1000),'ms, 30 raw, 24 visible, 1 socket')
        finally:
            await page.close()


async def main(chromium):
    with ThreadingHTTPServer(('127.0.0.1',0), partial(QuietHandler,directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            async with async_playwright() as pw:
                browser = await pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH']) if chromium else await pw.firefox.launch()
                for prepare, strict in ((False,False),(True,False),(True,True)):
                    await run(browser,'http://127.0.0.1:%d/' % server.server_port,prepare,strict)
                await browser.close()
        finally:
            await asyncio.to_thread(server.shutdown)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--chromium', action='store_true')
    asyncio.run(main(args.parse_args().chromium))
