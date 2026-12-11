# Roadmap: sprints from the end of the audit backlog

For current priorities and sprint status, see [PRODUCT-BACKLOG.md](PRODUCT-BACKLOG.md).
The dated reconciliation sections below retain historical evidence.

Starting point: commit `175c1af` (branch `fix/s5-sprint`), 2026-11-18. Audit
Sprints 1 to 5 (70 findings from the full audit of 2026-11-12) are built and
reviewed; what is left of them is in Sprint 6. Read
[MAINTAINER-GUIDE.md](MAINTAINER-GUIDE.md) first; the ids below (MON-, UI-,
REL-, FR-, NFR-, DECISIONS numbers) are explained there.

Each sprint is written to be picked up cold. Roles, not names:

For current implementation gaps and the inputs needed through Sprint 11,
see [remaining sprint acceptance](SPRINT-ACCEPTANCE.md). Historical scope
tables below are not completion records.

- **product owner**: product scope, money limits, PRD changes, funding of
  test wallets, Cloudflare account, release approval.
- **chain team**: runtime, governance proposals, testnet faucet.
- **design owner**: writes the UX spec before code and reviews fidelity
  against screenshots.
- **status key holders**: three people, any two sign the status file.
- **reviewer**: an engineer other than the author; "full review" means an
  independent read of the whole diff with the tests run and failure cases
  attacked, "light review" means a diff read and the checks run.
- **maintainer**: you.

## How every sprint runs

1. Branch from current `main`. Only one open branch per workstream at a time.
2. For each item: a failing test committed first (`test(red): ...`), then the
   smallest fix (`fix: ...` / `feat: ...`), then refactor. Characterization
   tests are labelled as such.
3. A real design choice gets the next DECISIONS number (251 onwards).
4. Before asking for review: `npm run check`, `bash
   scripts/release/repro-check.sh`, `npx playwright test --list`, and
   `npm run test:e2e` on a machine with Chromium.
5. Review as stated in the sprint. Fix findings red then green.
6. Merge with a merge commit (never squash), resolving conflicts locally,
   never with the hosting site's merge buttons.

## Review reconciliation: 2026-11-23

This is a source review against cached `main` at `6cfc3f6`, with the signing
and tooling integration on top. It is not verification of the deployed site.
Historical sprint entries below remain historical; confirm current remote
heads and CI before deciding what is ready to merge. No P0 issue was proved
by this review. Severity is separate from whether a proposal is approved.

| Severity | Action and current evidence | Sprint and acceptance |
|---|---|---|
| P1 | The source-name release guard can print success after a shell parser failure on macOS bash 3.2. Reproduced with planted violations; fixed locally with separate failing-test and implementation commits. | Sprint 6 follow-up, before release: independent red/green reproduction, clean input and scan-failure cases; required toolchain and release checks still gate shipping. |
| P2, unconfirmed | Check desktop swap-arrow geometry at rest, hover and keyboard focus at widths of at least 700 px. Source layout alone does not prove clipping or overlap. Two characterization cases in `e2e/swapLayoutGeometry.spec.ts` cover 768/1280 px at rest, keyboard focus and settled hover; browser execution is blocked. | Sprint 9, with Sprint 10 launch evidence: browser geometry at normal and enlarged text/zoom, screenshots and design review before any visual change. |
| P2, unconfirmed | Check all five navigation labels at 320 and 360 px, including enlarged text and keyboard focus. Four characterization cases in `e2e/swapLayoutGeometry.spec.ts` cover default and 125% navigation text; browser execution is blocked. | Sprint 9 and Sprint 10 launch evidence: full label visibility, no horizontal overflow or obscured focus; do not remove existing accessible names. |
| P2 proposal | Assess bridge form parity and balance-plus-fee-aware Max. Do not assume a displayed balance is fully spendable or that both networks use the same fees. | Sprint 9 design, Sprint 11 unless required for mobile acceptance: written spec first; amount, fee, balance and signing review; failing behavior tests before code. |
| P3 optional | Percentage buttons, a slider, review grouping, dual-wallet presentation, Activity next-action links, token-chip usability and a gauge need product/design prioritization. | Sprint 11: spec and usability evidence before implementation; do not treat stylistic preferences as confirmed defects. |
| Decision required | Fiat values and a proposed 20% minimum warning need an agreed price source, units, threshold meaning and user action. | Sprint 10 price-source decision or Sprint 11 enhancement: no invented prices or warning thresholds. |

The six characterization cases are authored, not passing browser evidence.
They do not cover real browser zoom, intermediate animation geometry, or
mobile keyboard-focus appearance; these remain in the acceptance work.

Preserve the existing computed labels, withdrawal preview, pulsing loading
placeholders and explorer links. Do not add testnet USD valuation, guessed
12-second or 10-to-15-minute arrival promises, claim actions without a supported
recovery path, or fixed rewards. Any timing estimate must come from verified
network evidence. These constraints apply to the proposed design work too.

Testnet activation separately requires all three public status keys in a
reviewed and tested deployed build, followed by a fresh status with two
signatures and live verification. A partial key set cannot enable swaps.

### Integrated follow-up evidence

PR 80 was merged and pushed to `main` at `64d9a2c`. The maintainer supplied
successful `ci/check` and `ci/e2e` results for PR 80 before that merge.
Those results do not cover the subsequent status-fixture work below, and
post-merge CI has not been independently retrieved in this environment.

The signing cancellation and late-subscription fixes passed independent
red/green review. The RPC follow-up below also passed independent review
and was combined locally with a merge commit. The integrated submission,
RPC, spike and bridge readiness suites pass 73 tests using the available
Node 26 and Vitest 4.1.12. This is supplementary evidence, not the required
Node 22 release qualification or live testnet evidence.

Required release validation remains blocked by the broken Node 22 install,
missing dependencies and dependency-lock mismatches. Browser geometry cases
remain unexecuted. GitHub DNS/access failures prevent refreshing remote
heads, pushing and checking CI. These local integrations do not close the
sprints or authorize release; mode 1 remains disabled.

### Sprint 6 status-screen follow-up

S6-8 screens 12 and 13 now have signed fixtures and executable capture
cases instead of `fixme`. The unknown-message file is correctly signed
but refused by the message allowlist; the short-lived file stays identical
and expires after 60 seconds. Red `f36cf3e` reproduced two fixture failures;
green `d6ecd5c` adds only fixture implementation. Nine scenario tests and
three status-host tests pass on the available Node 26 runtime. The browser
cases also run in normal CI through `e2e/statusExpiry.spec.ts`, checking
closed operations and preserved focus on expiry without navigating away.

Browser execution, screenshots and design review remain pending. The local
browser attempt cannot load Playwright from this checkout; the broader
fixture suite cannot build because the metadata-hash dependency is missing.
Required Node 22 validation is still blocked by its missing shared library.
This completes fixture authoring for these two screens, not S6-8 acceptance.

### Sprint 6 keyboard-tracker follow-up

Development continues on `test/s6-tracker-keyboard-captures`, based on
`test/s6-status-screen-fixtures`; neither follow-up is merged. Screen 21
now captures swap, deposit and withdrawal tracker headings after keyboard
confirmation using the existing funded fake chain. Six normal CI browser
cases cover those paths at 320 and 1280 px, checking focus visibility,
one successful signed transaction, polite progress announcements and no
page errors. These characterize existing behavior; no failing-test phase
or production behavior change is claimed.

The existing tracker focus and reconnect suites pass all 29 tests on Node
26. Browser assertions and screenshots remain unexecuted locally, and
required Node 22 checks remain blocked as above. Independent review and
CI are required before these branches are eligible to merge; completing
this authoring work does not close the remaining S6-8 visual acceptance.

### Sprint 6 wallet-minimum follow-up

`test/s6-wallet-minimum-captures` continues above the tracker branch without
merging. Red `bf26709` reproduced the missing no-pool-shares fixture option;
green `5880484` implements it without changing existing defaults. Screens
23 and 24 now have executable captures; four normal browser cases cover the
warning, refusal with pool shares and Max recovery at 320/1280 px. None
requests a signature. Independent source and red/green review passed.
The fake-chain, fixture and removed-remainder suites pass 27 tests on Node
26. Browser cases are discoverable but unexecuted, with the same dependency
and Node 22 limitations above. Screenshots and design approval remain open.

### Sprint 6 account-name follow-up

`test/s6-wallet-typeahead-capture` remains unmerged above the minimum-wallet
branch. Screen 1 now uses a discovery-only fixture with two named accounts;
its signer always refuses. Two browser cases check that typing `main a`
focuses Main account without selecting it, then Enter selects that identity
and returns focus to the header. The eight existing Space/typeahead tests
pass on Node 26. Source review prompted the explicit selected-address
assertion. Browser assertions and captures still await a working build.

### Sprint 6 retained Activity row follow-up

`test/s6-activity-kept-capture` continues above the account-name branch,
without merging. Screen 20 now uses a completed transaction on the fake
chain and its saved reference, with a stale local state awaiting a check.
Verification block reads are held until manual Check registers, then
released in `finally`. Two normal browser cases check that the completed
row stays under Pending until a filter changes, then appears under
Completed. No extra wallet request is made by verification. Independent
source review passed, including the account-name selected-identity fix.
The existing action-focus and Activity recheck suites pass 33 tests on
Node 26; these do not substitute for executing the new browser cases.

All S6-8 fake-chain screen cases now have capture code. Only screens 11,
14 and 15 remain `fixme`, each requiring the live bridge route. This is
an authoring milestone, not completion of Sprint 6: browser runs, captured
screens, fidelity review, reproducibility and required release checks
remain open. The three newer branches also could not be pushed because
GitHub DNS resolution failed. All follow-up branches remain unmerged.

### Remaining external acceptance gates

| Work | Required evidence or input |
|---|---|
| S6 qualification | Working Node 22/npm 10.9, locked dependencies including metadata hashing, Chromium, full checks/repro, screenshots and design review; network access to verify release pins. |
| S7 activation and transfers | Deploy the complete configured testnet key set, obtain two status signatures, then use funded throwaway wallets for measured transfers both ways. |
| S8 fee-in-USDT | Funded runtime proof and real-wallet signing matrix before enabling the allowlist. |
| S9 mobile and WalletConnect | Project ID/domain allowlist and provider decision, real phones, runtime metadata-hash qualification. |
| S10 launch | Mainnet runtime/assets/pool, governance and pricing/timeout decisions, release ceremony, legal text and licence. |
| S11 enhancements | Product/design priority and the external services or chain support named in each item below. |

Do not mark these complete from source inspection, mock tests, or authored
browser cases. New branch qualification must use CI for that branch's head;
the earlier PR 80 pass does not cover these follow-ups.

### Sprint 6 runtime-fixture preparation

`test/s6-runtime-fixture-selection` remains unmerged. `loadFixture(root, 394)`
selects the committed 394 capture while the browser default stays 393.
RPC runtime reads/subscriptions now match the selected fixture. Metadata
negotiation advertises available versions, returns the requested bytes,
answers None for unsupported versions and rejects malformed requests.
The fake ledger and test wallet can initialize from the 394 v14 capture.
Corrected red `1fae466` independently failed nine cases; source-only green
`2ce4f80` passed 32 runtime/fake-ledger/recovery tests. Six additional
existing real-client connection tests pass. These are Node 26 results;
typecheck remains blocked by the missing metadata-hash dependency.

The full 394 transaction experiment is **not passing**: 37 of 41 cases
passed; four failed because the v14-only fixture leaves AssetConversionApi
using the client's built-in `StagingXcmV3MultiLocation` argument type.
The capture lacks newer metadata carrying the runtime API types. This
does not establish a live-app defect. The experiment was not made the
default test configuration. The recovery-only fixture's v16 assumption is
resolved in the follow-up below. The transaction API mismatch still blocks
S6-9's default-browser migration.

A read-only attempt to refresh the capture failed to connect to the RPC.
On a machine with access, collect into a separate directory for review:

```sh
node --experimental-strip-types scripts/spikes/fetch-metadata-393.mjs --at-block 149531 --blocks 0 --out /tmp/polkapool-runtime-capture
```

Despite the historical script name, it names the output for the observed
runtime version. Verify the runtime and complete metadata before replacing
the committed fixture; do not invent newer metadata or patch guessed types.

2026-12-10 (issue #101): the testnet RPC served block 149531 again. The
command above without `--blocks 0` and `--out` wrote
`test/fixtures/metadata-394.json` with metadata v14, v15 and v16, its v14
bytes unchanged, and `npm run test:runtime-fixture -- 394` passed all 30
transaction tests on it. S6-9 is still open: the browser default stays 393.

### Sprint 6 recovery-fixture compatibility

`test/s6-recovery-fixture-compatibility` remains unmerged above the runtime
selection branch. The helper now preserves a complete bridge schema without
changing metadata bytes or its version map. Preparing a fixture twice no
longer duplicates storage declarations. The existing synthetic additions
for 393 remain limited to recovery tests; no bridge transfer is authorized.

Red `37fde44` reproduced four failures and one pass. Source-only green
`8cf249e` passes all five recovery tests, including real-client connection
and refusal of an unfunded bridge route for both fixtures. The combined
recovery, runtime and fake-node suites pass 36 tests on Node 26. This fixes
the helper limitation only; it is not browser evidence or a solution to
the separate 394 AssetConversionApi mismatch. Required Node 22 and complete
dependency validation remain blocked as recorded above.

## Before Sprint 6: land what is built

Sprint 4 (`fix/s4-ux`, `fd8e153`) and Sprint 5 (`fix/s5-sprint`, `175c1af`,
which contains Sprint 4) are pushed and, as reported when this was written,
waiting to merge; this guide and roadmap sit on top of Sprint 5. Check what
has landed with `git fetch` and `git branch -r --merged <main branch>` before
you start (a stale local copy of `main` ended at PR 67, 12 November, with none
of the audit sprint branches in it).

- Merge `fix/s4-ux`, then `fix/s5-sprint`, then the docs branch, in that
  order, with merge commits.
- Run the full gate on `main` after each merge, and `npm run test:e2e` (91 of 91 e2e passed on the product owner's machine at `175c1af`, as reported on 2026-11-18).
- Acceptance: `main` contains `175c1af`; CI `check` and `e2e` jobs green.
- Who: maintainer; product owner approves the merges.

---

## Sprint 6: close the audit backlog (start now, no external blockers)

**Goal.** Finish every audit and review item that needs nobody else, so the
next sprints start on a clean gate.

**Why now.** These are the only open findings that do not wait on funds,
keys or governance; REL-21 also changes the commands the key ceremony uses,
so it is cheaper before the ceremony than after.

**Scope.**

| Id | Item | Files likely touched |
|---|---|---|
| S6-1 | **REL-21: type-check the CLI scripts.** Today `scripts/release/*.mjs`, `scripts/release/lib/cli.mjs`, `scripts/guards/lockfile-audit.mjs` and `scripts/spikes/*.mjs` are outside `tsc` and coverage; strict `checkJs` reports 347 errors, mostly missing parameter types plus `die()` not typed `never` (DECISIONS 237). Recommended: rename to `.mts` (the scripts already run with `--experimental-strip-types` and the repo enforces erasable syntax), type the shared helpers once, add the paths to `tsconfig.json`, and move any pure logic still inside a CLI into `scripts/release/lib/*.ts` so coverage measures it. | `scripts/release/*`, `scripts/spikes/*`, `scripts/guards/lockfile-audit.*`, `tsconfig.json`, `vitest.config.ts`, `package.json` scripts, `docs/RELEASE.md`, `docs/TESTING-*.md`, `README.md`, tests that spawn the scripts (`test/guards/releaseScripts.test.ts`, `statusPublish.test.ts`, `auditCheck.test.ts`, `test/unit/releaseStatus.test.ts`, `spikes.test.ts`) |
| S6-2 | **REL-11, second half: connect-src checked against the config.** `csp-present` already refuses wildcard and scheme-only sources; it does not compare `connect-src` with the list computed from the network config (DECISIONS 249). | `scripts/guards/csp-present.sh` (or a `.mts` helper like `mainnet-nulls.mts`), `src/config/csp.ts`, `test/guards/releaseLows.test.ts` |
| S6-3 | **The two coverage ignore pragmas** in `src/core/pool/plan.ts` and `src/core/amm/liquidity.ts` (DECISIONS 239). Either a test reaches each branch and the pragma goes, or a DECISIONS entry gives the proof that it is unreachable and AGENTS.md rule 4 gets a written exception naming those two lines. | `src/core/pool/plan.ts`, `src/core/amm/liquidity.ts`, `test/unit/pool.test.ts`, `test/unit/amm.*.test.ts` |
| S6-4 | **Pool withdrawal overflow mirror** (Sprint 5 review, info): `mul_div(lp, reserve, supply)` on withdrawal is not mirrored as deposits are (DECISIONS 232). Mirror it, or record why real balances cannot reach it. | `src/core/amm/liquidity.ts`, `src/core/pool/plan.ts` `simulateRemove`, tests |
| S6-5 | **Complete on `c28384d`.** All three upstream action tags and the Playwright container digest matched CI. | DECISIONS 238 records the verification and pinning dry run. |
| S6-6 | **Docs that drifted.** README guard table lacks `no-secrets`; README "Release pipeline" predates RELEASE.md and still says the status file hosting is not deployed; README layout names only the 393 fixture; RELEASE.md section 8 should say that records saved with the `expiryCheck` note are set aside (not lost) by a build older than Sprint 5. | `README.md`, `docs/RELEASE.md` |
| S6-7 | **Sprint 5 fidelity nits N4 to N8.** N4: give the copy status line in `CopyDetails` a one-line minimum height so rows do not jump when "Copied." clears. N5: no change. N6: a short Activity badge wording for the `expiryCheck` state (today it shows only `tx.expiryCheck` in the progress tone and can read as final); design owner writes the wording first. N7: the `fixme` title of screen 1 says typed "main a", the design says "ma in"; fix it when the fixture lands (S6-8). N8: no change (full-page shots draw the sticky button; read the viewport file). With them, if the design owner has specs ready: O1 shorter `activity.searchHint` (cut off at 1280 and 320 px), O2 spacing of the Activity note stack, O3 the sticky primary covering the pay row at 320 px. | `src/features/activity/CopyDetails.tsx`, `src/ui/styles.css`, `src/copy/en.ts`, `src/features/bridge/MoveRecords.tsx`, `e2e/sprint5-screens.spec.ts`, tests in `test/ui/` |
| S6-8 | **Fixtures for the screens the fake chain can serve.** Replace `test.fixme` in `e2e/sprint5-screens.spec.ts` for: 12 and 13 (status scenarios in `e2e/support/status.ts`: an unknown message key; a file that expires while the page is open), 1 (a wallet fixture announcing "Main account"), 20 (a hand-checked row the fake reports completed), 21 (the fake node accepts a signed swap; ring on the tracker heading after Confirm by Enter), 23 and 24 (a funded account below the minimum; an account holding pool shares so it has consumers). Recapture 3, 10, 18, 19. Close Sprint 4 open items S1 (kept row) and S2 (focus rings on Keep record, next row, tracker heading). | `e2e/support/fakeNode.ts`, `e2e/support/status.ts`, `e2e/support/wallet.ts`, `e2e/sprint5-screens.spec.ts`, `test/e2eSupport/*` |
| S6-9 | *(stretch)* **Move the e2e fake node to the 394 metadata** (`test/fixtures/metadata-394.json`; its extension list is the same as 393's), so browser runs sign against the runtime that is live. | `e2e/support/fakeChain.ts`, `e2e/support/fakeNode.ts`, `e2e/support/globalSetup.ts`, `test/e2eSupport/*` |

**Acceptance criteria and tests.**

- S6-1: `npm run typecheck` includes every CLI script with zero errors under
  the repository's strict settings; no `// @ts-nocheck` or `any` escape added
  to get there; the existing behaviour tests pass unchanged in what they
  assert; every command printed in RELEASE.md and TESTING-*.md still runs on
  Node 22.12 (check the ceremony commands by hand: `status-keygen`,
  `status-sign`, `status-combine`, `status-verify`, `status-rewrap`);
  `test/guards/qualityDocs.test.ts` (docs name only files that exist) green;
  repro check byte-identical.
- S6-2: a planted `connect-src` entry that the config does not produce makes
  the guard fail with a readable message; a missing configured endpoint fails
  too; the real tree passes.
- S6-3 and S6-4: no ignore pragma left in `src`, or a DECISIONS exception;
  boundary tests at exactly `2^128 - 1` and `2^128` for each mirrored product.
- S6-5: a DECISIONS line with the date and the three tags checked.
- S6-7 and S6-8: unit tests for N4 (no layout shift: the region keeps its
  height) and N6 (badge text); the screens spec captures every listed screen
  at 1280 and 320 px with no `fixme` left except 11, 14, 15 (Sprint 7); design
  fidelity review signs off.
- Whole sprint: `npm run check` green, 100% coverage, 17 guards (or more),
  repro OK, `npm run test:e2e` green.

**Dependencies and decisions.**

- S6-1: maintainer decides rename versus JSDoc `checkJs` and records it. If
  renamed, the status key holders' run sheet changes: tell the release owner
  before the key ceremony.
- S6-3, S6-4: none external.
- S6-5: needs GitHub access (maintainer).
- S6-7 N6, O1 to O3: design owner writes the wording or rule first.

**Risk and review.** S6-1 and S6-5: medium, release path, full review.
S6-3 and S6-4: money path, full review. S6-2: medium, full review of the
guard (prove it failing). S6-6 to S6-9: low, light review plus design
fidelity review for S6-7 and S6-8.

---

## Sprint 7: live testnet bridge round trip and the live-route screens

**Goal.** Move tUSDT both ways between Sepolia and the Polkadex testnet with
the deployed app, settle what the code still assumes, and capture the
screens only a live route can show.

**Why now.** The bridge code is complete and reviewed, but no transfer has
gone through the app on a live chain. Until one does, the fee placement
(DECISIONS 193), the one-approval sell (DECISIONS 104) and the live-route
screens stay unproven, and mainnet planning rests on assumptions.

**Scope.**

| Id | Item | Files likely touched |
|---|---|---|
| S7-1 | **Testnet relaunch**: Cloudflare setup (RELEASE.md 1, 1b), key ceremony (3), first status file and publish (4, 7), deploy of current `main` (5), `verify-live.sh` all OK (6), tag (6a). | `wrangler.jsonc` (KV ids), `src/config/statusKeys.ts` (testnet slots), `scripts/release/allowed-signers` |
| S7-2 | **Readiness**: `node --experimental-strip-types scripts/spikes/bridge-394-check.mjs` says READY; if the spec moved past 394, `--write` a new fixture and rerun the 394 tests. | `test/fixtures/*` if refreshed |
| S7-RPC | **Bound readiness RPC startup and shutdown**: locally implemented and independently reviewed. Red `96884e8` failed 10 of 14 new cases; source-only green `536c5da` passes 35 relevant tests. Opening has a deadline, shutdown settles queued and pending reads, and late opens cannot send. | `scripts/spikes/rpc.mjs`, `test/unit/spikeRpc.test.ts`; required Node 22 release checks and live readiness still pending. This does not verify the unavailable separate live-roundtrip script. |
| S7-3 | **Run sheet both directions** (TESTING-BRIDGE.md "Live testnet run sheet"): 1 tUSDT out, 0.5 tUSDT in; references, balances before and after, times. | none (evidence) |
| S7-4 | **Fee on top or out of the amount**: record the observed answer as a DECISIONS entry. If out of the amount: red test, then fix `bridgeBudget` and the review lines. | `src/core/bridge/amount.ts`, `src/features/bridge/controller.ts`, `src/copy/en.ts`, tests |
| S7-5 | **One-approval sell** (`sellAsOneApproval`, FR-R4): only after S7-4, decide whether to turn it on for testnet; if on, a live sell batch run. | `src/config/flags.ts`, DECISIONS |
| S7-6 | **PDEX moves** (6 PDEX fee, PRD says phase 2): run one each way, or turn PDEX moves off on testnet until decided. | `src/config/flags.ts` or route config, DECISIONS |
| S7-7 | **Failure and recovery checks** live (TESTING-BRIDGE.md "Failure and recovery checks"): reload mid-flight, account change, wrong Ethereum network, a sped-up and a cancelled Ethereum transaction, recovery by reference. | fixes as found, red then green |
| S7-8 | **Live-route screens**: 11, 14, 15 (and 21 if not done in Sprint 6); Sprint 4 S4 (live move route); confirm that Back after Enter returns focus to the amount field, not `body`. | `e2e/sprint5-screens.spec.ts` notes, design review |
| S7-9 | **Delivery times**: ten transfers each way with measured times (PRD gate D12), feeding the Help wording on how long things take. | `src/copy/en.ts` if Help changes |

**Acceptance criteria and tests.** Both directions delivered and shown as
"Received" from the destination receipt; balances match the review to the
base unit; S7-4 recorded with evidence; every code change from findings has
a red test first; screens 11, 14, 15 captured and design-reviewed;
`verify-live.sh testnet` all OK after the relaunch.

**Dependencies and decisions.**

- Chain team: a tUSDT faucet or tUSDT sent to the test accounts.
- Product owner: a funded Polkadex test wallet (at least 3 tUSDT and a few
  PDEX) and a Sepolia wallet with Sepolia ETH; the Cloudflare setup; naming
  the three status key holders.
- Status key holders: the ceremony and two signatures.
- **Open decision (product owner)**: PDEX moves on or off until a tUSDT round
  trip works (S7-6).
- **Open decision (maintainer, then reviewer)**: `sellAsOneApproval` on
  testnet (S7-5).

**Risk and review.** High: first live money movement through the app (test
tokens, real signing path). Every code change: full review. The run itself:
a second person checks the references and balances.

---

## Sprint 8: network fee paid in tUSDT (FR-S7, spike S3)

**Goal.** Let a wallet that holds tUSDT and only the 1 PDEX minimum swap, by
paying the network fee in tUSDT through `ChargeAssetTxPayment`.

**Why now.** It removes the first-fee wall for buyers who arrive with only
USDT (PRD journey J1, gate D8), and the planner is already built
(`src/core/fees/feeAssetPlanner.ts`, flag `feeInUsdt` off, DECISIONS 38).

**Scope.**

| Id | Item | Files likely touched |
|---|---|---|
| S8-1 | **Spike S3 on chain**: `fee-in-usdt-check.mjs` with a throwaway account (TESTING-FEE-USDT.md): extension shape ok, fee in tUSDT quoted, signed with the fee asset, dry run ok (or `--submit` on testnet). | none (evidence), DECISIONS |
| S8-2 | **MON-17 signer match**: the fee swap emits its own `SwapExecuted` in the same extrinsic; today the result is matched on the plan's exact side only. Also match `who` and `send_to` before the flag can be on (Sprint 5 review, info). | `src/chain/events.ts`, `src/chain/verifyTx.ts`, `src/core/activity/activity.ts`, `test/unit/userSwapEvent.test.ts` |
| S8-3 | **Wire the planner**: the swap controller passes `allowed: false` today. Pass the real verdict (flag, wallet allowlist, extension check, pool present); the review shows which asset pays and how much; pre-flight accounts for the fee swap moving the pool before the user's swap; the tracker reads `AssetTxFeePaid`; Activity records the fee asset. | `src/features/swap/controller.ts`, `src/core/swap/preflight.ts`, `src/core/swap/review.ts`, `src/chain/submit.ts`, `src/features/swap/ReviewSheet.tsx`, `src/copy/en.ts` |
| S8-4 | **Wallet matrix**: each wallet signs the call with the fee asset from its own screen (polkadot.js, Talisman, SubWallet, Nova) before its name goes on `feeInUsdt.walletAllowlist`. | `src/config/flags.ts` |
| S8-5 | **Design**: how the fee asset is shown and chosen; design owner spec first. | `src/copy/en.ts`, styles |

**Acceptance criteria and tests.** Chain proof recorded; red tests for
S8-2 (a fee swap whose amount equals the plan's exact amount is not taken as
the result) and S8-3 (planner verdict reaches the review; a wallet not on
the allowlist pays in PDEX or is refused with the first-fee copy; the signed
`assetId` encodes `Some(WithId(777001))` as u128,
`test/chain/signingExtensions.test.ts`); e2e with the fake node charging the
fee in tUSDT; the flag stays off on mainnet.

**Dependencies and decisions.** Product owner: a funded throwaway testnet
account. Testers with each wallet. **Open decision (product owner)**: the
first-fee approach for USDT-only buyers on mainnet (PRD Q4, D8).

**Risk and review.** High: signing extension field and money path. Full
review; design fidelity review for S8-5.

---

## Sprint 9: WalletConnect and mobile

**Goal.** Phone users can complete J7 (Nova or SubWallet in-app browser) and,
where a second phone wallet is needed, connect it over WalletConnect.

**Why now.** The PRD's mobile journey and wallet matrix are launch evidence
(D12), and the WalletConnect choice affects signing (below), which must be
settled before mainnet.

**Scope.**

| Id | Item | Files likely touched |
|---|---|---|
| S9-1 | **Spike S7, Ethereum side (FR-W3)**: with a real project id whose allowlist holds the production domain, check the provider package against the constraints in `src/wallets/walletconnect.ts` (no hosted modal, no third-party scripts or images, the relay as the only new `connect-src` origin), its dependency tree under the pinning policy, and a phone wallet. Decide build or not; record it. | `src/wallets/walletconnect.ts`, `src/config/validate.ts` (today refuses the flag), `src/config/csp.ts`, `package.json` |
| S9-2 | **Polkadex side over WalletConnect** (Nova and others): Polkapool signs every transaction with `CheckMetadataHash` mode 0 and refuses a wallet that signs with the hash enabled (DECISIONS 136). Nova over WalletConnect needs mode 1 (reported by the explorer workstream; not verified in this repository). Supporting it means computing or accepting the metadata hash for the live runtime and proving the encoding in `test/chain/signingExtensions.test.ts`. | `src/chain/submit.ts`, `src/chain/txExtensions.ts`, `src/wallets/*`, tests |
| S9-L2 | **Cancel before mode 1 signing**: implemented locally in `src/chain/submit.ts`; late metadata-hash completion or failure and late head reads stop before wallet callbacks. Red `8e5c009` failed four regressions; green `fa3bc49` passes all 33 submission tests on the available Node 26 runtime (supplementary evidence), including final account/status guard refusals. Mode 1 remains disabled for shipped wallets. | Independent red/green review and required Node 22 full coverage/release validation before merge; live mode 1 qualification remains S9-2. |
| S9-watch | **Release late head subscriptions**: cancellation or finalization while subscription setup is pending now releases the eventual handle exactly once; late callbacks remain ignored and cleanup errors do not escape. Red `e02bec7` failed four cases; green `b2b0130` passes all 38 submission tests on Node 26 (supplementary evidence). This stops local observation only, never a submitted chain transaction. | Independent red/green review and required Node 22 release gates before merge. |
| S9-3 | **Phones**: J7 in the Nova and SubWallet in-app browsers, with and without WalletConnect; 320 px and tablet viewports; the phone hand-off (`src/wallets/environment.ts`, DECISIONS 81). | fixes as found |
| S9-4 | **Design**: phone flows and the WalletConnect pairing screen without a hosted modal; design owner spec first. | `src/features/bridge/*`, `src/ui/*` |

**Acceptance criteria and tests.** A recorded S7 verdict; if built, CSP
guard and bundle budget still pass, the WalletConnect code is not in the
Swap first load (`swap-first-load`), dependency review done; mode 1 signing
proved against the 394 metadata with a wallet that computes the hash, and
mode 0 unchanged for every other wallet; manual J7 checklist passed on both
phones.

**Dependencies and decisions.** Product owner: a WalletConnect project id and
its domain allowlist; phones and testers. Chain team: confirm the runtime is
built so that mode 1 verifies (the metadata-hash build feature), on testnet
and for the mainnet runtime. **Open decision (product owner and
maintainer)**: support mode 1 in the app, or keep Polkadex-side WalletConnect
out of scope.

**Risk and review.** High: signing path and a new dependency tree. Full
review plus a dependency diff review; design fidelity review.

---

## Sprint 10: mainnet readiness

**Goal.** Everything the app needs for the mainnet build to open, so that it
can go live the day governance enacts the runtime, the USDT asset and the
seeded pool.

**Why now.** Each item below is either a decision that takes time or work
that can be done before the chain values exist; doing it late makes the
launch wait on the app.

**Scope.**

| Id | Item | Files likely touched |
|---|---|---|
| S10-1 | **MON-19: price source and cap.** Mainnet must have independent cross-check endpoints (validator-run, PRD D16) or a per-swap cap in single-source mode; `requiredNulls` refuses mainnet until one exists. Fill `rpc.crossCheck` and/or `limits.singleSourceSwapCapUsdt` (a per-network limit, so `MAINNET` gets its own `limits`). | `src/config/networks.ts`, `src/config/limits.ts`, tests in `test/unit/config.test.ts` |
| S10-2 | **Mainnet config nulls**: genesis (read once from chain, committed with a test), `minSpecVersion` (first runtime with `Ismp` and `HyperFungibleToken`), USDT asset (id, decimals, minimum, sufficient), pool share token and account after seeding, explorer templates, release links. | `src/config/networks.ts`, tests, a refreshed metadata fixture |
| S10-3 | **Mainnet bridge config and timeout window.** A `BridgeConfig` for Ethereum mainnet (chain id, host, token contracts pinned from the registry after the governance registration, state machine id, native asset id, relayer fee, advisory caps, `blockListCheck` true for a token that exposes `isBlackListed`). `validate.ts` accepts only Sepolia routes and refuses timeout 0 outside a testnet: both need a code change. Choose the window: 0 has no refund path; a window makes stuck transfers recoverable only after the manual recovery in TESTING-BRIDGE.md is proved and in-app recovery (FR-B6) exists. | `src/config/bridge.ts`, `src/config/validate.ts`, `src/config/contracts.ts`, `src/config/csp.ts`, tests |
| S10-4 | **Mainnet key ceremony and status file**: three holders, scrypt key files (never the old format), the `polkadex` slots, first mainnet status file, halt drill. | `src/config/statusKeys.ts` |
| S10-5 | **Mainnet hosting**: KV namespace, deploy and status tokens (consider a separate Cloudflare account for mainnet, DECISIONS 213), signed tag before the deploy, `check-tag.sh mainnet`. | `wrangler.jsonc`, `scripts/release/allowed-signers` |
| S10-6 | **PRD amendments** A1 to A5 (dark theme only, delivery window, Workers instead of IPFS and DNSLink, network fixed per origin, no RPC chooser) decided and the PRD or the build changed to match. A2 is superseded by the S10-3 decision. | depends on the decisions |
| S10-7 | **Launch evidence**: screen-reader pass (Sprint 4 S3), every `fixme` screen captured, wallet matrix, ten transfers each way, kill-switch drill, Lighthouse targets (QUALITY.md), two machines building the same `filesDigest`, an external security review of the bridge path (PRD D10). | docs, fixes as found |
| S10-8 | **Chain swap fixes** (U256): rerun the swap reference tests against the testnet once they land, before any limit is raised (DECISIONS 190). | `test/unit/amm.reference.test.ts` |
| S10-9 | **Public repository**: choose the licence (DECISIONS 28), run `no-secrets` over the full history, confirm no personnel or private detail in docs. | `package.json`, `LICENSE`, `README.md` |
| S10-10 | **Legal surfaces**: terms and risk notice text (FR-C3), support mailbox and owner (FR-K4). Text from counsel. | `src/copy/en.ts`, `src/features/help/HelpPage.tsx` |

**Acceptance criteria and tests.** `scripts/guards/mainnet-nulls.sh` passes
with `RELEASE_NETWORK=polkadex`; `validateNetwork(MAINNET)` has no problems;
every filled value has a test pinning it; a mainnet release dry run (build,
repro, guards, wrangler `--dry-run --env mainnet`) is clean; launch evidence
filed.

**Dependencies and decisions.** Chain team and governance: mainnet runtime
with Hyperbridge, the USDT asset registered with the bridge, the seeded pool,
validator-run public RPC endpoints. Product owner: **MON-19** (second source
or cap, and the cap value), **mainnet bridge timeout window**, **relayer fee
policy** (PRD D7), **PRD amendments**, **PDEX on Ethereum** (PRD Q8, phase 2),
legal gate, licence. Status key holders for mainnet.

**Risk and review.** Highest. Every item: full review; S10-3 and S10-1 also
a second full review by a different reviewer; a release rehearsal on testnet
with the same scripts.

---

## Sprint 11 and later: post-launch PRD items still missing

Ordered by the product owner after launch; each is its own small sprint with
the same rules. None is started.

| Id | Item (PRD) | What it needs | Owner of the dependency |
|---|---|---|---|
| P-1 | **Indexer history** (FR-H3): Activity from an indexer, not only this browser; `historyIndexerUrl` and flag `historyIndexer` exist, off. Also enables the pool's 24 h volume and change (FR-P1). | an indexer that indexes `assetConversion` and Hyperbridge events, public URL in `connect-src` | indexer owner |
| P-2 | **Chainlink USD hint** (NFR-2): ETH/USD from Chainlink on Ethereum for fee hints; USD for PDEX and USDT from the pool's own price. | a read through the existing Ethereum RPC; no new origin | maintainer, design owner |
| P-3 | **Self-delivery** (FR-B7, flag `selfDeliver`): let the user deliver a stuck message themselves when the relayer does not. | after P-4; Hyperbridge proof format | maintainer, Hyperbridge docs |
| P-4 | **In-app timeout recovery** (FR-B6): build the timeout proof and submit the refund, both directions. Only if mainnet uses a timeout window. | S10-3 decision | product owner |
| P-5 | **Hyperbridge status names** (FR-B5): show the message's stages from the Hyperbridge indexer, with the SDK isolated in a worker (flag `hbSdkWorker`, guard `sdk-confinement` relaxed only for that worker). | dependency review of the SDK | maintainer |
| P-6 | **Bridge and swap in one step** (FR-R3, Could). | a design and a chain-side call path | product owner |
| P-7 | **Price chart** (FR-P4, Could). | P-1 | product owner |
| P-8 | **Opt-in error reporting** (NFR-15, Should). | a reporting endpoint we run; CSP | product owner |
| P-9 | **Light theme** (NFR-18), if amendment A1 is not accepted. | contrast re-measured | design owner |
| P-10 | **RPC chooser and light client** (NFR-6, NFR-22; flag `lightClientOption`): pick an allow-listed endpoint in Settings; smoldot only if spike S6 passes. | amendment A5; second public endpoint | product owner |
| P-11 | **IPFS copy with two pinners, DNSLink, ENS** (NFR-1, NFR-3) and the "Is this the real app?" panel with the CID (FR-C4). | amendment A3; pinners | product owner, ops |
| P-12 | **Cheaper Ethereum L2 routes** (PRD later options). | Hyperbridge support on those chains | product owner |

---

## Open decisions

| Decision | Who decides | Blocks |
|---|---|---|
| MON-19: second price source, per-swap cap and its value | product owner | Sprint 10, mainnet |
| Mainnet bridge timeout window (0 or 1 to 24 hours) | product owner, with chain team | S10-3, P-4 |
| Relayer fee policy on mainnet (PRD D7) | product owner | S10-3 |
| First-fee approach for USDT-only buyers (PRD D8, Q4) | product owner, chain team | Sprint 8 on mainnet |
| PDEX moves on testnet until a tUSDT round trip works; PDEX on Ethereum for mainnet (PRD Q8) | product owner | S7-6, S10-3 |
| `sellAsOneApproval` after the live fee result | maintainer, reviewed | S7-5 |
| Five PRD amendments A1 to A5 | product owner | S10-6, P-9 to P-11 |
| WalletConnect: build S7 or not; support `CheckMetadataHash` mode 1 | product owner, maintainer | Sprint 9 |
| REL-21 approach: rename to `.mts` or JSDoc `checkJs` | maintainer | S6-1 |
| The two coverage ignore pragmas: test or written exception | maintainer, money-path reviewer | S6-3 |
| Licence | product owner | S10-9 |
| Terms, risk notice, support mailbox | product owner, counsel | S10-10 |
