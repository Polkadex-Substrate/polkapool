// Runs after `vite build` (npm run build). Writes, in this order:
//   dist/version.json          { name, version, commit, network } (the version monitor reads it)
//   dist/_headers              security and cache headers for Cloudflare (scripts/release/lib/headers.ts)
//   dist/sbom.cdx.json         CycloneDX bill of materials from package-lock.json (scripts/release/lib/sbom.ts),
//                              made only by the npm line in package.json engines.npm
//   dist/release-manifest.json sha256 of every other file plus filesDigest, the SBOM hash and the sha256 of the
//                              not-found Worker source (worker/*.ts, wrangler.jsonc; scripts/release/lib/manifest.ts)
// No timestamps, so two builds of the same commit are byte-identical
// (scripts/release/repro-check.sh). Run with node --experimental-strip-types.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { getNetwork, parseNetworkId } from '../../src/config/networks.ts';
import { headersFileText, HEADERS_FILE } from './lib/headers.ts';
import { buildManifest, manifestText, readTree, readWorkerSources, MANIFEST_FILE } from './lib/manifest.ts';
import { generateSbom, SBOM_FILE, sbomNpmLine } from './lib/sbom.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
// DIST_DIR (tests only) builds the release files somewhere other than ./dist.
const dist = process.env.DIST_DIR ? resolve(process.env.DIST_DIR) : join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
let commit = process.env.APP_COMMIT;
if (!commit) {
  try {
    commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    commit = 'unknown';
  }
}
const network = parseNetworkId(process.env.NETWORK || 'polkadex-testnet');
if (!network) {
  console.error(`postbuild: NETWORK must be polkadex or polkadex-testnet, got ${process.env.NETWORK}`);
  process.exit(1);
}
if (!existsSync(join(dist, 'index.html'))) {
  console.error('postbuild: dist/index.html not found; run vite build first');
  process.exit(1);
}
const meta = { name: pkg.name, version: pkg.version, commit, network };
writeFileSync(join(dist, 'version.json'), JSON.stringify(meta, null, 2) + '\n');
writeFileSync(join(dist, HEADERS_FILE), headersFileText(getNetwork(network)));
// The SBOM bytes depend on the npm line, so only the line in engines.npm may write them.
let sbom, npmLine;
try {
  npmLine = sbomNpmLine(pkg.engines?.npm);
  sbom = generateSbom(root, pkg.name, npmLine);
} catch (e) {
  console.error(`postbuild: ${e.message}`);
  process.exit(1);
}
writeFileSync(join(dist, SBOM_FILE), sbom);
let workerSources;
try {
  workerSources = readWorkerSources(root);
} catch (e) {
  console.error(`postbuild: ${e.message}`);
  process.exit(1);
}
const manifest = buildManifest(readTree(dist), meta, SBOM_FILE, `npm ${npmLine}`, workerSources);
writeFileSync(join(dist, MANIFEST_FILE), manifestText(manifest));
console.log(`postbuild: ${pkg.version} ${commit} ${network}; ${manifest.files.length} files; filesDigest ${manifest.filesDigest}; worker ${manifest.workerDigest?.slice(0, 12)}; sbom ${manifest.sbom?.sha256.slice(0, 12)}`);
