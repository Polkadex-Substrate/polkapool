# Polkapool status (for the Group CTO)

Newest first, dated, under 40 lines. Detail: docs/ROADMAP.md and docs/PRODUCT-BACKLOG.md. Older entries: git history of this file.

## 2026-12-08 (Polkapool) large text on a phone
fix/large-text-layout (PB-027): with text at 150% and 200% on a 320 or 390 px phone nothing runs off the screen on Swap, Pool, the price protection settings, either review dialog or the tracker after a swap, a deposit or a withdrawal, and no token name splits. At the default size the one change from 320 px up is that a figure too wide for its line breaks before its token name, one Swap figure from 320 to 330 px, the two withdrawal review amounts from 320 to 367 px (tUSDT to 361 px), the three depth lines under Pool details from 320 to 330 px (one to 339 px) and the reserves figure there after a withdrawal from 320 to 339 px. Below 320 px more labels wrap and more figures break than on main, and PB-027 lists each with the width where it starts. Waits for the CEO to push and merge.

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
Also 2026-12-04: reporting moved into the repository; PR 143 (no expiry) was reviewed MERGE and has since been merged and deployed.
Also 2026-12-03: DEPLOYS FROM THE MAC ARE BLOCKED. The dashes guard fails on a PR 141 screenshot (a PNG whose bytes contain a dash sequence; BSD grep prints "Binary file matches" to stdout), so every deploy from main fails its unit tests.
- Fix fix/guards-skip-binary (red 7b7456a, green 88bb662, test-only 73f833f with a 180 s timeout for the slow Mac, DECISIONS 265): guards skip binaries; the secret scans read them as text. All checks pass and the repro is OK. Second review: merge yes. Waits for the CEO to push and merge.
- Older: PRs 79 and 80 merged 2026-11-25. Faucet in app: status read blocked Worker to host; drip needs configuration from the faucet operator.
- Swaps on testnet: OFF since the a7e32ec deploy, because the seq-1 file pins b3b63d0. PR 143 (fix/status-no-expiry, b33383b; CEO decisions 26 Nov and 3 Dec) removes expiry and minCommit enforcement, so merging and deploying it reopens swaps on the existing seq-1 file with no signing. This supersedes the monthly-batch design. Open: a pre-signed halt file; TDD gaps in 3 of its commits; decision 262 collides with the unpushed fix/status-publish-readback (442ecac), which needs renumbering.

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
