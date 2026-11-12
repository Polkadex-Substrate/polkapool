# M58: predictable local startup

Base: merged PR #61, commit `2774167`. Its check and browser jobs passed in
run 43174788646. The later storage-teardown fix (`bf5bdd5`) was not in that
merge; it is carried into this branch as `7e44f6d`.

## Scope

- A read-only `bash scripts/check-runtime.sh` works before npm, even with an
  unusable Node installation. It identifies selected executable paths and
  diagnoses missing executables, startup failures and unsupported versions.
- Node 22.10 or newer within Node 22 and npm 10.9.x match the app requirements.
  stderr warnings remain visible without contaminating version parsing.
- README commands stop on failure. `STARTUP.md` explains worktree ownership,
  missing runtime libraries and temporary versus permanent Node installations.
- Browser boot tests use fresh storage fixtures instead of clearing restored
  host storage. No app transaction or connection logic changes.

## Test-driven development

The initial 15 shell acceptance cases failed because the requested script did
not exist. After implementation those passed. Running against the real portable
Node exposed npm's stderr warning being mistaken for a version string. Added a
sixteenth case, observed it fail, then kept stderr separate from captured stdout.
All 16 shell cases and six boot cases pass. Shell tests use isolated PATHs and
fake executables, including paths containing spaces, without touching system
packages or making network requests.

The carried storage fix has its own red/green evidence in `TESTING-M57.md`:
missing and throwing host storage both failed in teardown before isolation.

## Manual runtime checks

The standalone Node 22.23.0 / npm 10.9.8 passes the new check. Selecting the
machine's Homebrew Node reproduces the actual `libsimdjson.34.dylib` loader
failure and prints repair guidance before attempting npm. The script does not
repair that installation or change the user's PATH.

No browser behavior changed. This sprint does not establish live testnet,
wallet or relayer operation. No transactions were sent.

## Final validation

- `npm run check` passed with Node 22.23.0 / npm 10.9.8: strict typecheck,
  build, 3,580 passing tests in 182 files and two existing skips.
- Runtime coverage remains 100%: 7,487 statements, 6,937 branches, 1,547
  functions and 5,350 lines. Shell acceptance tests are separate from the
  runtime TypeScript coverage gate; no thresholds or exclusions changed.
- All 15 release guards passed. First load: 500,936 bytes / 151,002 gzip,
  within the unchanged 534,765 / 162,050 budgets.
- The first full run caught the new script's missing executable permission;
  that was fixed before repeating the complete check successfully.
- `git diff --check` passed.
- Reproducibility check passed: two byte-identical builds across 41 files,
  with the Worker source digest included in the release digest.
