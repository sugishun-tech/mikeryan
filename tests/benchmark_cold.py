"""First manual read and an immediate Down in Firefox, strictly on loopback.

python3 tests/benchmark_cold.py --baseline /path/to/1.3.10/mikeryan --samples 3 --output /tmp/cold.json

Install Playwright Firefox, websockets and cryptography. Both versions use the
same signed fixtures. Only the public key of a synthetic account is restored.
No browser extension, signing prompt, remote resources or public relays.
"""
import argparse
import asyncio
from collections import defaultdict
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from statistics import median
from threading import Thread
import time

from playwright.async_api import async_playwright
import websockets

from browser_feed import QuietHandler
from fixture_signer import sign
from transport_integration import matches

ROOT = Path(__file__).resolve().parents[1]
GAP = 1200


def dataset():
    # The first 30 rows have ten authors, the next 30 have five of those
    # authors plus five new ones. Each appears three times per page.
    now = int(time.time()) - 120

    def event(author, kind, content='', tags=(), age=1000):
        return sign(dict(kind=kind, content=content, tags=list(tags),
                         created_at=now-age), 10+author)

    profiles = [event(i, 0, json.dumps(dict(name=f'author{i}', display_name=f'User {i}')))
                for i in range(16)]
    keys = [p['pubkey'] for p in profiles]
    lists = [event(15, 3, tags=[['p', key] for key in keys[:15]]),
             event(15, 10000, tags=[['p', keys[2]]])]
    notes = []
    for n in range(60):
        author = n % 10
        if n >= 30 and author >= 5:
            author += 5
        prefix = 'skip ' if author == 1 else ''
        notes.append(event(author, 1, f'{prefix}投稿 {n}', age=n))
    return notes, keys, notes + profiles + lists


# Count top-level cards only, including additions below the fold. These are
# DOM insertion times observed in the actual document, not a paint estimate.
CLICK = """async ({action, expected}) => {
    const feed = window.coldApp.activeFeed;
    const ids = () => [...feed.list.children].filter(n => n.classList.contains('post'))
                      .map(n => n.dataset.eventId);
    const before = ids().length, allowed = new Set(expected);
    let firstMs, allMs, firstRows, leaked = false;
    const start = performance.now();
    const observer = new MutationObserver(records => {
        const now = performance.now()-start;
        for(const rec of records) for(const node of rec.addedNodes) {
            if(node.classList?.contains('post') && !allowed.has(node.dataset.eventId)) leaked=true;
        }
        const size = ids().length;
        if(size>before && firstMs===undefined) {firstMs=now;firstRows=size-before;}
        if(size===expected.length && allMs===undefined) allMs=now;
    });
    observer.observe(feed.list,{childList:true});
    feed.buttons[action].click();
    await feed.operation;
    const readyMs = performance.now()-start;
    observer.disconnect();
    if(leaked || Object.values(feed.buttons).some(b=>b.disabled) || firstMs===undefined ||
       allMs===undefined || JSON.stringify(ids())!==JSON.stringify(expected))
        throw Error('Incorrect or incomplete DOM result: '+feed.status.textContent);
    return {firstMs,firstRows,allMs,readyMs,navigationToFirstMs:start+firstMs,raw:[...feed.pager.events.keys()],
            stored:window.coldApp.repo.profileCache.mode};
}"""


async def scenario(browser, site, dataset_, login, first, warm, context):
    notes, keys, events = dataset_
    requests, failures = [], []
    connections = 0
    errors = []
    owner = keys[15] if login else None
    muted = {keys[0], keys[1]}
    if login:
        muted.add(keys[2])

    async def relay(ws):
        nonlocal connections
        connections += 1
        async for packet in ws:
            op, sub, *filters = json.loads(packet)
            if op == 'CLOSE':
                continue
            if op != 'REQ':
                failures.append(op)
                await ws.close()
                return
            kinds = sorted({k for f in filters for k in f['kinds']})
            requests.append((time.monotonic(), kinds))
            selected = {}
            for f in filters:
                result = sorted((e for e in events if matches(e, f)),
                                key=lambda e: (-e['created_at'], e['id']))
                for e in result[:f['limit']]:
                    selected[e['id']] = e
            for e in selected.values():
                await ws.send(json.dumps(['EVENT', sub, e]))
            await ws.send(json.dumps(['EOSE', sub]))

    async with websockets.serve(relay, '127.0.0.1', 0) as server:
        address = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/'
        config = dict(relays=[address], readRelayCount=1, requestGapMs=GAP, batchSize=30,
                      mutedPubkeys=[keys[0]], muteContentPatterns=['^skip '],
                      hideIncompleteProfiles=True, loadImages=False, verifyNip05=False,
                      allowVerifiedNip05=False)

        async def local(route):
            if route.request.url.startswith(site+'default.json'):
                await route.fulfill(json=config)
            elif route.request.url.startswith(site):
                await route.continue_()
            else:
                errors.append('unexpected non-local resource')
                await route.abort()

        page = await context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        try:
            await page.route('**/*', local)
            if login:
                await page.add_init_script(f"localStorage.setItem('mikeryan:v1:/:pubkey','{owner}')")
            await page.goto(site+'#/global')
            await page.wait_for_selector('.feed-toolbar')
            opened, fast = await page.evaluate("""async ({owner,address})=>{
                const {app} = await import(document.querySelector('script[type=module]').src);
                if(app.session.pubkey!==owner || app.settings.value.relays[0]!==address ||
                   app.settings.value.requestGapMs!==1200 || app.activeFeed.pager.events.size)
                    throw Error('Incorrect initial session or settings');
                window.coldApp=app;
                return [performance.now(), app.settings.value.fastFeed??null];
            }""", dict(owner=owner, address=address))
            assert not connections and not requests, 'Auto-read before a button click'
            results = []
            for index, action in enumerate((first, 'older')):
                rows = notes[:(index+1)*30]
                expected = [e['id'] for e in rows if e['pubkey'] not in muted]
                offset = len(requests)
                result = await asyncio.wait_for(page.evaluate(
                    CLICK, dict(action=action, expected=expected)), timeout=45)
                assert sorted(result.pop('raw')) == sorted(e['id'] for e in rows)
                assert result.pop('stored') == 'indexeddb'
                sent = requests[offset:]
                assert sent, 'No network read for this manual page'
                if warm:
                    assert not any(0 in kinds for _, kinds in sent), 'Known profile queried'
                intervals = [round(1000*(requests[i][0]-requests[i-1][0]), 1) if i else None
                             for i in range(offset, len(requests))]
                results.append(dict(account=login, profiles='warm' if warm else 'cold', fastFeed=fast,
                                    sequence=first+'-older', click=index+1, action=action,
                                    openMs=opened, requests=[k for _, k in sent], intervalsMs=intervals,
                                    added=30, visible=len(expected)//(index+1), **result))
            assert not errors and not failures, (errors, failures)
            return results
        finally:
            await page.close()


async def measure(browser, root, data, login, first):
    # A fresh page with a fresh relay port avoids reusing a warm connection
    # or carrying over the previous subscription's cooldown into the next run.
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(root))) as server:
        Thread(target=server.serve_forever, kwargs={'poll_interval': .05}, daemon=True).start()
        site = f'http://127.0.0.1:{server.server_port}/'
        context = await browser.new_context(viewport=dict(width=1400, height=700), locale='ja-JP')
        try:
            results = []
            for warm in (False, True):
                results.extend(await scenario(browser, site, data, login, first, warm, context))
            return results
        finally:
            await context.close()
            await asyncio.to_thread(server.shutdown)


async def main(args):
    data = dataset()
    targets = [('current', ROOT)]
    if args.baseline:
        targets.insert(0, ('baseline', args.baseline.resolve()))
    groups = defaultdict(list)
    async with async_playwright() as pw:
        browser = await pw.firefox.launch()
        slots = asyncio.Semaphore(args.jobs)

        async def trial(label, root, login, first):
            version = json.loads((root/'package.json').read_text())['version']
            async with slots:
                records = await measure(browser, root, data, login, first)
            for row in records:
                key = (label, version, login, row['profiles'], row['sequence'], row['click'])
                groups[key].append(row)
                print(label, version, first, 'account' if login else 'guest',
                      row['profiles'], row['click'], 'first/all/ready ms',
                      *(round(row[k]) for k in ('firstMs','allMs','readyMs')),
                      'REQ kinds', row['requests'], flush=True)

        for n in range(args.samples):
            order = targets if n % 2 == 0 else targets[::-1]
            await asyncio.gather(*(trial(label, root, login, first)
                for first in ('older', 'latest') for label, root in order for login in (False, True)))
        await browser.close()
        report = []
        for (label, version, *_), rows in groups.items():
            first = rows[0]
            entry = dict(label=label, version=version, **first)
            entry.pop('intervalsMs')
            fields = ('openMs', 'navigationToFirstMs', 'firstMs', 'firstRows', 'allMs', 'readyMs')
            for field in fields:
                entry[field] = round(median(r[field] for r in rows), 2)
            entry['samples'] = [{k: r[k] for k in (*fields, 'requests', 'intervalsMs')}
                                for r in rows]
            report.append(entry)
        if args.output:
            args.output.write_text(json.dumps(dict(
                firefox=browser.version, samples=args.samples, jobs=args.jobs, requestGapMs=GAP,
                conditions='Medians. Global timeline, loopback WebSocket, signed test posts and genuine Firefox DOM. '
                           'Cold page starts empty. Warm page starts with profiles persisted by the previous two reads '
                           'in the same browser context, but no relay connection. First 30 have 10 authors, next 30 '
                           'have 5 of those and 5 new ones. A local key mute and a body filter hide six per page. '
                           'Restored accounts have another three hidden by public mutes. Images and NIP-05 disabled. '
                           'openMs measures navigation to test readiness. navigationToFirstMs includes earlier clicks. '
                           'requestGapMs is the general configured delay. Each release uses its default fastFeed setting '
                           '(null if unsupported). intervalsMs gives relay-observed gaps to the preceding REQ. '
                           'Other times are from each click to first new '
                           'unmuted cards in DOM, all cards in DOM and the enabled buttons respectively, excluding '
                           'viewport visibility and pixel painting. Requests list event kinds per REQ.',
                records=report), indent=2)+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--samples', type=int, default=1)
    parser.add_argument('--jobs', type=int, choices=(1, 2, 4), default=1,
                        help='Parallel isolated runs. Keep 1 to minimize CPU contention.')
    parser.add_argument('--output', type=Path)
    options = parser.parse_args()
    if options.samples < 1:
        parser.error('Use at least one sample')
    asyncio.run(main(options))
