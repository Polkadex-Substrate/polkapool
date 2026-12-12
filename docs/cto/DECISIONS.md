# Decisions that bind the Polkapool workstream

Newest first, dated, one or two lines each. Copied from the CTO's master log and from decisions recorded on project issues. Not the same as docs/DECISIONS.md (numbered repository decisions): cite those by number. To propose a change, use the related issue in [Project 50](https://github.com/orgs/Polkadex-Substrate/projects/50).

- 2026-12-03 (CEO): testnet status files no longer expire and minCommit is not enforced (PR 143, fix/status-no-expiry), so merging and deploying it reopens swaps on the existing seq-1 file with no signing. Supersedes the monthly-batch design of 2 Dec. Earlier CEO decision on the same subject: 2026-11-26.
- 2026-12-01 (CEO): every backlog item goes into the workstream's GitHub Project with a priority, when it is found. Polkapool = https://github.com/orgs/Polkadex-Substrate/projects/50.
- 2026-11-27 (CEO): RPC sequence is: measure Polkapool traffic first, add RPC capacity as needed, then the orderbook go-live.
- 2026-11-20 (Polkapool): never roll the testnet Worker back below version dd07552a, because older versions predate the status in KV.
- 2026-11-18 and 2026-10-07 (CEO). Use the official mainnet RPC in [network configuration](../../src/config/networks.ts) across the project. The old endpoint is retired.
