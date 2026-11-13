# M63: focus invalid recovery references

Base: M62 commit `642ffc0`. Remote merge and CI status could not be verified:
Git fetch failed DNS resolution and the GitHub connector returned 404.

## Behavior

Submitting a malformed reference now returns keyboard focus to the reference
field in both transfer and saved-swap recovery. The entered text is preserved,
and repeated invalid submissions return focus again. The existing field-linked
error remains in place. Focus moves synchronously only on invalid submission;
there is no delayed effect that could take focus from another control.

Disabled recovery returns before validation or focus changes. Valid submissions
still use the existing controller and never authorize a transaction themselves.

## TDD

Before implementation, three regressions failed: transfer recovery by click,
transfer recovery by keyboard activation of the submit button, and saved-swap
recovery by click. All 36 focused tests passed after implementation. The transfer
cases include repeated invalid submissions and preserve the typed text. Existing
tests cover Enter submission, identity changes, busy/account guards, trimming,
and read-only recovery. The browser recovery case now checks focus after clicking
the button with an invalid reference, then corrects it and recovers with Enter.

## Validation

- Type checking and production build passed.
- All 15 release guards passed; two builds matched across 41 files.
- Full `npm run check` was attempted, but local port binding is prohibited.
  The e2e-support preview tests failed with EPERM and socket suites could not
  finish normally. The standard command and coverage configuration are unchanged.
- Browser recovery was attempted but Vite preview could not bind 127.0.0.1:4173
  (EPERM), so no browser assertion ran. CI validation is still required.
- A separate coverage run excluding only `test/chain/provider.test.ts`,
  `test/chain/spikes-offline.test.ts`, and `test/e2eSupport/e2eSupport.test.ts`
  passed 3,571 tests with two existing skips. All runtime coverage metrics were
  100% (7,502 statements, 6,949 branches, 1,548 functions, 5,360 lines).
  This is partial-suite evidence, not a passing full check.
- All 64 documentation command checks passed; `git diff --check` passed.
- No real funds, wallet signing, or network transaction was used.

Commands (Node 22):

```sh
npm test -- test/ui/bridgeRecoveryIdentity.test.tsx test/ui/bridgeScreens.test.tsx
npm run check
npm run test:e2e -- e2e/bridgeRechecks.spec.ts --grep 'unknown move'
```
