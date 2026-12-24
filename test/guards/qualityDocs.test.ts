// The M8 documents must point at things that exist (a runbook that names a
// script that is not there is worse than none).
import { describe, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../../src/copy/en.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f: string) => readFileSync(join(REPO, f), 'utf8');

describe('bridge deployment requirements', () => {
  test('direct fee evidence keeps the separate batch and route gates visible', () => {
    const guide = read('docs/TESTING-BRIDGE.md');
    const requirements = guide.slice(guide.indexOf('## Deployment requirements'), guide.indexOf('## Exercise both directions')).replace(/\s+/g, ' ');
    const proof = 'test/chain/bridge394Events.test.ts';
    expect(existsSync(join(REPO, proof))).toBe(true);
    expect.soft(requirements).toContain(proof);
    expect.soft(requirements).not.toContain('replace the hand-written');
    expect.soft(requirements).toContain('/issues/104#issuecomment-7957708906');
    for (const text of [requirements, read('docs/MAINTAINER-GUIDE.md').split('## 11. Known gaps and traps')[1]!]) {
      expect.soft(text).toContain('/issues/105');
      expect.soft(text.replace(/\s+/g, ' ')).toMatch(/sellAsOneApproval` stays off/i);
      expect.soft(text.replace(/\s+/g, ' ')).toContain('live batch');
    }
  });

  test('the outbound budget and readiness steps use the current evidence without overwriting the 394 fixture', () => {
    const maintainer = read('docs/MAINTAINER-GUIDE.md');
    const outbound = maintainer.slice(maintainer.indexOf('Polkadex to Ethereum (move out)'), maintainer.indexOf('Ethereum to Polkadex (move in)'));
    const budget = outbound.split('bridgeBudget')[1]?.split('4. Review')[0];
    expect.soft(budget).toContain('305');
    expect.soft(budget).not.toContain('not yet proven');

    const guide = read('docs/TESTING-BRIDGE.md');
    const readiness = guide.slice(guide.indexOf('## Runtime 394 readiness'), guide.indexOf('## Live testnet run sheet'));
    expect.soft(readiness).toContain('test/chain/bridge394Events.test.ts');
    expect.soft(readiness.replace(/\s+/g, ' ')).not.toContain('replace the hand-written');
    const writes = readiness.split('\n').filter(line => line.startsWith('node ') && line.includes('--write'));
    expect.soft(writes).toHaveLength(1);
    expect.soft(writes[0]).toContain('--out "$out"');
    expect.soft(readiness).toContain('out=$(mktemp -d) &&');
  });

  test('the one-approval sell is enabled per network only after the 394 run checks where BridgeFees is taken from', () => {
    const t = read('docs/TESTING-BRIDGE.md');
    const s = t.slice(t.indexOf('## Deployment requirements'), t.indexOf('## Exercise both directions'));
    for (const needle of ['sellAsOneApproval', 'BridgeFees', 'on top of', 'out of', 'TokenSent', '394 metadata']) expect(s, needle).toContain(needle);
  });
});

test('staged transfer guides name the current setup buttons in both directions', () => {
  const guide = read('docs/TESTING-BRIDGE.md');
  const steps = guide.slice(guide.indexOf('## Exercise both directions'), guide.indexOf('## Failure and recovery checks')).replace(/\s+/g, ' ');
  for (const key of ['move.continueSwap', 'move.startSwap', 'move.continuePending', 'move.continueMove'] as const) {
    expect.soft(steps, key).toContain('**' + t(key) + '**');
  }
  const afterReload = steps.slice(steps.indexOf('4. Navigate to Activity'), steps.indexOf('**' + t('move.continueSwap') + '**'));
  expect.soft(afterReload).toContain('**' + t('nav.swap') + '**');
  expect.soft(afterReload).toContain('**' + t('move.across') + '**');
  expect.soft(afterReload).toContain('receiving Polkadex account');
  expect.soft(steps.slice(steps.indexOf('6. '), steps.indexOf('**' + t('move.startSwap') + '**'))).toContain('**' + t('move.back') + '**');
  expect(read('docs/ROUTE-PICKER.md')).toContain('**' + t('move.startSwap') + '**');
});

test('the recovery guide distinguishes a missing reference from a swap that was never sent', () => {
  const guide = read('docs/TESTING-BRIDGE.md');
  const recovery = guide.slice(guide.indexOf('## Failure and recovery checks'), guide.indexOf('## Manual recovery')).replace(/\s+/g, ' ');
  for (const key of ['move.checkSwap', 'move.neverSent', 'move.retrySwap'] as const) {
    expect.soft(recovery, key).toContain('**' + t(key) + '**');
  }
  expect(recovery).toContain('If you are unsure, do not start again.');
});

test('bridge pre-flight checks use the current route, recipient and issuer labels', () => {
  const guide = read('docs/TESTING-BRIDGE.md');
  const checks = guide.slice(guide.indexOf('## Routes,'), guide.indexOf('## Automated and live validation')).replace(/\s+/g, ' ');
  for (const key of [
    'route.group', 'move.upgradeNote', 'move.sell.moveToo', 'move.sell.swapBack',
    'move.recipientKind', 'move.recipientConnected',
    'move.pastedLabel', 'move.confirmAddressCheck', 'move.confirmEvmAddressCheck',
    'move.blockListLabel', 'move.blockList.notChecked',
  ] as const) {
    expect.soft(checks, key).toContain(t(key, { chain: 'Sepolia' }));
  }
  expect(checks).toContain('hasDailyPayoutCap');
  expect(checks).toContain('00:00 UTC');
});

test.each(['docs/DECISIONS.md', 'docs/MAINTAINER-GUIDE.md'])('%s explains the limits of the preview image pins', (file) => {
  const doc = read(file);
  const section = file.endsWith('DECISIONS.md') ? doc.split(/^289\. /m)[1]?.split(/^\d+\. /m)[0] : doc.split('Share pages and link previews')[1]?.split('---')[0];
  const text = section?.replace(/\s+/g, ' ');
  expect(text).toContain('test/helpers/ogImages.ts');
  expect(text).toContain('test/unit/shareImages.test.ts');
  expect(text).toMatch(/does not read (the )?text from (the )?pixels/i);
  expect(text).toMatch(/compare [^.]{1,80} visually/i);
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

describe('problem reports runbook (DECISIONS 280, issue 200)', () => {
  const doc = () => read('docs/FEEDBACK.md');
  test('it says how it works, which secret to set on each Worker and how, how to test, and what is never sent or logged', () => {
    const t = doc();
    for (const needle of ['/api/feedback', 'FEEDBACK_SLACK_WEBHOOK', 'wrangler secret put FEEDBACK_SLACK_WEBHOOK --env testnet', 'wrangler secret put FEEDBACK_SLACK_WEBHOOK --env mainnet',
      'https://hooks.slack.com/', 'FEEDBACK_LIMIT', 'Retry-After', '204', '400', '413', '429', '503', '[testnet]', 'honeypot', 'verify-live.sh',
      'never sent', 'never logged', 'not_configured', 'slack_http', 'slack_timeout', 'rate_limited']) expect(t, needle).toContain(needle);
    expect(t).not.toMatch(/https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]/);
    expect(t).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  });
  test('the release run sheet sets the secret on both Workers before the first release with the form, and the decision is recorded', () => {
    const r = read('docs/RELEASE.md');
    for (const needle of ['FEEDBACK_SLACK_WEBHOOK', 'docs/FEEDBACK.md', '/api/feedback']) expect(r, needle).toContain(needle);
    expect(read('docs/DECISIONS.md')).toMatch(/^280\. \*\*.*(problem|feedback)/im);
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
  test('DECISIONS is the short form, under 40 KB, and links to the full text, which nobody edits any more', () => {
    const full = 'docs/archive/DECISIONS-FULL-2026-12-24.md';
    expect(existsSync(join(REPO, full))).toBe(true);
    expect(createHash('sha256').update(readFileSync(join(REPO, full))).digest('hex')).toBe('56561c201d90a6bc9f8e24be67d51eae6d6584acb562906110c38ee5ebb31fa7');
    const short = read('docs/DECISIONS.md');
    expect(Buffer.byteLength(short)).toBeLessThan(40_000);
    expect(short).toContain('(archive/DECISIONS-FULL-2026-12-24.md)');
    const nums = [...short.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1)); // every number from 1, once, in order
    expect(nums.length).toBeGreaterThanOrEqual(313);
  });
  test('the short form keeps the limits that matter: deploys, publishing, logs and the runtime floor', () => {
    const short = read('docs/DECISIONS.md'), entry = (n: number) => new RegExp(`^${n}\\. .*$`, 'm').exec(short)![0];
    // The approved workflow is a rule, not a lock: never say that the GitHub path cannot reach mainnet.
    expect(entry(271)).toMatch(/approved GitHub Actions run/); expect(entry(271)).toMatch(/mainnet[^.]*stay manual/); expect(entry(271)).not.toMatch(/only from|cannot/i);
    expect(entry(268)).toContain('Superseded by 278'); expect(entry(270)).toMatch(/^270\. \*\*Mainnet/); expect(entry(270)).toMatch(/testnet/);
    expect(entry(255)).toContain('22.12'); expect(entry(105)).toContain('npm ci');
    expect(entry(309)).toMatch(/withdrawals are never stopped/); expect(entry(249)).not.toMatch(/changed by/);
  });
  test('DECISIONS has entries from 97 once each, in order', () => {
    const nums = [...read('docs/DECISIONS.md').matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1])).filter((n) => n >= 97);
    expect(nums.slice(0, 7)).toEqual([97, 98, 99, 100, 101, 102, 103]);
    // No decision number is held: 278 to 288 have all landed or land with this branch.
    const held = new Set<number>();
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

test('the red commit instructions require an assertion before using a new export', () => {
  const red = read('docs/cto/DEVELOPMENT-PROCESS.md').split('**Red commit:**')[1]?.split('**Green commit:**')[0];
  expect(red).toMatch(/assert .*new export/i);
  expect(red).toContain("expect(typeof imageText).toBe('function')");
});
