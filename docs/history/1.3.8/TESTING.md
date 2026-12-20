# Test procedure · 1.3.8

## Running the tests

Requires Node.js 20 or later and no npm dependencies.

```sh
npm run check
npm test
npm run build
```

See [results](./TEST_RESULTS.md) for the actual environment, pass counts and scope. Results apply to their recorded version only.

To run just the main regression tests, use the following command.

```sh
node --test tests/relay-refusals.test.js tests/publishing.test.js tests/feed-pagination.test.js tests/feed-boundaries.test.js tests/settings-batch.test.js tests/completeness.test.js tests/repository-regressions.test.js
```

Refusal cases cover CLOSED, OK and NOTICE, unsupported kinds, authentication restrictions, rate limits, total rejection, another relay accepting and existing pending deliveries. Up and Down tests cover consecutive clicks, manual scrolling, scrolling during requests, failed Latest fetches, silent caps within one second and races with local posts. `feed-pagination.test.js` exercises application control logic. Browser pixel positions require separate measurements.

`npm run test:transport` starts three localhost relays. It uses native WebSocket, production signature verification and actual JSON frames. Holding ACKs until every destination receives EVENT tests parallel delivery. No public relays or real accounts participate. Python needs `websockets` and `cryptography`.

`media-duplicates.test.js` and `post-actions.test.js` run production renderers with limited DOM and event fixtures. Real layout and networking need separate browser tests. The actual Social and Repository classes also check refusal of kind:7 through generic sending, continued normal posting and fetching incoming notifications.

`reaction-replies.test.js` covers notification responses. It checks buttons only on incoming kind:7, final e/p tags and ownership, outgoing NIP-25 tags, red sent indicators, duplicate suppression on repeated clicks, across tabs and on reload, blocking sends after failed storage or incomplete reconciliation, retries of the identical signed event only, and account switches. Public signed fixtures and simulated relays keep likes off public relays.

`npm run test:feed` connects to one local relay and exercises real signature verification and feed button actions with a fixed-height test DOM. Use `npm run test:browser:feed` for an actual browser and layout.

## Browser checks

Requires Playwright, cryptography, Pillow and Chromium.

```sh
python3 -m pip install playwright cryptography pillow
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_content.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_reaction_replies.py
MIKERYAN_TEST_FAST=1 CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_persistence.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_audit.py
```

`browser_content.py` checks images, YouTube, X, Nostr references, reposts, quotes, the same URL across posts, maximum depth 2, one slot per post, fallback links, cleanup and mobile widths. It uses the real DOM and native ES modules with explicit adapters for networking, storage, history, the signing extension, SHA, image retrieval and external frame notifications. Live playback and CSP enforcement remain unverified.

`browser_reaction_replies.py` uses local fixtures to verify notification heart eligibility, sent state, reload and pending delivery controls. It excludes real accounts and public relays.

On supported systems, results and screenshots go to `tests/output/`. Failed starts and syntax-only checks never count as browser passes.

## Other included suites

```sh
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_completeness.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_relationships.py
python3 tests/transport_integration.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_smoke.py
```

Record which suites ran. `browser_offline.py` and `browser_navigation.py` supply test helpers. Their old standalone entry points and that of `browser_profile.py` target earlier automatic fetching. Exclude obsolete behavior from this release's pass count.

Never use public test keys with real accounts or wallets. Tests must preserve the distributed `default.json` and user settings.

## Down (「下」) timing and coverage

```sh
node --test tests/down-view-speed.test.js tests/feed-boundaries.test.js
npm run benchmark:down -- --baseline /path/to/1.3.7/mikeryan --output docs/down-benchmark-results.json
npm run benchmark:down-view -- --baseline /path/to/1.3.7/mikeryan --samples 5 --output docs/down-view-benchmark-results.json
```

Specify the previous ZIP's extracted directory. The first benchmark checks relay query counts and retrieved IDs. The next measures time to the first added row and to all 30 rows with identical signed posts. Tests use default pacing, an in-memory relay, NIP-05 disabled and a minimal DOM. They exclude public relay response and screen painting. Separate tests control response completion to check NIP-05 delays and fetches, mutes and navigation during those delays.

## Transport benchmarks

```sh
node scripts/benchmark.mjs --output /tmp/mikeryan-traffic.json
node scripts/benchmark-persistence.mjs --output /tmp/mikeryan-persistence.json
node scripts/benchmark-feed.mjs --baseline /path/to/original/mikeryan
node scripts/benchmark-transport.mjs --baseline /path/to/original/mikeryan
node scripts/benchmark-verification.mjs --baseline /path/to/original/mikeryan
```

The feed comparison checks fetch counts, relay queries and ID equality. The final two benchmarks compare identical signed public fixtures against a separately extracted 1.3.6. Omit the baseline to measure this release alone. The transport test uses a 150ms timeout without changing production settings. The duplicate-frame test gives both versions the same original verification function to isolate gains from signature computation. The verification benchmark rechecks all 220 events every run and records the median of seven runs. These figures exclude public network speed and total page display time.

Ordinary feeds add no queries for like synchronization. Explicit notification fetches reconcile existing likes for eligible responses. Before sending, the app rechecks one target across all configured relays. Count these requests separately from profile decoration and ordinary feed REQs. Comparisons against an external `--baseline` include added and removed features. TRAFFIC.md and earlier traffic JSON describe previous releases only.
