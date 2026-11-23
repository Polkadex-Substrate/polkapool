# M64: composition-safe recovery submission

Integrated on local main `82c2999` (PR #78), which did not contain the M64
change from the earlier local commit `87e316e`. Fetching current remote state
was blocked by GitHub DNS resolution; the GitHub connector returned 404.

## Behavior

The shared recovery reference field cancels Enter keydown when the native
event reports `isComposing`. This prevents implicit form submission while
confirming input-method text. The draft and focus remain in place; other keys
and ordinary Enter retain their behavior. Both transfer and saved-swap forms,
including changing a reference, use this component.

The newer asynchronous verification, busy state, reference normalization and
field-linked messages are preserved. Recovery does not sign or send funds.

## Test-driven development

Two new regressions (empty and valid drafts) failed before implementation
because composition Enter was not canceled. After the fix, all 65 tests in
four recovery/form screen suites passed. The tests also check ordinary Enter,
non-Enter composition keys, draft preservation, focus and no early recovery.
The browser scenario now checks synthetic composition cancellation before
real Enter submission and reload recovery. Native IME behavior still needs
real browser qualification.

## Current validation limitations

The installed Node 22 binary cannot load `libsimdjson.34.dylib`. Focused tests
ran with Node 26.13.0 and installed Vitest 4.1.12, not the required Node 22 and
locked Vitest 5.1.0. These results are supplementary, not release qualification.
`npm run check` stops at type checking because Playwright dependencies are
missing; browser execution also stops because `playwright` is unavailable.
Vite bundling passed, but postbuild rejected npm 11.20.0 because reproducible
release metadata requires npm 10.9. All 67 documentation command checks and
`git diff --check` passed.
No coverage threshold or test-suite configuration was changed. Earlier M64
coverage results do not establish coverage for this newer base.

Run with the required Node 22 and locked dependencies before merging:

```sh
npm ci
npm run check
npm run test:e2e -- e2e/bridgeRechecks.spec.ts --grep 'unknown move'
```
