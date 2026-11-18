# Pending decisions from the s3b hosting work (audit REL-4, REL-7)

To be numbered into docs/DECISIONS.md by whoever merges; not numbered here.

## PENDING: one Cloudflare deploy token per network, given to wrangler only

Decision: the deploy reads `CLOUDFLARE_API_TOKEN_TESTNET` or
`CLOUDFLARE_API_TOKEN_MAINNET` (one token per network, each limited to its
own Worker as far as Cloudflare allows), keeps it in an unexported variable,
unsets every Cloudflare token variable before any child process starts, and
passes it as `CLOUDFLARE_API_TOKEN` on the `wrangler deploy` line only. It
refuses the old shared `CLOUDFLARE_API_TOKEN`, the other network's token
alone, one token for both networks, and a deploy token equal to a status
token. The docs drop the direnv and `export` recipes.

Why: audit REL-4 (CEO decision 2026-11-17). The build, the tests and the
guards load hundreds of packages; none of them may read a token that can
replace the app. A token per network means a leaked testnet token cannot
touch mainnet. Proven by test/guards/deployTokens.test.ts (stub commands
record their environment; only wrangler sees a token). Open point for the
CEO: whether the token page can scope Workers Scripts Edit to a single
Worker; if it cannot, the tokens are account wide and a separate account for
mainnet is the stronger option (docs/RELEASE.md section 1).

## PENDING: the status file lives in KV, served by the Worker, published on its own

Decision: `/status.json` is answered by `worker/index.ts` from the STATUS KV
namespace of each environment (`wrangler.jsonc` `env.*.kv_namespaces`,
`assets.run_worker_first: ["/status.json"]`), with no-store, CORS `*`, JSON;
404 when nothing is stored and 503 when KV fails, so the app fails closed.
`scripts/release/status-publish.sh` is the only writer: app rules (configured
keys, network, 24 h left), sequence strictly above the KV value (read, never
skipped; `status-verify.mjs --strict-previous`) and above the file the site
serves, a PUBLISH prompt, `wrangler kv key put`, read-back. It uses a
separate KV-only publisher token per network (`CLOUDFLARE_STATUS_TOKEN_*`).
The deploy no longer uploads a status file and refuses one in dist and the
old `STATUS_FILE`. verify-live compares the served file with the one this Mac
last published (`.deploy/history/<env>-status.json`).

Why: audit REL-7 (CEO decision 2026-11-17). A halt no longer needs a clean
tree, two builds, the tests and the guards; a code rollback cannot bring back
an older open file; flipping the switch never ships code. This changes the
part of DECISIONS 128 that says the Worker runs only on a miss: it now also
runs first for `/status.json`.

Limits written down: KV permissions are account wide, so a stolen status
token can delete the file (fail closed) or put back an older signed file that
has not expired (the script refuses that; the API does not). A Worker version
from before the KV change serves its uploaded status.json, so a `wrangler
rollback` must never go back past the first KV deploy (docs/RELEASE.md
section 8). KV reads are edge cached for up to about 60 s, so a halt reaches
every location within about a minute. The KV namespace ids are placeholders
(`FILL_*_STATUS_KV_ID`) until the CEO creates the namespaces; deploy and
publish refuse until then.
