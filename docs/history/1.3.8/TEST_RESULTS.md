# Test results for 舞久雷庵 1.3.8

2026-12-12. Node.js v24.24.0 ran the comparison against 1.3.7. Links at the end lead to individual scenarios.

## Time to display after Down (「下」)

One relay with 1,200 ms pacing supplied 30 signed posts for a list of 60. Times are medians of five runs in milliseconds. First display marks the first new row added to a simulated DOM. Completion marks the end of button handling. Measurements include signature verification, profile retrieval and pacing waits. The relay and profile store ran in memory with NIP-05 disabled. Measurements exclude network latency, browser layout and text and image painting.

| Condition | Old first display | 1.3.8 first display | Old completion | 1.3.8 completion | REQs |
|---|---:|---:|---:|---:|---:|
| All known, uncapped | 27.97 | 25.87 | 28.01 | 25.93 | 1 → 1 |
| 20 known and 10 unknown, uncapped | 1,211.65 | 26.62 | 1,211.67 | 1,211.61 | 2 → 2 |
| All known, relay cap 30 | 2,405.96 | 1,204.32 | 2,406.02 | 1,204.33 | 3 → 2 |
| All known, relay cap 10 | 6,021.89 | 3,607.38 | 6,021.90 | 3,607.39 | 6 → 4 |

With 20 known authors the old version displayed all 30 together. Version 1.3.8 showed 20 first and inserted the rest in timestamp and ID order. Completion times stayed close. When all 30 authors are unknown, visibility checks must wait for their profiles. With all authors known and an uncapped relay, both versions finish in one query. Differences of a few milliseconds may not generalize.

## Retrieval coverage and the end of history

- Thirteen Down cases compared added IDs, order and retrieval positions for one or more relays, multiple author filters, dense same-second events and silent caps. Six Up cases also compared both versions.
- Tests fetched 200 generated histories to completion on one or two simulated relays with varying page sizes and caps, duplicates and same-second posts. Counts per second stayed below relay caps. No gaps, duplicates or ordering errors occurred.
- In 1.3.7, a relay cap after four of seven posts in the final second could leave three behind when older seconds were empty. Version 1.3.8 includes that second again to retrieve the remainder. Confirmation increased queries from two to three when exactly 7 or 15 posts remained. A shorter history on one relay or author group can also cost another check.
- In one test, 100 events shared a second and older posts existed. When the relay kept returning only the first 30, the client warned and held the unresolved boundary. It cannot guarantee discovery of silently omitted posts, excess posts hidden in the last second or late arrivals at previously covered timestamps.

## Rendering, profiles and races

- Appending 30 posts by new authors to 3,000 rows in a simulated DOM took 30 visibility checks and one append when existing conditions stayed unchanged. Previously it took 3,030 checks and 30 appends.
- Early display tests mixed known and unknown profiles with public key mutes. When required profile retrieval failed, the view rolled back provisional rows and position while preserving posts written during the wait.
- Delayed NIP-05 fixtures checked button availability before verification, exceptions after success, hidden results on failure, races with another fetch or mute changes, and stale posts staying absent after Latest. No live NIP-05 requests occurred.

## Test results

| Test | Result |
|---|---|
| Automated tests | 497 passed, 0 failed, 0 skipped |
| Syntax, relative references, entry assets and CSP | 45 modules passed |
| Signed posts over local WebSockets | 16 actions passed using a fixed-height simulated DOM |
| Transport with three local relays | 20 passed |

Two existing query-count expectations changed for single-step recovery and short initial histories. Counts for Up were separated from initial loading. Missing browser executables prevented Firefox and Chromium rendering checks. Public relays, real accounts and signing extensions remained untested.

[Procedure](./TESTING.md) · [Timings](./down-view-benchmark-results.json) · [Down queries](./down-benchmark-results.json) · [Up queries](./feed-benchmark-results.json) · [All tests](./unit-tests.tap) · [Feed actions](./feed-loopback-results.txt) · [Transport](./transport-results.json) · [Previous release](../1.3.7/TEST_RESULTS.md)
