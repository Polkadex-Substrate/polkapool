# M32: Mobile wallet page-link handoff

Branch: `feat/m32-mobile-wallet-handoff`, based on main `9f9f9df` after
[PR #35](https://github.com/Polkadex-Substrate/polkapool/pull/35) merged.
The final [PR run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43109368527)
passed all 76 browser cases, including both corrected M31 failures. The
[merge run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43110437512)
also passed. These runs validate the baseline, not M32's new browser cases.

## Behavior

On a phone without an injected Polkadex wallet, Copy page link shows progress,
prevents duplicate clipboard requests and retains keyboard focus while busy.
Denied, missing or throwing clipboard access offers a selected, read-only
full URL with manual copying instructions. Retrying selects the complete URL
again. The actual origin, gateway path, query and hash route are preserved.

Router navigation, browser history/hash changes and closing the wallet menu
discard old feedback and unfinished replies. Reopening starts fresh. The
control reuses the shared clipboard lifecycle and accessible message pattern.
Copying does not connect a wallet, request signatures, navigate or write storage.

## Test-first evidence

Nine acceptance cases failed against the original implementation, then passed
after implementation: plain and Ethereum-only mobile handoffs, three clipboard
failure modes, two late outcomes after router navigation, and clearing completed
success/fallback feedback on history changes. Seven passing characterizations
cover menu closure, native hash changes, repeated immediate failures and a
failure following success. They are not counted as a red phase.

The shared keyboard/description matrix now includes page links. The three
focused files passed 36 cases. Two new browser cases exercise plain and
Ethereum-only mobile environments at 320×700, real clipboard copying or denied
access, selected manual fields, computed descriptions, focus, axe, layout,
late replies, route changes and reload. They check that no Ethereum provider
request occurs and that there are no unexpected requests, page errors or CSP
violations. They use the fake chain and do not send funds.

## Validation

Node 22 `npm run check` passed 3,364 tests across 169 files, with two existing
fixture-dependent skips. Coverage is 100% for statements (7,390), branches
(6,837), functions (1,524) and lines (5,278). Type checking, production build
and all 15 guards passed; socket tests remained enabled. First-load JS and CSS
are 498,853 bytes raw and 150,309 gzip, within unchanged budgets of 534,765
and 162,050 bytes. Dependencies and coverage exclusions are unchanged.
Two production builds were byte-identical across 41 files, including the
release manifest, and the Worker source digest check passed.

The browser suite lists 78 cases across 21 files. Both new cases were attempted
locally, but macOS denied Chromium's MachPortRendezvousServer
`bootstrap_check_in` (permission denied 1100) before page startup. No browser
assertions executed; hosted CI or a permitted machine must validate them.
No live testnet transfer or wallet-app handoff was performed.

## Run and inspect

With Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m32-mobile-wallet-handoff
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/mobileWalletHandoff.spec.ts
npm run dev
```

In a mobile browser without a Polkadex wallet, open Get a wallet and copy the
page link. Paste it into the wallet app's browser and verify the same route
opens. With clipboard permission denied, verify the full URL is selected and
can be copied manually. The automated fixtures cover pending replies and
repeatable clipboard failures without requiring a real wallet.
