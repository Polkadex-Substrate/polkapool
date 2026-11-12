# M38: Ethereum wallet chooser dismissal

Branch: `feat/m38-ethereum-picker-dismissal`, based on main `e788675` after
[PR #41](https://github.com/Polkadex-Substrate/polkapool/pull/41) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43124959845)
passed; it validates the baseline, not this sprint.

## Behavior and TDD

The Ethereum wallet chooser now responds to Escape within the chooser. Escape
and Close return focus to the Ethereum connection button, allowing Enter to
reopen the choices. Arrow navigation still uses the existing listbox. The
connection button exposes `aria-expanded` and `aria-controls`, with a unique
chooser ID. Dismissal does not choose a provider or request accounts, signatures
or transactions. Escape handling is scoped to the chooser and stops propagation.
Wallet discovery, connection and transfer logic are unchanged.

Three tests failed before implementation: Escape dismissal/focus return,
Close focus return, and the expanded chooser relationship. All pass after
implementation, and all nine bridge-wallet screen tests pass, including
existing provider selection, delayed announcements, switching and disconnect.
Both dismissal tests verify that neither announced provider was requested and
that no Polkadex transaction was sent, then reopen at the first option.

A mobile browser case at 320×700 covers arrow navigation, Escape, tabbing to
Close, keyboard reopening, accessible relationships, axe and layout. It asserts
zero Ethereum provider requests, zero Polkadex signatures and zero included
transactions, alongside page/console/request/CSP checks. It reuses the synthetic
metadata declarations from the recovery fixture solely to open the bridge UI;
these are not release 394 metadata and provide no usable transfer route.

## Validation

Node 22 `npm run check` passed 3,403 tests across 172 files, with two existing
fixture-dependent skips. Coverage remains 100% for statements (7,417), branches
(6,852), functions (1,528) and lines (5,302). Type checking, production build
and all 15 guards passed with socket suites enabled. First-load JS/CSS measures
499,437 bytes raw and 150,485 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions remain unchanged. The browser suite lists
86 cases in 26 files.
Two production builds are byte-identical across 41 files; the Worker source
digest check passed.

The new browser case was attempted locally, but macOS denied Chromium's
MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100) before
page startup. No browser assertions ran. Hosted CI or a permitted machine must
validate it; test listing and DOM tests do not establish a Chromium pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m38-ethereum-picker-dismissal
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

With two announcing Ethereum wallets, open Across networks and the Ethereum
connection chooser. Use the arrow keys, then Escape. Focus should return to
the connection button without opening a wallet prompt. Press Enter to reopen;
Tab to Close and activate it to check the same behavior. Use the test fixture
for repeatable checks without real wallet connections or transfers.
