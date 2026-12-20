# Architecture

## Navigation and read scope

`App.start` loads settings and saved account data, creates the network client, repository and views, then starts the hash router. History entries retain a session marker, depth and hash so Back also handles normal anchors. Resolving `#/me` replaces the current history entry to avoid a redirect loop.

Opening a view creates no relay connection by default. With `preconnectRelays` enabled, Home, Global and Notifications can prepare each selected read URL once per document. The pool skips busy, open, connecting or suspended relays. No REQ or AUTH is sent. A manual read can reuse the handshake. Idle sockets close after 120 seconds without a reconnect timer.

- The first signed-in Home read calls `Social.loadAccount({feed:true})` for follows and public mutes together. Global and Notifications do not need follows.
- With several read relays, the app checks public mutes before reading the page. With one, Global and Notifications can request the account's kind:10000 alongside posts. An empty component is checked separately. The list never enters post counts or timestamps. Muted posts still count. A failed required check, invalid signature or account change prevents commitment of an unverified page.
- The owner’s profile can share a read with page authors. `Identity` observes visibility only to fill in saved profiles. Separate browser requests can load images. Threads and pre-write checks require explicit actions.
- `beginView` drops non-profile state, including account lists. `Repository.events` and `EventPager.events` hold current-view data. Event-ID batches capture the generation and destinations so late results cannot populate another screen. Thread content and first follower pages are prepared before replacing visible data. A total failure leaves the reader able to retry.

## From a click to a confirmed page

All directions call `FeedView.read(direction)` → `EventPager.load(direction)` → `EventPager.fetchPage()`. The pager maintains the fetched edges in `js/feed/pagination.js`. The view in `js/feed/view.js` handles profiles, notification checks, moderation, incremental display and reading position. `PageRange` in `js/feed/range.js` determines filters and continuous coverage for each operation.

`Settings.currentBatchSize()` checks the path-specific saved count on each click without importing another tab’s relay or mute settings. The pager freezes `batchSize` (1–200, default 30) before any asynchronous work. Duplicate IDs count once. Sorting uses descending timestamps and ascending IDs for ties. Hidden items consume page slots before moderation. Local authored posts remain outside the boundary index in `localIds` until a contiguous relay read confirms them. Scroll position only affects layout.

### Direction and bounds

- Latest starts at the current second and asks for one extra event to detect a cut within a second. Only a successful read replaces the list. If the first page ends within its newest second, Down can retrieve the remaining larger IDs.
- Down includes the oldest known second and skips IDs already fetched. For each unfinished relay/filter pair, `commonFloor` finds the newest of the reported oldest boundaries. The pager accepts only the prefix covered by every source.
- Up first asks from the newest fetched second through now. If the reply contains only the newest end of the interval, the next upper bound uses observed density as an estimate. Only source coverage can establish completeness. Within one click the range can join verified, adjacent whole-second intervals and accept up to the page size nearest the anchor. Empty replies never move the post timestamp to now.
- NIP-01 `since` and `until` are inclusive. Reaching just the first known ID at the anchor second can miss a late ID between known events. Up checks through the last known ID and can isolate the anchor second even for a page-sized response such as one anchor and 29 new posts. Once the newest second has been fully read, late IDs on either side can qualify.

Each click allows up to ten range queries for Up and six for Down or Latest. Individual filter limits stop at 1,600. Multiple relays, filters and repair probes can raise actual REQ counts. A repeated capped prefix or unresolved boundary stops with a warning. When a blocked continuation is retained, the same anchor and second cannot immediately restart the probe loop. NIP-01 offers no total count or exclusive ID cursor. Silent caps limited to the final second can remain undetectable.

### Relay coverage and short responses

For `page:true`, `RelayPool.query` separates filters for posts, notifications and follower candidates. Each relay/filter contributes a `sources` record. The pool waits for the slower sources and can reuse a single source's already sorted, unique result. Transport failure prevents committing even a nonempty Latest. Explicit refusal removes that source from the current operation if another source succeeds. Universal refusal differs from a complete empty page.

For short results, `js/network/page.js` can send up to two boundary repair REQs per filter. A multi-second downward response revisits the last second, allowing for the missing count and the already received prefix of that second. If it makes no progress, a one-event probe checks for older history. A single-second downward result reverses this order. An upward result confined to a second above the lower bound may come from a relay lacking the anchor. The repair can overlap below `since` to distinguish a capped reply from a short interval. An older probe is evidence only. Inserting it into the page could skip unseen same-second events.

### Rendering and rollback

`beginRead` keeps the previous list. Direct inserts during the read are tracked separately so a delayed Latest or failed read cannot erase an authored post. `commitRead` applies the accepted changes. `rollbackRead` restores the prior state if required profile reads or rendering preparation fail. A disposed view stops work and suppresses errors from the old route.

Non-notification feeds look up saved author profiles in parallel. If more profiles are needed, known eligible rows can appear while other rows and unchecked reply previews wait. Controls become usable before NIP-05 finishes. Verification results apply per author, with updates grouped by animation frame and deferred during another pending read. The app rechecks existing cards when profile IDs, verification, settings or mutes change. Otherwise it evaluates only additions, locates insertion points by binary search and inserts adjacent runs without moving existing cards.

`FeedView.showStatus` compares fetched IDs with rendered IDs. `Moderation.hiddenReason` counts the first matching reason per event. Public-key mutes come from settings and public p tags in the account's kind:10000. They override NIP-05 exemptions, as do name or body rules ending in `[[@]]`. Eligible verified profiles may bypass ordinary name, content and incomplete-profile filters. Notifications still honor key mutes while skipping those other filters. Profile posts and threads check public mutes on explicit signed-in reads. Parent previews also apply display rules.

A visible first card below the controls needs no scroll correction. Further down, the view preserves a visible card’s position as new rows enter. `新着へ` jumps to the newest visible addition locally. A later verification result can affect visibility without changing the fetched count.

## Requests and connections

`batchQuery` normally groups metadata for 60 ms. A complete group of outstanding profile lookups for a manual page can flush immediately. Known authors require no profile request. The pool coalesces identical in-flight requests and discards finished results. Same-version tabs can share connections through SharedWorker. SharedWorker retains cooldowns in memory only until shutdown. A tab-local pool can save them through localStorage. Worker or messaging failures reject outstanding work. Only later explicit operations use the tab-local fallback. Publication of uncertain outcome never repeats automatically.

The normal gap is 1,200 ms per relay. With `fastFeed` enabled, manual pages and required profile or list lookups can borrow up to three intervals. With immediate responses at the default gap, send times in milliseconds are 0, 200, 400, 600, 1,200, 2,400 and 3,600. Repeated clicks and intervening ordinary requests cannot reset the allowance. Writes, authentication and ordinary queries keep regular pacing. Rate limits suspend requests even when announced during preconnection or a queued delay. Authentication must match the challenge on the same open socket.

EOSE, timeout or termination sends CLOSE when possible. A server CLOSED needs no second close. Closing a pool cancels queued delays and pending verification waits, clears in-flight entries and prevents stale completions from deleting newer work. Old sockets cannot end requests on replacement connections. No periodic polling runs.

A recognized kind or permission refusal ends the relay's part of the operation as `ignored`. Remaining repair requests and queued verification stop for that relay. A later explicit operation can ask again. Follower discovery keeps a refused path finished until refresh. Required pre-write and duplicate checks cannot treat a rate-limited relay as proof of absence.

Latest kind:0, 3, 10000 and 10002 lookups group up to 100 authors per kind. Only unbounded latest-state filters qualify. On partial profile replies, the client indexes returned authors on each relay and groups missing-author filters in sets of 20. It can isolate unresolved individual filters once. Public lists get individual checks even after an empty combined reply. A completely empty profile reply does not trigger this repair loop. Refusal or timeout stops work on the affected relay.

For a page or metadata batch, `verifyForPage` can share up to 1,600 verification results across relays and repairs within one query. It checks shape and filter first. A repeated ID alone is insufficient. Sharing requires equal serialized events including signatures and extra fields. Different copies get separate checks. Invalid results are discarded. Each source retains its own coverage. The public-data BIP-340 verifier reuses only fixed-generator tables and never processes private keys. Later explicit reads reverify signatures.

## Profile store

`ProfileCache` accepts only kind:0. The database `mikeryan:v1:<path>:profiles` includes the deployment path. Its `profiles` store uses the public key as primary key. Settings have a separate namespace and API.

Each record is `{version:1, pubkey, event, savedAt, verification}`. It retains the original signed event. On disk reads the client checks content, public key, kind, event ID and signature. A verification result belongs to a specific event ID, public key and identifier. It cannot transfer across authors or revisions. The next explicit read can repair an unusable record.

Profiles have no TTL, background refresh or invalidation on relay changes. All consumers use `cachedProfiles`. The `profileRecords` map keeps up to 2,000 authors in memory. Eviction leaves the persistent record available for a later disk read. Public metadata survives logout.

Ordinary `replacementRead(0)` checks disk first. Known authors need no REQ. Unknown authors share a filter and `rememberProfiles` saves valid kind:0 results. Only a successful explicit `fresh:true` request updates a known profile. Incidental older records cannot replace it. Valid partial results for unknown authors can persist. Missing or invalid results create no negative cache entry.

An explicit refresh compares the stored and incoming records inside a transaction and saves only a newer revision. Ties use NIP-01 ID order. This protects against stale writes by another tab. The localStorage fallback lacks IndexedDB transaction guarantees, and open tabs receive no automatic refresh notification.

If storage fails, the UI warns and continues with the data it received. Only successful writes count toward disk persistence. Without browser storage, data remains in memory.

Up to 200 concurrent accesses for distinct authors in the same mode can share one IndexedDB transaction without a batching timer. A repeated key or mode change opens a new transaction to preserve ordering. Writes resolve on commit.

## NIP-05

When enabled, verification runs on the first profile fetch. The record stores the outcome (match, mismatch or unavailable) and timestamp. The badge identifies the saved result. `プロフィールを更新` reruns verification after a successful kind:0 refresh. Neither the full HTTP document nor NIP-05 relay information enters a general cache. Searching by NIP-05 explicitly resolves a public key separately from rendering saved metadata.

## Public relay edits

The client prefers NIP-65 kind:10002 and reads legacy relay JSON from kind:3 only after a successful lookup establishes that kind:10002 is absent. A signed empty kind:10002 list takes precedence over legacy data.

`Social.changeRelay` permits only the owner to edit. Under the write lock it rechecks all configured relays, then applies an addition or removal to the latest tags. It preserves unknown tags, content, other URLs and read/write flags. Adding a duplicate or removing an absent URL requires no signature. Changes use the NIP-07 and outbox path.

Public profile relays are independent of `Settings.value.relays`. Neither an edit nor an NIP-65 hint adds a connection automatically.

## Relationship evidence

The follow and public mute lists treat primary data and decoration as separate operations. `FollowerDirectory` in `js/social/followers.js` maintains one `EventPager` and cursor per read relay. A failed relay retains its position while other relays can supply signed candidates. `js/network/page.js` preserves signed events as partial results if a boundary check fails. A follower list represents people, so these partial candidates can still support relationship checks.

A second route directly queries up to 30 known contacts from the owner's kind:3 to supplement reverse-index results. Candidates from multiple relays or direct reads merge by public key. A click displays up to 30 queued people without requesting more while the queue suffices.

`Social.followingBack` isolates individual queries with `Promise.allSettled`. It compares signed reverse evidence, direct results and the newest kind:3 in the view by timestamp and ID. For compatibility it returns a Set with `contacts`, `unknown`, `incomplete` and `complete`. Positive evidence can coexist with incomplete recent checks. An empty response cannot supersede signed evidence. A newer signed list that omits a contact can supersede an earlier positive relationship.

A manual button rechecks up to 30 uncertain candidates at a time. Later signed unfollows apply to queued and displayed people. `App` invokes `Identity.updateFollows` on every kind:3 replacement, including other people's events. Navigation discards this state. The client never persists these lists, polls for changes, adds relays or follows NIP-65 hints automatically.

## Signing and delivery

Session captures the public key and generation and copies the requested template before entering its signing queue. Restoring the account provides no signing permission. Each new signature checks the current extension key before disclosing the draft. The client copies the signed fields, checks author, kind, timestamp, content and tags against the request and verifies the event ID and signature. Account switches cancel unsigned work. Once a send has started, acknowledgments still belong to the original account. Social captures the account and relay settings before preflight reads and checks them again before delivery. List and profile edits merge changes into the latest signed state, taking account of newer data in the view.

While an identical post is pending, resubmission from a reopened composer shares the original operation. The composer ignores send actions during IME composition. A confirmed send clears only the matching draft. A storage failure leaves unsaved text available in the current tab across navigation. Reloading can lose that text.

The outbox records the signed event before transport. For ordinary writes and retries, a Web Lock per event covers transmission through saving the result. A second tab cannot start a concurrent send for that ID. Without Web Locks, duplicate suppression only covers the current tab. Separate storage locks serialize edits to the outbox. Each configured relay gets the same event in parallel, irrespective of the read count. Only confirmations for the selected destinations count. One acceptance establishes success there. Explicit refusals are final for that event. Missing or malformed outcomes remain uncertain. When all refuse, the draft or edited value stays available. Explicit `retryable:true` transport failures outrank reason prefixes. Legacy refusal strings remain excluded from retry.

The general Storage API accepts only outbox, relay health and reaction reply records. A failed ordinary write can remain in tab memory with a warning. Normal reads respect other tabs' deletions. Explicit retries compare the selected event and delivery details with the stored record, verify the event and target unresolved relays only. Existing signed retries require no fresh signature.

### Notification reactions

Only explicit notification reads reconcile likes for eligible top-level kind:7 events among kinds 1, 6, 7 and 16 matching #p. The final p tag and ownership of the event identified by the final e tag determine eligibility. Ordinary feeds require no like-state query. `ReactionReplies` tracks `idle`, `checking`, `sending`, `liked`, `pending`, `rejected` and `error`. A pending send cannot create a new signature. Accepted likes turn red. All-refused replies remain unconfirmed and disabled.

The separate `reaction-replies:<pubkey>` ledger retains the authored event, signed incoming reaction and outcomes without expiry. Existing likes fetched from relays remain in memory. [Security and privacy](SECURITY.md) describes cross-tab locking, NIP-25 tags, duplicate checks, retry limits and the distinction between stored evidence and a read cache.

## Content and embeds

`js/content/references.js` parses URIs, URLs, imeta, q and repost tags without I/O. `contentPlan` selects one slot in body order. Only the first syntactic NIP-21 URI qualifies, even if invalid. With no body candidate it uses a q tag. The original text and ordinary links remain.

`Posts.render` isolates failures per post. The root has depth zero. `Embeds.mount` allows one direct child at depth zero or one. A repost original consumes one level, with the wrapper author above its card. At depth two all further references remain links. Ancestor IDs reject cycles. npub and nprofile use `Identity.userRow`.

`ContentResolver` shares up to 512 promises by view generation and configured relay scope. note and nevent share an ID lookup, with nevent author and kind constraints checked per caller. A signed wrapper cannot vouch for its embedded JSON. The client independently verifies the inner ID and signature. Failures are shared only during that read. The next explicit read can retry. Nothing persists. `Repository.address` resolves naddr with kind, author and #d and selects the newest match. Relay hints cannot replace configured destinations.

`js/ui/embeds.js` provides a 15-second deadline, fallback link and cleanup per embed. An explicit read resolves Nostr references when creating posts. Only images and external frames wait for visibility through IntersectionObserver. Images use `loading=lazy`. Identical media can initialize in each post independently. Display limits leave remote file size unrestricted.

X status URLs use a platform.twitter.com frame with source and origin checks on size and render messages. Ordinary X pages remain links. Direct images such as pbs.twimg.com use the usual image path.

The YouTube URL uses youtube-nocookie.com, an allowed host check and an 11-character ID. A bounded postMessage exchange receives onReady/onError without third-party JavaScript in the account document. It checks source and exact origin. A load event alone cannot establish readiness. Up to 20 browser messages at 500 ms intervals require no relay polling. This compatibility protocol differs from the public JavaScript API and may change. Without notifications a link replaces the frame after 15 seconds. Live service compatibility depends on provider behavior. The Referer carries only the origin. The client continues to watch onError after readiness, and readers can close the frame manually.

Links use allowed protocols. Images require HTTPS. Arbitrary URLs cannot generate HTML or iframes. Long text uses replaceable windows of about 64,000 characters and 128 links without retaining old DOM or splitting ordinary URLs. q-tag links also stop at 128.

## References

Earlier project notes cite [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) on 2026-12-12, [NIP-10](https://github.com/nostr-protocol/nips/blob/master/10.md) on 2026-11-30, [NIP-07](https://github.com/nostr-protocol/nips/blob/master/07.md) and [NIP-25](https://github.com/nostr-protocol/nips/blob/master/25.md) on 2026-11-11, [NIP-02](https://github.com/nostr-protocol/nips/blob/master/02.md) and [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) on 2026-09-29, and [NIP-05](https://github.com/nostr-protocol/nips/blob/master/05.md) on 2026-09-24. The app never fetches these documents at runtime.

Content references include [NIP-21](https://github.com/nostr-protocol/nips/blob/master/21.md), [NIP-19](https://github.com/nostr-protocol/nips/blob/master/19.md), [NIP-18](https://github.com/nostr-protocol/nips/blob/master/18.md), [NIP-92](https://github.com/nostr-protocol/nips/blob/master/92.md) and [YouTube player behavior and errors](https://developers.google.com/youtube/iframe_api_reference).
