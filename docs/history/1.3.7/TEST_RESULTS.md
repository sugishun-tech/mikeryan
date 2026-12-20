# Test results for 舞久雷庵 1.3.7

2026-12-12. The comparison used the supplied 1.3.6, Node.js v24.24.0 and Python 3.12.16.

## Test results

| Area | Result |
| --- | --- |
| All Node tests | 483 passed, 0 failed, 0 skipped |
| All baseline tests | 460 passed |
| Syntax, relative references, entry assets and CSP | 43 modules passed |
| Signed posts from a local relay | 16 feed actions passed, 16 client CLOSE and 1 relay CLOSED |
| Transport with three local relays | 20 passed |
| Static site | Generated with `npm run build` |

Tests that previously required resetting to a viewport edge, always requesting 30 posts or suppressing rechecks of empty intervals changed with the specification. New tests compared actual IDs in order.

- Cases covered combinations of new, older and latest reads, fully hidden pages, a hidden bottom edge, late same-second events, scrolling, posting during loading, relay refusals and mid-fetch failures.
- Eighty generated datasets exercised both directions to exhaustion with page sizes of 1, 2, 3, 5, 10, 30, 100 and 200, multiple relays, duplicates and same-second clusters. Another 800 datasets on one or two simulated relays without caps ran up to 15 pages each. Across 8,100 Up actions there were zero ID mismatches, duplicates or short counts.
- When a relay kept returning only the first events in one second, no unchecked interval was skipped. Tests covered manual retrieval after removing that cap and no gap in Down after a backward clock change.
- Checks also covered visibility rules for public keys, names and text, reply previews, JSON storage and migration. In a simulated 10,000-row list, at most 16 position reads identified the current card.

## One Up (「上」) action

One simulated relay returned newest first with a configured size of 30. Counts cover post REQs only. Inclusive boundaries, searches and recovery can return the same post more than once. The configured size counts unique additions including hidden posts.

| Distribution of new posts | Old REQs | Old additions | New REQs | New additions |
| --- | ---: | ---: | ---: | ---: |
| 1 post | 1 | 1 | 1 | 1 |
| 1 per second, 30 total | 5 | 0 | 1 | 30 |
| 1 per second, 200 total | 3 | 28 | 2 | 30 |
| 1 after a long gap | 6 | 0 | 1 | 1 |
| 29, then a long gap and 100 more | 1 | 29 | 4 | 30 |
| 100 within one second | 6 | 0 | 2 | 30 |

Every new-version ID set matched the nearest posts to the anchor. A gap after 29 posts required more queries to confirm the thirtieth. This table excludes profile fetches, signature verification and actual network delays.

## BIP-340 signatures and event IDs

Each version verified all 220 signed events seven times, alternating execution order. Median time fell from 375.68 ms to 167.73 ms, a 55.35% reduction. This excludes real relay responses, browser rendering and external NIP-05 requests. Tests covered 19 official BIP-340 vectors, modified signatures and public key and scalar boundaries. No independent cryptographic audit took place.

## Limitations

- [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) time filters use integer seconds. The client never invents milliseconds to infer posting order. It rechecks the newest and oldest seconds without continuously monitoring interior timestamps for late events.
- Silent limits, missing storage, deletion, refusal and omitted events can all prevent complete retrieval. Ambiguous boundaries and search limits trigger warnings. Only confirmed items count then. Repeat the manual action in the same direction to continue. Latest (「最新」) replaces the list.
- Feed tests used real WebSocket transport and signature verification with a simulated DOM and card heights. Chromium was missing and another browser environment could not connect to the local target. Actual layout and positions, public relays, real accounts and signing extensions remained unverified. No external posts were made.

[Procedure](./TESTING.md) · [All tests](./unit-tests.tap) · [Feed actions](./feed-loopback-results.txt) · [Local transport](./transport-results.json) · [REQ comparison](./feed-benchmark-results.json) · [Verification timings](./verification-benchmark-results.json)
