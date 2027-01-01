# Polkapool design system

Use the [Polkadex media kit](https://polkadex.ee/mediaKit) for Brand Colors,
BrandGuidelines.md and the logo pack. The [Explorer brand page](https://explorer.polkadex.ee/brand)
shows the roles in use. Polkapool follows the 12 December 2026 media kit
decision for state green and uses flat fills throughout. The Explorer's
lighter text tints and its website gradient stay out of Polkapool.

Read [the UX rules](UX-RULES.md) shared by every Polkadex product too. Where
the two differ, this file wins.

## Colour roles

Give each view one primary action. Use the same meaning on Swap, Pool,
Move, Activity, Faucet and Feedback. Keep labels, icons and live status
text so every state is understandable without colour.

| Role | Token and value | Use | Avoid |
| --- | --- | --- | --- |
| Act | `--accent` #E6007A | Primary action, active navigation and keyboard focus | A second filled action, body text, errors and card fills |
| Structure | `--violet` #6745D2 | Selected tabs, step markers, 2 px edges, section tiles, progress, secondary actions and chart series | Text or state meaning |
| Good | `--success` #0CA564 | Connected, in sync, delivered and done on chain | Buttons, links and decoration |
| Positive figures | `--success-figure` #00E676 | Confirmed receipts and growth | Amounts paid or estimates |
| Attention | `--warning` #FFA500 | Sent, waiting, pending, updating, below a limit and cautions | Failures and buttons |
| Guidance | `--blue` #148FE8 | Help and other links, info chips and info boxes | Ordinary or helper text, actions, or blue text on a tinted background |
| Disabled | `--disabled` #77777D | Disabled control borders | Text |
| Failure | `--danger` #FF4D4D | Failed, blocked, invalid input and losses | Calm exits and cautions |

The failure colour comes from the Explorer kit because the media kit
has no error colour. Use only the six role hues in charts. Keep the
existing neutral surfaces and text. Use blue text only on a plain
surface and neutral labels on blue washes. Violet and disabled grey
have too little contrast for text. A link that shows a state, such as
Connected in the header, keeps plain text beside a coloured dot.

## Applying the tokens

On phones the Feedback tab sits over the page gutter and may touch the empty
edge of a card. It never covers a control, text or a warning: a card insets its
content 32 px, and a row outside a card keeps the tab width clear (#346, #536).

Use [the root tokens](../src/ui/styles.css) directly. The focus ring uses
`--focus` #E6007A with a `--glow` of `rgba(230, 0, 122, 0.2)`. The primary
label uses `--on-accent` #FFFFFF. Hover keeps the flat fill and adds an
inset line. The secondary Feedback tab uses violet with a white label,
icon and inset focus ring. Hover and press change just the fill alpha
to 0.92 and 0.85 respectively. Sending the report is the form's primary
action.

Extend a colour only by adjusting its alpha. The `-soft` tokens use 0.18
for violet, 0.16 for blue and pink, and 0.12 for green, amber and red.
Use 0.35 to 0.55 for lines and 0.06 to 0.08 for panel washes.

Move and Activity distinguish delivery in progress from confirmed receipt.
An unchecked saved record keeps a waiting label until checked. A cancelled
or unsent move keeps a neutral label. Preserve transaction text, fees,
minimums and risk prompts. A high-impact warning stays amber and the
action keeps its ordinary colour.

## Logo and voice

The Polkapool mark is an open ring with one token inside (#479). The ring is
white and the token is `--success-figure` green. On white, use a black ring and
`--success` green, which keeps 3:1 contrast. The favicon and app icon put the
mark on a dark tile. Never use a pink background, a gradient or a second
coloured part. In the name, "Polka" is `--accent` pink and "pool" is white, at
19 px bold or larger so that pink stays readable. The green token is the one use of green that is not a state, so
keep it away from status dots.

The rules below cover the Polkadex logo.

Choose the logo pack variant for the surface, light or dark. Display the
mark at least 32 px wide with one mark height of clear space on each side.
Keep its original colour and proportions. Avoid skew, stretch, shadows,
unnecessary animation and imagery that obscures the mark.

Lead with the verb, as in “Connect your wallet”. State limitations plainly.
Give the actual number, such as the fee or time remaining.

## Reviewing a change

`npm run guards` stops the clear breaks of [the UX rules](UX-RULES.md) in new lines
(`scripts/ux-check.mjs`). It only reports until the date in
`scripts/ux-check.config.mjs`. The steps below cover what it cannot see.

1. Run `npx --no-install vitest run test/guards/colourRoles.test.ts test/guards/primaryActionContrast.test.ts`.
   The text tokens must reach 4.5 to 1 on `--surface` #12121A. Keep the
   action label readable in resting, hover and disabled states.
2. Run `npm run test:e2e -- e2e/colourRoles.spec.ts --reporter=html`
   before and after the change. Compare both reports at 320 and 1280 px.
   The tests use a simulated chain and local feedback form.
3. Check the keyboard focus indicator, pending and failure states and
   review warnings. Attach both report links to the PR for design review.
