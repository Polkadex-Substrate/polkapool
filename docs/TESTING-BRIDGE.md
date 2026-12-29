# Hyperbridge swaps on testnet

The Swap screen now offers **On Polkadex** and **Other Networks**. The latter
supports Sepolia to Polkadex followed by a separately reviewed local swap,
and a local swap followed by moving its finalized, actual proceeds to Sepolia.
Moving the same asset without swapping is also supported. There is no server
custody, automatic second signature or atomic cross-chain swap promise.

## Start and check readiness

Run from the repository root (the `polkapool` checkout):

```sh
node --version
npm ci --ignore-scripts
npm run diagnose
npm run diagnose:bridge
npm run dev
```

Use Node 22.12 or newer within Node 22 (on macOS with Homebrew, put
`node@22` first on `PATH` if another version is the default). `diagnose:bridge` is read-only and uses
the same Polkadex environment override as the development app. It reports
each asset independently and exits nonzero if either route is unavailable.
An unavailable USDT route does not prevent a ready PDEX route from being used.

The configured Polkadex URL remains `wss://polkadex-testnet.polkadex.ee`.
The public Sepolia RPC and host are in `src/config/bridge.ts`; the host is
also listed in `src/config/contracts.ts`. No keyed RPC or indexer is required.
The Sepolia host was taken from the exchange frontend's testnet configuration;
the app checks each registered HFT contract's `host()` against it before use.

## Runtime 394 readiness check (run this first)

Testnet moved to runtime 394 on 2026-11-08. The app keeps its capability
gate: **Other Networks** opens only when the live metadata has the HFT send
call and the `IsmpParams` `BridgeFees`, `FeeCollector` and `Coprocessor`
storages, and each route still checks its registration both ways. Before
anyone tests a transfer, run the read-only check from the repository root:

```sh
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs
```

To save a fresh v14 capture separately, run this optional command.

```sh
out=$(mktemp -d) &&
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs --write --out "$out"
```

It needs no wallet and no secret, and sends nothing. It prints the spec
version; whether `Ismp`, `IsmpParams` (with the `BridgeFees` entries and the
`FeeCollector` value), `HyperFungibleToken` and `TokenGateway` are present;
the HFT registrations for Sepolia and so which local asset an arrival of the
tUSDT contract mints (it must be `777001`, the pool asset; on 393 it was `6`);
the `send` call signature (recipient and timeout types); and READY or NOT
READY. It exits 0 only when the gate would open, both PDEX and the pool
USDT are registered both ways and both have a bridge fee set.

The optional command writes `metadata-394.json` for spec 394 in the new
temporary directory. Keep the committed capture of block 149531, which
includes v14, v15 and v16 (#101). Running `--write` without `--out` can
overwrite that fixture. Check the event layout with
[test/chain/bridge394Events.test.ts](../test/chain/bridge394Events.test.ts).
Share the readiness output privately with the CTO team before live testing.

The first run on 2026-11-09 printed "registered but does not map back; NOT
READY" for both tokens. That was the check misreading storage, not the
chain: it read each stored value as plain hex, so the contract kept its SCALE
length byte (`0x50`, 20 bytes) and the asset ids and fees were read the wrong
way round. It now decodes values from SCALE bytes; on the same live values
it says READY (tests use them, `test/fixtures/storage-394.json`). The app
itself reads storage through polkadot.js and never had this fault (tested
against the 394 metadata and these values).

Chain team notes for 394 (2026-11-08): tUSDT is asset `777001` with 6
decimals. The runtime does not yet check the Ethereum address length, so the
app refuses any recipient that is not exactly 20 bytes (0x and 40 hex
characters) before a review, and again at the call it encodes. Sends use
timeout 0 (no deadline, see below). Some chain swap fixes come later, so very
large amounts and pool creation may change a little; the app's limits stay as
they are (DECISIONS 190). The [Polkadex testnet faucet](TESTNET-FAUCET.md) supplies PDEX and pool tUSDT. The testnet swap includes a claim form when the updated app is deployed.

## Live testnet run sheet (runtime 394)

What the live testnet holds on 2026-11-09 (the CEO's readiness run): spec
394, transaction version 3, genesis matching the app. Bridge fees
(`IsmpParams.BridgeFees`, to Sepolia `11155111`): tUSDT `777001` is
1,000,000 base units, which is **1 tUSDT** at 6 decimals; PDEX `0` is
6,000,000,000,000, which is **6 PDEX** at 12 decimals. Fee collector
`esnDPLH736mkWfgPXdvz5tpb5Vqs2prstqMBbPY6FnCNFDAgR`. Decimals: tUSDT 6 on
both sides; PDEX 12 on Polkadex and 18 on Sepolia. PDEX moves are already
offered in the app (the token list has PDEX and tUSDT); this run uses tUSDT
only.

What the 1 tUSDT fee means: it is the Polkadex side's fee for moving tUSDT
out, set by governance and read live at every review. The app shows it as
"Move fee", adds it to the amount ("Amount plus move fee") and requires your
tUSDT balance to cover amount + 1 tUSDT + the token minimum, plus PDEX for
the network fee. Check that the chain takes the fee on top of the amount
on the build under test (see [Deployment requirements](#deployment-requirements)).
If the connected account is the fee collector, the fee shows as 0. Moving in,
the fee is the Sepolia contract's own `feeOf`, shown in that review.

Timeout 0: testnet sends carry timeout 0, which in Hyperbridge means no
deadline. A transfer cannot expire, is never refunded by timeout, and the
review says "None. This move cannot expire." If it is never delivered it
stays waiting; nothing comes back on its own.

Before you start, on your Mac, from the polkapool checkout:

```sh
git log -1 --oneline
node --experimental-strip-types scripts/spikes/bridge-394-check.mjs
npm run dev
```

The check must end with READY and print "Bridge fee for USDT (pool asset)
777001: 1 tUSDT" and "Bridge fee for PDEX (native) 0: 6 PDEX". Stop if it
says NOT READY and send the output to the CTO team.

You need: a Polkadex testnet account with at least 3 tUSDT and some PDEX (3
PDEX covers the one-PDEX minimum and network fees), and an Ethereum wallet on
Sepolia with enough Sepolia ETH for the return leg. Check the tUSDT
balance on Sepolia too. Step 1 delivers 1 tUSDT. Step 5 needs 0.5 tUSDT
plus the move fee quoted on Sepolia. With a 1 tUSDT fee, you need at
least 0.5 tUSDT on Sepolia before step 1. Recheck the fee in step 5 and
stop if the balance does not cover the amount plus the fee.

1. Polkadex to Sepolia, 1 tUSDT. Open the app, Swap, **Other Networks**.
   Direction "Polkadex testnet to Sepolia", token tUSDT, amount 1,
   receiving address your Sepolia wallet (connect it, or type it and tick
   "This is my address on Sepolia"). Review must show: Move fee 1 tUSDT,
   Amount plus move fee 2 tUSDT, Tokens you get when they arrive 1 tUSDT,
   Fee to deliver the funds in PDEX, network fee in PDEX,
   Time limit "None. This move cannot expire.", Token gateway
   contract `0x48224cdca08dbeb1b388ad1d408584c23e33db3b`. Approve once in
   the Polkadex wallet.
2. Check "Reference from the wallet you used" (sending hash). While the
   sending network is still checking, expect "Waiting for the sending
   network to confirm this in full." Once finalized, look for "Reference
   to check if the funds arrived" (delivery reference). While receipt is
   pending, expect "Sent. We still need the receiving network to confirm
   that the funds arrived." Delivery can take 20 minutes or longer.
   Your Polkadex tUSDT should drop by 2 (1 moved, 1 fee). Write down the
   before and after balances.
3. Find it on Polkadex. There is no testnet explorer of our own
   (explorer.polkadex.ee is mainnet only). Open Polkadot.js Apps on the
   testnet,
   https://polkadot.js.org/apps/?rpc=wss%3A%2F%2Fpolkadex-testnet.polkadex.ee#/explorer
   and search the block that included the sending hash (Activity shows
   it); the extrinsic is `hyperFungibleToken.send` with a
   `hyperFungibleToken.TokenSent` event (from, to, amount, dest,
   commitment; the commitment is the delivery reference) and a
   `hyperFungibleToken.BridgeFeePaid` event whose fee must be 1000000 for
   asset 777001, paid to the collector above.
4. Find it on Sepolia. On https://sepolia.etherscan.io open your receiving
   address and select Token transfers. Look for 1 tUSDT from ERC-20
   `0xefead3fd6e56a1721789eef2f23865d137f4ae69` once delivered. The app
   shows "Received" only after the destination receipt, never from the
   balance alone. Check that Copy, Add to wallet and both explorer links
   use this ERC-20. The gateway in step 1 handles the transfer. The
   receiving address is still your Sepolia wallet. With a test fixture,
   paste the copied tUSDT address as a PDEX recipient. Confirm the app
   refuses the contract before it requests a fee or a signature.
5. Sepolia to Polkadex, 0.5 tUSDT. Direction "Sepolia to Polkadex
   testnet", token tUSDT, amount 0.5, receiving address your connected
   Polkadex account. The review shows the Sepolia contract's move fee
   in tUSDT. It shows the fee to deliver the funds and the network fee
   in ETH. If a nonzero spend limit is too low, the app asks you to reset it
   to zero first. Review any new limit separately. Wait for each confirmation
   and review again before the send. Permission alone moves no tokens.
6. Find the send transaction on https://sepolia.etherscan.io using its
   sending reference. Check for Success and the token gateway from step 1
   in the To field. Any separate spend limit transactions go to the
   tUSDT ERC-20 from step 4.
   Then on Polkadex, once delivered: Polkadot.js Apps (link above),
   Network, Explorer, recent events, `hyperFungibleToken.TokenReceived`
   with your account as beneficiary; your tUSDT (asset 777001, never
   another asset) rises by what the review said you receive.
7. Send the CTO team: the check output, both reviews (screenshots), the four
   references, the balances before and after on both sides, and the time
   each leg took. Report at once if a fee other than 1 tUSDT was taken, if
   it was taken out of the amount rather than on top (Sepolia receives less
   than 1 tUSDT), or if an arrival credited any asset other than 777001.

If a leg has not arrived after a day: do not send again. Copy the support
code from Activity and send it with the references.

## Scripted round trip

`scripts/spikes/bridge-live-roundtrip.mjs` produces the Sprint 7 evidence
(ROADMAP S7-2, S7-3, S7-4, S7-9) without the UI. It moves tUSDT from the
Polkadex testnet to Sepolia and back through the app's own code: the
Polkadex side uses `src/bridge/polkadex.ts` (route, the encoded
`HyperFungibleToken.send` with asset 777001, destination `Evm` 11155111, a
20-byte recipient, timeout 0 and the configured relayer fee, the submit
path, the finalized source read and the destination receipt), the Sepolia
side uses `src/bridge/evm.ts` (route checks, `feeOf`, the approve and send
calls, the final receipt and the delivery receipt), and every amount rule
comes from `src/core/bridge`. A delivered move therefore proves the app's
own encoding on both networks, not a hand-written copy of it.

Without `--send` it is a dry run, the default, and nothing is signed or
sent. With `--send` every check below must pass, the amounts must be within
the live cap, and you type the confirmation the script shows; then each leg
that passes its own checks is sent and watched until the receiving balance
rises and the destination receipt is read, or until `--watch-minutes`
(default 90). The watch limit stops only the watching: the transfer itself
has timeout 0, never expires and is never refunded, so a leg that was not
seen arriving must not be sent again.

### What the dry run checks

Before any leg, the script reads and prints, sending nothing:

- the Polkadex chain: the configured testnet genesis (it stops at once on
  any other), the chain name `Polkadex Soak Testnet 3` and runtime 394 (any
  other name or runtime refuses a live run: a new runtime needs the send
  encoding reviewed again);
- the readiness check (as `bridge-394-check.mjs`) and the app's start-up
  self-check;
- the Sepolia chain id against the configuration, and that the configured
  Sepolia host and the tUSDT and PDEX token contracts have contract code (each
  leg then checks its route contract's host, pause, underlying token and
  decimals, as the app does);
- the signed status file at the testnet site, verified as the app verifies
  it (2 of 3 signatures, and a sequence not below this build's minimum,
  `status.minSeq`, DECISIONS 264). A move the app would not start (`moveOut`
  or `moveIn` switched off, or a file that cannot be verified) refuses a live
  run in that direction. The script never overrides the status file: a move
  the app would refuse, the script refuses too (DECISIONS 274). With
  `--send` the file is read again just before each signing call (the out
  send, each token permission and the in send): a file that now refuses the
  move stops the run before that call, and the refused leg is saved to the
  evidence file. Like the app, the script remembers the highest signed
  sequence and its exact contents for the whole run (DECISIONS 288), so a
  file read later may not go below it or carry different contents at it;
- the Relayer check (issue #168), below;
- for each leg: the balances of the two throwaway accounts on both sides, the
  move fee (`BridgeFees` out, the Sepolia contract's `feeOf` in), the network
  fee estimate with the app's buffer, the minimums, every refusal rule, and the
  exact call the app would send;
- the live cap: 5 tUSDT per leg (DECISIONS 279), the amount typed for each
  leg with the move fee not counted. With `--send`, a leg over it stops the
  run at once, before anything is read.

It ends with "A live run (--send) would send the legs above after you type:
SEND 3 tUSDT" (with the default amounts and one run), or with every reason a
live run would be refused now.

### Relayer check

Both directions are checked on every run, from final chain data only, over
the last 72 hours (`--relayer-hours` from 1 to 720 widens or narrows it):

- out, Polkadex to Sepolia: the Polkadex ISMP request counter
  (`Ismp.Nonce`) is searched block by block in halves to find the newest
  requests to Sepolia and their commitments; the Sepolia host's receipt
  for each (the read the app makes) says whether it was delivered, and the
  host's log for that commitment gives the Sepolia block, time and the
  relayer account that delivered it;
- in, Sepolia to Polkadex: the tUSDT and PDEX contracts' `Sent` logs to
  Polkadex give the newest commitments; the Polkadex ISMP receipt for each
  (the read the app makes) says whether it was delivered, and a search in
  halves over final blocks finds the block, time and relayer.

For each direction the [relayer check](../scripts/spikes/lib/relayer.ts)
follows every request in the window. It reports the last delivery, the
newest and the oldest request still pending, and one verdict. Read the conditions in order.

| Verdict | First matching condition |
| --- | --- |
| UNREADABLE | A required chain read failed, a request has no matching event, the time limit passed, or the window holds more requests than the check can follow. |
| NOT OBSERVED | No delivery was found in the window. |
| WAITING | Any request in the window is still pending after more than 60 minutes. |
| NOT OBSERVED | The last delivery is too old (default 24 hours, set by `--relayer-max-age-hours` from 1 to 720). If the arrival time is unknown, the check uses the send time. |
| RUNNING | The last delivery is recent enough and every request in the window is delivered or has waited at most 60 minutes. |

A newer success does not hide an older pending request (decision 307). A
request older than the window is not seen. The window is 72 hours by default
and 336 hours (14 days) in the daily check, so find the cause of a WAITING
day and confirm the delivery. To verify
[recovery](#cancelled-sepolia-delivery), look up the original commitment.

A live leg needs RUNNING for its own direction. For anything else the script
says how to check by hand (the Sepolia host contract's recent
`PostRequestHandled` events on Sepolia Etherscan, the Polkadex explorer's
`ismp.PostRequestHandled` and `hyperFungibleToken.TokenReceived` events, and
the relayer server's log) and does not send.

The Sepolia reads go back over the whole window, so the check needs a
Sepolia node that keeps that history. The app's default Sepolia node refuses
most logs older than about a day and a half (error 4444, "pruned history
unavailable"), and the check then says UNREADABLE. Pass
`--sepolia-rpc https://sepolia.gateway.tenderly.co`. That gateway answers
HTTP 429 when reads come quickly, so the script, and not the app, tries such
a read again up to 4 times, after the gateway's Retry-After or else 1, 2, 4
and 8 s (issue #188), and prints one line for each wait. A send
(eth_sendRawTransaction) is never sent again: a 429 on it stops the leg as
before. On a quiet testnet the last delivery each way may be
days old: widen `--relayer-hours` and `--relayer-max-age-hours` together, for
example 264 each for the last 11 days.

### Accounts and test funds

Use two throwaway accounts that nothing else touches during a run, never a
real one: a new Polkadex testnet account (a new account in the Polkadot.js
extension; keep its mnemonic) and a new Sepolia account (a new account in
the Ethereum wallet; export its private key). The fee placement is read from
balance changes, so any other activity on either account during a leg makes
that leg inconclusive.

- Polkadex testnet: the faucet gives 10 PDEX and 100 tUSDT per address per
  24 hours. Use **Get test tokens** in the testnet swap footer
  (docs/TESTNET-FAUCET.md) with the Polkadex address; if it is unavailable,
  ask the chain team. One default round trip needs about 3 tUSDT (2 out plus the 1
  tUSDT move fee) and well under 1 PDEX of network fees above the 1 PDEX
  minimum. With the default amounts each run costs 2 tUSDT net (the 1 tUSDT
  move fee on each leg; the in leg returns 1 of the 2 that arrived), and the
  last run still needs 3 at its start plus the 1 base unit the account keeps
  alive: 2 x runs + 1, so ten runs need about 22 tUSDT (the faucet's 100
  covers it). For other amounts, take the amount plus the move fee, per run,
  times the runs, and add the fee of the last run's in leg.
- Sepolia: ETH from any public Sepolia faucet, sent to the Sepolia address
  the script prints; 0.05 ETH covers the token permission and ten sends.
  The Sepolia account needs no tUSDT to start: the outbound leg delivers it.

### Commands

On your Mac in zsh, from your polkapool checkout. The script is on the
branch `feat/s7-live-roundtrip-2` until it is merged (after the merge,
`main`); the branch must be on GitHub first. Put the two throwaway addresses
in `PDX` and `SEP` once, in the same terminal window:

```sh
git fetch
git checkout feat/s7-live-roundtrip-2
git log -1 --oneline
npm ci --ignore-scripts
PDX='paste the Polkadex testnet address here'
SEP='paste the Sepolia address here'
node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs --polkadex-address "$PDX" --sepolia-address "$SEP"
```

That is the dry run. With both addresses it asks for no secret. Read the
chain lines, the status line, the Relayer check and each leg, and send the
printed summary and the evidence file to the CTO team. The first dry run of
both directions on a new Sepolia account says "not enough tUSDT on Sepolia"
for the in leg: that is expected until the outbound leg has delivered.

A live run sends at most 5 tUSDT a leg (the live cap, DECISIONS 279). Start
one only once the status file allows moves and the dry run says a live run
would be allowed. First out:

```sh
node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs --direction out --polkadex-address "$PDX" --sepolia-address "$SEP" --send
```

It asks for the Polkadex secret (mnemonic or URI) and the Sepolia private key
at a hidden prompt; nothing is shown while typing or pasting. It checks that
they belong to `$PDX` and `$SEP`, runs every check again, prints what it will
send, and asks you to type the confirmation, for example `SEND 2 tUSDT`.
Anything else stops it with nothing sent. When the out leg has been
delivered, the same command with `--direction in` sends tUSDT back.

Use the hidden prompt above. Only if it does not work in your terminal, the
secrets can come from two environment variables instead,
`POLKAPOOL_RT_POLKADEX_SECRET` and `POLKAPOOL_RT_SEPOLIA_KEY`. Paste the whole
block below at once: the parentheses run it in a subshell, so the variables
exist only for this one run and are gone when it ends, also when you stop it
with Ctrl-C. `read -rs` keeps them off the screen and out of the shell
history:

```sh
(
  read -rs 'POLKAPOOL_RT_POLKADEX_SECRET?Polkadex secret: '; echo
  read -rs 'POLKAPOOL_RT_SEPOLIA_KEY?Sepolia private key: '; echo
  export POLKAPOOL_RT_POLKADEX_SECRET POLKAPOOL_RT_SEPOLIA_KEY
  node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs --direction out --polkadex-address "$PDX" --sepolia-address "$SEP" --send
)
```

Never put a secret in a file in the repository, on the command line or in a
command you paste. The script never reads a key file, removes both variables
from its own environment as soon as it has read them, never prints a secret
(an unexpected argument is named by its position only), and refuses to write
an evidence file that would contain one.

For the delivery times (S7-9), once one round trip has worked:

```sh
node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs --runs 10 --polkadex-address "$PDX" --sepolia-address "$SEP"
node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs --runs 10 --polkadex-address "$PDX" --sepolia-address "$SEP" --send
```

The confirmation for ten runs of the default amounts is `SEND 30 tUSDT`.

Each run is one leg out, then one leg in. With `--send` the first leg that
is not delivered stops the script: nothing more is sent while a move is
unsettled. Other options: `--amount 3` sets both amounts, `--amount-out 2`
and `--amount-in 1` set one each (the defaults), `--watch-minutes 120`,
`--rpc` and `--sepolia-rpc` for other public endpoints (`--help` lists
them). The Relayer check needs a Polkadex node that keeps old state and a
Sepolia node that keeps old logs (Relayer check, above).
Exit code 0 means a dry run with nothing refused and no check problem, or
every leg delivered.

The Polkadex transaction hash (out), each Sepolia transaction hash (the
token permission and the send) and the delivery reference are printed and
saved to the evidence file the moment each is known, before the script waits
for delivery, and the file is rewritten whole (temporary file, then rename)
after each step. If a run is interrupted, the file and the console still hold
every reference: check those, and do not send the move again. The evidence
file `bridge-roundtrip-*.json` is ignored by git; keep it out of commits.
Endpoints appear as scheme and host only, never with a path or key.

### What it refuses

A live run sends nothing when: a leg's amount is over the 5 tUSDT live cap;
any check above has a problem; the status file does not allow the move; the
Relayer check is not RUNNING for that direction; or the typed confirmation
does not match. Each leg is also stopped before it is signed when the status
file, read again just then, no longer allows the move. The status file is
refused, before the confirmation or before the next signing call, in these
cases too (DECISIONS 288), each printed after "not verified (rollback: ...)":

- its sequence is below this build's minimum ("sequence 2 is below this
  build's minimum sequence 3"), on the first read too;
- its sequence is lower than one already read in this run ("sequence 2 is
  lower than sequence 3 read earlier in this run"), for example when the
  site goes back to an older file after a newer one was read;
- two different signed files carry the same sequence in this run ("two
  different signed files carry sequence 3 in this run"). After that only a
  file with a higher sequence is accepted.

Then, before anything is signed, a leg is refused (and
nothing is sent) when: the readiness check (the same as
`bridge-394-check.mjs`) or the app's start-up self-check fails; the
connected chain's genesis is not the configured testnet genesis (checked
right after connecting), or its name or runtime is not the expected one; the
configured timeout is not 0; the amount is over the advisory cap; out, the account's tUSDT
above its minimum does not cover the amount and the move fee, or its PDEX
above the 1 PDEX existential deposit does not cover the network fee with
the app's 20% buffer; in, the Sepolia tUSDT does not cover the amount and
the Sepolia contract's fee, the Sepolia ETH does not cover the gas at the signer's headroom
(25% on the estimate and 25% on the price, about 1.56 times the estimate)
and the delivery fee, or the receiving Polkadex tUSDT account is
frozen or blocked. The local Sepolia signer applies the same check again at send time. Every
network read has a time limit (a minute by default) and is tried again at the
next poll; `--watch-minutes` bounds the whole watch.

### The evidence file

Every run (dry or sent) writes `bridge-roundtrip-<UTC time>.json` in the
current directory and prints a short summary. Send both to the CTO team.
It holds addresses, references, balances, fees and times; no secret, and
the endpoints as their host only.

| Field | What it proves |
| --- | --- |
| `readiness.ok`, `readiness.lines` | S7-2: the readiness check's verdict and lines (spec, fees, registrations). |
| `checks.lines`, `checks.problems` | The chain name, runtime and genesis, the Sepolia chain id, the contracts, the status file and the Relayer check lines; what is wrong now. |
| `checks.relayer` | Issue #168: per direction, the newest message, the last delivered one and the oldest one not delivered, with blocks, times, commitment and relayer. |
| `checks.live` | Whether a live run was allowed, every reason it was not, and the confirmation it needed. |
| `checks.keys` | Where the secrets came from: none (dry run with addresses), the environment or the prompt. Never the secrets. |
| `network.spec`, `network.genesis` | Which runtime and chain the run used. |
| `legs[].notes` | The encoded Polkadex call, or the Sepolia send call and value, as the app built them; the minimums. |
| `legs[].references.send` | S7-3: the sending reference (Polkadex extrinsic or Sepolia transaction hash). |
| `legs[].references.commitment` | S7-3: the delivery reference (the Hyperbridge commitment). |
| `legs[].references.approvals` | The Sepolia token permission transactions, if any. |
| `legs[].balances.before`, `.after` | S7-3: token and gas balances of the sender and the recipient, base units (`units` gives symbols and decimals). |
| `legs[].amountSent`, `.expectedReceived` | What was sent and what the app said would arrive. |
| `legs[].observed.debit`, `.credit` | What left the sender and what reached the recipient, in base units. |
| `legs[].fees.tokenFee` | The configured move fee: `BridgeFees` out, the Sepolia contract's `feeOf` in. |
| `legs[].fees.eventFee` | Out only: the fee in the chain's own `BridgeFeePaid` event. |
| `legs[].observed.feeObserved` | Debit less credit, in sending units: the fee actually taken. |
| `legs[].feePlacement`, `summary.out.answer`, `summary.in.answer` | S7-4: `onTop` (debit = amount + fee, credit = amount), `fromAmount` (debit = amount, credit = amount less the fee), `noFee`, or `inconclusive` (anything else); the answer is given only when every arrived leg agrees. |
| `legs[].times.secondsToArrive` | S7-9: seconds from just before sending until the receiving balance rose. |
| `legs[].times.secondsToConfirm` | Seconds until the destination receipt was read at a final block (Sepolia finality adds about 13 minutes out). |
| `summary.out`, `summary.in` | Legs, delivered, and min, median and max of both times. |
| `legs[].outcome` | `delivered` (balance and receipt), `arrived` (balance only), `confirmed` (receipt only), `notObserved`, `failed`, `refused` or `dryRun`. |

What it cannot determine: a balance change caused by anything else during
the leg (the answer is then `inconclusive`, never a guess); times finer
than the 15-second poll; whether a leg not seen within the watch time will
still arrive; anything about the UI, recovery, sped-up or cancelled
Ethereum transactions (S7-7), PDEX moves (S7-6) or the sell batch (S7-5).
Inbound, the Sepolia token fee is in the token balances but the ETH
delivery fee and gas are not part of the fee placement. The Sepolia
transactions are signed as legacy (type 0) transactions with the app's
calldata and value; a browser wallet would send the same calls with its own
gas pricing.

## Deployment requirements

- The configured Polkadex genesis must match. The app checks capabilities,
  rather than assuming a release name proves what is deployed.
- The release 394 `IsmpParams.BridgeFees` and `FeeCollector` interfaces must
  exist, with a fee entry and collector configured. Zero is allowed; missing
  entries are not treated as zero. A coprocessor must be configured.
  The app checks these storages in the live metadata. While they are absent
  (testnet spec 393 has only `Coprocessor`), **Other Networks** is disabled
  with the note "Needs the next network upgrade. Not open yet." The controller
  refuses any review or route check before a wallet opens.
- Both HFT registration directions must match for the exact asset: native
  PDEX is asset `0`; the current swap pool's tUSDT is asset `777001`.
  Another registered token with the USDT symbol cannot stand in for `777001`.
  If a different bridged USDT is intended, a pool/configuration migration is
  needed. Do not simply change the symbol or remove the asset checks.
- Chain-side prerequisite for USDT moves (no app change): testnet's bridged
  USDT is registered as asset `6`, while the pool uses `777001`. One of these
  must happen on chain first: register `777001` with the HFT pallet
  (`register_token` for `777001` and its Sepolia contract, both directions),
  or recreate the PDEX/USDT pool on asset `6` and point the network config at
  it. Until then the USDT route fails its registration check and only PDEX
  moves are available. Done on 394: the live registry maps `777001` to
  Sepolia contract `0x48224cdca08dbeb1b388ad1d408584c23e33db3b` and back,
  and PDEX `0` to `0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9` and back.
- The registered Sepolia token contracts are also pinned in
  `src/config/bridge.ts` (`tokens`). A route whose registry entry is any
  other contract is refused even if it maps back, so a re-registration on
  chain needs a config change and a release (DECISIONS 191).
- On Sepolia, the registered HFT contract must point to the configured host
  and `SUBSTRATE-PDEX` peer `pall_hft`. Token decimals must agree with the
  Polkadex precision registry. USDT must expose the wrapper's `underlying()`;
  PDEX uses the registered token contract itself.
- Before release, compare the `token` and `evmDecimals` fields from
  `npm run diagnose:bridge` with `SEPOLIA.walletTokens` and compare `hft` with
  `SEPOLIA.tokens`. The [12 Dec 2026 route check](https://github.com/Polkadex-Substrate/polkapool/actions/runs/48960653455/job/150588873864)
  returned distinct addresses for tUSDT and one address for PDEX.
  Investigate any mismatch before release. Keep the wallet values pinned
  in config, separate from the live read.
- Incoming sends require the release 394 EVM `feeOf(bytes)` and
  `feeCollector()` interfaces. A configured amount unit of zero refuses
  sends. The token and host must be unpaused.
- This testnet config explicitly uses a zero relayer incentive. The host
  charges a request only its relayer fee, as Hyperbridge's hosts on Sepolia
  and Ethereum have no per-byte fee, so the app treats delivery as free
  exactly when that incentive is zero and reads no fee from the host
  (DECISIONS 284, issue #193). Otherwise it requires a successful native fee
  quote. A quote failure never becomes a zero fee. Production incentive
  estimation and arbitrary host fee-token approvals are outside this testnet
  integration.
- Consensus clients and the relayer must actually deliver messages. Their
  operation is not established by the static registration check; verify it
  with the small transfers below.
- **Direct moves.** The [22 December operator report on #104](https://github.com/Polkadex-Substrate/polkapool/issues/104#issuecomment-7957708906)
  supports the review calculation for outbound tUSDT and PDEX on
  `v0.19.0-testnet`. The sender paid the move fee in the moved token
  on top of the amount. Before enabling the batch on any network, verify
  `hyperFungibleToken.send` on that network's 394 runtime. Read
  `IsmpParams.BridgeFees` and `FeeCollector` for the route. Check who
  pays the fee and which token covers it. Compare both
  balance changes in common units, accounting for network and delivery
  fees separately. If the fee comes out of the amount, the review
  overstates the arrival. If the fee uses a different token, check the
  budget for that token. Treat overlapping wallet activity as inconclusive.
- **Event layout.** [test/chain/bridge394Events.test.ts](../test/chain/bridge394Events.test.ts)
  decodes `TokenSent` and `BridgeFeePaid` using the recorded 394 metadata
  (decision 193). This checks the fields. Confirm fee placement from
  balances and receipts.
- **Testnet sell.** The [decision on #105](https://github.com/Polkadex-Substrate/polkapool/issues/105#issuecomment-7975420633)
  keeps the swap and move in two steps. `sellAsOneApproval` stays off.
  The two PDEX directions still need separate decisions after recovery
  checks and evidence of PDEX delivery into Polkadex. Direct transfers
  cannot qualify a combined sell. Any future proposal to enable it needs
  a separately authorized live batch test that reconciles the swap output,
  amount sent, move fee, leftover and destination receipt. Mainnet needs
  its own evidence.

Runtime/contract reference: the node's
[HFT pallet](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/vendor/pallet-hyper-fungible-token/src/lib.rs),
[fee configuration](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/pallets/ismp-params/src/lib.rs),
and [EVM contracts](https://github.com/Polkadex-Substrate/polkadex-node/blob/feat/bridge-fee-394/contracts/evm/README.md).

## Exercise both directions

Use test tokens, a Polkadot.js-compatible wallet and an Ethereum browser
wallet on Sepolia. Keep PDEX for local swap/send fees and the one-PDEX wallet
minimum. Keep Sepolia ETH for Ethereum transactions. Choose an amount larger
than the displayed move fee and small enough to test comfortably.

1. Open Swap, then **Other Networks**. Select Sepolia to Polkadex and a
   registered token. Connect both wallets. The receiving Polkadex address
   is the connected account so a later swap can spend the arrival.
2. Review amount, token fee, delivery fee, network fee and receiving address.
   For a wrapped token, approve only the required allowance. Existing
   insufficient nonzero allowances require a separately reviewed reset to
   zero. Wait for confirmation and review again before sending. No send is
   automatic after an approval.
3. Confirm the move. The sending reference must appear. If the sending
   network confirms first and the receipt is still pending, expect
   **Sent. We still need the receiving network to confirm that the funds
   arrived.** Delivery can take around 20 minutes or longer. A single
   check can confirm both steps. Only a confirmed receipt may show
   **Received. The receiving network has confirmed that the transfer went
   through.**
4. Navigate to Activity and reload. Move history is retained in this browser.
   A pending move with a delivery reference saved here can resume with
   the receiving network. Without that reference, the app checks the
   sending network first. **Check again** starts with the sending reference.
   Rechecking must not open the wallet or send anything.
5. Return to **Swap** and choose **Other Networks**. Reconnect the same
   receiving Polkadex account if needed. After **Received**, choose
   **Tokens arrived. Set up a swap**. Verify the fresh local price and fee,
   then separately approve the swap. The prefilled amount includes only
   the spendable part of the arrival. The wallet minimum and, for PDEX,
   the buffered swap fee estimate stay in the wallet.
6. Once the swap is confirmed, choose **Back to networks**. Reverse direction.
   Select the token to move out and optionally **First swap**.
   Choose **Set up a swap** for that path. The route must pass
   readiness checks before the local swap starts. Review and approve the swap.
   **Set up a move** stays disabled until final confirmation. Choose **Swap
   complete. Set up a move** and check that the amount uses the actual event
   proceeds, less the move fee and the token minimum where required. Review
   the destination and fees, then approve the separate move.
7. Verify the Sepolia destination receipt and wallet balance. Source
   `TokenSent` alone is not delivery. The flow does not accept an unrelated
   balance increase as proof.

## Failure and recovery checks

- Reject a wallet request: no source success or delivery should appear.
  Reload and check that the cancelled move remains retryable. A failure
  before requesting a signature must not leave an unknown, pending move.
- Change wallet account or Ethereum network during review: the review must
  close and the move must require a new review. Repeat during final send
  simulation: no stale signing request should open. Connecting twice should
  open only one wallet prompt; after a network switch the app must use the
  account currently selected in that network.
- Change a fee/registration between review and confirm: confirmation must
  refuse or show a fresh review. The Polkadex route must agree between the
  finalized and latest block; a newly included fee change pauses review
  until it finalizes. On-chain governance can still change fees after
  signature submission because the underlying send ABI has no fee cap.
- Disconnect after sending: retain the hash and keep the result pending.
  If the wallet response was lost before the app learned the hash, paste the
  wallet's transaction reference into the tracking field. An error after a
  submission request must stay unknown, even without a hash. Recovery checks
  sender and exact call data before accepting the source transaction.
- Delivery deadline. Testnet sends use timeout 0 (`timeoutSeconds` 0 in
  `src/config/bridge.ts`, chain team note of 2026-11-08 for runtime 394). In
  Hyperbridge 0 means no timeout: the transfer cannot expire and is never
  refunded by timeout. The review should show "Time limit" and "None. This
  move cannot expire." It should say funds are not returned automatically if never
  delivered. Use a slow move already in progress or a fixture. Leave
  the running relayer alone. While the receipt is missing, the move
  stays "Sent. We still need the receiving network to confirm that the funds
  arrived." with the no-deadline note, the support code and a link to Help,
  "A transfer has not arrived: what to do", however long it waits. It never
  shows expired, delayed-then-expired, or refunded, and no refund path is
  offered. The Ethereum call carries timeout 0 too (moves in). Each record
  keeps the window it was reviewed with, so a saved 0 stays "no timeout"
  after a reload, an export and import, and in Activity.
- A historical or rehearsal record saved with a positive window shows
  delayed after one hour. Once its saved reviewed window has elapsed since the
  request was started, it shows a clock-based estimate. The Help link uses
  the current network policy. It says "A transfer has not arrived: what to do"
  on today's network and "Transfer expired: how to recover" only on a network
  with a positive window. Changing the setting does not alter recorded windows. Older records without a saved window show that
  it is unknown, without using today's setting. Neither a device clock nor a
  saved duration proves expiry or a refund. Tracking continues and can still
  confirm delivery. Automatic proof construction and refund submission are
  not implemented in this version; use the manual route below. See
  [M19 validation](TESTING-M19.md).
- Stop after a local swap. Its tokens stay on Polkadex. After reload, return
  to **Swap**, choose **Other Networks** and connect the same Polkadex account.
  With a saved reference, use **Check this swap**. The check sends nothing.
  The app verifies the finalized transaction's signer, exact call, token
  pair and receiving account before using the actual proceeds.
- A missing reference does not prove the swap was never sent. Check the
  sending wallet. If it approved the swap, enter the reference from that
  wallet and track the swap. If you are unsure, do not start again.
  Choose **It was never sent, start again** only if you know the wallet did
  not approve the swap. This returns to setup without sending anything.
- Pending or mismatched results never enable another swap. A freshly
  verified failure offers **Retry failed swap**, which returns to setup
  and still requires a new review and wallet approval.
- Navigate away during either local swap leg, then return or reload. The
  saved checkpoint must retain late hashes and prevent repeating a delivered
  inbound swap. Changing accounts must invalidate recovered proceeds.

### Cancelled Sepolia delivery

Follow the [testnet recovery request on #104](https://github.com/Polkadex-Substrate/polkapool/issues/104#issuecomment-7975418105).
Here the source move reached Hyperbridge but the relayer's delivery batch
was cancelled. The user's move is still pending. Do not repeat it. This
is separate from a rejected wallet prompt or a one-approval sell.

1. Use an existing testnet case or a controlled test if cancellation
   cannot be reproduced safely. Record the build, test type and UTC times.
   Keep the commitment, receipts and operator logs in private evidence.
2. Follow the original commitment through automatic recovery. Verify the
   rescan covers the Hyperbridge leg without manual intervention. Check
   for one final destination receipt and one matching credit. Record time
   from cancellation to delivery and total time from the original send.
3. Include an already delivered request in the test. Check the submission
   log for zero repeat sends. A single credit alone cannot prove that.
4. In a test, leave one request pending for over 60 minutes and let a newer
   one arrive. Verify the alert for the older request. Simulate a failed
   rescan and record how the failure is surfaced, whether the request
   remains pending and what retry or escalation follows.

Report a redacted result for each check on #104. Label simulated results
separately from live evidence. Record which recovery mechanism is proposed
for mainnet. Any mainnet change needs separate approval.

## Manual recovery of an expired transfer

Not possible on testnet: its sends use timeout 0, so a transfer cannot
expire and there is no timeout to prove. A testnet transfer that is never
delivered stays in flight; take its transfer reference, delivery reference
and support code from Activity to the chain team, who check the relayer and
the destination's consensus client. The planned mainnet token transfers
also use timeout 0 (decision 302). The drill below applies only to an
older or rehearsal transfer with a recorded positive timeout.

The sending side has already taken the tokens (escrowed for PDEX, burnt or
escrowed for a wrapped token) when the source transaction succeeds. If the
destination never records the request before its timeout, nothing returns
them automatically. Recovery is a timeout message submitted to the sending
chain with a proof that the destination did not receive the request.

1. Confirm expiry, do not guess it. From Activity, take the source
   transaction reference and the delivery reference (the request
   commitment). On the destination, check that no receipt exists for that
   commitment (Polkadex: the `RequestReceipts` entry in the ISMP child trie;
   Sepolia: the host's request receipt for the commitment). Check that the
   destination's finalized state, as known to the sending chain, has a
   timestamp past the request's timeout.
2. Polkadex to Sepolia (outbound): submit a post-request timeout to the
   Polkadex `ismp` pallet (`handle_unsigned` with a `Timeout` message for the
   request) carrying a non-membership proof of the request receipt in
   Sepolia state at a height past the timeout. On success the HFT pallet's
   `on_timeout` returns the amount to the original sender and emits
   `hyperFungibleToken.TokenRefunded`.
3. Sepolia to Polkadex (inbound): call the host handler's
   `handlePostRequestTimeouts` on Sepolia with the request and a
   non-membership proof from Polkadex state past the timeout. The HFT token
   contract's timeout callback returns the tokens to the sender.
4. The Hyperbridge SDK and relayer tooling can build these proofs and
   messages; use the version that matches the deployed ISMP release. Verify
   the procedure with a deliberately expired small testnet transfer before
   relying on it, and record the exact commands here once verified.
5. The token fee and delivery fee are not part of the returned amount unless
   the release says otherwise. Confirm on testnet.

Users see the same guidance, without technical detail, in Help: they keep
the reference, do not send again and contact support.

Activity exports both local operations and move history in one network-bound
backup. Import also accepts older local-only backups. Imported delivery claims
are not trusted: source transactions and destination receipts are rechecked.
A pending move cannot be replaced by another send from this controller.

## Routes, one-approval sell and move pre-flights (M5)

Without the move capability, the route choices are disabled. Once connected
to a spec 393 fixture, check for "Needs the next network upgrade. Not open yet."

- **Guided routes.** In Swap, expand
  "Buy or sell PDEX with your Ethereum wallet". In "From", choose
  "tUSDT on Sepolia" for the buy route or "PDEX on Polkadex testnet" for
  the sell route. Check that "To" selects the other balance. Choosing the
  destination first must also set the source. Check both route flags
  (`routeBuy`, `routeSell`) with fixtures. Each staged journey has one
  tracker for both legs (Now, Next, Done, Did not complete). Reload during
  each leg and check that the move resumes from its record and the swap
  from its checkpoint.
- **Sell as one approval** (fixtures only, `sellAsOneApproval` is off
  on every network). The simulated path needs
  the flag, `routeSell`, `utility` and `hyperFungibleToken` in the runtime and
  release 394. Check: the review shows PDEX sold, what arrives on Sepolia, what
  stays as USDT at the current price, the price protection and the fees; one
  wallet request decodes as `utility.batchAll` of
  `assetConversion.swapExactTokensForTokens` then `hyperFungibleToken.send`.
  After finality the tracker shows the exact leftover from `SwapExecuted`
  minus the amount sent minus the move fee. With enough left to continue,
  check that "Move it too" fills in the transfer form after delivery and
  "Swap it back to PDEX" fills in the local swap form. Each action needs
  a separate review. Neither sends funds on click. A failed batch shows
  nothing sold or moved. With the flag off, the two-approval path runs.
- **Advisory caps.** `advisoryCaps` in `src/config/bridge.ts` (Polkadex base
  units, per direction and token, null = none). Testnet: 2,500 tUSDT both
  ways, no PDEX cap. Try 2,501 tUSDT: refused before any wallet with the limit
  named; the review states the limit.
- **Rounding down.** A move out whose amount has more decimals than the token
  has on Sepolia is rounded down; the review shows the rounded amount and what
  was typed. An amount that would arrive as zero is refused with the smallest
  amount. (tUSDT has 6 decimals on both sides, so this only shows for tokens
  with more decimals on Polkadex.)
- **Shared daily limit.** Use the simulated responses in
  `test/ui/dailyPayout.test.tsx`. Leave `hasDailyPayoutCap` off on testnet.
  For a capped outbound route, check the amount left and the 00:00 UTC
  reset on review. Other moves can use that amount. Verify that the app
  reads the limit again before wallet approval. A payout above the
  remainder must stop. If some is left, the alert offers moving less or
  waiting. At zero it only offers waiting.
  A failed read must stop the move and suggest trying later. All three
  alerts start with "Nothing was sent." Check the simulated layouts in
  `e2e/dailyPayoutScreens.spec.ts` at normal and doubled text.
- **Issuer block list.** Under "List of bans from the token issuer", expect
  "Not checked for this token" on testnet. No tokens are marked there.
  For tokens marked by `blockListCheck`, simulate the contract response
  to `isBlackListed(address)`. Check the sender when moving in and the
  recipient when moving out. A listed address, a listed receiving contract
  or a failed check must stop the move.
- **Pasted Polkadex address (J7).** With no Polkadex wallet connected,
  moving in offers "Or paste your Polkadex address". Only prefix 88
  addresses with a valid checksum are accepted. Check that confirmation
  stays disabled until you tick "This is my Polkadex address. If I send
  tokens to the wrong address, I cannot get them back."
- **Typed Ethereum address (J2 step 3).** For a move out or a one-approval
  sale to the connected Ethereum wallet, check "Does it match your wallet?"
  and "Yes. It is the address of the wallet you connected." There is no
  checkbox. Enter a different address or use a fixture with no Ethereum
  wallet connected. Check "You typed or pasted this address. It does not
  match a connected wallet." Confirmation stays disabled until you tick
  "This is my address on Sepolia. If I send tokens to the wrong address,
  I cannot get them back." Change the address or switch accounts and
  check that the tick clears. Reload and check that the field is empty.

## Automated and live validation

Run `npm run check` on the machine used for testing. Tests cover amount
precision, actual runtime call encoding, fee configuration, ABI encoding,
allowance reset/exact approval, account/network changes, rejected or lost
wallet responses, receipt finalization/reorg checks, recovery, duplicate
clicks and both combined flows. The coverage gate requires 100% lines,
statements, branches and functions across all application TypeScript.

The implementation environment cannot resolve the testnet hostname
(`ENOTFOUND`) or bind local sockets. Live transfers and browser visual QA have
not been performed here. Its test run excludes only the existing
`test/chain/provider.test.ts` and `test/chain/spikes-offline.test.ts` socket
suites; they remain enabled in `npm run check` for your machine. No funds were
moved during implementation. The signed service-status client is implemented;
a production build still requires configured keys and a published signed
status file. Use `npm run dev` for this testnet check before keys are deployed.
