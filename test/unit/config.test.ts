import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { MAINNET, NETWORKS, TESTNET, getNetwork, moveAssetId, parseNetworkId, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { isKeyedUrl, requiredNulls, validateConfig, validateNetwork } from '../../src/config/validate.ts';
import { DEFAULT_LIMITS, impactLevel, isAllowedProtection } from '../../src/config/limits.ts';
import { MAINNET_FLAGS, TESTNET_FLAGS } from '../../src/config/flags.ts';
import { CONTRACTS } from '../../src/config/contracts.ts';
import { buildCsp, connectProblems, connectSources } from '../../src/config/csp.ts';
import { address } from '../../src/bridge/abi.ts';

const hx = (v: string) => v as `0x${string}`;
const withChanges = (o: Partial<PolkadexNetworkConfig>): PolkadexNetworkConfig => ({ ...TESTNET, ...o });

describe('testnet values (testnet note, 2026-10-28)', () => {
  test('chain constants', () => {
    expect(TESTNET.genesisHash).toBe('0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880');
    expect(TESTNET.rpc.endpoints).toEqual(['wss://polkadex-testnet.polkadex.ee']);
    expect(TESTNET.minSpecVersion).toBe(393);
    expect(TESTNET.ss58Prefix).toBe(88);
    expect(TESTNET.assets.PDEX).toMatchObject({ kind: 'Native', decimals: 12, minBalance: 1_000_000_000_000n });
    expect(TESTNET.assets.USDT).toMatchObject({ kind: { WithId: '777001' }, assetsPalletId: '777001', decimals: 6, minBalance: 1n, mustBeSufficient: true });
    expect(TESTNET.pool).toEqual({ lpTokenId: '256008', account: 'esnsVFAzp6U56mhTB6T9dQxYrkQyC8k9ajSpuXDdZWBRf6xs3' });
  });
  test('the Sepolia host is the one both Sepolia token contracts name, in its EIP-55 checksum form (issue 102)', () => {
    // Both token contracts answered host() 0x9aa003594d59c62ee17a73a569fd7b1dbdbd71e1 on 2026-12-09 (Sepolia block
    // 12303290), as set when they were configured on 2026-10-21. It is Hyperbridge's own Sepolia host since
    // polytope-labs/hyperbridge@57982b9 (2026-06-30). The route check refuses a token that names another host, and the
    // delivery check reads requestReceipts from this one.
    expect(TESTNET.bridge!.host).toBe('0x9AA003594d59C62EE17A73A569Fd7B1DbdBd71E1');
    expect(address(TESTNET.bridge!.host)).toBe('0x9aa003594d59c62ee17a73a569fd7b1dbdbd71e1');
  });
  test('testnet validates with its configured status key set', () => {
    expect(validateConfig(TESTNET)).toEqual([]);
    expect(requiredNulls(TESTNET)).toEqual([]);
    expect(requiredNulls({ ...TESTNET, status: { ...TESTNET.status, publicKeys: [hx('0x' + '11'.repeat(32)), hx('0x' + '22'.repeat(32)), hx('0x' + '33'.repeat(32))] } })).toEqual([]);
    expect(validateNetwork(TESTNET)).toEqual({ ok: true, problems: [] });
  });
  test('unkeyed testnet permits startup, but still rejects other missing required values', () => {
    const unkeyed = { ...TESTNET, status: { ...TESTNET.status, publicKeys: null } };
    expect(requiredNulls(unkeyed)).toEqual(['status.publicKeys']);
    expect(validateNetwork(unkeyed)).toEqual({ ok: true, problems: [] });
    expect(validateNetwork({ ...unkeyed, genesisHash: null })).toEqual({
      ok: false, problems: ['required value is null: genesisHash'],
    });
  });
});

describe('mainnet fails closed while values are null', () => {
  test('shape is valid, but the startup gate refuses', () => {
    expect(validateConfig(MAINNET)).toEqual([]);
    const v = validateNetwork(MAINNET);
    expect(v.ok).toBe(false);
    expect(v.problems).toEqual([
      'required value is null: assets.USDT',
      'required value is null: pool.lpTokenId',
      'required value is null: status.publicKeys',
      'required value is null: rpc.crossCheck or limits.singleSourceSwapCapUsdt',
    ]);
    expect(MAINNET.rpc.endpoints).toEqual(['wss://rpc.polkadex.ee']);
  });
  test('mainnet stays off; testnet moves and staged routes have separate approvals', () => {
    // The one-approval sell rests on the release 394 fee interface; no network turns it on by default (M9 review M1).
    expect(Object.entries(MAINNET_FLAGS).filter(([, v]) => v === true).map(([k]) => k)).toEqual([]);
    expect(TESTNET_FLAGS).toMatchObject({ swap: true, pool: true, moveIn: true, moveOut: true, routeBuy: true, routeSell: true, testnetBanner: true, sellAsOneApproval: false });
  });
  test('only the Sepolia host is pinned; token routes are checked against chain registration', () => {
    expect(CONTRACTS).toEqual([{ name: 'Sepolia ISMP host', chainId: 11155111, address: TESTNET.bridge!.host }]);
  });
});

// Test gap 7. Each mainnet value is null until it is filled in, and must then equal what the
// mainnet capture read from the chain (scripts/spikes/mainnet-smoke.mjs --write). A value the
// capture cannot know yet (a pool or a USDT asset created after it was taken) fails here, loudly,
// until the capture is taken again. The status keys are no chain fact: they must come from the mainnet ceremony.
describe('mainnet values pinned from the chain', () => {
  const chain = JSON.parse(readFileSync(new URL('../fixtures/metadata-mainnet-394.json', import.meta.url), 'utf8')) as {
    genesisHash: string; specVersion: number; pools: Array<{ pair: string[]; lpToken: string }>;
    assets: Array<{ id: string; decimals: number | null; minBalance: string; isSufficient: boolean; status: string }>;
  };
  const retake = 'is not in the mainnet capture; take it again with scripts/spikes/mainnet-smoke.mjs --write';
  const usdt = MAINNET.assets.USDT;
  const onChain = usdt === null ? undefined : chain.assets.find((a) => a.id === usdt.assetsPalletId);
  test('mainnet genesis hash is pinned: read from wss://rpc.polkadex.ee on 2026-12-16 (chain "Polkadex Main Network", spec 394)', () => {
    expect(MAINNET.genesisHash).toBe('0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c');
    expect(String(MAINNET.genesisHash)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(MAINNET.genesisHash).toBe(chain.genesisHash);
    expect(MAINNET.genesisHash).not.toBe(TESTNET.genesisHash);
    expect(requiredNulls(MAINNET)).not.toContain('genesisHash');
  });
  test('mainnet: genesis, minimum spec, USDT id, decimals, minimum and sufficient, share token, and a cross-check endpoint or a cap are pinned from chain', () => {
    expect([null, chain.genesisHash]).toContain(MAINNET.genesisHash);
    // At least 394, the first mainnet runtime with Ismp and HyperFungibleToken, and at most the one captured.
    if (MAINNET.minSpecVersion !== null) expect(MAINNET.minSpecVersion >= 394 && MAINNET.minSpecVersion <= chain.specVersion, `minSpecVersion ${MAINNET.minSpecVersion}`).toBe(true);
    if (usdt !== null) {
      expect(onChain, `USDT asset ${String(usdt.assetsPalletId)} ${retake}`).toBeDefined();
      expect(usdt.kind).toEqual({ WithId: usdt.assetsPalletId });
      expect({ decimals: usdt.decimals, minBalance: String(usdt.minBalance), status: 'Live' }).toEqual({ decimals: onChain!.decimals, minBalance: onChain!.minBalance, status: onChain!.status });
    }
    if (MAINNET.pool.lpTokenId !== null) {
      const pool = chain.pools.find((p) => p.pair[0] === 'Native' && p.pair[1] === usdt?.assetsPalletId);
      expect(pool, `the PDEX and USDT pool ${retake}`).toBeDefined();
      expect(MAINNET.pool.lpTokenId).toBe(pool!.lpToken);
    }
    expect(MAINNET.rpc.crossCheck.length > 0 || MAINNET.limits.singleSourceSwapCapUsdt !== null || requiredNulls(MAINNET).includes('rpc.crossCheck or limits.singleSourceSwapCapUsdt')).toBe(true);
    for (const url of MAINNET.rpc.crossCheck) expect(MAINNET.rpc.endpoints, `${url} must be another server`).not.toContain(url);
    if (MAINNET.limits.singleSourceSwapCapUsdt !== null) expect(MAINNET.limits.singleSourceSwapCapUsdt > 0n).toBe(true);
    // The status keys come from the mainnet ceremony: three distinct keys, none of them a testnet key.
    const keys = MAINNET.status.publicKeys, testnetKeys: readonly string[] = TESTNET.status.publicKeys ?? [];
    if (keys !== null) expect(new Set(keys).size === 3 && !keys.some((k) => testnetKeys.includes(k)), 'mainnet status keys').toBe(true);
  });
  test('the runtime floor is the version mainnet runs, with the bridge pallets in it (#110)', () => {
    expect(MAINNET.minSpecVersion).toBe(394);
    // A config without one is still refused.
    expect(requiredNulls({ ...MAINNET, minSpecVersion: null })).toEqual(['minSpecVersion', ...requiredNulls(MAINNET)]);
    expect(validateNetwork({ ...TESTNET, minSpecVersion: null })).toEqual({ ok: false, problems: ['required value is null: minSpecVersion'] });
  });
  test('mainnet USDT must be sufficient', () => {
    if (usdt === null) { expect(requiredNulls(MAINNET)).toContain('assets.USDT'); return; }
    expect(usdt.mustBeSufficient).toBe(true);
    expect(onChain?.isSufficient, `USDT asset ${String(usdt.assetsPalletId)} must be sufficient on chain`).toBe(true);
  });
});

describe('single-source swap cap at build and startup (#110)', () => {
  // Supply the unrelated required fields from fixtures so they cannot mask a cap failure.
  const network = (cap: unknown): PolkadexNetworkConfig => ({
    ...MAINNET, minSpecVersion: 394, assets: TESTNET.assets, pool: TESTNET.pool, status: TESTNET.status,
    rpc: { ...MAINNET.rpc, crossCheck: [], userSelectable: [] },
    limits: { ...MAINNET.limits, singleSourceSwapCapUsdt: cap as bigint | null },
  });
  test.each([0n, -1n, 1n << 128n, 1, '1', undefined])('rejects an invalid cap (%o)', (cap) => {
    const problem = 'limits.singleSourceSwapCapUsdt must be null or a positive u128';
    expect(validateConfig(network(cap))).toEqual([problem]);
    expect(validateNetwork(network(cap))).toEqual({ ok: false, problems: [problem] });
  });
  test.each([1n, (1n << 128n) - 1n])('accepts a positive u128 boundary (%s)', (cap) => {
    expect(validateConfig(network(cap))).toEqual([]);
    expect(validateNetwork(network(cap))).toEqual({ ok: true, problems: [] });
  });
  test('an unset cap is valid in the source but blocks single-source mainnet startup', () => {
    expect(validateConfig(network(null))).toEqual([]);
    expect(validateNetwork(network(null))).toEqual({
      ok: false, problems: ['required value is null: rpc.crossCheck or limits.singleSourceSwapCapUsdt'],
    });
  });
});

// Bad URLs are split with + so the keyed-url guard, which scans this file
// too, does not see a literal keyed URL in the repo.
describe('validateConfig catches bad values', () => {
  test.each([
    ['rpcUrl', 'not-url', 'not a URL'], ['rpcUrl', 'http://rpc.example', 'public HTTPS'], ['rpcUrl', 'https://u:p@rpc.example', 'public HTTPS'], // keyed-url: fixture
    ['rpcUrl', 'https://rpc.example?' + 'apikey=secret', 'public HTTPS'], ['rpcUrl', 'https://polkadex.api.onfinality' + '.io/public-ws', 'public HTTPS'],
    ['chainId', 0, 'out of range'], ['chainId', 0x100000000, 'out of range'], ['chainId', 1.5, 'out of range'], ['chainId', 1, 'Sepolia'],
    ['host', 'bad', 'host invalid'], ['host', `0x${'00'.repeat(20)}`, 'host invalid'], ['stateMachine', 'bad', 'peer invalid'], ['palletId', '0x00', 'peer invalid'],
    ['timeoutSeconds', 1.5, 'out of range'], ['timeoutSeconds', 3599, 'out of range'], ['timeoutSeconds', 86401, 'out of range'],
    ['relayerFee', -1n, 'out of range'], ['relayerFee', 1n << 128n, 'out of range'],
    ['nativeAssetId', 'x', 'nativeAssetId'], ['nativeCurrency', { name: 'Ether', symbol: ' ', decimals: 18 }, 'nativeCurrency invalid'],
    ['nativeCurrency', { name: '', symbol: 'ETH', decimals: 18 }, 'nativeCurrency invalid'], ['nativeCurrency', { name: 'Ether', symbol: 'ETH', decimals: 1.5 }, 'nativeCurrency invalid'],
    ['nativeCurrency', { name: 'Ether', symbol: 'ETH', decimals: -1 }, 'nativeCurrency invalid'], ['nativeCurrency', { name: 'Ether', symbol: 'ETH', decimals: 31 }, 'nativeCurrency invalid'],
    ['tokens', { PDEX: 'bad', USDT: `0x${'12'.repeat(20)}` }, 'tokens invalid'], ['tokens', { PDEX: `0x${'12'.repeat(20)}`, USDT: `0x${'00'.repeat(20)}` }, 'tokens invalid'],
    ['tokens', { PDEX: `0x${'12'.repeat(21)}`, USDT: `0x${'34'.repeat(20)}` }, 'tokens invalid'], ['tokens', { PDEX: `0x${'ab'.repeat(20)}`, USDT: `0x${'AB'.repeat(20)}` }, 'tokens invalid'],
  ] as const)('bridge configuration rejects invalid %s', (field, value, issue) => {
    expect(validateConfig({ ...TESTNET, bridge: { ...TESTNET.bridge!, [field]: value } }).join(';')).toContain(issue);
  });
  test('bridge flags require configuration, mainnet cannot use testnet routes, and every preset respects the cap', () => {
    expect(validateConfig({ ...TESTNET, bridge: null })).toContain('bridge configuration missing');
    expect(validateConfig({ ...TESTNET, isTestnet: false })).toContain('only Sepolia testnet routes are configured');
    expect(validateConfig({ ...TESTNET, limits: { ...TESTNET.limits, protectionPresetsBps: [50, 600] } })).toContain('a protection preset exceeds the cap');
    const rpc = { endpoints: TESTNET.rpc.endpoints, crossCheck: ['wss://second.example'], userSelectable: ['wss://second.example'] };
    expect(validateConfig({ ...TESTNET, rpc })).toEqual([]);
    expect(requiredNulls({ ...MAINNET, rpc })).not.toContain('rpc.crossCheck or limits.singleSourceSwapCapUsdt');
  });
  test.each<[string, Partial<PolkadexNetworkConfig>, RegExp]>([
    ['keyed RPC', { rpc: { endpoints: ['wss://lb.drpc' + '.org/ogws?network=x&dkey=abcdefabcdefabcdefabcdefabcdefab'], crossCheck: [], userSelectable: [] } }, /keyed URL/],
    ['token query', { rpc: { endpoints: ['wss://node.example/ws?' + 'apikey=1'], crossCheck: [], userSelectable: [] } }, /keyed URL/],
    ['dead vendor', { rpc: { endpoints: ['wss://polkadex.api.onfinality' + '.io/public-ws'], crossCheck: [], userSelectable: [] } }, /dead vendor/],
    ['http RPC', { rpc: { endpoints: ['https://x.example'], crossCheck: [], userSelectable: [] } }, /wss/],
    ['credentials', { rpc: { endpoints: ['wss://u:p@x.example'], crossCheck: [], userSelectable: [] } }, /credentials/], // keyed-url: fixture
    ['not a URL', { rpc: { endpoints: ['nope'], crossCheck: [], userSelectable: [] } }, /not a URL/],
    ['empty RPC list', { rpc: { endpoints: [], crossCheck: [], userSelectable: [] } }, /empty/],
    ['duplicate RPC', { rpc: { endpoints: ['wss://a.example', 'wss://a.example'], crossCheck: [], userSelectable: [] } }, /duplicate/],
    ['selectable not listed', { rpc: { endpoints: ['wss://a.example'], crossCheck: [], userSelectable: ['wss://b.example'] } }, /not in endpoints/],
    ['bad genesis', { genesisHash: '0x1234' }, /genesisHash/],
    ['http status', { status: { ...TESTNET.status, url: 'http://status.example/s.json' } }, /https/],
    ['status not a URL', { status: { ...TESTNET.status, url: '::' } }, /status.url/],
    ['two status keys equal', { status: { ...TESTNET.status, publicKeys: [hx('0x' + '11'.repeat(32)), hx('0x' + '11'.repeat(32)), hx('0x' + '22'.repeat(32))] as const } }, /distinct/],
    ['bad status key', { status: { ...TESTNET.status, publicKeys: [hx('0x11'), hx('0x' + '11'.repeat(32)), hx('0x' + '22'.repeat(32))] as const } }, /32-byte/],
    ['bad spec', { minSpecVersion: 0 }, /minSpecVersion/],
    ['bad lp id', { pool: { lpTokenId: '1.5', account: null } }, /lpTokenId/],
    ['protection above 5%', { limits: { ...DEFAULT_LIMITS, protectionMaxBps: 600 } }, /5% cap/],
    ['default not a preset', { limits: { ...DEFAULT_LIMITS, protectionDefaultBps: 30 } }, /not a preset/],
    ['bad site URL', { siteUrl: 'x' }, /siteUrl/],
    ['USDT as Native', { assets: { PDEX: TESTNET.assets.PDEX, USDT: { ...TESTNET.assets.USDT!, kind: 'Native', assetsPalletId: null } } }, /must not be Native/],
    ['USDT id mismatch', { assets: { PDEX: TESTNET.assets.PDEX, USDT: { ...TESTNET.assets.USDT!, assetsPalletId: '6' } } }, /must equal/],
    ['PDEX with pallet id', { assets: { PDEX: { ...TESTNET.assets.PDEX, assetsPalletId: '1' }, USDT: TESTNET.assets.USDT } }, /must not have/],
    ['bad decimals', { assets: { PDEX: { ...TESTNET.assets.PDEX, decimals: 40 }, USDT: TESTNET.assets.USDT } }, /decimals/],
    ['zero min balance', { assets: { PDEX: { ...TESTNET.assets.PDEX, minBalance: 0n }, USDT: TESTNET.assets.USDT } }, /minBalance/],
    ['bad USDT id', { assets: { PDEX: TESTNET.assets.PDEX, USDT: { ...TESTNET.assets.USDT!, kind: { WithId: 'x' }, assetsPalletId: 'x' } } }, /u128/],
    ['PDEX not native', { assets: { PDEX: { ...TESTNET.assets.PDEX, kind: { WithId: '1' }, assetsPalletId: '1' }, USDT: TESTNET.assets.USDT } }, /PDEX must be Native/],
  ])('%s', (_label, change, rx) => {
    const problems = validateConfig(withChanges(change));
    expect(problems.join(' | ')).toMatch(rx);
  });
  test('isKeyedUrl', () => {
    expect(isKeyedUrl('wss://polkadex-testnet.polkadex.ee')).toBe(false);
    expect(isKeyedUrl('wss://rpc.polkadex.ee')).toBe(false);
    expect(isKeyedUrl('https://eth-mainnet.g.alchemy.com/v2/' + 'abcdefghijklmnopqrstuvwx')).toBe(true);
  });
  test('isKeyedUrl: a 32 character segment before ? or # is a key too, as in keyed-url.sh (review S5 L3)', () => {
    const seg = 'abcdefghijklmnopqrstuvwxyzabcdef';
    expect(isKeyedUrl(`wss://rpc.example.org/${seg}?x=1`)).toBe(true);
    expect(isKeyedUrl(`wss://rpc.example.org/${seg}#top`)).toBe(true);
    expect(isKeyedUrl('wss://rpc.example.org/public-ws?x=1#top')).toBe(false);
  });
  test('wrong-shaped ss58 prefix and status threshold are reported', () => {
    const bad = { ...TESTNET, ss58Prefix: 42, status: { ...TESTNET.status, threshold: 3 } } as unknown as PolkadexNetworkConfig;
    expect(validateConfig(bad)).toEqual(expect.arrayContaining(['ss58Prefix must be 88', 'status.threshold must be 2']));
  });
  test('mainnet with no cross-check endpoint and no single-source cap is a required null; either one clears it', () => {
    expect(requiredNulls({ ...MAINNET, limits: { ...DEFAULT_LIMITS, singleSourceSwapCapUsdt: 1_000_000_000n } })).not.toContain('rpc.crossCheck or limits.singleSourceSwapCapUsdt');
  });
});

describe('limits', () => {
  test('protection cap 5% (PRD FR-S2)', () => {
    expect(isAllowedProtection(0)).toBe(true);
    expect(isAllowedProtection(500)).toBe(true);
    expect(isAllowedProtection(501)).toBe(false);
    expect(isAllowedProtection(-1)).toBe(false);
    expect(isAllowedProtection(1.5)).toBe(false);
    expect(DEFAULT_LIMITS.protectionDefaultBps).toBe(50);
    expect(DEFAULT_LIMITS.protectionPresetsBps).toEqual([10, 50, 100]);
  });
  test('price change warnings at 5% and 15% (FR-S3)', () => {
    expect(impactLevel(499)).toBe('none');
    expect(impactLevel(500)).toBe('warn');
    expect(impactLevel(1499)).toBe('warn');
    expect(impactLevel(1500)).toBe('confirm');
    expect(impactLevel(429)).toBe('none'); // LLD E1
    expect(impactLevel(3093)).toBe('confirm'); // LLD E2
  });
});

describe('network lookup and CSP', () => {
  test('lookup', () => {
    expect(getNetwork('polkadex-testnet')).toBe(TESTNET);
    expect(NETWORKS.polkadex).toBe(MAINNET);
    expect(parseNetworkId('polkadex')).toBe('polkadex');
    expect(parseNetworkId('kusama')).toBeNull();
  });
  test('connect-src is generated from the network config only', () => {
    expect(connectSources(TESTNET)).toEqual(["'self'", 'wss://polkadex-testnet.polkadex.ee', 'https://swap-testnet.polkadex.ee', 'https://ethereum-sepolia-rpc.publicnode.com', 'https://faucet-testnet.polkadex.ee']);
    const csp = buildCsp(TESTNET);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).not.toMatch(/'unsafe-inline'|'unsafe-eval'|worker-src/);
    expect(buildCsp({ ...TESTNET, features: { ...TESTNET.features, hbSdkWorker: true } })).toContain('worker-src blob:');
    const withIdx = { ...TESTNET, historyIndexerUrl: 'https://indexer.polkadex.ee/graphql', features: { ...TESTNET.features, historyIndexer: true } };
    expect(connectSources(withIdx)).toContain('https://indexer.polkadex.ee');
    expect(connectSources({ ...withIdx, features: TESTNET.features })).not.toContain('https://indexer.polkadex.ee');
    expect(buildCsp(MAINNET)).toContain('wss://rpc.polkadex.ee');
  });
});

describe('brand and address (decided 2026-10-29)', () => {
  test('the product lives at swap.polkadex.ee; the testnet keeps its own origin', () => {
    expect(MAINNET.siteUrl).toBe('https://swap.polkadex.ee/');
    expect(TESTNET.siteUrl).toBe('https://swap-testnet.polkadex.ee/');
  });
  // Issue #187 (DECISIONS 285): the build renders this template once per page (index.html and one share page per
  // tab), so the address is the page's own (%PAGE_URL%, an absolute address on siteUrl) and each page has a large
  // preview image (src/ui/shareLinks.ts).
  test('index.html carries the canonical link and link-preview tags of the page it becomes', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).toContain('<link rel="canonical" href="%PAGE_URL%" />');
    expect(html).toContain('<meta property="og:url" content="%PAGE_URL%" />');
    expect(html).toContain('<meta property="og:site_name" content="Polkadex" />');
    expect(html).toContain('<meta property="og:image" content="%OG_IMAGE%" />');
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(html).toContain('<meta property="og:image:alt" content="%OG_IMAGE_ALT%" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta name="twitter:image" content="%OG_IMAGE%" />');
    expect(html).not.toContain('%SITE_URL%');
  });
});

describe('move asset ids come from config per network', () => {
  test('PDEX moves under the bridge native id, USDT under the pool asset id; none without a bridge or USDT', () => {
    expect(moveAssetId(TESTNET, 'PDEX')).toBe(TESTNET.bridge!.nativeAssetId);
    expect(moveAssetId(TESTNET, 'USDT')).toBe(TESTNET.assets.USDT!.assetsPalletId);
    expect(moveAssetId(MAINNET, 'PDEX')).toBeNull();
    // USDT's id needs no bridge config, so saved USDT moves stay readable without one.
    expect(moveAssetId({ ...TESTNET, bridge: null }, 'USDT')).toBe(TESTNET.assets.USDT!.assetsPalletId);
    expect(moveAssetId({ ...TESTNET, bridge: null }, 'PDEX')).toBeNull();
    expect(moveAssetId({ ...TESTNET, assets: { ...TESTNET.assets, USDT: null } }, 'USDT')).toBeNull();
  });
});

describe('connectProblems (csp-present: connect-src against the config)', () => {
  const expected = connectSources(TESTNET);
  test('equal lists, in any order, have no problem', () => {
    expect(connectProblems(expected, expected)).toEqual([]);
    expect(connectProblems([...expected].reverse(), expected)).toEqual([]);
  });
  test('an extra entry and a missing one are each named', () => {
    const built = [...expected.filter((s) => s !== "'self'"), 'https://planted.example'];
    expect(connectProblems(built, expected)).toEqual([
      "connect-src has https://planted.example, which the network config does not produce (src/config/csp.ts connectSources)",
      "connect-src is missing 'self', which the network config requires",
    ]);
  });
});

// CEO decision 2026-11-26 (DECISIONS 262): status files have no validity window on either network.
test('status files have no validity window on either network', () => {
  for (const net of [MAINNET, TESTNET]) expect(net.status, net.id).not.toHaveProperty('maxValiditySeconds');
});

// DECISIONS 264: each release carries a minimum status sequence per network, next to the keys. A file below it is
// refused like a rollback. Review M1: no test pins its value, so raising it after a halt (docs/RELEASE.md section 7a)
// is a one-line change in src/config/networks.ts; the guard status-min-seq keeps it from going down.
describe('status.minSeq', () => {
  test('is a safe whole number, 0 or more, on testnet and mainnet', () => {
    for (const net of [TESTNET, MAINNET]) {
      expect(Number.isSafeInteger(net.status.minSeq), net.id).toBe(true);
      expect(net.status.minSeq, net.id).toBeGreaterThanOrEqual(0);
      expect(validateConfig(net).filter((e) => e.includes('minSeq')), net.id).toEqual([]);
    }
  });
  test('a whole number, 0 or more, validates', () => {
    for (const minSeq of [0, 1, 1000]) expect(validateConfig({ ...TESTNET, status: { ...TESTNET.status, minSeq } })).toEqual([]);
  });
  test.each([-1, 1.5, NaN, Infinity, '3', null, undefined])('%s is refused by name', (minSeq) => {
    const bad = { ...TESTNET, status: { ...TESTNET.status, minSeq } } as unknown as PolkadexNetworkConfig;
    expect(validateConfig(bad)).toContain('status.minSeq must be a whole number, 0 or more');
    expect(validateNetwork(bad).ok).toBe(false);
  });
});

// CEO decision 2026-12-10 (DECISIONS 278, issue 158): the browser calls the testnet faucet
// host directly. Its base lives in the network config; mainnet has no faucet.
describe('testnet faucet base (DECISIONS 278)', () => {
  const FAUCET = 'https://faucet-testnet.polkadex.ee/faucet/v1';
  test('the testnet config names the faucet base; mainnet has none', () => {
    expect(TESTNET.faucetUrl).toBe(FAUCET);
    expect(MAINNET.faucetUrl).toBeNull();
    expect(validateConfig(TESTNET)).toEqual([]);
    expect(validateConfig(MAINNET)).toEqual([]);
  });
  test('connect-src gains exactly the faucet origin on the testnet build; the mainnet policy is unchanged', () => {
    expect(connectSources(TESTNET).filter((s) => s.includes('faucet'))).toEqual(['https://faucet-testnet.polkadex.ee']);
    expect(connectSources({ ...TESTNET, faucetUrl: null })).toEqual(connectSources(TESTNET).filter((s) => s !== 'https://faucet-testnet.polkadex.ee'));
    expect(connectSources(MAINNET)).toEqual(["'self'", 'wss://rpc.polkadex.ee', 'https://swap.polkadex.ee']);
    expect(buildCsp(MAINNET)).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://rpc.polkadex.ee https://swap.polkadex.ee; object-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'");
    expect(buildCsp(MAINNET)).not.toContain('faucet');
  });
  test.each([
    ['not a URL', 'faucet', 'faucetUrl is not a URL'],
    ['http', 'http://faucet-testnet.polkadex.ee/faucet/v1', 'faucetUrl must be'],
    ['credentials', 'https://u:p@faucet-testnet.polkadex.ee/faucet/v1', 'faucetUrl must be'], // keyed-url: fixture
    ['a port', 'https://faucet-testnet.polkadex.ee:8443/faucet/v1', 'faucetUrl must be'],
    ['a query', 'https://faucet-testnet.polkadex.ee/faucet/v1?x=1', 'faucetUrl must be'],
    ['a fragment', 'https://faucet-testnet.polkadex.ee/faucet/v1#x', 'faucetUrl must be'],
    ['a trailing slash', 'https://faucet-testnet.polkadex.ee/faucet/v1/', 'faucetUrl must be'],
    ['a key in the path', 'https://faucet-testnet.polkadex.ee/faucet/v1/' + 'abcdefghijklmnopqrstuvwxyz012345', 'faucetUrl must be'],
  ])('a faucet base with %s is refused', (_name, faucetUrl, issue) => {
    expect(validateConfig({ ...TESTNET, faucetUrl }).join(';')).toContain(issue);
  });
  test('a faucet base on a network that is not a testnet is refused', () => {
    expect(validateConfig({ ...MAINNET, faucetUrl: FAUCET })).toContain('faucetUrl is set on a network that is not a testnet; only a testnet has a faucet');
  });
});

test('no network lets a transfer expire, so "a move never expires" stays true (#114, DECISIONS 302)', () => {
  for (const net of Object.values(NETWORKS)) if (net.bridge) expect(net.bridge.timeoutSeconds, net.id).toBe(0);
});
