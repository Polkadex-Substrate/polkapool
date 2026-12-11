#!/usr/bin/env bash
# Prints docs_only=true when a pull request changes nothing but documentation
# (Markdown under docs/, and README.md), else docs_only=false. CI job "scope"
# writes the line to $GITHUB_OUTPUT; a docs-only pull request then runs
# scripts/ci/docs-check.sh instead of the full check and the browser suite.
#   bash scripts/ci/docs-only.sh EVENT BASE_SHA
# It fails closed: a push, an empty or unknown base, a diff it cannot read, no
# changed file, or any other file (AGENTS.md, which a guard reads as rules,
# images under docs/, workflows) means a full run. bash 3.2 safe.
EVENT="${1:-}"; BASE="${2:-}"
full() { echo "docs_only=false"; exit 0; }
[ "$EVENT" = "pull_request" ] || full
case "$BASE" in ''|*[!0-9a-f]*) full ;; esac
files="$(git diff --name-only --no-renames "$BASE" HEAD 2>/dev/null)" || full
[ -n "$files" ] || full
while IFS= read -r f; do
  case "$f" in
    docs/*.md|README.md) ;;
    *) full ;;
  esac
done <<EOF_FILES
$files
EOF_FILES
echo "docs_only=true"
