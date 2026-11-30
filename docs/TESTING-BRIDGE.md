# Hyperbridge swaps on testnet

The Swap screen now offers **On Polkadex** and **Across networks**. The latter
supports Sepolia to Polkadex followed by a separately reviewed local swap,
and a local swap followed by moving its finalized, actual proceeds to Sepolia.
Moving the same asset without swapping is also supported. There is no server
custody, automatic second signature or atomic cross-chain swap promise.

## Start and check readiness

Run from the repository root (the `polkapool` checkout):

```sh
node --version
npm ci --ignore-scripts
npm run diagnose
npm run diagnose:bridge
npm run dev
```

Use Node 22.12 or newer within Node 22 (on macOS with Homebrew, put
`node@22` first on `PATH` if another version is the default). `diagnose:bridge` is read-only and uses
the same Polkadex environment override as the development app. It reports
each asset independently and exits nonzero if either route is unavailable.
An unavailable USDT route does not prevent a ready PDEX route from being used.

The configured Polkadex URL remains `wss://polkadex-testnet.polkadex.ee`.
The public Sepolia RPC and host are in `src/config/bridge.ts`; the host is
also listed in `src/config/contracts.ts`. No keyed RPC or indexer is required.
The Sepolia host was taken from the exchange frontend's testnet configuration;
the app checks each registered HFT contract's `host()` against it before use.

## Runtime 394 readiness check (run this first)

Testnet moved to runtime 394 on 2026-11-08. The app keeps its capability
gate: **Across networks** opens only when the live metadata has the HFT send
call and the `IsmpParams` `BridgeFees`, `FeeCollector` and `Coprocessor`
storages, and each route still checks its registration both ways. Before
anyone tests a transfer, run the read-only check from the repository root:

```sh
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs --write
```

It needs no wallet and no secret, and sends nothing. It prints the spec
version; whether `Ismp`, `IsmpParams` (with the `BridgeFees` entries and the
`FeeCollector` value), `HyperFungibleToken` and `TokenGateway` are present;
the HFT registrations for Sepolia and so which local asset an arrival of the
tUSDT contract mints (it must be `777001`, the pool asset; on 393 it was `6`);
the `send` call signature (recipient and timeout types); and READY or NOT
READY. It exits 0 only when the gate would open, both PDEX and the pool
USDT are registered both ways and both have a bridge fee set. The second line also writes
`test/fixtures/metadata-394.json` (named after the spec the chain runs);
commit that file, then replace the hand-written `TokenSent` fixture as
described below. Send the full output to the CTO team before the bridge is
tested for real.

The first run on 2026-11-09 printed "registered but does not map back; NOT
READY" for both tokens. That was the check misreading storage, not the
chain: it read each stored value as plain hex, so the contract kept its SCALE
length byte (`0x50`, 20 bytes) and the asset ids and fees were read the wrong
way round. It now decodes values from SCALE bytes; on the same live values
it says READY (tests use them, `test/fixtures/storage-394.json`). The app
itself reads storage through polkadot.js and never had this fault (tested
against the 394 metadata and these values).

Chain team notes for 394 (2026-11-08): tUSDT is asset `777001` with 6
decimals. The runtime does not yet check the Ethereum address length, so the
app refuses any recipient that is not exactly 20 bytes (0x and 40 hex
characters) before a review, and again at the call it encodes. Sends use
timeout 0 (no deadline, see below). Some chain swap fixes come later, so very
large amounts and pool creation may change a little; the app's limits stay as
they are (DECISIONS 190). The [Polkadex testnet faucet](TESTNET-FAUCET.md) supplies PDEX and pool tUSDT. The testnet swap includes a claim form when the updated app is deployed.

## Live testnet run sheet (runtime 394)

What the live testnet holds on 2026-11-09 (the CEO's readiness run): spec
394, transaction version 3, genesis matching the app. Bridge fees
(`IsmpParams.BridgeFees`, to Sepolia `11155111`): tUSDT `777001` is
1,000,000 base units, which is **1 tUSDT** at 6 decimals; PDEX `0` is
6,000,000,000,000, which is **6 PDEX** at 12 decimals. Fee collector
`esnDPLH736mkWfgPXdvz5tpb5Vqs2prstqMBbPY6FnCNFDAgR`. Decimals: tUSDT 6 on
both sides; PDEX 12 on Polkadex and 18 on Sepolia. PDEX moves are already
offered in the app (the token list has PDEX and tUSDT); this run uses tUSDT
only.

What the 1 tUSDT fee means: it is the Polkadex side's fee for moving tUSDT
out, set by governance and read live at every review. The app shows it as
"Move fee", adds it to the amount ("Total tokens spent") and requires your
tUSDT balance to cover amount + 1 tUSDT + the token minimum, plus PDEX for
the network fee. It assumes the chain takes the fee on top of the amount;
this run is where that is confirmed. If the connected account is the fee
collector, the fee shows as 0. Moving in, the fee is the Sepolia contract's
own `feeOf`, shown in that review.

Timeout 0: testnet sends carry timeout 0, which in Hyperbridge means no
deadline. A transfer cannot expire, is never refunded by timeout, and the
review says "None. This transfer cannot expire". If it is never delivered it
stays waiting; nothing comes back on its own.

Before you start, on your Mac, from the polkapool checkout:

```sh
git log -1 --oneline
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs
npm run dev
```

The check must end with READY and print "Bridge fee for USDT (pool asset)
777001: 1 tUSDT" and "Bridge fee for PDEX (native) 0: 6 PDEX". Stop if it
says NOT READY and send the output to the CTO team.

You need: a Polkadex testnet account with at least 3 tUSDT and some PDEX (3
PDEX covers the one-PDEX minimum and network fees), and an Ethereum wallet on
Sepolia with a little Sepolia ETH for the return leg.

1. Polkadex to Sepolia, 1 tUSDT. Open the app, Swap, **Across networks**.
   Direction "Polkadex testnet to Ethereum Sepolia", token tUSDT, amount 1,
   receiving address your Sepolia wallet (connect it, or type it and tick
   "This is my address on Sepolia"). Review must show: Move fee 1 tUSDT,
   Total tokens spent 2 tUSDT, Tokens received after delivery 1 tUSDT,
   Delivery window "None. This transfer cannot expire", Token gateway
   contract `0x48224cdca08dbeb1b388ad1d408584c23e33db3b`. Approve once in
   the Polkadex wallet.
2. Expect "Sent. Waiting for confirmation on the receiving network" with a
   Sending reference and, once finalized, a Delivery reference. Delivery
   can take 20 minutes or longer. Your Polkadex tUSDT should drop by 2 (1
   moved, 1 fee); write down the before and after balances.
3. Find it on Polkadex. There is no testnet explorer of our own
   (explorer.polkadex.ee is mainnet only). Open Polkadot.js Apps on the
   testnet,
   https://polkadot.js.org/apps/?rpc=wss%3A%2F%2Fpolkadex-testnet.polkadex.ee#/explorer
   and search the block that included the Sending reference (Activity shows
   it); the extrinsic is `hyperFungibleToken.send` with a
   `hyperFungibleToken.TokenSent` event (from, to, amount, dest,
   commitment; the commitment is the Delivery reference) and a
   `hyperFungibleToken.BridgeFeePaid` event whose fee must be 1000000 for
   asset 777001, paid to the collector above.
4. Find it on Sepolia. On https://sepolia.etherscan.io open your receiving
   address, tab Token transfers: 1 tUSDT from contract
   `0x48224cdca08dbeb1b388ad1d408584c23e33db3b` once delivered. The app
   shows "Received" only after the destination receipt, never from the
   balance alone.
5. Sepolia to Polkadex, 0.5 tUSDT. Direction "Ethereum Sepolia to Polkadex
   testnet", token tUSDT, amount 0.5, receiving address your connected
   Polkadex account. If the review asks for a token permission first,
   approve that, wait, and review again; then send. The review shows the
   Sepolia contract's move fee and the delivery fee in ETH.
6. Find it on Sepolia: the Ethereum transaction hash the app shows opens on
   https://sepolia.etherscan.io (Status Success, To the tUSDT contract).
   Then on Polkadex, once delivered: Polkadot.js Apps (link above),
   Network, Explorer, recent events, `hyperFungibleToken.TokenReceived`
   with your account as beneficiary; your tUSDT (asset 777001, never
   another asset) rises by what the review said you receive.
7. Send the CTO team: the check output, both reviews (screenshots), the four
   references, the balances before and after on both sides, and the time
   each leg took. Report at once if a fee other than 1 tUSDT was taken, if
   it was taken out of the amount rather than on top (Sepolia receives less
   than 1 tUSDT), or if an arrival credited any asset other than 777001.

If a leg has not arrived after a day: do not send again. Copy the support
code from Activity and send it with the references.

## Deployment requirements

- The configured Polkadex genesis must match. The app checks capabilities,
  rather than assuming a release name proves what is deployed.
- The release 394 `IsmpParams.BridgeFees` and `FeeCollector` interfaces must
  exist, with a fee entry and collector configured. Zero is allowed; missing
  entries are not treated as zero. A coprocessor must be configured.
  The app checks these storages in the live metadata. While they are absent
  (testnet spec 393 has only `Coprocessor`), **Across networks** is disabled
  with the note "Coming with the next network upgrade", and the controller
  refuses any review or route check before a wallet opens.
- Both HFT registration directions must match for the exact asset: native
  PDEX is asset `0`; the current swap pool's tUSDT is asset `777001`.
  Another registered token with the USDT symbol cannot stand in for `777001`.
  If a different bridged USDT is intended, a pool/configuration migration is
  needed. Do not simply change the symbol or remove the asset checks.
- Chain-side prerequisite for USDT moves (no app change): testnet's bridged
  USDT is registered as asset `6`, while the pool uses `777001`. One of these
  must happen on chain first: register `777001` with the HFT pallet
  (`register_token` for `777001` and its Sepolia contract, both directions),
  or recreate the PDEX/USDT pool on asset `6` and point the network config at
  it. Until then the USDT route fails its registration check and only PDEX
  moves are available. Done on 394: the live registry maps `777001` to
  Sepolia contract `0x48224cdca08dbeb1b388ad1d408584c23e33db3b` and back,
  and PDEX `0` to `0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9` and back.
- The registered Sepolia token contracts are also pinned in
  `src/config/bridge.ts` (`tokens`). A route whose registry entry is any
  other contract is refused even if it maps back, so a re-registration on
  chain needs a config change and a release (DECISIONS 191).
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
- Before `sellAsOneApproval` is turned on for any network (it is off by
  default everywhere, DECISIONS 104): on that network's release 394 runtime,
  read where `IsmpParams.BridgeFees` is taken from on a
  `hyperFungibleToken.send`: which asset (the moved token or PDEX), from
  whom, and whether it is taken on top of `amount` or out of `amount`. The
  app assumes a flat fee in the moved token, taken from the sender on top of
  `amount`; the vendored spec 393 pallet charges no token fee at all, so
  nothing in this repo proves the assumption. If the fee is taken out of
  `amount`, "Arrives at least" on the sell review overstates by the fee; if
  it is taken in PDEX, the PDEX budget is short. Also replace the
  hand-written `TokenSent` fixture in `test/chain/sellBatch.test.ts` with
  one decoded from the real 394 metadata (field order `from, to, amount,
  dest, commitment`), and only then set the flag for that network.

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
   price and fee, then separately approve the swap. The prefilled amount is
   only the spendable part of the arrival: the wallet minimum and, for PDEX,
   the buffered swap fee estimate stay in the wallet.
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
- Delivery deadline. Testnet sends use timeout 0 (`timeoutSeconds` 0 in
  `src/config/bridge.ts`, chain team note of 2026-11-08 for runtime 394). In
  Hyperbridge 0 means no timeout: the transfer cannot expire and is never
  refunded by timeout. Check: the review shows "Delivery window: None. This
  transfer cannot expire" and says it is not returned automatically if never
  delivered. A move left waiting (stop the relayer, or check one that is slow)
  stays "Sent. Waiting for confirmation on the receiving network" with the
  no-deadline note, the support code and a link to Help, "A transfer has not
  arrived: what to do", however long it waits. It never shows expired,
  delayed-then-expired, or refunded, and no refund path is offered. The
  Ethereum call carries timeout 0 too (moves in). Each record keeps the window
  it was reviewed with, so a saved 0 stays "no timeout" after a reload, an
  export and import, and in Activity.
- A record saved with a positive window (a network configured with 1 to 24
  hours; 0 is refused on mainnet until decided, or an older record) shows
  delayed after one hour. Once its saved reviewed window has elapsed since the
  request was started, it shows a clock-based estimate and links to Help,
  "Transfer expired: how to recover". Changing the setting does not alter
  existing recorded windows. Older records without a saved window show that
  it is unknown, without using today's setting. Neither a device clock nor a
  saved duration proves expiry or a refund. Tracking continues and can still
  confirm delivery. Automatic proof construction and refund submission are
  not implemented in this version; use the manual route below. See
  [M19 validation](TESTING-M19.md).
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

## Manual recovery of an expired transfer

Not possible on testnet: its sends use timeout 0, so a transfer cannot
expire and there is no timeout to prove. A testnet transfer that is never
delivered stays in flight; take its transfer reference, delivery reference
and support code from Activity to the chain team, who check the relayer and
the destination's consensus client. What follows applies only to a network
configured with a delivery window (none today; the mainnet window is a
decision still to make, DECISIONS 187).

The sending side has already taken the tokens (escrowed for PDEX, burnt or
escrowed for a wrapped token) when the source transaction succeeds. If the
destination never records the request before its timeout, nothing returns
them automatically. Recovery is a timeout message submitted to the sending
chain with a proof that the destination did not receive the request.

1. Confirm expiry, do not guess it. From Activity, take the source
   transaction reference and the delivery reference (the request
   commitment). On the destination, check that no receipt exists for that
   commitment (Polkadex: the `RequestReceipts` entry in the ISMP child trie;
   Sepolia: the host's request receipt for the commitment). Check that the
   destination's finalized state, as known to the sending chain, has a
   timestamp past the request's timeout.
2. Polkadex to Sepolia (outbound): submit a post-request timeout to the
   Polkadex `ismp` pallet (`handle_unsigned` with a `Timeout` message for the
   request) carrying a non-membership proof of the request receipt in
   Sepolia state at a height past the timeout. On success the HFT pallet's
   `on_timeout` returns the amount to the original sender and emits
   `hyperFungibleToken.TokenRefunded`.
3. Sepolia to Polkadex (inbound): call the host handler's
   `handlePostRequestTimeouts` on Sepolia with the request and a
   non-membership proof from Polkadex state past the timeout. The HFT token
   contract's timeout callback returns the tokens to the sender.
4. The Hyperbridge SDK and relayer tooling can build these proofs and
   messages; use the version that matches the deployed ISMP release. Verify
   the procedure with a deliberately expired small testnet transfer before
   relying on it, and record the exact commands here once verified.
5. The token fee and delivery fee are not part of the returned amount unless
   the release says otherwise. Confirm on testnet.

Users see the same guidance, without technical detail, in Help: they keep
the reference, do not send again and contact support.

Activity exports both local operations and move history in one network-bound
backup. Import also accepts older local-only backups. Imported delivery claims
are not trusted: source transactions and destination receipts are rechecked.
A pending move cannot be replaced by another send from this controller.

## Routes, one-approval sell and move pre-flights (M5)

All of this stays behind the move capability: on spec 393 the route buttons
are disabled with the same "Coming with the next network upgrade" note.

- **Named routes.** The Swap screen shows "Buy PDEX with USDT on Ethereum" and
  "Sell PDEX for USDT on Ethereum" (flags `routeBuy`, `routeSell`). Each runs
  the staged journey above with one tracker listing its two legs (Now, Next,
  Done, Did not complete). Reload during either leg: the move resumes from its
  record and the swap from its checkpoint, as before.
- **Sell as one approval** (flag `sellAsOneApproval`, off on every network
  until the release 394 fee check in Deployment requirements). Needs
  the flag, `routeSell`, `utility` and `hyperFungibleToken` in the runtime and
  release 394. Check: the review shows PDEX sold, what arrives on Sepolia, what
  stays as USDT at the current price, the price protection and the fees; one
  wallet request decodes as `utility.batchAll` of
  `assetConversion.swapExactTokensForTokens` then `hyperFungibleToken.send`.
  After finality the tracker shows the exact leftover from `SwapExecuted`
  minus the amount sent minus the move fee, with "Move it too" (after
  delivery) and "Swap it back"; each opens a fresh review. A failed batch
  shows nothing sold or moved. With the flag off, the two-approval path runs.
- **Advisory caps.** `advisoryCaps` in `src/config/bridge.ts` (Polkadex base
  units, per direction and token, null = none). Testnet: 10,000 tUSDT both
  ways, no PDEX cap. Try 10,001 tUSDT: refused before any wallet with the limit
  named; the review states the limit.
- **Rounding down.** A move out whose amount has more decimals than the token
  has on Sepolia is rounded down; the review shows the rounded amount and what
  was typed. An amount that would arrive as zero is refused with the smallest
  amount. (tUSDT has 6 decimals on both sides, so this only shows for tokens
  with more decimals on Polkadex.)
- **Issuer block list.** `blockListCheck` marks tokens whose Ethereum contract
  has `isBlackListed(address)`. Testnet marks none, so the review says "Not
  checked". A marked token refuses a listed recipient, a listed sender (moving
  in) or a listed token contract, and refuses when the answer cannot be read.
- **Pasted Polkadex address (J7).** With no Polkadex wallet connected, moving
  in offers "Or paste your Polkadex address". Only prefix 88 addresses with a
  valid checksum are accepted, and the review needs "This is my Polkadex
  address" ticked before the Ethereum wallet opens.
- **Typed Ethereum address (J2 step 3).** Moving out (and the one-approval
  sell) to the connected Ethereum wallet shows "Address: Your connected
  wallet" and no tick. Type another address, or type one with no Ethereum
  wallet connected: the review shows "Typed or pasted address, not a
  connected wallet" and the approve button stays disabled until "This is my
  address on Sepolia" is ticked. Change the address or switch the wallet
  account: the tick is gone. Reload: the receiving address field is empty.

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
