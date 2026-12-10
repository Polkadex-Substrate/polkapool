// The M8 documents must point at things that exist (a runbook that names a
// script that is not there is worse than none).
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f: string) => readFileSync(join(REPO, f), 'utf8');

describe('bridge deployment requirements', () => {
  test('the one-approval sell is enabled per network only after the 394 run checks where BridgeFees is taken from', () => {
    const t = read('docs/TESTING-BRIDGE.md');
    const s = t.slice(t.indexOf('## Deployment requirements'), t.indexOf('## Exercise both directions'));
    for (const needle of ['sellAsOneApproval', 'BridgeFees', 'on top of', 'out of', 'TokenSent', '394 metadata']) expect(s, needle).toContain(needle);
  });
});

describe('testnet faucet runbook (DECISIONS 278, issue 158)', () => {
  const doc = () => read('docs/TESTNET-FAUCET.md');
  test('it gives the infrastructure owner the nginx checklist for the direct browser call', () => {
    const t = doc();
    const s = t.slice(t.indexOf('## Checklist for the faucet server'), t.indexOf('## ', t.indexOf('## Checklist for the faucet server') + 3));
    for (const needle of ['Access-Control-Allow-Origin: https://swap-testnet.polkadex.ee', 'OPTIONS', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers: Content-Type',
      'Access-Control-Expose-Headers: Retry-After', 'always', 'Vary: Origin', '/faucet/v1/drip', 'CF-Connecting-IP', 'Retry-After', '429', 'curl']) expect(s, needle).toContain(needle);
  });
  test('it says the relay is gone and its two Worker secrets can be deleted, and holds no IP address or key', () => {
    const t = doc();
    for (const needle of ['FAUCET_API_KEY', 'FAUCET_AUTH_HEADER', 'deleted', 'connect-src']) expect(t, needle).toContain(needle);
    expect(t).not.toContain('/api/faucet` route');
    expect(t).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(t).not.toMatch(/[0-9a-f]{32,}/i);
  });
});

describe('M8 documents', () => {
  test('RELEASE.md, QUALITY.md and README name only scripts, files and npm scripts that exist', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    for (const doc of ['docs/RELEASE.md', 'docs/QUALITY.md', 'README.md']) {
      const text = read(doc);
      for (const m of text.matchAll(/scripts\/(?:release|guards)\/[A-Za-z0-9._-]+\.(?:sh|mjs|mts|conf)/g)) {
        expect(existsSync(join(REPO, m[0])), `${doc} names ${m[0]}`).toBe(true);
      }
      for (const m of text.matchAll(/npm run ([a-z0-9:]+)/g)) {
        expect(pkg.scripts[m[1]!], `${doc} says npm run ${m[1]}`).toBeDefined();
      }
    }
  });
  test('RELEASE.md section 10 has the pack, two-pinner, gateway-check and DNSLink-later steps', () => {
    const t = read('docs/RELEASE.md');
    const s = t.slice(t.indexOf('## 10. IPFS'), t.indexOf('## 11. Mainnet'));
    for (const needle of ['ipfs-pack.sh', 'ipfs dag import', 'Pinner 2', 'ipfs.dweb.link', 'ipfs.w3s.link', 'DNSLink', 'second person']) expect(s, needle).toContain(needle);
    expect(s).not.toMatch(/npx --yes/);
  });
  test('DECISIONS has entries from 97 once each, in order', () => {
    const nums = [...read('docs/DECISIONS.md').matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1])).filter((n) => n >= 97);
    expect(nums.slice(0, 7)).toEqual([97, 98, 99, 100, 101, 102, 103]);
    // 275 (issue 153), 276 (issue 155), 277 (issue 159) and 278 (issue 158) have landed. 279 (feat/roundtrip-live-cap,
    // issue 104), 280 (issue 187) and 281 (issue 165) are held for their branches until they land, and 282 (issue 191)
    // follows them.
    const held = new Set<number>([279, 280, 281]);
    expect(nums.filter((n) => !held.has(n))).toEqual(nums.filter((n) => !held.has(n)).sort((a, b) => a - b));
    expect(new Set(nums).size).toBe(nums.length);
    const missing: number[] = [];
    for (let n = 97; n <= nums.at(-1)!; n++) if (!nums.includes(n) && !held.has(n)) missing.push(n);
    expect(missing).toEqual([]);
    // A floor, not a pin: a new decision must not break the check (M10 review L4).
    expect(nums.at(-1)).toBeGreaterThanOrEqual(120);
  });
  test('the .gitignore keeps the pack output, e2e output and reports out of the repository', () => {
    const g = read('.gitignore');
    for (const p of ['.release/', 'playwright-report/', 'test-results/']) expect(g).toContain(p);
  });
});
