# Swap and the main action

Swap design approved 12 Dec 2026 for [#223](https://github.com/Polkadex-Substrate/polkapool/issues/223)
and [#224](https://github.com/Polkadex-Substrate/polkapool/issues/224).
The approval covers Swap. Pool and Move remain separate design steps.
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
from the [design revision](https://github.com/Polkadex-Substrate/polkapool/commit/b9dd761f6a5fca5db416fb6781bc9af4ac339196)
using `npm run test:e2e -- e2e/swapProposal.spec.ts --reporter=html`.
On the implementation revision the same command captures the actual empty
and disconnected form at both sizes. It uses a simulated pool.

## What should stay in view

Start with the network modes, Swap heading, settings, the two token fields
and the direction switch. Group the two longer buy and sell paths under
**Guided routes**. Keep the existing route availability checks. A blocked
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
| Swap | Swap, disabled | Connect wallet | Review swap |
| Pool deposit | Add liquidity, disabled | Connect wallet | Review deposit |
| Pool withdrawal | Withdraw, disabled | Connect wallet | Review withdrawal |
| Move | Review move, disabled | Connect wallet for the required network | Review move |

Put a visible reason such as “Enter an amount” beside a disabled action.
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
