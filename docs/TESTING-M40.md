# M40: Ethereum chooser outside dismissal

Branch: `feat/m40-ethereum-picker-focus`, based on main `2488f94` after
[PR #43](https://github.com/Polkadex-Substrate/polkapool/pull/43) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43131542896)
passed; this validates the baseline, not the new browser assertions.

## Behavior and TDD

The Ethereum wallet chooser is non-modal. It now closes when focus or a pointer
moves outside both its choices and connection trigger. Focus remains at the
user's destination. Returning to the trigger alone keeps choices open;
Escape and Close retain their explicit focus return. Reopening selects the
first listbox tab stop. Dismissal never selects or requests a provider.

Listeners exist only while choices are open and are removed on closure or
unmount. No wallet discovery, connection, signing, transaction or storage rules
changed. M39's pending-discovery cancellation and duplicate prevention remain
covered by the unchanged regression tests.

Three tests failed before implementation: forward Tab exit, backward Tab exit
past the trigger, and an outside pointer click. All failed because the chooser
remained open. After the fix, all 15 bridge-wallet screen tests pass. Each new
case checks expanded state, focus, zero provider requests, no Polkadex send,
and reopening at the first choice.

The existing mobile chooser browser case now checks all three exit paths,
reopening, focus preservation and zero provider requests. It retains arrow
navigation, Escape/Close, axe, layout and no-signature assertions. The fixture
uses synthetic metadata only to expose the UI, with no executable bridge route.

## Validation

Node 22 `npm run check` passed 3,411 tests across 172 files, with two existing
fixture-dependent skips. Coverage remains 100% for statements (7,438), branches
(6,863), functions (1,533) and lines (5,318). Type checking, production build
and all 15 guards passed with socket tests enabled. First-load JS/CSS measures
499,437 bytes raw and 150,485 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions are unchanged. The browser suite lists
87 cases in 26 files; this sprint extends an existing scenario.
Two production builds are byte-identical across 41 files, with the Worker
source digest verified.

Both Ethereum chooser browser cases were attempted locally, but macOS denied
Chromium's MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100)
before page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; DOM tests and test listing do not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m40-ethereum-picker-focus
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

With two announcing Ethereum wallets, open the chooser in Across networks.
Tab through Close to the next page control: choices should close and focus
should stay there. Reopen and Shift+Tab through the connection trigger to the
preceding control. Click the amount field with choices open for the pointer
case. None of these actions should open a wallet prompt or send a transaction.
