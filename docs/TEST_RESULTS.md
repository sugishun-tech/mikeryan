# Archived test results for 舞久雷庵 1.3.11

See the [current release report](RELEASE.md) for the new version. The data files named below are in the source archive under `docs/`.

The 2026-12-12 run compared 1.3.10 and 1.3.11. Unless stated otherwise, times are milliseconds from clicking to enabled controls. All eligible rows had entered the DOM by then. The times exclude final painting, image downloads and external site loads.

## First read in Firefox

Firefox 153 used a local WebSocket serving identical signed fixtures. Each value is the median of three serial trials alternating version order. Both versions had a 1,200 ms request gap. Version 1.3.11 enabled manual acceleration and disabled preconnection. Images and NIP-05 were off. Opening the view produced no relay connection or request.

| Global, no saved profiles | 1.3.10 | 1.3.11 |
| --- | ---: | ---: |
| Anonymous, first Down | 1,337 | 287 |
| Anonymous, immediate second Down | 2,357 | 356 |
| Anonymous, first Latest | 1,319 | 294 |
| Anonymous, Down immediately after Latest | 2,384 | 352 |
| Restored account, first Down | 2,557 | 268 |
| Restored account, immediate second Down | 2,362 | 355 |
| Restored account, first Latest | 2,605 | 284 |
| Restored account, Down immediately after Latest | 2,391 | 331 |

Each page contained three posts from each of ten authors. Five authors on the next page were known and five new. Local filters hid six posts for anonymous readers. Restoring the test public key brought the hidden count to nine with public mutes. The test checked all 30 IDs per click and excluded hidden posts from progressive display. For anonymous Down after Latest, time to first eligible DOM insertion fell from 1,215 ms to 196 ms.

Reusing saved profiles in another tab of the same browser produced zero profile REQs in both versions. For anonymous readers first Down changed from 235 ms to 184 ms and first Latest from 144 ms to 177 ms, with no consistent improvement. First Down for a restored account fell from 1,486 ms to 132 ms. `cold-benchmark.json` records requests and timings by trial.

## Historical public relay observations

In this earlier test Firefox 153 connected through a local WebSocket intermediary to the public WSS endpoints at yabu.me and relay-jp.nostr.wirednet.jp. Anonymous reads with images and NIP-05 off sent only REQ and CLOSE externally. Direct Firefox access to yabu.me failed in that environment. Each row reflects one observation through the intermediary. Direct connection speeds remained unknown.

The comparison fixed a historical upper bound per relay and checked the first 60 separately obtained reference events. Each click committed 30 unique events. Both versions displayed identical eligible IDs. Each click made two requests, for posts and profiles.

| External connection already open | 1.3.10 | 1.3.11 | Fetched | Visible |
| --- | ---: | ---: | ---: | ---: |
| yabu.me, first Down | 1,435 | 601 | 30 | 18 |
| yabu.me, second Down | 2,333 | 574 | 30 | 15 |
| relay-jp, first Down | 1,908 | 1,309 | 30 | 22 |
| relay-jp, second Down | 2,377 | 1,358 | 30 | 25 |

A separate run delayed the external WSS connection until after the first click. Connecting alone took 5,052–6,266 ms. First-read totals changed from 5,583 to 6,071 ms at yabu.me and from 6,497 to 7,538 ms at relay-jp. The intermediary started the external connection after accepting the local connection, overlapping request pacing with connection time. These measurements showed no reduction in total time including connection.

In another run with preconnection enabled on 1.3.11, the reader clicked Down after the external connection completed. Preparation and post-click times were 5,078 and 511 ms at yabu.me, and 5,665 and 1,337 ms at relay-jp. The client sent zero REQs before the click. An earlier click would incur the remaining connection time. `live-relays.json` excludes post bodies and users' public keys.

## Preconnection and profiles

The local relay delayed connection by 500 ms. The test saved preferences through the UI and reloaded. With acceleration on, enabling preconnection changed first Down from 842 to 271 ms in Firefox and 791 to 242 ms in Chromium. Each condition ran once with one connection. Preconnection used time before the click. With acceleration off, REQ spacing met the configured interval. See `preconnect.txt`.

Saving 30 signed profiles concurrently reduced IndexedDB write transactions from 30 to one. After two warmups, seven alternating trials yielded medians of 22 → 7 ms in Firefox and 15.6 → 3.7 ms in Chromium. Reads with signature rechecks changed from 35 to 37 ms and 35.5 to 32.1 ms respectively, with no consistent cross-browser improvement. See `profile-benchmark.json`.

## Common timeline operations

The Node.js 24.24.0 test used 20 known and ten unknown authors for 30 posts. Signature verification and moderation used production code, with simulated relays and DOM. Each result is the median of five trials. One NIP-05 response had a 400 ms delay. The next action could begin before verification finished.

| Action | One relay, 1.3.10 | One relay, 1.3.11 | Two relays, 1.3.10 | Two relays, 1.3.11 |
| --- | ---: | ---: | ---: | ---: |
| Up | 1,216 | 222 | 1,229 | 214 |
| Down | 1,213 | 220 | 1,231 | 214 |
| Latest | 1,214 | 229 | 1,224 | 212 |

Neither `timeline-benchmark-results.json` nor `timeline-benchmark-pair.json` showed a consistent improvement when all authors were known and a single request sufficed. The six Up cases in `feed-benchmark-results.json` and 13 Down cases in `down-benchmark-results.json` excluded profiles. Requests, received counts and committed IDs matched between versions.

## Regression results

- `unit-tests.tap` recorded 549 Node passes, including one-sided public mute responses, invalid signatures, account changes, refusals, clicks during preconnection, rate limits, cross-tab writes and NIP-05 completion order.
- `transport-results.json` recorded 20 checks with three localhost WebSocket servers. `feed-loopback-results.txt` recorded 16 Node interaction checks.
- Firefox 153 and Chromium 143 each passed 19 feed checks, five legacy 80 versus site 30 checks and five additional checks at 360 px. See `feed-firefox.txt`, `feed-chromium.txt`, `feed-firefox-narrow.txt` and `feed-chromium-narrow.txt`. Both browsers also covered three preconnection and acceleration settings.
- In signed-in Firefox, `first-read-routes.txt` covers Home, Notifications and Global with no public mute list. Each view made two Down reads before and after profile persistence. Each read checked 30 IDs and visible rows. Fields give view, storage state, click number, fetched count, displayed count and event kinds per REQ.
- For 80 incoming posts, Up fetched 30, 30 and 20 while displaying 10, 0 and 10. The hidden page advanced correctly. IDs distinguished posts in the same second.

See [test methods](TESTING.md) and the archived `docs/history/1.3.10/TEST_RESULTS.md`. Incomplete responses, caps within a second and network delays remain possible. The historical run did not sign with a real account, write to public relays or deploy the site.
