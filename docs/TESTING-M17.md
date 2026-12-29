# M17: recover from a stalled network update

Branch: `feat/m17-runtime-recovery`, based on main `e71699c` after
[PR #20](https://github.com/Polkadex-Substrate/polkapool/pull/20) merged.
Both CI jobs on that PR passed, including the M16 Chromium scenario.

## Behavior

- A network version announcement starts a 30-second deadline while the client
  downloads the matching metadata. Until then, approvals remain paused with
  the existing checking notice.
- If the metadata is still pending, the app explains that the update is taking
  longer than expected and offers Reload page. The connection remains open,
  and navigation and pending activity remain usable. No automatic reload or
  transaction retry occurs.
- This is a recovery notice deadline, not an RPC timeout. A late metadata
  reply is still accepted and checked: a supported runtime restores readiness,
  while an unsupported one shows the app-update explanation.
- Duplicate version notifications retain the original deadline. A newer
  version replaces it. Metadata installation, disconnect, subscription failure
  and close cancel the deadline and invalidate its queued callbacks. A queued
  notification from a disconnected subscription cannot restart the checks.
- Status has a named Approvals check, separate from the connection and
  signed-status policy. It reports supported, checking, delayed or unsupported
  states. With no connection, it asks the user to connect before checking.
- Swap, Pool and outgoing cross-network approvals stay blocked during a delay.
  Existing pending and uncertain activity is retained, including after wallet
  disconnect and remount. Incoming moves that sign only on Ethereum retain
  their existing behavior and checks.

## Test-first evidence

Before implementation, the new timer, UI and outgoing-move tests produced
13 intended failures and 61 passes. They showed the missing deadline, reload
action, Status row and explanatory move error. After implementation, the
focused suites passed 78 tests.

Review then reproduced a separate race: a version notification already queued
before disconnect could start another check for that disconnected client.
That regression failed with 51 other connection tests passing. Subscription
generation tracking fixed it; the next focused run passed 80 tests, including
the real SDK test with delayed metadata.

Additional passing characterization tests cover subscription failure during
startup and an uncertain swap surviving wallet disconnect and app remount
without resubmission. These are not claimed as separate red phases. Tests use
recorded metadata and fake network/wallet responses; no live funds are sent.

## Run locally

Use a working Node 22 installation (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m17-runtime-recovery
git pull --ff-only
node --version
npm --version
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused recovery checks:

```sh
npm test -- test/chain/client.test.ts test/chain/startup.test.ts test/ui/runtimeRecovery.test.tsx test/ui/moveSafety.test.ts
npm run test:e2e -- e2e/runtimeRecovery.spec.ts
```

On a supported live testnet runtime, Status should show This app supports the network version
after connecting. Delayed and unsupported updates are simulated by the
automated tests; there is no production bypass or manual readiness switch.

## Validation and browser limits

Final `npm run check` on Node 22.23.0 passed 2,880 tests across 136 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,168), branches (6,594), functions (1,453) and lines (5,126). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled; no coverage exclusions or ignore hints were added. First-load JS
and CSS remain within the existing budget at 487,674 bytes raw and 147,669
gzip. Dependency versions are unchanged.
Two production builds were byte-identical across 41 output files, including
the release manifest; the Worker digest check passed.

Both new browser scenarios are enabled in the normal CI browser job. The
local attempt failed before Chromium launched: macOS denied `bootstrap_check_in`
for Chromium's MachPortRendezvousServer (permission denied 1100). Browser
layout, axe and actual browser reload acceptance await CI or another machine.
The client, controller and DOM tests ran locally. The existing encoding
checker's limits remain as documented for M16; this sprint does not claim
live relayer delivery or production deployment.
