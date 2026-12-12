# Large text on a phone

The [browser suite](../e2e/largeText.spec.ts) opens Swap, a Pool deposit and a
Pool withdrawal with a simulated account and chain. It saves one image of each
review at each phone size. The high-impact case uses a larger fixture balance
and leaves confirmation disabled. None of these new cases asks for a signature.

## iPhone text zoom matrix

| Portrait viewport in CSS pixels | Text zoom | Checks |
| --- | --- | --- |
| 320 × 568 | 200% | All three reviews, short header space, exact high-impact retype amount and keyboard scrolling |
| 375 × 667 | 150% | All three reviews and short header space |
| 390 × 844 | 200% | All three reviews and short header space |
| 430 × 932 | 125% | All three reviews with room for the sticky header |

The automated matrix uses Chromium. It enlarges pixel font sizes in the served
CSS and scales the root font for relative sizes. The original 900 px tall
cases still exercise navigation alone and all pixel text at 150% and 200%.

Each amount must keep its digits together. A currency may move to the next
line. If a value cannot fit, only that number may scroll horizontally. Keyboard
users must be able to focus and scroll it. The review itself must fit the
screen width. At the three shorter sizes, scrolling down moves the header
out of view.

Run `npm run test:e2e -- e2e/largeText.spec.ts` from the checkout.
The attached images are available in the Playwright report.

## Checking an iPhone

These sizes are targets for comparison. Browser emulation cannot establish
how Safari page zoom or iOS Larger Text behaves on a device. For a device
check, record the phone, iOS and Safari versions, actual viewport, page zoom
and Larger Text setting separately. Check the same reviews, scroll to the last
digit of a long amount, rotate the phone, and dismiss each review without
confirming. Record the build and results on the issue.
