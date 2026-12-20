# Updating and publishing mikeryan

See the [changelog](../CHANGELOG.md) for the complete release history and the [release report](RELEASE.md) for the local checks and deployment limits.

## Update in place

1. Keep the current origin and deployment path so the browser can find existing account settings, drafts, saved profiles and delivery records. Keep any custom `default.json` and leave the repository’s `.git/` directory intact.
2. The source archive contains the repository files at its root. Replace the tracked tree, including `.nojekyll`, and review additions and removals before committing. Restore intentional local defaults. Do not add another `mikeryan/` directory under the existing site.
3. Keep the existing Pages source. For branch-root hosting the repository root itself is runnable. For a deployment that consumes generated files, run `npm run build` and publish the **contents** of `dist/`. The build recreates that directory. It excludes tests, local tooling and historical raw evidence. Branch-root hosting can expose those repository files.
4. Update HTML, CSS, JavaScript modules, worker and assets together. Close old tabs and reload at the original URL. Check the version under Account in Settings, then verify saved settings, manual read controls and profile display. The app has no service worker. Clearing site data would remove drafts and retry records.

The browser cannot read the original store from a different origin or profile. Changing the deployment path also changes the application storage prefix. After an upgrade, explicitly read posts and public lists again. Use `プロフィールを更新` on a profile for fresh metadata. A retry of missing list details does not force a refresh of already saved profiles.

## Changes for 1.3.12

There is no data migration. Each new signature now checks the active extension key, which may add a local approval prompt. If the key differs, select the intended account in Settings and repeat the action. A retry uses the original signature. A stale or unreadable retry record can no longer authorize a send. Open Settings again to check the latest record before retrying.

## Settings from earlier releases

### 1.3.11

In `設定 → リレー・通信`, `fastFeed` shortens the initial intervals of manual reads and `preconnectRelays` enables connection-only startup. See [relay timing and privacy](index.html) for their effects. A legacy configuration without `fastFeed` enables acceleration only at an ordinary interval of 1,200 ms, including when the user chose that value manually. To enforce the ordinary interval on every request, turn acceleration off and save. Preconnection defaults to off. Changing the switch alone leaves existing sockets open. Existing read destinations, page size and mutes carry over. Custom `default.json` files need neither new property.

### 1.3.10

Select the page limit below the controls or go to `設定 → リレー・通信 → 1回の取得件数`, change the count and save. The next read uses that value.

- Without site-specific settings, a valid site `default.json` count takes precedence over the origin-wide `nostr_batch_size`. Legacy relay and mute migration continues.
- Versions 1.3.7–1.3.9 could copy the old count automatically. The app uses the site count with a warning only if a legacy key still exists, the entire saved settings JSON matches the migration output and the site count differs. It leaves the original data on disk.
- A manual save identical to the old migration output cannot be distinguished from an automatic copy. Save your preferred count again to establish priority. Settings lacking a proven match retain their counts.

### 1.3.7–1.3.9

Version 1.3.7 accepts integer `batchSize` values from 1 to 200, defaulting to 30. An invalid stored count falls back to 30 in this tab while retaining the other settings. New saves and imports reject invalid values. Public-key mutes take precedence over NIP-05 exceptions.

In 1.3.8 Down can show known authors first, then insert remaining posts in timestamp and ID order. Verification can reveal more rows. If a required profile read fails and the position rolls back, use Down again. Version 1.3.9 extends progressive display to Up and Latest through the shared path. Include `js/feed/range.js` when updating. These display changes preserved pacing, page size, mutes and storage formats.

### 1.3.6

Older pending records skip explicitly refused destinations. Connection failures and missing acknowledgments allow manual retry of the identical signed event. Obsolete relay-wide cooldowns caused by unsupported kinds are dropped. Rate-limit cooldowns remain. The configured read count limits browsing while publishing targets all configured relays. Public NIP-65 lists remain independent of connection settings. No general read cache or storage namespace change was introduced.

### 1.3.3 and 1.3.4

Version 1.3.3 removed the right-hand search form, retained mobile header search and changed the display name to `マイク・ライアン` at that time. Each post could expand one item down to depth two, counting the original as depth zero. Version 1.3.4 allowed repeated images, YouTube videos and X statuses across posts and changed icons, labels and the post button. It removed outgoing likes on ordinary posts, retaining incoming notifications. Old pending likes cannot be resent. The later notification-only reply action has separate records. These updates retained storage keys, directory names and data formats.

### Removing legacy X files from deployments older than 1.3.2

Version 1.3.2 temporarily showed X/Twitter URLs as plain links. Current builds support the official frame directly. Remove any obsolete files left behind by older overlays, including the directly accessible diagnostics page. Record these removals in Git where applicable. Keep `default.json` and browser site data.

```text
assets/embeds/x.html
assets/embeds/x.css
js/content/x-frame.js
js/content/x-diagnostics.js
docs/x-embed-check.html
docs/x-embed-check.css
```

### 1.0.x and the two predecessor projects

Resolve pending sends in the old 1.0.x client first. Those writes may still be in the earlier general IndexedDB store. The new profile-only database neither imports nor removes that store. From 1.1.x onward ordinary pending events use localStorage.

The application retains migration support for same-origin `nostr_relays`, `nostr_mute_display_name_patterns`, `nostr_mute_content_patterns`, `nostr_muted_pubkeys`, `nostr_profile_viewer_relays` and `nostr_profile_viewer_last_login_pubkey`. A saved logout marker prevents restoration from the legacy login key. If the browser cannot save that marker, the app warns that a later visit may restore an account.

## Deep links

All routes load the same `index.html`. No server rewrites are necessary.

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

See [troubleshooting](index.html#troubleshooting) if saved mute rules, external restrictions or unavailable relays hide posts or embeds.
