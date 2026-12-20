# Architecture of 1.3.0

## Navigation and reads

`App.render` draws the screen and the restored account. `FeedView.init` draws an unread state without connecting. `ProfileView.init` gets kind:0 from disk through `cachedProfiles` and puts a fetch button on the selected tab. Threads wait for the reader to request the root post.

For a signed-in user the first read on Home, Global or Notifications calls `ensureAccount` → `Social.loadAccount`. The latest kind:3 and kind:10000 for that account determine the Home author filter and display rules. Known kind:0 profiles come from storage. Navigation discards account lists until the next explicit read. Preflight checks for posting, following and editing a profile or public relays are separate explicit actions.

The visibility observer in `Identity` fills in information from disk without relay or NIP-05 requests. The browser can fetch image URLs independently.

## Profile store

`ProfileCache` accepts only kind:0. The database `mikeryan:v1:<path>:profiles` includes the deployment path. Its `profiles` store uses the public key as primary key. Settings have a separate namespace and API.

Each record is `{version:1, pubkey, event, savedAt, verification}`. It retains the original signed event. On disk reads the client checks content, public key, kind, event ID and signature. A verification result belongs to a specific event ID, public key and identifier. It cannot transfer across authors or revisions. The next explicit read can repair an unusable record.

Profiles have no TTL, background refresh or invalidation on relay changes. All consumers use `cachedProfiles`. The `profileRecords` map keeps up to 2,000 authors in memory. Eviction leaves the persistent record available for a later disk read. Public metadata survives logout.

Ordinary `replacementRead(0)` checks disk first. Known authors need no REQ. Unknown authors share a filter and `rememberProfiles` saves valid kind:0 results. Only a successful explicit `fresh:true` request updates a known profile. Incidental older records cannot replace it. Valid partial results for unknown authors can persist. Missing or invalid results create no negative cache entry.

An explicit refresh compares the stored and incoming records inside a transaction and saves only a newer revision. Ties use NIP-01 ID order. This protects against stale writes by another tab. The localStorage fallback lacks IndexedDB transaction guarantees, and open tabs receive no automatic refresh notification.

If storage fails, the UI warns and continues with the data it received. Only successful writes count toward disk persistence. Without browser storage, data remains in memory.

## NIP-05

When enabled, verification runs on the first profile fetch. The record stores the outcome (match, mismatch or unavailable) and timestamp. The badge identifies the saved result. `プロフィールを更新` reruns verification after a successful kind:0 refresh. Neither the full HTTP document nor NIP-05 relay information enters a general cache. Searching by NIP-05 explicitly resolves a public key separately from rendering saved metadata.

## View lifetime

`Repository.events`, `EventPager.events`, replaceable follow, mute and public relay events and the set of likes belong to the current view. `beginView` clears everything except kind:0, including the current account's lists. A new view never restores completed post, page or list reads. General Storage accepts only outbox and health keys.

Settings, the login public key, drafts, pending signed writes and relay cooldowns use the existing APIs. A pending kind:10002 event in the outbox represents an authored write awaiting retry.

## Public relay edits

The client prefers NIP-65 kind:10002 and reads legacy relay JSON from kind:3 only after a successful lookup establishes that kind:10002 is absent. A signed empty kind:10002 list takes precedence over legacy data.

`Social.changeRelay` permits only the owner to edit. Under the write lock it rechecks all configured relays, then applies an addition or removal to the latest tags. It preserves unknown tags, content, other URLs and read/write flags. Adding a duplicate or removing an absent URL requires no signature. Changes use the NIP-07 and outbox path.

Public profile relays are independent of `Settings.value.relays`. Neither an edit nor an NIP-65 hint adds a connection automatically.

## Paging and transport

In 1.3.0 the top and bottom posts visible in the DOM determine position. Three controls retain the 30-item limit. Directional reads restore the same post's screen coordinates after insertion. NIP-01 since/until bounds are inclusive and limited responses arrive newest first. A read toward newer posts makes up to six range queries. Dense same-second searches stop at 1,600 per filter. Total received items can exceed 30.

After the posts REQ a single request combines unknown profiles and the user's own kind:7 reactions on that page. Known profiles stay out of the filter. Anonymous users with all authors known need no decoration REQ. For signed-in readers the likes query remains, so fewer kind:0 lookups can leave the REQ count unchanged.

`batchQuery` groups metadata and related queries in a shared 60 ms queue. The pool coalesces identical in-flight requests only. Same-version tabs share connections through SharedWorker where available, otherwise each tab uses a local pool. EOSE, timeouts and termination close subscriptions with CLOSE. There is no polling or mechanism to bypass refusals or rate limits.

Latest-event lookups group up to 100 authors per kind (0, 3, 10000 or 10002). Missing profiles get one follow-up per relay in groups of 20 filters. Remaining individual filters get one separate check. Missing public lists get one individual check per author, even after an empty result for multiple filters or authors. A successful empty response for one profile does not cause endless retries. Refusal or timeout ends work on that relay.

For `page:true` reads of posts, notifications or follower candidates, each filter runs separately. `sources` records coverage per relay and filter. For short responses `network/page.js` makes up to two additional REQs to probe older seconds and revisit the boundary second. Directly inserting the single older probe could skip same-second items, so it stays out of the displayed page. `EventPager.safePrefix` accepts results only down to the newest boundary among incomplete sources.

A partial failure on Latest prevents commit even when events arrived. A DOM preparation error restores the cursor with `snapshot/restore`. When incomplete names are hidden, the client distinguishes a failed profile read from a fetched profile without a name. The reader can retry without changing preferences or mutes.

## Relationship evidence

The follow and public mute lists treat primary data and decoration as separate operations. `FollowerDirectory` in `social/followers.js` maintains one `EventPager` and cursor per read relay. A failed relay retains its position while other relays can supply signed candidates. `network/page.js` preserves signed events as partial results if a boundary check fails. A follower list represents people, so these partial candidates can still support relationship checks.

A second route directly queries up to 30 known contacts from the owner's kind:3 to supplement reverse-index results. Candidates from multiple relays or direct reads merge by public key. A click displays up to 30 queued people without requesting more while the queue suffices.

`Social.followingBack` isolates individual queries with `Promise.allSettled`. It compares signed reverse evidence, direct results and the newest kind:3 in the view by timestamp and ID. For compatibility it returns a Set with `contacts`, `unknown`, `incomplete` and `complete`. Positive evidence can coexist with incomplete recent checks. An empty response cannot supersede signed evidence. A newer signed list that omits a contact can supersede an earlier positive relationship.

A manual button rechecks up to 30 uncertain candidates at a time. Later signed unfollows apply to queued and displayed people. `App` invokes `Identity.updateFollows` on every kind:3 replacement, including other people's events. Navigation discards this state. The client never persists these lists, polls for changes, adds relays or follows NIP-65 hints automatically.

NIP-01 provides neither a guaranteed total nor an ID cursor. A silent fixed cap cutting only the final same-second group can be undetectable. Searches remain within selected relays. When the client detects an unresolved cap it stops and warns.

## Asynchronous work and failures

Session tracks a login generation and copies the requested signing data at invocation. It checks public key and generation around the signing queue, extension calls and verification. Social captures the same identity before reads and checks it again before signing. It considers both all configured relays and newer signed state already in view.

A successful post clears only input matching the submitted draft. The editor sends changed fields only. The client prepares required thread data and the first follower page before removing the previous view. If all routes fail, the old view remains available for a manual retry. Event-ID batches retain their original view generation and destinations, preventing late results from leaking into the next view.

The outbox records signed writes before transport. Storage updates run serially with cross-tab exclusion for the same store where Web Locks are available. Identical in-flight retries coalesce. Failed writes remain in tab memory without a success indication. Ordinary storage reads respect removals by other tabs.

A stopped SharedWorker or a messaging exception fails pending requests. Only subsequent explicit actions use the tab-local pool. A publication of uncertain outcome never repeats automatically. Late close notifications from an old socket cannot terminate requests on a replacement connection. The current browser history entry stores depth and hash so normal anchor navigation supports Back.

## One embed per post in 1.3.0

`content/references.js` parses URIs, URLs, imeta, q and repost tags without I/O. `contentPlan` selects one slot in body order. Only the first syntactic NIP-21 URI qualifies, even if invalid. With no body candidate it uses a q tag. The original text and ordinary links remain.

`Posts.render` isolates errors per post and passes `depth:1` for an embed. Repost originals use the same slot. Depth 1 expands neither media nor further reposts. Ancestor IDs prevent cycles. Reposts show the wrapper author above the original card and its controls. npub/nprofile use `Identity.userRow`.

`ContentResolver` shares up to 512 promises by view generation and configured relay scope. note and nevent share an ID lookup, with nevent author and kind constraints checked per caller. A signed wrapper cannot vouch for its embedded JSON. The client independently verifies the inner ID and signature. Failures are shared only during that read. The next explicit read can retry. Nothing persists. `Repository.address` resolves naddr with kind, author and #d and selects the newest match. Relay hints cannot replace configured destinations.

`ui/embeds.js` provides a 15-second deadline, link, error state and cleanup per embed. Explicit reads fetch Nostr references as posts are created. Scrolling initiates no relay read. IntersectionObserver defers images and external frames until near the viewport. Images also use `loading=lazy`. Only one instance per image URL, YouTube ID or X status ID initializes within a view. Later instances remain links. Limits govern rendered size and initialization count, leaving remote file size unrestricted.

In this version the sandbox at `assets/embeds/x.html` calls the official `widgets.createTweet`. Omitting `allow-same-origin` gives it an opaque origin distinct from the parent. The client checks message source, `origin=null` and an instance token, then limits height to 1,000 px. Creation failures including X CSP, cookies or blockers fall back to a link.

The YouTube URL uses youtube-nocookie.com, an allowed host check and an 11-character ID. A bounded postMessage exchange receives onReady/onError without third-party JavaScript in the account document. It checks source and exact origin. A load event alone cannot establish readiness. Up to 20 browser messages at 500 ms intervals require no relay polling. This compatibility protocol differs from the public JavaScript API and may change. Without notifications a link replaces the frame after 15 seconds. The historical run did not establish live service compatibility. The Referer carries only the origin. The client continues to watch onError after readiness, and readers can close the frame manually.

Links use allowed protocols. Images require HTTPS. Arbitrary URLs cannot generate HTML or iframes. Long text uses replaceable windows of about 64,000 characters and 128 links without retaining old DOM or splitting ordinary URLs. q-tag links also stop at 128.

## References

The project consulted [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md), [NIP-02](https://github.com/nostr-protocol/nips/blob/master/02.md) and [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) on 2026-09-29. Earlier notes cite [NIP-05](https://github.com/nostr-protocol/nips/blob/master/05.md) on 2026-09-24. The app never fetches these documents at runtime.

Content references include [NIP-21](https://github.com/nostr-protocol/nips/blob/master/21.md), [NIP-19](https://github.com/nostr-protocol/nips/blob/master/19.md), [NIP-18](https://github.com/nostr-protocol/nips/blob/master/18.md), [NIP-92](https://github.com/nostr-protocol/nips/blob/master/92.md) and [YouTube player behavior and errors](https://developers.google.com/youtube/iframe_api_reference).
