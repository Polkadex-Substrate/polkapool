# Release run sheet: Cloudflare Workers, status keys, status file

Who this is for: the CEO (holds the Cloudflare account and the tokens) and the
three status key holders. Every command block says where it runs. Blocks are
written for macOS Terminal (zsh) and also work in bash 3.2. Paste a block as
it is; none of them contains comments.

Order for the first testnet release:

1. Create the Cloudflare API tokens (once): a deploy token and a status
   publisher token per network.
1b. Create the two status KV namespaces and write their ids into
   `wrangler.jsonc` (once).
2. Turn off the Cloudflare features that change pages (once).
3. Key ceremony: three holders each make a key; the public keys go into the repo.
4. First signed status file.
5. First publish of the status file to KV (section 7), then the first deploy
   of the code to swap-testnet.polkadex.ee (section 5).
6. Check the live site.

Before the first release that has the "Report a problem" form (DECISIONS 280),
on each network: set the Worker secret `FEEDBACK_SLACK_WEBHOOK` (section 5c,
docs/FEEDBACK.md). Without it the form says reports cannot be sent, and the
Worker logs `not_configured`.

There is no routine re-signing: a status file has no expiry, and the holders
sign only to halt or to reopen (section 7, no deploy). After a halt, a release
raises `minSeq` (section 7a), and a pre-signed halt file lets one person halt
with one command (section 7b). Rollback is section 8. Mainnet is section 11 and stays blocked until
its config is filled.

What gets deployed: the files in `dist/` (built from a clean, committed tree,
built twice and compared byte for byte; they include one share page per tab,
`pool.html` served at `/pool`, and this network's link-preview images under
`og/`, DECISIONS 285), and one small Worker,
`worker/index.ts` (with `worker/notFound.ts`), that answers three things: a
request for a file that does not exist (a 404 that nothing may cache, see
section 6), `/status.json`, which it reads from the STATUS KV namespace
of that network, and `/api/feedback`, the problem report form, which it
forwards to Slack (docs/FEEDBACK.md). It holds one secret, the Slack webhook
of section 5c, and no keys, and it never sees a request for a real
file. Its source and `wrangler.jsonc` are part of the release fingerprint:
`filesDigest` covers them, and the deploy summary, `repro-check.sh` and
`verify-live.sh` print the Worker source digest. There is no other server
code.

What is NOT deployed: the signed status file (the switch). It lives in KV
and is changed only by `scripts/release/status-publish.sh` (section 7), which
never builds or deploys code. A deploy or a rollback of the code never
changes the switch, and flipping the switch never deploys code (audit
REL-7).

The deploy and publish scripts ask for the token themselves (or read it from
the macOS Keychain) and give it to the `wrangler` process only. A token in the
environment is refused: every program a script starts can read the
environment it was started with, even after an `unset` (review S3 M2). The
build, the tests and the guards run while no token exists anywhere (audit
REL-4). Tokens are never written to a file, with one exception: in the
GitHub testnet deploy (section 5b) the workflow writes the testnet deploy
token to a private file in the runner's temporary folder, and the deploy
script reads and deletes it before anything else starts. That job builds
nothing and runs no tests; section 5b says what can still reach the token
there.

---

## 1. Cloudflare API tokens (once)

Four tokens, made by the CEO, each for one job on one network. On mainnet the
second person on call gets a status token of their own (section 7b). Keep them
apart (a password manager entry each); never put one in a file, a chat or a
ticket. Make each status token in the Cloudflare dashboard under My Profile,
API Tokens, Create Token, Create Custom Token. Make each deploy token under
Manage Account, Account API Tokens, Create Token, because only an account
token can be limited to one Worker:

| Token name (and its Keychain entry) | Asked for by | Permissions, nothing else |
| --- | --- | --- |
| `polkapool-deploy-testnet` | `deploy-cloudflare.sh testnet` | Specified Workers, `polkapool-testnet` only, Editor; Specified Domains, `polkadex.ee` only, Workers Routes, Edit |
| `polkapool-deploy-mainnet` | `deploy-cloudflare.sh mainnet` | Specified Workers, `polkapool-mainnet` only, Editor; Specified Domains, `polkadex.ee` only, Workers Routes, Edit |
| `polkapool-status-testnet` | `status-publish.sh testnet` | Account, Workers KV Storage, Edit |
| `polkapool-status-mainnet` | `status-publish.sh mainnet` | Account, Workers KV Storage, Edit |

Make the two status tokens as personal tokens (My Profile, API Tokens), not
as account API tokens: an account API token with Workers KV Storage Edit got
no Workers KV access in this account (its verify call answered active, every
KV call answered 10000 Authentication error), while a deploy token works as
an account token.

For every token:

- Status tokens: Account Resources, Include, the Polkadex account only.
- Deploy tokens: two policies, as in the table. Never use Workers Scripts,
  Edit for a routine deploy: it covers every Worker in the account, other
  projects included. The token name may end in its month, but the Keychain
  entry keeps the name in the table.
- The first deploy to a network whose Worker does not exist yet: Cloudflare
  cannot limit a token to it. Make a token with Workers Scripts, Edit and
  Workers Routes, Edit that expires in 7 days, deploy once, delete it, then
  make the limited one.
- To check a new deploy token without a deploy, run the `wrangler versions
  list` line of section 8, then see that its "Last used" time in the
  dashboard is now. This proves reading only. The next deploy proves the rest.
- Status tokens: KV permissions cover every namespace in the account; there
  is no per-namespace choice. A status token cannot deploy code and cannot
  sign: the app accepts only files signed by two of the three key holders, so
  the worst a stolen status token can do is delete the file (the app then
  turns new operations off) or put back an older signed file (the publish
  script refuses that, the API would not; browsers that never saw the newer
  file take it until a release raises `minSeq`, section 7a). Keep it as
  carefully as a deploy token.
- Client IP Address Filtering: your current IP, if it is stable.
- TTL: an end date (for example 90 days); make a new token when it ends.

The scripts ask for the token by name (for example "Paste the testnet deploy
token (polkapool-deploy-testnet; input hidden)"): paste exactly that one.
They refuse any token variable in the environment (`CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_API_TOKEN_TESTNET`, `CLOUDFLARE_STATUS_TOKEN_TESTNET` and the
like, from an older version of this sheet) and every other `CLOUDFLARE_*`,
`CF_*` or `WRANGLER_*` variable except `CLOUDFLARE_ACCOUNT_ID`: run `unset`
on each one named and remove it from `.envrc` or your shell profile.

The first deploy attaches the hostname to the Worker as a Custom Domain and
Cloudflare creates the DNS record and certificate itself. If wrangler stops
with an authentication error that names a missing permission (for example
Zone, DNS, Edit), either add exactly that one permission to that deploy
token, or add the Custom Domain once by hand (Workers and Pages,
polkapool-testnet, Settings, Domains and Routes, Add, Custom Domain,
`swap-testnet.polkadex.ee`) and deploy again. Do not create a manual DNS
record for the hostname first; a Custom Domain needs the name to be free. If
the deploy stops naming Workers KV Storage, add Account, Workers KV Storage,
Read to that deploy token (it binds the namespace by id and never writes it).

Also note the Account ID (Workers and Pages overview, right-hand column). It
is not a secret.

Optional: keep each token in the macOS Keychain instead of pasting it. Store
it once on your Mac (the command asks for the token and does not echo it; one
entry per token, named like the token):

```
security add-generic-password -a "$USER" -s polkapool-deploy-testnet -w
```

Then put `TOKEN_FROM_KEYCHAIN=1` in front of the deploy or publish line: the
script reads the entry named like the token at the moment it needs it,
instead of asking, for example:

```
TOKEN_FROM_KEYCHAIN=1 CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh testnet
```

Do not load tokens with direnv or export them in a shell profile: every
program started in that folder (`npm run dev`, `npm test`, an editor, an
agent) would read them.

## 1b. Status KV namespaces (once, before the first deploy of this version)

The status file lives in one KV namespace per network. Create both once.

In the Cloudflare dashboard: Storage and Databases, KV (Workers KV), Create
a namespace. Name it `polkapool-status-testnet`. Create a second one named
`polkapool-status-mainnet`. Each shows an ID of 32 hex characters (it is not
a secret).

Or with wrangler on your Mac, with a status token (it asks for the token and
does not echo it). It runs in a new empty folder, so wrangler reads no `.env`
or config file from the repository, and `--update-config=false` stops it from
offering to edit a config (review S3 L1):

```
cd "$(mktemp -d)"
printf 'Status token: '; read -rs T; echo
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here ~/Projects/Polkadex/polkapool/node_modules/.bin/wrangler kv namespace create polkapool-status-testnet --update-config=false
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here ~/Projects/Polkadex/polkapool/node_modules/.bin/wrangler kv namespace create polkapool-status-mainnet --update-config=false
unset T
cd ~/Projects/Polkadex/polkapool
```

If wrangler still asks "Would you like Wrangler to add it on your behalf?",
answer no.

Both namespaces exist (`polkapool-status-testnet` and
`polkapool-status-mainnet`, the mainnet one created on 2026-12-16), and both
ids are committed in `wrangler.jsonc`, under `env.testnet.kv_namespaces` and
`env.mainnet.kv_namespaces`. The deploy and publish scripts refuse an
environment whose id is not 32 hex characters. A changed id is part of the
Worker fingerprint, so it is a new release.

Then, in this order (testnet shown; mainnet is the same with `mainnet`):

1. Publish the current signed status file to the empty namespace. Its
   sequence must be higher than the file the site serves today (the script
   reads it): use the next sequence (section 4). `FIRST_PUBLISH=1` is only
   for an empty namespace; the script refuses it once KV holds a file:

```
cd ~/Projects/Polkadex/polkapool
FIRST_PUBLISH=1 CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/status-publish.sh testnet ~/polkapool-status.json
```

   It asks for the testnet status publisher token once the file has passed
   the app's rules (paste it; it is not shown).

   It ends with a `WARN` line saying the site does not serve the file yet:
   the code live now is from before KV and serves the file it was uploaded
   with. That is expected here.

2. Deploy the release that contains the KV Worker (section 5). From then on
   the Worker answers `/status.json` from KV:

```
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh testnet
```

3. Run `bash scripts/release/verify-live.sh testnet` (section 6). It must say
   `status.json served from KV, identical to the file this Mac last
   published`.

Write down the Cloudflare version id of that first KV deploy: section 8 never
rolls back to a version older than it.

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
scripts. Each holder needs Node 22.12 or newer and a copy of this repository;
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
new pool additions and new moves are open. It has no expiry: it stays live
until a newer signed file replaces it (DECISIONS 262). A file signed before
that decision still carries `expiresAt`: the app and the status scripts
accept it and ignore that field.
Two of the three holders sign the exact same intent file. Tracking, refunds
and pool withdrawals never depend on it.

On the release person's Mac, write the intent (`issuedAt` is now, in UTC, and the
sequence goes up by at least 1 every time):

```
cat > ~/polkapool-intent.json <<'EOF'
{
  "network": "polkadex-testnet",
  "sequence": 1,
  "issuedAt": "2026-11-04T09:00:00Z",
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

On each of the two signing holders' machines, pull this release first (`git pull`). A checkout from
before DECISIONS 262 still asks for `expiresAt`, so it cannot sign this intent, and a halt would
wait for the update:

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-sign.mjs --intent ~/polkapool-intent.json --key ~/polkapool-status-testnet.pem --out ~/polkapool-sig-$(whoami).json
```

The script asks for the key passphrase first, then shows the status in words
and a `body sha256` line. Read that line to each other by phone: both must be
identical. Then type `SIGN`, and send the `polkapool-sig-*.json` file (it holds no secret) to the release
person.

On the release person's Mac (needs `npm ci` done once):

```
cd ~/Projects/Polkadex/polkapool
node --experimental-strip-types scripts/release/status-combine.mjs --network polkadex-testnet --out ~/polkapool-status.json ~/polkapool-sig-alice.json ~/polkapool-sig-bob.json
node --experimental-strip-types scripts/release/status-verify.mjs --network polkadex-testnet ~/polkapool-status.json
```

Use the real file names of the two signature files. The verify line must end
with `OK`.

## 5. Deploy

On your Mac. The deploy line carries no token: after you type `DEPLOY` the
script asks for the deploy token of that network (paste it; it is not shown),
or reads it from the Keychain with `TOKEN_FROM_KEYCHAIN=1` (section 1):

```
cd ~/Projects/Polkadex/polkapool
git status
npm ci --ignore-scripts
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh testnet
```

(`bash scripts/release/deploy-cloudflare.sh testnet` alone works when
`CLOUDFLARE_ACCOUNT_ID` is already set in the window; the account id is not a
secret.)

The deploy does not touch the status file: it stays as last published in KV
(section 7). The site can go up before the key ceremony; with nothing in KV
the app keeps new swaps off and says so.

The token exists only after `DEPLOY`, in an unexported shell variable, and
only the `wrangler deploy` process gets it. wrangler starts with
`--config` naming the committed `wrangler.jsonc` and an environment built from
nothing (PATH, HOME, the token, the account id, the Cloudflare API address
and metrics off). The script refuses, by name, at the start and again just
before wrangler starts: any token variable in the environment; any other
`CLOUDFLARE_*`, `CF_*` or `WRANGLER_*` variable except `CLOUDFLARE_ACCOUNT_ID`;
any `.env` or `.env.*` file except `.env.example`, any `.dev.vars*`, a
`wrangler.json` or `wrangler.toml`, a `.wrangler/deploy` folder (it redirects
wrangler to another config) and an `.npmrc` that differs from the committed
one. Git ignores most of these, so a clean tree does not show them, and a
package in the build or the tests could write one; if one appears during the
run, nothing is uploaded and you should find out what wrote it (review S3
H1). It also refuses a `wrangler.jsonc` without the namespace id for this
network (section 1b) and `STATUS_FILE` (the old way).

Then it refuses unless: the tree is clean; no Vite env file is present
(`.env`, `.env.local`, `.env.production`, `.env.production.local`; git ignores
them, so a clean tree does not show them) and `VITE_POLKADEX_RPC_URL` is not
set, because Vite would build them into the release and its bytes would not
match a clean clone (the release refuses rather than building with env files
off, and names each one; `build.sh` refuses the same way; plain `npm run
build` and `npm run check` do read these files, so a local build made with
`.env.local` present is not the release's bytes); two builds are byte-identical
(this also leaves `dist/` for the steps after it); the unit tests pass; every
guard passes; the build names this network and commit; `dist/` holds no
`status.json`; nothing secret-looking is in the upload. It then shows the
target, commit, `filesDigest` and the Worker source digest, and waits for you
to type `DEPLOY`.

At the end it prints the Cloudflare version id and the `filesDigest`. Put
both in the release notes. The Status page of the app shows the same
`filesDigest` under "Release fingerprint", so anyone can compare.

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

## 5b. Deploy testnet from GitHub

Testnet can also be deployed from GitHub Actions (CEO decision 2026-12-06,
DECISIONS 271): a manual button on `main`, and nothing is uploaded until the
CEO approves the run in GitHub. The workflow is
`.github/workflows/deploy-testnet.yml`. The section 5 deploy from the Mac
still works and is unchanged.

Two jobs:

- `verify` has no secret and no environment. It runs `npm ci --ignore-scripts`,
  `npm run check` (typecheck, tests with the coverage gates, build, guards), the
  testnet release build twice (`repro-check.sh`, byte-identical), and
  `release-artifact.sh stage`: the mainnet-nulls guard and every guard for
  testnet, the build names testnet and the commit, no `status.json`, nothing
  secret-looking, and its `filesDigest` recomputed. It hands the release
  (`dist` and the Worker source: `worker/index.ts`, `worker/notFound.ts`,
  `wrangler.jsonc`) to the next job as the artifact
  `polkapool-testnet-release` (kept 3 days) and publishes the `filesDigest`
  as a job output.
- `deploy` runs in the Environment `testnet` and waits for the approval. It
  installs no package of the project, builds nothing and runs no test or
  guard. It downloads the release, installs wrangler alone
  (`install-deploy-tools.sh`, below), writes the token file, and runs
  `deploy-cloudflare.sh testnet --upload-only`: the same refusals as on the
  Mac (token variables, env files, `.wrangler/deploy`, other `CLOUDFLARE_*`,
  `CF_*` and `WRANGLER_*` variables, the KV id, a clean tree at the run's
  commit), then `release-artifact.sh check`: the release holds exactly `dist`
  and the three Worker files, regular files only, the Worker files equal the
  checkout, and the `filesDigest` recomputed from the downloaded files equals
  the manifest's and the verify job's output; any difference stops it before
  wrangler starts. Then wrangler uploads, the history line and the job
  summary are written, and `verify-live.sh testnet` checks the live site.

How wrangler is installed: `scripts/release/deploy-tools/` holds a
`package.json` and `package-lock.json` derived from the project's
`package-lock.json` (wrangler and every package it needs, each with the same
version, tarball address and integrity; nothing else). `install-deploy-tools.sh`
checks that the committed files are still exactly that derivation
(`deploy-tools.mjs --check`, plain Node and project code, no package), runs
`npm ci --ignore-scripts` there (npm checks every tarball against its
integrity; no install script runs), compares the installed tree with that lock
(`node-modules-check.mjs`) and checks the wrangler version. CI runs the same
`--check`, so a wrangler bump in `package-lock.json` fails until someone runs
`node --experimental-strip-types scripts/release/deploy-tools.mjs --write`
and commits the result. This was chosen over `npx wrangler@<version>`, which
locks only wrangler's own tarball and resolves its dependencies fresh.

What can reach the token, said plainly. GitHub sends every secret of the
deploy job to the runner when the job starts (after the approval), and it
stays in the memory of the runner process for the whole job. Hosted runners
give the job passwordless `sudo`, so any program that runs in that job could
read it there, whatever step names the secret. The private file, the
unexported variable and the clean environment of each child keep the token
out of logs, child environments, files left behind, caches and artifacts;
they do not hide it from code running in the job. So the deploy job runs only:
GitHub's own actions pinned by commit (checkout, setup-node, download-artifact,
upload-artifact), the project's own bash scripts and plain Node scripts, and
wrangler with its locked dependencies (for example esbuild, which wrangler
starts to bundle the Worker). Of third-party packages, wrangler and its
locked dependencies are the only code that runs where the token is, and
wrangler is the only process that gets it in its environment. The test tools,
the bundler of the app and the rest of the project's 396 packages never run
there.

What the token can do. Workers Scripts Edit is account wide: whoever holds
`CLOUDFLARE_API_TOKEN_TESTNET` can upload any code to every Worker of the
account, the mainnet Worker `polkapool-mainnet` (swap.polkadex.ee) included,
and with Zone, Workers Routes, Edit it could also put a Worker in front of any
hostname of `polkadex.ee`. The deploy script refuses mainnet; the token does
not. Until mainnet moves to its own Cloudflare account, keep the token as
small and short-lived as below. The real separation is that separate
Cloudflare account for mainnet (planned for Sprint 10, ROADMAP S10-5); then
this token belongs to an account that holds no mainnet Worker.

One-time setup by the CEO, in the browser:

1. Cloudflare: make one more deploy token, `polkapool-deploy-testnet-github`,
   with Account, Workers Scripts, Edit, for the Polkadex account only, and
   nothing else: no Zone permission, no User, no DNS. The deploy path needs
   no Zone permission as far as the code shows: `wrangler.jsonc` names
   `swap-testnet.polkadex.ee` only as a Custom Domain, and wrangler 4.156.2
   sends a Custom-Domain-only deploy to account endpoints
   (`/accounts/<id>/workers/...`, including the domains changeset) and to no
   `/zones/` endpoint. When the Worker was last changed in the dashboard,
   4.156.2 also leaves out the read of its routes that 4.153.0 made first
   (DECISIONS 281). The Custom Domain already exists from the first Mac
   deploy. This was not tried against Cloudflare from the build sandbox: if
   the first GitHub deploy stops with an authentication error at the Custom
   Domain step, add Zone, Workers Routes, Edit for the `polkadex.ee` zone only
   and write it down here; if it names Workers KV Storage, add Account,
   Workers KV Storage, Read. If the token page lets you pick specific Workers,
   pick `polkapool-testnet` only. End date: 30 days; make a new token when it
   ends. Leave Client IP Address Filtering off: GitHub's runners have no fixed
   address. A separate token means the Mac token and the GitHub token can be
   revoked apart, and Cloudflare's audit log tells them apart.
2. GitHub, the polkapool repository, Settings, Environments, New
   environment, name `testnet`, then in that environment:
   - Deployment protection rules: tick Required reviewers and add the CEO.
     Leave Prevent self-review off (the CEO starts and approves the run).
     Leave "Allow administrators to bypass configured protection rules"
     unticked.
   - Deployment branches and tags: Selected branches and tags, add `main`
     only. This rule is the control that keeps any other branch, and so any
     changed copy of the workflow, away from the secret: GitHub refuses the
     job before the reviewer is asked.
   - Environment secrets, Add environment secret: name
     `CLOUDFLARE_API_TOKEN_TESTNET`, value the token from step 1. Add it to
     this environment only, never as a repository or organisation secret.
   - Environment variables, Add environment variable: name
     `CLOUDFLARE_ACCOUNT_ID`, value the account id (section 1; not a
     secret).
3. GitHub, Settings, Rules, Rulesets, New branch ruleset, target `main`,
   Enforcement Active, no bypass list: Restrict deletions; Block force
   pushes; Require a pull request before merging, with Require review from
   Code Owners; and Require status checks to pass, with the one check
   `ci-ok` (the CI gate job: it is green only when every job that had to run
   passed, the full set or, for a pull request that changes only docs, the
   docs checks; DECISIONS 290). `.github/CODEOWNERS` names the team
   `@Polkadex-Substrate/polkapool-release` for `.github/workflows/`,
   `scripts/release/`, `scripts/ci/`, `scripts/guards/`, `wrangler.jsonc`, `worker/`,
   `package.json`, `package-lock.json` and the CODEOWNERS file itself, so a
   change to any of them needs a code owner's approval. Create that team with
   the CEO and at least one second maintainer, both with write access to the
   repository. GitHub never counts an approval by the author of the pull
   request, so with the CEO as the only member a pull request the CEO opens on
   an owned path could not be merged at all; with a second maintainer in the
   team, either can approve the other's pull request.
   The CEO decides who the second maintainer is.
   What the rule stops is anyone outside the team changing the release path
   without a code owner's review.
4. GitHub, Settings, Actions, General: fork pull requests need approval to
   run; Workflow permissions: read repository contents only. Keep the list of
   repository and organisation admins short: an admin can edit the
   Environment (remove the reviewer, widen the branch rule), and no file in
   the repository can prevent that.
5. On the Mac, once: the download-artifact action was pinned in the build
   sandbox, which cannot reach GitHub. Check it as DECISIONS 238 did for the
   others:
   `git ls-remote https://github.com/actions/download-artifact 'refs/tags/v6.0.0'`
   must print `018cc2cf5baa6db3ef3c5f8a56943fffe632ef53`; if it does not, run
   `bash scripts/release/pin-actions.sh` after setting that line to the tag
   and review the diff.

The deploy job also stops unless the run's workflow is
`.github/workflows/deploy-testnet.yml` of `main` at the run's own commit
(`GITHUB_WORKFLOW_REF` and `GITHUB_WORKFLOW_SHA`). That is a consistency
check; the branch rule of step 2 and the ruleset of step 3 are what protect
the workflow file.

To deploy: Actions, deploy-testnet, Run workflow, Use workflow from `main`,
Run workflow. The verify job runs first. The deploy job then waits for you:
open the run, check that the commit shown is the one you mean to deploy,
Review deployments, tick `testnet`, Approve and deploy. Only then does it get
the token. The run's summary shows the commit, the Cloudflare version id and
the `filesDigest` (put both in the release notes, as in section 5); the logs
of the deploy are kept as the artifact `deploy-testnet-logs`.

Approvals belong to one run. An approval deploys that run's commit, not the
newest `main`; a run waits up to 30 days for it, and while it waits the next
run queues behind it (one deploy at a time). So reject or cancel a waiting run
you do not want, and never approve an old one to deploy something older:
that is a rollback, section 8. After 3 days the verify job's release has
expired and an approved run fails at the download without uploading anything;
start a new run from `main`. Re-running the deploy job asks for approval
again.

If the job fails after wrangler uploaded (the live check, for example), the
new version is live: read the log of the run and the artifact
`deploy-testnet-logs`, then run the workflow again or follow section 8.

What stays manual: the status file (signed by two holders, published with
`status-publish.sh`, section 7; the workflow never publishes one), mainnet
(section 5 on the Mac after the signed tag of section 6a, `tag-release.sh`;
the script refuses mainnet in GitHub Actions by name), tags, and rollback
(section 8).

## 5c. The problem report secret (once per network)

The "Report a problem" form (DECISIONS 280, docs/FEEDBACK.md) posts to
`/api/feedback` on the site, and the Worker forwards each report to a Slack
incoming webhook. Set its URL as the Worker secret `FEEDBACK_SLACK_WEBHOOK` on
**polkapool-testnet** and on **polkapool-mainnet**, in the dashboard (Workers
and Pages, the Worker, Settings, Variables and Secrets, Add, type Secret) or
on your Mac with the deploy token of that network; wrangler asks for the URL
and does not show it:

```
cd ~/Projects/Polkadex/polkapool
printf 'Testnet deploy token: '; read -rs T; echo
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_API_BASE_URL=https://api.cloudflare.com/client/v4 npx --no-install wrangler secret put FEEDBACK_SLACK_WEBHOOK --env testnet --config wrangler.jsonc
unset T
```

For mainnet: `wrangler secret put FEEDBACK_SLACK_WEBHOOK --env mainnet` with
the mainnet deploy token. The URL must start with `https://hooks.slack.com/`;
it never goes into the repository, a file or a chat. A secret takes effect
without a release. The rate limit bindings `FEEDBACK_LIMIT` and
`FEEDBACK_GLOBAL_LIMIT` are in `wrangler.jsonc` and need nothing set. Check with one real report from the
site (docs/FEEDBACK.md, How to test).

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
`Cache-Control: no-store` (never `index.html`, never immutable), that a GET of
`/api/feedback` is a 405 from the Worker (it never sends a report), and
that `status.json` is served from KV by the Worker with `no-store`, readable
cross-origin, as JSON. For the share pages (DECISIONS 285) it checks that each
share address (`/swap`, `/pool`, `/activity`, `/status`, `/help`, and `/faucet`
on testnet) is served with every security header of the root, its CSP header
exactly the root's, and `no-cache`, that `/<tab>/` redirects to it, that the
preview image every page names (`og:image`, `https://<host>/og/<tab>.png`, the
root's is the Swap image) answers 200 as `image/png` with `no-cache`, and on
mainnet that `/faucet` answers 404; the pages and images themselves are compared with
the manifest like every other file (`pool.html` is fetched at `/pool`).

On every machine, including a fresh monitor, `verify-live.sh` checks the
downloaded `status.json` with the release's `status-verify.mjs`. It checks
the network, signing keys, quorum and minimum sequence. A valid signed halt
passes verification. If local publication history exists, the response must
also match the last published file byte for byte.

A missing or invalid status fails verification. The only exception is an
HTTP 404 before key provisioning on a machine with no publication history,
when running the ordinary check. The `--daily` check always requires a valid
signed status. See [decision 294](DECISIONS.md) and the
[daily testnet check](#daily-testnet-check-228).

It starts with a block that says which addresses the host resolves to on your
machine (`dig`, then `dscacheutil` on a Mac, then `getent`) and which curl is
in use. If the name does not resolve at all it stops there with that one
reason: that is DNS on your machine or network (a VPN, a filter, being
offline), not the release. Every later failure prints curl's own error line,
its exit code and the HTTP status (`000` means no response), so "it works from
elsewhere" can be told apart from a certificate, proxy or DNS problem on your
side; paste the whole output when you ask for help.

The missing-file 404 comes from `worker/index.ts`, the only Worker code of
the deploy. Cloudflare runs it only when no file matches a request, and first
for `/status.json` and `/api/feedback` (`run_worker_first` lists those two
paths; the faucet relay that also ran first for `/api/faucet` was removed by
DECISIONS 278, and after the first testnet release without it the Worker
secrets `FAUCET_API_KEY` and `FAUCET_AUTH_HEADER` on polkapool-testnet can be
deleted), so every
real file, `index.html` included, is still served by the static asset layer
with `dist/_headers` and costs no Worker request. Without it Cloudflare answered a missing `/assets/` file under the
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

### Daily testnet check (#228)

The GitHub Actions workflow `daily-testnet-check` runs at 06:17 UTC each day.
For an extra check choose Actions, daily-testnet-check, Run workflow on
`main`. To run the same reads locally after `npm ci --ignore-scripts`, use
`node scripts/ci/daily-testnet-check.mjs`. Only the workflow's reporting job
can post to [the gate issue](https://github.com/Polkadex-Substrate/polkapool/issues/157).

The check reads the live commit from version.json and builds that exact
first-parent revision of main in a temporary worktree. It runs
`bash scripts/release/verify-live.sh testnet --daily <release-directory>`.
In this mode the served status bytes must pass the deployed release's
`status-verify.mjs` with its configured keys, quorum, network and minimum
sequence, even on a fresh runner. A valid signed halt passes verification.

The round-trip tool's `--checks-only` dry run checks both networks, runtime,
contracts, the tUSDT route, signed status and the relayer in both directions.
It uses the public Sepolia gateway and a 336-hour history and freshness
window. Its Sepolia client accepts only the six read methods needed here
and spaces requests two seconds apart to avoid bursts at the public node.
It skips funded account checks, signatures and transfers. The check
reads the live commit again at the end to catch a release change mid-run.

Read the UTC date, live commit and PASS or FAIL on #157. A failure includes
the first failing line. A transient read failure gets one extra attempt at
that step, marked "retried" even on recovery. For an unknown commit or an
incomplete job inspect the Actions run. Count each UTC date at most once.
A missing day, a failed day or a new release breaks the streak.

[The decision on #157](https://github.com/Polkadex-Substrate/polkapool/issues/157#issuecomment-7826132139)
sets the mainnet launch gate. #157 requires five consecutive UTC days of
PASS on the same release candidate. Its other launch criteria still apply.
Two days of PASS comments demonstrate the workflow. Keep #228 open until
the full five-day count is met. Development can continue while evidence accrues.

### Daily mainnet check (#496)

The workflow `daily-mainnet-check` runs at 07:47 UTC each day, and by hand from
Actions on `main`. It holds no secret and changes nothing.

- **Before the first `vX.Y.Z-mainnet` tag** it reports SKIP, as long as the
  address shows the look-only preview. A release without any tag is a failure.
- **After it**, the live commit must be the newest tag, and that tag signed
  (`check-tag.sh mainnet`). After a planned rollback it fails until a newer
  release is live. The commit must also be on main and match a fresh build file by file, with
  a valid signed status file (`verify-live.sh mainnet --daily`). Then
  `mainnet-smoke.mjs` compares the settings of that release with the chain.
- **A failure** is written on
  [#496](https://github.com/Polkadex-Substrate/polkapool/issues/496). A good day
  writes nothing, except one PASS each Monday. No note on a Monday means the
  check has stopped. If the app itself is wrong, halt first (section 7b).

A change to the app between two daily runs is not seen until the next run.
To run the same reads on your Mac, in a checkout of main: `git fetch main --tags`, then
`node scripts/ci/daily-mainnet-check.mjs`.

## 6a. Tag the release

**The version number comes first.** The app shows the version of `package.json` in the footer, on the Status page and in problem
reports, so it must be the number of the release. In a pull request before the release build, for example for v0.24.0:

```
npm version --no-git-tag-version 0.24.0
```

This changes `package.json` and `package-lock.json` only. `tag-release.sh` refuses a tag with another number.

Make the release tag BEFORE the deploy, on your Mac, from the clean checkout
the release was built from (run `scripts/release/build.sh` first; it writes the
`dist/` the tag describes). The Cloudflare version id does not exist yet, so the
tag does not carry it; you record it after the deploy (below). One procedure
for both networks:

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/tag-release.sh v0.1.0-testnet
git push main v0.1.0-testnet
```

The name is `vX.Y.Z-testnet` or `vX.Y.Z-mainnet` and must match the network
`dist/` was built for. The script refuses a dirty tree, a `dist/` built from
another commit than HEAD, a tag that already exists and a bad name, and it
never moves a tag. The tag message holds the commit, the network, the
`filesDigest` and the SBOM sha256, read from `dist/release-manifest.json` and
`dist/version.json`. (A version id already known may be passed as a second
argument and is then written into the message.)

Signing: with `git config user.signingkey` set, the script makes a signed tag
(`git tag -s`). A mainnet tag must be signed with an SSH key that is listed in
`scripts/release/allowed-signers` as committed on main (review S3 M3); a GPG
signature, or a key trusted only by your local git config, is refused by the
gate. Without a key the script still makes an annotated tag (git signs it
anyway when `tag.gpgSign` is true). The script reads the tag it made to say
which it is: a signed tag ends with an `OK` line and exit 0; an unsigned one
ends with a `WARN tag-release:` line and exit 2, so a checklist or script that
checks either does not treat it as done. Delete it with `git tag -d <tag>` if
it has not been pushed, set up the key, and run it again. A configured key
that cannot sign stops the script rather than falling back to an unsigned tag.

Set up SSH signing once, on your Mac (it uses your existing SSH key; make one
with `ssh-keygen -t ed25519` if you have none, with a passphrase):

```
cd ~/Projects/Polkadex/polkapool
git config gpg.format ssh
git config user.signingkey ~/.ssh/id_ed25519.pub
printf 'release@polkadex.ee %s\n' "$(cut -d' ' -f1,2 ~/.ssh/id_ed25519.pub)" >> scripts/release/allowed-signers
git config gpg.ssh.allowedSignersFile "$PWD/scripts/release/allowed-signers"
git diff scripts/release/allowed-signers
```

The diff must show one new line: the role address, then the public key with no
comment. Do not write who holds a key in the file, the commit or the pull
request: the repository is public. Commit it
on a branch, have it reviewed and merged into main like any change; the gate
reads the file as committed in the release commit, never your local copy or
your git config (the last `git config` line only lets `git tag -v` on your Mac
check tags the same way). To remove a signer, delete their line the same way.

The script never pushes. It prints the command; run it when you have looked at
the tag (`git show <tag>`, and `git tag -v <tag>` for a signed one).

The gate: before a mainnet deploy, `bash scripts/release/check-tag.sh mainnet`
(the deploy runs it in step 2) requires on HEAD a `vX.Y.Z-mainnet` tag that is
annotated, was made by `tag-release.sh`, is SSH-signed by a key listed in
`scripts/release/allowed-signers` as committed in HEAD, and HEAD on the remote
main branch `main/main` (merged, not only pushed to another branch; run `git
fetch main` first). A plain `git tag v1.0.0` is refused. A testnet deploy
needs no tag.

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

## 7. Switching new swaps off and on

A status file has no expiry (DECISIONS 262), so there is no routine
re-signing: the holders sign only to halt or to reopen. Each time, repeat
section 4 with `sequence` one higher and `issuedAt` now, then publish it to KV. This is a status-only step: no build, no tests,
no deploy, no clean tree needed, and the code that is live does not change.
On your Mac. The line carries no token: once the file has passed the app's
rules, the script asks for the status publisher token of that network (paste
it; it is not shown), or reads it from the Keychain with
`TOKEN_FROM_KEYCHAIN=1` (section 1):

```
cd ~/Projects/Polkadex/polkapool
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/status-publish.sh testnet ~/polkapool-status.json
```

(`bash scripts/release/status-publish.sh testnet ~/polkapool-status.json`
alone works when `CLOUDFLARE_ACCOUNT_ID` is already set in the window.) Like
the deploy, it refuses a token in the environment and every file or variable
wrangler would read beyond its command line (section 5), before every
wrangler call.

Before checking signatures, the script takes a private copy of the input
for this run. The path on the confirmation screen identifies the source.
The displayed sha256 identifies the exact bytes that will be published.
Check it against the signed file you approved. If the source changes while
you wait, cancel and start again to use the replacement. Verification,
sequence checks, the write, read-back comparisons and local history all
use the private copy. The script removes it on exit, including cancellation.

The script checks the copy with the app's own rules (signatures of the
configured keys, network, not dated in the future), reads the value in KV and
refuses a sequence that is not higher than it (an unreadable value stops it;
it is never skipped), also refuses one not higher than the file the site
serves (or, if that cannot be read, the one this Mac last published), shows
a summary and waits for `PUBLISH`. Then it reads KV again (if the value
changed since the first read, it stops and writes nothing), writes only that
KV value with `wrangler kv key put`, reads it back, checks the site for about
a minute (KV is cached at the edge for up to about 60 s), and reads KV once
more, no sooner than a minute after the write (it waits if the site answered
sooner). The read back can lag the write for the same reason: while KV still
answers the value from before the write (or "not found" on a first publish),
it reads again every 10 s, 8 reads in all; any other value is another
publisher and a `FAIL` at once, as is "not found" when KV held a file before
the write, and a read error (401, 403, network). Only a
read back that equals the file records it in `.deploy/history/` (decision
272). If it still lags after the 8 reads, the run ends with a `FAIL` that says
the write may have landed: do not publish that sequence again. Run
`bash scripts/release/verify-live.sh testnet`; once the site serves exactly
the approved bytes (the sha256 the `FAIL` names), check that the local file
still has that sha256 too. Only then record it by hand:

```
cp ~/polkapool-status.json .deploy/history/testnet-status.json
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" SEQUENCE "$(shasum -a 256 ~/polkapool-status.json | cut -d' ' -f1)" >> .deploy/history/testnet-status.log
```

(SEQUENCE is the file's sequence number.) If the site still does not serve the file, the run ends with a `FAIL`
(only the first publish to an empty namespace, section 1b, ends with a
`WARN`): run `bash scripts/release/verify-live.sh testnet` a minute later and
do not treat the switch as changed until it passes. A run that succeeds ends
with `OK   status-publish: sha256 <hash> verified in KV (sequence N)` and a
command that prints the sha256 of the file the site serves; the two must
match. The same file twice is
not an error: it says KV already holds it and writes nothing. It never
deploys, lists or rolls back code.

One person publishes at a time. KV has no compare-and-set, so two holders
publishing at the same moment can put an older sequence back: browsers that
already saw the newer file then turn new operations off, and new visitors see
the older one. Agree in the holders' channel who publishes before you start.
The script narrows the window (it reads KV after `PUBLISH`, after the write
and after the site check, and any change is a `FAIL` that names it), but it
cannot close it. If a run fails that way, compare what KV holds now with what
each of you meant to publish, and publish the right one with the next
sequence.

To switch new swaps off (maintenance or an incident): section 4 with
`"swapsOpen": false` (and/or the others false), a `message`, and the next
sequence; then the publish above. To turn everything off, set all three to
false. To switch back on, the same with `true`. Two holders always
sign; files signed in advance let one person publish (section 7b). A broken build or a failing test does not block this.

Nothing expires: when nobody signs anything, the last published file stays
live. A token holder who puts an older open file back in KV directly, past
this script, reopens new swaps for browsers that never saw the newer file
(a first visit, a private window, cleared storage) until a newer one
replaces it. That risk was accepted on 26 Nov 2026 (DECISIONS 262); the
minimum sequence below closes it with a deploy (DECISIONS 264).

### 7a. After a halt: raise minSeq and deploy

Each release carries a minimum status sequence per network, `minSeq` in the
`status` section of `src/config/networks.ts`, next to the keys (0 on both
networks for now). The app refuses a file below it as a rollback on every
read, a first visit and a stored copy included, so new operations stay off;
`status-verify.mjs` and `status-publish.sh` refuse it by name. The guard
`status-min-seq` refuses a value that is not a whole number, 0 or more, and a
change that lowers it below any release tag reachable from the commit or the
merge base with main (a pull request check: on main itself it compares the
commit with itself).

After a halt, or whenever the status token may have been stolen:

1. Change one line: that network's `minSeq` in `src/config/networks.ts`, to
   the halt file's sequence (for the pre-signed halt below, 1000). No test
   needs editing (DECISIONS 264). Commit, merge to main, tag (section 6a) and
   deploy (section 5 or 5b). From then on no browser on that release takes an
   older file, whatever it has seen.
2. Roll the status token of that network (section 1): delete the old one in
   the Cloudflare dashboard, make a new one, and replace the Keychain entry
   if you keep one there.
3. Reopening then needs a file above it: section 4 with the next sequence
   (1001 after the pre-signed halt), then the publish above.

`minSeq` never goes down. A rollback of the code (section 8) to a release
from before the raise carries its lower `minSeq`, so after such a rollback
raise it again in a new release.

### 7b. A pre-signed halt file

So that a halt needs one person and one command, two holders sign a halt
intent now and the release person keeps the combined file. It holds no
secret: anyone can verify it, and publishing it can only switch new
operations off. The intent (testnet; `issuedAt` is now, in UTC):

```
cat > ~/polkapool-halt-intent.json <<'EOF'
{
  "network": "polkadex-testnet",
  "sequence": 1000,
  "issuedAt": "2026-12-03T09:00:00Z",
  "swapsOpen": false,
  "poolOpen": false,
  "moveOpen": false,
  "message": "investigating"
}
EOF
```

Two holders sign it, and the release person combines and verifies it, exactly
as in section 4, with `--intent ~/polkapool-halt-intent.json` on the sign
lines and `--out ~/polkapool-halt-testnet.json` on the combine line. The
verify line must end with `OK`. The release person keeps that file (a copy in
the holders' channel does no harm). Sequence 1000 stays above every routine
file; if routine sequences ever come near it, sign a new halt file higher up.

To halt, the release person alone runs this and pastes the status token when
asked:

```
cd ~/Projects/Polkadex/polkapool
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/status-publish.sh testnet ~/polkapool-halt-testnet.json
```

Then tell the holders and follow section 7a: raise `minSeq` to 1000, deploy,
roll the status token, and reopen with sequence 1001 or higher when the
incident is over. Once it is used, sign the next pre-signed halt with a higher
sequence (for example 2000), above whatever reopened.

**Mainnet: one person can halt and can reopen (DECISIONS 311).** After the
mainnet key ceremony, two holders sign the files below once, with
`"network": "polkadex"`. The two people on call each keep every signed file
and have their own status publisher token, so either one can act alone, with
`bash scripts/release/status-publish.sh mainnet <file>`.

| Emergency | Halt | Reopen |
|---|---|---|
| First | 1000 | 1001 |
| Second | 2000 | 2001 |
| Third | 3000 | 3001 |
| Last resort | 9000 | none signed in advance |

- Use them in this order. Each works once: a sequence must be higher than the
  live one. Sign more after the second emergency.
- **The reopen files are private**, unlike the halt files: keep them like a
  token, never in a channel or a repository.
- **If a token or a reopen file may be stolen**, publish 9000 at once. `minSeq`
  1000 does not stop 1001, 2001 or 3001. Then raise `minSeq` to 9000 (section
  7a), delete both status tokens and make new ones. Two holders sign the
  reopen above 9000, and a new set of files, last resort included.
- After any other halt, section 7a stays the same, with both status tokens.
- Keep `"moveOpen": false` in the reopen files until the mainnet bridge opens.
- Whoever halts or reopens tells the other person at once. Reopen only when the
  cause is known. No script enforces these two rules.

### 7c. Turning new operations off for a country

The app is offered everywhere until a signed status file says otherwise
(DECISIONS 315). To stop new swaps, pool deposits and moves for visitors from a
country, add its two-letter code to the intent file and publish it like any
other change (section 7):

```
"blockedCountries": ["IN", "US"]
```

- Codes are the ISO ones, in capitals: the United Kingdom is `GB`. The tool
  refuses anything the host does not use, and shows the names before you sign.
- To lift it, publish a file without the line.
- **Every later file must repeat the list while it is in use.** A file without
  it opens the app everywhere again. That includes a reopen file signed in
  advance (section 7b): after you start using a list, sign those again with it.
  `status-verify.mjs` and `status-publish.sh` print a warning that names each
  country the new file opens again.
- Visitors from a listed country can still withdraw from the pool, see Activity
  and follow a move. If the country is not known (Tor, some networks), new
  operations stop too while a list is in use.
- **Only v0.23.0 and later read the list.** An older app refuses the whole file,
  so new operations stop for everyone who has it open until they reload. After a
  rollback to an older release, publish a file without the list, from a checkout
  of v0.23.0 or later. An older app open in the same browser also makes that
  browser forget the newest file it has seen, so an old signed file could be
  accepted there. Mainnet never had an older app. On the testnet, raise `minSeq`
  to the first file with a list (section 7a) in the next release.
- The Worker reads the country from Cloudflare and returns it to the visitor's
  own browser with the status file. Our code does not store or log it.
- **Limits.** A VPN gets around it, and it covers this app only. The network
  stays open to other apps.

Rehearse it on the testnet first: add a country you can visit from, check the
notice and a withdrawal, then lift it.

## 8. Rollback

A rollback changes the code only. It does not change the status: the Worker
reads the status file from KV, which no deploy or rollback touches. To change
the switch, publish (section 7).

A build from before DECISIONS 262 enforces expiry: it reads a file without
`expiresAt` as malformed (a schema error), and a file past its `expiresAt` as
expired. A build from before DECISIONS 263 also turns new operations off
unless its commit starts with the file's `minCommit`, when the file has one.
Rolling back to such a build while the live file still carries an unexpired
`expiresAt`, and its `minCommit`, if any, matches the build, keeps that file's
switches: with the testnet's sequence 1 file, a rollback to b3b63d000821
leaves swaps open until 4 Dec 2026 08:08:05 UTC. Otherwise such a build keeps
new swaps off until it is replaced again.

When new swaps must stay closed through a rollback, publish a signed halt
first (section 7) and wait for the publish run's own line
`OK   status-publish: https://<host>/status.json serves it`, the proof that
the site serves the halt. Check that the app's Status page shows the halt
too. Only then roll back.

A build from before a `minSeq` raise (section 7a) takes files down to its own
lower `minSeq` again, so after a halt roll back only to a release that has the
raised value, or raise it again in a new release.

Preferred: check out the previous release and deploy it (in a window as in
section 5; this works for any release made with this pipeline that already
has the KV Worker). Use the real previous tag or commit in place of `v0.1.0-testnet` (release tags end in `-testnet` or `-mainnet`).
Run `npm ci` after the checkout: an old tag can pin different dependencies,
and the build and tests must use those, not the ones left from the newer
release:

```
cd ~/Projects/Polkadex/polkapool
git checkout v0.1.0-testnet
npm ci --ignore-scripts
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh testnet
git checkout -
```

Emergency, fastest: switch Cloudflare back to an earlier Worker version.
Only to a version made after the status moved to KV: the first KV deploy's
version id is written down in section 1b, and `.deploy/history/testnet.log`
marks every deploy since with `status-in-kv`. A version made before the status moved to KV
serves the `status.json` it was uploaded with, which can
reopen what was halted for a visitor who never saw the newer file. Never roll
back to one of those; deploy instead (above). The first line runs the
scripts' own check for files and variables wrangler would read (section 5) and
must end with `OK`; the deploy token goes to the wrangler commands only, with
the committed config and the Cloudflare API address pinned:

```
cd ~/Projects/Polkadex/polkapool
bash -c '. scripts/release/lib/wrangler.sh && wrangler_refuse rollback && echo "OK   nothing for wrangler to read besides wrangler.jsonc"'
printf 'Testnet deploy token: '; read -rs T; echo
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_API_BASE_URL=https://api.cloudflare.com/client/v4 npx --no-install wrangler versions list --env testnet --config wrangler.jsonc
CLOUDFLARE_API_TOKEN="$T" CLOUDFLARE_API_BASE_URL=https://api.cloudflare.com/client/v4 npx --no-install wrangler rollback paste-the-version-id-here --env testnet --message "rollback" --config wrangler.jsonc
unset T
```

Then run section 6 and announce it.

A rollback to a build older than Sprint 5 meets Activity records that a newer
build saved with the `expiryCheck` note (a swap not seen on the network in the
time allowed, still being checked). The older build does not know that note, so
it cannot read those records and sets them aside exactly as written instead of
showing or rewriting them; they are not lost. Deploying the newer build again
reads them as before.

## 9. Where the status file lives, and the fallback

The app reads `https://swap-testnet.polkadex.ee/status.json` (mainnet:
`https://swap.polkadex.ee/status.json`), served by the same Worker as the
app from the STATUS KV namespace of that network (section 1b), never cached
(`no-store`), readable from other origins. Nothing in KV is a 404 and a KV
error is a 503; the app treats both as "off". A copy of the
app at a backup address (IPFS) reads the same address. If that address cannot
be reached, or the file is missing, wrongly signed, for the wrong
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
The build needs Node 22.12 or newer within Node 22 (`npm ci` refuses earlier
Node 22 releases: the locked test tools need 22.12) and npm 10.9 (the npm
that ships with Node 22.12 and later): the SBOM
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

Both scripts refuse a working tree with uncommitted changes, and ipfs-pack
refuses a `dist/` that was built from another commit than HEAD, so the commit
in `version.json` and in the pack record is the commit the bytes came from.
`ALLOW_DIRTY=1` makes a throwaway build stamped `<sha>-dirty`; never deploy or
publish one.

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
`polkadex` slots), its own status file published with its own status token
(section 7 with `mainnet` and the `polkapool-status-mainnet` token), its own
deploy token, and the signed release tag of section 6a on the commit, made
before the deploy. Logs: `env.mainnet.observability` keeps only the Worker's own
console lines and turns Cloudflare's invocation logs off (they hold each
visitor's full IP, location and headers; docs/DECISIONS.md 270). Never turn
them on for mainnet; testnet keeps them. The deploy refuses a mainnet release without it
(`scripts/release/check-tag.sh mainnet`). For v1.0.0 the version in `package.json` is 1.0.0 first, by pull request (section 6a); testnet
tags of that commit are then v1.0.0-testnet too:

```
cd ~/Projects/Polkadex/polkapool
bash scripts/release/tag-release.sh v1.0.0-mainnet
git push main v1.0.0-mainnet
git fetch main
bash scripts/release/check-tag.sh mainnet
CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh mainnet
bash scripts/release/tag-release.sh --record v1.0.0-mainnet <cloudflare-version-id>
```

## 11a. The look-only mainnet preview

Until the launch, `swap.polkadex.ee` can show the app on mainnet without
trading (CEO decision 2026-12-23, DECISIONS 308). It connects to the mainnet
node, links wallets and shows PDEX balances. It can approve nothing: the
config counts as not valid, every feature is off, and a notice that cannot be
closed says so. It is not a release: no tag, no status file, no place in the
five-day count of #157. It never replaces section 11.

`.github/workflows/deploy-preview.yml` deploys it on every push to `main`,
after the same checks as CI. Set it up once, before the first merge:

1. Cloudflare, Manage Account, Account API Tokens: a token named
   `polkapool-deploy-preview-github`, scope Specified Workers,
   `polkapool-mainnet-placeholder` only, role Editor, 90 days. Nothing else.
   The hostname is attached to that Worker in the dashboard, and
   `wrangler.preview.jsonc` leaves it alone. Never give this token a zone
   permission. It can deploy code only to this Worker, but that code could
   bind the account's KV, R2 and D1, so keep it as carefully as the others.
2. GitHub, Settings, Environments, New environment, `mainnet-preview`:
   deployment branches `main` only, no reviewer, administrators may not
   bypass. Secret `CLOUDFLARE_API_TOKEN_PREVIEW`: that token. Variable
   `CLOUDFLARE_ACCOUNT_ID`: the account id.
3. For problem reports: set the three `FEEDBACK_SLACK_` secrets of section 5c
   on that Worker too. Until then the form says the report was not sent.

Do not use Cloudflare's own Git builds here. The token they make can change
every Worker of the account, and they do not wait for the checks.

- **Do not re-run an old run.** It deploys that old commit. Push to `main`, or
  re-run the newest one.
- **It stops by itself.** The build refuses once a mainnet feature is on or a
  bridge is configured, so it can never open trading. The last good preview
  then stays live.
- **`MAINNET_PREVIEW` never reaches a release.** `build.sh`, `repro-check.sh`
  and the deploy refuse to run while it is set.
- **To go back to "Coming soon"**: the Worker, Deployments, choose the version
  from before the first run, Rollback. Disable the workflow first (Actions,
  deploy-preview, Disable), or the next push deploys the preview again.
- **At launch**: remove the workflow and its token, move the hostname to `polkapool-mainnet`,
  then follow section 11.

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
- `wrangler.jsonc`: the two environments, their STATUS KV namespaces
  (section 1b) and the Worker (`main`: `worker/index.ts`, run on a miss and
  first for `/status.json`; section 6); wrangler is pinned in `package.json`
  (4.156.2, DECISIONS 281).
- Deploy history on this Mac: `.deploy/history/` (not committed):
  `testnet.log` (one line per deploy), `testnet-status.json` and
  `testnet-status.log` (the last status file this Mac published, and one line
  per publish).

## 11b. The limited mainnet test

Before the launch, a few wallets try real swaps (DECISIONS 309). The settings
are in `MAINNET.trial` in `src/config/networks.ts`.

- **Add a wallet**: put its Polkadex address (it starts with `es`) in
  `wallets` and in the list of `test/unit/mainnetTrial.test.ts`, open a pull
  request and deploy. The repository is public, so use
  a wallet made for the test.
- **Stop the test**: publish a halt (section 7). It is faster than a deploy,
  and withdrawals keep working. A tab that is already open keeps the old
  wallet list until it is loaded again, but it does read the halt.
- **The limit**: 10 USDT a swap. It counts one swap, not a day. A sale can
  bring in slightly more than quoted when the price improves.
- **Deposits have no limit** for a listed wallet. The app cannot make the first
  deposit into an empty pool (DECISIONS 63), so that is done with another tool.
- **What it does not do**: it limits this app, not the pool. Keep the pool
  small while the test runs.
- **At launch**: `trial: null`, decided by the CEO. A test pins the value, so
  the change is always visible in review.

Trading starts only when section 11 passes: the USDT asset, the pool, the
status keys and the other values must exist first.
