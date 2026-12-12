"""Feed regression with signed notes on a temporary loopback WebSocket relay.

python3 tests/browser_feed.py            # Playwright Chromium, real layout and HTTP
python3 tests/browser_feed.py --firefox  # Playwright Firefox, real layout and HTTP
python3 tests/browser_feed.py --legacy   # 80 vs 30 regression, also supports --firefox
python3 tests/browser_feed.py --node     # Node native transport, fixture DOM/layout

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
import re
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
async def browser_client(settings, *, firefox=False, legacy=False, narrow=False):
    from playwright.async_api import async_playwright
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            async with async_playwright() as playwright:
                if firefox:
                    browser = await playwright.firefox.launch()
                else:
                    browser = await playwright.chromium.launch(
                        executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))
                viewport = {'width': 360, 'height': 740} if narrow else {'width': 1400, 'height': 540}
                page = await browser.new_page(viewport=viewport, locale='ja-JP')
                if legacy:
                    # Fresh browser context, no saved settings for this site.
                    await page.add_init_script("localStorage.setItem('nostr_batch_size', '80')")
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
                    elif action == 'near-top':
                        await page.evaluate('() => scrollTo({top:1, behavior:"instant"})')
                    elif action == 'jump':
                        await page.locator('.feed-jump').click()
                        assert await page.evaluate('() => !window.testFeed.operation'), 'Jump started a read'
                    elif action:
                        await page.locator(f'.feed-toolbar button[data-direction="{action}"]').click()
                        # Await the button handler's promise directly. Polling with
                        # wait_for_function would require eval under the page CSP.
                        await asyncio.wait_for(page.evaluate('() => window.testFeed.operation'), timeout=30)
                    # Check the actual card after browser layout and scroll anchoring.
                    return await page.evaluate("""async id => {
                        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                        const rows = [...document.querySelectorAll('.timeline > .post')];
                        // A mounted card can still be completely above the viewport.
                        // Hit-test its visible area below the sticky controls.
                        const shown = (node, minY=0) => {
                            if (!node || node.hidden) return false;
                            const r=node.getBoundingClientRect();
                            const y1=Math.max(minY,r.top), y2=Math.min(innerHeight,r.bottom);
                            return y2>y1 && node.contains(document.elementFromPoint(
                                (r.left+r.right)/2, (y1+y2)/2));
                        };
                        const controls=testFeed.toolbar.getBoundingClientRect().bottom;
                        return {raw:[...testFeed.pager.events.keys()], visible: rows.map(n=>n.dataset.eventId),
                            onScreen:rows.filter(n=>shown(n,controls)).map(n=>n.dataset.eventId),
                            canJump:shown(document.querySelector('.feed-jump')),
                            counts:document.querySelector('.feed-counts')?.textContent,
                            limit:document.querySelector('.feed-limit')?.textContent,
                            firstInViewport:testFeed.scrollAnchor()?.id,
                            top:rows.find(n=>n.dataset.eventId===id)?.getBoundingClientRect().top,
                            scrollY, status:testFeed.status.textContent};
                    }""", track)

                yield command
                await browser.close()
                assert not errors, errors
        finally:
            server.shutdown()


async def legacy_case(command, events, requests):
    """Old origin-wide 80, site default 30, 80 older notes and 80 more after Latest."""
    created = int(time.time()) - 200
    notes, hidden = [], set()
    for n in range(160):
        # First Up has 10 visible, 10 text mutes and 10 author mutes.
        # Second Up is all hidden. The final 20 include 10 visible notes.
        if n < 80:
            rule = 0
        elif n < 110:
            rule = (n-80) % 3
        elif n < 140:
            rule = 1 + n % 2
        else:
            rule = n % 2
        content = ('skip ' if rule == 1 else '') + f'投稿 {n}' + '\n一行' * 5
        notes.append(sign(dict(kind=1, content=content, created_at=created+n, tags=[]),
                          4 if rule == 2 else 3))
        if rule:
            hidden.add(notes[-1]['id'])
    events[:] = [e for e in events if e['kind'] == 0] + notes[:80]
    assert not (await command())['raw'] and not requests, 'No automatic read'

    def check(state, end, expected):
        raw = [e['id'] for e in reversed(notes[50:end])]
        assert sorted(state['raw']) == sorted(raw), (state['status'], len(state['raw']), len(raw))
        assert state['visible'] == [key for key in raw if key not in hidden], state['status']
        assert re.findall(r'\d+', state['limit']) == ['30'], state['limit']
        assert list(map(int, re.findall(r'\d+', state['counts']))) == expected, state['counts']

    check(await command('latest'), 80, [30, 30, 0])
    print('PASS: Site limit of 30 takes precedence over legacy 80 on Latest', flush=True)
    track = notes[70]['id']
    before = await command('scroll', track)
    assert before['scrollY'] > 100 and abs(before['top'] - 100) < 3, before
    events.extend(notes[80:])
    first = await command('newer', track)
    check(first, 110, [30, 10, 20])
    assert first['firstInViewport'] == track and abs(first['top'] - before['top']) < 3, first
    assert first['canJump'], first
    print('PASS: First Up counts 30 including 20 mutes and preserves the reading position', flush=True)
    request_count = len(requests)
    jumped = await command('jump')
    assert jumped['onScreen'][:1] == [notes[107]['id']] and len(requests) == request_count, jumped
    print('PASS: Jump reveals the newest unmuted addition without querying the relay', flush=True)
    second = await command('newer')
    check(second, 140, [30, 0, 30])
    assert not second['canJump'] and second['visible'] == first['visible'], second
    print('PASS: Second Up advances by 30 completely hidden notes', flush=True)
    third = await command('newer')
    check(third, 160, [20, 10, 10])
    assert third['onScreen'][:1] == [notes[158]['id']], third
    print('PASS: Final Up adds the remaining 20 including 10 mutes with no gap', flush=True)
    return 5


async def main(node, firefox=False, legacy=False, narrow=False):
    base = int(time.time()) - 90
    hidden_by_text, hidden_by_author = {-5, -2, 2, 10, 12}, {0, 1, 3, 6, 11, 20}
    hidden = hidden_by_text | hidden_by_author

    def note(n, extra=''):
        content = ('skip ' if n in hidden_by_text else '') + f'投稿 {n} {extra}' + '\n一行' * 14
        return sign(dict(kind=1, content=content, created_at=base+n, tags=[]),
                    4 if n in hidden_by_author else 3)

    notes = {n: note(n) for n in [*range(-8, 14), *range(15, 21)]}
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

    def report(checks):
        assert sorted(k for k, _ in requests) == sorted(closes+refusals), 'Every REQ must close'
        assert all(isinstance(f[k], int) for _, fs in requests for f in fs
                   for k in ('since', 'until', 'limit') if k in f)
        print(f'RESULT: {checks} feed transitions passed, {len(closes)} REQ/CLOSE pairs, '
              f'{len(refusals)} CLOSED, '
              + ('Node native WebSocket with fixture DOM' if node else
                 ('Firefox' if firefox else 'Chromium') + ' with real DOM layout'))

    client = node_client if node else partial(browser_client, firefox=firefox, narrow=narrow)
    async with websockets.serve(relay, '127.0.0.1', 0) as server:
        url = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/'
        settings = dict(batchSize=3, relays=[url], readRelayCount=1, requestGapMs=800,
                        mutedPubkeys=[notes[0]['pubkey']], muteContentPatterns=['^skip '],
                        muteDisplayNamePatterns=[], allowVerifiedNip05=False, verifyNip05=False,
                        hideIncompleteProfiles=True, loadImages=False)
        if legacy:
            async with client({**settings, 'batchSize': 30}, legacy=True) as command:
                checks = await legacy_case(command, events, requests)
            report(checks)
            return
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
                return state

            assert not (await command())['raw'] and not requests, 'No automatic read'
            await read('latest', range(-2, 1), 'Latest counts muted newest and oldest in three raw events')
            await read('older', range(-5, 1), 'Down continues from the hidden oldest event')
            track = notes[-3]['id']
            state = await command('scroll', track)
            top = state['top']
            assert state['scrollY'] > 100 and abs(top-100) < 3, 'Reader scrolled below first card'
            events.extend(notes[n] for n in range(1, 10))
            state = await read('newer', range(-5, 4), 'Up while scrolled reads the nearest three, all hidden')
            if not node:
                assert not state['canJump'], 'A fully muted page has no jump target'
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
            if not node:
                state = await command('near-top')
                assert 0 < state['scrollY'] < 3 and state['onScreen'][:1] == [crowded[0]['id']], state
                events.extend(notes[n] for n in (15, 16, 17))
                state = await read('newer', [12, 13, 15, 16, 17], 'Up near the top adds three notes', crowded)
                assert state['onScreen'][:1] == [notes[17]['id']], state
                assert not state['canJump'], 'Newest addition is already on screen'

                track = crowded[2]['id']
                state = await command('scroll', track)
                top = state['top']
                assert state['scrollY'] > 100 and abs(top-100) < 3, state
                events.extend(notes[n] for n in (18, 19, 20))
                state = await read('newer', [12, 13, *range(15, 21)],
                                   'Up mid-list retains the current card with a muted newest note', crowded)
                assert state['canJump'] and notes[19]['id'] not in state['onScreen'], state
                before = len(requests)
                jumped = await command('jump')
                assert jumped['onScreen'][:1] == [notes[19]['id']], jumped
                assert jumped['raw'] == state['raw'] and jumped['visible'] == state['visible'], jumped
                assert len(requests) == before, 'Jumping to new notes must not issue a REQ'
                checks += 1
                print('PASS: Jump reveals the newest visible addition without another REQ', flush=True)
        report(checks)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    engines = parser.add_mutually_exclusive_group()
    engines.add_argument('--node', action='store_true', help='Use Node with a simplified DOM fixture')
    engines.add_argument('--firefox', action='store_true', help='Use Playwright Firefox instead of Chromium')
    parser.add_argument('--legacy', action='store_true', help='Run the browser-only legacy 80 vs 30 scenario')
    parser.add_argument('--narrow', action='store_true', help='Use a 360 by 740 viewport with wrapping status messages')
    args = parser.parse_args()
    if args.node and args.narrow:
        parser.error('--narrow requires a real browser')
    if args.node and args.legacy:
        parser.error('--legacy requires a real browser')
    asyncio.run(main(args.node, args.firefox, args.legacy, args.narrow))
