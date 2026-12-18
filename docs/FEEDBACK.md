# Problem reports ("Report a problem")

Issues #200, #207 and #221, DECISIONS 280, 295 and 297. The app has its own form.
Only the site's Worker contacts Slack.

## How it works

1. **Feedback** on the right edge opens a modal tray over the current page.
   Escape or Close discards the draft and returns focus to the tab. The
   footer and Help still open the full form at `#/feedback`. On a gateway or
   other origin both entry points offer a clean link to the official form.
   The request code independently checks the network's official origin.
   The tab is 40 px wide, 28 px at 860 px and below (`--feedback-tab-width`).
   At those widths the footer and the Swap mode buttons keep that width plus
   4 px clear on the right, and Activity's Export and Import wrap below the
   title, so no control or focus ring sits under the tab (#346). Cards already
   inset their controls by 32 px, so the main content keeps its 16 px gutter
   and the 320 px Swap rows keep their width. At 520 px and below the tab
   moves to the bottom right, below the header.
2. Describe what happened in 10 to 2,000 characters. An email or Telegram
   handle of up to 100 characters is optional. The wallet checkbox starts
   unticked and resets when the connected account changes or disconnects.
3. **Take a screenshot** opens the browser's picker. Choose the current tab
   to capture the page behind the tray. The app hides the form, draws one
   frame without audio and stops sharing, including on error or timeout.
   Only the app itself can request display capture under Permissions-Policy.
   **Attach an image** selects a PNG or JPEG up to 2 MiB, including on a
   phone with no picker. Both paths produce a JPEG preview up to 1920 pixels
   on its longer side. The preview can show balances, addresses, references
   or other private information even with the wallet checkbox unticked.
   Remove it if necessary. Nothing is uploaded until **Send**.
4. The app posts to `/api/feedback` on its own origin. A text report uses
   `application/json` and the existing 8 KiB budget. Its fields are `message`,
   `contact`, `website` (empty honeypot), `version`, `commit`, `network`, `route`
   (page path only), `supportCode` (latest saved operation, if any),
   `userAgent`, `time` (UTC) and `address` (null unless selected). An image
   report uses `application/vnd.polkapool.feedback+json` with exactly
   `report` (same fields and budget) and `screenshot` (JPEG data URL).
5. The Worker allows POST only (405 otherwise). It checks the exact Origin
   against the site and network (403), content type (400), webhook and rate
   limit configuration and client IP (503), declared and streamed size (413)
   and the report fields (400). Only image requests get extra space for a
   base64 image of up to 2 MiB and 64 bytes of envelope. After the client
   limit, the honeypot returns 204 without forwarding. The shared limit
   follows. Both return 429 with `Retry-After: 60` when exceeded.
6. Text alone uses the incoming webhook with a five-second timeout. With
   an image, Cloudflare Images checks the format and dimensions, decodes
   the image and produces a fresh JPEG under the same size limit. The Worker
   checks for a 200 response,
   a JPEG content type and the opening and closing JPEG markers. Bad input
   or output (400 or 413) here spends a slot because decoding runs after
   both limits. The Worker requests `files.getUploadURLExternal`, sends
   only the re-encoded bytes to the Slack upload host and shares the file
   with plain text blocks using `files.completeUploadExternal`. No redirect
   is followed. The three Slack requests share a 15-second deadline. The
   Worker returns 204 only on confirmation of the file ID. A failed transfer
   returns 503 without silently posting a second, text-only report.

The form retains the draft and preview on failure. After an uncertain
response, check for a duplicate before retrying. Wait at least one minute
after an upstream failure. Removing the screenshot restores text-only delivery.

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
The first line starts with `[testnet]` or `[mainnet]`, so both networks can
share one private channel and each report says where it came from. On testnet:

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

## The webhook, once per Worker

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

## Screenshot setup, once per Worker

Use a Slack app with the bot scope `files:write`. Install or reinstall it
after changing scopes and invite the bot to the same private channel as
the webhook for that network. In the Worker's Variables and Secrets, set
`FEEDBACK_SLACK_BOT_TOKEN` to the bot token and `FEEDBACK_SLACK_CHANNEL_ID`
to the channel ID, one value per secret. Keep both out of browser builds.
The existing webhook is still required.

Check that Cloudflare Images transformations are enabled for the account
and review usage limits before release. Each environment in `wrangler.jsonc`
declares the `IMAGES` binding. No image bucket or public file URL is needed.
Missing upload settings give `image_not_configured`. Existing text reports
continue to work.

## The rate limits

`wrangler.jsonc` gives each network two bindings. Both answer 429 with
`Retry-After: 60` and are asked after report validation and before image decoding.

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
  the logs), `test/unit/feedback.test.ts`, `test/ui/feedback.test.tsx`,
  `test/ui/feedbackTray.test.tsx` and the browser test `e2e/feedback.spec.ts`.
- After a deploy, `bash scripts/release/verify-live.sh testnet` checks that a
  GET of `/api/feedback` answers 405. It never sends a report.
- One real report after setting the secret: open the site, Report a problem,
  write a test line, Send, and check the channel. Then a second one within a
  minute must say to try again in 60 seconds.
- After the window resets, use a test screen with no sensitive data. Capture
  the current tab, inspect the preview and remove it. Repeat, send and
  confirm the image and report appear together once in the same channel.

## What is never sent, and what is never logged

- The report never includes browser storage, cookies or the referrer. The
  app adds no balance or wallet name and includes an address field only by
  consent. Anything visible in a screenshot or typed into the form is shared.
- Never logged by the Worker: the image, token, upload URL, webhook URL, message, contact,
  wallet address, the user agent and the client IP. Each refusal or failure
  writes one line `feedback {"reason": ...}` with a fixed code and at most a
  field name, an HTTP status or an error name. Codes: `method_not_allowed`,
  `bad_origin`, `bad_content_type`, `not_configured` (with which setting is
  missing or invalid), `no_client_ip`, `too_large`, `body_read_error`,
  `bad_json`, `invalid_field` (with the field name), `rate_limited`,
  `honeypot`, `global_rate_limited`, `limiter_error` (either binding),
  `bad_attachment`, `image_not_configured`, `invalid_image`, `upload_failed`,
  `slack_http` (with Slack's status), `slack_timeout` and `slack_fetch_error`.
  On mainnet only these console lines are kept; Cloudflare's invocation logs
  stay off (DECISIONS 270).
