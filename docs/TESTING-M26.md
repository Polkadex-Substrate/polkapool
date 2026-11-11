# M26: explain protected Activity history and recovery

Branch: `feat/m26-activity-recovery-hardening`, based on main `aafd0bc`
after [PR #29](https://github.com/Polkadex-Substrate/polkapool/pull/29).

## Review and behavior

M25 protects stored history when its initial read fails, or when unreadable
rows cannot be set aside. Review found that Activity still offered retries
that could never write in those cases. Move history could also look empty
after storage became readable, even though the controller had not loaded the
preserved records.

Activity now distinguishes a failed write from protected history. Ordinary
write failures retain their separate retry controls. Protected local and move
histories instead show an alert explaining that saving is paused, that exports
may be incomplete, and that recovery requires restoring storage access or
space and reloading after exporting available records. This applies before
any new write and while disconnected or filtered. The initial move-history
load result is retained for the controller's lifetime; later storage access
does not make its in-memory history complete.

The empty-history state and filtered no-match guidance now account for an
unavailable move history. A successful export after an initial load failure
explicitly reports that it contains only available records. The app preserves
the existing on-disk history; it never reloads automatically or offers a
misleading save retry. If required storage still cannot be read, the existing
export safeguard stops the download and explains why.

After access is restored, reload reads the preserved history. Importing the
backup then merges the records retained during the earlier visit. Export,
reload recovery and import do not request a signature or submit a transaction.
They do not change a transfer's network outcome or staged-swap checkpoint.

## Test-first evidence

Eight acceptance regressions were run against unchanged M25 source after
correcting the fixture to explicitly load the lazy move controller. All eight
failed for the intended missing alerts, false empty-history state or missing
partial-export notice. A ninth regression for unavailable browser storage
also failed before implementation. All nine then passed.

The recovery tests additionally characterize export/reload/re-import merging,
filter guidance, wallet disconnect, preserved raw data, and no transaction
submission. A reload fixture explicitly reselects the wallet after its earlier
disconnect, honoring the existing persistent opt-out. The two older save-retry
tests now use a failed write after a successful read, keeping their assertions
about retry feedback distinct from unavailable storage.

Two browser scenarios exercise a denied initial history read, restored access,
an import retained in memory, keyboard export at 320 px, an incomplete-backup
notice, axe, reload, re-import and another reload. They verify that the original
history and new records both survive, with no wallet signing or submission.

## Run locally

Use Node 22 (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m26-activity-recovery-hardening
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
npm test -- test/ui/activityLoadRecovery.test.tsx test/ui/activitySaveRecovery.test.tsx test/ui/historySaveGuards.test.ts
npm run test:e2e -- e2e/activityLoadRecovery.spec.ts e2e/activitySaveRecovery.spec.ts
```

For an actual protected-history alert, export available activity and retain
the backup. Restore storage access or free space without clearing Polkapool's
site data. Reload, check that the previously saved records return, and import
the backup to recover records from the earlier visit. Unavailable history
cannot be reconstructed from an incomplete export alone.

## Validation and limits

`npm run check` on Node 22.23.0 passed 3,182 tests across 156 files, with two
existing fixture-dependent skips. Coverage remains 100% for statements
(7,343), branches (6,779), functions (1,506) and lines (5,243). Type checking,
the production build and all 15 guards passed; socket suites remained enabled.
First-load JS and CSS total 495,516 bytes raw and 149,640 gzip, within the
unchanged 534,765/162,050 budgets.
Two production builds were byte-identical across 41 files, including the
release manifest; the Worker digest check passed.

The new browser scenarios were attempted locally. macOS denied Chromium's
`bootstrap_check_in` for MachPortRendezvousServer (permission denied 1100)
before page startup. Their browser assertions, downloads, layout and axe have
not passed locally. They remain enabled for CI or another machine. The full
browser suite lists 66 scenarios in 15 files; listing does not execute them.

M25's [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43034153387)
passed its main check but failed installing Chromium's system libraries:
the Ubuntu package mirror could not be resolved. No browser assertions ran in
that attempt. The failed job was retried during M26 and again failed at the
same installation step with the same DNS error. These infrastructure failures
do not establish an application regression or a browser-test pass.

No dependencies, coverage exclusions or ignore hints were added. No live
testnet transaction or relayer delivery was performed. Move-history recovery
still does not retry or export a valid staged-swap checkpoint.

## CI follow-up: dependency installation and runner warnings

PR #30 repeated the package-mirror DNS failure. The browser job now uses
the [official Playwright image](https://playwright.dev/docs/docker), with
Chromium and its system libraries already installed. Version 1.64.1 matches
all three Playwright packages in the lockfile; its multi-platform image digest
was verified against Microsoft Container Registry and pinned in the workflow.
There is no runtime package-mirror installation step. This still requires
access to the image registry, npm and GitHub services.

Both jobs explicitly use Ubuntu 24.04 so the `ubuntu-latest` migration cannot
silently change their host OS. Checkout 7.0.1, setup-node 7.1.0 and
upload-artifact 7.0.2 are pinned to release commits whose `action.yml` declares
Node 24. The app's Node 22 engines range remains unchanged. Action SHA pinning
is now enforced by the existing guard. Reports upload on success or failure
only when a report exists, and never after cancellation.

Five workflow regressions failed before the changes, then passed; one passing
characterization preserves the mandatory full browser suite and lockfile
install. The focused workflow, action-pinning and Node-floor suites passed
all 23 tests. The image/lockfile check will reject a Playwright upgrade that
does not also update the container version.

The follow-up `npm run check` passed 3,188 tests across 157 files with the two
existing fixture skips, 100% coverage in all four metrics and all 15 guards.
The workflow also parses as YAML. Browser execution of the container change
is validated separately by the updated pull-request CI run.
