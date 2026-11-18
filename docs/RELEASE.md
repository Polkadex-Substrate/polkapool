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
built twice and compared byte for byte) plus the signed `status.json`, and one
small Worker, `worker/index.ts` (with `worker/notFound.ts`), that answers only
a request for a file that does not exist: a 404 that nothing may cache (see
section 6). It holds no keys, no state and no bindings, and never sees a
request for a real file. Its source and `wrangler.jsonc` are part of the
release fingerprint: `filesDigest` covers them, and the deploy summary,
`repro-check.sh` and `verify-live.sh` print the Worker source digest. There
is no other server code. The token is read from your terminal session only and is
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

Optional: keep the token in the macOS Keychain and load it with direnv. This
saves pasting it for every deploy; the token never sits in a file. Store it
once on your Mac (the command asks for the token and does not echo it):

```
security add-generic-password -a "$USER" -s polkapool-cloudflare -w
```

Then put these two lines in a file named `.envrc` in the repo folder, and run
`direnv allow` once:

```
export CLOUDFLARE_API_TOKEN="$(security find-generic-password -s polkapool-cloudflare -w)"
export CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here
```

`.envrc` and `.direnv/` are in `.gitignore`, and the `no-secrets` guard fails
if an `.envrc` is tracked or sits in the tree without being ignored, so it
cannot be committed by accident. The file holds no secret, only the lookup. In
that case you can skip the `printf` token line in step 5 below.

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
scripts. Each holder needs Node 22.10 or newer and a copy of this repository;
`npm install` is not needed for this step.

On each key holder's machine (choose your own file name; it must be outside
any git repository):

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-keygen.mjs --network polkadex-testnet --out ~/polkapool-status-testnet.pem
```

It asks for a passphrase twice (at least 16 characters) and prints one line,
`0x` followed by 64 characters. Send that line, and only that line, to the
release person. Back up the `.pem` file offline. Never send it.

The key file is encrypted with scrypt (N 2^17, so each passphrase guess costs
about 128 MB and a fraction of a second) and AES-256-GCM, in a small versioned
envelope. Key files made before this change (PBKDF2, 2048 rounds) still work:
`status-sign.mjs` opens them, prints a warning and offers to save a stronger
copy. You can also make one at any time, with a new passphrase if you like; the
public key does not change and nothing is overwritten:

```
node --experimental-strip-types scripts/release/status-rewrap.mjs \
  --key ~/polkapool-status-testnet.pem --out ~/polkapool-status-testnet.v2.pem
```

Check the new file by signing a drill intent with it, then replace the old file
and every backup of it. Do this before the mainnet ceremony; a mainnet key
should never be written in the old format.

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

The script refuses unless: the tree is clean; no Vite env file is present
(`.env`, `.env.local`, `.env.production`, `.env.production.local`; git ignores
them, so a clean tree does not show them) and `VITE_POLKADEX_RPC_URL` is not
set, because Vite would build them into the release and its bytes would not
match a clean clone (the release refuses rather than building with env files
off, and names each one; `build.sh` refuses the same way; plain `npm run
build` and `npm run check` do read these files, so a local build made with
`.env.local` present is not the release's bytes); two builds are byte-identical
(this also leaves `dist/` for the steps after it); the unit tests pass; every guard passes; the build names this network and
commit; the status file is accepted by the app's own rules for at least 24 h
more and its sequence is higher than the one live at the target (the script
fetches `https://HOST/status.json`, read-only, and falls back to the file this
Mac last deployed if that cannot be read, so a deploy from a different Mac or
a fresh clone is still held to the live sequence); nothing
secret-looking is in the upload. It then shows the target, commit,
`filesDigest`, the Worker source digest and status file hash, and waits for you to type `DEPLOY`.

At the end it prints the Cloudflare version id and the `filesDigest`. Put
both in the release notes. The Status page of the app shows the same
`filesDigest` under "Release fingerprint", so anyone can compare.

When done, close the terminal window (this drops the token from memory).

## 5a. Fresh install before a release build

The release build refuses a `node_modules` that differs from `package-lock.json`
(`scripts/release/lib/node-modules-check.mjs`, run by `build.sh` and
`repro-check.sh`, so by the deploy). After a branch switch, a dependabot
checkout or any local edit, run this first:

```
npm ci --ignore-scripts
```

The check compares versions, tarball addresses and integrity strings and the
installed `package.json` of each package. It cannot see an edit inside a
package that keeps its version, so for the release itself always start from a
fresh `npm ci --ignore-scripts`.

## 6. Check the live site

The deploy runs this at the end; run it again any time, on your Mac, from the
same commit:

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/verify-live.sh testnet
```

It checks that `version.json` and `release-manifest.json` match the build,
that `index.html` is byte-identical (Cloudflare changed nothing), that every
file the release manifest lists (every script chunk, font, the SBOM; not
`_headers`, which Cloudflare reads and does not serve) is served with its
manifest sha256, one request each, that the
security headers are present, that hashed files are cached as immutable, that a missing file is a 404 with
`Cache-Control: no-store` (never `index.html`, never immutable), and
that `status.json` is served. When the last deploy uploaded a status file
(`.deploy/site/status.json` exists), not serving it is a `FAIL`; only a
`NO_STATUS=1` deploy gets the info line instead. Every line must say `OK`. This is also the
version monitor: run it on a schedule from a machine that has the release
checked out and built. On a monitor machine that did not run the deploy,
`.deploy/site/status.json` does not exist, so a status file the host stopped
serving is only an info line there, not a `FAIL`. Copy the deployed
`.deploy/site/status.json` to the same path on that machine (it is public)
so the monitor fails when the live status file goes missing or differs; copy
it again after every status update.

It starts with a block that says which addresses the host resolves to on your
machine (`dig`, then `dscacheutil` on a Mac, then `getent`) and which curl is
in use. If the name does not resolve at all it stops there with that one
reason: that is DNS on your machine or network (a VPN, a filter, being
offline), not the release. Every later failure prints curl's own error line,
its exit code and the HTTP status (`000` means no response), so "it works from
elsewhere" can be told apart from a certificate, proxy or DNS problem on your
side; paste the whole output when you ask for help.

The missing-file 404 comes from `worker/index.ts`, the only Worker code of
the deploy. Cloudflare runs it only when no file matches a request (there is
no `run_worker_first`), so every real file, `index.html` included, is still
served by the static asset layer with `dist/_headers` and costs no Worker
request. Without it Cloudflare answered a missing `/assets/` file under the
`/assets/*` rule of `_headers` (`immutable`, one year), so a browser could keep
a 404 for a chunk name and not see the file after a later deploy or a
rollback. If the check says a missing asset "is a 404 that browsers may keep",
the deploy went out without the Worker: check `wrangler.jsonc` (`main`,
`compatibility_flags`) and the wrangler log. A bot asking for many missing
paths uses Worker requests (the free plan allows 100,000 a day); real files
never do, so they keep being served.

If `TMPDIR` points at a directory that is missing or cannot be written, the
check (like every release script and guard) prints one line saying so and uses
`/tmp` instead; if it cannot make a temporary directory at all it stops with
one `FAIL` line that names `TMPDIR`. `TMPDIR=/tmp bash scripts/release/verify-live.sh testnet`
works around a broken setting for one run.

## 6a. Tag the release

Make the release tag BEFORE the deploy, on your Mac, from the clean checkout
the release was built from (run `scripts/release/build.sh` first; it writes the
`dist/` the tag describes). The Cloudflare version id does not exist yet, so the
tag does not carry it; you record it after the deploy (below). One procedure
for both networks:

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/tag-release.sh v0.1.0-testnet
git push origin v0.1.0-testnet
```

The name is `vX.Y.Z-testnet` or `vX.Y.Z-mainnet` and must match the network
`dist/` was built for. The script refuses a dirty tree, a `dist/` built from
another commit than HEAD, a tag that already exists and a bad name, and it
never moves a tag. The tag message holds the commit, the network, the
`filesDigest` and the SBOM sha256, read from `dist/release-manifest.json` and
`dist/version.json`. (A version id already known may be passed as a second
argument and is then written into the message.)

Signing: with `git config user.signingkey` set, the script makes a signed tag
(`git tag -s`). Set that up once (a GPG key, or an SSH key with
`git config gpg.format ssh` and `git config gpg.ssh.allowedSignersFile`) and
keep the public key where readers can get it. Without a key it still makes an
annotated tag (git signs it anyway when `tag.gpgSign` is true). The script
reads the tag it made to say which it is: a signed tag ends with an `OK` line
and exit 0; an unsigned one ends with a `WARN tag-release:` line and exit 2, so
a checklist or script that checks either does not treat it as done. Delete it
with `git tag -d <tag>` if it has not been pushed, set up the key, and run it
again. A configured key that cannot sign stops the script rather than falling
back to an unsigned tag.

The script never pushes. It prints the command; run it when you have looked at
the tag (`git show <tag>`, and `git tag -v <tag>` for a signed one).

The gate: before a mainnet deploy, `bash scripts/release/check-tag.sh mainnet`
(the deploy runs it in step 2) requires on HEAD a `vX.Y.Z-mainnet` tag that is
annotated, was made by `tag-release.sh`, is signed and verifies, and HEAD on a
remote branch (run `git fetch` first). A plain `git tag v1.0.0` is refused. A
testnet deploy needs no tag.

After the deploy, record the version id it printed, in a second step that
leaves the tag alone:

```
bash scripts/release/tag-release.sh --record v0.1.0-testnet <cloudflare-version-id>
```

That writes `.deploy/history/release-<tag>.txt` (tag, commit, version id) and
never overwrites a different id.

Then fill `docs/RELEASE-NOTES-TEMPLATE.md` for the release (copy it, fill every
`{{...}}`) and publish it with the tag. The same `filesDigest` is what the
Status page shows under "Release fingerprint" and what a second person's build
must reproduce (section 10).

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

## 10. IPFS backup, two pinners (later; DNSLink later still)

Not part of the Cloudflare deploy, and nothing here is needed to release. The
same `dist/` is packed into one content-addressed archive (CAR) and pinned by
two independent pinners, so a copy of the app also lives at a content address
that nobody, including us, can change. A different address means a different
browser origin: the activity list of the main address does not carry over, and
the status file is read from the Worker address (section 9).

Offline and deterministic: `ipfs-car` is a pinned dev dependency (see
`package.json`), installed by `npm ci`; nothing is downloaded at pack time and
nothing is uploaded by the script.

1. On your Mac, build the release from a clean, committed tree and pack it.
The build needs Node 22.10 or newer within Node 22 (earlier Node 22
releases ship npm 10.8) and npm 10.9 (the npm that ships with Node 22.10 and later): the SBOM
in `dist/` is written by `npm sbom`, whose output changes between npm
releases, and its hash is in the manifest and so in the CID. On any other npm
line `npm ci` stops first: `.npmrc` has `engine-strict`, so it fails with
`EBADENGINE ... Required: {"npm":">=10.9.0 <10.10.0"}` before anything is
installed. If `npm --version` does not start with `10.9.`, run
`npm install -g npm@10.9` and start again from `npm ci`. `npm run build` is
the second gate: it stops with "the SBOM is made with npm 10.9 ..." if an
npm of another line gets that far. The manifest records the line as
`sbom.generator`.

```
cd ~/Projects/Polkadex/polkapool
git status
node --version
npm --version
npm ci --ignore-scripts
NETWORK=polkadex-testnet bash scripts/release/build.sh
bash scripts/release/ipfs-pack.sh
```

It packs twice and refuses if the two CARs differ, if the CAR's root is not
the CID the tool printed, or if the CAR does not hold exactly the files in
`dist/` (dot-files such as `.well-known/` included). It prints `OK   ipfs-pack: root CID bafy...` and writes,
under `.release/` (not committed):

- `polkapool-<network>-<commit>.car`, the archive to pin;
- `polkapool-<network>-<commit>.pack.json`, the release record: network,
  commit, `filesDigest`, `sbomSha256`, `sbomGenerator`, `cid`, `carSha256`,
  `carBytes`, tool.

The CID is in this record and not in `dist/release-manifest.json` on purpose:
the CID covers every file in `dist/`, the manifest included, so the manifest
cannot contain it. Paste the record into the release notes next to the
Cloudflare version id.

2. A second person checks out the same commit, runs the same three commands
and compares the CID by phone or chat. It must be identical. If it is not, do
not pin: compare `dist/release-manifest.json` file by file to find which file
differs (cross-machine reproducibility has not been proved yet, DECISIONS 27).

3. Pinner 1, your own Kubo (IPFS) node, on the machine that runs it. Copy the
CAR there, then:

```
ipfs dag import polkapool-polkadex-testnet-paste-commit-here.car
ipfs pin ls --type=recursive paste-the-cid-here
```

`ipfs dag import` pins the CAR's root. The second command must print the CID.

4. Pinner 2, a paid pinning service that is a different company on different
infrastructure from pinner 1. Either upload the CAR with the service's CAR
upload (dashboard or its own command line), or add the CID using the service's
Pinning Service API with the public address of pinner 1 as `origins`. Keep its
access token out of the repository and out of this shell history.

5. Check retrieval through two independent public gateways, in subdomain form
(on your Mac; replace the CID; the printed `commit` must match the release
notes):

```
curl -fsS https://paste-the-cid-here.ipfs.dweb.link/version.json
curl -fsS https://paste-the-cid-here.ipfs.w3s.link/version.json
```

Open one of the two addresses in a browser and read the "Release fingerprint"
on the Status page: it must equal `filesDigest` in the record. A first
retrieval can take minutes; a failure that lasts means the pin did not take.

6. Keep the last five CIDs pinned on both pinners; unpin older ones only after
a newer release has been verified. Rollback of this copy is simply publishing
the previous CID again; it has no effect on the main address.

DNSLink, later and only after steps 1 to 6 have worked for a real release: a
DNS `TXT` record `_dnslink.<name> "dnslink=/ipfs/<cid>"` on a gateway
hostname makes a name follow the newest CID, with the record's TTL (300 s)
bounding rollback time. It needs its own hostname, because
`swap-testnet.polkadex.ee` and `swap.polkadex.ee` are Workers Custom Domains
(section 1) and one name cannot be both. Until the CEO decides, nothing in
the build assumes DNSLink.

The `_headers` file in `dist/` is harmless on IPFS; the meta CSP in
`index.html` still applies.

## 11. Mainnet (later)

`swap.polkadex.ee` uses the `mainnet` environment. `scripts/release/build.sh`
and the deploy refuse it while any mainnet config value is null (genesis
hash, spec version, USDT asset, pool, status keys and more). Mainnet needs
its own key ceremony (section 3 with `--network polkadex` and the
`polkadex` slots), its own status file, and the signed release tag of
section 6a on the commit, made before the deploy. The deploy refuses a mainnet
release without it (`scripts/release/check-tag.sh mainnet`):

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/tag-release.sh v1.0.0-mainnet
git push origin v1.0.0-mainnet
bash scripts/release/check-tag.sh mainnet
STATUS_FILE=~/polkapool-status-mainnet.json bash scripts/release/deploy-cloudflare.sh mainnet
bash scripts/release/tag-release.sh --record v1.0.0-mainnet <cloudflare-version-id>
```

## Reference

- Build only: `NETWORK=polkadex-testnet bash scripts/release/build.sh`
- Two builds compared: `NETWORK=polkadex-testnet bash scripts/release/repro-check.sh`
- `dist/release-manifest.json`: sha256 of every file, plus `workerFiles` and
  `workerDigest` (the not-found Worker source: `worker/index.ts`,
  `worker/notFound.ts`, `wrangler.jsonc`) and `filesDigest`, which covers both
  and which anyone can recompute: in `dist`, list every file except the
  manifest, sort with `LC_ALL=C sort`, run `shasum -a 256` on each; then, from
  the repository root, run `shasum -a 256` on `./worker/index.ts`,
  `./worker/notFound.ts` and `./wrangler.jsonc` in that order; take the
  `shasum -a 256` of all those lines together:
  `{ (cd dist && find . -type f ! -name release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$f"; done); for f in worker/index.ts worker/notFound.ts wrangler.jsonc; do shasum -a 256 "./$f"; done; } | shasum -a 256`.
  `workerDigest` is the `shasum -a 256` of the last three lines alone.
  What wrangler uploads is bundled from exactly those files, so the same
  source gives the same Worker; the bundle itself is not hashed because
  its bytes depend on the wrangler version.
- `dist/sbom.cdx.json`: the software bill of materials (CycloneDX 1.5 JSON,
  from `package-lock.json` through `npm sbom`, made deterministic by
  `scripts/release/lib/sbom.ts`, and written only by the npm line in
  `package.json` `engines.npm`, 10.9 today; the manifest says which under
  `sbom.generator`). Its sha256 is in `dist/release-manifest.json`
  under `sbom` and the `release-files` guard checks both. It lists the whole
  lockfile, build tools included; components marked
  `cdx:npm:package:development=true` are not in the shipped bundle. Publish it
  with the release notes.
- `dist/_headers`: generated from `src/config`; do not edit.
- `bash scripts/release/ipfs-pack.sh`: section 10.
- `bash scripts/release/pin-actions.sh`: pins the CI workflow actions by commit
  SHA after selecting reviewed release tags (`--dry-run` first). CI actions
  are already pinned; keep `ACTIONS_PINNED_MODE="fail"` in
  `scripts/guards/actions-pinned.conf` when upgrading them.
- Browser tests and Lighthouse: `docs/QUALITY.md`.
- `wrangler.jsonc`: the two environments and the not-found Worker
  (`main`: `worker/index.ts`, run only on a miss; section 6); wrangler is
  pinned in `package.json` (4.153.0).
- Deploy history on this Mac: `.deploy/history/` (not committed).
