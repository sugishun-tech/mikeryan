# Test results for 舞久雷庵 1.3.9

2026-12-12. Node.js v24.24.0 ran the comparison against 1.3.8. Each column shows the median of five runs per condition in milliseconds.

## 20 known and 10 unknown authors

Down (「下」), Up (「上」) and Latest (「最新」) each started with 30 rows and fetched the same 30 signed posts. One simulated relay used the default 1,200 ms spacing. A batch fetched the 10 unknown profiles, with a simulated 400 ms NIP-05 delay for one. Measurements recorded the first addition to the simulated DOM, all 30 rows and button availability separately.

| Action | First addition 1.3.8 → 1.3.9 | Initial rows | All 30 visible 1.3.8 → 1.3.9 | Button ready 1.3.8 → 1.3.9 |
|---|---:|---:|---:|---:|
| Down | 26.14 → 27.10 | 20 → 20 | 1,211.43 → 1,211.06 | 1,211.61 → 1,211.20 |
| Up | 1,612.42 → 26.29 | 30 → 20 | 1,612.42 → 1,210.84 | 1,612.46 → 1,211.14 |
| Latest | 1,611.50 → 28.36 | 30 → 20 | 1,611.50 → 1,211.24 | 1,611.67 → 1,211.46 |

Up and Latest now show the 20 eligible posts first. Down already did so in 1.3.8 and changed little. Each action used one post and one profile REQ in both versions. Saving the NIP-05 result took about 1.61 seconds in each version. Visibility exceptions requiring verification apply after success.

## All profiles known

With NIP-05 disabled, measurements covered the time to all 30 rows. In the two-relay case both returned identical data. Each relay received one post REQ and zero profile REQs.

| Action | One relay 1.3.8 → 1.3.9 | Two relays 1.3.8 → 1.3.9 |
|---|---:|---:|
| Down | 27.24 → 26.39 | 47.05 → 29.57 |
| Up | 26.55 → 25.71 | 47.69 → 25.88 |
| Latest | 26.03 → 25.35 | 51.87 → 27.76 |

With one relay each version verified 31 signatures including the boundary check. With two, verification fell from 62 to 31 for each action. Fewer duplicate posts yield smaller savings. Tests also covered matching event IDs with different signatures or text.

## Coverage

- Syntax, relative imports and related checks passed for 47 modules. All 516 Node.js tests passed with 0 failures and 0 skips.
- A local relay setup and native WebSockets passed 20 transport and 16 feed checks. Feed cases covered retrieval positions with mutes, late same-second arrivals, refusal, retry and list reset.
- Added IDs and order matched expectations in 13 Down and 6 Up cases. Unresolved boundaries at relay caps stopped progress without skipping the range. REQ and received counts matched 1.3.8.
- Each action covered early display, recovery on failure, posting during retrieval and races between verification completion and another fetch. Tests also confirmed insertion of 30 consecutive rows with one list operation and retention of existing elements on additional reads.

Measurements used production feed logic, signature verification and mute checks with simulated in-memory relays and profile storage. They excluded public relays, real browser layout and painting, text and images. Effective speed depends on the connection, overlap between relays and profile availability.

[Procedure](./TESTING.md) · [One relay](./timeline-benchmark-results.json) · [Two relays](./timeline-benchmark-pair.json) · [Down coverage](./down-benchmark-results.json) · [Up coverage](./feed-benchmark-results.json) · [All tests](./unit-tests.tap) · [Feed actions](./feed-loopback-results.txt) · [Transport](./transport-results.json) · [1.3.8 record](../1.3.8/TEST_RESULTS.md)
