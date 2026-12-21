# Manual test checklist: Pool on testnet (M3)

For a tester with the polkadot.js browser extension, on a Mac, against the
Polkadex testnet. It follows `docs/TESTING-M2.md` (same setup, same
reporting): every step says what you should see; for anything that differs,
copy the "Copy details" text from Activity into your report.

Nothing here uses real funds. Testnet tokens have no value. The testnet
PDEX/tUSDT pool is small (about 2,227 PDEX and 399 tUSDT at seeding), so use
small amounts: every deposit and withdrawal moves the pool for the other
testers.

## 0. Before you start

You need:

- Everything from `docs/TESTING-M2.md` section 0.
- On account A: at least 20 PDEX and 2 tUSDT.
- Your account A address in Polkadex form (starts with `es`).

Run these on your Mac, in Terminal, one block at a time:

```
cd ~/Projects/Polkadex/polkapool
npm ci --ignore-scripts
npm test
```

All tests should pass. Then build the exact pool calls the app would build
for account A, without any key (replace the address with yours):

```
node --experimental-strip-types scripts/spikes/pool-dry-run.mjs esYOURADDRESSHERE
```

- [ ] It prints the pool at one block (both reserves, total pool shares,
      token 256008), the pool price both ways and your pool shares.
- [ ] DEPOSIT 1 tUSDT: the `add_liquidity(...)` arguments in this order:
      Native, the tUSDT token, amount1_desired (PDEX), amount2_desired
      (tUSDT), amount1_min, amount2_min, mint_to (your address); the
      expected pool shares and share after; call data starting `0x2e01`;
      a network fee (paymentInfo); `pre-flight: the app would open the
      wallet`.
- [ ] WITHDRAW: with no pool shares yet it says "(illustration ...)" and the
      pre-flight says the app would NOT open the wallet ("This wallet has no
      pool shares to withdraw."). Its call data starts `0x2e02` and the
      `remove_liquidity(...)` arguments are Native, the tUSDT token,
      lp_token_burn, amount1_min_receive, amount2_min_receive, withdraw_to.
- [ ] It ends with `OK`. Dry-run lines may say the node does not allow
      `system_dryRun`, or `BadProof`; both are expected without a key.

Options: `--pdex 5` deposits 5 PDEX instead (tUSDT follows the pool price),
`--percent 100` or `--shares 2363` chooses the withdrawal, `--protection 100`
sets 1%.

Then start the app (development mode; see TESTING-M2 for why):

```
npm run dev
```

Open http://localhost:5173/#/pool in the browser with the extension.

## 1. The pool card

- [ ] Title "Pool", under it "The PDEX/USDT pool".
- [ ] Open "Pool details". "In the pool" shows both reserves (PDEX and
      tUSDT). "Pool price" shows
      1 PDEX = x tUSDT with 1 tUSDT = y PDEX under it, "Total pool shares"
      a whole number, "Pool fee" says "0.3% of every swap, kept in the pool".
- [ ] In "Selling PDEX", check the three sale sizes in order. The average
      price per PDEX is about 1%, 2% and 5% below the current pool price.
      Check that the text excludes the pool fee from these drops and that
      the separate fee line still shows 0.3%.
- [ ] At 320px with doubled text, check that each reserve, rate, share count
      and sale amount stays on one line. For longer numbers, check that you
      can reach all digits by keyboard and by touch. With a screen reader,
      check that each sale size is read with its own price drop.
- [ ] While the page connects nothing reads 0: it says "not known yet" or
      shows the connecting line.
- [ ] Cross-check the reserves with the dry-run output above (they move only
      when someone swaps or changes the pool).
- [ ] Under "Pool details", "What you hold" says "Connect a wallet to see your pool shares." Connect
      account A: it says "This wallet holds no pool shares yet." (or your
      shares, share and what they are worth now). Check the value note
      explains that some funds must stay in the pool. At 320px with doubled
      text, check that each number stays on one line and that you can scroll
      long numbers with the keyboard and by touch.
- [ ] Check for "We checked with just one network connection." under
      "Pool details" before connecting a wallet and above the main action
      after connecting. The testnet has one RPC endpoint.

### Simulated pool availability

- [ ] In `e2e/poolAvailability.spec.ts`, check the connected view with
      reserves but no pool shares in supply. "What you hold", Add and
      Withdraw should agree that the pool is empty. The form should explain
      that the first deposit sets the price and the app cannot make it.
- [ ] When the simulated network returns no pair, check for the missing
      pool message. Both states must block review. When the pool returns,
      check that a funded wallet with no shares can review a deposit but
      cannot withdraw. Check at desktop width and 320 px with doubled text.

## 2. Disclosures

- [ ] Read "Pool risk" under the deposit fields. Check that adding both
      tokens uses the current price. A price change can leave you with more
      of one token and less of the other. Look for both warnings. Your share
      may be worth less than if you kept both tokens, and you may get back
      less value than you put in.
- [ ] Below it, check for "Each swap pays a pool fee of 0.3%." The fee stays
      in the pool and adds to each share. The total depends on swap volume.
      The note must not promise a gain.
- [ ] Help has "What happens to my pool share when the price moves?" with a
      plain answer.
- [ ] Nowhere on Pool, its review, tracker or Activity: "liquidity pool", "LP
      token", "liquidity provider", "impermanent loss", "slippage", "mint",
      "burn", "sign", "block", "finalized".

## 3. Add, typed in tUSDT

1. "Add liquidity" is disabled with the hint "Type an amount." Type
   `1` in the tUSDT field ("You add tUSDT").
2. [ ] The PDEX field fills at once with the amount at the pool price, tagged
      "At the pool price". Check "You get about N pool shares." Before
      connecting, the percentage describes those new shares only. Once
      connected, it includes your existing shares once known. Compare with
      the review. If the new wallet's shares cannot be read after a switch,
      the card names just the new shares and the review says "not known yet".
      For a positive share below 0.01%, both say "less than 0.01% of the pool".
3. [ ] The PDEX figure matches the dry run's amount1_desired for `--usdt 1`
      at the same pool state (within one more swap by someone else).
4. Click "Review what you add".
5. [ ] The sheet "Check your pool deposit" shows both amounts under
      "You add about", the pool shares under "You get about", your share of
      the pool after, and 0.5% price protection. Check "At least added" (both
      tokens, each about 0.5% below) and "At most added". The note explains
      that each token has its own minimum. If either amount falls short at
      inclusion, nothing is added. Check the network fee, its note, the connected wallet
      under "Pool shares go to" and the warning about changes in value.
6. [ ] "See details" shows `assetConversion.addLiquidity` and call data starting
      `0x2e01`.
7. Click "Add funds", approve in the extension.
8. [ ] The tracker "Your deposit to the pool": Approve in your wallet, Sending to the network, Included,
      Final confirmation; then "You added a PDEX and b tUSDT.", "You received
      N pool shares." and "You now hold x% of the pool." (from the network's
      own event and a read of the block that included it).
9. [ ] "What you hold" above now shows your pool shares, share and what they
      are worth now, without a reload.
10. [ ] Activity lists "Added to the PDEX/USDT pool" with "Added a PDEX and b
       tUSDT, received N pool shares" and a support code; "Copy details"
       includes Kind poolAdd and the base-unit amounts.

## 4. Add, typed in PDEX; Max; not enough

- [ ] Type `5` in the PDEX field: the tUSDT field fills. Edit the tUSDT field:
      now the PDEX field follows instead (the field you typed last leads).
- [ ] Click Max on the tUSDT field: it fills the largest amount both your
      balances cover (1 PDEX always stays in the wallet, plus the network
      fee); "Review what you add" is enabled.
- [ ] With enough PDEX, type more than your tUSDT balance. Check that "Not
      enough tUSDT" is disabled. Look for "Not enough tUSDT for this deposit.",
      the most you can add, the tUSDT minimum to keep and the fee in PDEX.
- [ ] With enough tUSDT, type more than your PDEX balance. Look for "Not
      enough PDEX", the most you can add, the wallet minimum of 1 PDEX,
      the network fee in PDEX and the warning about staked or locked PDEX.
- [ ] Wait 30 seconds while new blocks arrive. The message and the grey
      "Not enough PDEX" button stay. The button never turns into "Review what
      you add" (#330).
- [ ] Repeat both checks from the other field. "Add at most" should use
      the token you typed. Max fills the exact amount. The warning rounds
      down to at most six decimal places.
- [ ] Type a positive amount too small for pool shares. Check "Add at least"
      for the same token, rounded up. At 320 px with doubled text, check
      that the numbers and token names are readable.

## 5. Withdraw

1. Click "Withdraw".
2. [ ] Check 25%, 50%, 75%, 100% and "Or type the exact number of pool
      shares". The disabled "Withdraw" button has the hint "Choose an amount".
3. Pick 50%.
4. [ ] Check "Your limit now is N pool shares." and "Pool shares you give
      back". Compare both tokens under "You get about" and "You get at least"
      (about 0.5% below with default protection). At 320px and double text,
      check that the digits stay together. Check keyboard and touch access
      to the last digit of each long number.
5. Click "Review what you withdraw".
6. [ ] The sheet "Check your pool withdrawal" shows the shares you give
      back, both token amounts under "You get about", "You receive at least"
      for both tokens, the shares left, the network fee and your connected
      wallet under "Arrives in". Check that nothing leaves the pool if either
      amount falls short of its minimum at inclusion. A separate note says
      the pool must keep some of each token. Open "See details" and check for
      `assetConversion.removeLiquidity` and call data starting `0x2e02`.
7. Click "Withdraw funds" and approve in the extension.
8. [ ] "Your withdrawal from the pool" ends with "You received a PDEX and b tUSDT." and "You
      gave back N pool shares."; the position updates; your wallet balances
      rise by those amounts (minus the network fee in PDEX).
9. [ ] Activity: "Withdrew from the PDEX/USDT pool", "Received a PDEX and b
      tUSDT for N pool shares".
10. Type a number of shares larger than you hold.
11. [ ] Check "You hold N pool shares. You cannot give back more than you
       hold." The button is disabled and the estimates disappear. Type
       `1.5` and check "Use a whole number of pool shares. Type digits only."
       With too few shares, check the minimum needed for both tokens.
12. Optional, with an account that holds pool shares but less than 1 PDEX
    plus the network fee: pick 25%. [ ] "Add at least N PDEX to pay the
    network fee" and the grey "Not enough PDEX" button stay while you wait
    30 seconds for new blocks. The button never turns into "Review what you
    withdraw" (#330).

## 6. The pool is never emptied

Only meaningful for a wallet holding nearly all pool shares (the seeding
account); otherwise check it with the dry run:

```
node --experimental-strip-types scripts/spikes/pool-dry-run.mjs esSEEDERADDRESS --percent 100
```

- [ ] For the seeding account the pre-flight says "You cannot withdraw that
      much from the pool." and "The pool must keep a set amount of each
      token. Give back at most N pool shares." In the app, the button is
      disabled with the same lines, and typing that N enables it.

## 7. Price protection and a moving pool

- [ ] On Pool, open "Set a limit". Check for 0.1%, 0.5%, 1% and "My own".
      The help should say that if either token amount is too low when
      a deposit or withdrawal is included, only the network fee is paid.
      Choose 1% and check that the "at least" figures drop accordingly.
- [ ] Choose "My own". Type numbers without the % sign. Values from 0 to 5
      with at most two digits after the point should work. Try 0, 0.01 and 5.
      Both 5.01 and 0.001 should show "Use 0% to 5%" with the precision rule
      and disable the action. Press Escape. Focus returns to "Set a limit".
      Set 0.1% before the next check.
- [ ] Open a deposit review, and from another browser (or account B on the
      Swap page) swap about 5 PDEX. Back in the review, confirm. If the
      reviewed call still passes and the change is within 0.1%, the wallet
      can open. If the call still passes but the amounts or shares change
      by more than 0.1%, check for "The pool details changed. Nothing was
      sent. Review again." If the old call would fail and a new plan fits,
      check for "The old amounts would fail now. Nothing was sent. Check
      the new amounts." In both refreshed reviews, nothing reaches the
      extension until you confirm again. Check that focus returns to the
      heading and the warning is visible without scrolling.
- [ ] In the simulated deposit case in `e2e/poolStaleReview.spec.ts`, both
      reserves grow by 0.25% at the same price. Check that the share count
      drops, the two token amounts stay the same and the warning asks for
      another review. No wallet request is made.

## 8. Status, connection and wallet changes

- [ ] With the network offline (turn Wi-Fi off), the Pool action is disabled
      and the form says "No connection. The app will try again." Turn Wi-Fi
      back on and check that the form recovers.
- [ ] Switch account in the top bar while a review is open: the review
      closes with "The account changed, so the review was closed. Nothing was
      sent."
- [ ] In the browser fixture with deposits paused, check that the deposit
      form says "You cannot add funds to the pool right now." Select Withdraw.
      The pause notice clears. Withdrawals do not wait for the status file.

## 9. Activity checks on the network

- [ ] Reload Activity while a deposit is still "Sent": it is re-checked on
      the network by its record id and updates.
- [ ] "Check on the network" on a finished pool record says "Found on the
      network. Status updated."

## Reporting

For each unticked box: what you did, what you saw, a screenshot, and the
"Copy details" text of the Activity item (it has no secrets).
