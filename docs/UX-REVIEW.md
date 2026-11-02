# UX and testnet connection review

Scope: review the legacy/current UI blend, trace testnet startup, and check
the planned Hyperbridge integration against the node's release branch.
This is a code and automated-test review; a live testnet session and visual
browser acceptance still need to run on a machine with network access.

## Findings and changes

| Priority | Finding | Resolution |
| --- | --- | --- |
| High | No `.env` file was present in this checkout and Vite did not read a configurable RPC. Editing an environment URL could not change the connection. | Added `.env.example` and `VITE_POLKADEX_RPC_URL` support shared by the browser and generated CSP. Local `.env.local` remains ignored. |
| High | The startup retry timer could survive unmount/React StrictMode cleanup; an empty attempt list could be mislabeled as the wrong chain. | Cancel the retry timer on cleanup, prevent cancelled retries, and require a nonempty attempt list for wrong-network classification. |
| High | A connection that completed after the failover deadline could remain alive. A socket that opened but never finished metadata loading also needed cleanup. | Disconnect abandoned late APIs and bound initialization with provider cleanup. The initial eight-second metadata deadline was too short; see the follow-up below. |
| Medium | An old quote's fees, rate and impact could remain visible during a refresh. | All quote-derived details now show Updating during a stale-quote refresh. The controller still blocks stale approvals. |
| Medium | The quote summary's spacing could be overridden by the later shared key/value CSS; desktop loading skeletons did not match the new paired layout. | Fixed selector specificity and paired desktop loading panels. |
| Medium | The connection address was difficult to inspect while offline. | Status shows the configured RPC; `npm run diagnose` reports the connection stage that fails. |

The configured public RPC remains `wss://polkadex-testnet.polkadex.ee`.
It matches the existing project configuration. The execution environment
cannot resolve it, but the user's subsequent diagnostic confirmed successful
DNS and websocket opening. No replacement endpoint was introduced.

### Follow-up: metadata startup timeout

The user's diagnostic reported `runtime metadata did not finish loading
before the connection deadline`, followed by Normal Closure and a failed
`state_getMetadata` fallback on the closed socket. The initial review's
eight-second metadata deadline closed a working websocket before API
initialization could complete. The existing outer connection deadline also
allowed only eight seconds for SDK loading, websocket opening and metadata.

The full startup allowance is now 30 seconds; socket opening still has its
own eight-second deadline. WsProvider requests have a ten-second timeout
(checked by the library every five seconds), allowing ApiPromise to fall
back from a stalled `Metadata_metadata_at_version` call to `state_getMetadata`
before the outer deadline. The previous library default was 60 seconds,
longer than the application's entire startup allowance. This request limit
also applies to subsequent RPC calls; stalled requests now fail earlier.

Status now shows the actual initial connection exception, and the browser
console records connection attempts and startup errors. The diagnostic uses
the app's complete connection path, including the runtime subscription,
with a 45-second overall process deadline.

Regression tests run the real WsProvider and ApiPromise against the recorded
testnet metadata using an in-memory socket. They cover normal initialization,
a nine-second metadata response, and a stalled versioned-metadata request
that successfully falls back to the recorded v14 metadata. Chain identity,
swap capabilities and the asset-fee encoding check remain verified. A live
retest on the user's machine is still required to confirm the fix there.

The override retains the configured genesis
`0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880`,
the minimum swap runtime of 393, and all asset IDs. Changing an RPC is not
permission to connect to a different chain. Only public secure websocket
URLs are accepted. The same override is compiled into the app and its CSP;
restart Vite or rebuild after changing it.

## UX retained after review

Desktop swap panels are paired; phones keep a vertical flow. Minimum
received/maximum paid and network fee are visible before expanding details.
Full token names, labeled settings, optional inline help, keyboard skip
navigation and a position-first Pool page reuse the existing controllers.
Pool risk remains in the Add form. Wallet review, exact amount math, fee
estimation, chain checks and explicit approvals remain in place. Legacy
sample balances, earnings and lock periods were not copied into live flows.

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

These links follow the branch; the commit above identifies the reviewed snapshot.

This source wires HyperFungibleToken to ISMP and uses IsmpParams for bridge
fees and coprocessor selection. Its runtime version still reads
`spec_version: 393`. A branch name does not prove a deployed 394 runtime.
Do not raise the current swap requirement to 394 or enable bridge controls
just because a pallet or version number appears.

For Polkadex outbound transfers, the frontend should construct
`hyperFungibleToken.send` from the destination state machine, recipient,
asset, amount, timeout, relayer fee and optional call data. The pallet
escrows native tokens or burns the foreign representation and dispatches an
ISMP message. A relayer transports messages/proofs for destination execution.
The frontend does not send funds to an application-owned server. Ethereum
inbound transfers need the configured EVM contracts, EVM wallet approval,
and the corresponding inbound message and destination receipt handling.

Three costs need separate display and balance checks: the source network
fee, the configured bridge fee in the asset being sent (on top of the
amount), and the ISMP relayer fee. The inspected Polkadex runtime uses
Balances/PDEX for ISMP fees. BridgeFees and FeeCollector must both be set
for an outbound route; zero fee is distinct from missing configuration.
Call data is governed by MaxCallData, whose default is zero.

Before enabling a route, verify the deployed metadata and genesis,
coprocessor/consensus state, destination and asset registrations, token
contracts and precisions, fee configuration, and a working relayer path.
These requirements are now implemented for the configured Sepolia testnet
route: contract checks, source wallets, send/review adapters, destination
tracking, move history and staged-swap recovery. See
[Hyperbridge testing](TESTING-BRIDGE.md) for current deployment requirements.

The intended flow is choose networks/token/amount, review costs, approve on
the source, then track Sent, Moving and Arrived. A source `TokenSent` event
and commitment are not proof of destination delivery. Arrival needs a
verified destination event/receipt; timeout recovery needs the applicable
proof, not just elapsed time. Persist commitments so tracking survives a
reload. For move-then-swap, wait for destination funds and obtain a separate
swap review/approval. If a swap precedes an outbound move, make partial
completion clear; do not imply the two transactions are atomic.

## Other existing release limits

The signed service-status client now fetches and verifies files, preserves
an authenticated sequence floor, checks expiry and refreshes before approval.
Production swaps, moves and deposits remain disabled until signing keys and
signed-file hosting are deployed. `currentStatusState` is the initial state;
it never authorizes a production operation. Development mode has the
existing testnet-only missing-keys exception.
Withdrawals retain their separate policy. Mainnet required values remain
null and release guards reject a mainnet release. These are separate from
whether the websocket connects.

## Validation and handoff

Run with Node 22.6 or newer within major version 22:

```bash
npm ci --ignore-scripts
cp -n .env.example .env.local
npm run check
npm run diagnose
npm run dev
```

TypeScript, the production build and all 11 release guards passed here.
The bundle guard reports sizes only: its budget has not yet been set.
The unrestricted full `npm run check` could not complete because this
sandbox denies binding local sockets (`EPERM`). The offline-capable suite
is run separately with:

```bash
npm run test:coverage -- --exclude test/chain/provider.test.ts --exclude test/chain/spikes-offline.test.ts
```

This suite passed 1,303 tests across 45 files, with two conditional tests
skipped. It includes RPC/CSP alignment, retry cancellation, abandoned API
cleanup, metadata timeout cleanup and stale quote UI regressions, with 100%
coverage of `src/core`. The two excluded files use real local sockets and
must be run on the other machine as part of `npm run check`.

`npm run diagnose` stopped at DNS (`ENOTFOUND`) in this environment. Browser
access was denied, so the responsive/keyboard/wallet acceptance checklist
in [UX-BLEND.md](UX-BLEND.md) remains pending. No wallet transaction was
submitted during this review.
