# Launch evidence index

For issue #112. State on 2026-12-23, main at f6da2a8, testnet at v0.19.0
(93bb86a). One row per launch gate: what is proved, where the proof is, what
is missing and which role supplies it. Update the row when its evidence lands.
"Proved" means on the named build only. A new release needs the live rows again.

Keep figures, names, addresses of people and signing details out of this file.

## Testnet gate

| Gate | Proved | Missing | Role |
|---|---|---|---|
| Five green days (#157, #228) | Earlier releases passed on single days. The 22 Dec check on v0.19.0 failed on one late transfer, since delivered (#104) | Five PASS days in a row on one release | Time |
| Swaps, pool and fees (#103) | Swap both ways, add, withdraw, fees and one submission per approval on v0.16.0, with a test wallet on desktop | The same on the launch candidate, with real wallet extensions and on a phone | Tester |
| Bridge transfers (#104) | Ten tUSDT moves each way on 19 Dec. One tUSDT and one PDEX move out on 22 Dec, about 4 minutes each | PDEX into Polkadex, recovery drills, live check of screens | Tester, operator |
| Relayer recovery (#104) | Cause of the late transfer found and the transfer delivered | Recovery without a manual rescan, on testnet and then mainnet | Chain team |
| Halt and rollback (#106) | Halt, reopen and a swap after reopening, 11 Dec | Rollback and return during a halt, and swap refusal on screen | Operator, key holders |
| Release screens (#98) | 234 simulated captures in CI at f6da2a8. Code review of the screens on 23 Dec | Live captures and design approval on the candidate | Operator, design |
| No wallet found (#466) | Detection and guidance with simulated wallets | Three extensions: locked, unlocked and newly installed | Tester |

## Mainnet

| Gate | Proved | Missing | Role |
|---|---|---|---|
| Configuration (#110) | Release guard blocks a mainnet build with open values | Five values: minimum runtime, USDT asset, LP token, status keys, swap cap | Chain team, product owner |
| USDT asset, route and pool (#134) | Decisions recorded | Registration, route and seeding on chain | Chain team, Council |
| Ethereum contracts (#136, #160) | Contract change reviewed for Sepolia | Install the daily cap on Sepolia, prove a held payout can be sent again, then the mainnet addresses | Chain team |
| Status signers (#113) | Signers chosen | Key ceremony, first signed file, halt and rollback rehearsal | Key holders, operator |
| Release tag | Release signer key is in the repository (#354) | Signed mainnet tag on a build that passes the guard | Operator |
| Rehearsal (#112) | Repeat build check passes in CI | The same digest on two machines, full mainnet dry run | Operator |
| Bandwidth and fee (#245, #169) | Fee decided. The first paid period is covered (24 Dec) | Start the period just before the first transfer. Review the fee on real volume before it ends | Product owner |
| Legal and support (#116) | Pool wording approved 22 Dec. History scan clean over 2,218 commits | Where the approved terms appear, support mailbox and its owner, check in the selected build | Product owner, counsel |
| Explorer links (#123) | Page format checked on the live explorer, 23 Dec | A known mainnet swap opened from the app after launch | Tester |

## Not needed for launch

Network fees in USDT (#108, #167), WalletConnect (#109), the arithmetic upgrade
recheck (#115) and items #120 to #122 and #124 to #130.
