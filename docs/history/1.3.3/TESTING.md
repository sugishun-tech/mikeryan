# Test procedure · 1.3.3

## Checks performed

Requires Node.js 20 or later and no npm dependencies. This run used Node 22.16.0 and Chromium 144.0.7559.96.

```sh
npm run check
npm test
python3 tests/browser_content.py
npm run build
```

This release ran 335 Node tests and 152 browser content and UI checks. See [results](./TEST_RESULTS.md) for scope. Counts exclude obsolete X rendering tests.

Browser tests require Playwright, cryptography and Pillow. Specify the Chromium path if needed.

```sh
python3 -m pip install playwright cryptography pillow
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_content.py
# X/Twitter plain-link regressions only
node --test tests/x-links.test.js
# Content parsing and reference retrieval only
node --test tests/content.test.js
# Regressions for display, depth and width in this release
node --test tests/ui-depth.test.js
```

`browser_content.py` uses the real DOM and native ES modules with explicit adapters for networking, persistence, history, the signing extension, SHA calculations, image retrieval and YouTube notifications. It contains no X widget or frame mocks. X/Twitter links must retain their URL and safety attributes, create no iframe or embed job and leave later images, Nostr references, YouTube and q quotes eligible.

The browser uses temporary settings with mutes disabled. Saved user settings, distributed default.json and real accounts stay untouched. Only test image generation requires Pillow.

Existing tests also cover all five NIP-21 forms, images and NIP-92, YouTube, kind:6/16 and q tags, success, failure, multiple candidates, nesting, mixed content, deduplication, DOM limits, mobile layouts and cleanup. Results go to `tests/output/content-browser-results.json` and screenshots to `tests/output/`. Injected violation events leave actual CSP enforcement unverified. Public relays, live images and real YouTube playback were untested. ERR_BLOCKED_BY_ADMINISTRATOR blocked a regular local HTTP launch before the application ran.

## Other existing suites

The following suites remained available but did not run for 1.3.3. Totals exclude previous passes.

```sh
MIKERYAN_TEST_FAST=1 CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_persistence.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_completeness.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_relationships.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_audit.py
# Uses built-in WebSocket in Node 22 or later and Python websockets
python3 tests/transport_integration.py
# Additional real HTTP suite for environments with regular URL access
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_smoke.py
```

`browser_offline.py` and `browser_navigation.py` supply test helpers. Their old standalone entry points and that of `browser_profile.py` target earlier automatic fetching. Exclude those from pass counts for this release.

Regenerate public test fixtures with `python3 tests/fixture_content.py`. Never use these public test keys with accounts or wallets. Removing X embeds also removed the bridge, diagnostics and live transport tests specific to X.

## Historical traffic comparison

TRAFFIC.md and the traffic comparison JSON describe earlier versions. Preserve those logs by choosing a separate output path for new measurements.

```sh
node scripts/benchmark-persistence.mjs --output /tmp/traffic.json
```
