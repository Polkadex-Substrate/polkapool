// M9 review L7 and L8. The toolchain floor must be one statement everywhere:
// Node 22.6 to 22.9 ship npm 10.8, which the pinned npm line (10.9) refuses,
// so engines.node starts at 22.10. And `.npmrc` has engine-strict, so on the
// wrong npm it is `npm ci` that stops first (EBADENGINE), not the build; the
// docs have to say so and give the one fix command.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f: string) => readFileSync(join(REPO, f), 'utf8');
const PKG = JSON.parse(read('package.json')) as { engines: { node: string; npm: string } };
const FIX = 'npm install -g npm@10.9';

describe('the Node floor (L8)', () => {
  test('engines.node starts at 22.10.0, the first Node 22 that ships npm 10.9', () => {
    expect(PKG.engines.node).toBe('>=22.10.0 <23');
  });
  test('CI installs a Node the same range allows (every setup-node step uses engines.node)', () => {
    const versions = [...read('.github/workflows/ci.yml').matchAll(/node-version: '([^']*)'/g)].map((m) => m[1]);
    expect(versions.length).toBeGreaterThanOrEqual(2);
    for (const v of versions) expect(v).toBe(PKG.engines.node);
  });
  test('no operator document still says a floor below 22.10 (earlier Node 22 releases ship npm 10.8)', () => {
    for (const f of ['README.md', 'docs/RELEASE.md', 'docs/TESTING-BRIDGE.md', 'docs/TESTING-FEE-USDT.md', 'docs/TESTING-M2.md', 'docs/UX-BLEND.md', 'docs/UX-REVIEW.md']) {
      expect(read(f), f).not.toMatch(/22\.[0-9](?![0-9])/);
    }
    for (const f of ['README.md', 'docs/RELEASE.md', 'docs/TESTING-BRIDGE.md', 'docs/TESTING-FEE-USDT.md', 'docs/TESTING-M2.md']) expect(read(f), f).toContain('22.10');
  });
  test('DECISIONS 18 keeps its history but says the floor moved', () => {
    const d = read('docs/DECISIONS.md');
    expect(d.slice(d.indexOf('18. Source imports'), d.indexOf('## Dependencies'))).toMatch(/raised to `>=22\.10\.0 <23` by decision 115/);
  });
});

describe('npm ci stops first on a wrong npm (L7)', () => {
  test('the premise: .npmrc has engine-strict, so npm ci enforces engines.npm', () => {
    expect(read('.npmrc')).toMatch(/^engine-strict=true$/m);
  });
  test('README, RELEASE.md and DECISIONS 105 say `npm ci` refuses first (engine-strict, EBADENGINE) and give the one fix', () => {
    const release = read('docs/RELEASE.md');
    const decisions = read('docs/DECISIONS.md');
    const parts: Record<string, string> = {
      README: read('README.md').slice(read('README.md').indexOf('## Run it'), read('README.md').indexOf('npm run diagnose')),
      RELEASE: release.slice(release.indexOf('1. On your Mac, build the release'), release.indexOf('NETWORK=polkadex-testnet bash scripts/release/build.sh')),
      'DECISIONS 105': decisions.slice(decisions.indexOf('105. **'), decisions.indexOf('106. **')),
    };
    for (const [name, text] of Object.entries(parts)) {
      expect(text, name).toContain('engine-strict');
      expect(text, name).toContain('EBADENGINE');
      expect(text, name).toContain(FIX);
      expect(text, name).toContain('npm ci');
    }
    // The build is named as the second gate, not the first.
    expect(parts.RELEASE!).toMatch(/`npm ci` stops first/);
    expect(parts['DECISIONS 105']!).toMatch(/`npm ci` stops first/);
    expect(parts.RELEASE!.indexOf('EBADENGINE')).toBeLessThan(parts.RELEASE!.indexOf('the SBOM is made with npm'));
  });
});
