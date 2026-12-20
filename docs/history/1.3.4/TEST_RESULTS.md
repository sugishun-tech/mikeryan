# Test results for 舞久雷庵 1.3.4

On 2026-11-11 the supplied version gained repeated media across posts, a cat icon and shorter action labels. The update removed outgoing likes, explanatory text and the copy-link button.

## Results

| Check | Result |
| --- | --- |
| Node tests | 349 passed, 0 failed, 0 skipped in `unit-tests.tap` |
| Syntax, dependency references and entry assets | `npm run check` passed |
| Static site generation | `npm run build` passed |
| Python browser suite syntax | All `browser_*.py` files compiled |
| Cat SVG | Parsed as XML |
| default.json | Byte-identical to the supplied file |
| Existing ordinary and persistence traffic benchmarks | Completed for 1.3.4 alone |
| Chromium suite | Environment blocked startup, excluded from passes |

The run used Node.js v24.22.1. One of the 337 original tests failed because it still expected the old display name `マイク・ライアン`. The assertion now matches `舞久雷庵`. The totals exclude results from earlier versions.

## Regressions checked

- The production `Embeds` module displayed the same image, YouTube video or X post independently across multiple posts. Closing one video left the other open.
- Each post still had one embed slot and a maximum depth of two. Nostr references continued to share reads.
- Timeline, thread and embedded posts offered neither Like nor `リンクをコピー`.
- Passing kind:7 to `publish`, `sendSigned` or `retry` caused no signing or delivery. Ordinary posting still signed and sent.
- Settings omitted legacy pending likes from retries while retaining ordinary posts.
- Signed incoming kind:7 events matched the notifications filter, with a label and a link to the original post.
- Known authors required no decoration query. The client no longer queried its own like state.

## Limits

The rendering tests ran production JavaScript with limited fixtures for the DOM, events, image loads and video provider notifications. They did not exercise browser layout, actual image downloads, video playback or event bubbling.

Running `python3 tests/browser_content.py` ended before Chromium startup with `socket() failed: Operation not permitted (1)`. Visual review, browser execution, a real NIP-07 extension, public relays and GitHub Pages remained untested. The bundled browser tests were updated for the new action names and media behavior.

The supplied 1.3.3 report is in `docs/history/1.3.3/`. The browser result JSON for this run records the launch restriction without importing previous passes.
