// #102. Exercise the manual read-only diagnostic without any RPC or credentials.
import { expect, test } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkflow, runStep } from '../helpers/workflowYaml.ts';

const path = '.github/workflows/diagnose-bridge.yml';

test('only a manual run on main can check the configured contracts, without keys or write access', () => {
  const workflow = readWorkflow(path);
  expect(workflow.on).toEqual({ workflow_dispatch: null });
  expect(workflow.permissions).toEqual({ contents: 'read' });
  expect(Object.keys(workflow.jobs)).toEqual(['diagnose']);
  const job = workflow.jobs.diagnose!;
  expect(job.if).toBe("github.ref == 'refs/heads/main'");
  expect(job.permissions).toBeUndefined();
  expect(job.environment).toBeUndefined();
  expect(job.steps).toHaveLength(4);
  const [checkout, node, install, check] = job.steps;
  expect(checkout!.uses).toMatch(/^actions\/checkout@[0-9a-f]{40}$/);
  expect(checkout!.with).toEqual({ 'persist-credentials': false });
  expect(node!.uses).toMatch(/^actions\/setup-node@[0-9a-f]{40}$/);
  expect(node!.with?.['node-version']).toBe('>=22.12.0 <23');
  expect(install!.run).toBe('npm ci --ignore-scripts --no-audit --no-fund');
  expect(check!.run).toContain('npm run diagnose:bridge');
  expect(readFileSync(path, 'utf8')).not.toMatch(/secrets\.|github\.token|write|VITE_|continue-on-error|pull_request|schedule:|deploy|publish/);
});

test.each([0, 1, 2])('preserves diagnostic exit code %i and omits collector addresses from hosted logs', code => {
  const cwd = mkdtempSync(join(tmpdir(), 'read-bridge-'));
  try {
    writeFileSync(join(cwd, 'npm'), [
      '#!/bin/sh', 'test "$*" = "run diagnose:bridge" || exit 99',
      'echo "Runtime: 394"', 'echo "Sepolia chain ID: 11155111"',
      'echo \'  "polkadexCollector": "fixture-account",\'',
      'echo \'  "sepoliaCollector": "fixture-wallet",\' >&2',
      'echo \'  "polkadexFee": "1000000",\'',
      'echo \'  "sepoliaFee": "1000000",\'',
      'echo "PDEX: registration and fee checks passed."',
      'if [ "$RESULT" = 0 ]; then echo "USDT: registration and fee checks passed."; else echo "USDT: NOT READY" >&2; fi',
      'exit "$RESULT"',
    ].join('\n'), { mode: 0o755 });
    const result = runStep(readWorkflow(path).jobs.diagnose!.steps[3]!, {
      cwd, env: { PATH: cwd + ':/usr/bin:/bin', RESULT: String(code) },
    });
    expect(result.code).toBe(code);
    expect(result.out).not.toMatch(/Collector|fixture-account|fixture-wallet/);
    for (const value of ['Runtime: 394', 'Sepolia chain ID: 11155111', 'polkadexFee', 'sepoliaFee',
      'PDEX: registration', code ? 'USDT: NOT READY' : 'USDT: registration']) expect(result.out).toContain(value);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('report the configured chain ID only after the live identity check succeeds', () => {
  const diagnostic = readFileSync('scripts/spikes/check-bridge.mjs', 'utf8');
  expect(diagnostic).toMatch(/await evm\.identity\(\);\s+console\.log\(`Sepolia chain ID: \$\{bridge\.chainId\}`\);/);
});
