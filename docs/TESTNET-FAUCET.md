# Run the Polkapool testnet faucet

Users open **Get test tokens** in the testnet swap footer, paste their public
Polkadex address and select **Request test tokens**. The faucet sends 10 test
PDEX and 10 tUSDT (Assets ID 777001) in one atomic batch. A wallet signature
from the recipient is unnecessary. The receipt reports submission to the node.
Check the destination balance for delivery. The faucet funds the Polkadex side
of a test swap, including its fee. Sepolia ETH is separate.

## Start the dispenser

Use one always-on host with Node 22.23.4, persistent local storage and a
Cloudflare Tunnel connector on the same host. On a MacBook, sleep stops service.
Use a dedicated sr25519 testnet wallet. The same account must hold both
tokens, plus PDEX for fees and the account deposit. Each 100 grants consumes
1,000 test PDEX and 1,000 tUSDT plus fees. Keep at least the native existential
deposit and one tUSDT base unit after the last grant.

From the release checkout, install the locked dependencies and create a private
directory outside the repository:

```sh
npm ci --ignore-scripts
umask 077
mkdir -p "$HOME/.polkapool-faucet"
chmod 700 "$HOME/.polkapool-faucet"
export FAUCET_DB="$HOME/.polkapool-faucet/claims.sqlite"
export FAUCET_SEED_FILE="$HOME/.polkapool-faucet/testnet.mnemonic"
```

Use a local editor to put the dedicated wallet's mnemonic into that file, with
no quotes. Keep the directory and its contents on the dispenser host. Never
reuse a mainnet, treasury, release or status-signing key. Then run:

```sh
chmod 600 "$FAUCET_SEED_FILE"
npm run faucet:start
```

The service prints its public funding address. Check it against the dedicated
wallet, then fund it on **Polkadex testnet** with test PDEX and asset **777001**.
It verifies the configured genesis and the app's signing capability, then
listens on 127.0.0.1:8788. Run one instance for this database and exclusive
signer. For ongoing operation, use a process supervisor with the same private
paths and working directory.

## Publish and verify

In your Cloudflare Tunnel, add a published application for
`faucet-testnet.polkadex.ee` pointing to `http://127.0.0.1:8788`. Use the
public hostname as the origin Host header. Leave the listener on loopback so
only the local connector and trusted local processes can reach it. The
service uses the connector's CF-Connecting-IP for the network limit.
[Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/)

Open https://faucet-testnet.polkadex.ee/ and request a grant for a disposable
testnet account. Confirm both balance increases at finality. Refresh the
receipt and submit the same address again; both should show the same claim.
Deploy the app build with the footer link using the [existing release
procedure](RELEASE.md). Bridge status and Cloudflare status-signing keys are
independent of the dispenser.

## Limits and recovery

In a rolling 24 hours, the service accepts one grant per address, three per
client IP and 100 total. SQLite records the reservation before signing and
the signed transaction hash before broadcasting. A failure before broadcast
lets the user retry. After an uncertain broadcast, the existing receipt shows
the hash for reconciliation and the quota stays reserved. A process exit
during preparation may leave a reservation without a hash for the rest of
the window. Claim records older than the window are pruned on the next valid
claim request. Preserve the database across restarts. Losing it resets the
limits and removes receipts.

If claims say **Faucet unavailable**, check the connection, the signer's
spendable PDEX (including fees) and its liquid balance of asset 777001.
To pause new payouts, stop the dispenser. Restart it with the same database.
