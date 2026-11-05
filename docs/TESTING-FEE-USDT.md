# Testing the network fee in tUSDT (spike S3, FR-S7)

Question this answers: can a swap pay its network fee in tUSDT on the
testnet, through the `ChargeAssetTxPayment` extension with the asset
`WithId(777001)`? Until it is proven for a wallet, the app keeps
`features.feeInUsdt` off (decision 38) and a wallet with no PDEX cannot swap.

## What the script does

`scripts/spikes/fee-in-usdt-check.mjs` builds the swap the app would build and
runs each step that spends nothing, printing what each returned:

1. `extension`: the fee-asset field shape in the chain's own metadata.
2. `paymentInfo in PDEX` and `paymentInfo in tUSDT`: the fee both ways.
3. `sign with the fee asset`: the swap signed by your dev account, fee asset
   `WithId(777001)`, nonce read from the chain.
4. `dry run`: `system_dryRun` of that signed swap. This is the step that
   proves the chain accepts paying the fee in tUSDT. Public nodes often refuse
   `system_dryRun` as an unsafe method; if so it prints the refusal and the
   run fails, and the proof needs `--submit` on a node that allows it or the
   wallet test below.
5. `submit`: only with `--submit`, and never after a failed step.

It changes no configuration. The flag stays off.

## Run it on your Mac

Use a throwaway testnet account that holds a little tUSDT and, to make the
point, no more PDEX than the 1 PDEX minimum. The secret goes in the
environment for one command; it is not read from a file, not printed and not
committed. The first command prints your Node version: it must be 22.10 or newer within Node 22.

```sh
node --version
npm ci --ignore-scripts
FEE_CHECK_SURI='<dev account secret>' \
  node --experimental-strip-types scripts/spikes/fee-in-usdt-check.mjs --usdt 1
```

Add `--pdex 1` instead of `--usdt 1` to sell PDEX, `--protection 50` for the
price protection in basis points, `--rpc <wss url>` for another endpoint, and
`--submit` to send the swap for real on the testnet. Exit code 0 means every
step passed.

## Reading the result

| Line | Pass means |
| --- | --- |
| `extension: ok` | the runtime's fee-asset field matches what the app encodes |
| `paymentInfo in tUSDT: ok` | the node quotes a fee in tUSDT |
| `sign with the fee asset: ok` | the call can be signed with the fee asset |
| `dry run: ok` | the chain accepts the swap with the fee paid in tUSDT |
| `submit: sent, hash ...` | included on chain; look the hash up in the explorer |

Send the whole output back. A pass here proves the chain side only. Each
wallet (Talisman, SubWallet, Nova and the others the app offers) must still
sign the same call from its own screen before its name goes on
`features.feeInUsdt.walletAllowlist`; that wallet pass is a separate round
using the app with the flag turned on in a local development build.
