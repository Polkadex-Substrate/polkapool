# M61: submit recovery references with Enter

Base: PR #64 merged as `ab9dd13`; check and e2e passed in run 43293282730.

## Behavior

The transaction-reference fields for an unknown transfer and a saved swap now
use native forms. Pressing Enter in the field invokes the same recovery path
as clicking the existing button. Submission prevents page navigation. Transfer
recovery passes the current record ID; saved-swap submission checks its existing
busy/account restriction even for programmatically dispatched submit events.

The existing controller validates and trims the reference and checks network
records. Recovery does not sign or send another transaction. Identity-keyed
drafts, reload persistence and the explicit recovery button remain unchanged.
No new validation rule or automatic submission on paste is introduced.

## Test-driven development

Four checks failed first: Enter for transfer recovery, Enter for saved-swap
recovery, and form submission while the saved swap is busy or belongs to another
account. After implementation all 29 focused cases passed across
`bridgeRecoveryIdentity` and `bridgeScreens`, including prior draft identity
and click-based recovery checks. The transfer test verifies the current ID and
canceled default submission; saved-swap tests verify no send calls.

Existing browser scenarios now press Enter in the reference field: unknown
transfer recovery survives reload, and saved-swap recovery retains its storage
failure/retry behavior. Their zero signatures and zero included transactions
assertions remain in place.

## Commands

```sh
npm test -- test/ui/bridgeRecoveryIdentity.test.tsx test/ui/bridgeScreens.test.tsx
npm run check
npm run test:e2e -- e2e/bridgeRechecks.spec.ts e2e/swapRecoverySaving.spec.ts
```

## Validation

- Node 22.23.0 / npm 10.9.8: `npm run check` passed; 3,597 passing tests
  in 182 files, two existing skips. All 67 documentation checks passed after
  adding this sprint note.
- Runtime coverage remains 100%: 7,494 statements, 6,942 branches, 1,549
  functions and 5,355 lines; no coverage exclusions or thresholds changed.
- Strict typecheck, build and all 15 release guards passed. First load is
  500,950 bytes / 151,059 gzip, within the unchanged budgets.
- Reproducibility passed: two byte-identical builds across 41 files, with the
  Worker source digest recorded. `git diff --check` passed.
- All three selected browser cases were blocked before page startup by
  Chromium `MachPortRendezvousServer ... Permission denied (1100)`. No browser
  assertion ran locally; CI must validate native Enter submission. Baseline
  PR #64 CI does not validate these changes.
- No live wallet transaction or relayer delivery was performed.
