# M27: save staged-swap recovery details

Branch: `feat/m27-swap-recovery-saving`, based on main `a5bce23` after
[PR #30](https://github.com/Polkadex-Substrate/polkapool/pull/30) merged.
That PR's [CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43044468623)
passed the main checks and all 66 browser scenarios, including M25 and M26.

## Behavior and review

Swap under Other Networks and the Activity page show failed saves of staged-swap
recovery details separately from move-history saves. Retry saving writes the
latest recovery state without checking the network, requesting a signature,
submitting a transaction or changing a transfer's outcome. It reports another
failure or successful persistence. Saving recovery details cannot hide an
unsaved move history, and saving history cannot hide an unsaved recovery record.

While a save is unsuccessful, the connected owner can copy the complete swap
reference. The existing copy control offers a selected text field if clipboard
access fails. A missing reference has no copy action. Changing accounts or
disconnecting hides another account's reference. Temporary save feedback
resets when the controller, checkpoint or account changes, or the view remounts.
Warnings remain visible when Activity is filtered or the wallet disconnected.

Review found that a later checkpoint write could overwrite recovery details
that failed their initial read. All recovery writes now refuse that overwrite
for the controller's lifetime. Unreadable records that could not be set aside
also remain protected. These cases explain the recovery steps instead of
offering a retry that cannot succeed. Storage access returning does not make
an incomplete in-memory state safe to write over preserved data.

Clearing a checkpoint now writes empty text, which both existing readers
already treat as no recovery record. Previously, a JSON object containing a
null checkpoint was treated as unreadable on reload. A failed clear can be
retried without restoring the older checkpoint. Older unreadable saved data
is still preserved by the existing safeguards; this is not a data migration.

Both outbound swap-then-move and inbound move-then-swap records retain their
account, pair, call, hash, sending block and source-move association. Reload
still requires fresh transaction verification before continuing. A save retry
does not invalidate an in-flight verification, and existing account-change
and stop guards still discard its stale result.

## Test-first evidence

Eleven acceptance cases failed against the unchanged M26 source: missing
save-state/control behavior, missing recovery guidance, and an observed
overwrite after an initial read failure. The first implementation passed ten;
the remaining case then failed specifically because clearing still wrote a
JSON null-checkpoint record. Changing the cleared representation made all
eleven pass.

Eight additional passing characterizations cover verification in flight,
account changes and stopping, unavailable storage, inbound source association,
late hashes, clipboard fallback, controller replacement and blocked data.
One fixture was corrected to use the current move-history key rather than an
obsolete key; that setup error is not counted as a behavior regression.
The two new suites contain 19 tests in total.

The broader suite caught duplicate Activity notices caused by sibling
components sharing a React key. Giving the new panel its own network key
resolved the existing Activity and flow regressions; the affected suites pass.

The original browser scenarios recovered a late swap hash while writes failed,
then retried from Swap or Activity at 320 px. They check keyboard saving,
reference copying, axe, persistence after reload and disabled continuation
until fresh verification. Both assert zero signing and submitted transactions.

## Run locally

On main, the #225 checks compare the unsaved swap warning on Swap and Activity
at 320 and 1280 px with normal and doubled text.

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch main
git pull --ff-only
node --version
npm --version
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/swapRecoverySaving.test.ts test/ui/swapRecoverySavingScreen.test.tsx test/ui/moveSaveStatus.test.ts
npm run test:e2e -- e2e/swapRecoverySaving.spec.ts
```

If a staged-swap recovery save fails, keep the displayed swap reference before
leaving. Restore storage access or free space without clearing Polkapool site
data, then choose "Try to save swap details again". A successful save should
remove the warning and show a confirmation without opening a wallet.
If the app could not initially read the saved recovery details, keep new
references and restore access before reloading. Retry cannot replace the
preserved data.

## Validation and limits

The final full check passed 3,215 tests across 159 files with two existing
fixture-dependent skips. Coverage is 100% for statements (7,356), branches
(6,811), functions (1,510) and lines (5,251). Type checking, the production
build and all 15 guards passed. Socket suites stayed enabled.
First-load JS and CSS are 496,272 bytes raw and 149,783 gzip, within the
unchanged budgets of 534,765 and 162,050 bytes.
Two production builds were byte-identical across 41 files, including the
release manifest, and the Worker source digest check passed.

The browser suite lists 68 scenarios across 16 files. Both new scenarios were
attempted locally, but macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. Listing
does not execute assertions; the new browser checks await PR CI or a permitted
machine. PR #30's browser pass applies to the preceding version.

Activity exports still do not contain valid staged-swap recovery details; the
new warning says so explicitly. A copied reference is not a full recovery
backup or proof of success. No live testnet transaction or relayer delivery
was performed. Dependencies, coverage exclusions and ignore hints are unchanged.
