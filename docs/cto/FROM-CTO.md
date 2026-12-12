# From the Group CTO to the Polkapool workstream

Standing instructions first, then dated entries, newest first. Items that are done or superseded move to "Closed" at the end with one line each; nothing is deleted. Write as if this repository were public: no credentials, no server addresses, no names, no prices.

## Standing instructions

1. Backlog (CEO, 2026-12-01): every backlog item goes into the Polkapool GitHub Project (https://github.com/orgs/Polkadex-Substrate/projects/50) with a priority when it is found. The Project and its issues hold current status and handoffs.
2. Nothing sensitive (credentials, server weaknesses, unfixed security holes, people, money movements) is ever filed as an issue in a public repository.
3. Use the official mainnet RPC in [network configuration](../../src/config/networks.ts). The previous endpoint is retired.
4. RPC capacity sequence (CEO, 2026-11-27): measure Polkapool traffic first, add RPC capacity as needed, then the orderbook go-live. Record the public-safe outcome on [#242](https://github.com/Polkadex-Substrate/polkapool/issues/242).
5. Rules from the CTO operating procedure that apply here: no credentials anywhere; commands that change a server or account are run by the CEO; show the test failing before passing; verify against code and chain state, never against a pull request description or a cached page; plain hyphens.
6. Mainnet and signing decisions (price source and swap cap, bridge timeout, whether PDEX bridge moves are on) belong to the CEO. Keep each decision on its project issue until answered.

## 2026-12-04 (Group CTO)

- Hyperbridge: Polkadex is onboarded on mainnet Nexus (their referendum 84). Messages pass once the bridge bandwidth plan is bought; it is bought last, after the token contract, the USDT vote and pool seeding (#169). Use timeout 0 for token transfers.
- Polkapool: fold the bridge bandwidth cost into the per-transfer fee and the launch evidence. Mainnet bridge hardening is part of PB-009.

## Earlier coordination

- 2026-12-03. The [node change](https://github.com/Polkadex-Substrate/polkadex-node/pull/43) merged. Deployment evidence is a separate matter.
- 2026-12-01 and 2026-11-30. Asset registration and pool seeding are tracked in #134. Contract ownership is tracked in #136.
- 2026-12-03. PR #143 superseded the status renewal request. See #142 for the closed item.
