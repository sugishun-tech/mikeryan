# Traffic measurements for mikeryan 1.2.0

See [the current release report](RELEASE.md) for current measurements. The original JSON and historical reports are in the source archive. Run the commands below with the archived client versions, since newer versions changed reaction handling.
This report and `persistence-traffic-results.json` compare the supplied, unchanged **1.1.1** with **1.2.0**. The figures cover neither the original mynostr client nor the actual load on public relays. Starting with 1.2.1, boundary checks, split filters and follow-up queries for missing authors can increase REQ counts.

## Method

Both versions made five explicit reads of the same 30 signed posts by 30 authors from two simulated WebSocket relays. For a signed-in reader, the dataset included one positive kind:7 reaction by that user per post. Both relays returned the same complete data. The production Repository → RelayPool → RelayConnection path checked event IDs and BIP-340 signatures. The byte counts measure serialized UTF-8 JSON for outgoing REQ/CLOSE and incoming EVENT/EOSE messages, including subscription IDs.

In the restart scenario each operation created a fresh Repository, ProfileCache and RelayPool. Only the string storage adapter backed by the same disk file carried over. Version 1.1.1 lost its in-memory profiles at each restart. Version 1.2.0 read the saved values. This simulation did not measure browser restarts or native IndexedDB.

## Five reads across restarts, totals for both relays

| Account | Measure | 1.1.1 | 1.2.0 | Reduction |
| --- | --- | ---: | ---: | ---: |
| Signed in | REQ | 20 | 20 | 0.00% |
| Signed in | Sent JSON bytes | 42,640 | 26,264 | 38.41% |
| Signed in | Received JSON bytes | 423,170 | 308,930 | 27.00% |
| Signed in | Received events | 900 | 660 | 26.67% |
| Signed in | Author occurrences in kind:0 filters across relays | 300 | 60 | 80.00% |
| Anonymous | REQ | 20 | 12 | 40.00% |
| Anonymous | Sent JSON bytes | 21,430 | 4,846 | 77.39% |
| Anonymous | Received JSON bytes | 272,270 | 157,926 | 42.00% |
| Anonymous | Received events | 600 | 360 | 40.00% |
| Anonymous | Author occurrences in kind:0 filters across relays | 300 | 60 | 80.00% |

**The signed-in REQ count stayed constant.** Each read still requested posts and the user's own likes for the page. Removing kind:0 from the second request reduced filter counts and bytes in both directions. An anonymous reader with known profiles could omit that request entirely.

Both versions incurred the same first-read cost. On subsequent reads version 1.2.0 requested and received zero profiles for the 30 known authors. Each read still fetched posts and, when signed in, the user's own likes.

## Five reads in one session

| Account | REQ (old → new) | Sent JSON bytes (old → new) | Received JSON bytes (old → new) |
| --- | ---: | ---: | ---: |
| Signed in | 20 → 20 | 26,268 → 26,268 | 308,992 → 308,992 |
| Anonymous | 12 → 12 | 4,846 → 4,846 | 157,926 → 157,926 |

The additional reduction in requests and bytes was **0%**. Both versions already reused profiles within a session. Persistence primarily benefits subsequent sessions. Connection counts matched in each comparison.

## Separate NIP-05 measurement

Five new sessions displayed the same signed profile. The test supplied an HTTP response to the production Nip05 implementation and counted calls. Version 1.1.1 made one call per session, five in total. Version 1.2.0 made one on the first visit and none on the four return visits, an **80% reduction**. The relay JSON totals above exclude these HTTP calls and bytes.

## UI checks

A separate Chromium test counted zero REQs on opening Home, Global, Notifications, every profile tab and a thread. Navigating to an unknown profile, logging in and carrying storage into an independent page simulating a restart did not trigger automatic reads. Showing a known profile triggered no NIP-05 HTTP request. The browser could still request HTML, JavaScript, CSS, `default.json` and images.

## Scope and limitations

The totals exclude initial follow and mute lookups for signed-in accounts, large list reads, posting, signing, public relay updates, HTML/JS/CSS, avatars, HTTP response bytes, TCP/TLS, WebSocket framing and handshakes. Relay CPU, storage I/O, real latency and fees were outside the test. A 27% reduction in received JSON alone cannot establish a comparable reduction in CPU or cost.

The relays supplied complete profiles. Missing, capped or stale results, same-second boundaries, searches for newer posts and multiple author filters can require extra REQs. Many unknown authors or unavailable storage reduce the benefit. Explicit profile refresh and pre-write safety checks deliberately refetch data.

The test used a storage adapter. Native IndexedDB, SharedWorker, Firefox, production extensions and public relays remained untested.

## Historical reproduction

Extract the earlier 1.1.1 ZIP separately and supply its path. The 1.2.0 script did not fetch it automatically. It printed the comparison and wrote per-operation data to `docs/persistence-traffic-results.json` by default.

```sh
cd mikeryan
npm test
node scripts/benchmark-persistence.mjs --baseline /path/to/1.1.1/mikeryan
node scripts/benchmark-persistence.mjs --baseline /path/to/1.1.1/mikeryan --output /tmp/traffic.json
```

## Specifications

The project consulted [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) and [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) on 2026-09-24.
