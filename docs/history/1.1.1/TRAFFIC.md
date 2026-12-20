# Traffic measurements · mikeryan 1.1.1

## Comparison and conditions

The supplied `mikeryan-1.1.0.zip` was extracted separately. Its unmodified Repository and RelayPool ran under the same conditions as the 1.1.1 classes. Live public-relay traffic from the original `mynostr` was outside the comparison.

The harness used signed public test events from `tests/fixtures/traffic.json`, counted JSON frames on a simulated WebSocket through the actual `Repository → RelayPool → RelayConnection` path and enabled production event ID and BIP-340 signature verification. Relays applied newest-first ordering and per-filter limits.

Two relays returned identical complete data for five pages of 30 posts. The signed-in session ran continuously with one positive reaction from the viewer per post. A separate anonymous session ran independently. Unit tests covered differing relay profiles, omissions and internal caps. The harness set all waits to 0 to compare counts and JSON bytes independently of timing.

## REQs per relay

| Signed-in action | 1.1.0 | 1.1.1 | Authors queried for kind 0 (old → new) |
| --- | ---: | ---: | ---: |
| First page, 30 unknown authors | 3 | 2 | 30→30 |
| Next page, different posts by the same 30 authors | 3 | 2 | 30→0 |
| Next page, 20 known and 10 unknown authors | 3 | 2 | 30→10 |
| Return from another view, 30 known authors | 3 | 2 | 30→0 |
| Refetch the same page without logout, 30 known authors | 3 | 2 | 30→0 |

In the separate anonymous session, first-page REQs per relay fell from 3 to 2, then from 3 to 1 on the next page with the same 30 authors. Totals below exclude this run. Logging out in the UI clears the session index, so subsequent reads fetch those authors as unknown.

The first read still receives all 30 profiles. One profile filter and one likes filter replace the previous split requests with 30 profile filters and one likes filter. Later pages skip both requests and responses for known profiles.

## Totals for five actions across two relays

| Metric | 1.1.0 | 1.1.1 | Reduction |
| --- | ---: | ---: | ---: |
| REQ frames | 30 | 20 | 33.33% |
| CLOSE frames | 30 | 20 | 33.33% |
| Filters | 320 | 24 | 92.50% |
| Outgoing JSON bytes (REQ/CLOSE) | 53,354 | 27,682 | 48.12% |
| Incoming JSON bytes (EVENT/EOSE) | 423,672 | 318,512 | 24.82% |
| Events received across all relays | 900 | 680 | 24.44% |

Machine-readable data is in `traffic-results.json`. Because subscription ID lengths affect JSON size, both versions used the same action order and count. Each opened two connections and sent a CLOSE for every REQ.

## Exclusions

Measurements omit TCP, TLS and WebSocket framing and handshakes, NIP-05 HTTP checks, images, account initialization, posting, signing, public relay CPU, storage I/O and actual latency. A 92.50% filter reduction does not imply a 92.50% CPU reduction.

More REQs may be needed for the Up (「上に読み込む」) time search, equal-second boundary expansion, author splitting, missing or stale profiles and relay caps. Two REQs on a normal page with complete profile responses provide neither a universal ceiling nor a guarantee against blocking.

## Recovering missing profiles

Only relays returning partial data receive follow-up requests for missing authors, one filter per author with limit 1. Recovery groups up to 20 filters, so 5 results out of 30 can mean one initial REQ plus two more. It omits likes. Even if another relay returned a profile, the partial relay might have a newer one.

Empty EOSE, rejection and transport failures skip recovery. Rejection during recovery stops remaining requests on that relay. Missing, invalid or incomplete responses remain eligible for another manual check. Arbitrary noncompliant relays may still omit data.

## Reproduction

```sh
cd mikeryan
npm test
# This release alone, with signature verification enabled.
npm run benchmark
# Compare with the previous ZIP extracted elsewhere.
node scripts/benchmark.mjs --baseline /path/to/mikeryan-1.1.0/mikeryan
# Choose a different output path.
node scripts/benchmark.mjs --baseline /path/to/mikeryan-1.1.0/mikeryan --output /tmp/traffic.json
```

The comparison requires the previously supplied 1.1.0 ZIP. There is no automatic download. The script prints a per-action table and saves full measurements in `docs/traffic-results.json`.

## Specification references

- NIP-01 covers replaceable events, multiple authors and multiple filters. https://github.com/nostr-protocol/nips/blob/master/01.md
- NIP-11 covers relay limits such as max_limit. https://github.com/nostr-protocol/nips/blob/master/11.md

Specifications reviewed on 2026-09-24. The client relies on the latest replaceable kind 0 event but compensates for implementation differences. It adds no per-action NIP-11 HTTP lookup.
