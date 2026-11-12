# M39: Deferred Ethereum wallet discovery lifecycle

Branch: `feat/m39-wallet-discovery-lifecycle`, based on main `cdaf6fd` after
[PR #42](https://github.com/Polkadex-Substrate/polkapool/pull/42) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43128171069)
passed; that validates the baseline, not this sprint.

## Behavior and test-first evidence

Ethereum discovery waits one task so announcing wallets can take precedence
over a legacy provider. Previously, leaving Across networks during that wait
could still request the legacy wallet's accounts. Repeated clicks also sent
multiple discovery requests and scheduled duplicate callbacks.

The screen now owns the timer. It cancels pending discovery on unmount or
wallet-store replacement, and ignores further clicks until the scheduled
callback starts. Completion and cleanup reset the timer reference, allowing
fresh attempts. Existing delayed announcements and multiple-wallet selection
remain supported. This cancels discovery that has not started connecting;
it does not claim to dismiss a wallet prompt already opened by a provider.

Three regressions failed before implementation: a stale account request after
leaving Across networks, repeated discovery requests, and an uncleared timer
with multiple wallets. The saved red-phase log survived the environment
disconnection. After reconnection and implementation, all 12 bridge-wallet
screen tests pass. The fresh-attempt test waits for the lazily loaded screen
before clicking its connection control. No live wallet or transaction is used.

The browser suite adds a lifecycle case: repeated clicks and navigation in one
JavaScript task, then the next timer task verifies zero account requests. A
fresh attempt can request the fake wallet, which deliberately declines. It
checks no signatures, included transactions, page errors or unexpected requests.
It reuses synthetic metadata declarations only to open the UI, without providing
an executable bridge route or claiming release 394 compatibility.

## Validation

Node 22 `npm run check` passed 3,407 tests across 172 files, with two existing
fixture-dependent skips. Coverage is 100% for statements (7,426), branches
(6,856), functions (1,530) and lines (5,308). Type checking, production build
and all 15 guards passed, with socket tests enabled. First-load JS/CSS is
499,437 bytes raw and 150,482 gzip, within unchanged 534,765/162,050 budgets.
Two production builds are byte-identical across 41 files, with the Worker
source digest verified. Dependencies and coverage exclusions are unchanged.

The browser suite lists 87 cases in 26 files. The two Ethereum chooser cases
were attempted locally, but macOS denied Chromium's MachPortRendezvousServer
`bootstrap_check_in` (permission denied 1100) before page startup. No browser
assertions ran. Hosted CI or a permitted machine must validate them. The
environment disconnected twice during this sprint; saved logs confirmed the
full check completed, and reproducibility was run after reconnecting.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m39-wallet-discovery-lifecycle
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

The timer race is best tested with the deterministic fixtures. In ordinary use,
opening Across networks and connecting an Ethereum wallet should still find
announced wallets and permit a fresh attempt after returning from local Swap.
These checks do not require a transfer.
