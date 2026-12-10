# Get test tokens in Polkapool

Open **Get test tokens** in the testnet swap footer, paste your public Polkadex
address, and select **Request test tokens**. One request asks the testnet
faucet for both PDEX and the pool's tUSDT. The page reads the current amounts
and limits from the faucet. No wallet connection or signature is needed.

## How the page reaches the faucet (DECISIONS 278)

The browser calls the faucet host itself. There is no relay in the site's
Worker any more: a Worker on `swap-testnet.polkadex.ee` cannot fetch another
hostname of its own Cloudflare zone (`polkadex.ee`) through the edge, so every
relayed status read was a 503 and every relayed claim a 502, and the faucet
never saw a request (issue #158).

- The base is `https://faucet-testnet.polkadex.ee/faucet/v1`, the
  `faucetUrl` of the testnet network config (`src/config/networks.ts`).
  Mainnet has none and no faucet page. `validateConfig` accepts only a plain
  https base (no credentials, port, query, fragment, trailing slash or key)
  and only on a testnet.
- The testnet build's Content-Security-Policy `connect-src` gains exactly
  `https://faucet-testnet.polkadex.ee` (`src/config/csp.ts`), in the meta
  tag and in `_headers`. The mainnet policy is unchanged.
- Status: `GET {base}/status`, 8 seconds at most. The page shows the drip
  amounts and the daily limits when `drip.pdex`, `drip.tusdt`, `tusdt_asset`,
  `limits.per_address_24h`, `limits.per_ip_24h` and `limits.per_day` are all
  numbers above zero; otherwise it says the amounts and limits are
  unavailable and the form stays usable. If `tusdt_asset` is not the pool's
  tUSDT, claims are paused.
- Claim: `POST {base}/drip` with the body `{"address": "<the address>"}` and
  the header `Content-Type: application/json`, 30 seconds at most. Nothing
  else is sent: no key, no cookie (credentials omitted), no referrer, no
  other header. The browser adds `Origin` itself.
- Answers (`src/features/faucet/faucetApi.ts`): a 2xx with a transaction
  hash (`tx_hash`, `txHash` or `tx`) or `ok` or `success` true, and no
  `error`, is shown as sent, with the hash when there is one. 429 is the
  limit, with "try again in N seconds" when `Retry-After` gives whole
  seconds. 400 is "enter a valid Polkadex address". Anything else (another
  status, a body that is not a receipt, a network or CORS failure, the time
  limit) is "the faucet could not confirm this request; check your wallet
  before requesting again", because the faucet may have paid out.

## Checklist for the faucet server (infrastructure owner)

The faucet server's nginx does this, not this repository. Each item is needed
for the page to work; the API key never leaves the server.

1. Server block `faucet-testnet.polkadex.ee` (proxied in Cloudflare, as
   today) proxies only `location /faucet/v1/` to the faucet service and
   answers 404 for everything else.
2. CORS for one origin only. On `GET /faucet/v1/status` and
   `POST /faucet/v1/drip` answers, add with `always` (so 400, 429 and 5xx
   answers carry them too, or the browser hides the answer):
   - `Access-Control-Allow-Origin: https://swap-testnet.polkadex.ee`
     (exactly this, never `*`, and no `Access-Control-Allow-Credentials`)
   - `Vary: Origin`
   - on the drip: `Access-Control-Expose-Headers: Retry-After`, so the page
     can read the wait time of a 429.
3. Preflight: `OPTIONS /faucet/v1/drip` from that origin answers 204 with
   `Access-Control-Allow-Origin: https://swap-testnet.polkadex.ee`,
   `Access-Control-Allow-Methods: GET, POST, OPTIONS`,
   `Access-Control-Allow-Headers: Content-Type`, `Vary: Origin` and
   optionally `Access-Control-Max-Age: 600`. It is never passed to the
   faucet service.
4. The API key: on `/faucet/v1/drip` only, nginx sets the faucet's key header
   itself (`proxy_set_header`, replacing any value a caller sent). The key
   stays in the server's configuration, never in this repository, the app or
   a log. The old `polkadex-testnet.polkadex.ee` block does not add it.
   CORS is not access control: any caller outside a browser (curl, a script)
   that sends a POST to this path also gets the key added. The per-IP limit
   (items 5 and 6) and the faucet's own limits are the real controls, as they
   were with the old Worker relay, whose origin check could be faked too.
5. Client IP: take it from `CF-Connecting-IP`, and trust that header only on
   connections from Cloudflare's published address ranges
   (`set_real_ip_from` for those ranges with `real_ip_header
   CF-Connecting-IP`), or refuse connections to this name that do not come
   from Cloudflare. Otherwise a caller who reaches the server directly can
   name any IP and skip the per-IP limit. Pass that IP to the faucet service
   as it expects (`X-Forwarded-For`, `X-Real-IP`).
6. Limit drips per client IP in nginx (`limit_req` on `/faucet/v1/drip`
   keyed by that IP, with `limit_req_status 429` and a `Retry-After` header
   in whole seconds). The faucet service keeps its own per address, per IP
   and daily limits.
   `limit_req` cannot add `Retry-After` itself: send its 429 to a named
   location (`error_page 429 = @faucet_limited;`) that answers 429 and sets,
   all with `always`: `Retry-After`, `Access-Control-Allow-Origin`,
   `Access-Control-Expose-Headers: Retry-After` and `Vary: Origin`. An
   nginx location that sets any `add_header` does not inherit the ones above
   it, so without repeating them the page cannot read the 429 and shows
   "could not confirm" instead of the wait.
7. Check from a terminal, each from outside:
   - `curl -i -H 'Origin: https://swap-testnet.polkadex.ee' https://faucet-testnet.polkadex.ee/faucet/v1/status`
     answers 200 JSON with `Access-Control-Allow-Origin: https://swap-testnet.polkadex.ee`.
   - `curl -i -X OPTIONS -H 'Origin: https://swap-testnet.polkadex.ee' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type' https://faucet-testnet.polkadex.ee/faucet/v1/drip`
     answers 204 with the four headers of item 3.
   - The same with `Origin: https://example.org` gets no
     `Access-Control-Allow-Origin`.
   - `curl -i -X POST -H 'Origin: https://swap-testnet.polkadex.ee' -H 'Content-Type: application/json' -d '{"address":"es"}' https://faucet-testnet.polkadex.ee/faucet/v1/drip`
     answers 400 and still carries `Access-Control-Allow-Origin`.
   - `GET https://faucet-testnet.polkadex.ee/` answers 404.

## After the release

1. Deploy the reviewed testnet build through the [release procedure](RELEASE.md)
   once the checklist above is done (the page works only with both).
2. Open **Get test tokens** on `swap-testnet.polkadex.ee`, check the amounts
   and limits against the public status, and claim once for your own
   disposable testnet wallet. Confirm both balances rose on Polkadex, and that a
   second claim for that address gets the limit answer, not "could not
   confirm".
3. The relay's two Worker secrets, `FAUCET_API_KEY` and `FAUCET_AUTH_HEADER`
   on **polkapool-testnet** (Settings, Variables and Secrets), are no longer
   read and can be deleted after this release is live. Delete them from the
   release Mac or the dashboard; the Cloudflare rate limit namespace the relay
   used is gone from `wrangler.jsonc` with the same release.

## When the page says something went wrong

The answers are no longer logged by the site's Worker; the browser talks to the
faucet host directly. To find a cause, open the browser's developer tools on
the faucet page (Network tab) and look at the `status` or `drip` request:

| What you see | Meaning | Who fixes it |
| --- | --- | --- |
| The request is blocked by CSP | The build has no faucet origin in `connect-src` (an old build, or `faucetUrl` changed without a release). | Release owner. |
| A CORS error in the console | The answer lacks `Access-Control-Allow-Origin` for the site (checklist items 2 and 3), often on an error answer without `always`. | Infrastructure owner. |
| 401 or 403 on the drip | nginx did not add the key, or the faucet refused it (item 4). | Infrastructure owner. |
| 429 without a wait time | `Retry-After` missing or not exposed (items 2 and 6). | Infrastructure owner. |
| 5xx, or no answer within the time limit | The faucet service or the server. | Faucet operator. |
