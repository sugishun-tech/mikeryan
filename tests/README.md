# Test entry points

Use [the testing guide](../docs/TESTING.md) for dependencies, targeted regressions, browser commands, fixtures and benchmarks. See [the release report](../docs/RELEASE.md) for executed checks and known gaps.

```sh
npm run check
npm test
npm run test:feed
npm run test:transport
npm run build
```

Use public test fixtures and loopback relays only. Never use these keys for real posts, accounts or wallets. Keep local browser profiles, screenshots and `tests/output/` out of published files.
