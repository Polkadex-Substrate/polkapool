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
