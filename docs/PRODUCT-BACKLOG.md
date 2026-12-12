# Prioritized product backlog

Updated: 2026-12-02. This is the working queue for sprint selection and progress.
[ROADMAP.md](ROADMAP.md) holds detailed scope; [SPRINT-ACCEPTANCE.md](SPRINT-ACCEPTANCE.md)
records qualification requirements; [RELEASE.md](RELEASE.md) is the deployment runbook.
If older roadmap notes say branches are unmerged, treat those as historical snapshots.

The release candidate for this verification was `cb5855d`. PRs #86, #90, #91, #94 and #95 are included. The remaining release-level evidence is tracked in PB-001.

## Priority and status

- **P0:** testnet release blockers or risks to transaction correctness/recovery.
- **P1:** next capabilities or mainnet launch blockers, after testnet qualification.
- **P2:** useful improvements after the release-critical work.
- **P3:** optional expansion requiring a product decision.

Rows are ranked within each priority. These are planning priorities, not claims that
every row represents an observed defect. Newly confirmed loss-of-funds, signing,
recovery or data-loss bugs take precedence over feature work.

Statuses: **Ready**, **In progress**, **Blocked**, **Verification**, **Done**, **Deferred**.
Verification means implementation exists but acceptance evidence is incomplete.
Owners below are accountable roles, not assignments to unnamed people.

## Ordered delivery queue

| ID | Priority | Outcome / sprint | Status | Owner | Dependency and next action | Acceptance evidence required |
|---|---|---|---|---|---|---|
| PB-001 | P0 | Qualify merged release / S6 | Verification | Maintainer | Daily release check #228 (DECISIONS 291, red 91e9ec3) needs two PASS days on #157 after merge. On `cb5855d`, release CI passed all four coverage gates, Chromium (127 passed, 52 skipped), two byte-identical builds (47 files), and both Worker dry runs. Review the outstanding design captures under #98 and repeat qualification when the release candidate changes. The 14 signed-status captures were reviewed under #138. On `27214f2`, the full opt-in run passed 44 cases, skipped seven live/staged cases and exposed a stale warning matcher in the Sprint 4 settings capture. Verify screens 26-28 against the configured wallet minimum and pool fee before reviewing the remaining images. | Exact release SHA; green check with 100% coverage, browser suite with skips classified, reproducible build and reviewed captures. |
| PB-023 | P0 | A wallet's own signed transaction is checked before it is sent / test gap 1 | Done | Maintainer | PRs #86, #91 and #95 merged. Verified on `cb5855d` for #99. Submission and expiry regressions passed, as did all 13 wallet-made Chromium flows and the changed-tip refusal before any submission RPC. | A changed transaction, one signed by another account, or bytes that do not decode, are refused before anything is sent (`sign.WalletChanged`), also when the wallet edits the payload it was handed. A faithful one is sent as it is, also on a runtime without ChargeAssetTxPayment and for the same account under another SS58 prefix. The hash on record is the hash of the bytes sent, the era is counted from the block the library signed at, nothing is called dropped while its own era is open, and the e2e flows pass with a wallet that returns its own signed transaction. |
| PB-002 | P0 | Activate swap-testnet.polkadex.ee / S7 | Blocked | Release operator + key holders | PB-001; two signatures on one intent (a signed file has no expiry, DECISIONS 262), deployment/publisher access. Follow the first-KV-publish or existing-KV path in RELEASE.md. | Verified signed status, increasing sequence, deployed SHA/Cloudflare version ID and successful verify-live output. |
| PB-026 | P1 | Request testnet swap tokens in the app | Verification | Maintainer + release operator | The web form calls the faucet v1 service from the browser (DECISIONS 278, issue #158; the Worker relay could not reach a host of its own zone and is removed). Tests cover the status shape, the request (only the address, no credentials), timeouts, 429, 400, uncertain answers and the testnet-only connect-src. Pending: the nginx checklist on the faucet server (infrastructure owner), a testnet release and a live claim. See [web faucet setup](TESTNET-FAUCET.md). | A tester can request PDEX and pool tUSDT from the swap, verify both balances, and see quota feedback. |
| PB-028 | P1 | The wallet picker explains accounts set to another network / issue 154 | Verification | Maintainer + design | Found in testing: an account set to Polkadex Mainnet in polkadot.js is left out on the testnet, as intended, but the picker then said "polkadot.js shares no accounts with this site" although the account was shared, and Refresh accounts did not help. Many Polkadex users keep their accounts set this way. P1 because testers could not tell why no account was listed, with no money path affected. The unit and picker tests came first and were red at `a94ffe8` (6 failed). Next: the design review of the screenshots, review and merge, then PB-001 qualifies it with the release. | With accounts set to another network, the picker says how many it leaves out and why, in singular and plural, both when it lists none and beside the accounts it lists, and for polkadot.js where to pick Allow use on any chain. Those accounts are still not offered, and the note goes as soon as the extension allows them on any chain. |
| PB-031 | P1 | Report a problem from the app / issue #200 | Verification | Maintainer + release operator | CEO decision 10 Dec (DECISIONS 280): our own form, not a third-party widget. feat/feedback-form adds #/feedback (footer of every page and Help), posts to /api/feedback on the site, and the Worker forwards plain text to Slack with a per-IP limit. Next: review, then the CEO sets the Worker secret FEEDBACK_SLACK_WEBHOOK on both Workers (docs/FEEDBACK.md, RELEASE 5c), merges after feat/tab-share-links and releases. | The form validates and keeps focus and screen reader order (`test/ui/feedback.test.tsx`), sends only the listed fields and the wallet address only when ticked, and the Worker answers 204, 400, 403, 405, 413, 429 and 503 as documented with no webhook, message, contact, address or IP in its logs (`test/unit/feedbackWorker.test.ts`). `e2e/feedback.spec.ts` passes in CI (keyboard, axe, 320 and 390 px at 150% and 200% text). After the release one real report reaches the channel on testnet, a second within a minute gets the wait, and verify-live shows GET /api/feedback as 405 on both networks. |
| PB-003 | P0 | Prove local swaps and liquidity work / S7 | Blocked | QA + maintainer | PB-002; funded throwaway testnet accounts and wallet testers. | Swap both directions, add/withdraw liquidity, confirm fees/balances/finality; reload and uncertain-submission recovery without duplicate submission; mobile checks and transaction references. |
| PB-004 | P0 | Qualify runtime 394 and bridge fixtures / S6-7 | In progress | Chain team + maintainer | Issue #101. Both 394 captures now include v14, v15 and v16 metadata. On 2026-12-10 the testnet RPC served block 149531 again: genesis `0xc8e4ae0e...e35880`, block `0xc4d3a0ba...6b9238`, runtime `node` 394 (impl `polkadex-official` 0, transaction version 3), metadata versions 14, 15 and 16, the v14 bytes unchanged. `npm run test:runtime-fixture -- 394` passed all 30 transaction tests on that capture (the 393 control 30 of 30), and it replaced the v14-only testnet capture. Encoding, error-table and signing tests run on both 394 captures, and the recovery fixture matrix runs on the testnet v16 metadata. Decision 282 covers the three new testnet errors. S6-9 uses the 394 browser default (DECISIONS 292, red 32c9913, eight failures). Both 30-case transaction matrices pass. The mode 1 signing reference remains on 393. Await both browser wallet modes in CI and independent review. | Runtime identity documented, signing/metadata compatibility tests green, bridge fixture matrix green, no unsupported runtime claim. |
| PB-005 | P0 | Prove bridge transfers and recovery / S7 | Blocked | QA + chain/relayer operators | PB-002, PB-004; funded accounts on both networks and supported live routes. Scripted round trip with dry run and relayer check (#168) on feat/s7-live-roundtrip-2, live cap 5 tUSDT per leg (DECISIONS 279). #214 on fix/move-review-retry covers rate-limited review reads, error placement and direction-specific delivery times (DECISIONS 286). #204 gates live round trips. | Transfers both ways, observed fees and delivery times, recovery drills, live-route screens 11/14/15 and transaction/message references. Enable only qualified routes. |
| PB-006 | P0 | Operate testnet safely after release / S7 | Blocked | Release operator | #206 (DECISIONS 293, red 405f6ed) binds approval to a private copy. Fake KV tests cover replacing the input during confirmation, cancellation, failure and cleanup. #106 still needs operator rehearsal. PB-002; identify the incident owners. A status file has no expiry (DECISIONS 262, CEO decision 2026-11-26), so there is no status renewal to own: the holders sign only to halt or to reopen. | Document the live verification procedure, the signed halt and reopen procedure and code rollback to a KV-compatible version. Record rehearsal outcomes. PR #143 covers a disputed signed sequence across reloads (DECISIONS 266). Issue #153 starts the next status read 20 s after each request, inside the 30 s limit, and runs the Swap and Pool checks again on every status answer (DECISIONS 275). Issue #202 runs the last check of a swap, a deposit and a move from Polkadex again right before the wallet extension is asked, so a halt, a status answer that timed out or an account change while the library reads its signing information never reaches the extension (DECISIONS 287). #208 checks the downloaded status against this release even on a clean runner. Signed open and halt, rollback, invalid signatures and missing status are covered in verifyLive.test.ts (DECISIONS 294). The live rollback drill still needs the operator. |
| PB-029 | P0 | Activity settles a record a reload left in progress / issue #155 | Verification | Maintainer | Found in issue #155: after a reload, a swap saved as Sent stayed Sent until "Check on the network" was pressed, because Activity read a record still in progress once per visit (DECISIONS 50). fix/activity-recheck-until-settled (DECISIONS 276) reads it once a block until it is final or its transaction can no longer be included, and stops when the page is left. Red `e05cb27`: the 7 new tests fail without the fix. Review of #177 (load on the RPC node): each later read walks only the blocks after the last final one already read, a read that fails or meets a block the node does not serve waits 2, 4, then 8 blocks, and the reads stop after 4 in a row (red `62bd082`). A read that changes nothing saves nothing to browser storage (red `7caa67f`). Next: review and merge, then the reload check of PB-003 on testnet. | After a reload, a record in Sent turns Confirmed and then Done with no press once its transaction is in a block and final. The reads stop once the record is final, once its transaction can no longer be included and when the page is left, and a record is never read twice at once (`test/ui/activityRecheckUntilSettled.test.tsx`). A transaction that never lands costs at most 45 RPC calls a minute once its first read is done, 600 over its window (`test/ui/activityRecheckLoad.test.ts`), and reads that change nothing write nothing to browser storage. The reload check passes on testnet. |
| PB-007 | P1 | Pay network fees in tUSDT / S8 | Blocked | Maintainer + design + chain team | PB-005; live fee proof, fee-choice design and first-fee decision. Current payer path remains disabled. | Qualified payer verdict wired through quote/review, tracking and Activity; pool movement handled; real-wallet matrix passes before allowlisting. |
| PB-008 | P1 | WalletConnect and real-phone journeys / S9 | Blocked | Maintainer + product owner + QA | Provider decision, project ID/domain allowlist, provider/CSP review and phone testers. | Connect, reject, sign, reconnect and return-to-app journeys on supported phones; metadata-hash mode 1 enabled only after runtime/wallet qualification. |
| PB-027 | P1 | Large text on a phone stays on the screen / round 1 | Verification | Maintainer + design | Found in round 1 of testing: on a 320 or 390 px phone with text at 150% or 200%, screens ran off the right edge. Help, and at 200% Status as well, went past the edge, the route buttons ("Buy PDEX with USDT on Ethereum") and a pool tab ran off the screen, an amount field shrank below "0.00", at 320 px and 200% the price protection choices ran off the screen, and a balance or a figure split its token name ("11.884478 tUSD" / "T"), in both review dialogs too. The review of the fix found that the progress tracker ran off the screen too: its four steps and a result figure too wide for its line pushed it past the edge at 200% on a 320 px phone after a swap, a deposit or a withdrawal, and for a withdrawal at 150% on 320 px and at 200% on 390 px. At the default size some figures on a 320 px phone split their token names too, one on Swap, the two amounts in the withdrawal review (on 360 px phones as well) and the depth lines and, after a withdrawal, the reserves figure under Pool details. DONE-002 covered 125%. P1 because Help and Status could not be reached with large text, with no money path affected. The browser tests came first and were red at `c3ccf7e` and `c2cd69b`, and the unit tests at `fdd4ff7` were written with the fix and fail without it. The tracker tests came first too and were red at `29c3964`. The fix had put Confirm withdrawal on two lines at the default size from 320 to 331 px in Chromium, so a test that the buttons at the foot of each review keep one line at 320 px came first and was red at `db4c50e`. The review of #156 found that a failure line in the tracker could still split a token name, so a test that each name there sits in its own span came first and was red at `b5ecf4b`. It also asked for room above and below a button label on two lines, so a check in the large text matrix that such a label keeps at least 8 px from the button's top and bottom edges came first and was red at `c6493f9`. Next: review and merge the fix, then PB-001 qualifies it with the release. The review's follow-ups are #164. | `e2e/largeText.spec.ts` at 320 and 390 px with the nav labels and then all text at 150% and 200%, on Swap and Pool, in the price protection settings, in both review dialogs and in the tracker after a swap, a deposit and a withdrawal: nothing runs off the screen or is cut, a choice's label and pill stay inside its cell, the nav links never overlap, a button label on two lines keeps at least 8 px from the button's top and bottom edges, an amount field shows "0.00" whole and no token name splits in a balance, a details row, a review amount or a result line. A failure line in the tracker keeps each token name in a span that never wraps, as a result line does. At the default size a balance with decimals keeps Max beside it at 320 and 360 px, the tracker's four steps keep one row at 320 and 390 px, the buttons at the foot of each review keep their labels on one line and their height of 52 px at 320 px, and from 320 px up the screens look as before, except that a figure too wide for its line now breaks before its token name, one Swap figure from 320 to 330 px, the two amounts in the withdrawal review from 320 to 367 px (tUSDT to 361 px), the three depth lines under Pool details from 320 to 330 px (one to 339 px) and the reserves figure there after a withdrawal from 320 to 339 px. Below 320 px, in a record of each width down to 236 px against main, these wrap where they kept one line, the Buy route button from 319 px and the Sell one from 308 px, the tUSDT amount row from 316 px (PDEX 280 px), Confirm withdrawal from 313 px, the price protection choices from 312 px, the pool tabs from 301 px, the shares to withdraw from 293 px, Check on the network on Activity after a transaction from 279 px, Confirm deposit from 274 px, the nav from 262 px, Review withdrawal from 256 px, Copy Polkadex address from 254 px, Confirm swap from 249 px and the Faucet button from 246 px. These take one more line, You receive at least on the Withdraw tab from 301 to 287 px and in its review from 253 to 244 px, Worth now after a withdrawal from 289 to 281 px, the Activity amounts after a swap from 274 px, after a withdrawal from 269 px and after a deposit from 250 px, the depth lines under Pool details, one from 262 to 254 px and at 240 px and two from 259 to 251 px, "Checked against one network connection." on the Withdraw tab from 245 px and the pool fee note from 237 px. More figures break before their token names in as many lines as before, on Swap and its review, under Pool details, on the Withdraw tab and its review, on Activity and in the tracker. Where on main a label or figure pushed a card's content past its edge, the content now fits and the rows near it move. A withdrawal result figure breaks inside the number from 258 px instead of running out of its box, the tracker's steps take one row each from 242 px, which an em switch that catches 150% on a 320 px phone cannot avoid, and no screen scrolls sideways, where on main Swap did from 303 px and the other screens from 241 px (246 px on Activity after a transaction). |
| PB-009 | P1 | Resolve mainnet configuration and policy / S10 | Blocked | Product owner + chain team | Verified runtime/assets/pool/contracts; price source/cap, timeout, relayer fee and first-fee decisions. The read-only mainnet smoke and the 394 capture (test gaps 6 and 7) show that the USDT asset and the pool the app will use do not exist yet. `config.test.ts` pins each mainnet value from the capture and fails once one is filled in wrong. Decided on #159 (DECISIONS 277): each USDT move is limited to 2,500 USDT in both directions as a starting setting, PDEX has no limit, and a mainnet bridge config sets `hasDailyPayoutCap` only if its Ethereum contracts have the daily payout cap. | Reviewed configuration provenance and DECISIONS entries; mainnet stays disabled until required facts and policies are complete. |
| PB-010 | P1 | Qualify mainnet release / S10 | Blocked | Release operator + product owner | PB-009, applicable wallet/fee acceptance, mainnet key ceremony, hosting, licence and legal/support text. | Launch evidence, release rehearsal, approved legal surfaces and mainnet release gates passed; testnet keys are not reused by assumption. |
| PB-011 | P1 | Timeout recovery / S11 P-4 | Blocked | Maintainer + chain team | PB-009 timeout decision and supported proof/refund path. | Both directions recover through verified timeout proofs with uncertain-submission/reload tests; scope depends on chosen timeout policy. |
| PB-012 | P2 | Self-delivery of stuck messages / S11 P-3 | Blocked | Maintainer + chain team | PB-011 and supported Hyperbridge proof format. | User can deliver a supported stuck message; duplicate, invalid and already-delivered proof cases handled. |
| PB-013 | P2 | Indexed Activity and pool history / S11 P-1 | Blocked | Indexer owner + maintainer | Endpoint, event/schema contract, retention/freshness expectations and CSP review. | Cross-device history and pool metrics verified; unavailable/stale indexer states explained without losing local recovery records. |
| PB-025 | P2 | An Activity import counts every record of the file / round 1 | Done | Maintainer | PR #90 merged. Verified on `cb5855d` for #118. The UI and storage suites cover full history, duplicate IDs, wrong genesis during and after loading, and repeated recovery-only imports. Chromium also passed the keyboard cancellation, supersession and route-change cases. | The import summary counts retained additions and identifies existing records, repeated move IDs, full history, unreadable rows and other networks. It reports new and already-held recovery records for this import. |
| PB-014 | P2 | Clear bridge delivery stages / S11 P-5 | Blocked | Maintainer + design | Indexer/SDK review and approved worker/CSP integration. | Stage labels agree with source data; stale/unavailable data remains distinguishable from confirmed delivery. |
| PB-015 | P2 | Trustworthy USD fee hints / S11 P-2 | Blocked | Maintainer + design | Verified feed/network configuration and valuation presentation. | Freshness/error cases tested; no invented USD value for testnet assets. |
| PB-024 | P2 | The full-balance message names the real cause / round 1 | Done | Maintainer | PR #94 merged. Verified on `cb5855d` for #119. Preflight and screen regressions passed for fees and wallet minimums, freezes covered by the minimum, effective locks, and the maximum spendable amount. | With nothing locked, the second line names the network fee and the 1 PDEX that stays in the wallet, with the most that fits. The staked or locked line appears when the freeze, after accounting for reserves, raises the spending floor above the required minimum. With neither a lock nor a required minimum, the second line is "Use at most". |
| PB-016 | P2 | Opt-in error reporting / S11 P-8 | Blocked | Product owner + operator | Owned endpoint, data contract, consent presentation and CSP review. | Consent and redaction tested; reporting failure does not block transactions. |
| PB-017 | P3 | Bridge and swap in one flow / S11 P-6 | Deferred | Product owner + chain team | Supported chain call path and approved transaction/recovery design. | Explicit acceptance defined before implementation; partial completion and recovery addressed. |
| PB-018 | P3 | Price chart / S11 P-7 | Deferred | Product owner + design | PB-013 and agreed chart scope. | Historical data provenance, empty/stale states and mobile accessibility reviewed. |
| PB-019 | P3 | RPC chooser / light client / S11 P-10 | Deferred | Product owner + maintainer | Amendment A5, second endpoint and successful light-client spike. | Supported endpoint policy and failure/fallback acceptance agreed before implementation. |
| PB-020 | P3 | IPFS distribution / S11 P-11 | Deferred | Product owner + operations | Amendment A3, two pinners and DNSLink/ENS ownership. | Reproducible CID, authenticity presentation and update/rollback operations qualified. |
| PB-021 | P3 | Additional L2 bridge routes / S11 P-12 | Deferred | Product owner + chain team | Confirmed Hyperbridge route support and configuration. | Per-route transfer, fee, wallet and recovery qualification. |
| PB-022 | P3 | Optional light theme / S11 P-9 | Deferred | Product owner + design | Explicit decision to change the current dark-only requirement. | No implementation until approved; then contrast and visual acceptance for both themes. |

## Next sprint: testnet release acceptance

Select PB-001 first. Prepare PB-002 signatures/access and PB-004 runtime evidence
while validation runs. Proceed to PB-002, PB-003 and PB-005 only as their dependencies
are met; complete PB-006 before calling the deployment operationally accepted.
If blocked, record the concrete missing input and continue another unblocked item.
Do not label S6/S7 complete merely because deployment code or test cases exist.

## Completed implementation record

These narrow fixes are complete as implementation work; their release qualification
remains tracked under PB-001. Merge status below is user-reported, not independently fetched.

| ID | Outcome | Evidence | Release follow-up |
|---|---|---|---|
| DONE-001 | Three testnet status public keys configured; threshold remains two; mainnet unchanged. | Source `7e96127`; focused configuration/gate tests. User reports merged. | PB-002: two real-holder signatures and activation. |
| DONE-002 | Mobile navigation accommodates enlarged labels. | Merged-branch commit `7c80acd`; six local style checks passed; geometry assertions retained. | PB-001: Chromium at 320px/125% text. |
| DONE-003 | Publish fixture supports populated keys; wallet typeahead fixture uses SS58 addresses. | `414ccc4`; all 43 publish guards and one wallet fixture regression passed locally. User reports merged. | PB-001: browser typeahead at 320px and 1280px. |
| DONE-004 | Explicit unkeyed-testnet startup coverage restored. | `a33b062`; 108 focused tests passed; validate.ts:137 branch hits changed from [6,0] to [9,3]. User reports merged. | PB-001: confirm global 100% coverage on merged main. |

## Updating this backlog

1. At sprint start, reconcile with current main, select IDs in priority order and
   mark the active items In progress. Record the sprint scope and any changed dependencies.
2. For a discovered bug, add a stable ID, severity rationale, reproduction and
   acceptance criteria. Prioritize money, signing, recovery and data-loss failures first.
3. In the same commit/PR as work on an item, update its status, next action and
   evidence (commit/PR, test results, and live artifacts when required).
4. Mark Done only when that item's acceptance is met. Merged implementation with
   outstanding live checks stays Verification; unavailable dependencies stay Blocked.
5. At sprint close, retain completed IDs and evidence, update ROADMAP and
   SPRINT-ACCEPTANCE where needed, and name the next unblocked work. Never silently
   delete deferred work or remove a failed check from the acceptance criteria.

## Change log

- 2026-11-25: Created prioritized queue from roadmap and acceptance records;
  recorded user-reported merges and separated implementation fixes from release evidence.

- 2026-11-25: Fixed the PB-004 sprint label to use a plain hyphen after PR #84
  job 139031330662 failed the dashes guard. Existing regression reproduced the
  failure before the fix; both dashes tests and the real-tree guard pass afterward.

- 2026-11-25: Verified PB-001 on `c28384d`. CI passed 4,795 tests, 100% on
  all four coverage measures and all 20 guards. Two builds matched across 43
  files. Chromium passed 113 tests and skipped the 52 opt-in screen captures.
  Visual acceptance remains open. [CI evidence](https://github.com/Polkadex-Substrate/polkapool/actions/runs/45681925756)
- 2026-11-25: PB-004 can now recapture the finalized height recorded in the 394
  fixture and reject incomplete metadata before replacing an existing file.
  Offline capture, SCALE and fixture tests passed (29). On `52c96a4`, Node 22.23.0
  passed `npm run check` (4,807 passed, two skipped, 100% across all four
  coverage measures and 20 guards). Decision 238 records the verified CI pins.
  The live read could not
  connect; the 394 transaction matrix still needs the public capture.

- 2026-11-25: PB-004 gained a transaction qualification command for an external
  capture. The complete 393 control passed all 22 tests. The committed 394 file
  stopped at the missing v15/v16 prerequisite. A fresh read of block 149531
  could not connect. On `bfe8d43`, `npm run check` passed with 4,821 tests
  passing, two skipped, 100% on all four runtime coverage measures and all
  20 guards passing. PB-004 remains blocked pending the historical capture.

- PB-001: The trace from browser job 139719536626 showed the deposit review
  button changing to disabled during the click as a new block arrived. The pool
  transaction scenarios now control empty blocks explicitly. The deposit test
  opens the review, advances a block, and checks the signed call, event and
  resulting position through the usual inclusion and finalization path.

- 2026-11-30: Qualified PB-023, PB-025 and PB-024 on merged main at `cb5855d`.
  On Node 22.23.4, all 405 focused tests across 14 files passed.
  [Release CI](https://github.com/Polkadex-Substrate/polkapool/actions/runs/46502172700)
  includes the Chromium runs and the full coverage and build checks.

- 2026-12-01: PB-001 dependency qualification. The release audit flagged
  GHSA-37g9-w4hg-h9qr in the production dependency tree and npm also flagged
  Miniflare and Wrangler through ws. Pinning ws to 8.23.1 gives the Polkadot
  client and Worker tooling the same patched version. A clean locked install
  with Node 22.23.4 and npm 10.9.9 passed both audits with zero findings.

- 2026-12-01: PB-001 release step 4 could time out in the real-tree secret
  scan on the deployment Mac. The guard now scans source files in batches
  before locating and classifying exact matches. Its regression checks the
  final partial batch, file and line reporting, redaction, and a failed read.
  The real-tree source scan took 2.20 s locally, down from 6.04 s on the same
  checkout. All 45 tests in releaseLows passed with the existing timeout.

- 2026-12-10: PB-004 (issue #101). The testnet RPC served block 149531 with
  metadata v14, v15 and v16, and
  `fetch-metadata-393.mjs --at-block 149531` saved it as
  `test/fixtures/metadata-394.json` (v14 bytes unchanged, 12 extrinsic
  samples). `npm run test:runtime-fixture -- 394` passed all 30 transaction
  tests on the capture and the 393 control passed 30 of 30. Red `5b33654`:
  8 tests fail on the v14-only fixture. The browser suite still runs
  on 393 (ROADMAP S6-9).
