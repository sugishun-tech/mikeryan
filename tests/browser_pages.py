"""Serve a checkout and a static build at the same path in a fresh cache.
Example: python3 tests/browser_pages.py --baseline ../baseline --site dist
No extension, signing, relay, provider request or network interception is needed.
"""
import argparse
import asyncio
from collections import defaultdict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
from threading import Thread
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
PREFIX = '/mikeryan/'
KEY = json.loads((ROOT/'tests/fixtures/events.json').read_text())['keys']['alice']
DRAFT = '保存した下書き　\n日本語の本文'


class Static(SimpleHTTPRequestHandler):
    """Fresh HTML, cacheable versioned assets, no API or route fallback."""
    def do_GET(self):
        if not self.path.startswith(PREFIX):
            self.send_error(404)
            return
        self.server.seen.append(self.path)
        self.directory = str(self.server.root)
        self.path = self.path[len(PREFIX)-1:]
        super().do_GET()

    def end_headers(self):
        asset = urlsplit(self.path).query.startswith('v=')
        self.send_header('Cache-Control', 'max-age=86400, immutable' if asset else 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


# Observe outstanding window timers. Worker counters are checked separately.
TRACK = """() => {
 const timers = window.trackedTimers = new Set();
 const later=window.setTimeout.bind(window), cancel=window.clearTimeout.bind(window);
 window.setTimeout=(fn,ms,...args)=>{
   const id=later(()=>{timers.delete(id);fn(...args)},ms);
   timers.add(id);return id;
 };
 window.clearTimeout=id=>{timers.delete(id);cancel(id)};
 const every=window.setInterval.bind(window), stop=window.clearInterval.bind(window);
 window.setInterval=(...args)=>{const id=every(...args);timers.add(id);return id;};
 window.clearInterval=id=>{timers.delete(id);stop(id)};
}"""


async def run(browser, args, server):
    url = f'http://127.0.0.1:{server.server_port}'+PREFIX
    failures = []
    context = await browser.new_context(locale='ja-JP', viewport={'width': 1360, 'height': 850})
    await context.add_init_script('('+TRACK+')()')
    page = await context.new_page()
    page.set_default_timeout(9000)
    page.on('pageerror', lambda error: failures.append(str(error)))
    page.on('console', lambda msg: failures.append(msg.text) if msg.type == 'error' else None)
    page.on('websocket', lambda ws: failures.append(ws.url))
    page.on('requestfailed', lambda req: failures.append([req.url, req.failure]))
    page.on('request', lambda req: failures.append(req.url) if not req.url.startswith(url) else None)

    def response(res):
        ext = Path(urlsplit(res.url).path).suffix
        mime = res.headers.get('content-type', '').split(';')[0]
        types = {'.js': ('text/javascript','application/javascript'), '.css': ('text/css',),
                 '.svg': ('image/svg+xml',), '.json': ('application/json',), '': ('text/html',)}
        if res.status != 200 or (ext in types and mime not in types[ext]):
            failures.append((res.url, res.status, mime))
    page.on('response', response)
    cdp = await context.new_cdp_session(page) if args.chromium else None

    async def app(version):
        await page.wait_for_selector('.feed-toolbar')
        info = await page.evaluate("""async () => {
          const url=document.querySelector('script[type=module]').src;
          const {app}=await import(url);
          window.localApp=app;
          const stats=await app.network.stats();
          return {version:new URL(url).search,connections:stats.relays.length,mode:stats.mode,
            owner:app.session.pubkey,connected:app.session.connected,
            relays:app.settings.value.relays,preconnect:app.settings.value.preconnectRelays};
        }""")
        assert info['version'] == '?v='+version and not info['connections'] and not info['preconnect'], info
        assert all(r.startswith('wss://') for r in info['relays']), info
        assert not info['connected'] and info['mode']=='shared-worker', info
        return info

    async def cycles():
        return await page.evaluate("""async () => {
            const app=window.localApp;
            for(let i=0;i<10;i++){
              for (const hash of ['#/notifications','#/settings','#/home','#/global']){
                const change=new Promise(done=>window.addEventListener('hashchange',done,{once:true}));
                location.hash=hash;await change;
                // Profile storage can finish after hashchange on a busy host.
                // Compare settled views, including the last toolbar of each run.
                const selector=hash==='#/settings'?'.settings-form':'.feed-toolbar';
                const until=performance.now()+8000;
                while(!document.querySelector(selector)){
                  if(performance.now()>until)throw Error('View did not load '+hash);
                  await new Promise(requestAnimationFrame);
                }
              }
            }
            await app.network.stats();
            return {pending:app.network.pending.size,events:app.repo.events.size,embeds:app.posts.embeds.jobs.size,
              replies:app.posts.reactionButtons.size, timers:trackedTimers.size,
              nodes:document.getElementsByTagName('*').length};
        }""")

    async def memory():
        if not cdp:
            return None
        await cdp.send('HeapProfiler.collectGarbage')
        return int((await cdp.send('Runtime.getHeapUsage'))['usedSize'])

    runs=[]
    for root in ([args.baseline] if args.baseline else [])+[args.site]:
        server.root = root.resolve()
        server.seen.clear()
        version = json.loads(((ROOT if root==args.site else root)/'package.json').read_text())['version']
        await page.goto(url+'#/global')
        state = await app(version)
        if not runs:
            assert state['owner'] is None
            # Enter a public fixture key only and create a draft through the real UI.
            await page.evaluate("(key)=>localStorage.setItem('mikeryan:v1:/mikeryan/:pubkey',key)",KEY)
            await page.reload()
            await app(version)
            await page.locator('.composer textarea:enabled').fill(DRAFT)
        else:
            assert state['owner']==KEY
        assert await page.locator('.composer textarea:enabled').input_value()==DRAFT
        await page.evaluate('document.fonts.ready.then(()=>true)')
        stats=await cycles()
        assert all(stats[k]==0 for k in ('pending','events','embeds','replies','timers')), stats
        first=await memory()
        again=await cycles()
        assert again==stats, (version,stats,again)
        second=await memory()
        seen=defaultdict(set)
        for item in server.seen:
            request=urlsplit(item)
            if request.path.endswith(('.js','.css','.svg')):
                seen[request.path.removeprefix(PREFIX)].add(request.query)
        if root!=args.site and version=='1.3.11':
            # This was the one unversioned icon on the previous branch.
            assert seen.pop('assets/icons/avatar.svg',{''})=={''}
        assert seen and all(v=={'v='+version} for v in seen.values()),seen
        modules={p.relative_to(root).as_posix() for p in (root/'js').rglob('*.js')}
        assert not modules-set(seen),modules-set(seen)
        runs.append(dict(version=version, modules=len(modules), after40=stats, heapBytes=[first,second]))
        if root!=args.site:
            # A second ordinary navigation on the same origin must hit the real
            # browser cache before we replace the deployed root.
            server.seen.clear()
            await page.goto(url+'?warm=1#/global')
            await app(version)
            assert not any('/js/app.js?' in req for req in server.seen), server.seen

    await page.locator('[data-view=me]').click()
    await page.wait_for_selector('.profile-tabs')
    assert page.url==url+'#/profile/'+KEY+'/posts',page.url
    await page.reload()
    await page.wait_for_selector('.profile-tabs')
    await page.locator('#back-button').click()
    await page.wait_for_selector('.composer textarea:enabled')
    assert page.url==url+'#/global',page.url
    await page.locator('[data-view=settings]').click()
    await page.wait_for_selector('.settings-form')
    settings = await page.locator('.settings-form').inner_text()
    assert version in settings and '公開鍵のみを使用中' in settings
    await page.locator('.skip-link').evaluate('(node)=>node.click()')
    assert await page.evaluate("document.activeElement.id==='main-content' && location.hash==='#/settings'")
    await page.locator('#compose-shortcut').click()
    await page.wait_for_selector('.composer textarea:focus')
    assert page.url==url+'#/home'
    area=page.locator('.composer textarea')
    assert await area.input_value()==DRAFT
    await area.evaluate("""area=>{
      area.dispatchEvent(new CompositionEvent('compositionstart'));
      area.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
      area.dispatchEvent(new CompositionEvent('compositionend',{data:'漢字'}));
    }""")
    assert await area.input_value()==DRAFT
    assert not await page.locator('.toast.error').count()
    await page.goto(url+'#/thread/'+'a'*64)
    await page.wait_for_selector('button:text-is("投稿を取得")')
    await page.reload()
    await page.wait_for_selector('button:text-is("投稿を取得")')
    assert await page.evaluate("""async()=>{
      const {app}=await import(document.querySelector('script[type=module]').src);
      return !(await app.network.stats()).relays.length && !app.session.connected;
    }""")
    await page.goto(url+'docs/')
    await page.wait_for_selector('main h1')
    assert version in await page.locator('h1').inner_text()
    assert not failures,failures
    print(json.dumps(dict(browser=browser.version,target=args.site.name or "root",cycles=80,runs=runs,errors=failures)))
    await context.close()


async def main(args):
    with ThreadingHTTPServer(('127.0.0.1',0),Static) as server:
        server.seen=[]
        Thread(target=server.serve_forever,daemon=True).start()
        try:
            async with async_playwright() as pw:
                if args.chromium:
                    browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'))
                else:
                    browser=await pw.firefox.launch()
                await run(browser,args,server)
                await browser.close()
        finally:
            server.shutdown()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site',type=Path,default=ROOT)
    parser.add_argument('--baseline',type=Path)
    parser.add_argument('--chromium',action='store_true')
    asyncio.run(main(parser.parse_args()))
