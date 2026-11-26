// Runs the existing real-client transaction suite against a candidate capture in memory.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [spec, capture, ...extra] = process.argv.slice(2);
if ((spec !== '393' && spec !== '394') || !capture || extra.length) {
  console.error('Usage: npm run test:runtime-fixture -- <393|394> <capture.json>');
  process.exit(1);
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const path = resolve(capture);
console.log(`Running the Polkadex transaction matrix for spec ${spec} with ${path}`);
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/e2eSupport/fakeNode.test.ts'], {
  cwd: root, stdio: 'inherit',
  env: { ...process.env, POLKAPOOL_MATRIX_SPEC: spec, POLKAPOOL_MATRIX_CAPTURE: path },
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
