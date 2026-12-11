// Used by release-files.sh. Run with: node --experimental-strip-types
// The checked tree is argv[2] (GUARD_ROOT in the self-tests); the checking
// code is always this repo's own release library.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHeadersFile, IMMUTABLE, NO_CACHE, NO_STORE } from '../release/lib/headers.ts';
import { buildManifest, readTree, readWorkerSources, sha256Hex, MANIFEST_FILE, WORKER_SOURCES } from '../release/lib/manifest.ts';
import { SBOM_FILE } from '../release/lib/sbom.ts';
import { getNetwork, parseNetworkId } from '../../src/config/networks.ts';
import { pagesFromIndex, shareTabs } from '../../src/ui/shareLinks.ts';

const root = process.argv[2] ?? '.';
const dist = join(root, 'dist');

const problems: string[] = [];
const say = (p: string) => problems.push(p);
const read = (f: string): string | null => (existsSync(join(dist, f)) ? readFileSync(join(dist, f), 'utf8') : null);

const html = read('index.html') ?? '';
// Share pages (dist/pool.html, served at /pool) and preview images (dist/og/pool.png), issue #187, DECISIONS 285.
const sharePages = existsSync(dist) ? readdirSync(dist).filter((f) => f.endsWith('.html') && f !== 'index.html').sort() : [];
const ogImages = existsSync(join(dist, 'og')) ? readdirSync(join(dist, 'og')).sort() : [];
const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1]?.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&') ?? null;
if (!meta) say('dist/index.html has no CSP meta tag');

const headersText = read('_headers');
if (headersText === null) say('dist/_headers is missing (postbuild writes it)');
else {
  let rules: Map<string, Map<string, string>> = new Map();
  try { rules = parseHeadersFile(headersText); } catch (e) { say(`dist/_headers: ${(e as Error).message}`); }
  const get = (path: string, name: string) => rules.get(path)?.get(name.toLowerCase());
  const all = rules.get('/*');
  if (!all) say('dist/_headers has no /* rule');
  if (meta && get('/*', 'Content-Security-Policy') !== `${meta}; frame-ancestors 'none'`) say("dist/_headers CSP is not the index.html meta CSP plus \"; frame-ancestors 'none'\"");
  const fixed: Array<[string, string]> = [['X-Frame-Options', 'DENY'], ['X-Content-Type-Options', 'nosniff'], ['Referrer-Policy', 'no-referrer'], ['Cross-Origin-Opener-Policy', 'same-origin']];
  for (const [k, v] of fixed) if (get('/*', k) !== v) say(`dist/_headers /* must set ${k}: ${v}`);
  if (!/^max-age=\d{8,}/.test(get('/*', 'Strict-Transport-Security') ?? '')) say('dist/_headers /* must set Strict-Transport-Security with max-age of at least 8 digits');
  if (!/camera=\(\)/.test(get('/*', 'Permissions-Policy') ?? '')) say('dist/_headers /* must set a Permissions-Policy that turns features off');
  if (all?.has('cache-control')) say('dist/_headers /* must not set Cache-Control (Cloudflare would join it with the per-path value)');
  if (get('/assets/*', 'Cache-Control') !== IMMUTABLE) say(`dist/_headers /assets/* must be Cache-Control: ${IMMUTABLE}`);
  for (const p of ['/', '/index.html', '/version.json', '/release-manifest.json']) if (get(p, 'Cache-Control') !== NO_CACHE) say(`dist/_headers ${p} must be Cache-Control: ${NO_CACHE}`);
  if (get('/status.json', 'Cache-Control') !== NO_STORE) say(`dist/_headers /status.json must be Cache-Control: ${NO_STORE}`);
  for (const f of sharePages) {
    const path = `/${f.slice(0, -'.html'.length)}`;
    if (get(path, 'Cache-Control') !== NO_CACHE) say(`dist/_headers ${path} must be Cache-Control: ${NO_CACHE} (the share page dist/${f})`);
  }
  if (ogImages.length && get('/og/*', 'Cache-Control') !== NO_CACHE) say(`dist/_headers /og/* must be Cache-Control: ${NO_CACHE} (the preview images)`);
  if (get('/status.json', 'Access-Control-Allow-Origin') !== '*') say('dist/_headers /status.json must allow cross-origin reads (a backup copy of the app reads it)');
}

const manifestText = read(MANIFEST_FILE);
const versionText = read('version.json');
if (manifestText === null) say(`dist/${MANIFEST_FILE} is missing (postbuild writes it)`);
if (versionText === null) say('dist/version.json is missing (postbuild writes it)');
if (manifestText !== null && versionText !== null) {
  try {
    const m = JSON.parse(manifestText), v = JSON.parse(versionText);
    // The Worker source is read from the checked tree (root), like dist: what is deployed is dist plus these files.
    const missing = WORKER_SOURCES.filter((f) => !existsSync(join(root, f)));
    for (const f of missing) say(`${f} is missing (the not-found Worker source is part of the release fingerprint)`);
    const fresh = buildManifest(readTree(dist), { name: v.name, version: v.version, commit: v.commit, network: v.network }, undefined, undefined, missing.length ? undefined : readWorkerSources(root));
    if (m.commit !== v.commit || m.network !== v.network) say(`dist/${MANIFEST_FILE} commit or network differs from version.json`);
    if (JSON.stringify(m.files) !== JSON.stringify(fresh.files)) say(`dist/${MANIFEST_FILE} does not list the files in dist with their real sha256 (rebuild; never edit dist by hand)`);
    if (m.filesDigest !== fresh.filesDigest) say(`dist/${MANIFEST_FILE} filesDigest does not recompute`);
    if (!Array.isArray(m.workerFiles) || typeof m.workerDigest !== 'string') say(`dist/${MANIFEST_FILE} has no Worker fingerprint (workerFiles, workerDigest): rebuild; postbuild writes it`);
    else if (fresh.workerFiles) {
      const stale = fresh.workerFiles.filter((f) => !m.workerFiles.some((g: { path: string; sha256: string }) => g.path === f.path && g.sha256 === f.sha256)).map((f) => f.path);
      if (stale.length || m.workerFiles.length !== fresh.workerFiles.length) say(`dist/${MANIFEST_FILE} does not list the Worker source with its real sha256 (${stale.length ? `${stale.join(', ')} changed since the build` : 'the list differs'}; rebuild)`);
      if (m.workerDigest !== fresh.workerDigest) say(`dist/${MANIFEST_FILE} workerDigest does not recompute`);
    }
  } catch (e) { say(`dist/${MANIFEST_FILE} or version.json is unreadable: ${(e as Error).message}`); }
}

// A release ships the share pages and preview images of its own network only (no faucet on mainnet).
if (versionText !== null) {
  let network: ReturnType<typeof parseNetworkId> = null;
  try { network = parseNetworkId(JSON.parse(versionText).network); } catch { /* unreadable version.json is reported above */ }
  if (network) {
    const net = getNetwork(network);
    const tabs = shareTabs(net);
    for (const f of sharePages) if (!tabs.some((t) => f === `${t}.html`)) say(`dist/${f} is not a share page of ${network} (src/ui/shareLinks.ts shareTabs)`);
    for (const f of ogImages) if (!tabs.some((t) => f === `${t}.png`)) say(`dist/og/${f} is not a preview image of ${network} (src/ui/shareLinks.ts shareTabs)`);
    // And none of them is missing: a tab without its page or image would preview as nothing (review of #187).
    for (const t of tabs) if (!sharePages.includes(`${t}.html`)) say(`dist/${t}.html is missing: every share tab of ${network} has a page (src/ui/shareLinks.ts shareTabs)`);
    for (const t of tabs) if (!ogImages.includes(`${t}.png`)) say(`dist/og/${t}.png is missing: every share tab of ${network} has a preview image (src/ui/shareLinks.ts shareTabs)`);
    // Each page is dist/index.html with only its own head values (review of #199, DECISIONS 289): every page is
    // made again from index.html and this repo's index.html template, and compared byte for byte, so a share page
    // cannot carry another script, body, fixed tag or tab's values. A missing page is reported above.
    try {
      const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
      for (const p of pagesFromIndex(html, template, net)) {
        const built = read(p.file);
        if (built !== null && built !== p.html) say(`dist/${p.file} is not dist/index.html with only its own head values (src/ui/shareLinks.ts; rebuild, never edit dist by hand)`);
      }
    } catch (e) { say(`share pages: ${(e as Error).message} (src/ui/shareLinks.ts pagesFromIndex)`); }
  }
}

// Software bill of materials (PRD NFR-10): present, CycloneDX with components,
// and hashed in the manifest so a swapped file shows.
const sbomText = read(SBOM_FILE);
if (sbomText === null) say(`dist/${SBOM_FILE} is missing (postbuild writes it)`);
else {
  let ok = false;
  try {
    const b = JSON.parse(sbomText);
    ok = b?.bomFormat === 'CycloneDX' && Array.isArray(b.components) && b.components.length > 0;
  } catch { /* reported below */ }
  if (!ok) say(`dist/${SBOM_FILE} is not a CycloneDX bill of materials with components`);
  if (manifestText !== null) {
    try {
      const m = JSON.parse(manifestText);
      if (m.sbom?.path !== SBOM_FILE) say(`dist/${MANIFEST_FILE} has no sbom hash for dist/${SBOM_FILE}`);
      else if (m.sbom.sha256 !== sha256Hex(sbomText)) say(`dist/${MANIFEST_FILE} sbom hash does not match dist/${SBOM_FILE}`);
    } catch { /* unreadable manifest is reported above */ }
  }
}

for (const p of problems) console.log(`FAIL release-files: ${p}`);
if (problems.length) {
  console.log(`FAIL release-files: ${problems.length} problem(s). Run npm run build; postbuild writes these files.`);
  process.exit(1);
}
console.log('OK   release-files: _headers matches the meta CSP and sets the security and cache headers (share pages and preview images included); each share page is index.html with only its own head values; release-manifest.json matches dist and the not-found Worker source; the SBOM is CycloneDX and hashed in the manifest');
