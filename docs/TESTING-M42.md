# M42: Preserve wallet-list keyboard position during updates

Branch: `feat/m42-wallet-list-focus`, based on main `ef940d8` after
[PR #45](https://github.com/Polkadex-Substrate/polkapool/pull/45) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43134266423)
passed; it validates the baseline, not this change.

## Behavior and test-first evidence

When a wallet or account list updates, the focused option now remains the one
Tab stop. Previously each render reset the Tab stop to the selected account or
first wallet, even while keyboard focus remained on another option. The change
preserves keyboard navigation without changing `aria-selected` or requesting a
provider. If focus is outside the list, the selected option (or first) remains
the default entry point, and updates do not move focus into the list.

Two regressions failed before implementation: an update while the second option
is focused, with and without another selected account. They verify one Tab stop,
unchanged selection, and leaving/re-entering by Tab. After implementation the
three focused list/wallet files passed 27 tests. Later passing characterizations
cover outside focus and a real EIP-6963 announcement joining an open chooser;
these are not counted as the red phase.

The mobile Ethereum chooser browser scenario now announces a third wallet
while Beta is focused, then checks that Beta retains focus and `tabindex=0`
and Alpha remains outside the Tab sequence. Existing dismissal, reopening,
axe and no-provider/no-signature assertions remain enabled. Synthetic metadata
is used only to expose the UI and does not provide an executable bridge route.

## Validation

Node 22 `npm run check` passed 3,422 tests across 173 files, with two existing
fixture-dependent skips. Type checking, production build and all 15 guards
passed, with socket tests enabled. First-load JS/CSS measures 499,562 bytes raw
and 150,516 gzip, within unchanged 534,765/162,050 budgets. Dependencies and
coverage exclusions are unchanged. The browser suite lists 87 cases in 26 files;
this sprint extends an existing scenario.
Coverage is 100% for statements (7,441), branches (6,866), functions (1,534)
and lines (5,321). Two production builds are byte-identical across 41 files,
with the Worker source digest verified.

Both Ethereum chooser browser cases were attempted locally, but macOS denied
Chromium's MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100)
before page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; DOM tests and test listing do not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m42-wallet-list-focus
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

In a wallet chooser, arrow to a choice other than the selected/first option.
When wallet announcements or account data refresh, that focused option should
remain the only Tab stop without becoming selected. Tab away and Shift+Tab back
without another update to verify the keyboard position is retained. Use the
fixture for a deterministic late announcement without real wallet requests.
