# Get test tokens in Polkapool

Open **Get test tokens** in the testnet swap footer, paste your public Polkadex
address, and select **Request test tokens**. One request asks the existing
testnet faucet for both PDEX and the pool's tUSDT. The page reads the current
amounts and quotas from the faucet. No wallet connection or signature is needed.

The testnet service at `https://polkadex-testnet.polkadex.ee/faucet/v1`
(the Worker uses the proxied name below)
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

## The proxied faucet hostname

The Worker cannot call `polkadex-testnet.polkadex.ee`: that name is DNS-only
(grey cloud) in the same Cloudflare zone (`polkadex.ee`) as the Worker's custom
domain, and a Worker fetch to a non-proxied name of its own zone is refused
inside Cloudflare within about 1 ms (the browser sees 502 and the faucet
operator sees no request). So the Worker calls a second name, proxied
(orange cloud), that points at the same server and serves only `/faucet/v1/`.

For the faucet operator and the CEO (these steps change DNS and a server, so a
person does them, not an agent):
1. DNS in the `polkadex.ee` zone: add `faucet-testnet` as an A record (AAAA if
   the server has IPv6) with the same address as `polkadex-testnet`, proxied.
2. On the faucet server, nginx: a server block for `faucet-testnet.polkadex.ee`
   that proxies only `location /faucet/v1/` to the faucet service and answers
   404 for everything else. It needs a certificate for that name that
   Cloudflare accepts in Full (strict) mode: a Cloudflare Origin CA
   certificate or a public one for `faucet-testnet.polkadex.ee`. The existing
   `polkadex-testnet` block can stay as it is.
3. Check from outside: `GET https://faucet-testnet.polkadex.ee/faucet/v1/status`
   answers the same JSON as the old name, and `GET /` answers 404.

The upstream base is not in the code. It is the non-secret var `FAUCET_API` in
`wrangler.jsonc` under `env.testnet.vars` (`https://faucet-testnet.polkadex.ee/faucet/v1`).
Mainnet has no such var and no faucet: `/api/faucet` there answers 404 as before.
To switch to another host, edit that value and make a new testnet release (the
file is part of the Worker fingerprint). The Worker checks the value each time it
is used and accepts only https, a host under `.polkadex.ee`, no port, exactly the
path `/faucet/v1`, and no credentials, query or fragment. Anything else is
treated as not configured: the page shows the same 503 and the log names the
var (`status_not_configured`, `drip_not_configured`).

## When the page says the faucet is unavailable

The browser always receives the same short answer (HTTP 503 or 502), so the
reason is written to the Worker's logs instead. The testnet Worker has
Workers Logs on (`observability.enabled` in `wrangler.jsonc`), and it still
keeps Cloudflare's per-request invocation logs. The mainnet Worker keeps only
the Worker's own console lines (`logs.enabled: true`, `invocation_logs: false`):
the invocation logs record each visitor's full IP, location and request headers
(including the full wallet address), so production never stores them
(docs/DECISIONS.md 269).

To read it: Cloudflare dashboard, Workers and Pages, **polkapool-testnet**,
**Logs**. Search for `faucet` and open the newest line. Each line looks like
`faucet {"reason":"status_http_403","contentType":"text/html","body":"..."}`.
`contentType` is the upstream content type (`none` if absent). For an answer
that is not JSON, `body` holds the first 80 characters with whitespace
collapsed (a challenge page shows here). `address` is at most the first 6
characters. The key, the header value, the visitor IP and the full address are
never logged, and are scrubbed from any upstream text.

| Reason | Meaning | Who fixes it |
| --- | --- | --- |
| `status_not_configured` | `FAUCET_API` is missing or fails the check above (`missing` or `invalid` names it; the value is never logged). | Release owner: fix `env.testnet.vars` in `wrangler.jsonc` and release. |
| `status_http_<code>` | The status request got an HTTP error. A 403 with an HTML body is usually bot protection on the faucet host. | Faucet operator: allow the Worker (skip the challenge for `/faucet/v1`). |
| `status_not_json` | Status answered 200 but not JSON (a challenge or login page). | Faucet operator. |
| `status_bad_shape` | JSON, but amounts or limits are missing or not positive numbers. | Faucet operator, or a code change if the API changed. |
| `status_timeout` | No answer within 8 seconds. | Faucet operator (host down or slow). |
| `status_fetch_error` | Network failure, or a redirect (redirects are refused on purpose). `error` names the type. | Faucet operator (a redirect means the URL moved: then a code change). |
| `drip_not_configured` | `missing` lists binding names that are not set (`FAUCET_LIMIT`, `FAUCET_API_KEY`, `FAUCET_AUTH_HEADER`, `FAUCET_API`); `invalid` names a header setting or `FAUCET_API` that is not allowed. | CEO or release Mac: set the secrets on polkapool-testnet. |
| `drip_no_client_ip` | Cloudflare gave no client IP. | Cloudflare configuration. |
| `drip_rate_limited` | The 3 per minute per IP limit (`FAUCET_LIMIT`) was hit. | Nobody: expected. |
| `drip_limiter_error` | The rate limiter binding failed. | Cloudflare status, then retry. |
| `drip_upstream_<code>` | The drip call got an HTTP error. 401 or 403 means a wrong key or header, or bot protection; 429 is the upstream quota; 400 a rejected address; 5xx the service. | Wrong key or bot protection: faucet operator and release Mac. Quota or 5xx: faucet operator. |
| `drip_bad_body` | A 200 that is not JSON, reports a failure or holds no receipt. | Faucet operator. |
| `drip_timeout`, `drip_fetch_error` | No answer within 30 seconds, or a network failure or redirect. The payout is never retried. | Faucet operator. |
| `drip_bad_origin`, `drip_bad_address`, `faucet_method_not_allowed` | The request was not from the page, held a bad address, or used another method. | Nobody (probe or bug). |

## Reading the status from the browser (not implemented)

If the Worker cannot read the status because the faucet host refuses Cloudflare
Worker traffic, the page could read the public status itself. Do this only
after checking, from a normal browser or `curl -i -H 'Origin:
https://swap-testnet.polkadex.ee'`, that the response to
`https://polkadex-testnet.polkadex.ee/faucet/v1/status` carries
`Access-Control-Allow-Origin` with `*` or `https://swap-testnet.polkadex.ee`.
If it does not, do nothing: a browser would block it.

If it does, the whole change is: add exactly `https://polkadex-testnet.polkadex.ee`
to `connect-src` in the testnet build's Content-Security-Policy only (never
mainnet), and in the faucet client call `fetch` on that status URL when
`/api/faucet` answers 503, applying the same checks the Worker applies (all six
numbers finite and above zero). The drip stays on the Worker. This needs its own
tests, a DECISIONS entry and a new testnet release.
