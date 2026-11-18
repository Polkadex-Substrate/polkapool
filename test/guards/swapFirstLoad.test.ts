// PRD FR-W2 / LLD 9.6: Ethereum wallet and bridge code loads only on the Move
// and route screens. The guard reads the entry graph of the built app
// (index.html script and modulepreload tags, then every STATIC import between
// chunks; a dynamic import() is a separate chunk loaded later) and fails if
// any chunk in it holds Ethereum code. It is proved failing on a planted
// static import, in fixtures and in a copy of the real build.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-sfl-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}
function guard(root: string) {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards/swap-first-load.sh')], { encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

const html = (extraHead = '') => `<!doctype html><html><head>${extraHead}<script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>`;
// What the Ethereum side of the app contains after minification: string literals survive.
const ETH_CODE = 'const a="eip6963:announceProvider",b="eip6963:requestProvider",c="wallet_switchEthereumChain",d="wallet_addEthereumChain",e="eth_estimateGas",f="eth_sendTransaction",g="eth_getTransactionReceipt",h="eth_getBlockByNumber",i="eth_requestAccounts",j="isBlackListed";export{a as A};';
const SWAP_CODE = 'const swap="state_call";export{swap as s};';
const files = (entry: string, extra: Record<string, string> = {}, head = '') => ({
  'dist/index.html': html(head),
  'dist/assets/index-abc.js': entry,
  'dist/assets/BridgeSwap-xyz.js': ETH_CODE,
  ...extra,
});
const LAZY = `${SWAP_CODE}const load=()=>import("./BridgeSwap-xyz.js");export{load as l};`;

describe('swap-first-load guard', () => {
  test('passes when Ethereum code is only behind a dynamic import, and lists the first-load chunks it read', () => {
    const r = guard(tree(files(LAZY, { 'dist/assets/vendor-111.js': 'export const v=1;' })));
    expect(r.out).toMatch(/OK   swap-first-load/);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/first load chunk: assets\/index-abc\.js \(\d+ bytes\)/);
    expect(r.out).not.toMatch(/first load chunk: assets\/BridgeSwap-xyz\.js/);
  });
  test('FAILS on a planted static import of the Ethereum chunk, naming the chunk, the path and the code found', () => {
    const r = guard(tree(files(`import"./BridgeSwap-xyz.js";${LAZY}`)));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL swap-first-load: assets\/BridgeSwap-xyz\.js is in the Swap first load \(index\.html -> assets\/index-abc\.js -> assets\/BridgeSwap-xyz\.js\) and holds "eip6963:announceProvider" \(src\/wallets\/eip6963\.ts\)/);
    expect(r.out).toMatch(/holds "eth_estimateGas" \(src\/bridge\/evm\.ts\)/);
    expect(r.out).toMatch(/Ethereum wallet and bridge code must load only on the Move and route screens/);
  });
  test('FAILS through a chain of static re-exports and named imports', () => {
    const r = guard(tree(files('import{m as mm}from"./mid-222.js";export{mm};', {
      'dist/assets/mid-222.js': 'export{A as m}from"./BridgeSwap-xyz.js";',
    })));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/assets\/BridgeSwap-xyz\.js is in the Swap first load \(index\.html -> assets\/index-abc\.js -> assets\/mid-222\.js -> assets\/BridgeSwap-xyz\.js\)/);
  });
  test.each(['export*from"./BridgeSwap-xyz.js";', 'import*as e from"./BridgeSwap-xyz.js";export{e};', "import a,{A as b}from'./BridgeSwap-xyz.js';export{a,b};"])('FAILS on the other static forms minified code uses: %s', (stmt) => {
    const r = guard(tree(files(`${stmt}${LAZY}`)));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/assets\/BridgeSwap-xyz\.js is in the Swap first load/);
  });
  test('FAILS when index.html preloads the chunk, and when the entry chunk itself holds the code', () => {
    const pre = guard(tree(files(LAZY, {}, '<link rel="modulepreload" crossorigin href="./assets/BridgeSwap-xyz.js">')));
    expect(pre.code).toBe(1);
    expect(pre.out).toMatch(/assets\/BridgeSwap-xyz\.js is in the Swap first load \(index\.html -> assets\/BridgeSwap-xyz\.js\)/);
    const inline = guard(tree(files(`${LAZY}${ETH_CODE}`)));
    expect(inline.code).toBe(1);
    expect(inline.out).toMatch(/assets\/index-abc\.js is in the Swap first load \(index\.html -> assets\/index-abc\.js\) and holds "eth_requestAccounts"/);
  });
  test('FAILS on viem-style library code in the first load', () => {
    const r = guard(tree(files(`${LAZY}throw new Error("viem@2.21.0");`)));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/assets\/index-abc\.js is in the Swap first load .* holds "viem@" \(viem, an EVM library\)/);
  });
  test('FAILS rather than passing blind when no chunk anywhere holds the Ethereum code (the marker list is stale)', () => {
    const r = guard(tree({ 'dist/index.html': html(), 'dist/assets/index-abc.js': SWAP_CODE }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL swap-first-load: no chunk in dist holds "eip6963:announceProvider"/);
    expect(r.out).toMatch(/the guard would pass without looking/);
  });
  test('FAILS when index.html names a script that is not there, and when there is no entry script at all', () => {
    const gone = guard(tree({ 'dist/index.html': html(), 'dist/assets/BridgeSwap-xyz.js': ETH_CODE }));
    expect(gone.code).toBe(1);
    expect(gone.out).toMatch(/FAIL swap-first-load: assets\/index-abc\.js is named by index\.html but is missing/);
    const none = guard(tree({ 'dist/index.html': '<!doctype html><p>x</p>' }));
    expect(none.code).toBe(1);
    expect(none.out).toMatch(/FAIL swap-first-load: dist\/index\.html names no entry script/);
  });
  test('FAILS (never skips) when dist is missing', () => {
    const r = guard(tree({ 'x': '1' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/dist\/index\.html not found/);
  });
  test('is part of npm run guards', () => {
    expect(spawnSync('bash', [join(REPO, 'scripts/guards/run-all.sh'), '--list'], { encoding: 'utf8' }).stdout.split('\n')).toContain('swap-first-load');
  });
});

describe('swap-first-load on the real build', () => {
  // A real production build in a temp dir, as the other guard tests do.
  function build(): string {
    const root = mkdtempSync(join(tmpdir(), 'polkapool-sflreal-'));
    made.push(root);
    const dist = join(root, 'dist');
    const env = { ...process.env, NODE_ENV: 'production' };
    const b = spawnSync('node', [join(REPO, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'production', '--outDir', dist, '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', env });
    expect(b.status, b.stdout + b.stderr).toBe(0);
    return root;
  }
  const real = build();
  test('the real Swap first load holds no Ethereum wallet or bridge code, and the Ethereum chunk exists and is loaded later', () => {
    const r = guard(real);
    expect(r.out).toMatch(/OK   swap-first-load/);
    expect(r.code).toBe(0);
    const chunks = readdirSync(join(real, 'dist/assets')).filter((f) => f.endsWith('.js'));
    const eth = chunks.filter((f) => readFileSync(join(real, 'dist/assets', f), 'utf8').includes('eip6963:announceProvider'));
    expect(eth).toHaveLength(1);
    expect(r.out).not.toContain(`first load chunk: assets/${eth[0]}`);
  }, 60_000);
  test('a static import of that chunk planted at the top of the real entry chunk FAILS the guard', () => {
    const copy = mkdtempSync(join(tmpdir(), 'polkapool-sflplant-'));
    made.push(copy);
    cpSync(join(real, 'dist'), join(copy, 'dist'), { recursive: true });
    const chunks = readdirSync(join(copy, 'dist/assets')).filter((f) => f.endsWith('.js'));
    const eth = chunks.find((f) => readFileSync(join(copy, 'dist/assets', f), 'utf8').includes('eip6963:announceProvider'))!;
    const entry = /src="\.\/(assets\/[^"]+\.js)"/.exec(readFileSync(join(copy, 'dist/index.html'), 'utf8'))![1]!;
    writeFileSync(join(copy, 'dist', entry), `import"./${eth}";${readFileSync(join(copy, 'dist', entry), 'utf8')}`);
    const r = guard(copy);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`FAIL swap-first-load: assets/${eth.replace('.', '\\.')} is in the Swap first load \\(index\\.html -> ${entry.replace('.', '\\.')} -> assets/${eth.replace('.', '\\.')}\\) and holds "eip6963:announceProvider"`));
  });
});

describe('the Swap first load holds no secondary screens or transaction-sending code (NFR-16)', () => {
  // The chain session, the submit path and the Polkadex bridge chain are only
  // useful once @polkadot/api has loaded, so they load with it. Literals that
  // only those modules (or the library) hold, as the guard above reads them.
  const LATER: ReadonlyArray<readonly [string, string]> = [
    ['pool-title', 'src/features/pool/PoolPage.tsx'],
    ['activity-title', 'src/features/activity/ActivityPage.tsx'],
    ['status-title', 'src/features/status/StatusPage.tsx'],
    ['help-title', 'src/features/help/HelpPage.tsx'],
    ['pool minimum liquidity could not be read from the chain', 'src/chain/swapSession.ts'],
    ['[polkapool] not signing', 'src/chain/submit.ts'],
    [':child_storage:default:ISMPv2', 'src/bridge/polkadex.ts'],
    ['CheckMetadataHash', '@polkadot/types signed-extension table'],
    ['treating them as no-effect', '@polkadot/types registry'],
  ];
  test('none of it is in a first-load chunk of the real build, and each marker is in some later chunk', () => {
    const root = mkdtempSync(join(tmpdir(), 'polkapool-sfllater-'));
    made.push(root);
    const b = spawnSync('node', [join(REPO, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'production', '--outDir', join(root, 'dist'), '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' } });
    expect(b.status, b.stdout + b.stderr).toBe(0);
    const r = guard(root);
    expect(r.code).toBe(0);
    const first = [...r.out.matchAll(/first load chunk: (assets\/\S+\.js)/g)].map((m) => m[1]!);
    expect(first.length).toBeGreaterThan(0);
    const all = readdirSync(join(root, 'dist/assets')).filter((f) => f.endsWith('.js')).map((f) => `assets/${f}`);
    const text = (rel: string) => readFileSync(join(root, 'dist', rel), 'utf8');
    for (const [marker, where] of LATER) {
      expect(all.filter((f) => text(f).includes(marker)).length, `${marker} (${where}) is in no chunk: stale marker`).toBeGreaterThan(0);
      expect(first.filter((f) => text(f).includes(marker)), `${marker} (${where}) is in the Swap first load`).toEqual([]);
    }
  }, 60_000);
});
