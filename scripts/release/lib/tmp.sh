# Temporary files for scripts/release/*.sh and scripts/guards/*.sh. Sourced,
# not run. Written for bash 3.2 (macOS /bin/bash).
#
# make_tmp VAR LABEL dir|file PREFIX
#   Makes a temporary directory or file and stores its path in VAR.
#   TMPDIR is used when it is a writable directory. When TMPDIR is set but is
#   missing, not a directory or not writable, one note naming it is printed
#   and /tmp is used instead. (On a Mac with such a TMPDIR, mktemp printed
#   nothing, the path was empty and every curl in verify-live wrote to /, so
#   every check said "could not fetch"; guards wrote their findings nowhere
#   and passed.) When nothing can be made it prints one FAIL line naming
#   TMPDIR and returns 1; the caller stops: make_tmp T name dir x || exit 1
make_tmp() {
  _mt_var="$1"; _mt_label="$2"; _mt_kind="$3"; _mt_prefix="$4"
  _mt_base="/tmp"
  if [ -n "${TMPDIR:-}" ]; then
    if [ -d "$TMPDIR" ] && [ -w "$TMPDIR" ]; then
      _mt_base="${TMPDIR%/}"
      [ -n "$_mt_base" ] || _mt_base="/"
    else
      printf '     %s: TMPDIR (%s) is not a writable directory; using /tmp instead\n' "$_mt_label" "$TMPDIR"
    fi
  fi
  _mt_out=""
  if [ "$_mt_kind" = "dir" ]; then
    _mt_out="$(mktemp -d "$_mt_base/$_mt_prefix.XXXXXX" 2>/dev/null)" || _mt_out=""
    [ -n "$_mt_out" ] && [ -d "$_mt_out" ] && [ -w "$_mt_out" ] || _mt_out=""
  else
    _mt_out="$(mktemp "$_mt_base/$_mt_prefix.XXXXXX" 2>/dev/null)" || _mt_out=""
    [ -n "$_mt_out" ] && [ -f "$_mt_out" ] && [ -w "$_mt_out" ] || _mt_out=""
  fi
  if [ -z "$_mt_out" ]; then
    printf 'FAIL %s: could not create a temporary %s under %s (TMPDIR is %s). Set TMPDIR to a writable directory and run again, for example: TMPDIR=/tmp bash %s\n' \
      "$_mt_label" "$_mt_kind" "$_mt_base" "${TMPDIR:-not set}" "$0"
    eval "$_mt_var="
    return 1
  fi
  eval "$_mt_var=\$_mt_out"
  return 0
}
