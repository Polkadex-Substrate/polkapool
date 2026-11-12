# M57: wallet name typeahead

Based on merged PR #60 (`078185b`). Its check and e2e jobs passed in run
43172174213. This sprint adds name-prefix navigation to the shared Polkadex
account and Ethereum wallet listbox.

## Acceptance

- Type `br` quickly among Bob, Brandon and Brenda to focus Brandon; continue
  with `e` to focus Brenda. Completing the prefix retains that match.
- Repeated initials cycle through matches. Matching ignores case and supports
  Unicode letters and numbers. A missing prefix falls back to the latest initial.
- A gap of 700 ms, navigation keys, or leaving the list clears the prefix.
- Focus navigation never selects a wallet/account or sends a request. Enter
  and Space retain native selection behavior; modified and composing keys
  retain their existing behavior. Space is a selection action, not part of a prefix.
- Existing roving tab stops and focus preservation during wallet announcements
  remain in place. No timers, stored preferences or network calls are added.

## TDD evidence

Added `test/ui/listboxTypeahead.test.tsx` before changing runtime code. Four
of seven cases failed against the initial-letter implementation: narrowing a
prefix, accented mixed-case prefixes, extending repeated initials, and fallback
followed by a new prefix. The other three initially passed; they cover reset
behavior rather than constituting red-phase evidence.

After implementation all 39 tests across the four listbox suites passed.
The Ethereum chooser browser scenario now includes Beta and Bravo and types
`br`, checks focus and unselected state, and retains its zero wallet-request,
zero signature and zero submission assertions.

## Validation

Node 22.23.0:

- `npm run check`: passed, including strict typecheck and production build.
- 3,559 tests passed in 181 files; two existing fixture-dependent skips.
- Runtime coverage: 7,487 statements, 6,937 branches, 1,547 functions and
  5,350 lines, all 100%. No exclusions or thresholds changed.
- All 15 release guards passed. First-load JS/CSS: 500,936 bytes,
  151,006 gzip, within the existing 534,765 / 162,050 budgets.
- Reproducibility check: two builds byte-identical across 41 files; Worker
  source digest also recorded.
- `git diff --check`: passed.

Browser command:

```sh
PLAYWRIGHT_BROWSERS_PATH=/tmp/polkapool-m15-browsers npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
```

Both cases were blocked before page startup by macOS Chromium
`MachPortRendezvousServer ... Permission denied (1100)`. No browser assertion
ran locally. CI must run the updated browser test; prior PR CI does not validate
this change. No real wallet transaction or relayer delivery was performed.

## Follow-up: browser boot teardown with unavailable host storage

A user reported four failures from `localStorage.clear()` in the suite's
`afterEach`. The original four cases passed under local Node 22.23.0, including
with experimental Web Storage enabled; the user's exact host configuration
was not established. Added missing-storage and throwing-storage regressions;
both failed in the original teardown before the fix.

The suite now creates a fresh Happy DOM Storage fixture before each test and
restores globals without reading host storage afterward. The privacy-mode test
still explicitly denies storage access. Application behavior is unchanged.
All six focused cases pass with and without `--experimental-webstorage`.
The full check passed: 3,562 tests, two existing skips, 181 files, 100% runtime
coverage in all four metrics and all 15 guards. Strict typecheck was repeated
successfully after making regression descriptor restoration handle absence.
