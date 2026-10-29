// Writes dist/version.json after `vite build`: { name, version, commit, network }.
// No timestamps, so two builds of the same commit are byte-identical
// (scripts/release/repro-check.sh). The CID cannot be inside the bundle it
// names; the app reads it from the gateway's response headers when present.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
let commit = process.env.APP_COMMIT;
if (!commit) {
    try {
        commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        commit = 'unknown';
    }
}
const network = process.env.NETWORK || 'polkadex-testnet';
const dist = new URL('../../dist/', import.meta.url);
if (!existsSync(dist)) {
    console.error('write-version: dist/ not found; run vite build first');
    process.exit(1);
}
const body = JSON.stringify({ name: pkg.name, version: pkg.version, commit, network }, null, 2) + '\n';
writeFileSync(new URL('version.json', dist), body);
console.log(`write-version: dist/version.json ${pkg.version} ${commit} ${network}`);
