# Decisions that bind the Polkapool workstream

Newest first, dated, one or two lines each. Copied from the CTO's master log and from decisions recorded in the status file. Not the same as docs/DECISIONS.md (numbered repository decisions): cite those by number. To change an entry here, comment on issue #145.

- 2026-12-08 (CEO): the testnet gate includes PB-001 to PB-007 and PB-026. Phone wallets (PB-008) come after the first version, which launches with web wallets only. The 7 green days run in parallel with the mainnet votes.
- 2026-12-03 (CEO): testnet status files no longer expire and minCommit is not enforced (PR 143, fix/status-no-expiry), so merging and deploying it reopens swaps on the existing seq-1 file with no signing. Supersedes the monthly-batch design of 2 Dec. Earlier CEO decision on the same subject: 2026-11-26.
- 2026-12-01 (CEO): every backlog item goes into the workstream's GitHub Project with a priority, when it is found. Polkapool = https://github.com/orgs/Polkadex-Substrate/projects/50.
- 2026-11-30 (CEO): the Hyperbridge relayer runs on its own server.
- 2026-11-27 (CEO): RPC sequence is: measure Polkapool traffic, then scale RPC, then the orderbook go-live.
- 2026-11-20 (Polkapool): never roll the testnet Worker back below version dd07552a, because older versions predate the status in KV.
- 2026-11-18 (CEO): rpc.polkadex.ee is the main RPC endpoint for the whole project.
- 2026-10-07: rpc.polkadex.ee is the official RPC endpoint; so.polkadex.ee is legacy.
