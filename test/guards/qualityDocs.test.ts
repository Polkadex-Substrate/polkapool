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
    // M10 entries 115 to 120 were written on a branch that does not have 108 to 114 (other
    // work owns them): ascending and unique is the rule until they are merged.
    expect(nums).toEqual([...new Set(nums)].sort((x, y) => x - y));
    expect(nums.slice(0, 11)).toEqual([97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107]);
  });
  test('the .gitignore keeps the pack output, e2e output and reports out of the repository', () => {
    const g = read('.gitignore');
    for (const p of ['.release/', 'playwright-report/', 'test-results/']) expect(g).toContain(p);
  });
});
