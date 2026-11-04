# Polkapool {{TAG}}

Copy this file for each release, fill every `{{...}}`, and publish it with the
release (and, when the IPFS copy exists, with the CID). The values come from
`dist/release-manifest.json`, `dist/version.json`, the deploy output and the
tag itself; `scripts/release/tag-release.sh` puts the same facts in the tag
message.

## What this release is

- Tag: `{{TAG}}` (signed: {{SIGNED_YES_OR_NO}})
- Network: {{NETWORK}} (`polkadex-testnet` or `polkadex`)
- Commit: `{{COMMIT}}`
- Site: https://{{HOST}}/
- Date (UTC): {{DATE}}
- Changes since {{PREVIOUS_TAG}}: {{CHANGES_IN_PLAIN_WORDS}}

## Fingerprints

| What | Value |
|---|---|
| filesDigest (`dist/release-manifest.json`) | `{{FILES_DIGEST}}` |
| SBOM sha256 (`dist/sbom.cdx.json`, CycloneDX 1.5, npm {{SBOM_NPM_LINE}}) | `{{SBOM_SHA256}}` |
| Cloudflare version id | `{{CLOUDFLARE_VERSION_ID}}` |
| IPFS CID (when published) | `{{IPFS_CID}}` |
| Signed status file sequence | {{STATUS_SEQUENCE}} (expires {{STATUS_EXPIRES}}) |

## Check it yourself

The tag signature (on a machine that has the signer's public key):

```
git fetch --tags
git tag -v {{TAG}}
```

The running site against this release (the Status page shows the same
filesDigest under "Release fingerprint"):

```
curl -s https://{{HOST}}/release-manifest.json | grep filesDigest
```

Recompute the digest from the published files: in `dist`, list every file
except `release-manifest.json`, sort with `LC_ALL=C sort`, run `shasum -a 256`
on each; then, from the repository root, run `shasum -a 256` on
`./worker/index.ts`, `./worker/notFound.ts` and `./wrangler.jsonc` in that
order; take the `shasum -a 256` of all those lines together:

```
{ (cd dist && find . -type f ! -name release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$f"; done); for f in worker/index.ts worker/notFound.ts wrangler.jsonc; do shasum -a 256 "./$f"; done; } | shasum -a 256
```

It must equal the filesDigest above. The same build on a second machine
(`scripts/release/repro-check.sh`, or a second person's build of the commit)
must give the same value.

## Known limits of this release

{{KNOWN_LIMITS}}
