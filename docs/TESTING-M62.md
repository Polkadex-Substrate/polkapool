# M62: field-linked reference recovery errors

Base: PR #65 merged as `9215ec1`; check and e2e passed in run 43311225533.

## Problem and behavior

A malformed transfer reference entered in Activity was rejected by the
controller, but that row did not render the controller's global error. Both
transfer and saved-swap recovery now use one identity-keyed form with local
validation and a specific error linked to the input through aria-describedby
and aria-invalid. The error is announced as an alert.

Validation runs on submission, not on each keystroke. Editing clears the error;
changing the saved record resets both draft and error. The form accepts the same
format as the controller: a lowercase 0x prefix followed by exactly 64 hex digits
of either case, with surrounding whitespace trimmed. Invalid values never reach
the recovery callback. Existing busy/account checks run before form validation.
The controller retains its independent validation and network checks. Valid
format is not evidence that a reference exists on-chain or belongs to a transfer.

## TDD evidence

Six checks failed before implementation: four invalid transfer inputs, resetting
an invalid transfer's error when its identity changes, and the saved-swap error
message. After the shared form was implemented all 34 focused cases passed,
including Enter/click activation, disabled submission, and identity-scoped drafts.
The valid recovery tests continue asserting no network transaction is sent.

The browser Activity recovery case now enters a short reference, verifies its
field-linked error and disabled recheck button, corrects it with a whitespace-
padded valid reference, and verifies recovery and persistence after reload.

## Commands

```sh
npm test -- test/ui/bridgeRecoveryIdentity.test.tsx test/ui/bridgeScreens.test.tsx
npm run check
npm run test:e2e -- e2e/bridgeRechecks.spec.ts --grep 'unknown move'
```

## Validation

- Node 22.23.0 / npm 10.9.8: full `npm run check` passed with 3,604 tests
  across 182 files and two existing skips. The documentation suites passed
  all 68 checks after this sprint note was added.
- Runtime coverage: 100% of 7,500 statements, 6,949 branches, 1,548 functions
  and 5,360 lines. No thresholds or exclusions changed.
- Typecheck, production build and all 15 release guards passed. First load is
  501,055 bytes / 151,104 gzip, within the existing budgets.
- Two builds were byte-identical across 41 files; Worker source digest recorded.
  `git diff --check` passed.
- The selected browser case was attempted but Chromium failed before startup:
  `MachPortRendezvousServer ... Permission denied (1100)`. No browser assertion
  ran locally. CI must validate the updated error/correction/reload scenario;
  PR #65's successful CI is baseline evidence only.
- No real wallet request, transaction submission or relayer delivery occurred.
