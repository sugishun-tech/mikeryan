# Development, tests and benchmarks

Work from the source root with Node.js 20 or later. Use a Node build with a native global `WebSocket` for the loopback suites, such as Node.js 24. The app and build have no npm dependencies. Run these checks from an isolated copy, since the build replaces `dist/`.

```sh
npm run check
npm test
npm run build
```

Use only public test keys, fixture signers, isolated browser profiles and simulated or loopback relays. Never import the fixture keys into a real account or wallet. Keep the deployed `default.json` and personal settings unchanged. Record commands, environment, results and missing coverage separately. See the [current release report](RELEASE.md) for what actually ran.

## Focused regressions

```sh
node --test tests/relay-refusals.test.js tests/publishing.test.js tests/feed-pagination.test.js tests/feed-boundaries.test.js tests/settings-batch.test.js tests/completeness.test.js tests/repository-regressions.test.js
node --test tests/reaction-replies.test.js tests/post-actions.test.js tests/media-duplicates.test.js tests/composer.test.js tests/router-history.test.js
node --test tests/cold-feed.test.js tests/profile-batching.test.js tests/down-view-speed.test.js
node --test tests/down-view-speed.test.js tests/render-page.test.js tests/feed-profiles.test.js tests/relay-refusals.test.js
node --test tests/down-view-speed.test.js tests/feed-boundaries.test.js
```

- Exercise CLOSED, OK and NOTICE refusals, unsupported kinds, authentication, cooldowns, total refusal, partial success and old outbox records. Include declined or changed signing requests, repeated clicks and account changes.
- Check fetched boundaries independently of scrolling, same-second caps, late arrivals, all-hidden pages, failed Latest, scrolls and authored inserts during pending reads. The feed control tests use production code with simulated layout.
- The post-action and media tests use limited DOM and event fixtures. Keep generic kind:7 publication and old post-like retries blocked while testing normal posting and incoming notifications.
- The reaction suite checks top-level notification eligibility, last e/p tags, target ownership, NIP-25 output, accepted hearts, repeated clicks, cross-tab exclusion, reloads, incomplete reads, storage failure, retrying the same signed event and account changes.

## Loopback and browser dependencies

For Python tests install only the needed dependencies in a separate environment. Loopback transport and feed tests need `websockets` and `cryptography`. Most browser suites also need Playwright and a browser. Some content tests use Pillow. The feed, preconnection and cold-read tests use Playwright’s Firefox build for their Firefox runs. The native ESR suite below runs separately.

```sh
python3 -m pip install playwright cryptography pillow "websockets>=15"
python3 -m playwright install firefox
npm run test:transport
npm run test:feed
```

`npm run test:transport` runs `python3 tests/transport_integration.py`. Three localhost WebSocket servers exercise native JSON transport and production signature verification. They withhold acknowledgments until all receive EVENT, testing parallel delivery. `npm run test:feed` uses one local relay, real verification, button operations and a fixed-height DOM fixture.

## Native Firefox ESR

Run this suite with the Debian Firefox ESR executable on PATH or supply its path via `--firefox`. It uses a temporary profile, WebDriver BiDi, a local static server, a loopback relay and a substituted `default.json`. It needs Python `websockets` 15 or later and `cryptography`, with no Playwright requirement. Build the site before testing `dist/`.

```sh
python3 tests/browser_esr.py --site . --width 360
python3 tests/browser_esr.py --site dist --width 360
python3 tests/browser_esr.py --site dist --width 1280 --delay-ms 150
```

The test compares raw and visible IDs, checks narrow layout, counts UTF-8 frame payloads, REQ/CLOSE pairs and sockets, and observes 1.5 seconds of idle traffic. Its timing measures DOM insertion and controls becoming ready, excluding final pixel painting.

## Browser layout and preconnection

```sh
python3 tests/browser_feed.py --firefox
python3 tests/browser_feed.py --firefox --legacy
python3 tests/browser_feed.py --firefox --legacy --narrow
python3 tests/browser_preconnect.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py --legacy
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py --legacy --narrow
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_preconnect.py --chromium
```

The ordinary feed suite checks position after a one-pixel scroll, while reading in the middle and with the newest post muted. `--legacy` uses a fresh profile with a legacy count of 80, site count of 30 and 80 new signed posts. It checks fetched, visible and hidden counts, every ID in order and absence of extra traffic on a local jump. `--narrow` repeats this at 360 × 740 with wrapping status text.

The preconnection suite delays the handshake by 500 ms, changes preferences in the UI and reloads. It checks pre-click traffic, reuse of one connection, fetched IDs, visibility and ordinary pacing with acceleration off.

## Additional browser suites

Set `CHROMIUM_PATH` to the local Chromium executable. Run from the source root.

```sh
export CHROMIUM_PATH=/usr/bin/chromium
npm run test:browser
npm run test:browser:completeness
npm run test:browser:relationships
npm run test:browser:audit
npm run test:browser:content
npm run test:browser:feed
python3 tests/browser_navigation.py
python3 tests/browser_smoke.py
python3 tests/browser_profile.py
python3 tests/browser_reaction_replies.py
python3 tests/browser_offline.py
```

The npm commands above invoke `browser_persistence.py`, `browser_completeness.py`, `browser_relationships.py`, `browser_audit.py`, `browser_content.py` and `browser_feed.py` in `tests/`. `browser_offline.py` also supplies fixtures for other suites. Its standalone scenario uses manual reads and a fixture signer to check profile and follow actions.

The content suite checks images, YouTube, X, Nostr references, reposts, quotes, repeated URLs, depth two, one slot per post, failure links, cleanup and mobile width. It runs browser DOM and modules with adapters for transport, storage, history, the extension, SHA, images and frame notifications. A successful run cannot establish live playback or production CSP behavior. The reaction browser suite covers eligibility, delivery state, reloads and pending sends across two tabs using Web Locks, local sockets and a fixture signer.

Some suites write results and screenshots under `tests/output/`. Keep that directory out of commits and distribution. Syntax checks, blocked launches and old reports count separately from successful browser runs.

## Static hosting and upgrades

After building, serve both roots in turn under the same loopback path with the included test. Supply the earlier source checkout as `BASE`. These tests use a separate temporary profile for each run.

```sh
BASE=/path/to/1.3.11/mikeryan
python3 tests/browser_pages.py --baseline "$BASE" --site .
python3 tests/browser_pages.py --baseline "$BASE" --site dist
python3 tests/browser_pages.py --baseline "$BASE" --site dist --chromium
```

The test warms the previous version's cache, switches the files on the server, checks module and asset URLs, restores a public fixture key and draft, and exercises keyboard focus, composition events, history, deep links and reloads. It also samples idle state after 40 and 80 route changes. Only Chromium provides the post-GC heap samples used here.

## Reproducible comparisons

Point `BASE` at an untouched earlier **source** tree containing `package.json`. Use explicit output paths to preserve the tracked historical evidence. For a current-only run omit `--baseline` and its argument, and skip the profile-repair comparison which requires both versions. Keep hardware, fixtures and settings fixed, and compare IDs, counts and ordering before interpreting time differences.

```sh
BASE=/path/to/1.3.11/mikeryan
OUT=$(mktemp -d)
npm run benchmark:cold -- --baseline "$BASE" --samples 3 --jobs 1 --output "$OUT/cold.json"
npm run benchmark:timeline -- --baseline "$BASE" --peers 1 --samples 5 --output "$OUT/timeline.json"
npm run benchmark:timeline -- --baseline "$BASE" --peers 2 --samples 5 --output "$OUT/pair.json"
npm run benchmark:feed -- --baseline "$BASE" --output "$OUT/feed.json"
npm run benchmark:down -- --baseline "$BASE" --output "$OUT/down.json"
npm run benchmark:down-view -- --baseline "$BASE" --samples 5 --output "$OUT/down-view.json"
npm run benchmark:transport -- --baseline "$BASE" --output "$OUT/transport.json"
npm run benchmark:verification -- --baseline "$BASE" --output "$OUT/verification.json"
node scripts/benchmark-profile-repair.mjs --baseline "$BASE" --output "$OUT/profile-repair.json"
node scripts/benchmark.mjs --output /tmp/mikeryan-traffic.json
node scripts/benchmark-persistence.mjs --output /tmp/mikeryan-persistence.json
```

- **Cold and warm reads.** A new loopback relay per tab isolates connection state. Separate tabs in a browser context exercise empty and persisted profiles. The test checks for no initial connection or request, then measures Down → Down and Latest → Down. It distinguishes first visible row in the DOM, all expected rows inserted and controls enabled. A public fixture key simulates a restored account.
- **Timeline.** The same 30 signed events exercise Up, Down and Latest against one or two simulated relays. The benchmark records first row, all 30, controls ready and verification saved. It checks final IDs, order and button state per trial. Use an odd `--samples` count from 1 to 99.
- **Feed and Down.** Compare page counts, relay queries and event IDs. Down-view separates first insertion from completion of 30 rows with ordinary app defaults, NIP-05 disabled, a mock relay and a simplified DOM. Separate controlled tests cover delayed NIP-05, concurrent reads, mutes and navigation.
- **Transport and verification.** A 150 ms fixture timeout leaves production timeouts intact. The duplicate-frame comparison uses the same baseline verification function for both clients. The verification benchmark rechecks all 220 events per run and reports the median of seven. These measurements exclude public network latency and browser rendering.
- **Profile repair.** The script compares repair plans on empty, complete, repeated and mixed-kind responses before timing warm calls with all authors present. It excludes transport, signature checks and rendering.
- **Traffic and persistence.** Ordinary feeds skip outgoing-like synchronization. Notification reads reconcile prior likes on eligible reactions, then check a single target across configured relays before a new send. Count these separately from profile and post requests. The old persistence comparison assumes a baseline that still reads outgoing likes. [Historical traffic figures](TRAFFIC.md) include different features and apply only to the versions stated.
