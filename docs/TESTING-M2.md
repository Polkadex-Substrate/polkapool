# Manual test checklist: Swap on testnet (M2)

For a tester with the polkadot.js browser extension, on a Mac, against the
Polkadex testnet. Every step says what you should see. Tick each box; for
anything that differs, copy the "Copy details" text from Activity (or the
browser console line that starts with `[polkapool]`) into your report.

Nothing here uses real funds. Testnet tokens have no value.

## 0. Before you start

You need:

- Node 22.12 or newer within Node 22 (`node --version`), npm 10.9.
- The polkadot.js extension in Chrome, Brave or Firefox, with two accounts:
  **A** (main) and **B** (only for test 6). In the extension, set each account
  to "Allow use on any chain" (or to the Polkadex testnet).
- On account A: about 600 PDEX and 2 tUSDT on the testnet (test 7 reviews
  a 500 PDEX swap; with less, skip test 7). Account B: at least 50 PDEX.
  (tUSDT is testnet token id 777001.)
- Your account A address in Polkadex form (starts with `es`). The app shows
  it after you connect; the extension may show another form of the same
  account, which is fine.

Run these on your Mac, in Terminal, one block at a time:

```
cd ~/Projects/Polkadex/polkapool
npm ci --ignore-scripts
npm test
```

All tests should pass. Then build the exact swap the app would build for
account A, without any key (replace the address with yours):

```
node --experimental-strip-types scripts/spikes/swap-dry-run.mjs esYOURADDRESSHERE
```

- [ ] It prints `runtime API vs local recompute: MATCH`, the call data, a
      network fee near 0.0194 PDEX, and `pre-flight: the app would open the
      wallet`. It ends with `OK`. The dry-run line may say the node does not
      allow `system_dryRun`, or `BadProof`; both are expected without a key.

Then start the app (development mode: the service status file is signed only
from M7 on, so a production build keeps new swaps off by design):

```
npm run dev
```

Open http://localhost:5173 in the browser with the extension.

## 1. First look

- [ ] A slim amber line at the top says "Test network: tokens have no value."
      (its X hides it for this visit); the top bar shows a "Test network" pill.
- [ ] Swap shows "The app is connecting to Polkadex." for a moment, then the form.
- [ ] Status says "Connected to wss://polkadex-testnet.polkadex.ee." and
      "Prices are checked against one network connection only."
- [ ] On Swap, open "See details" before entering an amount, or open the
      rate row once a quote appears. Check for "We checked with just one
      network connection." The testnet has one RPC endpoint.

## 2. Connect the wallet

- [ ] With an empty amount, check that Swap is disabled and shows "Type an amount".
      After entering a valid amount, click "Connect your Polkadex wallet" on Swap or "Connect wallet"
      in the top bar. Choose "Connect polkadot.js" from the menu.
- [ ] The extension asks to allow "Polkapool". Allow it.
- [ ] The top bar shows an account chip with a short address starting with `es`.
      Click it: the menu lists your accounts (name and full address, the chosen
      one ticked) and Disconnect. Escape closes it.
- [ ] "In your wallet:" shows your PDEX balance (not 0 and not blank while it loads).
- [ ] Reload the page: the same account is selected again without a prompt.
- [ ] Disconnect from the chip's menu, reload: no account is selected until you connect again.

## 3. Small swap, PDEX to tUSDT (exact in)

1. With the amount empty, check that Swap is disabled and "Enter an
   amount" is shown. Type `1` in "You pay".
2. [ ] "You receive" fills with a tUSDT amount within a second or two, tagged
   "About this much" (briefly "Checking now" when a new block arrives). Check the
   minimum you will receive and the network fee above the rate row. Open
   that row to check the price change, price protection and pool fee.
3. Click "Review swap".
4. [ ] The review shows 1 PDEX under "You pay" and X tUSDT under "You
   get about". Check that "You receive at least" shows Y tUSDT (X minus
   0.5%, rounded up). "Price protection for this step" should show 0.5%.
   Check the price change from your trade, the 0.3% pool fee (0.003 PDEX),
   the Polkadex network fee (about 0.0194 PDEX) and the PDEX left after.
   Check the connected wallet name and short address under "Arrives in".
5. [ ] Open "See details" and check that the full call name
   `assetConversion.swapExactTokensForTokens` fits. Check that the exact
   data for this call starts with `0x2e03`.
6. Click "Confirm swap".
7. [ ] The extension opens. The call it shows is
   `assetConversion.swapExactTokensForTokens` with the same amounts.
   Approve it.
8. [ ] The tracker says "Waiting for your wallet", then "Sent", then
   "Confirmed" (with "Waiting for the final confirmation."), then "Done";
   the four steps above it advance with it. On testnet the network record id
   is shown with a Copy button (no explorer link while its URL is not set).
9. [ ] It says "You received Z tUSDT." where Z is at least Y, and "You paid
   1 PDEX." These numbers come from the network's event, not the estimate.
10. [ ] A support code is shown (starts with `0x`, 10 characters).
11. [ ] Activity lists "PDEX to tUSDT", "Done", "Paid 1 PDEX, received Z tUSDT".

## 4. Small swap, tUSDT to PDEX, both modes

1. Click "Swap again", then the round arrows button between the two amounts
   ("Switch which token you pay").
2. [ ] The amount box is now "You pay tUSDT" and is empty.
3. Type `0.1`, review, approve. [ ] Same tracker and result as test 3, in
   the other direction. The network fee is still paid in PDEX.
4. Type `0.5` in "You receive" (PDEX): typing there means receive exactly;
   "You pay" fills with the estimate. Review.
5. [ ] The review says "You pay about" and "You pay at most" (0.5% above the
   estimate, rounded down). Approve. [ ] "You received 0.5 PDEX." exactly.

## 5. The 1 PDEX minimum (the wallet must keep 1 PDEX)

1. Direction PDEX to tUSDT, type in "You pay". Click "Max".
2. [ ] The box fills with your balance minus 1 PDEX minus 1.2 times the fee
   (for 1,000 PDEX: 998.9767104). Review opens normally.
3. Close the review (Back or Escape). Type your full balance.
4. [ ] For an account with no lock above the wallet minimum, the form says
   "Not enough PDEX for this amount plus fees." The next line explains that
   1 PDEX stays in the wallet and gives the maximum after the network fee.
   Compare it with the Max figure rounded down to six decimal places. Review is disabled.
   [ ] Wait 30 seconds while new blocks arrive. The message and the grey
   "Not enough PDEX" button stay. The button never turns into "Review swap" (#329).
5. Optional, with an account that has between 0.5 and 1 PDEX and some tUSDT:
   direction tUSDT to PDEX, any amount. [ ] "Your wallet needs N PDEX more to
   pay the network fee. We allow F PDEX in case the fee goes up. 1 PDEX must stay in your wallet." (never
   "not enough for the fee" when the fee is not the problem).
6. Optional: open "Set a limit" (Set a limit for price protection),
   tick "Allow my wallet to go below 1 PDEX" under "PDEX to keep in your wallet".
   [ ] The note says the remaining PDEX below 1 PDEX is removed by the
   network. Do not approve unless you mean to empty account A.

## 6. Price protection exceeded (needs account B in a second browser profile)

Set up a second browser profile (or a second browser) with the extension and
account B, and open http://localhost:5173 there too.

1. In profile 1 (account A): PDEX to tUSDT, choose price protection 0.1% (gear),
   type `5`, review, click "Confirm swap". The extension opens. **Do not approve yet.**
2. In profile 2 (account B): PDEX to tUSDT, type `20`. Review, approve and
   wait for "Confirmed". (This moves the pool price by about 2%, far more
   than A's 0.1%.)
3. Back in profile 1, approve the waiting request.
4. [ ] The tracker ends with "The price moved more than your price
   protection. Nothing was swapped." and "You paid only the network fee of
   about F PDEX." Your tUSDT did not change; your PDEX went down by the fee only.
5. [ ] Activity shows the item as failed with the same words, and "Copy
   details" includes the error code `assetConversion.ProvidedMinimumNotSufficientForSwap`.

Variant (the app catching it before the wallet): in profile 1 review a swap
but do not click Swap; in profile 2 swap `20` PDEX again; then click Swap in
profile 1. [ ] The review re-opens with "The price changed. Review again."
and nothing is sent until you click Swap again.

Note: for about a minute after a large swap the app compares prices with the
last confirmed state of the pool. It may ask for one more look ("The price
moved x% in the last few seconds. Check the price again.") or, after a move of 5% or
more, say "The price is moving too fast to swap now." That is the price guard
working; try again a minute later.

## 7. Large trade warnings

1. Type `150` PDEX (the testnet pool is small; this is about a 6% price
   change). Review.
2. [ ] "This trade changes the price by X%. Check the amount." with a box to
   tick; "Confirm swap" stays off until it is ticked. Back out.
3. Type `500` PDEX (about 18%). [ ] The Swap button turns red and reads
   "Price change too high". Click it to review.
4. [ ] The button reads "Swap despite the price change". It stays off until
   you tick the box and type the exact amount again. Back out (do not approve).

## 8. Cancel, reload, export

1. Start any small swap and click Reject (Cancel) in the extension.
2. [ ] "The approval was cancelled. Nothing was sent." in a neutral colour. Activity
   shows it as cancelled.
3. Start a small swap, approve, and reload the page right after "Sent".
4. [ ] Activity shows the swap; within a few seconds it is updated from the
   network to "Done" (or press "Check on the network").
5. [ ] Activity "Export" downloads a JSON file. "Import" of the same file
   says "Added 0. Skipped 0." (nothing duplicated).

## 9. Keyboard, phone width, dark mode

- [ ] With the keyboard only (Tab, Space, Enter, Escape) you can connect,
      type, review, approve and close the review. Focus is always visible.
- [ ] On a wide window, open Other Networks, press Shift+Tab until "Skip to main
      content" shows at the top left, then press Enter. The two mode buttons at the
      top are fully in view, not under the top bar (#331).
- [ ] At 1280 x 800 and at 768 x 800, scroll Other Networks to the bottom and
      press Shift+Tab up through it. Each control that takes focus is fully in
      view below the top bar, never under it (#333).
- [ ] Narrow the window to phone width (or use the browser's device mode at
      390 x 844): nothing is cut off, no sideways scrolling, buttons are easy
      to hit; the review opens from the bottom.
- [ ] Switch the Mac between light and dark mode: the app stays dark and readable.

## What to report

For each unticked box: the step, what you saw, a screenshot, and the "Copy
details" text from Activity if a swap was involved. Never send your secret
phrase to anyone; support never asks for it.
