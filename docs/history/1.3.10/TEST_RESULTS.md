# Test results for 舞久雷庵 1.3.10

2026-12-12. The fetch limit counts unique posts before mutes or display rules. With a limit of 30, a fully hidden set of 30 still consumes one page. Duplicate deliveries from other relays and checks of known boundaries never count twice.

## Reproduction and fix verification

Firefox 153 and Chromium 143 ran locally with a site limit of 30 and a legacy browser setting of 80. The test added 80 signed posts after 80 existing ones. Up (「上」) in 1.3.9 committed 80 posts, leaving new ones offscreen when reading existing posts. A separate Up test moved the scroll position from 1 pixel to 1,423 pixels. The user's actual browser settings were unknown.

Both browsers applied the 30-post site limit in 1.3.10 and showed new posts when pressing Up near the top. When reading farther down, the view held its position and 「新着へ」 jumped to newly visible posts without further relay requests.

The mute test compared fetched IDs, order, visible content and toolbar counts.

| Up (「上」) | Fetched | Shown | Hidden |
|---|---:|---:|---:|
| First | 30 | 10 | 20 |
| Second | 30 | 0 | 30 |
| Third | 20 | 10 | 10 |

At 360 × 740 pixels, the top position shifted by 18 pixels when the hidden-count breakdown shrank from two lines to one. After keeping the first card below the toolbar, all five action checks passed in Firefox and Chromium.

## Public relay reads

Firefox 153 ran the application through a local test WebSocket connected to each relay over WSS. Outbound relay traffic was limited to read-only REQ and CLOSE. There was no login, signing request, post or like.

Each relay supplied an independent reference of 160 recent historical posts. The test selected 140 consecutive posts without splitting timestamp ties. A past Latest cutoff left 80 posts for Up. Original times and content remained intact. Each action verified signatures, event IDs, order and the complete ID set including existing posts. Reference queries ran independently of button queries.

| Action | yabu.me fetched / shown / hidden | relay-jp fetched / shown / hidden |
|---|---:|---:|
| Latest | 30 / 3 / 27 | 30 / 12 / 18 |
| Up 1 | 30 / 6 / 24 | 30 / 11 / 19 |
| Up 2 | 30 / 0 / 30 | 30 / 16 / 14 |
| Up 3 | 20 / 2 / 18 | 20 / 11 / 9 |
| Up 4 | 0 / 0 / 0 | 0 / 0 / 0 |
| Down | 30 / 3 / 27 | 30 / 19 / 11 |

All 140 IDs matched the reference on each relay, tested separately. For yabu.me, the test muted authors by public key to hide all 30 posts on the second Up. Those authors also appeared on other pages. Display counts reflect these test mutes only. The user's mute list stayed untouched. Public tests disabled images and NIP-05 and fetched profiles from each relay. The report omits post text and user identifiers.

## Regression tests

- Node.js v24.24.0 passed 528 tests with 0 failures and 0 skips. Static checks including syntax and relative imports passed for 47 modules.
- All 20 local WebSocket and 16 Node feed checks passed. Both Firefox and Chromium passed 19 standard and 5 legacy UI checks.
- Six Up and 13 Down cases matched 1.3.9 on IDs in order, REQs and received counts. A separate regression covered a fix for a late event in the anchor second that a 30-item relay cap had hidden.
- One query covers an ordinary response with one anchor and 30 new posts. Ambiguous boundaries such as 29 new posts and one known post may need more. Across 16 local actions with page size 3, REQ/CLOSE pairs rose from 16 to 20.
- Each version ran five times with simulated relays and a simple DOM. With one relay, 20 known and 10 unknown authors, buttons became usable again after about 1.21–1.22 seconds for all three actions. Computation varied and the times exclude public relay latency.

## Limitations

Public relay histories may be incomplete and older posts added later may go undetected. A silently shortened response can look identical to a sparse history. When a boundary appears unresolved, the client warns and keeps the unconfirmed range in place.

[Procedure](./TESTING.md) · [Public relay totals](./live-relays.json) · [Firefox](./feed-firefox.txt) · [Chromium](./feed-chromium.txt) · [Firefox 360px](./feed-firefox-narrow.txt) · [Chromium 360px](./feed-chromium-narrow.txt) · [Node feed](./feed-loopback-results.txt) · [Automated tests](./unit-tests.tap) · [Transport](./transport-results.json) · [Up coverage](./feed-benchmark-results.json) · [Down coverage](./down-benchmark-results.json) · [One-relay timing](./timeline-benchmark-results.json) · [Two-relay timing](./timeline-benchmark-pair.json) · [1.3.9 record](../1.3.9/TEST_RESULTS.md)
