# The source-tree secret patterns, shared by scripts/guards/no-secrets.sh (the
# working tree) and scripts/release/history-secret-scan.sh (every commit).
# Sourced, not run. One definition, so the two cannot drift. bash 3.2 safe.
#   SECRET_ASSIGN        quoted secret-named assignment with a long value (grep -iE)
#   SECRET_ENV_ASSIGN    unquoted secret-named assignment on its own line: .env KEY=value,
#                        export KEY=value, YAML key: value or - key: value, a bare mnemonic
#                        (grep -iE; callers prepend ^ or ^\+, so a declaration such as
#                        `const key = x` or a code line with a trailing comma never matches)
#   SECRET_SRC_PATTERNS  private key blocks and well-known token formats (grep -E)
#   SECRET_PEM_HEADER    the private key header on its own (part of SECRET_SRC_PATTERNS)
#   SECRET_TOKEN_PATTERNS the well-known token formats on their own (the rest of it)
#   SECRET_KEY_BODY      what a key body looks like: 40 or more base64 characters
SECRET_ASSIGN='(secret|password|passphrase|private_?key|api_?key|api_?token|auth_?token|access_?token|client_?secret|mnemonic|seed_?phrase)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9+/_=.-]{16,}["'"'"']'
SECRET_PEM_HEADER='-----BEGIN [A-Z ]*PRIVATE KEY-----'
SECRET_TOKEN_PATTERNS='AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}'
SECRET_SRC_PATTERNS="$SECRET_PEM_HEADER|$SECRET_TOKEN_PATTERNS"
SECRET_KEY_BODY='[A-Za-z0-9+/]{40,}'
SECRET_ENV_NAME='(secret|password|passphrase|private_?key|api_?key|api_?token|auth_?token|access_?token|client_?secret|seed)'
SECRET_ENV_KEY='[[:space:]]*((export|-)[[:space:]]+)?[A-Za-z0-9_.-]*'
SECRET_ENV_ASSIGN="($SECRET_ENV_KEY$SECRET_ENV_NAME[A-Za-z0-9_]*[[:space:]]*[:=][[:space:]]*[A-Za-z0-9+/_=.-]{16,}[[:space:]]*(#.*)?\$|$SECRET_ENV_KEY(mnemonic|seed_?phrase|seed)[A-Za-z0-9_]*[[:space:]]*[:=][[:space:]]*([a-z]{3,8}[[:space:]]+){11,}[a-z]{3,8}[[:space:]]*(#.*)?\$)"
