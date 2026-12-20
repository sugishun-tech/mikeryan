# Test results for 舞久雷庵 1.3.5

On 2026-11-11 the supplied 1.3.4 gained the ability to like a received like or reaction in Notifications only.

## Results

| Check | Result |
| --- | --- |
| Node suite | 387 passed, 0 failed, 0 skipped in `unit-tests.tap` |
| Notification reply delivery and persistence | 33 of the above passes |
| DOM checks for post controls, notifications and Settings retries | 8 of the above passes |
| Syntax, relative references and entry assets | `npm run check` passed for 39 modules |
| Static site generation | `npm run build` passed |
| Added Python suite and fixture generator | Syntax passed |
| Whitespace | `git diff --check` passed |
| Browser tests | Chromium launch blocked, excluded from passes |

The run used Node.js v24.22.1. The standard `npm test` suite required only Node. The signing tests exercised Session, BIP-340 verification, Storage and Social with 117 fixtures signed in advance using public deterministic test keys. Additional Python libraries were needed only for browser tests and optional fixture regeneration.

## Regressions checked

- A heart appears only on another author's top-level kind:7 notification with the account in its last p tag and a valid event ID in its last e tag. Ordinary posts, replies, reposts, embeds and threads have no heart.
- The client verifies the received reaction's signature and the account's ownership of its direct target before sending. A p tag naming the account alone cannot authorize a reply.
- The NIP-25 reply has kind:7 and `content:"+"`. Its e tag names the received reaction, its p tag names that author and its k tag contains `"7"`. It inherits no original-post tags.
- A reader can like incoming likes, empty-content reactions, emoji and custom emoji. Existing likes count only when content is `"+"` or empty. An ancestor tag alone cannot match the last e tag of the user's own reaction.
- Repeated clicks, concurrent tabs of the same account and reloads create no duplicate events in the tested cases.
- All configured relays are checked for existing likes. Incomplete responses or a result reaching 100 events cannot establish absence. Later empty results cannot erase a confirmed signed like.
- After acceptance the heart turns red, pressed and disabled. A pending result leaves it unconfirmed and directs the reader to retry in Settings.
- Signed event and target evidence persist before delivery. Read or write failure, ledger corruption, unavailable Web Locks or an account change stop sending. A stale ledger in a tab that failed to save cannot overwrite a newer receipt from another tab.
- A lost ACK, partial acceptance or expiry of the ordinary outbox leaves the original signed event recoverable in the dedicated ledger. A retry reuses it for unresolved relays only.
- Settings passes only ledger events to the dedicated retry path. Generic `publish`, `sendSigned` and `retry` still reject arbitrary kind:7 events.
- Other views do not add like lookups. Rendering or receiving a notification alone triggers no signing or sending.

## Limits

The UI tests used narrow DOM fixtures. Browser layout, native storage events and Web Locks, a real extension, public relays and GitHub Pages remained unverified. The supplied `tests/browser_reaction_replies.py` requires a working Chromium launch. This environment reported `socket() failed: Operation not permitted`. No real account or public relay received a post.

NIP-25 imposes no uniqueness constraint per target. Persistent local records, browser Web Locks and configured-relay lookups reduce duplicates, but other devices or clients can race and relays can omit history.

The previous report and logs remain under `docs/history/1.3.4/`. The totals exclude older browser results.
