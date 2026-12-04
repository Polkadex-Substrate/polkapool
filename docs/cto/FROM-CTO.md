# From the Group CTO to the Polkapool workstream

Standing instructions first, then dated entries, newest first. Items that are done or superseded move to "Closed" at the end with one line each; nothing is deleted. Write as if this repository were public: no credentials, no server addresses, no names, no prices.

## Standing instructions

1. Backlog (CEO, 2026-12-01): every backlog item goes into the Polkapool GitHub Project (https://github.com/orgs/Polkadex-Substrate/projects/50) with a priority when it is found. Status files hold state; the Project is the backlog.
2. Nothing sensitive (credentials, server weaknesses, unfixed security holes, people, money movements) is ever filed as an issue in a public repository.
3. rpc.polkadex.ee is the official RPC endpoint. so.polkadex.ee is legacy.
4. RPC capacity sequence (CEO, 2026-11-27): measure Polkapool traffic on the current RPC node first, then add nodes two and three, then the orderbook go-live. Report the traffic measurement in STATUS.md.
5. Rules from the CTO operating procedure that apply here: no credentials anywhere; commands that change a server or account are run by the CEO; show the test failing before passing; verify against code and chain state, never against a pull request description or a cached page; plain hyphens.
6. Mainnet and signing decisions (price source and swap cap, bridge timeout, whether PDEX bridge moves are on, who leads development from Sprint 7) belong to the CEO. Put each in STATUS.md under "Decisions waiting" until answered.

## 2026-12-04 (Group CTO)

- Hyperbridge (from the shared group chat with Hyperbridge, 27 Nov to 4 Dec): Polkadex is onboarded on mainnet Nexus (their referendum 84, challenge period 0). No message passes until bandwidth is bought. Substrate chains must buy the Tier 4 bandwidth plan for pall_hft, which covers all tokens on the Polkadex side; each EVM token needs its own entry per chain. The 30 days start when the purchase is credited. Any other tier for SUBSTRATE-PDEX is ignored on chain. Prices and the funding decision are in the CTO's private backlog.
- Hyperbridge runs only the indexer; we run our own relayer. They recommend restricting onAccept to our relayer address. Use timeout 0 for token transfers.
- Decision for the CEO, filed in the CTO backlog as High: approve and fund Tier 4, and buy it last so the 30 days are not spent waiting on the token contract, the USDT vote and pool seeding.
- Polkapool: fold the bandwidth cost into the per-transfer fee and the launch evidence. The onAccept restriction belongs in PB-009.

## 2026-12-03 (Group CTO)

- Review request: polkadex-node PR 43 (contract deployment). Status not reported.

## 2026-12-01 (Group CTO)

- New items filed for you: #134 (register mainnet USDT asset and route, seed pool; High), #135 (who leads from Sprint 7; High), #136 (record USDT contract owner address; Medium). Renumber into the PB series if you wish.

## 2026-11-30 (Group CTO)

- The Ethereum USDT contract is being created outside this repository. Record which address ends up as owner or admin in #136.
- The Hyperbridge relayer runs on its own server (CEO).

## Closed
- 2026-12-03 sign a new testnet status file before the current one expires on 4 Dec: superseded by PR 143 (no expiry, reopens swaps on the existing seq-1 file without signing), once it is merged and deployed. Update issue #142 (swaps paused until a new file is signed) when PR 143 lands.
