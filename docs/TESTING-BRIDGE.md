# Hyperbridge swaps on testnet

The Swap screen now offers **On Polkadex** and **Across networks**. The latter
supports Sepolia to Polkadex followed by a separately reviewed local swap,
and a local swap followed by moving its finalized, actual proceeds to Sepolia.
Moving the same asset without swapping is also supported. There is no server
custody, automatic second signature or atomic cross-chain swap promise.

## Start and check readiness

```sh
cd /Users/akumar/Polkadex/polkapool
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
node --version
npm ci --ignore-scripts
npm run diagnose
npm run diagnose:bridge
npm run dev
```

Use Node 22.6 or newer within Node 22. `diagnose:bridge` is read-only and uses
the same Polkadex environment override as the development app. It reports
each asset independently and exits nonzero if either route is unavailable.
An unavailable USDT route does not prevent a ready PDEX route from being used.

The configured Polkadex URL remains `wss://polkadex-testnet.polkadex.ee`.
The public Sepolia RPC and host are in `src/config/bridge.ts`; the host is
also listed in `src/config/contracts.ts`. No keyed RPC or indexer is required.
The Sepolia host was taken from the exchange frontend's testnet configuration;
the app checks each registered HFT contract's `host()` against it before use.

## Deployment requirements

- The configured Polkadex genesis must match. The app checks capabilities,
  rather than assuming a release name proves what is deployed.
- The release 394 `IsmpParams.BridgeFees` and `FeeCollector` interfaces must
  exist, with a fee entry and collector configured. Zero is allowed; missing
  entries are not treated as zero. A coprocessor must be configured.
- Both HFT registration directions must match for the exact asset: native
  PDEX is asset `0`; the current swap pool's tUSDT is asset `777001`.
  Another registered token with the USDT symbol cannot stand in for `777001`.
  If a different bridged USDT is intended, a pool/configuration migration is
  needed. Do not simply change the symbol or remove the asset checks.
- On Sepolia, the registered HFT contract must point to the configured host
  and `SUBSTRATE-PDEX` peer `pall_hft`. Token decimals must agree with the
  Polkadex precision registry. USDT must expose the wrapper's `underlying()`;
  PDEX uses the registered token contract itself.
- Incoming sends require the release 394 EVM `feeOf(bytes)` and
  `feeCollector()` interfaces. A configured amount unit of zero refuses
  sends. The token and host must be unpaused.
- This testnet config explicitly uses a zero relayer incentive. The app
  treats delivery as free only if the host's `perByteFee(destination)` is
  also zero. Otherwise it requires a successful native fee quote. A quote
  failure never becomes a zero fee. Production incentive estimation and
  arbitrary host fee-token approvals are outside this testnet integration.
- Consensus clients and the relayer must actually deliver messages. Their
  operation is not established by the static registration check; verify it
  with the small transfers below.

Runtime/contract reference: the node's
[HFT pallet](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/vendor/pallet-hyper-fungible-token/src/lib.rs),
[fee configuration](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/pallets/ismp-params/src/lib.rs),
and [EVM contracts](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/contracts/evm/README.md).

## Exercise both directions

Use test tokens, a Polkadot.js-compatible wallet and an Ethereum browser
wallet on Sepolia. Keep PDEX for local swap/send fees and the one-PDEX wallet
minimum. Keep Sepolia ETH for Ethereum transactions. Choose an amount larger
than the displayed move fee and small enough to test comfortably.

1. Open Swap, then **Across networks**. Select Sepolia to Polkadex and a
   registered token. Connect both wallets. The receiving Polkadex address
   is the connected account so a later swap can spend the arrival.
2. Review amount, token fee, delivery fee, network fee and receiving address.
   For a wrapped token, approve only the required allowance. Existing
   insufficient nonzero allowances require a separately reviewed reset to
   zero. Wait for confirmation and review again before sending. No send is
   automatic after an approval.
3. Confirm the move. The sending reference must appear. Source confirmation
   must progress to **Waiting for confirmation on the receiving network**,
   not directly to received. Delivery can take around 20 minutes or longer.
4. Navigate to Activity and reload. Move history is retained in this browser.
   The latest move is rechecked by source transaction, then by destination
   receipt. Older moves have their own recheck controls. Rechecking must not
   open the wallet or send anything.
5. After **Received**, choose **Continue to swap**. Verify the fresh local
   price and fee, then separately approve the swap. If moving PDEX into a
   new wallet, reduce the swap amount to retain its minimum and fee budget.
6. Reverse direction. Select the token to move out and optionally **First
   swap**. The route must pass readiness checks before the local swap starts.
   After final confirmation, continue using the actual event proceeds, less
   the move fee and the token minimum where required. Review the destination
   and fees, then approve the separate move.
7. Verify the Sepolia destination receipt and wallet balance. Source
   `TokenSent` alone is not delivery. The flow does not accept an unrelated
   balance increase as proof.

## Failure and recovery checks

- Reject a wallet request: no source success or delivery should appear.
  Reload and check that the cancelled move remains retryable. A failure
  before requesting a signature must not leave an unknown, pending move.
- Change wallet account or Ethereum network during review: the review must
  close and the move must require a new review. Repeat during final send
  simulation: no stale signing request should open. Connecting twice should
  open only one wallet prompt; after a network switch the app must use the
  account currently selected in that network.
- Change a fee/registration between review and confirm: confirmation must
  refuse or show a fresh review. The Polkadex route must agree between the
  finalized and latest block; a newly included fee change pauses review
  until it finalizes. On-chain governance can still change fees after
  signature submission because the underlying send ABI has no fee cap.
- Disconnect after sending: retain the hash and keep the result pending.
  If the wallet response was lost before the app learned the hash, paste the
  wallet's transaction reference into the tracking field. An error after a
  submission request must stay unknown, even without a hash. Recovery checks
  sender and exact call data before accepting the source transaction.
- Let a delivery run past its requested expiry: show delayed, not refunded.
  A local clock is not a timeout proof. Automatic proof construction,
  self-delivery and refund submission are not implemented in this version.
- Stop after a local swap: its tokens stay on Polkadex. After reload, return
  to Across networks and use **Check previous swap**. The app verifies the
  finalized transaction's signer, exact call, token pair and receiving
  account before using the actual proceeds. A missing hash can be recovered
  from the wallet record. Pending or mismatched results never enable another
  swap. A freshly verified failure offers **Retry failed swap**, which
  returns to setup and still requires a new review and wallet approval.
- Navigate away during either local swap leg, then return or reload. The
  saved checkpoint must retain late hashes and prevent repeating a delivered
  inbound swap. Changing accounts must invalidate recovered proceeds.

Activity exports both local operations and move history in one network-bound
backup. Import also accepts older local-only backups. Imported delivery claims
are not trusted: source transactions and destination receipts are rechecked.
A pending move cannot be replaced by another send from this controller.

## Automated and live validation

Run `npm run check` on the machine used for testing. Tests cover amount
precision, actual runtime call encoding, fee configuration, ABI encoding,
allowance reset/exact approval, account/network changes, rejected or lost
wallet responses, receipt finalization/reorg checks, recovery, duplicate
clicks and both combined flows. The coverage gate requires 100% lines,
statements, branches and functions across all application TypeScript.

The implementation environment cannot resolve the testnet hostname
(`ENOTFOUND`) or bind local sockets. Live transfers and browser visual QA have
not been performed here. Its test run excludes only the existing
`test/chain/provider.test.ts` and `test/chain/spikes-offline.test.ts` socket
suites; they remain enabled in `npm run check` for your machine. No funds were
moved during implementation. The signed service-status client is implemented;
a production build still requires configured keys and a published signed
status file. Use `npm run dev` for this testnet check before keys are deployed.
