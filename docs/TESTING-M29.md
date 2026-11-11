# M29: Activity backup downloads and report-upload resilience

Branch: `feat/m29-activity-backup-downloads`, based on main `58749b6` after
[PR #32](https://github.com/Polkadex-Substrate/polkapool/pull/32) merged.
PR #32's CI completed during this review: the main check passed, and the
browser job reported 61 passes and nine failures. The merge run was cancelled.
The browser regressions and their corrections are recorded below.

## Behavior and review

Activity now describes the scope of Export before downloading: it includes
swap, pool and move history for every account on this network, including
records hidden by filters. Valid swap recovery details needed to continue a
swap across networks remain outside the file; the page says so explicitly.
Both descriptions are associated with the Export button for screen readers.

A named export status announces that the backup download was requested and
asks the user to check the browser's downloads before leaving. The app cannot
confirm that a browser download finished or that the user saved its file.
A successful retry replaces an earlier failure instead of leaving the stale
error visible. Partial-history and preserved-unreadable-record notices appear
together when both apply. A later failed attempt replaces the previous
request and its notices without claiming a new backup was downloaded.

Export feedback resets when the network configuration, Activity store,
storage or move controller changes, or when Activity loses its services.
Normal service refreshes, wallet switches, disconnects and filters leave the
network-wide backup scope intact. Import feedback remains independent.
Downloading does not mark unsaved history saved or dismiss its warnings.

The temporary download link is attached during its click and removed
afterward. Each allocated Blob URL is released after a short grace period,
including when link creation or clicking fails. The timer survives component
unmounts without retaining services or history. It gives the browser time to
start consuming the URL; it does not detect download completion. URL cleanup
errors cannot change the reported outcome of the request.

## Test-first evidence

Fourteen UI acceptance tests failed against the unchanged M28 code for the
intended reasons: missing named feedback and scope descriptions, a stale
error after retry, hidden unreadable-row notices on partial exports, feedback
surviving context replacement, a detached download link, immediate URL
revocation, leaked URLs after failures and cleanup changing the request result.
All fourteen passed after implementation.

Ten passing characterizations cover JSON content and MIME type, sequential
success/failure, unavailable storage and recovery, serialization/allocation
failure, current records after service refresh, unsaved-history warnings,
keyboard focus, independent import feedback, and all-account exports while
filtered, switching wallets or disconnected. The new UI suite has 24 tests.

Two browser scenarios exercise a blocked download followed by a real file
download, and a partial backup with preserved unreadable rows followed by
reload and reimport. They check keyboard focus, accessible descriptions,
320 px layout, axe, file content and account filtering, with zero signing or
submitted transactions and no page/console/CSP/unexpected-request errors.

## CI report-upload follow-up

The [main run on M26](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43094914040/job/130781115752)
shows all 66 browser scenarios passed in 3.7 minutes. The upload transferred
its report but later failed `FinalizeArtifact` with HTTP 404, `artifact not
found`, after roughly 13 minutes. The run ultimately failed because of report
hosting. This does not establish a cause for later queued runs.

A new failing workflow regression drove a three-minute timeout and
`continue-on-error` on only the optional report-upload step. A separate
warning identifies upload failure and points to the browser-test log. The
lockfile install, full browser test step and job still fail normally when
their checks fail. Existing report-presence and cancellation conditions,
action pins, image digest, runner versions and test commands are retained.
All seven workflow regression tests pass. This uses GitHub's documented
[step timeout and failure handling](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
and [pre-handling step outcome](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts).
The new hosted workflow behavior still requires CI execution.

## PR #32 browser regression follow-up

The [PR #32 browser log](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43098891068/job/130784482480)
provides the failing browser evidence for three test-setup defects:

- Five existing import scenarios used Playwright's substring label matching,
  which now also selects the named Activity import status region. All browser
  Import selectors now require an exact label, including the new M29 cases.
- Two M28 scenarios waited for an empty move-history section to have visible
  dimensions. They now wait for attachment, which proves the controller loaded
  before any history exists. Visible imported rows and reload checks remain.
- Two M27 recovery-save scenarios used unmodified spec 393 metadata, which
  deliberately keeps Across networks disabled because fee declarations are
  missing. Only these scenarios now opt into a synthetic recovery fixture.
  The normal fixture and all production runtime gates remain unchanged.

A real-client regression failed with the unchanged metadata and passed after
adding the recovery fixture's declarations. It verifies that the fixture opens
the workspace, leaves its input metadata unchanged, supplies no usable bridge
route and makes no submission. The declarations are synthetic empty Option
entries for testing local recovery persistence; they are not release 394
metadata and cannot validate fee calculation or live bridge compatibility.
Two further DOM rehearsals use the real client, fake node and wallet to cover
late-hash recovery, retry from Swap or Activity, persistence and the requirement
for fresh verification after reload. A DOM fixture path setup was corrected
before its assertions ran; that setup error is not a production regression.

The nine browser cases remain enabled. Their corrections still need a hosted
Chromium run; successful unit or DOM checks do not establish a browser pass.

## Run locally

Use Node 22 (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m29-activity-backup-downloads
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/activityExportFeedback.test.tsx test/guards/browserCi.test.ts
npm test -- test/e2eSupport/recoveryFixture.test.ts test/e2eSupport/recoverySavingDom.test.tsx
npm run test:e2e -- e2e/activityExportFeedback.spec.ts
npm run test:e2e -- e2e/activityImportLifecycle.spec.ts e2e/swapRecoverySaving.spec.ts
```

On Activity, filter the list and export. Read the scope notice, then check the
browser's downloads for the JSON file. The file must include other saved
accounts and hidden records. Export success must not hide browser-save
warnings. Use the browser scenarios for repeatable download failures and
initially unavailable history; they do not use a live wallet or chain.

## Validation and limits

The final full check passed 3,281 tests across 163 files with two existing
fixture-dependent skips. Coverage is 100% for statements (7,394), branches
(6,823), functions (1,519) and lines (5,275). Type checking, the production
build and all 15 guards passed. Socket suites remained enabled. The updated
workflow also parses as YAML, and the browser suite lists 72 scenarios across
18 files.

First-load JS and CSS are 496,885 bytes raw and 149,963 gzip, within the
unchanged budgets of 534,765 and 162,050 bytes.
Two production builds were byte-identical across 41 files, including the
release manifest, and the Worker source digest check passed.

Both new browser scenarios were attempted locally, but macOS denied Chromium's
`bootstrap_check_in` for MachPortRendezvousServer (permission denied 1100)
before page startup. Listing and type checking do not run browser assertions.
The M29 browser checks await PR CI or a permitted machine; the older 66-case
pass does not validate them. No live testnet transfer or relayer delivery was
performed. No dependencies, coverage exclusions or ignore hints were changed.
