# Bridge bandwidth at launch

[Issue #245](https://github.com/Polkadex-Substrate/polkapool/issues/245) tracks the evidence.
**The first paid period is covered** (24 December 2026), whatever the transfer
volume. The figures are tracked privately. The fee is reviewed on real volume
before that period ends, with the check below. Neither the example below nor
the historical [testnet fees](../TESTING-BRIDGE.md) establishes mainnet pricing.

## Record the sending applications

Keep a separate entry for each token on the chain that sends it. Verify the
identifiers with the chain team against the approved route configuration in
[#110](https://github.com/Polkadex-Substrate/polkapool/issues/110).

| Sender key | Sending application to verify | Destination | Evidence still needed |
| --- | --- | --- | --- |
| Polkadex/PDEX | Polkadex bridge pallet and native asset ID | Ethereum | Application ID, quote, volume and fee |
| Polkadex/USDT | Polkadex bridge pallet and registered USDT asset ID | Ethereum | Application ID, quote, volume and fee |
| Ethereum/PDEX | PDEX token contract on Ethereum | Polkadex | Contract, quote, volume and fee |
| Ethereum/USDT | Approved USDT transfer contract on Ethereum | Polkadex | Contract, quote, volume and fee |

For each row record the mainnet chain identifiers, sending application and
asset, provider tier, quote date and reference, period starting at credit,
capacity in the provider's units, and forecast usage including any overhead.
Check that the tier can carry the volume. If a quote covers more than one row,
document the allocation and reconcile it to the invoice once. Never count
one row's surplus as evidence that another row is funded.

## Check the fee against the forecast

Use one common base unit **within a row**. Convert the cost and fee to that
unit first, recording the conversion source, time, decimals and rounding.
Round costs up and revenue down. Use the fee the sending application retains
after other costs. Gas, network fees, relayer payments and liquidity fees do
not count as bandwidth revenue. Exclude exempt or waived transfers from the
paying count and include them in capacity planning.

| Quantity | Calculation for one paid period |
| --- | --- |
| Minimum retained fee per paying transfer | Round the cost divided by the paying transfer count up to a whole unit |
| Expected retained revenue | Paying transfers multiplied by net retained fee |
| Margin | Expected retained revenue less cost |

Copy [the illustrative input](bandwidth.example.json) outside the repository.
Replace every row with reviewed inputs. Use plain decimal strings for positive
whole days, period cost and paying transfer count. The net retained fee may be
zero. A zero or unknown paying count cannot establish coverage. Use the JSON
literal 0 for `timeoutSeconds`. Use exactly the seven fields shown, each once.
Use plain ASCII names and values without escape sequences or embedded spaces.

```sh
node --experimental-strip-types scripts/release/bandwidth.mjs < /path/to/reviewed-input.json
```

The command is offline. Exit 0 means all four calculations cover cost, 1 means
at least one row falls short, and 2 means the input is invalid. The command
does not verify quotes, capacity, conversions or approval. Attach the reviewed
input, output, sources and reviewer to #245. Keep private commercial terms
out of public attachments.

For example, the first **synthetic** row costs 101 units for 30 days. At
25 paying transfers a retained fee of 5 earns 125, leaving 24. A fee of 4
earns only 100, leaving a shortfall of 1. These figures only exercise the math.

## Purchase last

1. Verify the contract, asset vote, pool seed and route evidence under
   [#134](https://github.com/Polkadex-Substrate/polkapool/issues/134) and #110.
   Require capacity and fee evidence for every sender before purchase.
2. Check that both directions use a token transfer timeout of 0. Delivery
   estimates are separate. A transfer cannot expire or be refunded by proof of expiry.
   Confirm support and escalation arrangements before launch.
3. The owner buys bandwidth under [#169](https://github.com/Polkadex-Substrate/polkapool/issues/169)
   immediately before the first mainnet transfer. The paid period starts
   when the purchase is credited. Record the credit, period end, capacity,
   renewal owner and receipt reference for each entry. Verify the credit
   before sending anything.

This checklist does not enable a mainnet route. The app still refuses all
non-Sepolia bridge configurations.
