# Launch evidence index

For [#112](https://github.com/Polkadex-Substrate/polkapool/issues/112).
Snapshot on 28 Dec 2026. Code references use main at `9ba49fa`. The testnet
candidate is v0.22.0-testnet (`2de21a2`). Check each result against its own
build. Repeat the live checks when the candidate changes.

Keep figures, names, addresses of people and signing details out of this file.

## Testnet gate

| Gate | Evidence | Still needed | Role |
|---|---|---|---|
| Five green days (#157) | [Daily record](https://github.com/Polkadex-Substrate/polkapool/issues/157) maintained by the check from #228 | Verify five consecutive UTC dates on the same build and all linked checks. A failed or missing day or a new build resets the count | Release operator |
| Swaps, pool and fees (#103) | Desktop checks on v0.16.0 | Check both swap directions, deposits, withdrawals, fees, balances, finality and recovery without repeat submission on the candidate | Tester |
| Bridge transfers (#104, #105) | Earlier two-way tUSDT sample. [Two-step sell retained](https://github.com/Polkadex-Substrate/polkapool/issues/105#issuecomment-7975420633) | Verify ten deliveries each way on the candidate, inbound PDEX, recovery and live screens. Decide each PDEX direction separately | Tester, operator, CEO |
| Relayer recovery (#104) | Testnet recovery procedure updated on 23 Dec | Verify automatic recovery and no duplicate delivery in the operator drill. Check mainnet separately | Chain team |
| Halt and rollback (#106) | [Testnet drills accepted](https://github.com/Polkadex-Substrate/polkapool/issues/106#issuecomment-8133756177), including rollback on v0.21.0 and swap refusal | Closed on testnet. The Status image and transfer attempt during a halt were not captured | Release operator |
| Release screens (#98) | [Candidate review](https://github.com/Polkadex-Substrate/polkapool/issues/98#issuecomment-8170094099) covers a sample. The full simulated set at f6da2a8 belongs to an older build | Repeat the [inventory](../QUALITY.md#release-screen-inventory), check screen 29 separately, record screen-reader speech and complete design review | Release operator, design |
| Wallets and devices (#103, #466, #112) | Simulated wallet detection and guidance | Capture all three extensions locked, unlocked and newly installed at phone and desktop widths. Check detection without reloading and record the wallet matrix. Check phone flows and performance on real devices | Tester |
| Country switch (#509) | #510 adds the switch with an empty list | Release together with the links in #508. Only then rehearse turning one country off and back on. Verify Help and terms explain the country check | Release operator, product owner |

## Mainnet

The preview (#488) cannot sign. The limited test (#490, #507) restricts swaps
and deposits to listed wallets. Transfers stay off during the trial. The
launch evidence still needs the transfer checks below.

| Gate | Evidence | Still needed | Role |
|---|---|---|---|
| Configuration (#110) | [Network settings](../../src/config/networks.ts) pin the minimum runtime. The trial limit is separate from the price check | Verify USDT, the LP token and status keys. Supply an independent price check or an approved single-source swap cap. Record sources and pass the [guard](../../src/config/validate.ts) | Chain team, product owner |
| USDT asset, route and pool (#134) | Decisions recorded | Registration, route and seeding on chain | Chain team, Council |
| Status signers (#113) | Signers chosen | Complete the mainnet key ceremony. Verify separate keys, the first signed status file and deployment separation. Rehearse halt, rollback and reopening on mainnet | Key holders, operator |
| Release tag | Release signer key is in the repository (#354) | Signed mainnet tag on a build that passes the guard | Operator |
| Rehearsal (#112) | Repeat build check passes in CI | Match `filesDigest` on two machines and record the mainnet guards and full dry run | Operator |
| Legal and support (#116) | Pool wording approved and history checked on 22 Dec. #508 adds terms and support links | Verify final terms and support in the selected build, confirm mailbox ownership and [check the name and logo](https://github.com/Polkadex-Substrate/polkapool/issues/116#issuecomment-8110926951) | Product owner, counsel |
| Explorer links (#123) | Mainnet account and final transaction links added in #480. Testnet keeps the copy action | Check known accounts and transactions from the app, including a mainnet swap after launch | Tester |

## Transfer checks for launch

| Gate | Evidence | Still needed | Role |
|---|---|---|---|
| Ethereum contracts (#136, #160) | Contract change reviewed for Sepolia | Confirm the cap installation on Sepolia. Wait for the five-day count before testing that a held payout completes exactly once after reset. Verify the remaining amount and send limit in the app and record mainnet contract ownership | Chain team, maintainer |
| Bridge review (#112) | Testnet checks tracked on #104 | Attach an independent bridge security review and verify mainnet route settings under #110 | Independent reviewer, chain team |
| Bandwidth and fee (#245, #169) | Fee decided. The first paid period is covered (24 Dec) | Start the period just before the first transfer. Review the fee on real volume before it ends | Product owner |
| Fees and delivery times (#502, #104) | The review shows an estimate. [Timing policy agreed](https://github.com/Polkadex-Substrate/polkapool/issues/114#issuecomment-8133754843) | Compare the fee with real Ethereum wallets and decide the margin. Measure both directions in mainnet tests and update the estimates | Tester, maintainer, product owner |

## Not needed for launch

Network fees in USDT (#108, #167), WalletConnect (#109), the arithmetic upgrade
recheck (#115) and items #120 to #122 and #124 to #130.
