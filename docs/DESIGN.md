# Polkapool design system

Polkapool uses flat colours on a dark surface. Give each view one pink
primary action. Use the same meaning for a colour on Swap, Pool, Move,
Activity, Faucet and Feedback. Keep labels, icons and live status text
so every state is understandable without colour.

| Role | Base | Text on dark | Use | Avoid |
| --- | --- | --- | --- | --- |
| Pink | `--accent` #E6007A | `--accent-text` #FF5CAD | Primary action, active navigation and keyboard focus | A second filled action, errors or cards |
| Violet | `--violet` #6745D2 | `--violet-text` #A48FE4 | Current step, selected tab, secondary control or section marker | Status meaning or raw violet text |
| Green | `--success` #14F195 | #14F195 or `--success-figure` #00E676 | Connected, delivered, confirmed amounts | Buttons, links or decoration |
| Amber | `--warning` #FFA500 | #FFA500 | Sent, waiting, updating, pending, cautions and limits | Failure and button fills |
| Blue | `--blue` #148FE8 | `--blue-text` #4FABEE | Help links, instructions, fees and timing | Actions or raw blue text |
| Red | `--danger` #FF4D4D | #FF4D4D | Failed, blocked or invalid input | Cautions and voluntary exits |

## Applying the tokens

Use [the root tokens](../src/ui/styles.css) directly. The focus ring uses
`--focus` #FF5CAD. The primary label uses `--on-accent` #FFFFFF. Hover
keeps the flat fill and adds an inset line. Avoid a pink and violet
gradient. The Feedback tab is a secondary control. Sending the report is
the form's primary action.

The `-soft` tokens use alpha 0.18 for violet, 0.16 for blue and pink,
and 0.12 for green, amber and red. The `-border` tokens use 0.50 for
violet, 0.45 for blue and red, and 0.40 for amber. Use only the same
base hues for new tints, with 0.06 to 0.08 for panel washes.

Move and Activity distinguish delivery in progress from confirmed receipt.
An unchecked saved record keeps a waiting label until checked. A cancelled
or unsent move keeps a neutral label. Preserve the exact transaction text,
fees, minimums and risk prompts.

## Reviewing a change

1. Run `npx --no-install vitest run test/guards/colourRoles.test.ts test/guards/primaryActionContrast.test.ts`.
   The text tokens must reach 4.5 to 1 on `--surface` #12121A. Keep the
   action label readable in resting, hover and disabled states.
2. Run `npm run test:e2e -- e2e/colourRoles.spec.ts --reporter=html`
   before and after the change. Compare both reports at 320 and 1280 px.
   The tests use a simulated chain and local feedback form.
3. Check the keyboard focus indicator, pending and failure states and
   review warnings. Attach both report links to the PR for design review.
