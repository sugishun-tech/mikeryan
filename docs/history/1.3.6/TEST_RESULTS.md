# Test results for 舞久雷庵 1.3.6

The 2026-11-30 run (Japan time) compared the supplied 1.3.5 with 1.3.6.

## Results

| Check | Result |
| --- | --- |
| Complete Node suite | 460 passed, 0 failed, 0 skipped |
| Supplied baseline | 387 passed, with 73 regressions added in 1.3.6 |
| Real WebSockets on three localhost relays | 20 checks passed |
| JS syntax, relative imports, entry assets and CSP | 42 modules passed |
| Static site | Generated with `npm run build` |
| Changed Python code | Syntax and integration checks passed |
| Whitespace | `git diff --check` passed |
| Browser position in pixels | Untested because the Chromium binary was missing |

The run used Node.js v24.22.3 and Python 3.12.14. `unit-tests.tap` contains the Node results and `transport-results.json` contains the transport results. `node --test --test-reporter=tap tests/*.test.js` covered the same tests as `npm test`.

## Refusals and publication

- The client separates kind and permission refusals in CLOSED, OK and recognized NOTICE messages from ordinary transport errors.
- Refusal stops remaining filter groups, missing-author repairs and range probes for that relay during the click. Neither EOSE nor pending signature verification holds up completion.
- Other successful read relays can supply results within the configured count. If all refuse, optional post references end quietly and mandatory pre-edit checks stop while retaining existing data. Universal refusal cannot establish an empty list.
- A kind refusal no longer imposes an extended relay-wide cooldown. An explicit read for a different kind can proceed. Rate-limit cooldowns remain in force without automatic retries.
- Both old and new pending records exclude refused destinations from retries. Explicit `retryable:true` transport failures and local protection errors retain their status.
- All configured relays receive the same signed event regardless of the read count. If all refuse, the app preserves drafts, edits and follow state without reporting success.
- The native test withheld ACKs until all three servers received EVENT. Two accepted and one refused. Each server logged the post once.
- Follower discovery now finishes refused paths and preserves the previous list if all paths fail or refuse.

## Paging and reading position

- Repeated Up or Down continues from previously fetched IDs and timestamps, including entirely hidden pages. In this version manual scrolling changes the anchor to the actual viewport edge.
- Regression tests covered status-height changes during a read, scrolling while waiting for a response and jumps to an old position after a failed Latest. Only successful Latest resets both the list and directional continuation state.
- Empty upward ranges continue from the time already searched. A later second includes the boundary second to catch late events.
- With 80 events in one second, anchor ID 61 and an implicit relay cap of three, the old client skipped IDs 31–60 and returned IDs 1–3. The fix recognized the unresolved boundary after limits 30 → 60 and kept position. Without a cap, limits 30 → 60 → 120 returned the correct nearest 30.
- Neither a delayed Latest response nor rollback after failed profile reads removed a post submitted during loading. Local insertion preserved position without exposing an uncommitted list.

These tests used the production FeedView with controlled operations and limited DOM fixtures. They did not measure real layout, lazy image loads or font changes.

## Performance measurements

Both versions ran in the same process on the same signed public fixtures. Only profiles were cached.

| Operation | 1.3.5 | 1.3.6 | Conditions |
| --- | ---: | ---: | --- |
| Event IDs and BIP-340 signatures for 220 events | 596.74 ms | 382.33 ms | Median of 7, all events reverified each time |
| 30 frames of one signed event | 80.742 ms / 30 checks | 3.109 ms / 1 check | One subscription, baseline verifier in both versions |
| Unsupported kind NOTICE and a healthy relay | 152.259 ms / incomplete | 4.923 ms / completed from healthy relay | 150 ms test timeout, median of 7 |

Verification time alone fell about 35.9% under these conditions. The implementation shared doubling work, used a constant number of temporary points and retained no verification results. The full suite included 19 official BIP-340 verification vectors.

The duplicate test confirmed that the next explicit read reverified the signature. The NOTICE test measured the wait avoided by recognizing the refusal. Production timeouts stayed unchanged. These timings exclude public relay latency, TLS, rendering and network conditions.

The original report identified `verification-benchmark-results.json` and `transport-benchmark-results.json` as raw data and `TESTING.md` as the source of reproduction commands.

## Other fixes

- The memory limit for unavailable profile storage became 2,000 entries.
- An old failed write in memory cannot hide or overwrite a newer profile saved by another tab.
- Tests covered concurrent reads outside IndexedDB, aborted IndexedDB reads, malformed OK types, cancellation during connection and unresolved promises after storage failure.
- Selecting the latest profile now takes one pass per author without a full sort.
- An unmarked e tag sharing a quote ID no longer becomes the inherited reply-thread root.

## Limits and untested cases

1. `CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_persistence.py` could not start because `/usr/lib/chromium/chromium` was missing. The passes exclude browser pixel positions, native SharedWorker, Web Locks, IndexedDB and real NIP-07 extensions.
2. Only localhost relays and public test signing keys participated. No public relay or real account received a post.
3. NIP-01 since/until are inclusive at second resolution. There is no exclusive time-plus-ID continuation, so boundary events can repeat on the wire.
4. A silent cap within a second can resemble a genuinely short result. The client stopped at ambiguous upward boundaries, even on some honest relays with sparse data and no anchor. This version allowed resumption through Latest or a changed viewport.
5. Down and ordinary Latest kept the prior EOSE completion rule. Dishonest or nonstandard relays can still omit events.
6. NOTICE permits free text. Unknown wording or disconnects remain ordinary failures.

The project checked [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) and [NIP-10](https://github.com/nostr-protocol/nips/blob/master/10.md) on 2026-11-30. Previous reports and logs remain in `docs/history/1.3.5/` and do not count toward this run.
