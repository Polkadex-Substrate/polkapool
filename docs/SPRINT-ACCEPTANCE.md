# Remaining sprint acceptance

Current delivery priority and progress are tracked in
[Polkapool Backlog](https://github.com/orgs/Polkadex-Substrate/projects/50/views/3). The dated findings below are historical;
later merges do not by themselves establish live acceptance.

Source reconciliation, 2026-11-23. Follow-up branches are unmerged. This
file distinguishes implementation from evidence and decisions; it does
not declare a sprint complete. The earlier PR 80 CI results do not qualify
later branch heads.

| Sprint | Implemented or prepared | Still to implement or qualify | Next dependency |
|---|---|---|---|
| 6 | CLI typechecking, CSP comparison, withdrawal overflow handling, screen capture cases and selected-runtime fixture support are present. | Execute current-head checks, browser cases, captures, fidelity review and reproducibility. Finish runtime-394 browser migration after the metadata/API mismatch is resolved. Verify release pins with network access. | Complete runtime metadata; working Node 22/npm 10.9, locked dependencies and Chromium. |
| 7 | Bridge flows, release/status tooling and bounded RPC startup are present. | Deploy and activate testnet; execute both transfer directions, fee observation, recovery drills, live-route captures and measured delivery runs. | Deployment of the complete configured key set, two key-holder signatures, deployment access and funded throwaway test wallets. |
| 8 | Fee planning primitives, signing-extension support and signer-aware swap result matching exist. | The swap controller still passes `allowed: false`. Wire the qualified payer verdict, quote/review, fee-related pool movement, tracking and Activity data after the live proof and design. Test the wallet matrix before enabling any wallet. | Live fee-in-tUSDT proof and approved fee-choice presentation. |
| 9 | Mobile wallet fallback and metadata-hash signing preparation exist; mode 1 remains disabled. | Qualify provider dependencies and CSP, implement the chosen WalletConnect integration, verify mode 1 on the runtime, and complete real-phone journeys. | WalletConnect project ID/domain allowlist, provider decision and phone-wallet testers. |
| 10 | Mainnet validation refuses missing configuration; release and status-signing tooling exist. | Populate verified chain/asset/pool/contract data, implement the chosen timeout policy, rehearse release, collect launch evidence and supply legal/licence surfaces. | Chain/governance facts, price-source/cap and timeout decisions, key ceremony, hosting and legal text. |
| 11+ | Feature flags and some interfaces exist; roadmap items are not delivered features. | Indexer history/chart, price hints, timeout recovery/self-delivery, bridge status stages, combined routes, reporting, distribution and optional network/UI work. Each needs its own approved scope and acceptance. | Dependencies listed below. |

## Sprint 11 dependencies

| Item | Required input before implementation can be accepted |
|---|---|
| P-1 history and P-7 chart | Indexer endpoint, event/schema contract and retention/freshness expectations. |
| P-2 USD hints | Verified feed/network configuration and approved valuation presentation; no invented testnet USD prices. |
| P-3 self-delivery and P-4 recovery | Timeout decision, supported proof format and verified chain recovery path. |
| P-5 bridge status | Indexer/SDK dependency review and approved worker/CSP integration. |
| P-6 combined bridge and swap | Supported chain call path and approved transaction/recovery design. |
| P-8 reporting | Operator-owned endpoint, data contract and consent presentation. |
| P-9 light theme | Resolve the dark-only amendment before implementing a conflicting theme. |
| P-10 network chooser/light client | Resolve the RPC-chooser amendment, second endpoint and light-client spike. |
| P-11 IPFS | Resolve the hosting amendment and supply pinners/DNSLink/ENS operations. |
| P-12 L2 routes | Confirm supported Hyperbridge routes and their configuration. |

## Immediate handoffs

1. Capture complete public metadata without replacing the committed fixture:

   ```sh
   node --experimental-strip-types scripts/spikes/fetch-metadata-393.mjs --at-block 149531 --blocks 0 --out /tmp/polkapool-runtime-capture
   ```

   Use an endpoint that retains historical state. Run the transaction suite on
   the saved file before promoting it:

   ```sh
   npm run test:runtime-fixture -- 394 /tmp/polkapool-runtime-capture/metadata-394.json
   ```

   The command checks the candidate against the committed block, legacy metadata
   bytes and runtime identity. It checks the advertised v15/v16 encodings for
   `System.Version` and the reserve and quote methods on `AssetConversionApi`.
   The real client then exercises both swap directions, liquidity, fees, signing
   and finality against the in-memory ledger. A passing run qualifies that file
   for these scenarios. Bridge-route and browser acceptance are separate gates.

   The complete historical 393 fixture is the control:
   `npm run test:runtime-fixture -- 393 test/fixtures/metadata-393.json`.
   A v14-only 394 capture fails before any transaction tests run. Done on
   2026-12-10 (issue #101): the testnet RPC served block 149531 with v14, v15
   and v16 metadata, the capture passed all 30 transaction tests (the control
   30 of 30) and replaced the v14-only 394 fixture. The browser suite still
   runs on 393 (ROADMAP S6-9).

2. All three testnet public status keys are now configured on
   `feat/testnet-status-keys` (corrected third key received November 24).
   Complete CI and deploy the reviewed build before activation. Private keys
   stay with their holders; two holders sign the same reviewed status file.
   Mainnet slots remain empty and the signature threshold remains two.

3. Identify funded throwaway testnet accounts and their wallet types for the
   transfer/fee run sheets. Execute signing on the wallet owner's machine.

4. Supply the WalletConnect project/domain configuration and settle the
   mainnet and Sprint 11 decisions above. Credentials and decisions are not
   inferred from an instruction to complete the roadmap.

After each dependency arrives, implement the corresponding behavior with
failing tests first, review it independently, and qualify the exact branch
head. Keep branches unmerged until the current no-merge instruction changes.

See [ROADMAP.md](ROADMAP.md) for item IDs and detailed acceptance criteria.

### Testnet key configuration validation

Focused configuration/status client checks passed (99 tests), as did the three
key-patching tests and the release CLI rejection of unrelated signatures.
UI fixtures explicitly model the pre-ceremony unkeyed development configuration;
separate gate tests verify the configured testnet stays closed pending verification.
The broader UI/gate run passed 1,556 tests, with two Activity assertions failing
and one suite unable to resolve `@polkadot-api/merkleize-metadata`.
Full qualification remains pending: local Node 22 cannot start because its
`libsimdjson.34.dylib` is missing; available Node 26 and installed dependencies
do not match the lockfile. These results do not establish deployment readiness.
