# Pending decisions from branch fix/s3c-release

Each entry is for the CTO to number and move into docs/DECISIONS.md. Not edited there by this branch.

PENDING: Status key files are a scrypt and AES-256-GCM envelope, not PKCS#8 with PBKDF2
Decision: new status key files are an armored, versioned (v2) JSON envelope: scrypt N 2^17, r 8, p 1, a 16 byte salt, AES-256-GCM with a 12 byte iv around the PKCS#8 DER, the cost parameters bound as additional data. A file with a lower N is refused at open; a higher N than 2^20 is refused (memory exhaustion). The passphrase floor is 16 characters (was 12). Older files (PKCS#8, PBKDF2 2048 rounds) still open with a warning; status-sign.mjs offers a stronger copy and status-rewrap.mjs makes one at any time without changing the public key.
Why: audit REL-5. The old file fell to offline guessing at GPU speed and two cracked files control the mainnet switch. Plain node:crypto, no new dependency. Never weakened: there is no switch back to the old format for new keys.

PENDING: The mainnet deploy requires a signed tag made by tag-release.sh before the deploy; the version id is recorded after
Decision: tag-release.sh now runs before the deploy and needs no Cloudflare version id (optional second argument); tag-release.sh --record TAG ID writes .deploy/history/release-TAG.txt after the deploy and never overwrites a different id. scripts/release/check-tag.sh mainnet requires on HEAD a vX.Y.Z-mainnet tag that is annotated (not lightweight), made by tag-release.sh (message names this commit and network), signed and verifying under git tag -v, and HEAD contained in a remote-tracking branch. Testnet needs no tag. It is stricter than "signed or at least annotated": an unsigned annotated tag is refused for mainnet (tag-release.sh still creates one and exits 2 for testnet use). It does not fetch; the message says to run git fetch first.
Why: audit REL-8. A lightweight local tag proved nothing, mainnet ended with two tags for one release, and the deployed commit need not have been pushed. Section 6a and 11 of RELEASE.md now describe one procedure.
Open: deploy-cloudflare.sh step 2 must call check-tag.sh (that file belongs to another branch in this sprint; the call is one line replacing the inline git tag --points-at test).

PENDING: The release build compares node_modules with the lockfile instead of running npm ci itself
Decision: build.sh and repro-check.sh (so the deploy's step 3) run scripts/release/lib/node-modules-check.mjs before any build: every non-optional locked package installed at the locked version, tarball address and integrity (node_modules/.package-lock.json), each installed package.json at the locked version, nothing installed that the lockfile does not list. The release procedure says to start from a fresh npm ci --ignore-scripts (RELEASE.md 5a).
Why: audit REL-9. repro-check compares two builds from one folder, so it agrees with itself on a patched tree. Limit, stated in the script and the docs: an edit inside a package that keeps its version is not visible without reinstalling; the deploy script running npm ci itself would close that and is left to the deploy owner.

PENDING: lockfile-audit pins the tarball address to the entry's own name and version
Decision: every locked entry must resolve to exactly https://registry.npmjs.org/NAME/-/BASENAME-VERSION.tgz for the name from its path (or its name field for an alias) and its own version; link entries fail.
Why: audit REL-6. A package resolving to another package's tarball passed the host and sha512 checks and npm ci would install it under the wrong name.

PENDING: The dependency audit fails closed (audit gate review F1 to F6)
Decision: audit-check.mjs requires AUDIT_TODAY to be a real date, requires auditReportVersion 2, treats every severity outside info, low and moderate as serious, refuses a report whose totals or package ratings say high with no advisory behind them, runs npm audit with --include=dev --offline=false and without NODE_ENV and fails when the full run counts no dev dependencies, names every test seam that is set, and prints the registry error message. Only the exception expiry forces a review (a patched release does not fail anything by itself). The picomatch exception reason names all seven dev packages. The exception policy itself (dated, reasoned, dev only, at most 30 days, production never excepted, CTO decides per entry) has had no DECISIONS entry; this is it, and DECISIONS.md line 426 (the blanket rule) should point here.
Why: audit gate review F1 to F6, due before the picomatch exception expires on 2026-12-15.

PENDING: postbuild applies the same RPC override as the Vite config
Decision: scripts/release/postbuild.mjs reads VITE_POLKADEX_RPC_URL the way vite.config.ts does (environment, then .env files in production mode) and builds the _headers CSP from the same overridden network, so the header CSP equals the meta CSP plus frame-ancestors. A mainnet build with the override still fails.
Why: audit REL-10. Following the README (override in .env.local) then npm run check failed in release-files with a message about CSP. Release builds still refuse the override entirely (REL-3).
