# Review and TDD validation, 2026-11-02

Follow-up, 2026-11-12: [M62 recovery validation](TESTING-M62.md)
adds field-linked format errors to transfer and saved-swap recovery. Six checks
failed first; record identity and disabled-submission rules remain covered.

Follow-up, 2026-11-12: [M61 recovery forms](TESTING-M61.md)
adds Enter submission for saved transfer and swap references. Four checks
failed first; disabled recovery and identity-scoped drafts remain covered.

Follow-up, 2026-11-12: [M60 code-load recovery focus](TESTING-M60.md)
shares the tested retry behavior across network-session, bridge and Activity
load failures. Five integration regressions failed before implementation.

Follow-up, 2026-11-12: [M59 deferred-page retry focus](TESTING-M59.md)
keeps keyboard position in main when Try again disappears. Eight regressions
failed first; delayed results respect focus moved to navigation.

Follow-up, 2026-11-12: [M58 startup checks](TESTING-M58.md)
adds a shell diagnostic before npm and carries the post-merge storage-test fix.
Failure-first tests cover broken runtimes and stderr warnings.

Follow-up, 2026-11-12: [M57 wallet name typeahead](TESTING-M57.md)
adds prefix navigation while preserving repeated-letter cycling and explicit
selection. Four acceptance cases failed first; runtime coverage remains 100%.

Follow-up, 2026-11-12: [M56 Activity order](TESTING-M56.md)
adds oldest-first viewing within each history section without mutating saved
records. Three acceptance tests failed first; reset and export behavior remain covered.


Follow-up, 2026-11-12: [M55 Activity status filter](TESTING-M55.md)
adds pending/uncertain, completed and stopped views. Seven acceptance tests
failed first; included and uncertain transactions never count as completed.


Follow-up, 2026-11-12: [M54 bridge activity filters](TESTING-M54.md)
separates incoming transfers, outgoing transfers and token approvals. Seven
acceptance checks failed first; the combined view and complete exports remain.


Follow-up, 2026-11-11: [M53 pool activity filters](TESTING-M53.md)
adds deposit/withdrawal choices alongside all pool changes. Five acceptance
checks failed first; search, account scoping and complete backups remain covered.


Follow-up, 2026-11-11: [M52 Activity network search](TESTING-M52.md)
adds configured local/remote network names to literal search terms while
retaining account scoping and complete exports. Six acceptance checks failed first.


Follow-up, 2026-11-11: [M51 bridge source explorer links](TESTING-M51.md)
uses configured incoming explorer names and supports outbound transaction
templates. Three failing regressions drove the links; shipped templates stay unchanged.


Follow-up, 2026-11-11: [M50 saved-swap recovery drafts](TESTING-M50.md)
scopes the swap-before-bridge reference field to the saved swap and its account.
Four failing regressions drove the reset behavior; same-swap edits persist.


Follow-up, 2026-11-11: [M49 transfer-scoped recovery input](TESTING-M49.md)
prevents a drafted sending reference from following a different transfer.
Four failing regressions drove the change; same-transfer updates retain drafts.


Follow-up, 2026-11-11: [M48 transaction-result focus ownership](TESTING-M48.md)
keeps asynchronous results from taking focus away from an active control.
Twelve regression cases failed before the fix; heading fallback remains covered.


Follow-up, 2026-11-11: [M47 empty wallet-list navigation](TESTING-M47.md)
prevents navigation events on empty lists from throwing. Four failing
regressions cover safe no-op behavior and navigation after choices return.


Follow-up, 2026-11-11: [M46 unavailable review controls](TESTING-M46.md)
excludes hidden, inert, disabled and negative-tabindex controls from review
wrapping. Five retained regressions failed before the minimal fix.


Follow-up, 2026-11-11: [M45 composition-safe dismissal](TESTING-M45.md) guards
settings, wallet menus and review keyboard handlers during input-method
composition. Six regressions failed before implementation; all 105 focused
UI tests pass. Synthetic-event and native input-method limits are documented.

Follow-up, 2026-11-11: [M44 wallet keyboard shortcuts](TESTING-M44.md) moves
modifier/composition protection ahead of arrow and Home/End handling. Sixteen
regressions failed before implementation; all 54 focused list/wallet tests
pass. Browser and input-method validation limits are recorded in the notes.

Follow-up, 2026-11-11: [M43 initial-letter wallet navigation](TESTING-M43.md)
adds focus-only navigation by name initial. Four regressions failed before
implementation; compatibility checks preserve shortcuts, composition and
explicit selection. Browser and full validation are recorded in the notes.

Follow-up, 2026-11-11: [M42 wallet-list keyboard position](TESTING-M42.md)
preserves the focused option across list updates without selecting it. Two
regressions failed before implementation; passing characterizations cover
outside focus and a real late Ethereum wallet announcement.

Follow-up, 2026-11-11: [M41 clipboard focus ownership](TESTING-M41.md) prevents
a delayed copy failure from taking focus back after the user moves elsewhere.
Five regressions failed before implementation. Manual fallbacks remain available,
and deliberate retries still select the full value. Validation is recorded.

Follow-up, 2026-11-11: [M40 Ethereum chooser focus](TESTING-M40.md) adds
outside-focus and pointer dismissal without redirecting focus or requesting
a provider. Three tests failed before implementation; the 15-case bridge-wallet
screen suite passes. M39 discovery regressions remain enabled.

Follow-up, 2026-11-11: [M39 wallet discovery lifecycle](TESTING-M39.md) cancels
deferred discovery when the screen closes and prevents duplicate requests.
Three regressions failed before implementation; all 12 bridge-wallet screen
tests pass afterward. The notes record the interrupted environment and limits.

Follow-up, 2026-11-11: [M38 Ethereum chooser dismissal](TESTING-M38.md) adds
scoped Escape handling, focus return for Close, and accessible expanded state.
Three regressions failed before implementation. Dismissal tests verify no
provider requests; the browser fixture provides no executable bridge route.

Follow-up, 2026-11-11: [M37 Pool settings dismissal](TESTING-M37.md) extends
non-modal keyboard dismissal to Pool settings while retaining protection,
validation and form input. Five failing regressions drove the change; the
19-case Pool screen suite passes. Browser and full validation are documented.

Follow-up, 2026-11-11: [M36 review focus return](TESTING-M36.md) restores the
review opener on cancellation without overriding another focused control. Four
regressions failed before implementation. Later characterizations cover missing
or disabled openers and StrictMode behavior; the Swap integration preserves
the amount. The notes record an async Pool assertion correction and validation.

Follow-up, 2026-11-11: [M35 review Details focus](TESTING-M35.md) excludes
controls concealed by collapsed disclosures from modal wrap targets. Five
regressions failed before implementation. An outgoing bridge review test
checks disabled confirmation and disclosure changes; a browser regression
covers the shared hook in Swap. Scope and validation limits are documented.

Follow-up, 2026-11-11: [M34 settings keyboard dismissal](TESTING-M34.md) makes
Swap settings close when keyboard focus leaves, preserving protection values
and validation. Three failing regressions drove the change. Existing typing,
quote-refresh and explicit-close checks remain enabled. The sprint document
records full validation and local browser restrictions.

Follow-up, 2026-11-11: [M33 wallet keyboard dismissal](TESTING-M33.md) closes
the non-modal wallet panel when focus leaves its wrapper. Four regressions
failed before implementation; two passing characterizations retain trigger
toggling, Escape and manual-copy selection. Coverage remains 100%; browser
execution limits and full validation are recorded in the sprint notes.

Follow-up, 2026-11-11: [M32 mobile wallet handoff](TESTING-M32.md) replaces
silent page-link clipboard failures with progress and selected manual text.
Nine acceptance cases failed before implementation; seven passing
characterizations cover lifecycle and retry behavior. The shared clipboard
accessibility matrix includes page links. Full-check results, successful M31
CI evidence and M32 browser execution limits are recorded in the sprint notes.

Follow-up, 2026-11-11: [M31 bridge address copying](TESTING-M31.md) adds
progress, selected manual fields and transfer-scoped feedback. Twelve cases
failed before implementation. PR #34 then completed with 72 browser passes
and two failures: native disabled buttons lost focus, and named status labels
overrode copying instructions in accessible descriptions. Eight additional
regressions drove shared focusable busy controls, handler-level duplicate
prevention and separate message descriptions. Eleven passing characterizations
cover history and review lifecycles. Browser execution limits and final
validation are recorded in the sprint document.

Follow-up, 2026-11-11: [M30 Activity detail copying](TESTING-M30.md) adds
pending feedback, duplicate prevention, selected manual text and protection
against stale clipboard replies. Nine acceptance regressions failed before
implementation; a subsequent failing keyboard regression drove action/field
tab order. Seven passing characterizations cover lifecycle and persistence.
The shared clipboard hook retains existing reference-copy behavior. PR #33's
later CI run passed both jobs and all 72 browser scenarios; M30's browser
execution and final check results are recorded in its validation document.

Follow-up, 2026-11-11: [M29 backup downloads](TESTING-M29.md) describes Export's
scope, replaces stale download feedback, preserves simultaneous partial and
unreadable-record notices, and cleans up download resources after success or
failure. Fourteen UI regressions failed before implementation; ten passing
characterizations retain full backups and independent history-save status.
A further failing workflow regression separates optional report-hosting
failures from mandatory browser tests after a verified GitHub artifact 404.
PR #32 then completed with 61 browser passes and nine setup failures. M29
corrects exact Import matching, empty-section waits and the recovery tests'
metadata preconditions. A real-client regression verifies the synthetic
recovery fixture without weakening production runtime gates. Local Chromium
launch remains blocked; corrected browser cases still require hosted execution.

Follow-up, 2026-11-11: [M28 Activity import lifecycle](TESTING-M28.md) adds
reading progress and cancellation, prevents stale files from changing history
after another selection or navigation, and imports into the current bridge
controller. Twelve acceptance regressions and three subsequent focus cases
failed before implementation and passed after their fixes. Thirteen passing
characterizations preserve account filtering, concurrent history updates,
file formats and export feedback. Local browser execution remains blocked
by macOS launch permissions; PR #31's CI was still queued at review time.

Follow-up, 2026-11-11: [M27 staged-swap save recovery](TESTING-M27.md) adds
independent save retries and reference copying, prevents overwriting recovery
data after an initial read failure, and clears completed recovery records
without a false unreadable warning on reload. Eleven acceptance cases failed
before their fixes; eight passing characterizations cover lifecycle and
recovery details. The broader suite also caught and verified a fix for
duplicate Activity notices. PR #30's main and browser CI passed; M27's new
browser scenarios remain blocked locally by macOS launch permissions.

Follow-up, 2026-11-11: [M26 protected-history recovery](TESTING-M26.md)
replaces ineffective save retries with recovery guidance, accounts for failed
move-history loads in empty and filtered views, and labels incomplete exports.
Nine acceptance regressions failed before implementation and passed afterward.
Recovery checks preserve on-disk history through export, reload and re-import.
The main check passes with 100% coverage. Local browser execution remains
blocked by macOS; M25's CI and its retry failed during Ubuntu dependency
installation with a package-mirror DNS error, before browser tests began.

Follow-up, 2026-11-10: [M25 Activity save recovery](TESTING-M25.md) exposes
failed persistence, retries the current in-memory history and preserves failed
checkpoint status independently of move-history writes. Thirteen cases were
confirmed failing against the M24 source after correcting one lazy-route test
wait, then passed with the implementation. Two further failing regressions
drove protection against overwriting history that could not initially load.
Eight passing characterizations cover store notifications, protected data and
save-state independence. M24's PR #28 CI passed; M25's two browser scenarios
remain blocked locally by Chromium's macOS launch permission.

Follow-up, 2026-11-10: [M24 Activity rechecks](TESTING-M24.md) shares automatic
and manual reads, disables duplicate clicks, preserves newer records and
discards stale feedback. Fifteen acceptance tests failed before implementation
and passed afterward. Two additional failing scan regressions drove a fix
requiring complete finalized history before reporting expiry. Fourteen passing
characterizations cover request identity, boundaries, retries and reference
changes. M23's browser scenarios passed in PR #27 CI; M24's two scenarios
remain blocked locally by Chromium's macOS launch permission.

Follow-up, 2026-11-10: [M23 bridge rechecks](TESTING-M23.md) adds visible
checking, pending, complete, error and busy outcomes to saved network moves.
Twenty-three acceptance tests and four later restart/replacement regressions
failed before their fixes and passed afterward. Two passing characterizations
also cover Activity filtering during a check and failed reads of a previously
verified delivery. Feedback is temporary and cannot authorize sending again.
M22's browser scenarios passed in PR #26 CI; M23's two scenarios remain blocked
locally by Chromium's macOS launch permission.

Follow-up, 2026-11-10: [M22 Activity filters](TESTING-M22.md) adds account-scoped
type and text filtering without changing tracking or backups. Nineteen
acceptance tests failed before implementation and passed afterward. Results
update after imports and tracking, reset on account changes, and distinguish
no matches from an empty or incomplete history. M21's browser scenarios passed
in PR #25 CI before merging. M22's new browser assertions await execution on
a permitted machine or CI.

Follow-up, 2026-11-10: [M21 reference copying](TESTING-M21.md) adds independent
copy controls for sending and delivery references and fixes silent clipboard
failure and stale feedback in swap and pool trackers. Seventeen acceptance
tests failed before implementation and passed afterward. Two further failing
regressions drove a fix for manual selection after repeated immediate
clipboard failures. Missing or denied access offers full manual selection;
late results cannot update a different record or a disconnected account.
M20's browser scenarios passed in PR #24
CI before merging. M21's new browser assertions await browser execution.

Follow-up, 2026-11-09: [M20 Activity history](TESTING-M20.md) fixes false empty
states and old-account bridge records during wallet notification delays.
Twenty-one acceptance tests failed before implementation and passed afterward.
Transfers now have named summaries with exact reviewed amounts and are ordered
newest first, without changing storage order or outcome verification. M19's
browser scenarios passed in PR #23 CI before merging; M20's new browser
assertions await browser execution on a permitted machine or CI.

Follow-up, 2026-11-09: [M19 transfer windows](TESTING-M19.md) fixes progress
using the current build's timeout for older transfers. Tests failed before
adding duration persistence, parsing and UI. Reloads and backups preserve the
reviewed window; legacy records explicitly show it as unknown. Elapsed-clock
guidance cannot establish expiry or trigger a replacement or refund. M18's
browser scenarios passed in PR #22 CI before merging; M19's two new browser
scenarios remain blocked locally by Chromium launch permissions.

Follow-up, 2026-11-09: [M18 receiving addresses](TESTING-M18.md) closes the
documented copy-button gap in the wallet menu and incoming bridge screen.
Twelve acceptance tests failed before implementation and passed afterward;
two additional characterization cases cover pending copies during incoming
destination changes. Clipboard failures offer manual selection; stale results
cannot announce success or steal focus after account changes or unmount.
M17's browser scenarios passed in PR #21 CI before merging. M18's two new
browser scenarios are enabled but remain blocked locally by Chromium launch
permissions.

Follow-up, 2026-11-09: [M17 runtime recovery](TESTING-M17.md) adds a bounded
recovery notice, a Status approval check and protection against queued
notifications after disconnect. Tests failed before both changes. A further
characterization preserves an uncertain swap across wallet disconnect and
remount. M16's browser suite passed in PR #20 CI before merging; M17's two
new browser scenarios remain blocked locally by Chromium launch permissions.


Follow-up, 2026-11-09: [M16 runtime readiness](TESTING-M16.md) closes the
connect-time signing check gap and fixes the runtime metadata loading race.
Tests were observed failing before both behavior changes. The real SDK
upgrade test and cancellation checks supplement that evidence. M15's browser
suite subsequently passed in PR #19 CI before its merge; M16's new browser
scenario is still blocked locally by Chromium launch permissions.

Follow-up, 2026-11-09: [M15 secondary page loading](TESTING-M15.md) records
the next iteration, its test-first evidence, smaller first load and final
validation: 2,832 passing tests, 100% coverage and 15 passing release guards.
Its six new browser scenarios remain blocked locally by Chromium launch
permissions; they are included in the standard browser suite.

Follow-up, 2026-11-03: the [explorer footer link](EXPLORER-INTEGRATION.md)
was added through six failing acceptance tests, then implementation.
The full, unfiltered `npm run check` now passes here: 65 files, 1,824 passed
tests, two fixture-dependent skips and 100% application coverage in all four
metrics. This includes the two socket suites that were blocked during the
original review below. It does not establish live testnet or relayer delivery.

Follow-up, 2026-11-03 (M4 wallet review fixes): each item has a red commit
(failing tests) followed by a green commit. Open reviews are now closed only when
the (address, source) pair changes, not when an extension hands back a new
signer object (refresh, cross-tab reconnect). A remembered address with no
remembered extension matches no account. Ethereum wallets that announce after
the request win over `window.ethereum`. Both pickers are listboxes with arrow,
Home and End keys and focus on the list when opened. A 4902 nested in
`data.originalError.code` triggers add-chain.

This review covers the application on `feat/hyperbridge-swap`, including the
existing testnet HyperFungibleToken integration. Behavior changes were made
through failing regression tests, minimal implementations, then refactoring.
Additional characterization tests exercise existing adapter and UI behavior.

## Findings fixed and functionality completed

| Area | Result | Regression coverage |
|---|---|---|
| Connection lifecycle | Duplicate disconnect events share a retry. Late APIs and head subscriptions are disposed. A runtime-subscription failure closes its API during initial startup and reconnect. | `test/chain/client.test.ts`, `test/chain/verifyAndSession.test.ts` |
| Signed status | Fetching, signature verification, expiry, future dates, minimum commit, authenticated rollback protection, periodic refresh and pre-approval refresh are implemented. Another tab cannot replace a signed halt with different content at the same sequence. | `test/chain/statusClient.test.ts`, `test/ui/signedStatus.test.tsx` |
| Final signing guards | Swaps, deposits and moves stop on account changes, cancellation or a status halt before the wallet request. Withdrawals retain their separate status policy. | Controller tests under `test/ui/` |
| Staged swaps | Navigation and reload retain a checkpoint. Recovery verifies finality, signer, exact call, token pair and recipient before using actual proceeds. Late hashes remain recoverable after returning to the move screen. | `test/ui/bridgeScreens.test.tsx`, `test/chain/bridgePolkadex.test.ts` |
| Duplicate prevention | Completed inbound swap legs cannot be offered again after navigation or reload. Pending and mismatched transactions never authorize a retry. A verified failed swap can explicitly return to setup for a new review and approval. | `test/ui/bridgeController.test.ts`, `test/ui/bridgeScreens.test.tsx` |
| Move history | Multiple moves persist, older records can be rechecked without replacing the active move, and Activity exports/imports both local and bridge records. Imported completion claims require chain verification. | `test/unit/bridgeHistory.test.ts`, Activity and bridge screen tests |
| Import validation | Oversized/unreadable imports report rejection; arrays cannot masquerade as Ethereum addresses through JavaScript string coercion. | `test/ui/screens.test.tsx`, `test/unit/bridgeHistory.test.ts` |

Representative observed red/green cycles:

- Runtime-subscription cleanup: four new regressions failed because abandoned
  APIs remained open; all 33 connection tests passed after the fix.
- Cross-tab status conflict: the new regression incorrectly authorized a
  swap before the fix; all 23 status-client tests passed afterward.
- Failed-swap retry: four controller cases and the UI acceptance test failed
  before implementation; all 86 tests in the two affected suites then passed.
- Imported address types: two regressions accepted invalid arrays before the
  fix; all 72 history/parser cases passed afterward.

The tests also cover RPC failures, stale and out-of-order results, storage
failures, wallet rejection, account/network changes, fee changes, approval
reset, missing events, exact-output swaps, both bridge directions, and UI
keyboard and focus behavior.

## Final local validation

- Node 22.23.4; strict TypeScript check passed.
- 1,805 tests passed across 63 files; two existing fixture-dependent cases skipped.
- Application coverage: 3,980/3,980 lines, 5,516/5,516 statements,
  4,989/4,989 branches and 1,106/1,106 functions: all 100%.
- Coverage includes every runtime `.ts` and `.tsx` file under `src/`, including
  chain adapters, wallets, controllers and React screens. Only declaration
  files are excluded. No coverage-ignore comments were introduced.
- Production build and all 11 release guards passed.
- `npm audit --audit-level=moderate`: zero vulnerabilities.
- Two production builds were byte-identical across all 21 output files.

The offline-capable coverage command used here is:

```sh
npm run test:coverage -- --exclude test/chain/provider.test.ts --exclude test/chain/spikes-offline.test.ts
```

The two socket integration suites require local port binding, which this
implementation environment does not permit. They remain enabled in
`npm run check` and must run on the other machine. This limitation does not
exclude any application source from coverage.

The configured URL is still `wss://polkadex-testnet.polkadex.ee`.
The live diagnostic again stopped at DNS with `ENOTFOUND` here. No live
wallet transaction or relayer delivery was performed. Mocked tests and
metadata fixtures do not establish a working deployed bridge.

## Deployment and acceptance work still required

- Run `npm run check`, `npm run diagnose` and `npm run diagnose:bridge` on the
  machine with network and socket access.
- Run the small test-token transfers and wallet/browser checks in
  [TESTING-BRIDGE.md](TESTING-BRIDGE.md), including reload between both legs.
- Configure the signing public keys and publish valid signed status files
  before production approvals can work. The client is implemented; operator
  key issuance, offline signing tooling and hosting are separate work.
- The node/contract fee interfaces, exact token registrations and relayer
  must be deployed and working. Mainnet remains blocked by its missing values.
- Automatic timeout-proof construction, self-delivery and refund submission
  remain outside this testnet flow. The app never labels a delayed delivery
  refunded merely because time has passed.
