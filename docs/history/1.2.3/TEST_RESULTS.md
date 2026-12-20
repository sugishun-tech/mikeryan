# Test results · mikeryan 1.2.3

Run on 2026-09-29 against the distributed 1.2.3 source and the supplied `mikeryan-1.2.2-fixed.zip`. The user-reported relay selection discrepancy is separate from the failures reproduced by fault injection below.

## Results

| Test | Outcome |
| --- | --- |
| `npm run check` | Passed syntax and relative imports for 35 modules, entry assets, CSP declarations and required files |
| `npm test` | **211 passed, 0 failed, 0 skipped, 0 cancelled** |
| Persistence and existing UI behavior | 65 passed |
| Missing posts and list entries | 34 passed |
| Relationships and mutual follows | 30 passed |
| Additional delays, faults and UI actions across features | 47 passed |
| All Chromium UI suites | **176 passed with no uncaught JavaScript errors** |
| Localhost WebSocket transport | **9 passed** |
| `npm run build` | Static build and output file checks passed |
| Native browser HTTP, IndexedDB and SharedWorker | **Unpassed. URL restrictions blocked startup. Excluded from totals.** |

Node 22.16.0, Python 3.13.5 and Chromium 144.0.7559.96 with no npm dependencies. Python used Playwright for UI tests, cryptography for signed fixtures and websockets for localhost transport.

## Regressions confirmed on the prior release

The 47 new tests in `audit.test.js` (36), `network-client.test.js` (6) and `router-history.test.js` (5) produced **39 failures and 8 passes** on 1.2.2. All passed on 1.2.3. See the [older Node log](./audit-before.tap). Tests used no public relay connections or real signing extensions.

Additional UI checks yielded **14 failures and 32 passes** on 1.2.2 and **47 passes** on 1.2.3. The older version could not open the new account editor, so the first-save check was unreachable and counted as neither passed nor skipped. Compare [before](./audit-browser-before.json) and [after](./audit-browser-results.json).

Several of the 39 and 14 failures cover the same problem with different inputs or assertions. The counts do not imply 53 independent defects. All 162 existing Node and 129 existing UI checks already passed on 1.2.2 and missed these issues.

## Coverage by area

| Area | Checks and main entry points |
| --- | --- |
| Login and signing | Pending login, logout, same-key login, payload changes in the signing queue, account switches during verification and before writes. `audit.test.js` |
| Posts, delivery and drafts | Concurrent partial deliveries, transport exceptions, retry races for one event, denied signing, typing the next draft during delivery and late completion on another account's screen. `audit.test.js` / `browser_audit.py` |
| Current lists and profiles | Retaining newer received state, unknown tags and unedited fields, rejecting invalid JSON, first profile creation and unchanged saves. `audit.test.js` / `relay-editor.test.js` / `browser_audit.py` |
| Storage faults | Concurrent outbox updates, simulated deletion by another tab, stale disk values at quota exhaustion, temporary profile retention and denied writes of migrated settings. `audit.test.js` / `profile-cache.test.js` |
| Post and notification boundaries | Same-second events, multiple relays, authors and filters, caps, partial responses, cursor retention, duplicates, Up, Down and Latest. `pagination.test.js` / `completeness.test.js` / `pagination-properties.test.js` |
| Following, followers, mutes and mutual follows | Chunked display of 65 people, separate primary and auxiliary data, signed removal vs unknown status, reverse lookup gaps, multiple relays, refresh and explicit retry after all routes fail. `relationships.test.js` and three UI suites |
| Threads and view lifetime | Stale post ID batches, failure vs absence, retaining text and reply drafts on parent lookup failure, links, Back, Forward and reload. `audit.test.js` / `router-history.test.js` / `browser_audit.py` |
| Transport failures | Old socket closure, invalid signatures, EOSE, pacing, pauses, SharedWorker send failures, shutdowns, malformed responses and manual fallback. `network.test.js` / `network-client.test.js` / `audit.test.js` |
| Display and settings | Invalid settings JSON rejection, normal operation afterward, untrusted HTML as text, 320/390/768px, silent scrolling and three buttons with up to 30 items. UI suites |

Generated pagination exercised **both directions with 100 fixed seeds each**. It checked dense same-second groups, multiple authors, no gaps or duplicates, termination, the 30-item cap and the nearest newer posts. These 200 iterations belong to two of the 211 Node tests. They provide no formal proof for arbitrary relay behavior.

## Real transport and adapters

`transport_integration.py` uses **Node's native WebSocket** against a temporary localhost Python relay with production RelayPool, RelayConnection and cryptographic verification. Checks covered fragmented frames, duplicates, EOSE/CLOSE, post OK, NIP-42, actual disconnection before EOSE and no automatic reconnection. The signing keys were public fixtures. [Transport results](./transport-results.json) exclude browsers and public relays.

The 176 Chromium checks used the real DOM and native ES modules with adapters for WebSocket, localStorage, URL history, NIP-07 and SHA calculations. Signed fixtures passed through production verification. Persistence used `MIKERYAN_TEST_FAST=1` and other UI tests also disabled simulated request delays. Separate Node tests checked unchanged production queue intervals and limits.

SharedWorker fault injection used a Node MessagePort substitute and IndexedDB used a minimal API fixture. Integration of native shared workers, storage permissions and cross-tab Web Locks remained unverified. History used an API adapter, leaving native history integration untested.

On 1.2.3, `Page.goto` returned `net::ERR_BLOCKED_BY_ADMINISTRATOR` in `browser_smoke.py`, preventing local HTTP navigation. The test respected the restriction and remained unpassed. See the [failure log](./native-browser.log). Only the static CSP declaration was checked. Enforcement over HTTP remained unverified.

## Raw logs and reproduction

- [All 211 Node checks](./unit-tests.tap)
- [65 persistence checks](./persistence-browser-results.json)
- [34 completeness regressions](./completeness-browser-results.json)
- [30 relationship checks](./relationships-browser-results.json)
- [47 additional UI checks](./audit-browser-results.json)
- [9 localhost transport checks](./transport-results.json)
- [Procedure](./TESTING.md)

All 211 tests also passed with Node's `--experimental-test-coverage`. The [raw output](./node-coverage.tap) includes modules with URL queries and omits unloaded UI modules and Chromium runs. It provides no basis for claiming 100% coverage or freedom from undiscovered defects.

`default.json`, `js/feed/moderation.js` and three CSS files match 1.2.2 byte for byte. The SHA-256 of `default.json` is `7ae5593ca4698c5bc23ce2ef41942c2361e5a7d04b5aa54a058f9441e51fd14f`. Settings, destinations and the read relay count remained unchanged.

Untested areas include public relay retention, indexing and authentication, real NIP-07 extensions and accounts, production GitHub Pages, other browsers, physical devices and prolonged use. Access to all Nostr data remains uncertain.

Only the root `CHANGELOG.md` holds release history. `relationships-before.tap` records 1.2.1 tests and `TRAFFIC.md` / `persistence-traffic-results.json` compare 1.1.1 with 1.2.0. This run excludes those earlier results and savings.
