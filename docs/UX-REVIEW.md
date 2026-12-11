# UX and testnet connection: technical note

What changed in the UI blend and the testnet connection path, and why. Also
records what the node's release 394 branch means for a Hyperbridge
integration. Live testnet and in-browser acceptance are tracked in
[UX-BLEND.md](UX-BLEND.md).

## Changes

| Priority | Problem | Change |
| --- | --- | --- |
| High | The RPC endpoint was not configurable; editing an environment URL did not change the connection. | `VITE_POLKADEX_RPC_URL` (see `.env.example`), shared by the app and the generated CSP. `.env.local` stays ignored. Testnet only: a mainnet build with it set fails, and a testnet build prints the override it uses. |
| High | The startup retry timer could survive unmount (React StrictMode); an empty attempt list could be labelled as the wrong network. | The retry timer is cancelled on cleanup; wrong-network needs a non-empty attempt list in which every attempt is wrong-network. |
| High | A connection finishing after the failover deadline stayed alive; a socket that opened but never finished metadata was not closed. | Late APIs are disconnected; API initialisation is bounded and the provider is closed on timeout. |
| High | Startup closed a working websocket before metadata finished (see below). | Separate deadlines for socket open and full startup; a dedicated timer for the versioned metadata step. |
| High | A slow link (about 17 KB a second) never finished the first load: the 10 s metadata step and the 30 s startup limit cut the metadata download (issue #189). | Startup ends after 30 s without an answer from the node or at a 3 minute cap, the metadata answer is waited for, and the 10 s step is removed (DECISIONS 283). |
| Medium | An old quote's fees, rate and impact stayed visible while refreshing. | Quote-derived details show Updating during a refresh; the controller still blocks stale approvals. |
| Medium | Quote summary spacing was overridden by later key/value CSS; desktop loading skeletons did not match the paired layout. | Selector specificity fixed; paired desktop loading panels. |
| Medium | The connection address and the startup failure were hard to see while offline. | Status shows the configured RPC and the last connection failure in plain words, with the library text behind Details. `npm run diagnose` reports the failing stage. |

The default testnet RPC is unchanged: `wss://polkadex-testnet.polkadex.ee`.

## Startup and request timeouts

Observed failure: `runtime metadata did not finish loading before the
connection deadline`, then a Normal Closure and a failed `state_getMetadata`
fallback on the closed socket. An eight-second deadline covered SDK loading,
socket opening and metadata together, so a working socket was closed
mid-initialisation.

Current behaviour (DECISIONS 283, issue #189):

- Socket open: 8 s (`DEFAULT_SOCKET_TIMEOUT_MS`).
- Startup (SDK, metadata, genesis) ends when the node has sent no answer for
  30 s (`STARTUP_QUIET_MS`), or at 3 minutes (`STARTUP_CAP_MS`). Each answer
  restarts the 30 s wait.
- While the runtime metadata is on its way the 30 s wait is paused. It is one
  message of about 0.8 MB, and a browser hands it over only once all of it has
  arrived, so a node that goes quiet inside that answer is given up at the cap.
  There is no separate metadata step, so the metadata crosses the link once.
- During startup the library's own request timeout is the cap, so it cannot
  cut the metadata answer. After startup every request keeps the library
  default of 60 s. In particular `author_submitAndWatchExtrinsic` is never cut
  short by a startup timer.

If a signed transaction's submit gets no answer (library timeout or socket
loss), the outcome is unknown, not rejected: the tracker says to check
Activity before trying again, the transaction hash is recorded, and the app
settles it by hash. Not found after the mortality window means it can never
land; found means its own events decide.

The browser console records connection attempts and startup errors. The
diagnostic runs the app's complete connection path, including the runtime
subscription, with an overall deadline of the startup cap plus 15 s (195 s).

Regression tests run the real WsProvider and ApiPromise against the recorded
testnet metadata over an in-memory socket: normal initialisation, a
nine-second metadata response, slow links (17 and 40 KB a second, and a
1.5 MB metadata answer at 15 KB a second), a node that goes quiet before or
inside the metadata answer, a fast link, and a submit that stays silent past
10 s.
Chain identity, swap capabilities and the asset-fee encoding check are
verified in each.

The override keeps the configured genesis
`0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880`,
the minimum swap runtime 393 and all asset IDs: a different RPC is not
permission to connect to a different chain. Only public `wss://` URLs without
credentials are accepted. Restart Vite or rebuild after changing it.

## UX kept from the blend

Desktop swap panels are paired; phones keep a vertical flow. Minimum
received or maximum paid and the network fee are visible before expanding
details. Full token names, labelled settings, optional inline help, a skip
link and a position-first Pool page reuse the existing controllers. Pool
risk stays in the Add form. Wallet review, exact amount maths, fee
estimation, chain checks and explicit approvals are unchanged. Legacy sample
balances, earnings and lock periods were not copied into live flows.

## Release 394: Hyperbridge integration

Update, 2026-11-02: the adapters, EVM wallet flow, transfer review, receipt
tracking and staged swaps described below are now implemented. See
[Hyperbridge testing](TESTING-BRIDGE.md) for current deployment requirements
and limitations. The remaining text in this section records the earlier
pre-implementation review.

The user's release target is 394. Source inspected was node branch
`feat/bridge-fee-394`, commit
`dc3e30fb703df641168e05466c3910cdfa480ed5`:

- [Runtime wiring](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/runtimes/mainnet/src/lib.rs)
- [HyperFungibleToken pallet](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/vendor/pallet-hyper-fungible-token/src/lib.rs)
- [ISMP configuration and bridge fees](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/pallets/ismp-params/src/lib.rs)

The links follow the branch; the commit identifies the reviewed snapshot.

The branch wires HyperFungibleToken to ISMP and uses IsmpParams for bridge
fees and coprocessor selection. Its runtime still reads `spec_version: 393`;
a branch name does not prove a deployed 394 runtime. Do not raise the swap
requirement to 394 or enable bridge controls because a pallet or version
number appears.

Outbound from Polkadex: the frontend builds `hyperFungibleToken.send` from
the destination state machine, recipient, asset, amount, timeout, relayer fee
and optional call data. The pallet escrows native tokens or burns the foreign
representation and dispatches an ISMP message; a relayer carries messages and
proofs for destination execution. No funds go to an application-owned
server. Ethereum inbound needs the configured EVM contracts, EVM wallet
approval, and inbound message and destination receipt handling.

Three costs need separate display and balance checks: the source network
fee, the configured bridge fee in the asset being sent (on top of the
amount), and the ISMP relayer fee (Balances/PDEX in the inspected runtime).
BridgeFees and FeeCollector must both be set for an outbound route; a zero
fee is distinct from missing configuration. Call data is limited by
MaxCallData, default zero.

Before enabling a route, verify the deployed metadata and genesis,
coprocessor/consensus state, destination and asset registrations, token
contracts and precisions, fee configuration, and a working relayer path.
These requirements are now implemented for the configured Sepolia testnet
route: contract checks, source wallets, send/review adapters, destination
tracking, move history and staged-swap recovery. See
[Hyperbridge testing](TESTING-BRIDGE.md) for current deployment requirements.

Intended flow: choose networks, token and amount; review costs; approve on
the source; track Sent, Moving, Arrived. A source `TokenSent` event and
commitment are not proof of delivery: arrival needs a verified destination
event or receipt, and timeout recovery needs the applicable proof, not
elapsed time. Persist commitments so tracking survives a reload. For
move-then-swap, wait for destination funds and take a separate swap review
and approval. If a swap precedes an outbound move, make partial completion
clear; the two transactions are not atomic.

## Other release limits

The signed service-status client now fetches and verifies files, preserves
an authenticated sequence floor, checks expiry and refreshes before approval.
Production swaps, moves and deposits remain disabled until signing keys and
signed-file hosting are deployed. `currentStatusState` is the initial state;
it never authorizes a production operation. Development mode has the
existing testnet-only missing-keys exception.
Withdrawals retain their separate policy. Mainnet required values remain
null and release guards reject a mainnet release. These are separate from
whether the websocket connects.

## Validation

Node 22.12 or newer within major 22:

```bash
npm ci --ignore-scripts
cp -n .env.example .env.local
npm run check
npm run diagnose
npm run dev
```

`test/chain/provider.test.ts` and `test/chain/spikes-offline.test.ts` bind
local sockets; where that is not permitted, run the rest with:

```bash
npm run test:coverage -- --exclude test/chain/provider.test.ts --exclude test/chain/spikes-offline.test.ts
```

and run the full `npm run check` on a machine that allows it. The bundle
guard reports sizes only; its budget is not set yet. The responsive,
keyboard and wallet acceptance checklist is in [UX-BLEND.md](UX-BLEND.md).
