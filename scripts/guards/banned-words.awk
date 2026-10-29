# Used by banned-words.sh. POSIX awk (macOS awk, busybox awk, gawk --posix).
# Inputs:
#   ENVIRON["BANNED_WORDS"]  newline-separated, matched case-insensitively as whole words
#   ENVIRON["BANNED_EXACT"]  newline-separated, matched case-sensitively as whole words
#   -v q                     a single quote character (kept out of the shell quoting)
# The lists come through the environment because a POSIX awk rejects a
# newline inside a -v assignment.
function isword(c) { return c ~ /[A-Za-z0-9_]/ }
function has(hay, needle,   pos, start, before, after, off) {
  off = 0
  while ((pos = index(substr(hay, off + 1), needle)) > 0) {
    start = off + pos
    before = (start == 1) ? "" : substr(hay, start - 1, 1)
    after = substr(hay, start + length(needle), 1)
    if (!isword(before) && !isword(after)) return 1
    off = start
  }
  return 0
}
BEGIN {
  nw = split(ENVIRON["BANNED_WORDS"], W, "\n")
  ne = split(ENVIRON["BANNED_EXACT"], X, "\n")
  entry = "^[[:space:]]*" q "[^" q "]+" q ":"
}
/COPY-BEGIN/ { on = 1; next }
/COPY-END/ { on = 0 }
on && $0 ~ entry {
  line = $0
  key = line
  sub("^[[:space:]]*" q, "", key)
  sub(q ".*", "", key)
  text = line
  sub(entry "[[:space:]]*", "", text)
  allowed = ""
  marker = "// banned-ok:"
  if (index(text, marker) > 0) {
    allowed = substr(text, index(text, marker) + length(marker))
    sub(/\(.*/, "", allowed)
    text = substr(text, 1, index(text, marker) - 1)
  }
  na = split(allowed, A, ",")
  for (k in ok) delete ok[k]
  for (i = 1; i <= na; i++) {
    a = A[i]
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", a)
    if (a != "") ok[tolower(a)] = 1
  }
  hits = ""
  lt = tolower(text)
  for (i = 1; i <= nw; i++) if (W[i] != "" && !(tolower(W[i]) in ok) && has(lt, tolower(W[i]))) hits = hits "\"" W[i] "\" "
  for (i = 1; i <= ne; i++) if (X[i] != "" && !(tolower(X[i]) in ok) && has(text, X[i])) hits = hits "\"" X[i] "\" "
  if (hits != "") printf "src/copy/en.ts:%d: %s%s%s uses banned word(s) %s(PRD section 14 says what to say instead)\n", NR, q, key, q, hits
}
