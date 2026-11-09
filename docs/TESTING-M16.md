# M16: approvals follow runtime readiness

Branch: `feat/m16-runtime-readiness`, based on main `90c9a68` after
[PR #19](https://github.com/Polkadex-Substrate/polkapool/pull/19) merged.
Both of that PR's CI jobs passed, including the M15 browser scenarios.

## Behavior and review

- The live metadata is checked when connecting, reconnecting and upgrading.
  An unknown extension with fields, a known extension with detectable shape
  drift, or unreadable extensions blocks Polkadex approvals before review.
  Harmless zero-sized extensions remain allowed. The existing submission
  guard still checks again immediately before signing.
- A named alert below the header explains the required app update and offers
  Reload page. The network indicator continues to report the actual connection.
  Balances, navigation and pending activity remain available.
- Swap, pool deposits and withdrawals, outbound moves, and guided Buy/Sell
  routes obey readiness. A standalone Ethereum-to-Polkadex move remains usable
  because it does not ask for a Polkadex signature. Existing status-file and
  route checks continue to apply to all flows.
- Runtime updates close open reviews and cancel pending confirmation reads.
  They preserve controller identity, wallet selection, typed amounts and
  submitted activity. Pending swaps can finalize while new approvals are blocked.
- Review found that the SDK receives the version notification before its async
  metadata download finishes. A separate checking notice pauses approvals in
  that interval. The SDK's decorated event rechecks the installed version;
  late events from an old connection or a closed client cannot restore readiness.

## Test-first evidence

Before implementation, the connection, controller and UI tests produced
11 intended failures and 176 passes. A separate cross-network test run
produced four intended failures and 12 passes; the standalone incoming case
was a passing characterization. After the initial implementation, 341 focused
checks passed. Review then added the metadata-loading and guided-route cases:
three tests failed before their implementation; the focused follow-up passed
206 tests. No test or coverage gate was weakened.

Further passing characterization tests exercise the real SDK with recorded
metadata and an unknown nonce extension, an upgrade while a confirmation quote
is pending, and a late outgoing route read. Those additional tests are not
claimed as separate red phases. All network and wallet interactions in tests
are faked. No transaction was sent to a live network.

## Run locally

Use a working Node 22 installation (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m16-runtime-readiness
git pull --ff-only
node --version
npm --version
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused automated acceptance:

```sh
npm test -- test/chain/client.test.ts test/chain/startup.test.ts test/ui/runtimeReadiness.test.tsx test/ui/controller.test.ts test/ui/poolController.test.ts test/ui/moveSafety.test.ts
npm run test:e2e -- e2e/runtimeReadiness.spec.ts
```

On the ordinary supported testnet runtime, connection and approvals should
behave as before. The unsupported-runtime scenario is simulated by the tests;
there is no production switch to bypass or manufacture readiness.

## Validation and execution limits

Final `npm run check` on Node 22.23.0 passed 2,859 tests across 135 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,139), branches (6,573), functions (1,451) and lines (5,103). Type checking,
the production build and all 15 release guards passed. Coverage includes the
normal socket suites and every runtime TypeScript file; no ignore hints or
exclusions were added. First-load JS and CSS remain within the M15 budget:
487,313 bytes raw and 147,571 gzip. Dependency versions are unchanged.
Two production builds were byte-identical across 41 output files; the release
Worker digest check passed too.

The new browser scenario is enabled in the normal CI browser job. Its local
attempt could not launch Chromium: macOS denied `bootstrap_check_in` for the
Chromium MachPortRendezvousServer (permission denied 1100). This is not a
browser-test pass; mobile layout, axe and browser reload acceptance await CI
or a run on another machine.

The checker intentionally reuses the existing encoding policy. It cannot
detect every possible same-arity type widening. Live wallets, relayer delivery
and mainnet deployment are not established by this sprint's fake-network tests.
