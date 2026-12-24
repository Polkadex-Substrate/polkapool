// docs/RELEASE.md after audit REL-4 and REL-7 (CEO decisions 2026-11-17):
// one deploy token per network, a separate KV-only status publisher token,
// the status file in KV published by status-publish.sh, the one-time KV
// migration, and the rollback rule. Every command block stays zsh-safe.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const doc = readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
const section = (start: string, end: string) => {
  const a = doc.indexOf(start), b = doc.indexOf(end, a + 1);
  expect(a, start).toBeGreaterThanOrEqual(0); expect(b, end).toBeGreaterThan(a);
  return doc.slice(a, b);
};

describe('docs/RELEASE.md: tokens (audit REL-4)', () => {
  test('section 1 makes three kinds of token per network with the minimum permissions, each Worker by name', () => {
    const s = section('## 1. Cloudflare API tokens', '## 1b.');
    for (const needle of ['polkapool-deploy-testnet', 'polkapool-deploy-mainnet', 'polkapool-status-testnet', 'polkapool-status-mainnet', 'TOKEN_FROM_KEYCHAIN=1',
      'polkapool-testnet', 'polkapool-mainnet', 'Workers Scripts, Edit', 'Workers Routes, Edit', 'Workers KV Storage, Edit']) expect(s, needle).toContain(needle);
  });
  test('the token is never exported into the shell: no export line, no direnv recipe that loads it', () => {
    expect(doc).not.toMatch(/export CLOUDFLARE_API_TOKEN/);
    expect(doc).not.toMatch(/read -rs CLOUDFLARE_API_TOKEN\b/);
    expect(doc).not.toMatch(/^export CLOUDFLARE_[A-Z_]*TOKEN/m);
  });
  test('the deploy and publish lines carry no token: the scripts ask for it (review S3 M2)', () => {
    expect(doc).toContain('CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/deploy-cloudflare.sh testnet');
    expect(doc).toContain('CLOUDFLARE_ACCOUNT_ID=paste-your-account-id-here bash scripts/release/status-publish.sh testnet ~/polkapool-status.json');
    expect(doc).not.toMatch(/CLOUDFLARE_(API|STATUS)_TOKEN_(TESTNET|MAINNET)=/);
    expect(doc).not.toMatch(/TOKEN[A-Z_]*="\$T" bash scripts\/release/);
  });
});

describe('docs/RELEASE.md: the status file in KV (audit REL-7)', () => {
  test('section 1b is the one-time migration: two namespaces, their ids in wrangler.jsonc, the first publish before the first KV deploy', () => {
    const s = section('## 1b.', '## 2.');
    for (const needle of ['polkapool-status-testnet', 'polkapool-status-mainnet', 'wrangler.jsonc', 'FIRST_PUBLISH=1', 'status-publish.sh', 'deploy-cloudflare.sh']) expect(s, needle).toContain(needle);
    // Both namespaces exist and both ids are committed (mainnet Worker setup, 2026-12-16): no placeholder is left to fill.
    expect(s).not.toContain('FILL_MAINNET_STATUS_KV_ID');
    expect(s.indexOf('FIRST_PUBLISH=1')).toBeLessThan(s.lastIndexOf('deploy-cloudflare.sh'));
  });
  test('no deploy carries a status file any more', () => {
    expect(doc).not.toMatch(/STATUS_FILE=|NO_STATUS=1/);
  });
  test('section 7 switches with status-publish.sh only, and says the code is not touched', () => {
    const s = section('## 7.', '## 8.');
    expect(s).toContain('status-publish.sh');
    expect(s).toMatch(/no build|never deploys/);
  });
  test('section 8: a rollback never changes the status, and never goes back to a version from before the KV change', () => {
    const s = section('## 8.', '## 9.');
    expect(s).toMatch(/does not change the status/);
    expect(s).toMatch(/before the status moved to KV/);
  });
});

describe('docs/RELEASE.md: deploy testnet from GitHub (CEO decision 2026-12-06)', () => {
  test('section 5b gives the one-time setup, how to run and approve, and what stays manual', () => {
    const s = section('## 5b. Deploy testnet from GitHub', '## 6.');
    for (const needle of ['Settings, Environments', '`testnet`', 'Required reviewers', 'Deployment branches', '`main`', 'CLOUDFLARE_API_TOKEN_TESTNET', 'CLOUDFLARE_ACCOUNT_ID',
      'Workers Scripts, Edit', 'Run workflow', 'Review deployments', 'Approve and deploy', '.github/workflows/deploy-testnet.yml', 'status-publish.sh', 'mainnet', 'tag-release.sh']) expect(s, needle).toContain(needle);
  });
  test('the opening no longer says tokens are never written to a file without naming the GitHub exception', () => {
    expect(doc).not.toMatch(/Tokens are never written to a file\.\n/);
  });
  // Second review of 2026-12-06 (cto-team/swap/REVIEW-GH-DEPLOY-2026-12-06.md).
  const s5b = () => section('## 5b. Deploy testnet from GitHub', '## 6.').replace(/\s+/g, ' ');
  const d271 = () => {
    const d = readFileSync(join(REPO, 'docs/archive/DECISIONS-FULL-2026-12-24.md'), 'utf8'); // the full text; docs/DECISIONS.md is the short form
    const a = d.indexOf('\n271. **');
    expect(a).toBeGreaterThan(0);
    return d.slice(a, d.indexOf('\n\n', a + 1) < 0 ? undefined : d.indexOf('\n\n', a + 1)).replace(/\s+/g, ' ');
  };
  test('H1: neither 5b nor DECISIONS 271 claims the file handling protects the token from code in the job; both say what runs where the token is', () => {
    for (const [name, t] of [['5b', s5b()], ['271', d271()]] as const) {
      expect(t, name).not.toMatch(/only wrangler gets the token|in the script's memory only|never in the environment of the deploy script or of what it starts/);
      for (const needle of ['sudo', 'memory', '--upload-only', 'install-deploy-tools.sh', 'verify']) expect(t, `${name}: ${needle}`).toContain(needle);
    }
    expect(s5b()).toMatch(/Of third-party packages, wrangler and its locked dependencies are the only code that runs where the token is/);
    expect(s5b()).toContain('builds nothing and runs no test or guard');
  });
  test('H2: the GitHub token can also deploy the mainnet Worker; the minimal permission set, the 30-day end, Zone only if the first run asks, and the separate mainnet account (Sprint 10)', () => {
    for (const t of [s5b(), d271()]) {
      expect(t).toMatch(/can also deploy the mainnet Worker|the mainnet Worker `polkapool-mainnet` \(swap\.polkadex\.ee\) included/);
      expect(t).toMatch(/30-day|30 days/);
      for (const needle of ['Sprint 10', 'separate']) expect(t, needle).toContain(needle);
    }
    expect(s5b()).toMatch(/with Account, Workers Scripts, Edit, for the Polkadex account only, and nothing else: no Zone permission/);
    expect(s5b()).toMatch(/add Zone, Workers Routes, Edit for the `polkadex\.ee` zone only/);
    expect(s5b()).toContain('End date: 30 days');
  });
  test('M2 and L2: main is protected by a ruleset with Code Owners, the deploy job checks its own workflow file, and an approval deploys only that run\'s commit', () => {
    const t = s5b();
    for (const needle of ['Rulesets', 'Restrict deletions', 'Block force pushes', 'Require a pull request before merging', 'Require review from Code Owners', 'Require status checks to pass', '`ci-ok`', '`scripts/ci/`', '.github/CODEOWNERS', '@Polkadex-Substrate/polkapool-release', 'organisation secret', 'GITHUB_WORKFLOW_REF', 'Approvals belong to one run', 'reject or cancel a waiting run', '3 days']) expect(t, needle).toContain(needle);
  });
  test('the download-artifact pin, made without GitHub access, is checked on the Mac before the first run', () => {
    const wf = readFileSync(join(REPO, '.github/workflows/deploy-testnet.yml'), 'utf8');
    const sha = /actions\/download-artifact@([0-9a-f]{40}) # (v[0-9.]+)/.exec(wf);
    expect(sha).not.toBeNull();
    expect(s5b()).toContain(`git ls-remote https://github.com/actions/download-artifact 'refs/tags/${sha![2]}'`);
    expect(s5b()).toContain(sha![1]);
  });
});

describe('docs/RELEASE.md: command blocks are safe to paste into zsh', () => {
  test('no line in a fenced block is a # comment', () => {
    const blocks = doc.split('```').filter((_, i) => i % 2 === 1);
    expect(blocks.length).toBeGreaterThan(10);
    for (const b of blocks) for (const l of b.split('\n')) expect(l, l).not.toMatch(/^\s*#/);
  });
});
