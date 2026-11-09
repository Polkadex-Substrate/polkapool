#!/usr/bin/env bash
# Guard: the index holds no path named node_modules (at any depth, file,
# directory contents or symlink) and no symlink that points outside the
# repository. A worktree once committed `node_modules -> /tmp/m13/node_modules`
# because the ignore line `node_modules/` matches directories only. Reads the
# git index, so it FAILS (never passes) on a root that is not a git work tree.
GUARD_NAME=tracked-paths
. "$(dirname "$0")/lib.sh"

if ! git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "$ROOT is not a git work tree, so there is no index to check; run the guard inside the repository"
  finish "Run from a git checkout." ""
fi

make_tmp _idx tracked-paths file tracked-index || { fail "could not make a temporary file"; finish "" ""; }
if ! git -C "$ROOT" ls-files -s -z > "$_idx" 2>/dev/null; then
  fail "git ls-files failed in $ROOT; the index could not be read"
  finish "" ""
fi

# outside_target <link path> <target>: succeeds when the target leaves the repo.
outside_target() {
  case "$2" in /*) return 0 ;; esac
  _depth=0
  _old_ifs="$IFS"; IFS='/'
  set -f
  # shellcheck disable=SC2086
  set -- $(dirname "$1") $2
  set +f
  IFS="$_old_ifs"
  for _seg in "$@"; do
    case "$_seg" in
      ''|.) ;;
      ..) _depth=$((_depth - 1)); [ "$_depth" -lt 0 ] && return 0 ;;
      *) _depth=$((_depth + 1)) ;;
    esac
  done
  return 1
}

COUNT=0
while IFS= read -r -d '' entry; do
  COUNT=$((COUNT + 1))
  meta="${entry%%	*}"
  path="${entry#*	}"
  mode="${meta%% *}"
  rest="${meta#* }"
  sha="${rest%% *}"
  case "/$path/" in
    */node_modules/*) fail "$path is a tracked path named node_modules; it is installed output, never source, and .gitignore must name it as file, directory or symlink" ;;
  esac
  if [ "$mode" = "120000" ]; then
    target="$(git -C "$ROOT" cat-file blob "$sha" 2>/dev/null)"
    if outside_target "$path" "$target"; then
      fail "$path is a tracked symlink to $target, outside the repository; it resolves only on the machine that made it"
    fi
  fi
done < "$_idx"

if [ "$COUNT" -eq 0 ]; then
  fail "the index of $ROOT lists no files, so the guard looked at nothing"
fi

finish "git rm --cached the path, and ignore it with a pattern that matches a file or symlink (node_modules, not node_modules/)." "no node_modules path and no symlink out of the repository among $COUNT tracked files"
