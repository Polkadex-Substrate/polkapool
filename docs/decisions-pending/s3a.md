# Decisions pending from fix/s3a-money

Entries to be numbered into `docs/DECISIONS.md` when this branch is merged.
Code comments refer to them as "decision pending s3a-N".

## s3a-1

PENDING: A merge keeps the stored move order (review S2 M1)
/ decision: when a save merges with what another tab stored (DECISIONS 195),
each row only the other tab has is placed just before the next row of the
stored order that this tab also has; rows this tab has keep its own order.
The newest move stays first, and two tabs with a move each in flight settle
on one order.
/ why: the store's order is the tracking order (DECISIONS 143, 179) and the
first row is the move a reload follows. Appending the other tab's rows let a
tab that had not seen a newer move push it down, so the in-flight move was
not followed after a reload and the Move form was free while it was in
flight; with two tabs the order flipped on every poll. Sorting the store by
`created` was not chosen: it would change backup order, and an imported row
with a later `created` would take over the tracked slot.

## s3a-2

PENDING: A staged swap its final sending window never held is cleared (review S2 M2)
/ decision: `localSwap` answers `expired` when every block of the swap's
sending window is readable and final and none holds its reference (the same
conclusive test `verifyByHash` gives the swap screen). "Check previous swap"
then clears the checkpoint with the stage kept, so the swap form comes back,
and says the swap was never included, nothing happened and no fee was
charged. A pruned or not yet final window still answers pending.
/ why: DECISIONS 206 cleared only swaps with no reference. A swap dropped
after broadcast, invalid after broadcast, or refused by the node after
signing (which now keeps its reference, DECISIONS 202) answered pending for
ever with no message and no way out except the plain tabs.

## s3a-3

PENDING: A thrown events read is bounded, and an unreadable move can be checked again (review S2 M3, L5)
/ decision: amends DECISIONS 203. When `source()` finds the sending
transaction in a final block but reading that block's events throws (a node
that discarded the block's state), it gets the same bounded wait as an empty
read: within one sending window of final blocks the error is passed on and
the next check tries again (the Move screen says the check could not finish);
after it the answer is `unreadable` at that block. An `unreadable` move is
still never read by itself, but its Check again button stays: a manual read
replaces it only with a proven result (sent with its delivery reference, or
failed), dropping `sourceBlock`; any other answer keeps it. `unreadable` now
ranks below `delivery` in the stage order, so neither a read nor a two-tab
merge lets it replace a known delivery reference, and a proven delivery
replaces a stored `unreadable` in a merge.
/ why: a move out still at `source` behind a pruned node errored on every
poll and locked the Move screen, the case DECISIONS 203 claimed to cover.
Bounding a thrown read also bounds a passing read failure on an old block,
which would otherwise end the move for good; Check again is the way back
when the read works later (review S2 L5). `unreadable` is absence of
knowledge, so it must not outrank a delivery reference (review S2 L1).

## s3a-4

PENDING: A move in reads its nonce at once, and an unknown reference opens the reference form (review S2 M4)
/ decision: amends DECISIONS 205. The Ethereum nonce of a move in is read
straight after the wallet returns the reference, without waiting for the
first poll (a failed read is retried by the regular check, and a read that
finishes during a poll is not lost). If the nonce is still unknown and the
Ethereum node does not know the saved reference `REFERENCE_UNSEEN_MS`
(15 minutes) after the move was created, the move is marked
`replacement: { original, by: null }` with no nonce: it says the network
does not know the reference any more, that the wallet may have sped it up,
replaced or dropped it, and opens the reference form, which accepts only a
transaction with this move's sender, contract, data and value (DECISIONS
204). The move keeps being followed; if the node knows the reference after
all, the mark is removed and the nonce is kept.
/ why: MON-10 only worked if the nonce was read while the node still knew
the original reference. A transaction sped up, cancelled or dropped before
the first poll (tab closed after approving) left the move at `source` for
ever and blocked every move. 15 minutes is far beyond normal propagation;
a pending transaction the node holds still answers by reference, so only a
reference the node has never or no longer seen reaches the form. Without a
nonce, the typed reference is matched by call only (review S2 L3).

## s3a-5

PENDING: Absence of knowledge never replaces a known result (review S2 L1, L2)
/ decision: a read answering "never sent" (`failed` with `ended: notSent`)
does not replace a move in `delivery` whose delivery reference is known; a
plain proven failure still does. In the two-tab Activity merge (DECISIONS
195) a finished row (TERMINAL_STATES) is kept over an unfinished copy
whatever its `updatedMs`; between two of a kind the later one wins as before.
/ why: both answers can only come from an inconsistent node or a stale tab,
and a finished Activity row never moves on, so a later unfinished copy is
stale by definition.

## s3a-6

PENDING: An imported file cannot say that nothing was sent (review S2 L6)
/ decision: `ended` (`notSent`, `cancelled`) is kept only from this app's own
store. An imported row keeps `failed` but not how it ended.
/ why: "nothing was sent and no fee was charged" is shown only on the app's
own proof (DECISIONS 202, MON-9); a crafted or edited backup must not show it.
