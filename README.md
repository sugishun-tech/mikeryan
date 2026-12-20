# mikeryan

A Japanese, manual-read Nostr client for GitHub Pages and Firefox ESR.

Run `python3 -m http.server 8080 --bind 127.0.0.1` at the repository root and open [the local site](http://127.0.0.1:8080/). No npm installation is required. Set the site's initial relay and filters in `default.json`. Run `npm run build` with Node.js 20 or newer to create a static site in `dist/`.

Open グローバル to browse anonymously. Click 最新 for the latest page, 上 for newer posts or 下 for older ones. Hidden posts count toward the limit. Use 設定 to change relays and filters. Sign in with a NIP-07 extension to post, edit your profile or read notifications.

See the [documentation](docs/README.md) for details.
