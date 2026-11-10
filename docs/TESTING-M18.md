# M18: copy the Polkadex receiving address

Branch: `feat/m18-copy-addresses`, based on main `2e59b20` after
[PR #21](https://github.com/Polkadex-Substrate/polkapool/pull/21) merged.
Both CI jobs on that PR passed, including M17's browser recovery scenarios.

## Behavior

- The connected wallet menu and incoming cross-network screen show the full
  Polkadex receiving address in a labeled, read-only field with Copy Polkadex
  address. The clipboard receives exactly that address, without abbreviations.
- Copying starts only on the user's action. While the clipboard promise is
  pending, the button is disabled and the status says Copying address. Success
  is announced only after the browser confirms the write.
- Denied, missing or throwing clipboard APIs show manual-copy instructions
  and focus/select the complete address. The user can retry the button.
- Changing address or wallet source clears feedback. Late completion or
  failure after a change or closing the menu cannot announce the old result
  or move focus. An already requested browser clipboard write cannot be
  cancelled; these checks invalidate its UI result.
- Copying does not select or disconnect a wallet, request a signature, or
  submit a transaction. Disconnect removes the receiving field. The outgoing
  screen and the incoming pasted-address flow retain their existing behavior.

This closes the address-copy gap in decision 89. WalletConnect app-switch
notices remain separate pending work.

## Test-first evidence

The first focused run failed all 12 new acceptance tests because the address
field and copy action were absent. The shared control and its wallet/bridge
integrations then passed all 12. Tests cover keyboard activation, exact copied
bytes, pending feedback, repeated clicks, clipboard failures, retries, account
and source changes, unmount and disconnect. The bridge test exercises the
actual app services and verifies that neither chain submits a transfer.

Review added two passing characterization cases for destination changes in
the incoming screen while an old copy resolves or rejects. The focused suite
now passes 14 tests; those two cases are not claimed as another red phase.

Two browser scenarios supplement the DOM tests: real clipboard copying by
keyboard at 320 px, and manual selection after denied clipboard access. They
also check axe, focus, and absence of signing/submission. They are enabled in
the normal CI browser suite, which now lists 50 scenarios across seven files.

## Run locally

Use Node 22 (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m18-copy-addresses
git pull --ff-only
node --version
npm --version
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/receivingAddress.test.tsx test/ui/bridgeReceivingAddress.test.tsx
npm run test:e2e -- e2e/receivingAddress.spec.ts
```

Manual acceptance needs no transaction:

1. Connect a Polkadex wallet, open its header menu and copy the receiving
   address. Paste into a text editor and compare the complete value.
2. Open Across networks with the incoming direction. Check that the same
   address is shown and copied. Change account and confirm it updates.
3. Deny clipboard access in the browser. Copy should select the address and
   explain manual copying. Use the browser's Copy command and paste it.
4. Check the wallet menu at 320 px and with keyboard navigation. From the
   initially focused account, Shift+Tab reaches Copy; Enter copies and Escape
   closes the menu and returns focus to its header button.
5. Disconnect. The old receiving address disappears and the incoming screen
   still permits its existing pasted-address flow.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 2,901 tests across 138 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,189), branches (6,606), functions (1,459) and lines (5,143). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. First-load JS and CSS remain within budget at 489,435 bytes raw and
148,120 gzip. Two production builds were byte-identical across 41 output
files, and the Worker digest check passed.

No dependencies, coverage exclusions or ignore hints were added. Tests use
fake wallets and network responses; no live funds are sent.

The local browser attempt stopped before page startup: macOS denied
`bootstrap_check_in` for Chromium's MachPortRendezvousServer (permission denied
1100). Actual browser clipboard, layout and axe assertions await CI or another
machine. The DOM clipboard tests use controlled promises and cannot establish
OS clipboard behavior. Phone wallet apps and live relayer delivery remain
outside this sprint's validation.
