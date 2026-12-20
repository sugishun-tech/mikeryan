# Updates and migration

The root [CHANGELOG.md](../../../CHANGELOG.md) collects changes and release-specific notes.

## Deploying 1.3.0

Deploy the contents of `mikeryan/` from the full ZIP at the same path. Update the entry point, JS dependencies, CSS and SharedWorker together to 1.3.0, including the new `js/content/`, `js/ui/embeds.js` and `assets/embeds/`. Force a reload. Keep custom `default.json`, browser settings, login, drafts and profiles. Do not clear site data. If legacy UPDATE documents remain, delete the five files named in the changelog.

The same browser, origin and deployment path reuse saved profiles. A browser or path change loses access to the previous store. Fetch posts and public lists with the fetch buttons. Use 「プロフィールを更新」 on the person's profile for an explicit refresh. Fetching auxiliary information leaves saved profiles in place.

## Upgrading from 1.0.x

Use the full release. The old general IndexedDB cache stays separate from the new profile-only database, with no automatic import or deletion. Resolve any undelivered 1.0.x events in the old application before upgrading, since the previous database may contain them. Versions from 1.1 onward retain the existing localStorage format for pending deliveries.

## Migrating from the two original projects

Migration still recognizes `nostr_relays`, `nostr_mute_display_name_patterns`, `nostr_mute_content_patterns`, `nostr_muted_pubkeys`, `nostr_profile_viewer_relays` and `nostr_profile_viewer_last_login_pubkey` on the same origin. Changing origin prevents access to the old store. Page sizes normalize to at most 30.

## URL

The same `index.html` handles these routes without server rewrites.

```text
#/address/<naddr>
#/global
#/home
#/notifications
#/settings
#/me
#/profile/<hex>/posts
#/profile/<hex>/following
#/profile/<hex>/followers
#/profile/<hex>/mutes
#/profile/<hex>/relays
#/thread/<event-id>
```

## Missing embeds

default.json retains content mute patterns such as https and nostr\:. Remove the relevant pattern in Settings only if you want matching posts. Enable images as well. If the post is visible with a plain link, check the single slot per post, depth 1, media deduplication, connected relays, external services and CSP. The link remains usable if the embed fails. A host CSP that blocks external HTML also leaves only a link.
