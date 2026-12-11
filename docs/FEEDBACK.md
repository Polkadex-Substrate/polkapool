# Problem reports ("Report a problem")

Issue #200, DECISIONS 280. The app has its own form instead of a third-party
widget: a widget would run another company's script on every page of an app
that moves money. The form posts to the site's own Worker, which forwards a
plain-text message to the team's Slack channel.

## How it works

1. **Report a problem** is in the footer of every page and at the end of Help.
   It opens the page `#/feedback`.
2. The person writes what happened (10 to 2,000 characters) and may add an
   email address or a Telegram handle (at most 100 characters). When a wallet
   is connected, a box (unticked) lets them add its address.
3. The app sends `POST /api/feedback` to its own origin with a JSON body of
   exactly these fields (`src/features/feedback/feedback.ts`): `message`,
   `contact`, `website` (a hidden trap field, empty for people), `version`,
   `commit`, `network`, `route` (the page the form was opened from),
   `supportCode` (of the newest swap, pool change or move in this browser, or
   null), `userAgent`, `time` (UTC) and `address` (null unless the box was
   ticked). The CSP needs no change: `connect-src` already has `'self'`.
4. The Worker (`worker/index.ts`, first for `/api/feedback` through
   `run_worker_first`) checks, in this order: POST only (else 405); the
   `Origin` header is the site itself, `https://swap-testnet.polkadex.ee` or
   `https://swap.polkadex.ee` (else 403); `Content-Type: application/json`
   (else 400); the secret and the rate limit binding are there (else 503);
   the client IP limit (`FEEDBACK_LIMIT`, else 429 with `Retry-After: 60`);
   the body is at most 8 KB (else 413); every field, its type and its length,
   the network matching the site, and no other field (else 400). A filled
   honeypot field gets the same 204 as a sent report and nothing is sent.
5. It then posts the message to the webhook with a 5 second limit and answers
   204 when Slack accepts it, else 503.

Answers the app shows: 204 sent; 429 "try again in N seconds"; 400 and 413
"not accepted, check what you wrote"; anything else (503, 404, no network)
"could not be sent, try again later". What was typed stays in the form.

## The Slack message

Plain text (`mrkdwn` off, no link previews). `&`, `<` and `>` are escaped as
`&amp;`, `&lt;` and `&gt;`, so nothing in a report can become a link or a
mention, and `@channel`, `@here` and `@everyone` get a zero-width space after
the `@`. On testnet the first line starts with `[testnet]`:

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
The words the person wrote, on as many lines as they wrote.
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

## The rate limit

`wrangler.jsonc` gives each network one binding, `FEEDBACK_LIMIT`, keyed by
the client IP (`CF-Connecting-IP`): 1 report per 60 seconds, testnet in
namespace 9702 and mainnet in 9703. Cloudflare's binding can only count over
10 or 60 seconds, so the "3 per 10 minutes" first asked for is not possible
with it; one a minute is the nearest. Its counts are per Cloudflare location
and approximate, so it stops floods from one address, not someone with many
addresses.

## How to test

- Unit tests: `test/unit/feedbackWorker.test.ts` (every answer, the origin
  check, the honeypot, the size limit, escaping, the secret, the limit and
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
  missing or invalid), `no_client_ip`, `rate_limited`, `limiter_error`,
  `too_large`, `body_read_error`, `bad_json`, `invalid_field` (with the field name), `honeypot`,
  `slack_http` (with Slack's status), `slack_timeout` and `slack_fetch_error`.
  On mainnet only these console lines are kept; Cloudflare's invocation logs
  stay off (DECISIONS 270).
