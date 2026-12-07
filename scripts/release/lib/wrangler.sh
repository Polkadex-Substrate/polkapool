# Running wrangler for the deploy and the status publisher (audit REL-4,
# review S3 H1). Sourced by deploy-cloudflare.sh and status-publish.sh, not
# run. bash 3.2 safe.
#
# wrangler reads more than its command line, and all of it can send the token
# to another host or swap the deploy configuration:
#   - .env, .env.local, .env.<env> and .env.<env>.local in the current folder
#     (a CLOUDFLARE_API_BASE_URL there sends the token anywhere);
#   - .dev.vars and .dev.vars.<env> (Worker variables);
#   - .wrangler/deploy/config.json (redirects to another config file);
#   - without --config, the first wrangler.json, wrangler.jsonc or
#     wrangler.toml found from the current folder upward;
#   - every CLOUDFLARE_*, CF_* and WRANGLER_* variable.
# npx also reads .npmrc. All of these except the committed wrangler.jsonc and
# .npmrc are git-ignored or outside git, so a clean tree does not show them,
# and any package that runs in the build, the tests or the guards can write
# them. So: wrangler_refuse names each one, immediately before every wrangler
# call; wrangler_run starts wrangler with --config naming the committed file
# and an environment built from nothing.

WRANGLER_API_BASE_URL="https://api.cloudflare.com/client/v4"

# wrangler_refuse LABEL: one FAIL line per file or variable; returns 1 if any.
# Values are never printed.
wrangler_refuse() {
  local label="$1" found=0 f v
  for f in .env .env.* .dev.vars .dev.vars.* wrangler.json wrangler.toml .wrangler/deploy; do
    [ "$f" = ".env.example" ] && continue
    [ -e "$f" ] || [ -L "$f" ] || continue
    case "$f" in
      .env*) echo "FAIL $label: $f is present. wrangler reads .env files, and a CLOUDFLARE_API_BASE_URL or a token there would send the token to another host or act for another account. It is not part of the release (git ignores it); move it out of the repository (for example mv $f ~/polkapool$f.off) and run again." ;;
      .dev.vars*) echo "FAIL $label: $f is present. wrangler reads it as Worker variables, and it is not part of the release; move it out of the repository and run again." ;;
      .wrangler/deploy) echo "FAIL $label: $f is present. It redirects wrangler to another configuration file (another Worker, another KV namespace), and it is not part of the release; remove it (rm -r $f) and run again." ;;
      *) echo "FAIL $label: $f is present. It is a second wrangler configuration; only the committed wrangler.jsonc is the release's. Move it out of the repository and run again." ;;
    esac
    found=1
  done
  if [ -e .npmrc ] || [ -L .npmrc ]; then
    if ! git ls-files --error-unmatch .npmrc >/dev/null 2>&1 || ! git diff --quiet HEAD -- .npmrc 2>/dev/null || [ -L .npmrc ]; then
      echo "FAIL $label: .npmrc differs from the committed file. npx reads it when it starts wrangler; restore it (git checkout -- .npmrc) and run again."
      found=1
    fi
  fi
  for v in $(compgen -e); do
    case "$v" in
      CLOUDFLARE_ACCOUNT_ID) ;;
      CLOUDFLARE_API_TOKEN|CLOUDFLARE_API_TOKEN_*|CLOUDFLARE_STATUS_TOKEN_*|CLOUDFLARE_API_KEY|CF_API_TOKEN|CF_API_KEY)
        echo "FAIL $label: $v is set in the environment. A token is never taken from the environment (review S3 M2): every program this script starts could read it there, even after an unset. Run unset $v (and remove it from .envrc or your shell profile); the script asks for the token itself (docs/RELEASE.md sections 5 and 7)."
        found=1 ;;
      CLOUDFLARE_*|CF_*|WRANGLER_*)
        echo "FAIL $label: $v is set in the environment. wrangler would read it, and only this script decides what wrangler gets (the account id, the token and the API address). Run unset $v (and remove it from .envrc or your shell profile) and run again."
        found=1 ;;
    esac
  done
  return "$found"
}

# release_child CMD ARG...: runs CMD with TOKEN_FROM_KEYCHAIN, the GitHub
# deploy variables (DEPLOY_FROM_GITHUB, DEPLOY_TOKEN_FILE) and every
# CLOUDFLARE_*, CF_* and WRANGLER_* variable removed from ITS environment (the
# script's own is unchanged). The build, the tests, the guards and the live
# check are started this way, so what a release run was started with (direnv,
# TOKEN_FROM_KEYCHAIN=1, an account id, the GitHub workflow) can never change
# what they see.
release_child() {
  local _rc_u="" _rc_v
  for _rc_v in $(compgen -e); do
    case "$_rc_v" in
      TOKEN_FROM_KEYCHAIN|DEPLOY_FROM_GITHUB|DEPLOY_TOKEN_FILE|CLOUDFLARE_*|CF_*|WRANGLER_*) _rc_u="$_rc_u $_rc_v" ;;
    esac
  done
  (
    for _rc_v in $_rc_u; do unset "$_rc_v"; done
    "$@"
  )
}

# wrangler_run TOKEN ARG...: runs `npx --no-install wrangler ARG... --config
# <repo>/wrangler.jsonc` in an environment built from nothing: PATH, HOME,
# CLOUDFLARE_API_TOKEN (the one token), CLOUDFLARE_ACCOUNT_ID, the API
# address pinned to Cloudflare, and metrics off. Nothing else this script was
# started with reaches wrangler. Run wrangler_refuse first. The token is never
# on a command line (ps shows those to every user).
wrangler_run() {
  _wrangler_exec "" "$@"
}

# wrangler_run_tools JS TOKEN ARG...: the same, but starts `node JS` (the
# wrangler.js of the deploy tools, scripts/release/deploy-tools, installed by
# install-deploy-tools.sh) instead of npx. Used by the GitHub deploy job,
# which installs no other package of the project (DECISIONS 271).
wrangler_run_tools() {
  _wrangler_exec "$@"
}

_wrangler_exec() {
  (
    _wr_js="$1"; _wr_token="$2"; shift 2
    _wr_path="$PATH"; _wr_home="$HOME"; _wr_account="${CLOUDFLARE_ACCOUNT_ID:-}"
    _wr_config="$(pwd -P)/wrangler.jsonc"
    for _wr_v in $(compgen -e); do unset "$_wr_v" 2>/dev/null; done
    export PATH="$_wr_path" HOME="$_wr_home" CLOUDFLARE_ACCOUNT_ID="$_wr_account" CLOUDFLARE_API_TOKEN="$_wr_token" CLOUDFLARE_API_BASE_URL="$WRANGLER_API_BASE_URL" WRANGLER_SEND_METRICS=false
    [ -n "$_wr_js" ] && exec node "$_wr_js" "$@" --config "$_wr_config"
    exec npx --no-install wrangler "$@" --config "$_wr_config"
  )
}

# wrangler_read_token VAR WHAT KEYCHAIN_ENTRY LABEL CONSEQUENCE: puts the
# token into the unexported shell variable VAR (review S3 M2). It is asked for
# on the terminal (not echoed), or with TOKEN_FROM_KEYCHAIN=1 read from the
# macOS Keychain entry KEYCHAIN_ENTRY (docs/RELEASE.md section 1). The token
# never enters an environment: not the one this script was started with
# (which every program it starts could read), and not that of any command
# except wrangler (wrangler_run). On failure prints one FAIL line and returns 1.
wrangler_read_token() {
  local _rt=""
  if [ "${TOKEN_FROM_KEYCHAIN:-}" = "1" ]; then
    _rt="$(security find-generic-password -s "$3" -w 2>/dev/null)" || _rt=""
    [ -n "$_rt" ] || { echo "FAIL $4: no Keychain entry $3 (docs/RELEASE.md section 1); $5"; return 1; }
  else
    printf 'Paste the %s (%s; input hidden): ' "$2" "$3"
    IFS= read -rs _rt || _rt=""
    echo
    [ -n "$_rt" ] || { echo "FAIL $4: no token was given; $5"; return 1; }
  fi
  eval "$1=\$_rt"
  return 0
}

# wrangler_kv_id ENV: the STATUS KV namespace id of env.ENV in wrangler.jsonc.
# Lines that are only a // comment are skipped, as wrangler's JSONC parser
# skips them, so a commented-out binding above the real one is not read
# (review S3 L8; test/guards/releaseScripts.test.ts compares the result with
# a JSONC parse of the committed file).
wrangler_kv_id() {
  awk -v e="\"$1\": {" '/^[[:space:]]*\/\// { next } index($0, e) { on = 1 } on && /"kv_namespaces"/ { s = $0; sub(/.*"id": "/, "", s); sub(/".*/, "", s); print s; exit }' wrangler.jsonc
}
