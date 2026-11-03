# Release run sheet: Cloudflare Workers, status keys, status file

Who this is for: the CEO (holds the Cloudflare account and token) and the
three status key holders. Every command block says where it runs. Blocks are
written for macOS Terminal (zsh) and also work in bash 3.2. Paste a block as
it is; none of them contains comments.

Order for the first testnet release:

1. Create the Cloudflare API token (once).
2. Turn off the Cloudflare features that change pages (once).
3. Key ceremony: three holders each make a key; the public keys go into the repo.
4. First signed status file.
5. First deploy to swap-testnet.polkadex.ee.
6. Check the live site.

Then, every week: re-sign the status file and redeploy (section 7). Rollback
is section 8. Mainnet is section 11 and stays blocked until its config is filled.

What gets deployed: the files in `dist/` (built from a clean, committed tree,
built twice and compared byte for byte) plus the signed `status.json`. There
is no server code. The token is read from your terminal session only and is
never written to a file by these scripts.

---

## 1. Cloudflare API token (once)

In the Cloudflare dashboard: My Profile, API Tokens, Create Token, Create
Custom Token.

- Token name: `polkapool-deploy`
- Permissions, nothing else:
  - Account, Workers Scripts, Edit
  - Zone, Workers Routes, Edit
- Account Resources: Include, the Polkadex account only.
- Zone Resources: Include, Specific zone, `polkadex.ee` only.
- Client IP Address Filtering: your current IP, if it is stable.
- TTL: an end date (for example 90 days); make a new token when it ends.

The first deploy attaches the hostname to the Worker as a Custom Domain and
Cloudflare creates the DNS record and certificate itself. If wrangler stops
with an authentication error that names a missing permission (for example
Zone, DNS, Edit), either add exactly that one permission to the token, or add
the Custom Domain once by hand (Workers and Pages, polkapool-testnet,
Settings, Domains and Routes, Add, Custom Domain, `swap-testnet.polkadex.ee`)
and deploy again. Do not create a manual DNS record for the hostname first;
a Custom Domain needs the name to be free.

Also note the Account ID (Workers and Pages overview, right-hand column). It
is not a secret.

## 2. Cloudflare features that change pages (once per hostname)

Anything that rewrites HTML breaks the release check (the served page must be
byte-identical to the built one) and the strict Content Security Policy would
block what it injects anyway. Create one Configuration Rule:

Rules, Configuration Rules, Create rule. Name `polkapool no rewriting`.
When incoming requests match: Hostname is in `swap-testnet.polkadex.ee`
`swap.polkadex.ee`. Then set:

- Email Obfuscation: Off
- Rocket Loader: Off
- Automatic HTTPS Rewrites: Off
- Disable Real User Monitoring (RUM): on (this stops the Web Analytics script injection)
- Disable Zaraz: on
- Disable Apps: on
- Server Side Excludes: Off
- Cloudflare Fonts: Off

Also check, zone wide: Speed, Optimization: Auto Minify is retired by
Cloudflare; if an old setting still shows, leave it off. Security, Bots: Bot
Fight Mode with JavaScript detections injects a script on the free plan; the
CSP blocks it, and section 6 shows if the page was changed.

## 3. Key ceremony (testnet)

Three different people each make one status key on their own computer. Any
two of them can later switch new swaps on or off; one alone cannot. Keep the
key file and its passphrase apart (for example key on an encrypted USB stick,
passphrase in a password manager). Nothing is sent over the network by these
scripts. Each holder needs Node 22.6 or newer and a copy of this repository;
`npm install` is not needed for this step.

On each key holder's machine (choose your own file name; it must be outside
any git repository):

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-keygen.mjs --network polkadex-testnet --out ~/polkapool-status-testnet.pem
```

It asks for a passphrase twice (at least 12 characters) and prints one line,
`0x` followed by 64 characters. Send that line, and only that line, to the
release person. Back up the `.pem` file offline. Never send it.

On the release person's Mac: open `src/config/statusKeys.ts` and paste the
three lines into the three empty `'polkadex-testnet'` slots. Then:

```
cd ~/Projects/Polkadex/polkapool
npm run check
git add src/config/statusKeys.ts
git commit -m "Status keys for polkadex-testnet"
```

Until these slots are filled, the status scripts stop with "fill after
ceremony", and the app keeps new swaps off. A half-filled set is a config
error.

## 4. Signed status file

The status file is the switch. It says, for one network, whether new swaps,
new pool additions and new moves are open, and it expires (at most 7 days).
Two of the three holders sign the exact same intent file. Tracking, refunds
and pool withdrawals never depend on it.

On the release person's Mac, write the intent (change the times to now and
up to 7 days from now, in UTC; sequence goes up by at least 1 every time):

```
cat > ~/polkapool-intent.json <<'EOF'
{
  "network": "polkadex-testnet",
  "sequence": 1,
  "issuedAt": "2026-11-04T09:00:00Z",
  "expiresAt": "2026-11-10T09:00:00Z",
  "swapsOpen": true,
  "poolOpen": true,
  "moveOpen": true,
  "message": null
}
EOF
```

`message` is `null`, `"maintenance"` or `"investigating"` (the app shows its
own fixed sentence for each). All three switches false means halt. Send
`polkapool-intent.json` to two holders.

On each of the two signing holders' machines:

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-sign.mjs --intent ~/polkapool-intent.json --key ~/polkapool-status-testnet.pem --out ~/polkapool-sig-$(whoami).json
```

It shows the status in words and a `body sha256` line. Read that line to each
other by phone: both must be identical. Type `SIGN`, enter the passphrase,
and send the `polkapool-sig-*.json` file (it holds no secret) to the release
person.

On the release person's Mac (needs `npm ci` done once):

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-combine.mjs --network polkadex-testnet --out ~/polkapool-status.json ~/polkapool-sig-alice.json ~/polkapool-sig-bob.json
node --experimental-strip-types scripts/release/status-verify.mjs --network polkadex-testnet --min-hours 24 ~/polkapool-status.json
```

Use the real file names of the two signature files. The verify line must end
with `OK`.

## 5. Deploy

On your Mac. First set the token for this terminal window only; it is not
saved anywhere and disappears when you close the window:

```
printf 'Cloudflare API token: '; read -rs CLOUDFLARE_API_TOKEN; echo; export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here
```

Then, in the same window:

```
cd ~/Projects/Polkadex/polkapool
git status
npm ci --ignore-scripts
STATUS_FILE=~/polkapool-status.json bash scripts/release/deploy-cloudflare.sh testnet
```

To put the site up before the key ceremony (the app then keeps new swaps off
and says so), use `NO_STATUS=1` instead of `STATUS_FILE=...` (testnet only):

```
NO_STATUS=1 bash scripts/release/deploy-cloudflare.sh testnet
```

The script refuses unless: the tree is clean; two builds are byte-identical
(this also leaves `dist/` for the steps after it); the unit tests pass; every guard passes; the build names this network and
commit; the status file is accepted by the app's own rules for at least 24 h
more and its sequence is higher than the one live at the target (the script
fetches `https://HOST/status.json`, read-only, and falls back to the file this
Mac last deployed if that cannot be read, so a deploy from a different Mac or
a fresh clone is still held to the live sequence); nothing
secret-looking is in the upload. It then shows the target, commit,
`filesDigest` and status file hash, and waits for you to type `DEPLOY`.

At the end it prints the Cloudflare version id and the `filesDigest`. Put
both in the release notes. The Status page of the app shows the same
`filesDigest` under "Release fingerprint", so anyone can compare.

When done, close the terminal window (this drops the token from memory).

## 6. Check the live site

The deploy runs this at the end; run it again any time, on your Mac, from the
same commit:

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/verify-live.sh testnet
```

It checks that `version.json` and `release-manifest.json` match the build,
that `index.html` is byte-identical (Cloudflare changed nothing), that the
security headers are present, that hashed files are cached as immutable, that a missing file is a 404 (never
`index.html`, never immutable), and
that `status.json` is served. Every line must say `OK`. This is also the
version monitor: run it on a schedule from a machine that has the release
checked out and built.

## 7. Weekly re-sign, and switching new swaps off

The status file expires. Before it does (at least 24 h before; the deploy
refuses less), repeat section 4 with `sequence` one higher and new times,
then redeploy the SAME release with the new file (section 5, same tag or
commit). The app code does not change; only `status.json` does.

To switch new swaps off (maintenance or an incident): section 4 with
`"swapsOpen": false` (and/or the others false), a `message`, and the next
sequence; then section 5. To turn everything off, set all three to false. To
switch back on, the same with `true`. Two holders are always needed.

If nobody re-signs in time, the file expires and the app turns new
operations off by itself. That is the intended direction.

## 8. Rollback

Preferred, keeps the current status file: check out the previous release and
deploy it with the current `STATUS_FILE` (in a window with the token set, as
in section 5; this works for any release made with this pipeline). Use the
real previous tag or commit in place of `v0.1.0`. Run `npm ci` after the
checkout: an old tag can pin different dependencies, and the build and tests
must use those, not the ones left from the newer release:

```
cd ~/Projects/Polkadex/polkapool
git checkout v0.1.0
npm ci --ignore-scripts
STATUS_FILE=~/polkapool-status.json bash scripts/release/deploy-cloudflare.sh testnet
git checkout -
```

Emergency, fastest, one command: switch Cloudflare back to an earlier
version. This also brings back the `status.json` that was deployed with that
version; if it is older than the one people already saw, the app refuses it
and keeps new swaps off until you redeploy with the current file. Run it in a
window with the token set:

```
npx wrangler versions list --env testnet
npx wrangler rollback paste-the-version-id-here --env testnet --message "rollback"
```

Then run section 6 and announce it.

## 9. Where the status file lives, and the fallback

The app reads `https://swap-testnet.polkadex.ee/status.json` (mainnet:
`https://swap.polkadex.ee/status.json`), served by the same Worker as the
app, never cached (`no-store`), readable from other origins. A copy of the
app at a backup address (IPFS) reads the same address. If that address cannot
be reached, or the file is missing, expired, wrongly signed, for the wrong
network or older than one already seen, the app turns new operations off and
says so; tracking, refunds and pool withdrawals keep working. There is no
second status host: a second one would mean a new release with a second
address in `src/config/networks.ts`, and failing closed is the designed
behaviour when the one host is down.

## 10. IPFS backup (later)

Not part of this deploy. The same `dist/` can be packed and pinned so the app
also lives at a content address:

```
cd ~/Projects/Polkadex/polkapool
NETWORK=polkadex-testnet bash scripts/release/build.sh
npx --yes ipfs-car@3.1.0 pack dist --output release.car
```

The CID it prints goes into the release notes next to `filesDigest`. The
`_headers` file in `dist/` is harmless there; the meta CSP in `index.html`
still applies.

## 11. Mainnet (later)

`swap.polkadex.ee` uses the `mainnet` environment. `scripts/release/build.sh`
and the deploy refuse it while any mainnet config value is null (genesis
hash, spec version, USDT asset, pool, status keys and more). Mainnet needs
its own key ceremony (section 3 with `--network polkadex` and the
`polkadex` slots), its own status file, and a `v` tag on the commit:

```
cd ~/Projects/Polkadex/polkapool
git tag v1.0.0
STATUS_FILE=~/polkapool-status-mainnet.json bash scripts/release/deploy-cloudflare.sh mainnet
```

## Reference

- Build only: `NETWORK=polkadex-testnet bash scripts/release/build.sh`
- Two builds compared: `NETWORK=polkadex-testnet bash scripts/release/repro-check.sh`
- `dist/release-manifest.json`: sha256 of every file, plus `filesDigest`,
  which anyone can recompute: in `dist`, list every file except the manifest,
  sort with `LC_ALL=C sort`, run `shasum -a 256` on each, and take the
  `shasum -a 256` of that output.
- `dist/_headers`: generated from `src/config`; do not edit.
- `wrangler.jsonc`: the two environments; wrangler is pinned in
  `package.json` (4.153.0).
- Deploy history on this Mac: `.deploy/history/` (not committed).
