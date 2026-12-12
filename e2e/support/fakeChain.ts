// An in-memory Polkadex testnet for the e2e suite: a JSON-RPC responder built
// on the committed spec 394 metadata by default, with 393 for legacy cases.
// It knows what the app's connection start-up needs (genesis, runtime
// version, metadata, runtime-version subscription) and answers storage reads
// and storage subscriptions from an empty storage; every other method is
// answered with a JSON-RPC error, which the app shows as "unavailable".
// No Playwright import here: test/e2eSupport runs the real WsProvider and
// ApiPromise against this same handler, so the fake is proved sufficient for
// the connection even on a machine with no browser.
import { readFileSync } from 'node:fs';
import { validateRuntimeCapture, type RuntimeCapture } from './runtimeCapture.ts';
import { bytesToHex, concatBytes, encodeCompact, hexToBytes } from '../../src/core/encoding/scale.ts';

export interface ChainFixture {
  genesisHash: string;
  metadata: string;
  metadataAtVersion: Record<string, string>;
  specVersion: number;
}

export function loadFixture(root: string, spec: 393 | 394 = 394, capturePath?: string): ChainFixture {
  const reference = JSON.parse(readFileSync(`${root}/test/fixtures/metadata-${spec}.json`, 'utf8')) as RuntimeCapture;
  let raw = reference;
  if (capturePath !== undefined) {
    raw = JSON.parse(readFileSync(capturePath, 'utf8')) as RuntimeCapture;
    validateRuntimeCapture(raw, reference);
  }
  // The legacy state_getMetadata payload also carries its version byte,
  // even when the captured fixture has no versioned runtime API responses.
  const version = parseInt(raw.metadata.slice(10, 12), 16);
  return { genesisHash: raw.genesisHash, metadata: raw.metadata,
    metadataAtVersion: { [version]: raw.metadata, ...raw.metadataAtVersion }, specVersion: raw.specVersion };
}

const RUNTIME = {
  // System.Version in both captures. Only advertise APIs the fake implements.
  specName: 'node', implName: 'polkadex-official',
  authoringVersion: 10, transactionVersion: 3, stateVersion: 0,
  apis: [['0x37e397fc7c91f5e4', 2], ['0x8a8047a53a8277ec', 1]],
};
const METHODS = ['chain_getBlockHash', 'state_getRuntimeVersion', 'system_chain', 'system_properties',
  'rpc_methods', 'state_call', 'state_getMetadata', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion',
  'chain_getHeader', 'chain_getFinalizedHead', 'system_accountNextIndex', 'author_submitAndWatchExtrinsic', 'author_unwatchExtrinsic',
  'state_subscribeStorage', 'state_unsubscribeStorage', 'state_queryStorageAt'];
const HEADER = {
  parentHash: `0x${'11'.repeat(32)}`, number: '0x64', stateRoot: `0x${'22'.repeat(32)}`,
  extrinsicsRoot: `0x${'33'.repeat(32)}`, digest: { logs: [] },
};
const BEST_BLOCK = `0x${'55'.repeat(32)}`;
// The one storage this fake serves: it is empty, so every key reads as no value.
// state_subscribeStorage and state_queryStorageAt both answer from here.
const storageValue = (_key: string): string | null => null;
export const WRONG_GENESIS = `0x${'99'.repeat(32)}`;

export interface HandlerOptions {
  /** Answer chain_getBlockHash(0) with another chain's genesis hash. */
  wrongGenesis?: boolean;
}

/** One request text in, the messages to send back (responses and notifications) out. */
export function createRpcHandler(fx: ChainFixture, opts: HandlerOptions = {}): (request: string) => string[] {
  const runtime = { ...RUNTIME, specVersion: fx.specVersion, implVersion: fx.specVersion === 393 ? 1 : 0 };
  return (request) => {
    const { id, method, params } = JSON.parse(request) as { id: number; method: string; params?: unknown[] };
    const p = params ?? [];
    const reply = (result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result });
    const note = (name: string, subscription: string, result: unknown) => JSON.stringify({ jsonrpc: '2.0', method: name, params: { subscription, result } });
    const error = (code: number, message: string) => JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
    switch (method) {
      case 'chain_getBlockHash': return [reply(p[0] === undefined || p[0] === 0 ? (opts.wrongGenesis ? WRONG_GENESIS : fx.genesisHash) : BEST_BLOCK)];
      case 'state_getRuntimeVersion': return [reply(runtime)];
      case 'system_chain': return [reply('Polkadex Testnet')];
      case 'system_properties': return [reply({ ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' })];
      case 'rpc_methods': return [reply({ methods: METHODS })];
      case 'state_getMetadata': return [reply(fx.metadata)];
      case 'state_call': {
        if (p[0] === 'Metadata_metadata_versions') {
          const versions = Object.keys(fx.metadataAtVersion).map(Number).sort((a, b) => a - b);
          const values = versions.map((v) => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, v, true); return bytes; });
          return [reply(bytesToHex(concatBytes(encodeCompact(versions.length), ...values)))];
        }
        if (p[0] === 'Metadata_metadata_at_version') {
          if (typeof p[1] !== 'string' || !/^0x[0-9a-fA-F]{8}$/.test(p[1])) return [error(-32602, 'metadata version must be an encoded u32')];
          const input = hexToBytes(p[1]);
          const version = new DataView(input.buffer, input.byteOffset, input.byteLength).getUint32(0, true);
          const value = fx.metadataAtVersion[String(version)];
          if (value === undefined) return [reply('0x00')];
          const md = hexToBytes(value);
          return [reply(bytesToHex(concatBytes(Uint8Array.of(1), encodeCompact(md.length), md)))];
        }
        return [error(-32000, `e2e fake chain does not serve ${String(p[0])}`)];
      }
      case 'state_subscribeRuntimeVersion': return [reply('runtime'), note('state_runtimeVersion', 'runtime', runtime)];
      case 'state_unsubscribeRuntimeVersion': return [reply(true)];
      case 'chain_getHeader': return [reply(HEADER)];
      case 'chain_getFinalizedHead': return [reply(`0x${'44'.repeat(32)}`)];
      case 'system_accountNextIndex': return [reply(0)];
      case 'author_unwatchExtrinsic': return [reply(true)];
      case 'state_subscribeStorage': {
        const keys = (p[0] ?? []) as string[];
        return [reply(`storage${id}`), note('state_storage', `storage${id}`, { block: BEST_BLOCK, changes: keys.map((k) => [k, storageValue(k)]) })];
      }
      case 'state_queryStorageAt': {
        // What the client sends for a plain read or a batched read: one change set at the asked block.
        const keys = (p[0] ?? []) as string[];
        return [reply([{ block: (p[1] as string | undefined) ?? BEST_BLOCK, changes: keys.map((k) => [k, storageValue(k)]) }])];
      }
      case 'state_unsubscribeStorage': return [reply(true)];
      default: return [error(-32601, `e2e fake chain: method not found: ${method}`)];
    }
  };
}
