# Test procedure · 1.3.0

## Node, static checks and build

Requires Node.js 20 or later and no npm dependencies. This run used Node 22.16.0.

```sh
npm run check
npm test
npm run build
# Only the prior release's 47 fault injection and history regressions
node --test tests/audit.test.js tests/network-client.test.js tests/router-history.test.js
# 100 generated pagination cases in each direction
node --test tests/pagination-properties.test.js
# Native Node coverage excludes UI and real browser integration coverage
node --test --experimental-test-coverage --test-coverage-include='js/**' tests/*.test.js
```

The 281 tests combine 211 from 1.2.3 and 70 new content and embedded reference tests. See [results](./TEST_RESULTS.md) for scope and failures on older versions. Count only passes.

## Chromium UI tests

```sh
python3 -m pip install playwright cryptography websockets pillow
MIKERYAN_TEST_FAST=1 CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_persistence.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_completeness.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_relationships.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_audit.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_content.py
```

The suites run 65, 34, 30, 47 and 99 checks respectively, totaling 275. JSON results go to `tests/output/`. Set the Chromium path for your environment.

The suites use the real DOM and native ES modules with adapters for networking, persistence, history, the signing extension and SHA calculations. They use no real private keys and make no public posts. The persistence suite disables simulated request delays through an environment variable. The other four use the loader. Separate Node tests check production pacing.

`browser_offline.py` and `browser_navigation.py` supply harness functions. Their old standalone entry points and that of `browser_profile.py` target earlier automatic fetching. These runs exclude them from the pass counts for this release.

## Localhost test with real WebSockets

Requires native WebSocket in Node 22 or later and Python websockets.

```sh
python3 tests/transport_integration.py
```

This starts a temporary relay on a free port at 127.0.0.1 and exchanges only fixtures signed with public test keys. Nine results go to `tests/output/transport-results.json`. The run stops the server and deletes temporary signed files on exit. It excludes public relays, real extensions and browsers.

## Native browser integration

```sh
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_smoke.py
```

The script exercises HTTP, WebSocket, IndexedDB, URLs and SharedWorker using public test fixtures for NIP-05 and NIP-07. Administrative URL restrictions blocked startup in this environment. Neither the 275 nor the 9 passes above include it.

In a regular deployment, separately check extension permissions, CSP/CORS, storage quotas, cross-tab connections, Back and Forward, public relay authentication and result caps. Verify that a manually fetched profile name survives reload, no REQ occurs before a fetch click and only kind:0 data persists in the fetched-data store.

## Historical traffic comparison

```sh
# Keep new measurements separate from earlier records
node scripts/benchmark-persistence.mjs --output /tmp/traffic.json
# Only with a separate copy of the original 1.1.1 source
node scripts/benchmark-persistence.mjs --baseline /path/to/1.1.1/mikeryan --output /tmp/traffic.json
```

The bundled TRAFFIC.md and JSON record 1.2.0. Their savings do not generalize to this run. Set a different `--output` to keep `npm run benchmark` from overwriting the historical JSON at its default path.

All fixture keys are public and for testing only. Never use them for accounts or wallets.


## New content and embed tests

```sh
node --test tests/content.test.js
npm run test:browser:content
# To regenerate fixtures with public test keys
python3 tests/fixture_content.py
```

Browser tests use the real DOM, ES modules and an opaque-origin X sandbox. A tiny PNG substitutes for remote images. X widgets.createTweet and YouTube notifications are simulated. Cases include image error, X rejection, empty results, script failure and timeouts, early and late YouTube errors, CSP violation notifications, timeouts and forged messages, slot and depth limits, mixed and broken content, duplicates, mobile layouts and cleanup. Injecting CSP violations leaves actual enforcement unverified. Only test image generation requires Pillow.

For deployed-site checks, put each link type first among eligible candidates in separate posts. Check public, deleted and private posts, videos that forbid embedding and unreachable images. Simulated passes in an offline environment give no assurance of live rendering.
