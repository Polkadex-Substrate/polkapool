# Choosing tokens and networks

Proposal for [#225](https://github.com/Polkadex-Substrate/polkapool/issues/225).
Decision [301](DECISIONS.md#route-selection) limits implementation to existing
journeys. The [approved Swap layout](SWAP-DESIGN.md) remains the starting point.
[Product navigation](https://github.com/Polkadex-Substrate/polkapool/issues/226)
is still open.

## Current implementation

Under **Buy or sell PDEX with your Ethereum wallet**, two choices start the two existing
guided journeys: **Buy PDEX** and **Sell PDEX** (decision 319). Each says what is paid, what
arrives and on which network. Switching starts a fresh amount. A closed choice stays visible and
says why. An active review, transfer or saved swap keeps its tracker.

In **Other Networks**, the card is called **Move tokens between networks**. From always comes
first. The arrow between the two panels switches the direction and clears the amount, and the page
says so. Each connect button sits in the panel of its own network (decision 321).
From and To show the same token for a direct transfer. With First swap
selected, From shows the token spent on Polkadex and To shows the token
transferred. Changing direction clears that choice. A pause keeps the selected pair
visible. If only the swap is paused, clear First swap to choose a direct
transfer. Incoming swaps still require a separate choice after arrival.

On the local Swap card, choosing either token sets the other token on
the configured Polkadex network. Changing direction clears the amount
and quote while keeping the exact side. The direction button offers
the same reversal. A pause keeps both selections and the amount visible.
Pool and staged swaps keep their existing token labels.

The transfer cards now pair each token with its amount. Final screen acceptance remains open.

## From the user's side

A person with tUSDT on Sepolia who wants PDEX on Polkadex should be able
to choose those two balances directly. They should see that the first step
delivers tUSDT and that a second review will set the swap price. Leaving
after delivery keeps the tUSDT in the receiving wallet.

[Decision #293](https://github.com/Polkadex-Substrate/polkapool/issues/293)
names the modes **On Polkadex** and **Other Networks**. Start with the
existing local Swap. Keep the share address `/swap` and the hash router's
current entry point. Neither the URL nor a link preview carries a wallet,
an amount, an address or a selected route. Keep the rest of the navigation
unchanged while #226 is open.

| Position | On Polkadex | Other Networks |
| --- | --- | --- |
| From | Editable amount and token on Polkadex | Editable amount, token and sending network |
| To | Quoted token and amount on Polkadex | Token, receiving network and amount for this step |
| Cost | Pool fee and network fee | Fees by step and asset, including delivery when applicable |
| Timing | Local confirmation estimate when available | Delivery estimate when available, with a separate deadline or no-deadline warning |
| Main action | Review swap | Review the first step, then the next required action |

Use the same card, field order, settings and visible warning area at both
widths. Keep exact-output swaps available. A step with no quote yet says
when the amount will be known. Never display zero for an unknown fee or
use a deadline as an arrival estimate. Keep the receiving address, wallet
requirements, protection and payout warnings visible before review.
Name the network on both selectors, even for identical ticker symbols.
Use configured names, token identities and decimals for the active build.

## Which combinations work

This table uses testnet names. Each row also requires a usable configuration,
runtime support, and the relevant build and signed status switches.

| From | To | Existing journey | Required features |
| --- | --- | --- | --- |
| PDEX on Polkadex | tUSDT on Polkadex, or the reverse | Local swap | swap |
| PDEX or tUSDT on Sepolia | Same token on Polkadex | Move in | moveIn |
| PDEX or tUSDT on Polkadex | Same token on Sepolia | Move out | moveOut |
| tUSDT on Sepolia | PDEX on Polkadex | Buy, move first then swap | moveIn, routeBuy, swap |
| PDEX on Polkadex | tUSDT on Sepolia | Sell, swap first then move | swap, routeSell, moveOut |

For the two other mixed-token journeys, preserve the existing optional
steps. An incoming PDEX transfer can offer a separate swap after delivery.
A tUSDT holder on Polkadex can review a local swap to PDEX before moving
PDEX out. Show the two steps explicitly and check the corresponding
direction, route and swap switches. Never pass these pairs to
`startRoute('buy')` or `startRoute('sell')`, which set the move asset
to USDT. Keep the single-approval sell limited to its current eligibility
checks. No automatic second step.

## Selection and changes

1. Derive the choices from asset keys and network identities. Give each
   From and To control a visible label. Show unavailable combinations
   with a readable explanation alongside the control. Include same-asset
   same-network pairs, unsupported swaps on the other network, and paused
   directions. Provide the Status link for a pause or stale answer.
2. Apply the existing checks in AppServices, the swap controller and the
   move controller. A direct move needs its own direction, even when a
   guided route is closed. A route needs every step. The picker must
   react to status changes without waiting for a new amount.
3. On a changed pair or reversal, recheck the reversed combination, clear
   stale quotes, recipient confirmations and reviews, and disregard late
   results. Never silently choose an alternative route. For a route that
   closes mid-entry, retain the person's selection, show the reason and
   stop the action. Keep tracking and recovery accessible.
4. Switching modes cannot retarget a pending request or a saved checkpoint.
   Preserve the account, direction and reference of any work in progress.
   Review and the last wallet check retain authority over balances, fees,
   identity, token registration, contract pauses and capacity.

## Acceptance checks for the implementation

- Write failing tests for each table row and optional continuation, reversal,
  missing capabilities, each closed switch, stale status, account changes,
  delayed quotes, rejection, reload and a pending submission. A refused
  choice cannot start a wallet request.
- Capture the local and cross-chain cards at 320 and 1280 pixels, with
  enlarged text on the phone. Verify keyboard selection, Escape, visible
  focus and announcement of disabled reasons with the controls.
- Check the mode names in Help, Activity, token import guidance, titles
  and share previews. Preserve existing activity records and the
  `/swap` address. Keep every user-facing string in `src/copy/en.ts`.
- Use simulated networks and wallets. Verify one tracker per journey,
  separate reviews for staged steps, the eligible single-approval path
  and the ability to resume after a partial result.

## Direct transfer comparison for review

For #225, compare the [original previews](https://github.com/Polkadex-Substrate/polkapool/actions/runs/49016511065/artifacts/16635176085)
with the running forms. Use
`npm run test:e2e -- e2e/transferCardProposal.spec.ts --reporter=html`
and open **Direct transfer card**. Each direction has a working form at
1280px, 320px and 320px with doubled text. Incoming cases also include
the local Swap reference. The tests use simulated networks.

The sending panel pairs the amount with the spending token. The receiving
panel leaves the amount unknown until review. For a direct transfer, the
move review shows what will arrive. Token permission alone sends nothing.
For a staged swap, the move review follows a confirmed swap. For a sale
with one approval, the sale review states the minimum that will arrive.
The move fee uses the selected
token. Delivery and network fees use the sending network's currency.
The tracker’s usual delivery time and the warning about transfers with
no deadline are separate. A delay can exceed the estimate.

An empty direct move asks for an amount. The two numbered
steps end at delivery. The introduction explains the optional swap.
Recipient and wallet choices remain visible where applicable.
Final screenshot approval, device tests and screen reader checks remain open.

### Connected outgoing comparison

Run `npm run test:e2e -- e2e/connectedTransferProposal.spec.ts --reporter=html`.
Open **Connected transfer card** to see the running form at 1280px, 320px and 320px with doubled text. Both examples use a
simulated Polkadex wallet, 12.50 tUSDT and a synthetic Sepolia recipient.
Neither example opens a review or requests a signature.

- A direct transfer keeps tUSDT on both sides. Review move is the next
  action. The move fee is in tUSDT.
- With First swap selected, the local swap spends tUSDT and the transfer
  sends PDEX. **Set up a swap** comes first. The two reviews have separate
  fees. The move fee is in PDEX. Only confirmed proceeds can fund the
  later transfer.

Both examples leave unquoted amounts unknown. The delivery estimate is
for the transfer alone. The one-approval sale has its own component tests.
