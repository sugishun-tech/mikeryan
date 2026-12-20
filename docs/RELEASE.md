# mikeryan 1.3.12 · 2026-12-20

This is a compatible patch to 1.3.11. The fresh clone and remote HEAD both identified `main` at `d06eb0096db4885d70af505ffc9eb1675c86bcf3`. No remote tags or open issues were listed. The manifest, runtime and latest release entry agreed on 1.3.11. The next unused patch keeps the same account, settings, outbox and profile storage formats. See the [changelog](../CHANGELOG.md) and [upgrade guide](MIGRATION.md).

## Findings in priority order

1. A signer can change its active key independently of the page. Check the extension before exposing a new draft to it, bind the result to the operation's account and compare detached signed fields with the request. Treat a restored public key as display state. Reject stale work after logout, account or destination changes. A second local prompt is possible.
2. A second tab could write a timeout after another tab received OK and removed the pending row. With Web Locks the ordinary delivery lock now covers the send through storing its result. The other tab reports contention. Without Web Locks that exclusion only works within the tab. Retry rechecks the saved record and reuses the original signed event. A refusal or an ambiguous result cannot erase a draft. An edit made while waiting for OK survives.
3. Up could spend every click rediscovering the same empty interval. Carry the adjacent timestamp hint across clicks and recompute coverage. Stop before a clipped second. Respect a rate-limit notice even between requests, cancel obsolete work and reject stale connection challenges. Keep preconnection off by default, with no pre-click REQ when enabled. Accelerated manual reads still allow four initial requests at a minimum interval of 200 ms.
4. Index authors once when deciding which profiles still need repair. Share a forward-list index during one refresh of mutual badges. Preserve manual reads, Japanese composition and focus across navigation, including returning from one's own profile. The fallback avatar now follows the same version as the CSS, modules and worker.

## Local checks

The same Debian 13.7 amd64 host ran both versions with an AMD EPYC 9V74 and nine available logical CPUs. Tools were Node.js 24.24.0, npm 11.21.3, Python 3.12.16, websockets 16.0, cryptography 50.0.0, Pillow 13.0.0 and Playwright 1.62.0. Browser builds were Debian Firefox ESR 153.5.1, Playwright Firefox 153.0 and headless Chromium 149.0.7827.0. All signers, posts and keys were test fixtures. All relay traffic used in-process adapters or loopback. No public write or account change was attempted.

| Check | Result |
| --- | --- |
| Original Node tests on 1.3.11 | 549/549 |
| Same expanded JS tests against both releases | 557/603 on 1.3.11, 603/603 on 1.3.12. The 46 failures include related assertions and added API expectations. |
| Syntax, imports, versioned graph, clean build | Passed. The generated site went from 187 to 58 regular files. |
| Native Node transport and feed | 20 checks and 16 transitions on each version. Feed used 20 REQ/CLOSE pairs and one server CLOSED. |
| Chromium browser suites | Persistence 66, completeness 34, relationships 30, audit 47, content 168, feed 19. |
| Additional Chromium checks | Navigation 30, smoke 25, profiles 14, reaction replies 23, offline 27. The smoke test holds a relay acknowledgment while a second tab tries to retry. |
| Firefox and Chromium layout | In each browser, 19 transitions with 22 REQ/CLOSE pairs and one CLOSED. Both legacy-count runs passed five transitions and seven pairs each, including width 360. Local jumps caused no additional reads. |
| Optional preconnection | Three scenarios per browser, 500 ms simulated handshake. Off/fast, on/fast and on/ordinary each opened one socket. Firefox REQ gaps were 201, 356 and 1,305 ms. Chromium gaps were 201, 416 and 1,200 ms. |

The [testing guide](TESTING.md) gives the commands. The persistence mock ran with `MIKERYAN_TEST_FAST=1`. Pacing was checked independently with clocks and real loopback sockets. Some original standalone scripts used obsolete auto-read assumptions, module URLs, selectors or fixed sleeps. Updated tests use explicit reads and current production modules. The upgrade test waits for each route to render because a 5 ms delay could sample an intermediate DOM. Neither the site's CSP nor its network defaults were relaxed.

## Coverage and traffic

The deterministic oracle checks IDs and ordering on every click. The additional Up matrix in `tests/feed-boundaries.test.js` uses integer seeds 1 through 96, one or two sources, page sizes 1, 2, 3, 5, 10, 30, 100 and 200, and caps 2, 3, 5, 7, 10 and 30. A click can issue ten Up or six Down range queries. Each source and filter can also need up to two repairs per query. The table counts all simulated requests, including repairs.

| Fixture | 1.3.11 | 1.3.12 |
| --- | --- | --- |
| 27 sparse newer notes, cap 3, at most eight clicks | 0 notes, REQ 18 then 17 seven times | All 27 in three clicks, adding 0, 2 and 25 with 18, 17 and 16 REQ |
| Two peers, one lacks the anchor | 1 note, 4 REQ | 1 note, 3 REQ |
| Second immediate Down against the same blocked second | 0 notes, 3 REQ | 0 notes, 0 REQ |
| Two nearby notes before a capped second | 1 note, 20 REQ | Both notes, 4 REQ and a warning |
| Two peers, 32 notes at one second, silent cap 30 and missing anchor on one peer | Advanced across 30 unproven notes, 4 REQ | Stayed at the boundary, 6 REQ and a warning |

A relay can still silently omit data without observable evidence. The client cannot prove every same-second result complete under arbitrary clipping. It deliberately stops when a boundary cannot be confirmed. The six ordinary Up fixtures retained REQ counts of 1, 1, 2, 1, 4 and 2. The 13 Down fixtures retained the same counts and expected results, including one request for a full page and four at cap 10.

Native ESR used one run per release and condition, at 360 × 740 with no added delay and 1400 × 740 with 120 ms per REQ. The static server substituted only the relay test configuration. Latest, Down, Down and Up each added 30 raw posts and 10 visible ones, with 20 hidden. Each run ended at 120 fetched and 40 visible, one SharedWorker connection across two tabs, five REQ and five CLOSE, 515 bytes sent and 46,479 received. Counts refer to UTF-8 WebSocket payloads. No frames arrived or went out during the following 1.5 seconds. These short runs cannot establish long-term resource use.

## Timing and variability

All timings below are in milliseconds. The source archive includes raw records in `docs/measurements/1.3.12/`. Each column pair gives 1.3.11 → 1.3.12. The two serial Firefox comparisons used three trials per cell per run, a 1,200 ms ordinary interval and default acceleration. Times start at the click and end at enabled controls. First DOM insertion excludes paint. Cold starts have no saved profiles. Warm starts have the previous two pages' profiles in a new tab with no socket. Each page contains 30 posts with 24 visible for guests and 21 for the restored fixture account. Each cold click used two REQ and each warm click used one.

| Firefox action | Run 1 median | Run 2 median |
| --- | ---: | ---: |
| Guest cold Latest | 308 → 294 | 260 → 314 |
| Guest cold Down after Latest | 340 → 363 | 338 → 362 |
| Guest warm Latest | 175 → 132 | 123 → 164 |
| Guest warm Down after Latest | 153 → 155 | 159 → 153 |
| Guest cold first Down | 345 → 287 | 259 → 272 |
| Guest warm first Down | 105 → 174 | 118 → 134 |
| Restored account cold Latest | 331 → 294 | 300 → 297 |
| Restored account cold Down after Latest | 319 → 430 | 325 → 335 |

The guest's first visible rows on cold Down after Latest took 196 → 185 and 171 → 178 ms. Completion took 23 and 24 ms longer. The account's first-run second-click samples were 319, 313, 333 → 430, 489, 336 ms. The second run narrowed the gap. Initial guest Latest also changed direction across runs. These short, variable measurements support no general latency claim. The second-page delay merits separate profiling of scheduling and DOM work before changing request pacing.

- **Profile planning.** All 348 deterministic plan comparisons agreed. Seven alternating warm samples followed 1,000 warm-up calls per version and size. At 30 authors, 10,000 complete plans took a median 89.585 → 66.530 ms (ranges 76.863–109.287 and 59.312–78.828). At 200 authors, 1,000 plans took 225.499 → 53.645 ms (191.736–301.744 and 48.263–59.908). This isolates CPU work. The 4,000-contact test separately recorded 30 → 1 reads of the forward list for 30 badges.
- **Simulated rendering.** Three samples per case. With 60 existing rows, 30 cached authors and cap 10, Down took 614.69 → 606.89 ms with four REQ. With 20 cached authors and no cap, first rows took 64.97 → 43.73 ms and completion took 219.64 → 226.33 ms. With 20 cached authors and a 400 ms simulated identity check, one-peer Up/Down/Latest took 243.87/284.36/235.02 → 237.99/253.54/240.59 ms. Two peers took 220.06/217.70/218.96 → 217.82/240.20/225.34 ms. The shared benchmark fixture supplies the same DOM removal method to both versions.
- **Transport.** Seven-sample medians for NOTICE, CLOSED, 30 duplicate frames and three-target delivery were 2.345/1.557/1.619/3.813 → 2.041/2.067/2.307/5.144 ms. Counts and results agreed. Keep the extra state and payload checks despite the small increases. Full verification of 220 fixture events over seven rounds took 331.68 → 266.27 ms. The verifier was unchanged, so the apparent gain is not evidence of a faster algorithm.
- **Navigation.** At both 40 and 80 route changes, each release had 79 DOM elements, zero tracked window timers, pending worker calls, retained view events, reply buttons or embed jobs. Chromium post-GC JS heaps at those points were 2,494,108 and 2,499,124 bytes on 1.3.11, then 2,537,188 and 2,541,960 on 1.3.12. These snapshots exclude worker memory and Firefox heap usage.

## Reproduction

Set `BASE` to a clean source checkout of the base SHA, `ESR` to the Debian executable, and `CHROMIUM_PATH` to Chromium. Use the candidate's runners for both releases. To reproduce the expanded-suite comparison, copy the candidate's `tests/*.test.js` into a separate export of the base tree before running `npm test` there. Leave the reference checkout unchanged.

```sh
set -e
OUT=$(mktemp -d)
npm run check
npm test
npm run test:feed
npm run test:transport
npm run build
for name in down feed transport verification profile-repair
do
  node "scripts/benchmark-$name.mjs" --baseline "$BASE" --output "$OUT/$name.json"
done
for name in down-view timeline
do
  node "scripts/benchmark-$name.mjs" --baseline "$BASE" --samples 3 --output "$OUT/$name.json"
done
node scripts/benchmark-timeline.mjs --baseline "$BASE" --peers 2 --samples 3 --output "$OUT/timeline-pair.json"
for name in cold cold-repeat
do
  npm run benchmark:cold -- --baseline "$BASE" --samples 3 --jobs 1 --output "$OUT/$name.json"
done
for site in "$BASE" dist
do
  python3 tests/browser_esr.py --site "$site" --firefox "$ESR" --width 360
  python3 tests/browser_esr.py --site "$site" --firefox "$ESR" --width 1400 --delay-ms 120
done
python3 tests/browser_pages.py --baseline "$BASE" --site .
python3 tests/browser_pages.py --baseline "$BASE" --site dist
python3 tests/browser_pages.py --baseline "$BASE" --site dist --chromium
```

## Hosting, attribution and remaining checks

Public metadata showed Pages enabled and a successful GitHub-managed `dynamic/pages/pages-build-deployment` run and deployment for the base SHA on `main`. The settings endpoint returned HTTP 404 without authentication. The precise source folder remains unconfirmed. Commit `10275ba` removed the old custom workflow. Keep the existing publishing route. This patch introduces no workflow, tag or release package. The repository root contains the runnable site, source-only tests and historical data. Only the generated `dist/` confines the output to the curated static files. See [distribution steps](MIGRATION.md).

Both roots were served locally under `/mikeryan/`. A warm 1.3.11 browser cache was confirmed by reuse of the old app module before switching the server's files. The new page fetched all 37 module paths at the new version, retained the fixture key and Japanese draft, and passed profile, Back, compose focus, hash reload, asset, MIME, secure relay configuration and console checks. There is no service worker. Real extension dialogs, physical Japanese IME input, day-long sessions, public WSS behavior, external media providers, deployed caching and hosted CI for this patch remain untested.

The original projects and this source distribution retain the [MIT license](../LICENSE) and [third-party notices](../THIRD_PARTY_NOTICES.md). Repository history contains the avatar in `24396a0` and the current logo in `32d740c`. The site uses system fonts and the repository's own CSS, SVG and JavaScript. It distributes readable source directly. Keep the copyright, permission notice and third-party notices with copies. The CC0 selection for the public BIP-340 vectors applies only to the test data. The Python fixture signer, browser binaries, test libraries, raw evidence and local scripts are excluded from the generated site.
