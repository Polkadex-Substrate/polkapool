# Polkapool status (for the Group CTO)

Newest first, dated, under 40 lines. Detail: docs/ROADMAP.md and docs/PRODUCT-BACKLOG.md. Older entries: git history of this file.

## 2026-12-08 (Polkapool) testnet open; gate decision
Testnet is open: the first signed status file was published on 2026-11-28; on 2026-12-05 release e8b5314 (tag v0.3.0-testnet) was deployed, verify-live passed, and status sequence 2 opened swaps, pool adds and bridge moves; a signed halt file (sequence 1000) was combined and verified and is kept by the release operator. 2026-12-06: release 16b690d (faucet diagnostics) deployed. PB-002 is Done. Gate (CEO, 2026-12-08, DECISIONS): PB-001 to PB-007 and PB-026; phone wallets (PB-008) come after the first version, which launches with web wallets only; the 7 green days run in parallel with the mainnet votes. Open: a recorded halt and reopen rehearsal (PB-006); funded test accounts; the faucet hostname being set up by the infrastructure owner; relayer confirmation.

## 2026-12-06 (Polkapool) testnet deploy from GitHub
feat/github-deploy-testnet (DECISIONS 271): manual workflow deploy-testnet, main only, deploys testnet after the CEO approves in the GitHub Environment "testnet"; mainnet and status files stay manual. After the second review: the job with the token only uploads the release the verify job built (digest checked), with wrangler installed alone from a lock derived from package-lock.json. Waits for the CEO to push and merge, then the one-time setup in docs/RELEASE.md section 5b (token without Zone, 30 days; Environment; main ruleset and CODEOWNERS team; check the download-artifact pin on the Mac). Token scope and its limits: docs/RELEASE.md section 5b. Also 2026-12-08: docs/public-readiness (docs only): the repository is being made public; docs/cto reworded to neutral form. Waits for the CEO to push and merge.

Also 2026-12-06: chore/mainnet-no-invocation-logs (DECISIONS 270): mainnet keeps no Cloudflare invocation logs; part of the Worker fingerprint, ships with the next mainnet release. fix/faucet-proxied-host (DECISIONS 269): the faucet base is the testnet var FAUCET_API; the proxied faucet hostname is described in docs/TESTNET-FAUCET.md. Both wait for the CEO to push and merge.

## 2026-12-05 (Polkapool) faucet diagnostics
fix/faucet-diagnostics (DECISIONS 268): the faucet Worker logs a reason code for every failure and testnet Workers Logs are on, so the cause of "faucet unavailable" can be read in Cloudflare. Waits for the CEO to push, merge and deploy testnet; then read the Logs and tell the faucet operator. Browser fallback for the status not built: needs the upstream CORS answer (docs/TESTNET-FAUCET.md).
Also 2026-12-05: fix/rel22-deploy-log: the deploy writes the unit-test log outside .deploy and moves it after the tests (DECISIONS 267), so the REL-22 test no longer races a live deploy. Waits for the CEO to push and merge.
Also 2026-12-04 (migrated into the repository): summary of the entries below. Shipped: nothing new since the 2026-12-03 entry. In progress: PR 143, fix/guards-skip-binary, fix/status-min-seq (all waiting for the CEO to push and merge). Blocked on the CEO: merge and deploy of PR 143 (reopens testnet swaps); decisions listed under "Decisions waiting". Deadlines in the next 14 days: none hard. Open question to settle: which commit is live on testnet. The entries below give three (b3b63d0 on 28 Nov, 289eafb, a7e32ec on 3 Dec); the 3 Dec entry is the newest, so read the others as older.
Full review of PR 143 by an independent reviewer on 4 Dec: MERGE (no high findings; repro OK). Before the reopening deploy: a pre-signed halt file and the guards fix.

## 2026-12-03 (Polkapool)
DEPLOYS FROM THE MAC ARE BLOCKED. The dashes guard fails on a PR 141 screenshot (a PNG whose bytes contain a dash sequence; BSD grep prints "Binary file matches" to stdout), so every deploy from main fails its unit tests.
- Fix fix/guards-skip-binary (red 7b7456a, green 88bb662, test-only 73f833f with a 180 s timeout for the slow Mac, DECISIONS 265): guards skip binaries; the secret scans read them as text. All checks pass and the repro is OK. Second review: merge yes. Waits for the CEO to push and merge.
- fix/status-min-seq (red bcf77e1, green 0ba8d1d, on PR 143, DECISIONS 264): a minimum status sequence built into each release, plus a pre-signed halt file (seq 1000). Review says yes after fixes: raising minSeq breaks 8 tests that pin 0 (M1), plus lows.
- Older: PRs 79 and 80 merged 2026-11-25. Faucet in app: status read blocked Worker to host; drip needs configuration from the faucet operator.
- Swaps on testnet: OFF since the a7e32ec deploy, because the seq-1 file pins b3b63d0. PR 143 (fix/status-no-expiry, b33383b; CEO decisions 26 Nov and 3 Dec) removes expiry and minCommit enforcement, so merging and deploying it reopens swaps on the existing seq-1 file with no signing. This supersedes the monthly-batch design. Open: a pre-signed halt file; TDD gaps in 3 of its commits; decision 262 collides with the unpushed fix/status-publish-readback (442ecac), which needs renumbering.

Also 2026-11-20: DEPLOYED testnet at commit 82c2999 (Workers dd07552a, digest a345bb92). Never roll back below dd07552a, because older versions predate the status in KV. The 404s right after upload were edge propagation. Chain note: the quote API can offer an amount that leaves the pool 0.5 PDEX, and that swap fails.

## Standing state (as of 2026-11-28; the 2026-12-03 entry above is newer where they differ)
Live: swap-testnet.polkadex.ee on b3b63d0 (main, PR 96 sign fix merged; tag v0.2.0-testnet; 2026-11-28). New swaps are OFF until the first status file is published; KV is reachable and empty. The rollback floor stays dd07552a. Main was at 3d41e0e (PRs 86, 90, 91, 93, 94, 95 merged 2026-11-27), with the live site then on 289eafb.
Blocked, and on whom:
- Sprint 7, live bridge: tUSDT faucet (chain team) and funded test wallets (CEO).
- Sprint 8, fee in tUSDT: funded throwaway account (CEO).
- Mainnet (chain check 2026-11-25): runtime 394 is live. The Ismp, IsmpGrandpa, HyperFungibleToken and IsmpParams pallets are present, but their storage is empty (nothing bridged or configured). There is no bridged USDT and no PDEX/USDT pool; the existing USDT asset has 12 decimals. Needed: asset and route registration, then pool seeding (chain team, Council). Testnet config matches the chain.
Decisions waiting on the CEO:
- MON-19: price source and swap cap (mainnet gate); five PRD amendments; mainnet bridge timeout; PDEX bridge moves on or off; the development plan from Sprint 7 (#135).
Deadlines, next 14 days: none hard.
For other workstreams:
- Polkapool signs CheckMetadataHash mode 0; Nova over WalletConnect reportedly needs mode 1.
