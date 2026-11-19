# Polkapool UX blend

This change combines the legacy frontend's presentation with the current
frontend's wallet, quote, review and transaction flows. The subsequent
[review](UX-REVIEW.md) also fixes RPC configuration and connection cleanup.
Swap and pool transaction builders and amount calculations remain unchanged.

Sources inspected:

- Legacy: `Polkadex-Substrate/Polkadex-Polkapool-Frontend`, commit
  `2af0d2c106893dddf7f16e4b66fa2d3eb884d5bd`.
- Current baseline: `Polkadex-Substrate/polkapool`, commit
  `71e0a84feba2d5519e41e8e28aa0dc8a93797386`.

## What was combined

| Experience | Legacy contribution | Current implementation |
| --- | --- | --- |
| Enter a swap | Two token panels side by side on desktop | Paired panels at 700px and above, stacked panels on smaller screens; either amount can still be typed |
| Recognize a token | Token icon, full name and ticker | Full names alongside PDEX and USDT/tUSDT, using the configured network symbol |
| Find settings | Visible Settings label | Labeled button on larger screens, accessible gear button on phones; existing protection controls and focus behavior |
| Understand the cost | Compact price information near the action | Minimum received or maximum paid, plus estimated network fee, visible before expanding details; stale minimum/maximum reads Updating |
| Manage the pool | Emphasis on your own holdings | Your position and Add/Withdraw controls before expandable pool statistics; position remains available during tracking |
| Start for the first time | Simple task-focused language | Optional inline guides, contextual Help links and direct links between Swap and Pool |
| Recognize the brand | Pink/purple palette, rounded panels, Inter | Dark theme with a subtle purple background tint, local fonts and no added dependencies; system light mode does not change the app |

## Decisions that protect the experience

The legacy swap, confirmation and pool components contain sample amounts,
profits, fees and lock periods. Those values are not used. Token selection,
pair creation, governance and mining are not added: the current app supports
one configured pair and should only offer actions it can complete.

All funds stay under the existing wallet and chain flow. Connecting does not
submit a transaction. The app still requires review and explicit wallet
approval. Exact amounts, fee estimation, account changes, price protection,
high-price-change acknowledgements, pool risk, network checks and result
tracking use the existing code. No remote fonts, analytics, services, or
custodial steps are introduced. The static build and hash routing are kept.

The pool's risk disclosure stays in the Add form; only supplementary reserve,
price, supply and fee statistics move into Pool details. Transaction tracking
appears before the position while an operation is in progress.

Keyboard users can skip the header without changing the hash-router route.
Help uses native expandable sections. Existing input labels, status regions,
modal focus handling and reduced-motion support are retained. The app always
uses its dark theme, including when the system prefers light mode.

## Validation

The existing UI tests now also assert that minimum received, maximum paid,
and the network fee are outside collapsed details. The copy-key checks include
the shared inline help component.

Source checks passed: copy rules, dash rules, core purity, dependency lockfile,
testnet/mainnet release configuration, source URL rules, SDK confinement, and
`git diff --check`.

Node 22 and dependencies are now available. TypeScript, the production build,
and the unit, adapter and UI suites that do not need local socket binding
have passed; core coverage remains 100%. See the review for exact commands
and remaining checks. Live testnet and visual browser checks remain pending:
this execution environment cannot resolve the RPC host, denies local socket
binding, and browser access was denied. No package versions, engine
requirements or release checks were relaxed in the repository.

With Node 22.12+ (below 23) and registry access, run:

```bash
npm ci --ignore-scripts
cp -n .env.example .env.local
npm run check
npm run diagnose
npm run dev
```

Check these flows before accepting the visual change:

1. At widths 320, 390, 699, 700, 960 and 1280px, check that navigation, settings,
   amount fields and long token balances fit without horizontal page scrolling.
2. With either system appearance, confirm the app stays dark, type either
   swap amount, reverse direction, use Max, change protection, and check
   minimum/maximum and fees before review.
3. Complete, cancel and reject a testnet swap; change pages during tracking,
   then return. Confirm that Activity still shows the result.
4. Open Pool with no wallet, an empty wallet and a wallet holding pool shares.
   Add from either amount, withdraw by percentage, and check the review and
   resulting position. Expand Pool details to see network statistics.
5. Use the keyboard for the skip link, wallet picker, settings and review.
   Check Escape and returned focus, reduced motion, browser zoom, connection
   loss and stale quotes. Test tokens have no value.
