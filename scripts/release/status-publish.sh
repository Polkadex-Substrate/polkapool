#!/usr/bin/env bash
# Publishes a signed status file (the switch for new swaps, pool additions and
# moves) to the STATUS KV namespace of one network, where the Worker reads it
# for /status.json (audit REL-7, docs/RELEASE.md section 7). Run on YOUR Mac
# by the person who holds the status publisher token. bash 3.2 safe.
#
#   CLOUDFLARE_ACCOUNT_ID=... bash scripts/release/status-publish.sh testnet ~/polkapool-status.json
#
# It changes ONLY that one KV value. It never builds, tests, deploys, lists or
# rolls back code, so a broken toolchain or a red test cannot block a halt,
# and a code rollback never changes what it published.
#
# The status publisher token (Workers KV Storage Edit only, docs/RELEASE.md
# section 1) is NEVER taken from the environment (review S3 M2): every
# program of the same user can read the environment a process starts with.
# The script refuses every token variable, asks for the token once the file
# passed the app's rules (or, with TOKEN_FROM_KEYCHAIN=1, reads the macOS
# Keychain entry polkapool-status-testnet or polkapool-status-mainnet), keeps
# it in an unexported shell variable, and gives it only to the wrangler
# processes, as CLOUDFLARE_API_TOKEN (scripts/release/lib/wrangler.sh).
#
# Environment:
#   CLOUDFLARE_ACCOUNT_ID  required; not a secret
#   FIRST_PUBLISH=1        only for an empty namespace (the first publish);
#                          refused when KV already holds a file
#   STATUS_PUBLISH_RETRY_SLEEP  seconds between the read-back tries and between
#                          the site checks (default 10)
#   STATUS_PUBLISH_FINAL_AFTER  seconds from the write to the last KV read
#                          (default 60)
#                          Both must be whole numbers; anything else is refused
#                          before anything runs.
#
# Refuses unless: the app would accept the file for this network (a status
# file has no expiry, and a sequence below this checkout's status.minSeq is
# refused by name, DECISIONS 264); its sequence is above the one in KV (read with the token;
# an unreadable value stops it, never skips the floor) and above the one the
# site serves (or this Mac last published); you type PUBLISH. Then it writes
# the value, reads it back (retrying while KV still answers the value from
# before the write), checks what the site serves, and reads KV once more (a
# second publisher at the same time makes one run FAIL; review S3 M4).
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
ENV_NAME="${1:-}"
SOURCE="${2:-}"
case "$ENV_NAME" in
  testnet) NETWORK="polkadex-testnet"; HOST="swap-testnet.polkadex.ee" ;;
  mainnet) NETWORK="polkadex"; HOST="swap.polkadex.ee" ;;
  *) echo "usage: bash scripts/release/status-publish.sh testnet|mainnet <signed-status.json>"; exit 1 ;;
esac
die() { echo "FAIL status-publish: $1"; exit 1; }
. scripts/release/lib/wrangler.sh
step() { echo; echo "== $1"; }

step "1/5 environment"
# No token is read here: it is asked for at step 3, before the first KV
# read. A token variable in the environment is refused by wrangler_refuse.
unset PUBLISH_TOKEN
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] || die "CLOUDFLARE_ACCOUNT_ID is not set (Cloudflare dashboard, Workers and Pages, right-hand column)."
# The pauses are checked here, before anything runs: a bad value found after
# the write would stop the run halfway (between the write and its read back).
RETRY_SLEEP="${STATUS_PUBLISH_RETRY_SLEEP:-10}"
case "$RETRY_SLEEP" in ''|*[!0-9]*) die "STATUS_PUBLISH_RETRY_SLEEP must be a whole number of seconds" ;; esac
FINAL_AFTER="${STATUS_PUBLISH_FINAL_AFTER:-60}"
case "$FINAL_AFTER" in ''|*[!0-9]*) die "STATUS_PUBLISH_FINAL_AFTER must be a whole number of seconds" ;; esac
# Files and variables wrangler would read that the release does not control
# (review S3 H1); checked again before every wrangler call (wrangler_kv).
check=0
wrangler_refuse status-publish || check=$?
[ "$check" -eq 0 ] || die "remove what is named above and run again; nothing has run yet"
[ -n "$SOURCE" ] || die "give the signed status file: bash scripts/release/status-publish.sh $ENV_NAME <signed-status.json>"
[ -f "$SOURCE" ] || die "$SOURCE does not exist"
KV_ID="$(wrangler_kv_id "$ENV_NAME")"
printf '%s' "$KV_ID" | grep -Eq '^[0-9a-f]{32}$' || die "wrangler.jsonc env.$ENV_NAME has no STATUS KV namespace id (32 hex characters; found '${KV_ID:-nothing}'). Create the namespace and write its id there first (docs/RELEASE.md section 1b)."
echo "token: asked for before the first KV read (never from the environment; only wrangler gets it); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK); STATUS KV namespace: $KV_ID"
WORK=.deploy/publish
mkdir -p "$WORK" .deploy/history || die "could not create the publication directories"
# The operator can edit or replace the input while we wait for PUBLISH.
# Take one private copy before the first verifier or KV read. The original
# name remains useful to the operator but is never reopened (issue #206).
. scripts/release/lib/tmp.sh
make_tmp APPROVAL_DIR status-publish dir polkapool-approved || exit 1
FILE="$APPROVAL_DIR/status.json"
trap 'rm -f "$FILE"; rmdir "$APPROVAL_DIR"' EXIT
trap 'exit 1' HUP INT TERM
(umask 077; cat < "$SOURCE" > "$FILE") || die "could not copy $SOURCE; nothing was published"
CURRENT="$WORK/$ENV_NAME-kv-current.json"
READBACK="$WORK/$ENV_NAME-kv-readback.json"
rm -f "$CURRENT" "$READBACK"

# kv_guard: runs before every wrangler call, never inside a redirect, so its
# FAIL lines reach the terminal. A file can appear between two calls (review
# S3 H1); then the run stops and nothing more is written.
kv_guard() {
  local check=0
  wrangler_refuse status-publish || check=$?
  [ "$check" -eq 0 ] || die "a file or variable wrangler would read appeared during the run (above); stopped before the next wrangler call. Find out what wrote it before you publish again"
}
# wrangler_kv ARG...: one wrangler kv call on the STATUS namespace of this environment.
wrangler_kv() {
  wrangler_run "$PUBLISH_TOKEN" kv key "$@" --binding STATUS --env "$ENV_NAME" --remote
}
# kv_get OUT LOG: the STATUS value of this environment into OUT; wrangler's own output into LOG.
# A key that does not exist fails with wrangler's "Failed to fetch <url> - 404: Not Found";
# any other failure (401, 403, network) is never read as "empty".
kv_get() {
  kv_guard
  wrangler_kv get status.json > "$1" 2> "$2"
}

step "2/5 the proposed status file, with the app's rules"
check=0
NEW_SEQ="$(release_child node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --print-sequence "$FILE")" || check=$?
[ "$check" -eq 0 ] || die "the app would not accept $SOURCE (reason above); nothing was published"
echo "OK   $FILE: the app accepts this status file for $NETWORK"
# The rules above are this checkout's (status keys, file format, message keys).
# The live build may be another commit with other rules (review S3 L6): say so.
LIVE_VERSION="$WORK/$ENV_NAME-live-version.json"
rm -f "$LIVE_VERSION"
HERE="$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
if curl -fsS --max-time 20 -H 'Cache-Control: no-cache' -o "$LIVE_VERSION" "https://$HOST/version.json" 2>/dev/null; then
  LIVE_COMMIT="$(sed -n 's/.*"commit": *"\([^"]*\)".*/\1/p' "$LIVE_VERSION" | head -1)"
  if [ -n "$LIVE_COMMIT" ] && [ "$LIVE_COMMIT" = "$HERE" ]; then
    echo "OK   status-publish: the site runs this checkout's commit $HERE"
  else
    echo "WARN status-publish: the site runs commit ${LIVE_COMMIT:-unknown}, this checkout is $HERE. The file was checked with this checkout's rules (file format, message keys, minCommit), and a message key the live build does not know would turn new operations off for everyone. A live build from before DECISIONS 262 cannot read a file without expiresAt, and one from before DECISIONS 263 also turns new operations off unless its commit starts with the file's minCommit, when the file has one. To check with the live rules, run this from a checkout of ${LIVE_COMMIT:-the live commit}."
  fi
else
  echo "WARN status-publish: could not read https://$HOST/version.json, so the file was checked with this checkout's rules ($HERE), which may not be the live build's."
fi

# minCommit (DECISIONS 263): the app reads it and never enforces it, so a
# deploy never needs a new file. A build from before that decision still shows
# "update required" to everyone unless its commit starts with the file's
# minCommit (audit REL-18, and a full 40 character SHA or a suffix fails that), so
# a mismatch is a warning, never a stop.
MIN_COMMIT="$(release_child node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --min-commit "$FILE")" || die "could not read minCommit from $SOURCE"
echo "minCommit: ${MIN_COMMIT:-none}"
if [ -n "$MIN_COMMIT" ]; then
  case "${LIVE_COMMIT:-}" in
    "$MIN_COMMIT"*) ;;
    *) echo "WARN status-publish: the file sets minCommit $MIN_COMMIT and the site runs commit ${LIVE_COMMIT:-unknown}. This app ignores minCommit (DECISIONS 263), but a build from before that decision would show \"update required\" to everyone." ;;
  esac
fi

wrangler_read_token PUBLISH_TOKEN "$ENV_NAME status publisher token" "polkapool-status-$ENV_NAME" status-publish "nothing was published" || exit 1

step "3/5 sequence floor: KV and the site"
check=0
kv_get "$CURRENT" "$WORK/kv-get.log" || check=$?
if [ "$check" -ne 0 ]; then
  if grep -Eq " - 404: " "$WORK/kv-get.log"; then
    rm -f "$CURRENT"
    [ "${FIRST_PUBLISH:-}" = "1" ] || die "the STATUS KV namespace holds no status file. A wrong namespace id or account id also answers 404: check that namespace $KV_ID is in account $CLOUDFLARE_ACCOUNT_ID in the dashboard first (review S3 L3). If it is and this is the first publish to it, run again with FIRST_PUBLISH=1 (docs/RELEASE.md section 1b); otherwise stop and find out why it is empty."
    echo "KV: empty (FIRST_PUBLISH=1; namespace $KV_ID in account $CLOUDFLARE_ACCOUNT_ID. If that pair is wrong, the write fails and nothing is published)"
  else
    tail -5 "$WORK/kv-get.log"
    die "could not read the current status from KV (wrangler's message above). The floor is never skipped; fix the token or the network and run again."
  fi
else
  [ "${FIRST_PUBLISH:-}" != "1" ] || die "FIRST_PUBLISH=1 is set but KV already holds a status file; run again without it."
  if cmp -s "$CURRENT" "$FILE"; then
    echo "OK   status-publish: KV already holds exactly this file; nothing to publish"
    exit 0
  fi
  check=0
  echo "Current source: STATUS KV" >&2
  KV_SEQ="$(release_child node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --current --previous "$CURRENT" --strict-previous --print-sequence "$FILE")" || check=$?
  [ "$check" -eq 0 ] || die "refused against the value in KV (reason above); nothing was published"
fi
LIVE="$(release_child bash scripts/release/previous-status.sh "$ENV_NAME" "$HOST" .deploy)"
if [ -f "$LIVE" ]; then
  check=0
  source_args=()
  if [ "$LIVE" = ".deploy/live-status.json" ]; then source_args=(--current); fi
  release_child node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" "${source_args[@]}" --previous "$LIVE" "$FILE" > /dev/null || check=$?
  [ "$check" -eq 0 ] || die "refused against the file the site serves or this Mac last published, $LIVE (reason above); nothing was published"
fi
if [ -f "$CURRENT" ]; then echo "sequence $KV_SEQ in KV, publishing $NEW_SEQ"; else echo "sequence: KV empty, publishing $NEW_SEQ"; fi

step "4/5 confirm"
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
echo "Publish to:   STATUS KV namespace $KV_ID (wrangler env $ENV_NAME), served at https://$HOST/status.json"
DIGEST="$($SHA "$FILE" | cut -d' ' -f1)" || die "could not compute the approval digest; nothing was published"
printf '%s' "$DIGEST" | grep -Eq '^[0-9a-f]{64}$' || die "invalid approval digest; nothing was published"
echo "File:         $SOURCE"
echo "sha256:       $DIGEST"
echo "Code:         not touched (no build, no deploy)"
printf 'Type PUBLISH to continue: '
read -r answer
[ "$answer" = "PUBLISH" ] || die "not published"
# KV has no compare-and-set, and the prompt can wait for any length of time.
# Read KV again now: if it changed since step 3, another publish happened in
# between, and the floor checked there no longer holds (review S3 M4).
RECHECK="$WORK/$ENV_NAME-kv-recheck.json"
CHANGED="the value in KV changed after it was read (another publish?). Nothing was written. Only one person publishes at a time (docs/RELEASE.md section 7): find out who published and what, then run again; the floor is then checked against the new value"
check=0
kv_get "$RECHECK" "$WORK/kv-get.log" || check=$?
if [ "$check" -ne 0 ]; then
  grep -Eq " - 404: " "$WORK/kv-get.log" || { tail -5 "$WORK/kv-get.log"; die "could not read KV again after PUBLISH (wrangler's message above); nothing was written. Run again."; }
  [ ! -f "$CURRENT" ] || die "$CHANGED"
else
  [ -f "$CURRENT" ] && cmp -s "$RECHECK" "$CURRENT" || die "$CHANGED"
fi

step "5/5 write, read back, check the site"
kv_guard
check=0
wrangler_kv put status.json --path "$FILE" > "$WORK/kv-put.log" 2>&1 || check=$?
if [ "$check" -ne 0 ]; then
  tail -5 "$WORK/kv-put.log"
  die "wrangler kv key put failed (above); the live status is unchanged unless the message says otherwise. Run again."
fi
# KV is eventually consistent and caches reads at the edge for up to about
# 60 s, "not found" included (decision 272: the first testnet publish read 404
# right after a write that had landed). So the read back retries, 8 reads in
# all, about 70 s, while KV answers what it held before the write: the value
# read at step 3, or "not found" when step 3 found it empty. A third value is
# another publisher: FAIL at once, no retry. "Not found" when KV held a file
# before is a third value too. A read error other than "not found" is never
# "not yet": FAIL at once.
# RETRY_SLEEP: checked at step 1.
READ_TRIES=8
tries=0
while :; do
  check=0
  kv_get "$READBACK" "$WORK/kv-get.log" || check=$?
  if [ "$check" -eq 0 ]; then
    cmp -s "$READBACK" "$FILE" && break
    [ -f "$CURRENT" ] && cmp -s "$READBACK" "$CURRENT" || die "the KV value read back is not the file just written: another publisher may have written at the same moment, or the write did not land. Stop, ask the other holders, check the namespace in the dashboard, and only then run again"
  elif ! grep -Eq " - 404: " "$WORK/kv-get.log"; then
    tail -5 "$WORK/kv-get.log"
    die "could not read KV back after the write (wrangler's message above). The write may have landed: run bash scripts/release/verify-live.sh $ENV_NAME before anything else, and do not publish sequence $NEW_SEQ again until it says what is served"
  elif [ -f "$CURRENT" ]; then
    die "the KV value read back is not the file just written: KV answered \"not found\" although it held a status file before the write (deleted by someone else, or another namespace answers). Stop, ask the other holders, check the namespace in the dashboard, and only then run again"
  fi
  tries=$((tries + 1))
  if [ "$tries" -ge "$READ_TRIES" ]; then
    die "after the write, KV still answered the value from before it (or \"not found\") in $READ_TRIES reads $RETRY_SLEEP s apart. KV caches reads for up to about 60 s; this is longer than that, so check the namespace in the dashboard. The write may have landed and the site may serve it within minutes. Do not publish sequence $NEW_SEQ again. Run bash scripts/release/verify-live.sh $ENV_NAME; once https://$HOST/status.json serves exactly this file (sha256 $DIGEST), record it as published: confirm $SOURCE still has that sha256 before copying it to .deploy/history/$ENV_NAME-status.json and append the log line (docs/RELEASE.md section 7)"
  fi
  echo "KV read back: still the value from before the write (KV caches reads for up to about 60 s); reading again in $RETRY_SLEEP s ($tries of $((READ_TRIES - 1)))"
  sleep "$RETRY_SLEEP"
done
WRITTEN_AT="$(date +%s)"
echo "OK   status-publish: KV now holds this file (sequence $NEW_SEQ)"
cp "$FILE" ".deploy/history/$ENV_NAME-status.json"
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NEW_SEQ" "$DIGEST" >> ".deploy/history/$ENV_NAME-status.log"
# KV is read at the edge with up to about 60 s of caching, so the site can
# lag the write: the check retries for about a minute. A deployment from
# before the KV Worker still serves the file it was uploaded with; that is
# expected only for the first publish (FIRST_PUBLISH=1, section 1b).
tries=0
SERVED=""
while :; do
  curl -fsS --max-time 20 -H 'Cache-Control: no-cache' -o "$WORK/$ENV_NAME-site.json" "https://$HOST/status.json" 2>/dev/null && cmp -s "$WORK/$ENV_NAME-site.json" "$FILE" && { echo "OK   status-publish: https://$HOST/status.json serves it"; SERVED=1; break; }
  tries=$((tries + 1))
  [ "$tries" -ge 7 ] && break
  sleep "$RETRY_SLEEP"
done
# A last KV read, no sooner than a minute after the write (the site loop above
# ends at once when the site already serves the file): a publisher that wrote
# after this run's read back (two at once) is caught here if its write landed
# within that minute. KV has no compare-and-set, so this narrows the race; it
# does not close it. One person publishes at a time (docs/RELEASE.md section 7).
# FINAL_AFTER: checked at step 1.
WAIT=$((FINAL_AFTER - ($(date +%s) - WRITTEN_AT)))
if [ "$WAIT" -gt 0 ]; then
  echo "waiting ${WAIT}s so the last KV read is $FINAL_AFTER s after the write"
  sleep "$WAIT"
fi
FINAL="$WORK/$ENV_NAME-kv-final.json"
check=0
kv_get "$FINAL" "$WORK/kv-get.log" || check=$?
unset PUBLISH_TOKEN
[ "$check" -eq 0 ] && cmp -s "$FINAL" "$FILE" || die "KV no longer holds the file this run wrote: someone published after it (another holder?), or the read failed. Only one person publishes at a time (docs/RELEASE.md section 7). Find out what KV holds now (bash scripts/release/verify-live.sh $ENV_NAME) before anything else"
echo "OK   status-publish: KV still holds this file after the site check"
if [ -z "$SERVED" ]; then
  if [ "${FIRST_PUBLISH:-}" = "1" ]; then
    echo "WARN status-publish: https://$HOST/status.json does not serve this file yet (FIRST_PUBLISH=1: the code live now is from before the KV Worker and serves the file it was uploaded with until the KV deploy, docs/RELEASE.md section 1b)."
  else
    die "https://$HOST/status.json does not serve this file after 7 tries (about a minute), although KV holds it. Run bash scripts/release/verify-live.sh $ENV_NAME in a minute; if it still differs, the live code may be from before the KV Worker (deploy, docs/RELEASE.md section 1b), or something else answers that address. Do not treat the switch as changed until it is served"
  fi
fi
echo "Open the Status page of the app to see the new switch."
# Last line: the sha256 of the value the final KV read returned (cmp above:
# the same bytes as the file), so the operator can compare it with the file
# the site serves (decision 272).
echo "OK   status-publish: sha256 $($SHA "$FINAL" | cut -d' ' -f1) verified in KV (sequence $NEW_SEQ). Compare it with the live file: curl -fsS https://$HOST/status.json | shasum -a 256"
