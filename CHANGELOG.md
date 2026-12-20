# Changelog

## 1.3.12 · 2026-12-20

- Check the active NIP-07 public key before each new signature. Settings distinguishes a saved key from a key checked with the extension. Signing may require an extra local approval. Account changes cancel stale work, and the client checks a private copy of the signed fields before publishing.
- Keep drafts available after a refusal. Count only requested relay acknowledgments, retain uncertain outcomes and retry the same signed event only at unresolved destinations. Web Locks prevent two tabs from sending the same event concurrently.
- Fix repeated Up reads that could stall on sparse history. Keep verified nearby posts when a more distant second is capped, warn at unresolved boundaries and avoid immediate duplicate probes. Unproven pages can require more queries or yield fewer rows.
- Reduce work when checking batches of author profiles and rendering mutual-follow badges. Keep manual reads, relay selection, pacing and optional connection-only startup unchanged.
- Preserve the draft and keyboard focus when opening the composer, protect composition in search, and avoid an extra Back step after visiting your own profile. Version the fallback avatar and check the dependency graph during builds.
- Limit the generated site to referenced assets and selected documentation. Retain previous measurements in the source archive. No storage migration is needed. Close old tabs and reload at the same address. See the [release report](docs/RELEASE.md) and [update instructions](docs/MIGRATION.md).

## 1.3.11 · 2026-12-12

- Shortened the wait between the first request for posts and the author lookup for Down, Up and Latest. Consecutive reads from the same relay still observe a minimum interval. Settings can disable faster manual reads.
- Only Home waits for the follow list. With one read relay, the first Global or Notifications request combines posts and public mutes in a single REQ. If only one part returns, the client checks the missing part. Posts remain unconfirmed if the mute lookup fails.
- Batched profile writes and applied display rules as each author’s NIP-05 check finished. Public-key mutes still take precedence.
- Added optional preconnection to read relays, off by default. Enabling it does not fetch posts before a click or reconnect automatically.
- Added browser measurements for the first Down, Down immediately after Latest, and runs with and without preconnection. See `docs/TEST_RESULTS.md` at commit `d06eb00` for the conditions and limitations.

## 1.3.10 · 2026-12-12

- Fixed the limit for the duration of each Down, Up or Latest action at the value in effect when clicked. Muted posts and posts hidden for incomplete profiles count toward it. A change saved in another tab takes effect on the next action.
- Stopped legacy `nostr_batch_size` values such as 80 from overriding the site default of 30. When stored data matches an earlier automatic migration, the client uses the site limit without rewriting storage. See the [migration criteria](docs/MIGRATION.md).
- Fixed scroll compensation that pushed new posts off screen when Up was clicked near the top. Readers farther down keep their place and can use `新着へ` to jump to the first visible new post.
- Added the limit and counts for fetched, shown and hidden posts below the controls. The breakdown includes public-key, name and content mutes and incomplete profiles. Empty regular expressions in JSON are ignored like blank lines in Settings.
- Fixed a gap when a relay cut off its response at 30 events including the known anchor, omitting new posts from that same second. Ambiguous boundaries now get an extra check.
- Tested the interface in Firefox and Chromium and ran read tests against yabu.me and relay-jp. See the [results](docs/history/1.3.10/TEST_RESULTS.md).

## 1.3.9 · 2026-12-12

- Combined Down, Up and Latest into one `EventPager.fetchPage()` loop. `PageRange` determines the query times and limits and evaluates coverage.
- Recorded the oldest and newest fetched timestamps and the number of events in each boundary second as state changes. Ordinary reads avoid scanning or copying the whole list for recovery. Failed requests needed for filtering restore the cursor and preserve posts written during the action.
- All three actions in regular feeds show posts as soon as their display rules can be evaluated and allow the next action before NIP-05 finishes. Exemptions apply only after successful verification. Contiguous visible rows are inserted together.
- Shared signature verification for identical events arriving from multiple relays or supplementary queries on one page. Differences in any data, including the signature, trigger separate verification. Coverage remains independent per relay.
- Added `npm run benchmark:timeline` to compare all three actions on the same signed posts. See the [measurements and limits](docs/history/1.3.9/TEST_RESULTS.md).

## 1.3.8 · 2026-12-12

- When Down returns both known and unknown authors, posts with resolved display rules appear first. Regular feeds accept another action before NIP-05 completes. Verification-based exemptions apply only after a successful check.
- Batched unknown profiles by page, skipped repeat lookups of loaded profiles and removed the queue wait once all profiles arrived. A required profile lookup failure rolls back both the early display and the cursor.
- When a relay truncates a response, the client fetches the remainder directly, including the last second. Fixed premature termination partway through that second when earlier seconds were empty. A true end of history can cost one extra check.
- Reduced full-list reordering as author details arrive. When existing display rules are unchanged, only the new rows need evaluation and they are appended together.
- Kept the configured request interval for each relay. Added no post prefetching, automatic refresh or persistent cache. See the [benchmark conditions and results](docs/history/1.3.8/TEST_RESULTS.md).

## 1.3.7 · 2026-12-12

- Anchored Up and Down to the two ends of the fetched range, using timestamps and IDs even for muted posts. Scrolling or an empty check for new posts leaves those anchors intact. When many new posts exist, Up starts with the nearest unread ones.
- Checked for more events after short Latest and Down responses. Fixed handling of dense groups within one second so that immediate display of an authored post or a local clock moving backward cannot skip an unfetched interval.
- Replaced the fixed 30-post limit with a `batchSize` range of 1–200 in Settings, saved data, JSON import/export and migration. The default remains 30.
- Explicit public-key mutes and public mutes take priority even for verified authors. Reply and reaction previews no longer reveal muted text.
- Switched viewport lookup to binary search. Reduced redraws of existing rows, repeated time formatting and profile processing, and duplicate fetches for unknown authors. Sped up BIP-340 signature verification.
- Added automated same-second and multi-relay tests, button tests with signed events on a local relay, and comparative benchmarks using the same data as the original. See the [results](docs/history/1.3.7/TEST_RESULTS.md).

## 1.3.6 · 2026-11-30

- Distinguished relay refusals, including unsupported kinds, posting restrictions and authentication requirements, from transport errors. A refusal via CLOSED, OK or a matching NOTICE stops supplementary reads and range searches on that relay immediately. Other compatible relays continue. The client no longer waits for EOSE or pending signature checks on the refusing relay and excludes it from retries.
- A refusal for one kind no longer pauses the entire relay for an extended period. Explicit reads for other kinds remain available. Rate-limit backoff and transport error reporting are unchanged.
- Kept separate time and ID cursors for each direction, independent of the viewport. Clicking twice at the same screen edge no longer restarts the previous range. Empty upward intervals resume at the time already checked.
- Fixed position shifts caused by scrolling during a read, changes in status text height and failed Latest requests. Only a successful Latest resets the list and directional cursors.
- Fixed short same-second responses incorrectly marking a boundary as complete and skipping nearby posts on Up. If raising the limit still returns the same tail, the cursor stays put and the client stops repeating the query.
- Sent the same signed event in parallel to every configured relay, independently of the read count. Mixed acceptance and refusal counts as success. If all refuse, drafts, edits and existing follow state survive. Refusing relays are also excluded from older pending retries.
- Fixed a race where stale reads or rollback could remove a post published during a fetch. Inserting a new post also preserves reading position.
- Return likes skip refusing relays. A complete refusal leaves the like unsent and disables its button. Fixed follower searches that remained incomplete indefinitely after a refusal and list loss when all search paths failed.
- Shared doubling between the two scalar multiplications in BIP-340 verification. Verified duplicate frames within the same subscription need no second check. Reduced unnecessary full sorts and repeated scans when selecting and grouping current profiles. Added no cache of posts or query results.
- Fixed the in-memory limit after profile persistence failures, comparisons of record freshness across tabs, simultaneous updates and interrupted IndexedDB reads. A reply to a quote-only post no longer treats the quoted post as the thread root.
- Added regression tests, real WebSocket tests with three localhost relays and benchmarks against the original. See the [results and coverage limits](docs/history/1.3.6/TEST_RESULTS.md).

## 1.3.5 · 2026-11-11

- Added a heart button to return a like only on another person’s incoming like or reaction in Notifications. Ordinary posts, replies, reposts and embeds have no such button. Sent likes appear in red and repeated clicks cannot send another.
- Used NIP-25 `kind:7` with `content` set to `+` and one each of the `e`, `p` and `k` tags for the incoming reaction’s ID, author and kind. The client checks the intended recipient and original author before sending and inherits no tags from the original post.
- Recorded authored return likes and delivery results in a per-account ledger with no expiry. New sends require a cross-tab Web Lock and durable storage before transmission. Failure to meet either requirement cancels the send.
- Queried all configured relays for existing likes by the account before creating a new one. Incomplete and limit-capped results cannot establish that a like is absent. After a transport failure, retry the same signed event from pending sends in Settings for relays that have yet to acknowledge it.
- Reconciled existing likes for eligible reactions during explicit Notifications reads. Added no like-sync requests to regular feeds. Generic `kind:7` sends and retries of old likes on ordinary posts remain blocked.
- Updated the README and design, persistence and testing documentation. See the [test results and limitations](docs/history/1.3.5/TEST_RESULTS.md).
- A later change under this version (`80510cc`, 2026-11-25) added `allowVerifiedNip05`, enabled by default, and the `[[@]]` suffix for forced mute rules. The exemption initially extended to public-key mutes. See 1.3.7 for the precedence change.

## 1.3.4 · 2026-11-11

- Removed cross-post duplicate suppression for images, YouTube and X. Each card can display the same URL, with one slot per post and a maximum depth of two.
- Removed the like button, own-like state, `kind:7` sends and retries. Old pending likes no longer appear in the retry list. Incoming like filters and notifications remain unchanged.
- Replaced the M logo with a text-free cat SVG in the favicon and sidebar.
- Shortened the controls to `下`, `上`, `最新`, `ポスト` and `返信`. Removed boilerplate from the composer and screens awaiting a first read.
- Removed the `リンクをコピー` button from posts.
- Updated cache versions for the entry point, CSS references, JS imports, SharedWorker and logo references to 1.3.4.
- Added regressions for repeated media, post controls, incoming notifications and prevention of legacy like retries. See the [coverage and browser launch limits](docs/history/1.3.4/TEST_RESULTS.md).

## 1.3.3 · 2026-10-16

- Removed the right-hand search form and its handlers and CSS. Kept mobile header search and the right-hand documentation link in the initial release.
- Allowed two levels of embedding with the root post at depth zero. Children inherit `depth + 1`. NIP-21, images, YouTube, quotes and reposts share the same limit of one direct expansion per post. Third-level references remain links without automatic lookups or media loading.
- Changed the interface, tab title, documentation, `client` tag for new posts and settings download name to `マイク・ライアン`. Adjusted the sidebar name to fit one line. Preserved storage keys, history keys, package name and distribution directory for compatibility.
- Synchronized the entry point, CSS references, JS imports and SharedWorker at 1.3.3. The initial update kept `default.json` and the formats for settings, mutes, login, drafts and profiles unchanged.
- Passed 335 Node tests, 152 browser checks with simulated traffic, and syntax and reference checks. Coverage included second-level display, suppression of third-level reads, one direct child, cycles, links on failure, mobile widths and search removal. `ERR_BLOCKED_BY_ADMINISTRATOR` prevented normal HTTP startup. Live relays, live YouTube and HTTP CSP remained unverified. See the [results](docs/history/1.3.3/TEST_RESULTS.md).

### Subsequent changes under 1.3.3

- `37d27ff` (2026-10-18) changed the app name to `舞久雷庵` and removed the visible documentation and license links.
- `5ca3519` (2026-10-20) removed `wss://yabu.me/` from `default.json`. `5864837` (2026-10-28) corrected the trailing comma so the single-relay file parses.
- `2aa5a68` (2026-11-07) restored X status embeds using the sandboxed provider frame at `https://platform.twitter.com/embed/Tweet.html`, with origin and source checks and a link fallback.

## 1.3.2 · 2026-09-30

- Removed X/Twitter card embedding, provider script loading, the iframe bridge, dedicated CSS and diagnostics. X/Twitter page URLs remained ordinary links with their original spelling.
- Stopped reserving a rich-content slot for X/Twitter links, including `imeta` overrides. Later image, NIP-21, YouTube or `q` references remained eligible under the one-slot policy. Direct media hosts such as `pbs.twimg.com` still supported images.
- Replaced obsolete X embed tests with ordinary-link, no-widget/no-frame, mixed-content and depth regressions. Kept the other content tests.
- Removed the same-origin frame CSP allowance used by the deleted bridge and retained the YouTube player origin. Refreshed entry assets, module imports and SharedWorker to 1.3.2.
- Preserved `default.json`, moderation, accounts, storage formats, relays and other features. See [migration notes](docs/MIGRATION.md) for files removed in this update.

## 1.3.1 · 2026-09-30

### X embedded posts

- Loaded the official `platform.x.com/widgets.js` endpoint and allowed both X/Twitter platform and syndication hosts in the isolated child CSP.
- Installed and waited for `twttr.ready` before invoking the factory once, since script load alone does not signal API readiness.
- Measured the returned element without requiring an iframe in its light DOM. Waited for nonzero height with a deadline, handled missing ResizeObserver and ignored unrelated global errors.
- Retained ordinary links on failure, source/origin/token validation, opaque sandbox isolation, duplicate suppression and one-slot/depth-one limits. Rejected invalid readiness heights.
- Accepted the documented 220 px minimum and recognized status URLs with photo/video suffixes. Versioned the bridge URL and static modules as 1.3.1.
- Added `docs/x-embed-check.html` using the production renderer without account, mute, relay or storage access. External requests required explicit submission.
- Passed 295 Node tests, 103 content DOM checks, 31 X bridge/CSP checks and 8 diagnostic UI checks. The same X suite against 1.3.0 failed 16 of 31 checks.
- A live, unadapted browser test hit `ERR_BLOCKED_BY_ADMINISTRATOR` before navigation. Real X rendering remained **unverified**. The release treated mock results separately in `docs/TEST_RESULTS.md`.
- Kept `default.json`, persisted settings and account state unchanged.

## 1.3.0 · 2026-09-30

### Post content and embeds

- Parsed NIP-21 `note`, `nevent`, `npub`, `nprofile` and `naddr` references for existing post and profile cards. For `naddr`, the client queries the latest match by kind, public key and identifier. Added a dedicated hash route.
- Allowed **one embed per post across all types**. The first supported candidate in the text wins. Only the first NIP-21 URI is eligible and later ones remain clickable links. Failed lookups trigger no chain of further requests. When the text has no candidates, the first `q` tag supplies the quote.
- Suppressed expansion of Nostr references, images, X, YouTube and further reposts inside embeds. A repost’s original uses the slot. Cycles, malformed data, unavailable content and individual errors leave an explanation and a link while the list continues rendering.
- Supported HTTPS JPEG, PNG, WebP, GIF, AVIF, APNG and BMP images, query strings, and NIP-92 `imeta` fields `url`, `m`, `dim` and `alt`. A matching MIME type allows a URL in the text without a file extension. Added lazy loading, aspect ratio preservation, maximum width of 100%, maximum height of 520 px and a link on error.
- Used official widgets for X/Twitter status URLs in a local, opaque-origin sandbox isolated from the parent, settings and NIP-07. A refused creation, script failure, CSP block, timeout or narrow screen leaves a link.
- Recognized allowlisted YouTube `watch`, `youtu.be` and `shorts` URLs and used a responsive `youtube-nocookie.com` iframe. The parent loads no external script. A compatible player-message handshake and deadline determine success. This integration does not use the public IFrame JavaScript API and falls back to a link if the service protocol changes. Other video sites remain links.

### Reposts, quotes and traffic

- Added `kind:6` and `kind:16` to feed and profile reads. The reposting author appears above the original. The client verifies the ID and signature of original JSON in `content`. Empty or malformed content triggers an `e` or `a` tag lookup with kind and `k` checks.
- Marked `q` tags as quotes. A quote alone no longer counts as a reply when accompanied by a legacy `e` tag. A genuine reply can still contain a quote.
- Shared duplicate references within the current view and configured relay scope. Kept at most 512 entries in memory with no persistence. Each external media item initialized once per view and duplicates remained links. Long posts used replaceable sections of approximately 64,000 characters or 128 links to bound DOM growth.
- Cleaned up timers, observer targets, message listeners and players on navigation or element removal. The client ignored relay hints outside the selection. Manual timelines, three controls, a 30-post cap and profile-only persistence remained in place.
- Kept `default.json`, mute rules and storage formats. The default `https` and `nostr\:` patterns still hid matching posts. To see them, remove the relevant patterns in Settings and enable images.

### Verification and distribution

Passed **281 Node tests**, **275 Chromium checks** (176 existing and 99 new) and **9 localhost WebSocket checks**. Included 70 new parsing and lookup tests, 99 DOM checks and JSON results. A real browser confirmed that the X sandbox isolated the parent DOM and NIP-07. The UI tests simulated external images, X widgets and YouTube notifications. External services, production CSP, real extensions and public relays remained unverified. See the [results](docs/history/1.3.0/TEST_RESULTS.md).

Synchronized JS, CSS and SharedWorker at 1.3.0. A complete update for this version required `js/content/`, `js/ui/embeds.js` and `assets/embeds/`. Consolidated release history in this file.

## 1.2.3 · 2026-09-29

### Explanation of the earlier report

The user confirmed that the reported follower gap came from different relay settings in `mynostr_profile` and this client. Injecting delays, failures and concurrent actions into 1.2.2 reproduced separate issues fixed here. The configured endpoints and read relay count stayed unchanged.

### Accounts and writes

- Tracked login and logout generations so a delayed login cannot undo a logout or newer login. Even logging in again with the same key invalidates earlier pending signature requests.
- Copied the intended payload at the start and checked the account after waiting in the queue, after the extension responded and after signature verification. A change of account during a read for a follow, profile or public relay edit cancels the action before signing.
- Rechecked follow lists, profiles and public relay lists against all configured relays and compared any newer signed state already received in the current view. Empty or stale responses cannot roll state back. Invalid latest profile JSON stops the write instead of becoming an empty object.
- Applied only edited fields to the latest profile. Untouched and unknown fields survive. Saving without changes skips signing. Accounts without `kind:0` can create their first profile. Switching accounts closes the previous editor.

### Drafts, delivery and storage

- Prevented completion of a send from clearing a new draft started while it was pending. A late result after navigation or account change stays out of the new view.
- Registered signed events in the outbox before handing them to the transport, allowing the same event to be retried after a transport exception. Serialized concurrent storage updates to protect other pending events, combined simultaneous retries of the same event and retained acknowledgments.
- Reported outbox persistence failures and kept newer in-memory state after a failed write when disk data was stale. Normal reads still honor deletions in another tab. Outbox updates use Web Locks across tabs when available. Browser integration of cross-tab locking remained untested.
- Retained newer selected profiles in the current tab even when storage ran out. Persistence failures show a warning and the records may be lost on restart.

### Reads, interface and transport

- Separated batched post-ID reads by view generation and relay scope. The new screen neither runs nor retains the old queue. A failed lookup no longer reports a missing post.
- Prepared thread content and parent details before replacing the visible thread. Failed refreshes preserve the existing post and reply draft.
- Kept the previous follower list and read state when all refresh paths failed, avoiding a truncated list built only from older mutual relationships. Retries require explicit action.
- Recorded relative hash tab changes in history and fixed Back, Forward and Back after reload. A late WebSocket close from an old connection no longer terminates requests on its replacement.
- Prevented malformed data or invalid signatures from confirming an empty list during direct checks of the latest replaceable event.
- Finished pending requests and cleared timers on SharedWorker send exceptions, worker termination or message decoding errors. Later actions can use the in-tab pool. Events that may already have been sent receive no automatic retry.
- Validated array, boolean and number types in settings JSON. Invalid imports leave settings intact. Missing write permission during legacy migration allows startup with in-tab settings and a warning.

### Compatibility

`default.json`, mute logic and CSS were byte-for-byte identical to 1.2.2. The client kept three manual controls, at most 30 newly visible posts per action and persistence of fetched data only for `kind:0` profiles and their NIP-05 checks. Settings, login, draft and outbox storage keys and formats stayed unchanged.

### Verification and installation

Passed 211 Node tests, 176 Chromium checks (65 + 34 + 30 + 47) and 9 local WebSocket checks. Each of two extra pagination tests used 100 generated cases. Of the 47 new regression tests, 39 failed on 1.2.2. Fourteen extra UI checks also failed there. These counts include multiple assertions and do not measure distinct defects. See the [results, raw logs and scope](docs/history/1.2.3/TEST_RESULTS.md).

Public relays, real accounts, actual NIP-07 extensions and browser integration with native IndexedDB and SharedWorker remained unverified. URL restrictions prevented the native browser test from starting, so it was excluded from the pass count. The tests do not establish complete state coverage or complete retrieval across Nostr.

Replace the entire contents of `mikeryan/` from the full ZIP for this version. Entry point, JS references and SharedWorker all use 1.2.3. Keep a customized `default.json`, close old tabs and force a reload. No site data reset is needed. This file is the sole release history and no UPDATE file was added.

## 1.2.2 · 2026-09-29

### Further fixes for missing followers and mutual status

Version 1.2.1 still missed some followers and mutual indicators. Four concrete regression tests failed on the old version before these fixes. Earlier claims about preventing gaps never established complete coverage across all relays or real accounts.

- Stopped discarding the signed `kind:3` event from a reverse lookup. The client compares candidate results, direct queries and events already confirmed in the view, choosing the latest by creation time with ID as the tie-breaker. Empty or stale results cannot erase a newer follow. A newer signed unfollow excludes the candidate.
- Retried each missing author individually once even when a multi-author `kind:3` query returned nothing. A single empty response no longer classifies everyone as a non-follower. The profile optimization for empty results remains independent.
- Distinguished confirmed follows, confirmed non-follows and unknown status. Combined queries per person so one failure cannot remove everyone’s rows or mutual badges. People with signed follow evidence remain visible with a warning. Candidates without evidence can be rechecked explicitly.
- Gave each relay an independent follower-candidate cursor. Failed relays keep their position and healthy relays’ results remain visible. If a boundary check fails, earlier events carry over to `partial`.
- Checked up to 30 accounts followed by the profile owner directly to recover mutual follows missing from the reverse index. Deduplicated waiting candidates by public key, capped newly displayed people at 30 per action and excluded anyone with a newer confirmed unfollow while waiting.
- Refreshed existing mutual badges when either person’s `kind:3` changed. Rows without sufficient evidence show `相互未確認`.
- Added `未確認の候補を再確認` to retry unknown candidates 30 at a time without jumping pages. Kept the explicit profile refresh policy, mute rules, `default.json`, selected read relays, public relay editing, signing and storage formats. Added no endpoints, automatic reads or persistent list cache.

### Installation

Replace the entire contents of `mikeryan/` from the full ZIP for this version, including the new `js/social/followers.js`. The entry point, JS, CSS and SharedWorker references use 1.2.2. Preserve any custom `default.json` and force a reload without clearing site data. No UPDATE file was added.

### Verification and limits

Passed 162 Node tests, including 29 new relationship and follower regressions, and 129 Chromium checks covering persistence and existing behavior (65), missing data (34), mutual status and traffic (30). See the [four failures on 1.2.1](docs/history/1.3.0/relationships-before.tap) and the [archived results confirming the 1.2.2 baseline](docs/history/1.2.3/TEST_RESULTS.md).

Browser checks used signed public test fixtures and simulated WebSockets. Persistence tests disabled pacing with `MIKERYAN_TEST_FAST=1`. Separate Node tests checked actual spacing and refusal handling. No comparison used public relays, the user’s account, a real NIP-07 extension or production hosting. Queries use only configured relays. Missing events and undetectable gaps in their indexes may remain unrecoverable. The extra REQs for recovery checks change the basis for earlier traffic savings.

## 1.2.1 · 2026-09-29

### Fixes

- Fetched posts, notifications and follower candidates per relay and filter to avoid false end-of-history and saturation decisions from combined counts. Checked the older side of short responses and advanced only through the shared covered boundary. A detected same-second cap no longer causes a skip. Both directions resume their search on the next manual action.
- Preserved the list and cursor after a failed Latest even if some data arrived. Failed display preparation restores page state. Profile lookup failure no longer counts as a reason to hide an author under display rules.
- Showed follow and public mute rows before names and mutual status arrived. Supplementary lookup failures keep the rows with an unknown indicator and a retry control. The explicit refresh policy for saved profiles stayed unchanged.
- Kept the current candidate page pending when the latest follow state could not be confirmed. Retrying no longer skips ahead. The latest `kind:3` still excludes candidates who have unfollowed.
- Improved multi-author reads of current profiles, follows, public mutes and public relay lists. When relays process only some filters, individual lookups target missing authors. Retry depth and pacing are bounded, with no automatic loop after refusal.
- Raised limits for `kind:3`, `10000` and `10002` to 4 MiB and 50,000 tags, with 8 MiB incoming frames. Ordinary posts retain the 256 KiB cap. Oversized public lists now report a read failure instead of appearing empty.
- Finished REQs even when signature verification raised an exception. Distinguished incomplete and successful reads, prevented races between refresh and pagination and displayed progress.
- Preserved mute behavior, `default.json`, relay count and endpoints, login, settings, drafts and storage formats. Reads remained manual with a 30-item cap and profile-only persistence.

### Update and release history

Place the contents of `mikeryan/` from this version’s full ZIP at the same project path. Include the new `js/network/page.js` and update dependent JS, entry CSS and SharedWorker together to 1.2.1. Preserve a custom `default.json`. Force a reload without clearing site data.

Consolidated release history and migration notes here. Removed `UPDATE-1.1.0.txt`, `UPDATE-1.1.1.txt`, `UPDATE-1.1.1-files.json`, `UPDATE-1.2.0.txt` and `UPDATE-1.2.0-files.json` from the distribution. An overlay leaves old files behind, so remove those five if still present. No new UPDATE files or changed-file manifests are needed.

### Verification

The recorded run covered 133 Node tests, including 21 new missing-data regressions, and 65 Chromium UI checks plus 33 missing-data checks. The release recorded scope, logs and limitations in `docs/TEST_RESULTS.md`. Completeness remained unverified on public relays, real accounts, live NIP-07 extensions and production hosting. The traffic comparison table described earlier measurements from 1.2.0.

## 1.2.0 · 2026-09-24

Include the new `js/profiles/cache.js`, `relay-list.js` and `relays-view.js` when updating. In-memory profiles from 1.1.1 and earlier cannot migrate. Persistence begins with the first read of each person in this version. Editing a public relay list leaves connection settings alone. Site data can stay in place. Earlier 1.1.1 measurements are under `docs/history/1.1.1/`.

- Persisted only `kind:0` profiles and associated NIP-05 results in a dedicated store, preferring IndexedDB with localStorage as a fallback.
- Reused profiles until an explicit refresh, across all displays, restarts, logouts and relay configuration changes. No TTL or background update.
- Stopped automatic post and list reads on page visits and login. All pages use explicit controls. Retained three buttons, a 30-item limit and viewport-based navigation.
- Added editing of the account’s NIP-65 public relay list, including addition, deletion and usage flags. Changes apply to freshly read state, preserving unknown tags and other URLs without changing connection targets.
- Kept fetched lists and posts out of persistent storage and cleared the account’s lists on navigation. Retained settings, login, drafts and pending sends.
- Added 112 unit tests, 65 UI checks for this behavior and a four-condition traffic comparison against 1.1.1 including restart. Documented coverage limits for native IndexedDB, SharedWorker and other integrations.
- Updated JS, CSS and SharedWorker to 1.2.0 and moved earlier measurements to `docs/history/`.

The entries below describe storage behavior at the time of each release.

## 1.1.1 · 2026-09-24

The update requires `js/network/profile-batch.js`. The full package supports a new installation. The original changes-only ZIP cannot run alone. Deploy the related modules together and keep custom `default.json`, login, settings and drafts.

- Replaced per-author kind-0 filters with bounded author-list batches and shared the REQ with page-scoped own reactions.
- Shared the repository’s pending metadata work across feed, profile and list views. Queried only unknown authors.
- Retained valid profiles in tab memory only. Reload, logout and account changes cleared reuse. A change of relay scope, an explicit refresh or a read before a write bypassed reuse. Fetched data did not persist.
- Recovered missing profiles only on the affected relay, once, without resending reactions or authors already returned. A refusal or timeout stopped recovery. There was no retry loop or caching of negative results.
- Kept the three viewport-anchored 30-post buttons and other interface choices unchanged.
- Read posts and likes afresh and kept full latest-state checks before profile or follow writes.
- Added signed 30-author network benchmarks against unchanged 1.1.0 sources and failure, scope and refresh regressions. See the [results](docs/history/1.1.1/TEST_RESULTS.md) and [traffic measurements](docs/history/1.1.1/TRAFFIC.md) for coverage limits.
- Versioned all JS module imports, entry CSS and SharedWorker as 1.1.1. Storage and defaults stayed unchanged.

## 1.1.0 · 2026-09-24

Version 1.1.0 left the 1.0.x IndexedDB database unused and intact. Process any pending sends there with the old version before updating. Starting with 1.1, pending sends use localStorage. If the HTML is stale, force a reload without clearing site data.

- Restored the manual controls `下に読み込む`, `上に読み込む` and `最新を読み込む`.
- Used actual visible post anchors and showed at most 30 posts per action.
- Kept controls sticky on desktop and mobile and preserved reading position on insertion.
- Bounded nearest-newer searches and retained only scalar continuation cursors.
- Removed fetched-data and response caches, IndexedDB access, old timeline controls and the right-side network card.
- Fetched only the selected page, batched names and own reactions, shared active connections and concurrent identical requests, and closed finite subscriptions at EOSE.
- Kept public-key login, settings, drafts and authored pending sends.
- Removed duplicate refresh requests and versioned all JS imports, CSS and SharedWorker.
- Added viewport and no-cache browser regressions. See `docs/TEST_RESULTS.md` at `88ec5b5` for executed tests and limitations.

## 1.0.1 · 2026-09-24

### Profile editor

- Fixed the profile button failing before the dialog opened. Assigning to read-only `textarea.type` throws in an ES module. Only `input` elements now receive a `type` property.
- Moved the editor into `js/profiles/editor.js`, kept the existing export from `profiles/view.js` and wrapped the opening action in the normal error handler.
- Submitted through the form handler, including Enter in a single-line field. Avoided `method="dialog"`, which can dismiss a form without saving it.
- Showed rejected or failed saves inside the modal, preserved the entered values and allowed retries. Disabled duplicate submissions and dismissal during a save.
- Retained existing profile fields, signing and relay publication behavior. Opening the editor performed no additional relay query.

### Interface

- Removed the header slogan, promotional sidebar card and footer slogan.
- Used a single-line header and the functional heading `通信状況`.
- Removed promotional headings from the documentation and used a plain login prompt.
- Kept search, relay counters, settings, navigation and help links.

### Tests

- Corrected the offline browser harness to preserve ES-module strict behavior. Its old non-strict transformation silently ignored the invalid property write, which is why the 1.0.0 profile-edit test missed this defect.
- Added `tests/browser_profile.py` using native ES modules loaded through local Blob URLs, native browser form controls and the actual ProfileView button. Only module and asset URLs and repository and social services were adapted for the test.
- Re-ran 52 Node unit tests, 24 strict-mode offline browser checks and 14 native module/profile regression checks. All passed, with Chromium used for the browser tests.
- Real extensions, public relay acceptance, Firefox and production hosting remained unverified. No real account was accessed and no public event was published.

### Updating

Copy the contents of `mikeryan/` over the existing project and redeploy. The changes-only archive for this version contained changed and new files with the same directory layout and required an existing installation. Neither archive deleted files.

Deploy the new `js/profiles/editor.js` together with `view.js`. The `default.json` file, relay settings, storage key prefixes and login persistence format were unchanged. Preserve deployment-specific changes to `default.json`. After deployment, reload without using old cached scripts. Browser storage can stay intact.

## 1.0.0 · 2026-09-24

Reconstructed from the initial source, README and test report at `24396a0` and the follow-up commit `10275ba`.

- Combined `mynostr` and `mynostr_profile` into one static GitHub Pages client. The initial site offered Global and Home timelines, notifications, posts, threads, replies, likes, profiles, follow lists, public mutes and relay lists.
- Supported anonymous reads and NIP-07 signing, public-key login restoration, local drafts and manual retries of pending signed events. Incoming events underwent ID and signature checks.
- Shared relay connections across tabs where SharedWorker was available. Batched profile lookups and cached fetched posts, pages, profiles, lists and NIP-05 checks.
- Migrated eligible same-origin legacy settings and public keys while keeping the old keys in place. Paths had separate storage namespaces.
- The original report recorded 52 Node tests and 24 offline Chromium checks passing with fixtures and adapters. Native browser integration, real extensions, public relays and live Pages deployment remained unverified. See 1.0.1 for the original profile editor test limitation.
- The first commit included an optional Pages workflow for `dist/`. Commit `10275ba` removed `.github/workflows/pages.yml` on the same day without changing the application version.
