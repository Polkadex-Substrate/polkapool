# Swap and the main action

Swap design approved 12 Dec 2026 for [#223](https://github.com/Polkadex-Substrate/polkapool/issues/223)
and [#224](https://github.com/Polkadex-Substrate/polkapool/issues/224).
That approval covers Swap. The separate [card review](https://github.com/Polkadex-Substrate/polkapool/issues/225#issuecomment-7663821170) covers Pool, Move and Direct transfer.
Track implementation and acceptance on the linked issues.

## Compare the two screens

Open the **Swap design, no wallet** cases in the [original Playwright report](https://github.com/Polkadex-Substrate/polkapool/actions/runs/48942737520/artifacts/16603004989).
Each includes a full-page capture of the built app and a proposed layout
made from a detached copy of that same page. The proposal is a static
preview. It cannot connect a wallet or submit a trade.

| Width | Current screen | Proposed screen |
| --- | --- | --- |
| 320 px | `swap-320-before.png` | `swap-320-proposal.png` |
| 1280 px | `swap-1280-before.png` | `swap-1280-proposal.png` |

GitHub retains the report for seven days. The comparison can be regenerated
from design revision `b9dd761f6a5f`
using `npm run test:e2e -- e2e/swapProposal.spec.ts --reporter=html`.
On the implementation revision the same command captures the actual empty
and disconnected form at both sizes with normal and double text. It uses a simulated pool.

## What should stay in view

Start with the network modes, Swap heading, settings, the two token fields
and the direction switch. Group the two longer buy and sell paths under
**Buy or sell PDEX with your Ethereum wallet**. Keep the existing route availability checks. A blocked
route must still say why. Leave the mode names and route model to #225.

| Today | Proposed behavior |
| --- | --- |
| An exchange subtitle repeats the title | Remove it. |
| The amount hint occupies a row above the fields | Put it in Details and keep it associated with both fields for assistive technology. |
| The disconnected form shows unknown balances and an unusable Max | Show balances and Max when the wallet is connected. Keep the existing reading and error states. |
| A single-source notice takes another row | Keep its meaning in Details and repeat it in review. Keep mismatches and other warnings visible. |
| Installation instructions compete with the form | Show instructions in the wallet picker only after a connection request finds no wallet. Retain phone guidance and the copy-link action. |
| Three prompts follow the main button | Keep custody and first-use guidance in Help. Pool remains a navigation destination. |

Never collapse an active warning, changed price, network mismatch, paused
state, risk acknowledgement or reason a trade cannot continue. Keep price
protection, minimum received or maximum paid, network and pool fees, wallet
minimum and transaction review. The proposed image shows an empty form.
These checks still apply when a quote appears.

## One action per state

The header always offers Connect wallet until an account is selected.
The form describes the task before a wallet is needed. A valid amount with
a missing wallet opens the same picker as the header. The form retains the
amount, token choice and direction when the picker closes.

| Form | Empty or incomplete | Amount entered, wallet missing | Ready |
| --- | --- | --- | --- |
| Swap | Swap, disabled with Type an amount | Connect your Polkadex wallet | Review swap |
| Pool deposit | Add liquidity, disabled | Connect wallet | Review what you add |
| Pool withdrawal | Withdraw, disabled | Connect wallet | Review what you withdraw |
| Move | Review move, disabled | Connect wallet for the required network | Review move |

Show a reason beside a disabled action. Swap uses "Type an amount" for an
empty field and "Not enough {asset}" on the button for a token shortage.
Associate it with the button and the relevant field. A missing token,
invalid amount, fee problem or closed route gets its actual reason. An
unavailable route never prompts for a connection. Move must distinguish
the sending wallet from the receiving account. Preserve the separate
Ethereum picker, pasted-recipient check and token-approval step.

## Implementation checks after approval

1. Start with failing tests for Swap in all three states, including no
   extension and a connected wallet that changes account. Exercise Tab,
   Enter, Escape, focus return, visible labels and accessible descriptions.
2. Test both directions, insufficient funds, high impact, a changed quote,
   a paused route and a failed fee read. Opening or closing Details must
   never acknowledge risk or change what gets submitted. Check the fresh
   review behavior separately under #232.
3. Compare the real result at 320 and 1280 px with normal and double text
   size. Check screen reader announcements, focus, button labels and that
   the sticky controls cover no error or amount. Keep all app wording in
   `src/copy/en.ts`.
4. Repeat the design comparison, approval and test-first implementation
   on Pool, then Move. Include pool risk, exact shares, both move directions
   and the wrong network. Keep both issues open until all screens pass.

## Pool and Move comparison for review

The [original report](https://github.com/Polkadex-Substrate/polkapool/actions/runs/49016511065/artifacts/16635176085)
contains the **Pool and Move design** cases. At 320 and
1280 px each case captures the disconnected app and a static preview of
the same form with no working event handlers. The fixture uses a simulated
network. Recreate it on revision `4f6fce3` with
`npm run test:e2e -- e2e/layoutProposal.spec.ts --reporter=html`.

For the implemented Pool card, use
`npm run test:e2e -- e2e/poolCard.spec.ts --reporter=html`.
The **Pool card** cases exercise the running app at both widths with normal
and doubled text. They cover empty and filled forms and keyboard dismissal
of the wallet picker. To test the running Move form at both widths, use
`npm run test:e2e -- e2e/layoutProposal.spec.ts --reporter=html`.
The [transfer cases](ROUTE-PICKER.md#direct-transfer-comparison-for-review)
also cover doubled text, direct transfers and a staged swap.
Final screenshots, real devices and screen readers still need verification.

| Case | First action and hint | Keep visible |
| --- | --- | --- |
| Deposit | Add liquidity, Enter an amount | Pair, both amounts, settings, risk and fee explanation |
| Withdrawal | Withdraw, Choose an amount | Percentage choices and exact shares |
| Incoming | Review move, Enter an amount | Source and destination networks, token, address alternative and both wallet controls |
| Outgoing | Review move, Enter an amount | Networks, token, recipient, optional swap and both wallet controls |

Each case has a `before` and a `proposal` image, for example
`withdrawal-320-before.png` and `withdrawal-320-proposal.png`.

### What changes

- Pool keeps the pair and removes the introductory sentence. For a
  disconnected wallet, put the position prompt and single-source note
  in Pool overview. Show balances, Max and the position when connected.
  Keep the single-source notice in review as well.
- Move keeps just the note about the optional swap. Keep the steps, separate
  approval warning, connection choices, chain switch and pasted-address
  guidance in view. Keep delivery limits, daily allowance, fees, approval
  and risk acknowledgement visible whenever they apply.
- Put first-use guidance in Help. Leave wallet installation guidance in
  the picker. Remove the extra links after the form. Keep navigation and
  the header wallet control available.

### What to verify after approval

A disabled action must explain the next step. After valid input, a missing
wallet opens the picker for the required network. A receiving address does
not have to own a connected wallet when the route accepts a pasted address.
A closed route, invalid input or missing protection must keep its real
warning. Keep account, network, balance, quote, fee and limit checks.

Test both pool tabs and both transfer directions with a keyboard, normal
and double text, a screen reader and a 320 px viewport. Verify exact shares,
wrong network, stale quotes, account changes and picker dismissal. Check
that the ready action still leads to review and that review rechecks the
transaction. These static comparisons do not prove those behaviors.
