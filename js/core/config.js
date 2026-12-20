export const APP_NAME = '舞久雷庵';
export const VERSION = '1.3.12';
export const DEFAULTS = Object.freeze({
  relays: ['wss://relay-jp.nostr.wirednet.jp/', 'wss://yabu.me/'],
  batchSize: 30,
  readRelayCount: 2,
  requestGapMs: 1200,
  fastFeed: true,
  preconnectRelays: false,
  muteDisplayNamePatterns: [],
  muteContentPatterns: ['https', 'nostr\\:', '#', '^[^ぁ-ゖァ-ヶ]*$'],
  mutedPubkeys: [],
  hideIncompleteProfiles: true,
  loadImages: true,
  verifyNip05: true,
  allowVerifiedNip05: true,
  theme: 'light'
});
export const OUTBOX_RETENTION = 7 * 24 * 3600000;
export const LIMITS = Object.freeze({
  filters: 20, authors: 100, page: 200, relays: 12, sessionProfiles: 2000,
  eventBytes: 262144, listEventBytes: 4194304, frameBytes: 8388608, tags: 10000, listTags: 50000,
  requestTimeout: 10000, connectionTimeout: 6000, publishTimeout: 10000,
  idleTimeout: 120000, maxPageLimit: 1600, upwardQueries: 10, downwardQueries: 6, pageRepairs: 2
});
export const FALLBACK_ICON = new URL('../../assets/icons/avatar.svg?v=1.3.12', import.meta.url).href;
export const storagePrefix = () => `mikeryan:v1:${new URL('../../', import.meta.url).pathname}:`;
