# M25: recover from Activity save failures

Branch: `feat/m25-activity-save-recovery`, based on main `76efc08` after
[PR #28](https://github.com/Polkadex-Substrate/polkapool/pull/28) merged.
M24's pull-request CI completed successfully during this sprint, including
its browser scenarios ([run 42967444704](https://github.com/Polkadex-Substrate/polkapool/actions/runs/42967444704)).
The earlier main push run was cancelled; it is not counted as passing evidence.

## Behavior and review

Activity now reports failed writes independently for swaps/pool changes and
for move history. The warning remains visible when records are filtered away
or the wallet is disconnected. A network check can succeed while its updated
record remains unsaved; both outcomes are visible. Imports retained only in
memory and failed removals also show the warning.

Retry saving writes the current full history for that network, including
records outside the current filter or selected account. It reports continued
failure or successful persistence. Retrying does not start a network check,
request a signature, submit a transaction, alter a reference, change a
timestamp or replace the active transfer. Later in-memory changes and removals
are preserved. Each history's recovery is independent of the other.

Export continues to include the records currently held in memory, including
changes that failed to save. Downloading a backup does not clear the browser's
save warning. Retry feedback resets when its store/controller is replaced or
the page is reloaded. Successful persistence survives reload; temporary
feedback does not.

Review found that successful move-history writes could hide a failed staged
swap checkpoint. History now has its own save flag, while the move screen's
aggregate save flag requires both history and checkpoint persistence. Retrying
move history does not rewrite a checkpoint or clear its failure. A subsequent
successful checkpoint write clears only that checkpoint's failure.

Review also found that storage becoming writable after an initial read error
could let a new write replace history the app had never loaded. Local and move
history writes now refuse that overwrite. Existing protection for unreadable
rows that could not be set aside also applies to retries.

## Test-first evidence

Thirteen acceptance/regression cases cover the save controls, repeated failure,
latest-record retries, complete in-memory exports, imports, removals, successful
network reads with failed persistence, and independent checkpoint/history
status. One test initially raced the lazy Activity route; its fixture was
corrected to wait for the page. A rerun against the unchanged M24 source then
confirmed all thirteen fail for the intended missing behavior, followed by
all thirteen passing with the implementation restored.

Two further failing regressions drove the initial-read protection: local and
move histories remain untouched when their first load failed, even if later
writes would succeed. An existing test that expected an empty import to replace
inaccessible history was corrected to require preserving the original data.

Eight passing characterizations cover save-status notifications without record
replacement, unavailable storage, unreadable-row protection, checkpoint/history
independence during retries, initial rendering and replacement of the local
store. These were not additional red phases. The four new suites contain 23
tests in total.

Two browser scenarios inject storage write failures for local or move history,
import new records, export a complete in-memory backup while filtered, retry
with the keyboard at 320 px, run axe, restore writes and reload. They assert
zero signing and transaction submission.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m25-activity-save-recovery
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
npm test -- test/ui/activitySaveRecovery.test.tsx test/ui/activitySaveStatus.test.tsx test/ui/historySaveGuards.test.ts test/ui/moveSaveStatus.test.ts
npm run test:e2e -- e2e/activitySaveRecovery.spec.ts
```

The browser scenarios simulate full storage without changing real wallet or
chain data. If the app reports an actual save failure, export the available
activity before leaving. Free storage or restore browser storage access, then
use the matching retry control. A successful retry should remove that warning
and show a saved confirmation without opening the wallet.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 3,170 tests across 155 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,338), branches (6,771), functions (1,506) and lines (5,240). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. All 23 tests in the four new suites pass.

First-load JS and CSS remain within budget at 494,951 bytes raw and 149,550
gzip. Two production builds were byte-identical across 41 files, including
the release manifest; the Worker digest check passed.

The browser suite lists 64 scenarios in fourteen files. Both new scenarios
were attempted, but macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. They
remain enabled for CI or another machine. Listing tests does not run their
assertions; browser downloads, keyboard behavior, narrow layout and axe remain
unverified locally. M24's browser assertions passed in PR #28 CI.

Retry cannot reconstruct history that failed its initial load or bypass the
unreadable-row safeguard. Export the records available in this visit before
reloading to read the preserved history again; unavailable data cannot be
included in that export. The move-history retry does not retry or export a
valid staged swap checkpoint. Keep its transaction references and follow the
existing move-screen recovery guidance if that separate save failed.

No dependency versions, coverage exclusions or ignore hints were added.
No live testnet transaction or relayer delivery was performed.
