# M59: keyboard position during page retry

Base: merged PR #62 (`653a0c1`). Both check and e2e jobs passed in run
43280926626. This sprint fixes focus loss when retrying a failed deferred
Pool, Activity, Status or Help page.

## Behavior

A focused Try again button moves focus to the persistent main landmark before
it disappears. The loading message remains a polite live status. Success and
repeat failure leave focus where it is: users can Tab into the loaded content
or recovery actions. If the user moves to navigation during the request, its
completion does not reclaim focus. Programmatic retry does not move focus
from another control. A standalone component without a main ancestor can still
retry without throwing.

Initial page loads, transaction services, stored drafts and page-load
cancellation behavior are unchanged. This is a focus change, not an automatic
retry or a full page reload.

## TDD

Eight new acceptance cases failed before implementation: all four pages, with
both successful and failed retry outcomes. They observed focus on the document
body instead of main. After the minimal click-handler change all 30 lazy-page
tests passed, including outside-focus protection, standalone use, navigation
away, stale results, and service/draft preservation. No real funds are used.

The browser missing-Help-chunk scenario now activates retry with Enter, checks
main focus after a cached rejection, Tabs through Try again and Reload page,
and reloads with Enter. It retains its saved-storage and deep-link checks.

## Local commands

```sh
npm test -- test/ui/lazyRoutes.test.tsx
npm run check
npm run test:e2e -- e2e/lazyRoutes.spec.ts --grep 'missing Help chunk'
```

## Validation

- Node 22.23.0: `npm run check` passed with 3,592 tests in 182 files and two
  existing skips. The documentation suites were rerun after adding this note:
  all 65 checks passed.
- Runtime coverage: all 7,489 statements, 6,939 branches, 1,547 functions and
  5,351 lines covered (100%); no exclusions or thresholds changed.
- Strict typecheck, production build and all 15 release guards passed.
  First-load JS/CSS is 501,020 bytes / 151,026 gzip, within existing budgets.
- Two builds were byte-identical across 41 files; Worker source digest included.
- `git diff --check` passed.
- The selected Playwright case could not launch Chromium locally:
  `MachPortRendezvousServer ... Permission denied (1100)`. No browser assertion
  ran. CI still needs to validate the updated keyboard recovery scenario;
  baseline PR #62 CI does not validate this change.
