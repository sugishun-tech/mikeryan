# Test results · mikeryan 1.1.1

Run on 2026-09-24. The tests excluded public relays and real accounts.

| Check | Result |
| --- | --- |
| Node unit tests | 80 passed, 0 failures or skips |
| Native ES modules, reading position and profile refresh | 27 UI checks passed |
| Profile editing with the native DOM | 14 regression checks passed |
| Other offline UI regressions | 24 checks passed |
| JS syntax, relative references and public entry point | 29 modules checked |
| Static build | Verified with npm run build |
| Traffic comparison between 1.1.0 and 1.1.1 | Identical signed events in both runs. See TRAFFIC.md |

The 65 Chromium checks included widths of 1440px, 390px and 320px. Fixtures used a public test key pair. No real account operations or public posts occurred.

## Focus areas

Tests covered 30 unknown profiles in one filter sharing a REQ with page likes, reuse of known authors on the next page, 20 known and 10 unknown authors, returning from another view, and coalescing matching in-flight profile queries. Ordinary post filters and filters with time or tag constraints retain their semantics.

Cases included silent per-relay caps, stale versions mixed with current ones, empty EOSE, missing profiles, rate limits during recovery, failed confirmation across relays, invalid profile JSON, completions during logout and changes to read relays. Targeted recovery found newer profiles even when another relay supplied an older one. It did not refetch likes or multiply retries after refusal.

Manual refresh bypasses session memory. Clicking the browser button requested updated profile data once and changed the display name. Profile edits and follow changes still fetch fresh data first and stop writes on errors.

Regression tests covered three buttons with 30 items each, visible top and bottom boundaries, the nearest newer posts, reading position, mobile tracking, and hidden legacy buttons and right-hand traffic panel. Scrolling alone fetches no posts.

## Storage and refetching

Only valid profiles are reused in tab memory. Cases covered reloads, other tabs, logout, account and read-relay changes, and explicit refresh. Posts, pages, queries, profiles, likes and NIP-05 documents never enter persistent storage. Completed requests for posts or page likes lead to fresh REQs on the next fetch. Public keys, settings, drafts, pending deliveries and relay pauses have separate persistence rules.

## Interpreting the measurements

Unmodified 1.1.0 and this release used the same simulated relays. For five signed-in actions with 30 authors and two relays, REQs fell from 30 to 20, outgoing JSON from 53,354 to 27,682 bytes, and incoming JSON from 423,672 to 318,512 bytes. These client-side counts say nothing about live mynostr traffic or relay CPU usage. TRAFFIC.md describes the conditions and cases requiring more requests.

## Limits

The native module UI tests used Blob URLs and adapters for transport, storage, navigation and hashing. Broader regressions converted modules to strict closures and shortened waits in tests only. Profile editing used real DOM buttons with substitute data services. Node traffic measurements used production ID and signature verification.

The HTTP, WebSocket and SharedWorker test `browser_smoke.py` could not complete because the browser blocked localhost navigation with `net::ERR_BLOCKED_BY_ADMINISTRATOR`. It is excluded from the pass count.

Firefox, a real NIP-07 extension, native browser storage, cross-tab SharedWorker sharing, public relay acceptance and production GitHub Pages deployment were unverified.

## Files

The run included `unit-tests.tap`, `navigation-results.json`, `profile-editor-results.json`, `offline-browser-results.json` and `traffic-results.json`. The release described its procedure in TESTING.md.
