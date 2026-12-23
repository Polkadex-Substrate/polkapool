# Quality gates: browser tests, bundle budget, Lighthouse

Test counts quoted in docs/TESTING-*.md, docs/TDD-REVIEW.md and
docs/EXPLORER-INTEGRATION.md are snapshots from the day each note was written
(some mention "two existing skips"). Use `npm test` for current unit counts.
The browser suite also has opt-in visual cases. Classify them separately.

## Release screen inventory

Run [Inventory release captures for issue 98](https://github.com/Polkadex-Substrate/polkapool/actions/workflows/inventory-98.yml)
from the release branch or tag. Match the full commit in the artifact name
and `index.json` to the candidate before recording evidence on
[#98](https://github.com/Polkadex-Substrate/polkapool/issues/98). A pull
request run exercises the proposed merge. Repeat on the selected release
revision after merge, and whenever the candidate changes.

The normal browser run skips 25 Sprint 4 and 27 Sprint 5 cases. The inventory
runs both suites with simulated wallets and networks. It requires the 51
runnable cases and the 234 PNGs in the [capture list](../scripts/ci/release-screens.json),
including desktop and phone pairs,
viewport and full-page views, and the two close-ups. The index lists the
SHA-256 of each image. Review viewport images for focus and obscured controls
and record findings on the issue. Full-page captures can repeat sticky bars.

Sprint 4 screens 7 and 8 simulate a fee change during confirmation and a
failed route read before review. Check that the changed fee clears consent
and disables confirmation, and that the failed read leaves the form open
with one error. Neither case requests a signature. The fixed review sheet
covers only the viewport at the top of the full-page capture.

Sprint 5 screen 11 uses simulated route reads. Enter in Amount opens Move
review with focus on the title. Back returns focus to the unchanged amount.
Check both viewport images at each width. No transfer is submitted.

Sprint 5 screen 14 uses a saved swap and two fixture accounts. Check the
other-account message, malformed reference, lookup in progress and no match.
These captures exercise recovery on the simulated chain only.

Sprint 5 screen 15 starts with a simulated arrival at the time the Buy
route opens. The viewport shows focus on the Swap heading. Check the
full-page image for a single Buy title followed by the Swap subheading.

Sprint 4 screen 10 shows Latest move changing from Sent to Received when
a simulated receipt arrives. The test checks the same live region before
and after the update. The index keeps a separate manual check for speech.
Record the browser and screen reader versions and what was announced.
Screen 29 needs a separate test build with a one-hour window. A passing
inventory alone cannot complete release or design approval.

## Browser tests (`npm run test:e2e`)

Playwright (pinned, exact version) drives a real Chromium against a
production build of the app. Nothing needs a live chain or the internet.

CI uses the official Playwright Noble container with browsers and system
libraries preinstalled, pinned by version and digest. Both jobs use Ubuntu
24.04 hosts; JavaScript actions use Node 24, while app commands still use the
Node 22 range in `package.json`. When updating Playwright, update the container
version and verified registry digest too: `test/guards/browserCi.test.ts`
checks agreement with the lockfile. The browser report uploads only if it
exists, including after a passing run. See the CI follow-up in
[M26 validation](TESTING-M26.md) for the package-mirror failure and regression
evidence. Initial setup still requires registry and npm access.

Report uploads have a three-minute timeout and are optional. If hosting fails,
CI emits a warning pointing to the browser-test log. Installation and browser
test failures remain blocking. [M29 validation](TESTING-M29.md) records the
artifact-finalization 404 that motivated this change and the regression checks.

How it works:

- `e2e/support/globalSetup.ts` builds a copy of the app in a temp folder with
  the normal vite build and postbuild. The one difference is the three status
  public keys: throwaway test keys made for that run, so the signed-status
  cases can be tested. The repository's `src/config/statusKeys.ts` is never
  touched and the test keys never reach a release. It then serves the build
  with `vite preview` on port 4173.
- The Polkadex chain is `e2e/support/fakeChain.ts`, a JSON-RPC responder built
  on `test/fixtures/metadata-394.json` by default, attached with `page.routeWebSocket`.
  Anything it does not serve is a JSON-RPC error, which the app shows as
  unavailable. The status host and every other HTTP request are intercepted
  with `page.route`: the status file is answered per scenario, any other host
  is refused and reported as a stray request.
- `npm test` proves the pieces without a browser (`test/e2eSupport/`): the fake
  chain brings the real connection code up, a wrong genesis is refused, each
  status scenario is accepted or refused by the app's own verifier for the
  intended reason, the variant build is production-shaped and leaves the key
  slots empty, and the config is wired (own script, own CI job, not in
  coverage, no `.only`).

What it covers: start-up with no CSP violation, console error or stray host;
moving between all routes; axe (WCAG 2.2 AA tags) on every route, failing on
serious or critical findings; no horizontal scroll at 320 px on every route;
and the chaos drills: RPC unreachable (Offline, never an endless Connecting,
recovers by itself), an RPC that never answers, an RPC answering for another
chain (Wrong network), the status file valid / halt / missing / unreachable /
bad signature / only one signature / wrong network (new swaps stay
off, Pool, Activity and Status stay reachable), a file signed before DECISIONS
262 past its expiresAt (new swaps stay on), and an RPC drop in the middle of
a session (Reconnecting, then Connected without a reload).

What it does not cover: real wallet extensions, a live chain, an Ethereum
wallet, the bridge, a phone. Those stay in the manual checklists
(`docs/TESTING-*.md`).

Running it on your Mac: `npx playwright install chromium` once (a one-time
browser download from Playwright's servers), then `npm run test:e2e`.
CI does both in the `e2e` job. A failing run leaves `playwright-report/` and
`test-results/` (both ignored by git); open the report with
`npx playwright show-report`.

`e2e/shareLinks.spec.ts` (DECISIONS 285 and 289) opens each share address (`/pool`
and the others) on the production build and checks that it serves the same
script tags as `/`, carries its own `og:title`, which the app then shows as
the tab title, and that the app moves to the tab's hash route in the same
document with no CSP violation or stray request;
a query string stays in front of the hash route (`/pool?ref=x` opens
`/?ref=x#/pool`, DECISIONS 289); a hash route on a share address, `/#/` links
and an unknown path are left as they are. `vite preview` serves `pool.html`
at `/pool` as Cloudflare does, but answers an unknown path with `index.html`
where Cloudflare's Worker answers 404, so only the app's side of that case is
covered here.

`e2e/lazyRoutes.spec.ts` also checks that secondary pages are not requested
from Swap, that a delayed download keeps navigation usable at 320 px, that
returning to a page uses its cached module, and that a missing module offers
reload recovery without losing the deep link or browser storage. The loading
state is included in the axe checks. See [M15 validation](TESTING-M15.md) for
the local execution limits; listing a test does not mean it has passed.

`e2e/runtimeReadiness.spec.ts` serves altered runtime metadata to the real
client, checks the approvals notice, disabled guided routes, accessible mobile
layout and navigation, then restores supported metadata and verifies Reload
page recovery without a submission. See [M16 validation](TESTING-M16.md).

`e2e/runtimeRecovery.spec.ts` holds the real client's metadata response during
an announced upgrade and advances the browser clock past the recovery deadline.
It checks the delayed notice and Status row at 320 px with axe, navigation,
late metadata recovery, and Reload page recovery with preserved browser storage.
See [M17 validation](TESTING-M17.md) for local execution limits.

`e2e/receivingAddress.spec.ts` checks the connected wallet's receiving address
at 320 px: keyboard copying to the real browser clipboard, full address
visibility, manual selection after denied access, axe, and no signing or
submission. See [M18 validation](TESTING-M18.md); local Chromium launch remains
blocked, so these new browser assertions await CI or another machine.

`e2e/transferWindows.spec.ts` checks saved and legacy transfer windows on
Activity, export and reload at 320 px with axe. Saved completion claims remain
unverified and no transaction is submitted. See [M19 validation](TESTING-M19.md)
for the test-first evidence and local Chromium launch limit.

`e2e/activityHistory.spec.ts` checks bridge-only history at 320 px with axe,
exact reviewed amounts, newest-first order, account filtering and reload.
It also holds the bridge controller chunk to check that an empty state waits
for history loading. See [M20 validation](TESTING-M20.md) for execution limits.

`e2e/referenceCopy.spec.ts` checks keyboard copying of a saved sending
reference to the real clipboard, manual selection after denied access,
320 px layout, axe and reload. No transaction is submitted. See
[M21 validation](TESTING-M21.md) for TDD evidence and execution limits.

`e2e/activityFilters.spec.ts` checks account Activity filtering at 320 px with
keyboard controls and axe, import, complete export while filtered, reload,
and a matching record arriving after deferred history loading. See
[M22 validation](TESTING-M22.md) for TDD evidence and execution limits.

`e2e/bridgeRechecks.spec.ts` checks keyboard rechecking with a held RPC read,
checking and pending feedback, 320 px layout with axe, missing-reference
recovery and reload. It asserts no signing or transaction submission. See
[M23 validation](TESTING-M23.md) for TDD evidence and execution limits.

`e2e/activityRechecks.spec.ts` checks keyboard verification during automatic
recovery, 320 px layout with axe, reload, and a pool record whose scan has a
missing block. A complete finalized scan is required before reporting expiry.
See [M24 validation](TESTING-M24.md) for TDD evidence and execution limits.

`e2e/activitySaveRecovery.spec.ts` checks failed local or move-history writes,
complete in-memory backups while filtered, keyboard retry at 320 px with axe,
restored storage and reload. No transaction is submitted. See
[M25 validation](TESTING-M25.md) for TDD evidence and execution limits.

M26 adds two browser scenarios for initially inaccessible local and move
history. They export new in-memory records with the keyboard at 320 px, check
partial-backup guidance and axe, then reload and re-import the backup alongside
the preserved history without a submission. See [M26 validation](TESTING-M26.md)
for test-first evidence, CI infrastructure findings and local execution limits.

M27 adds two browser scenarios for failed staged-swap recovery saves. They
retry from Across networks or Activity with the keyboard at 320 px, copy the
swap reference, check axe and reload. Saving does not authorize continuing
the transfer, and neither scenario signs or submits a transaction. See
[M27 validation](TESTING-M27.md) for TDD evidence and execution limits.

M28 adds two browser scenarios for Activity file imports: keyboard cancellation
with focus restoration, a newer file superseding an older pending read, and
navigation discarding an unfinished import. They check storage and reload,
320 px layout and axe without signing or submitting transactions. See
[M28 validation](TESTING-M28.md) for TDD evidence and execution limits.

M29 adds two browser scenarios for backup downloads: retry after a blocked
click with keyboard focus preserved, and a partial backup retaining unreadable
rows through download, reload and reimport. They check file contents,
all-account scope despite filters, named feedback, 320 px layout and axe.
See [M29 validation](TESTING-M29.md) for TDD evidence and execution limits.
That sprint also corrects PR #32's ambiguous Import selectors and empty-region
waits. M27 recovery-save scenarios use the 394 storage
declarations. The recovery helper only adds synthetic declarations on 393.
Empty route data still blocks a transfer. The normal 393 control leaves
Across disabled and shows the upgrade note.

M30 adds two browser scenarios for Activity detail copying: real clipboard
writes by keyboard and selected manual text after denied or missing clipboard
access. They cover action/field tab order, pending replies after filtering,
reload, unchanged history, 320 px layout and axe, with no signatures or
submissions. See [M30 validation](TESTING-M30.md) for test-first evidence and
execution limits. M29's later CI run passed all 72 browser scenarios.

M31 adds incoming/outgoing bridge address-copy scenarios with real clipboard
writes, selected fallbacks, keyboard order, filtering, reload, 320 px layout
and axe. Reference and receiving-address scenarios also check retained focus
and computed manual-field descriptions. PR #34's two M30 browser failures
remain covered by their unchanged assertions; M31 fixes the underlying focus
and description behavior. See [M31 validation](TESTING-M31.md) for the failing
tests, CI evidence and local execution limits.

M32 adds plain and Ethereum-only mobile wallet handoff scenarios at 320 px,
covering exact page URLs, clipboard failures, keyboard focus, axe, route changes
and reload. Nine acceptance cases failed before implementation. The full check
retains 100% coverage. See [M32 validation](TESTING-M32.md) for results and local
browser restrictions. PR #35's final CI and merge runs passed.

M33 adds two browser cases for wallet-panel keyboard dismissal, pending
clipboard replies, reopening and retained focus. Four failing regressions drove
the change; all coverage thresholds remain unchanged. See [M33 validation](TESTING-M33.md)
for results and browser execution limits.

M34 adds two mobile browser cases for Swap settings dismissal, valid/invalid
custom values, reopening, retained focus and axe. Three failing screen tests
drove the change. See [M34 validation](TESTING-M34.md) for evidence and limits.

M35 tests review focus wrapping with collapsed and nested Details sections,
including a real outgoing bridge review with disabled Confirm. A mobile Swap
review browser case checks shared keyboard behavior without signing. See
[M35 validation](TESTING-M35.md) for TDD evidence and execution limits.

M36 extends the mobile review browser case with Escape/Cancel/Close focus
return and keyboard reopening without signatures. Four failing tests drove
the shared lifecycle change. See [M36 validation](TESTING-M36.md) for coverage,
focus-ownership characterizations and browser limits.

M37 adds deposit and withdrawal Pool settings browser scenarios at 320 px,
covering keyboard dismissal, retained values, validation and axe. Five failing
screen regressions drove the change. See [M37 validation](TESTING-M37.md).

M38 adds a mobile Ethereum wallet chooser scenario with keyboard dismissal,
reopening, axe and no provider requests or signatures. Three failing tests
drove the change. See [M38 validation](TESTING-M38.md) for evidence and limits.

M39 adds a browser scenario for cancelled discovery, repeated clicks and a
fresh attempt with a deliberately declining fake wallet. Three failing
regressions drove timer ownership and cleanup. See [M39 validation](TESTING-M39.md).

M40 extends the mobile Ethereum chooser browser case with forward/backward
Tab departure and outside pointer dismissal. Three failing screen tests drive
focus preservation and reopening without providers. See [M40 validation](TESTING-M40.md).

M41 extends both Activity detail browser scenarios with delayed clipboard
rejection while search retains focus. Five failing tests cover the shared copy
controls and intentional retries. See [M41 validation](TESTING-M41.md).

M42 extends the Ethereum chooser browser scenario with a late announcement
while another option is focused. Two failing regressions verify preserved Tab
position without account selection. See [M42 validation](TESTING-M42.md).

M43 extends the mobile Ethereum chooser with initial-letter navigation while
retaining zero provider requests. Four failing acceptance cases and five
compatibility cases cover the shared list. See [M43 validation](TESTING-M43.md).

M44 extends the Ethereum chooser browser case with Control+Home/End focus
preservation. Sixteen failing regressions cover modifier/composition navigation
without consuming the event or selecting a wallet. See [M44 validation](TESTING-M44.md).

M45 extends browser cases for settings, both wallet choosers and reviews with
composing Escape/Tab events. Six failing UI tests drove the guards, while
ordinary dismissal remains covered. See [M45 validation](TESTING-M45.md).

## Bundle budget

`scripts/guards/bundle-budget.sh` measures the first load: the script and
style files named in the built `index.html`, raw and gzip -9. The budget in
`scripts/guards/bundle-budget.conf` is the measured size plus 10%. The file
says how it was measured and how to re-measure after a deliberate change.
The code-split chunks that load later are printed as "all JS chunks" and are
not in the number.

## Lighthouse (PRD NFR-16 targets: LCP under 2.5 s, INP under 200 ms)

The byte budget guards size; Lighthouse measures what a person feels, and
only a real run on the target device class means anything. No script is
needed and none is part of the build. Procedure, on your Mac with Chrome:

1. Build and serve the release build: `NETWORK=polkadex-testnet bash scripts/release/build.sh`
   then `npx vite preview --outDir dist --port 4173` (leave it running), or
   use the live address once deployed.
2. Open the address in a Chrome window with no extensions (a fresh profile),
   open DevTools, Lighthouse panel. Mode: Navigation. Device: Mobile.
   Categories: Performance and Accessibility. Leave throttling at the
   default ("Simulated throttling", Slow 4G and 4x CPU slowdown, which
   approximates a mid-range Android phone on 4G).
3. Run it three times and keep the median. Record LCP, INP is a field metric
   (Lighthouse shows Total Blocking Time and the lab proxy; INP itself needs
   the Timespan mode and a real interaction, or a phone), the performance
   score and the commit shown in the page footer.
4. For the real answer, repeat on a mid-range Android phone over 4G with the
   live address (Chrome remote debugging over USB, Lighthouse panel on the
   Mac) and write the numbers, the phone model and the commit into the release
   notes. The preview server has no gzip and no `_headers`, so its transfer
   sizes are larger than the live site's; trust the live address for timing.
5. If a number misses its target, do not raise the byte budget to match.
   Find what blocks first paint (the Network panel's first-load list is
   the same set the guard measures) and fix that.

The Lighthouse CLI is deliberately not a dependency: it pulls a very large
tree that would have to be pinned and audited for a tool that only runs by
hand. If a scripted run is wanted later, pin an exact version of `lighthouse`
as a dev dependency in its own commit with its lockfile audit.

## Dependency audit exceptions

`npm run audit` runs `scripts/release/audit-check.mjs`. It fails on any high or
critical advisory unless `audit-exceptions.json` (repo root) lists it. Rules:

- Production dependencies (`npm audit --omit=dev`) never get an exception; a
  high or critical there always fails.
- Each exception has `id` (GHSA), `package`, `reason`, `scope` (exactly
  `"dev only"`, proved by the script) and `expires` (YYYY-MM-DD, at most 30 days
  ahead).
- An expired exception fails the build. So does one that no longer matches any
  finding ("remove the stale exception"). A patched release does not fail
  anything by itself: the finding stays until we upgrade, so only the expiry
  forces the review. When the upgrade lands, delete the entry.
- Current state: no exceptions in force. The picomatch entry (GHSA-fc5q-39xc-vjpf)
  was removed 2026-11-18: advisory no longer reported. `audit-exceptions.json`
  is an empty array, which the script accepts.
- The run fails closed: `AUDIT_TODAY` must be a real date, the report must be
  `auditReportVersion` 2, every severity other than info, low and moderate counts
  as serious, a report whose totals or package ratings say high with no advisory
  behind them is refused, and npm runs with `--include=dev --offline=false` and
  without `NODE_ENV`, so the environment cannot blind it. The three test seams
  (`AUDIT_NPM`, `AUDIT_EXCEPTIONS`, `AUDIT_TODAY`) are named in the log when set.
- Who decides: the CTO, per entry, in the pull request that adds or renews it.
  To renew, set a new `expires` (at most 30 days out) and restate why in
  `reason`; never extend past 30 days.
- Do not run `npm audit fix --force` to silence an advisory: it downgrades the
  build tools.
