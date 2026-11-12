# M60: consistent focus during code-load recovery

Base: PR #63 merged as `ece18fa`; check and e2e passed in run 43290419310.
M59 protected deferred-page retry. This sprint extends that behavior to the
remaining Try again buttons for failed code downloads.

## Behavior and scope

A shared RetryLoadButton moves focus from its focused button into the
persistent main landmark before retry removes the button. It is used for:

- The network-session module on Swap and Pool.
- The bridge screen and bridge controller.
- Bridge history loading in Activity, retaining the compact button style.
- Deferred Pool, Activity, Status and Help pages (the M59 behavior).

Callbacks and retry lifetimes remain unchanged. Keyboard focus stays in main
through successful or failed completion; an async result never reclaims it
from another control. Programmatic clicks leave outside focus alone. The
existing standalone/no-main fallback remains supported. This does not alter
transaction submission, quote validation, storage, or automatic reconnection.

## TDD evidence

Five integration tests failed before implementation: network-session retries
on Swap and Pool, bridge-screen retry, bridge-controller retry, and Activity's
bridge-history retry. Each expected main focus but observed the removed button
or document body. The minimal shared button then made all 63 tests across five
recovery suites pass, including M59's stale-result and outside-focus coverage.
Additional completion assertions passed in both bridge loading suites (22 tests).

The new browser case blocks the bridge-controller chunk, activates Try again
with Enter, checks main focus after repeat failure, then Tabs to On Polkadex
and returns to Swap. It asserts no wallet signatures or submitted transactions.

## Commands

```sh
npm test -- test/ui/moveLazy.test.tsx test/ui/activityMoves.test.tsx test/ui/sessionChunkFailure.test.tsx test/ui/lazyRoutes.test.tsx test/ui/chunkReload.test.tsx
npm run check
npm run test:e2e -- e2e/bridgeLoadRetry.spec.ts
```

## Validation

- Node 22.23.0 / npm 10.9.8: `npm run check` passed. 3,594 tests passed in
  182 files; two existing skips remain. After writing this note, all 66
  documentation checks passed separately.
- Runtime coverage remains 100%: 7,491 statements, 6,940 branches, 1,549
  functions and 5,353 lines. No exclusions or thresholds changed.
- Strict typecheck, production build and all 15 release guards passed.
  First load: 500,950 bytes / 151,055 gzip, within unchanged budgets.
- Two production builds were byte-identical across 41 files, with the Worker
  source digest recorded. `git diff --check` passed.
- The new Playwright case was attempted but Chromium could not launch:
  `MachPortRendezvousServer ... Permission denied (1100)`. No browser assertion
  ran locally. CI must validate this new case; prior PR CI is baseline only.
- No real wallet request, transaction, or relayer delivery was performed.
