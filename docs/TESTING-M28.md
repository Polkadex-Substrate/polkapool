# M28: cancellable Activity imports

Branch: `feat/m28-activity-import-lifecycle`, based on main `7a5297d` after
[PR #31](https://github.com/Polkadex-Substrate/polkapool/pull/31) merged.
At review time, the PR and merge CI runs were queued. The last completed
browser pass remains [PR #30's run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43044468623),
which ran 66 scenarios; it does not establish a pass for M27 or M28.

## Behavior and review

Activity announces that it is reading an import file and offers Cancel import.
Cancelling discards the pending result before any local activity, move history
or preserved unreadable rows can be added. Selecting another file supersedes
the earlier read, including when the replacement is too large or cannot be
read. A late result or error cannot change the newer import's progress or
feedback. Dismissing the file picker leaves an existing read alone, and the
same file can be selected again after cancellation.

Leaving Activity, losing its services, or replacing its network configuration,
Activity store or storage invalidates pending reads. Returning to the page
does not restore permission for the old read to write. A wallet switch or
disconnect does not cancel an import: backups still merge browser-wide
history for this network, while the visible list remains account-filtered.
Normal service updates and bridge-controller loading also leave the read
active. At completion the current controller receives move history, avoiding
the previous stale closure and unnecessary request to import again. If the
controller is still absent, the existing import-again guidance remains.

Import feedback has its own named live region. Export feedback cannot hide
reading progress, and finishing a read cannot overwrite an export error.
When the focused Cancel button disappears after cancellation, success or
failure, focus returns to Import. Focus on other controls stays put.

Cancellation discards the result of `File.text()`; that browser API itself
has no abort control. Parsing and merging begin synchronously only after the
read passes the lifecycle guard, so cancellation is available during reading,
not as an undo after records have been added. The 2 MB bound, legacy and v2
formats, network validation, deduplication, storage protections and unreadable
row preservation remain in effect. Imported records cannot authorize a new
transaction or establish verified delivery.

## Test-first evidence

Twelve acceptance cases failed against unchanged M27 source for the intended
reasons: missing progress/cancellation, stale history writes after replacement
or navigation, late errors overwriting current feedback, and imports using an
old or missing bridge controller. All twelve passed after the lifecycle guard
and current-controller binding were implemented.

Review then added three failing keyboard-focus cases. Before the fix, focus
fell back to the document body when Cancel disappeared. All three passed
after returning focus to Import only when Cancel held focus.

Thirteen passing characterizations cover old reads finishing before a newer
read, picker dismissal, reselecting a file, services disappearing and returning,
concurrent history updates, a controller still loading, independent export
feedback, synchronous read failures, wallet switching/disconnection and
preserving focus elsewhere. Two wallet fixture waits were corrected to select
an account explicitly after supplying multiple accounts; those setup errors
are not counted as behavior regressions. The new UI suite contains 28 tests.

Two browser scenarios hold real File reads in a test-only browser shim. They
check keyboard cancellation and focus, newer-file precedence, navigation away
and return, preservation through reload, all three storage categories, mobile
layout at 320 px and axe. Both assert zero signing or transaction submission,
and no page, console, CSP or unexpected-request errors. The application has no
test hooks or browser-only bypass.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m28-activity-import-lifecycle
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/activityImportLifecycle.test.tsx
npm run test:e2e -- e2e/activityImportLifecycle.spec.ts
```

On Activity, import a previously exported backup. Reading progress may be
brief for a small local file. When reading takes longer, cancel it or select
another file; only the current completed selection should add records. Use
the controlled browser tests for repeatable timing instead of relying on a
particular disk speed. Navigating away during reading must discard the file.

## Validation and limits

The final full check passed 3,248 tests across 160 files with two existing
fixture-dependent skips. Coverage is 100% for statements (7,388), branches
(6,823), functions (1,516) and lines (5,272). Type checking, the production
build and all 15 guards passed; socket suites remained enabled.
First-load JS and CSS are 496,483 bytes raw and 149,847 gzip, within the
unchanged budgets of 534,765 and 162,050 bytes.
Two production builds were byte-identical across 41 files, including the
release manifest, and the Worker source digest check passed.

The browser suite lists 70 scenarios across 17 files. Both new scenarios were
attempted locally, but macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. The
final focus assertion was added after that blocked attempt. Listing and type
checking do not execute browser assertions; these checks await PR CI or a
permitted machine. No live testnet transaction or relayer delivery was run.
Valid staged-swap recovery details remain outside Activity exports.
Dependencies, coverage scope and coverage-ignore settings are unchanged.
