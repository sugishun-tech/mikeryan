"""Feed regression with signed notes on a temporary loopback WebSocket relay.

python3 tests/browser_feed.py         # Playwright Chromium, real layout and HTTP
python3 tests/browser_feed.py --node  # Node native transport, fixture DOM/layout

Requires websockets and cryptography. Only browser mode needs Playwright.
Uses public test keys. Never logs in or contacts a public relay.
"""
import argparse
import asyncio
from contextlib import asynccontextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
from threading import Thread
import time

import websockets
from fixture_signer import sign
from transport_integration import matches

ROOT = Path(__file__).resolve().parents[1]


@asynccontextmanager
async def node_client(settings):
    process = await asyncio.create_subprocess_exec(
        'node', 'tests/feed-loopback.mjs', json.dumps(settings), cwd=ROOT,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)

    async def command(action='', track=None):
        process.stdin.write((json.dumps(dict(action=action, track=track))+'\n').encode())
        await process.stdin.drain()
        line = await asyncio.wait_for(process.stdout.readline(), timeout=30)
        if not line:
            raise RuntimeError('Node feed fixture quit unexpectedly')
        return json.loads(line)

    try:
        yield command
    finally:
        process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), timeout=3)
        except asyncio.TimeoutError:
            process.kill()
            await process.wait()
        if process.returncode:
            raise RuntimeError(f'Node feed fixture failed with status {process.returncode}')


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@asynccontextmanager
async def chromium_client(settings):
    from playwright.async_api import async_playwright
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(
                    executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))
                page = await browser.new_page(viewport={'width': 1400, 'height': 540}, locale='ja-JP')
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))

                async def local_only(route):
                    if route.request.url == url+'default.json':
                        await route.fulfill(json=settings)
                    elif route.request.url.startswith(url):
                        await route.continue_()
                    else:
                        errors.append('Unexpected external request')
                        await route.abort()

                await page.route('**/*', local_only)
                await page.goto(url+'#/global')
                await page.wait_for_selector('.feed-toolbar')
                await page.evaluate("""async () => {
                    const {app} = await import(document.querySelector('script[type=module]').src);
                    window.testFeed = app.activeFeed;
                    if (String(app.settings.value.relays).indexOf("ws://127.0.0.1:")!==0)
                        throw Error("No loopback relay configured");
                }""")

                async def command(action='', track=None):
                    if action == 'scroll':
                        await page.locator(f'.timeline > .post[data-event-id="{track}"]').evaluate(
                            'n=>scrollBy({top:n.getBoundingClientRect().top-100, behavior:"instant"})')
                    elif action:
                        await page.locator(f'.feed-toolbar button[data-direction="{action}"]').click()
                        await page.wait_for_function('!testFeed.operation')
                    # Check the actual card after browser layout and scroll anchoring.
                    return await page.evaluate("""async id => {
                        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                        const rows = [...document.querySelectorAll('.timeline > .post')];
                        return {raw:[...testFeed.pager.events.keys()], visible: rows.map(n=>n.dataset.eventId),
                            firstInViewport:testFeed.scrollAnchor()?.id,
                            top:rows.find(n=>n.dataset.eventId===id)?.getBoundingClientRect().top,
                            scrollY, status:testFeed.status.textContent};
                    }""", track)

                yield command
                await browser.close()
                assert not errors, errors
        finally:
            server.shutdown()


async def main(node):
    base = int(time.time()) - 90
    hidden_by_text, hidden_by_author = {-5, -2, 2, 10, 12}, {0, 1, 3, 6, 11}
    hidden = hidden_by_text | hidden_by_author

    def note(n, extra=''):
        content = ('skip ' if n in hidden_by_text else '') + f'投稿 {n} {extra}' + '\n一行' * 14
        return sign(dict(kind=1, content=content, created_at=base+n, tags=[]),
                    4 if n in hidden_by_author else 3)

    notes = {n: note(n) for n in range(-8, 14)}
    # Deliver late IDs on both sides of a fully crawled second.
    late, notes[9], late_tail = sorted(
        [notes[9], note(9, 'same second'), note(9, 'also same second')], key=lambda e: e['id'])
    crowded = sorted([note(14, str(i)) for i in range(7)], key=lambda e: e['id'])
    profiles = [sign(dict(kind=0, content='{"name":"test","display_name":"Test"}',
                          tags=[], created_at=base-100), k) for k in (3, 4)]
    events = profiles + [notes[n] for n in range(-8, 1)]
    requests, closes, refusals = [], [], []
    refuse_next = False

    async def relay(socket):
        nonlocal refuse_next
        async for message in socket:
            cmd, key, *filters = json.loads(message)
            if cmd == 'CLOSE':
                closes.append(key)
                continue
            assert cmd == 'REQ', cmd
            requests.append((key, filters))
            if refuse_next:
                refuse_next = False
                refusals.append(key)
                await socket.send(json.dumps(['CLOSED', key, 'unsupported: denied by test relay']))
                continue
            selected = {}
            for f in filters:
                subset = [e for e in events if matches(e, f)]
                subset.sort(key=lambda e: (-e['created_at'], e['id']))
                for event in subset[:f['limit']]:
                    selected[event['id']] = event
            for event in reversed(list(selected.values())):
                # Reverse delivery order, including duplicate wire events.
                payload = json.dumps(['EVENT', key, event])
                await socket.send(payload)
                await socket.send(payload)
            await socket.send(json.dumps(['EOSE', key]))

    client = node_client if node else chromium_client
    async with websockets.serve(relay, '127.0.0.1', 0) as server:
        url = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/'
        settings = dict(batchSize=3, relays=[url], readRelayCount=1, requestGapMs=800,
                        mutedPubkeys=[notes[0]['pubkey']], muteContentPatterns=['^skip '],
                        muteDisplayNamePatterns=[], allowVerifiedNip05=False, verifyNip05=False,
                        hideIncompleteProfiles=True, loadImages=False)
        async with client(settings) as command:
            muted_ids = {notes[n]['id'] for n in hidden}
            track, top = None, None
            checks = 0

            async def read(direction, expected, description, extras=()):
                nonlocal checks
                before = len(requests)
                state = await command(direction, track)
                selected = [notes[n] for n in expected] + list(extras)
                ordered = [e['id'] for e in sorted(selected, key=lambda e: (-e['created_at'], e['id']))]
                diagnostic = (description, state['status'], [fs for _, fs in requests[before:]])
                assert sorted(state['raw']) == sorted(ordered), diagnostic
                assert state['visible'] == [i for i in ordered if i not in muted_ids], diagnostic
                if direction == 'latest':
                    assert state['scrollY'] < 10, diagnostic
                elif track is not None:
                    assert state['firstInViewport'] == track, diagnostic
                    assert abs(state['top'] - top) < 3, diagnostic
                checks += 1
                print('PASS:', description, flush=True)

            assert not (await command())['raw'] and not requests, 'No automatic read'
            await read('latest', range(-2, 1), 'Latest counts muted newest and oldest in three raw events')
            await read('older', range(-5, 1), 'Down continues from the hidden oldest event')
            track = notes[-3]['id']
            state = await command('scroll', track)
            top = state['top']
            assert state['scrollY'] > 100 and abs(top-100) < 3, 'Reader scrolled below first card'
            events.extend(notes[n] for n in range(1, 10))
            await read('newer', range(-5, 4), 'Up while scrolled reads the nearest three, all hidden')
            refuse_next = True
            await read('newer', range(-5, 4), 'Server refusal preserves the hidden edge and viewport')
            assert len(refusals) == 1 and requests[-1][0] == refusals[0], 'No automatic resend'
            await read('newer', range(-5, 7), 'Next Up passes a hidden page and keeps the reading position')
            await read('newer', range(-5, 10), 'Up finishes the backlog in order with no duplicates')
            await read('older', range(-8, 10), 'Oldest loaded event determines Down after scrolling')
            await read('newer', range(-8, 10), 'No new events leaves the timeline intact')
            events.append(late)
            await read('newer', range(-8, 10), 'Late arrival in the boundary second survives an empty Up', [late])
            events.append(late_tail)
            await read('newer', range(-8, 10), 'Up recovers a larger ID in a fully traversed second',
                       [late, late_tail])
            track = None
            await read('latest', [9], 'Latest resets both directions and returns to the start', [late, late_tail])
            events.extend(notes[n] for n in (10, 11, 12))
            await read('latest', [10, 11, 12], 'An entirely hidden Latest still establishes both boundaries')
            events.append(notes[13])
            await read('newer', [10, 11, 12, 13], 'Up after hidden Latest displays the next visible post')
            events.extend(crowded)
            await read('latest', [], 'Same-second Latest follows ascending event IDs', crowded[:3])
            await read('older', [], 'Down inside the same second returns the next three IDs', crowded[:6])
            await read('older', [12, 13], 'Down crosses the second with the final ID and two older notes', crowded)
        assert sorted(k for k, _ in requests) == sorted(closes+refusals), 'Every REQ must close'
        assert all(isinstance(f[k], int) for _, fs in requests for f in fs
                   for k in ('since', 'until', 'limit') if k in f)
        print(f'RESULT: {checks} feed transitions passed, {len(closes)} REQ/CLOSE pairs, '
              f'{len(refusals)} CLOSED, '
              + ('Node native WebSocket with fixture DOM' if node else 'Chromium with real DOM layout'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--node', action='store_true', help='Use Node with a simplified DOM fixture')
    asyncio.run(main(parser.parse_args().node))
