# Tests · 1.3.11

Current results and limits: [TEST_RESULTS.md](../docs/TEST_RESULTS.md).
Commands and fixtures: [TESTING.md](../docs/TESTING.md).

```sh
npm run check
npm test
npm run build
node --test tests/reaction-replies.test.js
npm run test:transport
npm run test:feed
python3 tests/browser_feed.py --firefox
python3 tests/browser_feed.py --firefox --legacy
python3 tests/browser_feed.py --firefox --legacy --narrow
python3 tests/browser_preconnect.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_preconnect.py --chromium
npm run benchmark:cold -- --baseline /path/to/1.3.10/mikeryan --samples 3 --jobs 1
npm run benchmark:timeline -- --baseline /path/to/1.3.10/mikeryan --peers 2 --samples 5
npm run benchmark:feed -- --baseline /path/to/original/mikeryan
npm run benchmark:down -- --baseline /path/to/1.3.7/mikeryan
npm run benchmark:down-view -- --baseline /path/to/1.3.7/mikeryan --samples 5
```

The 1.3.11 regressions include relay refusal completion without retry, parallel
publication to all explicitly configured destinations, up/down by fetched timestamps, including muted posts,
late arrivals, adjustable page sizes, same-second tie ordering, same-second cap safety, scroll/read races, authored inserts during
pending reads, and profile persistence recovery. The native transport suite
uses three actual localhost WebSocket servers and public test keys.

Use `scripts/benchmark-transport.mjs` and `scripts/benchmark-verification.mjs`
with `--baseline /path/to/original/mikeryan` to reproduce the 1.3.6
comparison. No post/query cache is installed by either benchmark.

Run the production-module tests for notification-only reaction replies alongside
the existing post actions, media, account, storage and transport regressions.
Check target ownership and NIP-25 tags, already-liked state, repeated clicks,
cross-tab exclusion, reload persistence, incomplete reads, failed persistence,
same-event retries and account changes. Generic reaction sending and legacy
post-like retries must remain blocked. Component tests use a deliberately narrow
DOM/event fixture; they do not establish browser layout or live-provider behavior.

```sh
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_content.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_reaction_replies.py
```

Record only tests actually executed in TEST_RESULTS.md. A failed browser launch
is not a browser pass; old reports remain historical. All keys and signed events
are public test fixtures. Do not use real accounts, publish to public relays or
use fixture accounts for real posts or wallets.
