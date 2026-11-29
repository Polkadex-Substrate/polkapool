# Get test tokens in Polkapool

Open **Get test tokens** in the testnet swap footer, paste your public Polkadex
address, and select **Request test tokens**. One request asks the existing
testnet faucet for both PDEX and the pool's tUSDT. The page reads the current
amounts and quotas from the faucet. No wallet connection or signature is needed.

The testnet service at `https://polkadex-testnet.polkadex.ee/faucet/v1`
exposes [public status](https://polkadex-testnet.polkadex.ee/faucet/v1/status)
and an authenticated `POST /drip`. On November 28 its status reported 10 PDEX
and 100 tUSDT (asset 777001) per grant, with daily limits of one per address,
20 per IP and 200 overall. The service administers these limits. The testnet
Worker also limits claim attempts to three per minute per client IP at each
Cloudflare location. The UI reports a retry interval when the server returns
one. If a request loses its response, check the destination wallet before
requesting again.

## Connect the existing API to the web app

On the Cloudflare release Mac, configure the following secrets on the
**polkapool-testnet** Worker using its Settings → Variables and Secrets.
Use the authentication header from the faucet operator's working request.

| Testnet Worker binding | Value |
| --- | --- |
| `FAUCET_AUTH_HEADER` | The upstream header name, such as `X-Faucet-Key`, `X-API-Key`, or `Authorization`. |
| `FAUCET_API_KEY` | The full value of that header, including any prefix used by the upstream service. |

Deploy the reviewed testnet build through the existing [release procedure](RELEASE.md).
The app reads and posts to its own `/api/faucet` route. The Worker forwards
only the validated request fields to the fixed upstream service. It takes
the client IP from Cloudflare. Confirm that the faucet's reverse proxy
recognizes this value for the per-IP quota. Keep the credential in the
Worker's secret store. A missing binding disables claims.

After deployment, open **Get test tokens**, check the displayed amounts and
limits against the public status, and submit one claim to your own disposable
testnet wallet. Confirm both balance increases on Polkadex and verify that
a second request for that address receives the upstream quota response.
