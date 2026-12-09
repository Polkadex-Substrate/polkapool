# Polkapool status (for the Group CTO)

Newest first, dated, under 40 lines. Detail: docs/ROADMAP.md and docs/PRODUCT-BACKLOG.md. Older entries: git history of this file.

## 2026-12-09 (Polkapool) transfer limit and the text for a late transfer (#159)
feat/transfer-limit-and-late-text (issue #159, DECISIONS 277, noted in PB-009): each USDT move is limited to 2,500 USDT in both directions (was 10,000), a starting setting for the launch, and PDEX has no limit. A transfer that has not arrived shows the CEO's new text. Its two daily limit sentences show only for a transfer to Ethereum, and only where the new bridge config flag `hasDailyPayoutCap` is on. The flag is off on Sepolia, whose contracts do not have the cap yet. Red 8410f21: 8 tests fail without the fix. Red de44f8d: 1 more test fails without the second fix, a transfer from Ethereum that showed the two sentences. Merge after PR 176 and PR 177, whose decisions 275 and 276 the guard holds. Waits for the CEO to push and open the pull request. #159 closes once the relayer alerts, which run outside this repository, are live.

## 2026-12-08 (Polkapool) status publish read back (#162)
fix/status-publish-readback-2 (issue #162, DECISIONS 272; replaces fix/status-publish-readback, whose 262 collided): status-publish.sh reads KV back up to 8 times, 10 s apart, while KV still answers the value from before the write (or not found on a first publish); a third value, a read error, or not found after a write over a file stops at once; a run that succeeds ends with the sha256 it verified. Waits for the CEO to push and merge; no deploy needed (it runs on the Mac).

## 2026-12-08 (Polkapool) status min-seq (#161)
fix/status-min-seq-2 (issue #161, DECISIONS 264; replaces fix/status-min-seq, rebased on main with the IndexedDB floor of 266): each release carries status.minSeq per network (0 for now); a file below it is a rollback on every read. Review fixes: no test pins the value (the full unit suite passes with both networks at 1000), so RELEASE 7a's raise is one line; the guard compares with every release tag (L1), refuses a value that is not a whole number (L4), and says it is a pull request gate (L2, L3); the rollback line also covers a first visit (L5). Waits for the CEO to push and merge; the e2e suite was not run here.

## 2026-12-08 (Polkapool) bridge round trip merged (#170; #104, #168)
feat/s7-live-roundtrip-2 (DECISIONS 273, 274): the scripted round trip, dry by default, with chain, runtime 394, contract, status file and relayer checks. A live run is refused until the CEO sets the live cap per leg; the script obeys the signed status file as the app does. The first dry run (9 Dec) found that the Sepolia token contracts name a different bridge host from the app's configuration, so moves are refused both ways (#102, waiting on the chain team); the relayer check must read Sepolia history in smaller pieces.

## 2026-12-06 (Polkapool) testnet deploy from GitHub
feat/github-deploy-testnet (DECISIONS 271): manual workflow deploy-testnet, main only, deploys testnet after the CEO approves in the GitHub Environment "testnet"; mainnet and status files stay manual. After the second review: the job with the token only uploads the release the verify job built (digest checked), with wrangler installed alone from a lock derived from package-lock.json. Waits for the CEO to push and merge, then the one-time setup in docs/RELEASE.md section 5b (token without Zone, 30 days; Environment; main ruleset and CODEOWNERS team; check the download-artifact pin on the Mac). The token can also deploy the mainnet Worker until mainnet has its own Cloudflare account (Sprint 10).

## 2026-12-06 (Polkapool) mainnet logs
chore/mainnet-no-invocation-logs (DECISIONS 270): mainnet keeps only the Worker's console lines and no Cloudflare invocation logs (full IP, location, headers); testnet still keeps them. Waits for the CEO to push and merge; part of the Worker fingerprint, so it ships with the next mainnet release.

## 2026-12-06 (Polkapool) faucet proxied host
fix/faucet-proxied-host (DECISIONS 269): the faucet base is the testnet var FAUCET_API (https://faucet-testnet.polkadex.ee/faucet/v1), validated in the Worker. Request to the Group CTO (infrastructure owner): a proxied DNS record faucet-testnet.polkadex.ee to the same box as polkadex-testnet.polkadex.ee (the testnet-nodes entry in the infrastructure list), confirmation that this box serves /faucet/v1, and the nginx server_name and origin certificate for it with the faucet operator (docs/TESTNET-FAUCET.md). Reason: the Worker cannot reach the DNS-only polkadex-testnet hostname in the same zone (refused within 1 ms, never reaches nginx). Then the CEO pushes, merges and releases testnet.

## 2026-12-05 (Polkapool) faucet diagnostics
fix/faucet-diagnostics (DECISIONS 268): the faucet Worker logs a reason code for every failure and testnet Workers Logs are on, so the cause of "faucet unavailable" can be read in Cloudflare. Waits for the CEO to push, merge and deploy testnet; then read the Logs and tell the faucet operator. Browser fallback for the status not built: needs the upstream CORS answer (docs/TESTNET-FAUCET.md).
Also 2026-12-05: fix/rel22-deploy-log: the deploy writes the unit-test log outside .deploy and moves it after the tests (DECISIONS 267), so the REL-22 test no longer races a live deploy. Waits for the CEO to push and merge.
Also 2026-12-03 and 2026-12-04, folded: reporting moved into the repository, the binary-file dashes guard fix (DECISIONS 265) and PR 143 (no expiry, swaps reopened) have since merged and deployed, and the read-back renumbering is done (272). Detail in git history.

## Standing state (as of 2026-11-28; the 2026-12-03 entry above is newer where they differ)
Live: swap-testnet.polkadex.ee on b3b63d0 (main, PR 96 sign fix merged; tag v0.2.0-testnet; 2026-11-28). New swaps are OFF until the first status file is published; KV is reachable and empty. The rollback floor stays dd07552a. Main was at 3d41e0e (PRs 86, 90, 91, 93, 94, 95 merged 2026-11-27), with the live site then on 289eafb.
Blocked, and on whom:
- Sprint 7, live bridge: tUSDT faucet (chain team) and funded test wallets (CEO).
- Sprint 8, fee in tUSDT: funded throwaway account (CEO).
- Mainnet (chain check 2026-11-25): runtime 394 is live. The Ismp, IsmpGrandpa, HyperFungibleToken and IsmpParams pallets are present, but their storage is empty (nothing bridged or configured). There is no bridged USDT and no PDEX/USDT pool; the existing USDT asset has 12 decimals. Needed: asset and route registration, then pool seeding (chain team, Council). Testnet config matches the chain.
Decisions waiting on the CEO:
- MON-19: price source and swap cap (mainnet gate); five PRD amendments; mainnet bridge timeout; PDEX bridge moves on or off; who leads development from Sprint 7.
For other workstreams:
- Polkapool signs CheckMetadataHash mode 0; Nova over WalletConnect reportedly needs mode 1.
