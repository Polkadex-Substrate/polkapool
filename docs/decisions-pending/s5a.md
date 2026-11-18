# Pending DECISIONS entries from fix/s5a-money-lows

To be numbered and merged into docs/DECISIONS.md by whoever merges this
branch (the next free numbers after the merge base; a test enforces a
gap-free run). Written in the DECISIONS style.

A. **The best head past the sending window settles nothing.**
   Decision: when the best head passes sentBlock + mortality without
   inclusion, a swap or pool change becomes unconfirmed with note
   sendUnknown, not dropped. The existing settle-by-hash loop then decides
   with verifyByHash, which says "never included" only when every block of
   the window is readable and final.

   Why: audit MON-14. A reorganisation at the end of the window to a fork
   that includes the transaction was missed (watch stopped, terminal
   state). The visible line for this state is the sendUnknown copy until
   the designer gives it its own.

B. **Sell everything keeps the minimum on a wallet the network cannot
   remove.**
   Decision: with keep-alive off, a wallet with consumers above zero is
   treated as keep-alive on in the swap pre-flight and in Max
   (keepsMinimum), so the sale is refused with the keepMin message before
   the wallet. Consumers not read: the user's choice stands. The review's
   "left after" for a PDEX remainder between 0 and the minimum is 0, with
   the amount the network removes in a separate `removed` field.

   Why: audit MON-15. A remainder below the minimum goes with the wallet,
   so printing it as left after was wrong; a wallet holding pool shares or
   reserves cannot be reaped, so the same swap failed on chain and cost the
   fee. Approximation: the chain's rule is "cannot drop a provider", which
   also depends on providers; consumers above zero is the common case and
   fails closed.

C. **Before the wallet, the balance is checked against the signed call's
   limits.**
   Decision: confirm() runs the pre-flight a second time with the reviewed
   plan's limits (most it can take: amountIn or amountInMax; least it
   accepts: amountOutMin or amountOut). If only that run fails, the review
   re-opens on the fresh quote with the existing "price changed" notice, so
   the next Confirm signs limits that fit.

   Why: audit MON-16. A cheaper fresh quote hid that the balance did not
   cover the most-you-pay in the call. Re-opening (rather than refusing)
   keeps the user one click from a swap that fits.

D. **The swap result is matched on the plan's exact side.**
   Decision: readSwapExecuted takes the wanted amount (amount_in for
   exact-in, amount_out for exact-out) and returns the SwapExecuted whose
   amount equals it; none means "unreadable". The live path, the by-hash
   check (verify gains an optional `want`) and the Activity check all use
   it, and the Activity check applies the live pair rule (swapResult).

   Why: audit MON-17. With fees in USDT the fee swap emits its own
   SwapExecuted first. `who` and `send_to` cannot tell them apart (the fee
   swap's who is the signer too), so the exact amount, which the pallet
   reproduces exactly for the user's swap, is the key.

E. **The head stall limit is five block times read from the chain.**
   Decision: ChainSession.blockTimeMs() reads BABE expectedBlockTime, else
   twice timestamp.minimumPeriod, else limits.blockTimeMs (12 000).
   headStalled uses 5 x that (60 s on Polkadex). HEAD_STALL_MS is gone.

   Why: audit MON-20. The 30 s limit assumed 6 s blocks; at 12 s two missed
   heads refused Confirm. Not changed: ActivityPage's own 12 s BLOCK_MS for
   the "stuck" hint (no money effect).

F. **Pool deposit maths overflows where the pallet does.**
   Decision: mulDivChecked mirrors the pallet's u128 mul_div; the first
   quote, both share products and the empty-pool product answer Overflow
   past 2^128 - 1. planAdd returns `overflow`, which the deposit pre-flight
   shows with the existing `pool.tooLarge` message. The second quote is
   left unchecked: it provably fits when the first did.

   Why: audit MON-21. Not reachable with real balances, but an absurd
   deposit passed pre-flight and would have failed on chain for the fee.

G. **A move's source is unreadable only after two failed events reads.**
   Decision: after the sending window, a failed events read is retried
   once at once; only a second failure makes the move unreadable.

   Why: review S3 L4. Unreadable is final and stops automatic tracking, so
   one transient error must not make it. Polling unreadable rows slowly
   was the alternative; two reads keeps the state rules unchanged.

H. **status-publish's last KV read waits for a minute after the write.**
   Decision: the script records the write time and, before its final KV
   read, sleeps until STATUS_PUBLISH_FINAL_AFTER (default 60) seconds have
   passed since it. The comment no longer says both publishers cannot end
   with OK.

   Why: review S3 M4 residual. The site loop ends at once when the site
   already serves the file, so the "minute later" read could be a second
   later. KV has no compare-and-set: this narrows the race, it does not
   close it; one publisher at a time stays the rule (DECISIONS 225).
