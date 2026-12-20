# Test results · mikeryan 1.3.3 (「マイク・ライアン」)

Run on 2026-10-16. Version 1.3.3 changed the supplied 1.3.2 by removing the right search bar, raising the maximum embed depth to 2 and updating the display name.

## Test results

- All 310 Node tests passed before the change.
- All 335 Node tests passed after the change. The run saved the results to `docs/unit-tests.tap`.
- All 152 browser checks using the real DOM and ES modules passed. The run saved them to `docs/content-browser-results.json`.
- `npm run check` passed syntax, relative references, entry assets, CSP definitions and required file checks.
- `npm run build` generated the distribution successfully.

Node.js 22.16.0 and Chromium 144.0.7559.96 ran these checks. The totals exclude earlier results, archived separately in `docs/history/1.3.2/`.

## Focus areas

With the original post at depth 0, the tests confirmed visible embeds at depths 1 and 2. No query targeted the signed third-level fixture's ID. Even with multiple Nostr, image and video links, each post retained one direct embed slot.

Checks included all five NIP-21 forms, q quotes, kind:6/16 reposts, repeated reposts, second-level images and YouTube, depth limits, ancestor cycles, failed references, an invalid first URI and duplicate retrieval suppression. Nested cards stayed within 320px and 390px mobile widths.

The app started without the right search form, field or button. Mobile search opened and closed. The page and tab both showed 「マイク・ライアン」 and the name fit on one sidebar line. Startup sent no relay queries.

## Simulations and omissions

Browser checks used the real DOM and application renderers with explicit adapters for relay transport, storage, history, the signing extension, SHA, image retrieval and YouTube responses. Live image delivery and video playback remained unverified.

`ERR_BLOCKED_BY_ADMINISTRATOR` prevented a normal local HTTP startup before page load. The 152 browser passes exclude that attempt, recorded in `docs/native-ui-results.json`. Untested areas include unmodified modules over HTTP, enforced CSP, native SharedWorker, public relays, a real NIP-07 extension and the deployed site.

Other browser suites did not rerun. Savings from earlier traffic tests apply only to those earlier versions.

## Preserved settings

The supplied default.json remained byte-identical. Storage and history keys, login, draft and profile formats, mutes and relay settings were unchanged. The display name change required no site data removal or new login.
