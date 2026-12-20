# Test results · mikeryan 1.3.0

Run on 2026-09-30 using the distributed 1.3.0 source derived from 1.2.3 in the supplied p.zip. The environment used Node 22.16.0, Python 3.13.5 and Chromium 144.0.7559.96.

## Test results

| Test | Result |
| --- | --- |
| npm run check | Syntax and relative imports for 39 modules, entry assets and CSP declarations passed |
| npm test | **281 passed, 0 failed, 0 skipped, 0 cancelled** |
| New content.test.js | 70 included in the 281 above |
| Persistence and existing UI behavior | 65 passed |
| Missing posts and list entries | 34 passed |
| Relationships and mutual follows | 30 passed |
| Delays, failures and actions across views | 47 passed |
| New content and embed UI checks | **99 passed** |
| All Chromium UI suites | **275 passed, no uncaught JavaScript errors in the parent page** |
| Localhost WebSockets | **9 passed** |
| npm run build | Static build, entry point and embed asset placement passed |
| Live external display and production CSP enforcement | **Untested and excluded from passes** |

## New coverage

NIP-21 checks covered decoding five forms, links, cards, failed retrieval, multiple references and depth. They verified kind/author/d matching and newest version for naddr, additional nevent constraints, sharing IDs with note and no connections to unknown relay hints.

kind:6 / kind:16 tests covered signed original JSON, empty, malformed or forged JSON, tag-based retrieval, missing originals, repeated reposts, cycles and distinguishing q quotes from replies. Embedded JSON alone never established trust.

Image checks covered JPEG/PNG/WebP/GIF and other formats, queries, extensionless NIP-92 images, alt and dim, the one-image limit, plain link retention, error, lazy loading, offscreen content, duplicate retrieval and 320/390px widths.

Production x-frame.js ran in a real opaque-origin sandbox without access to the parent DOM or NIP-07. Simulated X widgets covered success, refusal, empty output, script errors, timeouts, forged senders or tokens, height caps and minimum width.

YouTube checks covered URL recognition, iframe attributes, plain links, ready signals, retrieval errors, timeouts, forged senders and origins, CSP violation events, errors after readiness and manual close. Simulated provider messages left live handshake compatibility and playback unverified.

Mixed media shared one slot, nested media stayed collapsed and malformed neighboring posts left healthy cards intact. Tests also covered replacing links in batches of 128 in long posts, releasing resources on navigation and keeping posts and media out of persistent storage.

## Adapters and exclusions

UI tests used the real DOM and native ES modules with adapters for relays, storage, URL history, NIP-07 and SHA handling. External images, X widgets and YouTube messages used fixtures. CSP checks covered static declarations and injected violation events only. URL restrictions prevented public navigation or playback and HTTP enforcement remained untested.

YouTube's postMessage format differs from the published IFrame JavaScript API. Live compatibility remains unknown. If messages change or fail, a timeout restores the link. X restrictions from CSP, login, geography, ad blockers and third-party cookies remain untested, as do production integration with public relays, real extensions, native IndexedDB/SharedWorker and cross-tab locks, other browsers and extended use.

The nine localhost checks connected Node's native WebSocket and production transport and verification to a real local Python relay. They excluded public relays and browser WebSockets.

## Files

[281 Node](./unit-tests.tap) · [70 new](./content-tests.tap) · [65 persistence](./persistence-browser-results.json) · [34 completeness](./completeness-browser-results.json) · [30 relationships](./relationships-browser-results.json) · [47 cross-feature](./audit-browser-results.json) · [99 embed](./content-browser-results.json) · [9 transport](./transport-results.json) · [Procedure](./TESTING.md)

The [1.2.3 archive](../1.2.3/TEST_RESULTS.md) retains earlier results and raw logs. Previous failure comparisons and node-coverage.tap only describe those runs. Neither 100% coverage nor the absence of undiscovered defects is claimed.

default.json, js/feed/moderation.js, settings and storage formats were unchanged. Tests explicitly adjusted relevant settings for display while retaining the default https/nostr mutes in production. New embed CSS means the earlier report of byte-identical CSS no longer applies to 1.3.0.
