# Explorer integration

Reviewed 2026-11-03 against the public explorer and the local `pdexplorer`
source. The explorer enhancements below are proposals, not deployed features.

## Implemented in Polkapool

The shared footer links to https://explorer.polkadex.ee/ on Swap, Pool,
Activity, Status, Help and the unknown-page screen. It opens in a new tab with
`noopener noreferrer`, a visible external-link icon, a screen-reader new-tab
notice and a 44-pixel minimum touch target. It requires no connected wallet.

On mainnet, finished swaps and pool changes link to their transaction page and
the wallet menu links to the account page (#123, decision 306). Each link names
the final block and the hash, checked on the live explorer on 2026-12-23.

The label says **Polkadex explorer (mainnet)**: that public site currently
identifies itself as mainnet. The app's testnet transaction and account URL
templates stay unset. A testnet transaction must never point at mainnet simply
because its hash has the same format. The link does not transmit an account,
transaction hash, RPC address or swap form values.

Strict TDD: six route-level acceptance cases first failed because the footer
link did not exist. The same cases passed after implementation. The focused
screen, hash-navigation, transaction-view and copy suites then passed 600 tests.

Final validation: `npm run check` with Node 22 passed, including all 65 test
files (1,824 passed, two fixture-dependent cases skipped), 100% application
coverage for lines/statements/branches/functions, strict TypeScript, the
production build and all 11 release guards. This run included the two socket
integration suites previously blocked by the execution environment.

## Recommended explorer work, in implementation order

| Priority | Feature | User benefit |
|---|---|---|
| 1 | Explicit mainnet/testnet selection and stable transaction links | A Polkapool "View transaction" link opens the correct chain and record directly. |
| 2 | Readable swap and pool receipts | Show tokens paid/received, actual amounts, recipient, network fee and result; show pool shares added or removed. |
| 3 | Shareable cross-network transfer tracker | Show where a move is waiting, destination receipt and links to both networks. |
| 4 | Account activity for swaps, pool changes and moves | Recover history across browsers and devices, with filters and CSV/JSON export. |

### Network-aware links and durable lookup

The current explorer routes accept `/tx/<block>/<hash>` (with `/extrinsic/`
as an alias) and `/account/<address>` in `pdexplorer/script.js`. Its README
documents `/api/extrinsic-by-hash/:txHash` as a bounded recent-block scan;
a missing result does not prove that an old transaction never happened.

Add an indexed hash lookup and a chain-specific URL contract. Bind every
lookup to a known genesis hash and reject a mismatched chain. Use an explicit
testnet deployment or a validated network selector; an arbitrary `rpc=` URL
must not silently select the chain. Agree and deploy the URL contract before
populating Polkapool's testnet explorer templates. Preserve block-plus-hash
links for records with known inclusion blocks, and disclose indexing gaps.

### Human-readable receipts

Decode `AssetConversion.SwapExecuted`, `LiquidityAdded` and `LiquidityRemoved`
using the metadata at the event's block. Show exact actual amounts, canonical
asset IDs, decimals, owner/recipient, fees and finalized outcome. Keep raw
call/event details expandable. Never infer a successful swap from a transfer
event or a submitted transaction alone.

### Cross-network delivery tracker

Use the source/destination chain identities and ISMP message commitment to
correlate the HyperFungibleToken send event, relayer processing and destination
receipt. Verify recipient and asset mapping. Derive status from confirmed
chain events; report indexing lag and last-checked time separately.

User-facing steps can be "Sent", "Waiting for delivery" and "Received".
Only display "Refunded" after an actual refund event. Time passing alone
must not change a delayed transfer into a failure or refund. Show actual
source and destination amounts, fees and links to each network's record.

The explorer can independently verify the transfer leg. Linking an additional
local swap into the same journey requires its transaction hash and explicit
verification of its signer, recipient, pair and ordering. Do not correlate
unrelated transactions just because their amounts look alike. A staged swap
can still require a further user approval after tokens arrive.

### Account activity and return to Polkapool

The explorer's documented transaction feed primarily indexes balance
transfers; swap and bridge events need dedicated indexing and normalization.
Use integer base units internally, paginate history and show index coverage.
Viewing an address or receipt should not require connecting a wallet.

Add a "Return to Polkapool" link using known app origins and the matching
network. A future "Continue swap" link may prefill a reviewable form, but
Polkapool must recheck delivery, balances and price and require a fresh
approval. Explorer data or URL parameters must never authorize spending.
