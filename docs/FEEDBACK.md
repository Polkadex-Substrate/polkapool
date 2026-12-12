# Problem reports ("Report a problem")

Issue #200, DECISIONS 280. The app has its own form instead of a third-party
widget: a widget would run another company's script on every page of an app
that moves money. The form posts to the site's own Worker, which forwards a
plain-text message to the team's Slack channel.

## How it works

1. **Report a problem** is in the footer of every page and at the end of Help.
   It opens the page `#/feedback`. The form is available only on the
   official origin for the build's network (`siteUrl` in `src/config/networks.ts`).
   A copy on a gateway, a partner site or the other network shows a link
   to the official form instead. It opens a new tab without a referrer,
   query parameters, contact information, message or wallet details.
2. The person writes what happened (10 to 2,000 characters) and may add an
   email address or a Telegram handle (at most 100 characters). When a wallet
   is connected, a box (unticked) lets them add its address; its label shows
   the address shortened as elsewhere in the app (first 6 and last 4
   characters). The box is unticked again whenever the connected address
   changes or the wallet disconnects.
3. The app checks the page origin again before sending. If it differs or
   the network is unknown, no request is made. On the official site the
   app sends `POST /api/feedback` to its own origin with a JSON body of
   exactly these fields (`src/features/feedback/feedback.ts`): `message`,
   `contact`, `website` (a hidden trap field, empty for people), `version`,
   `commit`, `network`, `route` (the page the form was opened from),
   `supportCode` (of the newest swap, pool change or move in this browser, or
   null), `userAgent`, `time` (UTC) and `address` (null unless the box was
   ticked). The CSP needs no change: `connect-src` already has `'self'`.
4. The Worker (`worker/index.ts`, first for `/api/feedback` through
   `run_worker_first`) checks, in this order: POST only (else 405); the
   `Origin` header is the site itself, `https://swap-testnet.polkadex.ee` or
   `https://swap.polkadex.ee`, compared exactly, so a longer host, a prefix,
   a port or another scheme is refused (else 403);
   `Content-Type: application/json` (else 400); the secret and both rate limit
   bindings are there (else 503); a usable client IP (else 503); the body is
   at most 8 KB (else 413); every field, its type and its length, the network
   matching the site, and no other field (else 400). Only then are the limits
   asked, so a refused report (400, 413) never spends a slot: first the
   per-client limit (`FEEDBACK_LIMIT`, else 429 with `Retry-After: 60`); then a
   filled honeypot field gets the same 204 as a sent report and nothing is
   sent; then the limit for the whole network (`FEEDBACK_GLOBAL_LIMIT`, else
   429 with `Retry-After: 60`).
5. It then posts the message to the webhook with a 5 second limit, following
   no redirect (a redirect answer counts as a failure), and answers 204 when
   Slack accepts it, else 503.

Answers the app shows: 204 sent; 429 "try again in N seconds"; 400 and 413
"not accepted, check what you wrote"; anything else (503, 404, no network)
"could not be sent, check your connection and try again in a minute". What
was typed stays in the form. A 503 from Slack comes after the per-client
slot was spent and Cloudflare's binding has no way to give it back, so the
copy says to wait a minute rather than promise that an immediate retry
works.

## The Slack message

Plain text (`mrkdwn` off, no link previews). Before anything else, the
fields a person can type into (the message, the contact and the user agent)
lose every character that does not show: bidi controls (U+202A to U+202E,
U+2066 to U+2069, U+200E and U+200F), zero-width characters (U+200B to
U+200D, U+2060, U+FEFF), the line and paragraph separators U+2028 and U+2029,
and the C1 controls U+0080 to U+009F. Other control characters in the message
except tab and new line become spaces. Every `http:` and `https:` in those
fields is written `hxxp:` and `hxxps:`, so nothing in the report is
clickable. Then, on every line, `&`, `<` and `>` are escaped as `&amp;`,
`&lt;` and `&gt;`, so nothing in a report can become a link or a mention,
and `@channel`, `@here` and `@everyone` get a zero-width space after the `@`
(the only zero-width characters in a report are these, added by the Worker).

The message is cut at 30 lines; a line `(N more lines not shown)` then says
how many were left out. Every line of the message starts with `| `, so no
line a person writes can look like one of the Worker's own lines above it.
On testnet the first line starts with `[testnet]`:

```text
[testnet] Polkapool problem report
Network: polkadex-testnet
App: 0.1.0, commit abc1234def56
Page: /pool
Support code: 0x1234abcd
Wallet address: not shared
Contact: none given
Browser: Mozilla/5.0 (...)
Sent (UTC): 2026-12-10T12:34:56.789Z
What happened:
| The words the person wrote,
| on at most 30 lines, each after "| ".
```

## The secret, once per Worker

Each Worker needs the Slack incoming webhook URL as the secret
`FEEDBACK_SLACK_WEBHOOK`. It must start with `https://hooks.slack.com/`;
anything else, or no secret, makes the endpoint answer 503 and log
`not_configured`. The webhook URL is a credential: it lives only in the
Worker's secrets, never in this repository, a file, a chat or an issue.

Either in the Cloudflare dashboard: Workers and Pages, **polkapool-testnet**
(then **polkapool-mainnet**), Settings, Variables and Secrets, Add, type
**Secret**, name `FEEDBACK_SLACK_WEBHOOK`, paste the URL, Deploy.

Or from the release Mac, with the deploy token of that network typed at a
hidden prompt; wrangler then asks for the webhook URL itself and does not
show it:

```sh
cd ~/Projects/Polkadex/polkapool
printf 'Testnet deploy token: '; read -rs T; echo
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_API_BASE_URL=https://api.cloudflare.com/client/v4 npx --no-install wrangler secret put FEEDBACK_SLACK_WEBHOOK --env testnet --config wrangler.jsonc
unset T
```

For mainnet the same with the mainnet deploy token and
`wrangler secret put FEEDBACK_SLACK_WEBHOOK --env mainnet`. Use a different
channel (or at least a different webhook) per network if you want to revoke
one without the other. Setting or changing the secret needs no release.

## The rate limits

`wrangler.jsonc` gives each network two bindings. Both answer 429 with
`Retry-After: 60` and are asked only for a report that passed every check.

- `FEEDBACK_LIMIT`, per client: 1 report per 60 seconds, testnet in namespace
  9702 and mainnet in 9703. The key comes from `CF-Connecting-IP`: an IPv4
  address as it is (also when written `::ffff:a.b.c.d`), an IPv6 address as
  its /64 prefix, normalised (for example `2001:db8:1:2::/64`), because one
  home or phone network usually gets a whole /64 and could otherwise use a
  new address for every report. A header that is not an IP address is a 503
  (`no_client_ip`).
- `FEEDBACK_GLOBAL_LIMIT`, every client of the network together under one
  key: 10 reports per 60 seconds, testnet in namespace 9704 and mainnet in
  9705. It is asked after the per-client limit and after the honeypot (so
  neither a client over its own limit nor a dropped honeypot report uses it
  up), just before the Slack call, so many addresses together still cannot
  flood the channel.

Cloudflare's binding can only count over 10 or 60 seconds, so the "3 per 10
minutes" first asked for is not possible with it; one a minute is the
nearest. Its counts are per Cloudflare location and approximate. There is no
call to give a slot back, so a report that Slack fails to take (503) still
used the client's slot for that minute.

## How to test

- Unit tests: `test/unit/feedbackWorker.test.ts` (every answer, the origin
  check, the honeypot, the size limit, the removed characters, escaping,
  defanging, the 30 lines, the secret, both limits with the IPv6 /64 key and
  the logs), `test/unit/feedback.test.ts`, `test/ui/feedback.test.tsx`, and
  the browser test `e2e/feedback.spec.ts`.
- After a deploy, `bash scripts/release/verify-live.sh testnet` checks that a
  GET of `/api/feedback` answers 405. It never sends a report.
- One real report after setting the secret: open the site, Report a problem,
  write a test line, Send, and check the channel. Then a second one within a
  minute must say to try again in 60 seconds.

## What is never sent, and what is never logged

- Never sent: balances, amounts, browser storage, wallet names, the wallet
  address without the ticked box, cookies (the request omits credentials) or
  the referrer.
- Never logged by the Worker: the webhook URL, the message, the contact, the
  wallet address, the user agent and the client IP. Each refusal or failure
  writes one line `feedback {"reason": ...}` with a fixed code and at most a
  field name, an HTTP status or an error name. Codes: `method_not_allowed`,
  `bad_origin`, `bad_content_type`, `not_configured` (with which setting is
  missing or invalid), `no_client_ip`, `too_large`, `body_read_error`,
  `bad_json`, `invalid_field` (with the field name), `rate_limited`,
  `honeypot`, `global_rate_limited`, `limiter_error` (either binding),
  `slack_http` (with Slack's status), `slack_timeout` and `slack_fetch_error`.
  On mainnet only these console lines are kept; Cloudflare's invocation logs
  stay off (DECISIONS 270).
