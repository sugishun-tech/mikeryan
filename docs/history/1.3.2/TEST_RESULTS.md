# Test results · mikeryan 1.3.2

Run on 2026-09-30. Version 1.3.2 removed only X embedding from the previously distributed 1.3.1.

## Test results

| Check | Result |
| --- | --- |
| Node `npm test` | 310 passed, 0 failed, 0 skipped |
| Chromium `tests/browser_content.py` | 118 passed, 0 failed |
| Syntax and relative references with `npm run check` | 38 modules, entry assets, CSP and required files passed |
| Static distribution with `npm run build` | Generated dist/ without X-specific code, frames or diagnostics |
| Comparison with 1.3.1 | Only references.js and embeds.js changed JS behavior. Other retained JS files had version updates only |
| Settings | default.json matched 1.3.1 byte for byte |

The run used Node 22.16.0 and Chromium 144.0.7559.96. Totals exclude other browser suites and earlier X rendering tests.

## Checks after removing X embeds

x.com / twitter.com links remain plain links, including www and mobile variants, status, photo, video, query strings and multiple links. They preserve the original URL, new-tab behavior and noopener / noreferrer. Posts with only X links create no embed container, loading indicator, iframe, embed job or X script.

X links leave the post's one embed slot available. Even after an initial X link, images, YouTube, Nostr events, profiles, naddr and q quotes follow their usual rules. Nested X links stay plain. imeta MIME hints cannot turn X page URLs into images. Direct images such as those on pbs.twimg.com and NIP-92 images remain supported.

The release removed X-specific scripts, iframe HTML/CSS, diagnostics and old X tests. Parent CSP dropped the self permission for the former local frame and retained the existing YouTube origin. Entry HTML, CSS references, JS imports and SharedWorker used 1.3.2.

Plain X links were checked at 280px, 390px and 1200px widths. Saved desktop and mobile screenshots also received visual review.

## Retained features

Existing content tests covered NIP-21 note, nevent, npub, nprofile and naddr, image lazy loading, dimensions and imeta, three YouTube forms, kind:6/16 reposts and q quotes. They included failures, multiple links, nesting, mixed content, deduplication, DOM limits on long posts and cleanup on page disposal. All existing Node suites ran.

Mutes, display settings, relays, login, the profile cache and storage formats stayed unchanged. Only the browser fixture temporarily disabled mutes to inspect content. Distributed settings and saved user data remained intact.

## Scope

Browser tests used the real DOM and native ES modules with adapters for networking, persistence, navigation, the signing extension, SHA calculations, image retrieval and YouTube notifications. There were no mock X frames or widgets. The harness blocked external requests.

Real YouTube playback, public relays, real accounts, deployed CSP enforcement and cache updates remained untested. Other browser and native WebSocket suites did not rerun. The removed X renderer was outside the scope.

## Records

[310 Node tests](./unit-tests.tap) · [118 content checks](./content-browser-results.json) · [Changes and preserved settings](../../removal-check.json) · [Procedure](./TESTING.md). The content-only Node log is content-tests.tap. The run wrote screenshots to tests/output/. Other logs, coverage, traffic measurements and history/ describe earlier releases.

For an overlay, also delete the old X-specific files in the [migration instructions](../../MIGRATION.md) to prevent direct access to the old diagnostic page even though the new app no longer calls those files. Keep custom default.json and site data. Force a reload after upgrading.
