// Runs both Mac spike scripts end to end against a local fake JSON-RPC node
// that serves the committed 393 snapshot and the testnet seeding reserves, so
// the scripts are exercised before a maintainer runs them on the real testnet.

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { bytesToHex, concatBytes, encodeU128, encodeCompact, hexToBytes, decodeU128 } from '../../src/core/encoding/scale.ts';
import { decodeAssetKind } from '../../src/core/encoding/assetKind.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fx = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-393.json'), 'utf8')) as {
  genesisHash: string; metadata: string; metadataAtVersion: Record<string, string>; extrinsics: Array<{ hex: string }>;
};
const R_PDEX = 2_222_222_222_222_222n;
const R_USDT = 400_000_000n;
const HEAD = '0x' + '11'.repeat(32);

let server: WebSocketServer;
let port = 0;
let lie = 0n; // added to the runtime quote to simulate a lying node
const out = mkdtempSync(join(tmpdir(), 'polkapool-spike-'));

function some128(v: bigint | null): string {
  return v === null ? '0x00' : bytesToHex(concatBytes(Uint8Array.of(1), encodeU128(v)));
}

function quote(method: string, argsHex: string): string {
  const b = hexToBytes(argsHex);
  const a1 = decodeAssetKind(b, 0);
  const a2 = decodeAssetKind(b, a1.read);
  const amount = decodeU128(b, a1.read + a2.read);
  const [rIn, rOut] = a1.kind === 'Native' ? [R_PDEX, R_USDT] : [R_USDT, R_PDEX];
  void a2;
  const r = method.endsWith('exact_tokens_for_tokens') ? getAmountOut(amount, rIn, rOut) : getAmountIn(amount, rIn, rOut);
  return some128(r.ok ? r.value + lie : null);
}

function answer(method: string, params: unknown[]): unknown {
  switch (method) {
    case 'chain_getBlockHash': return params.length && params[0] === 0 ? fx.genesisHash : HEAD;
    case 'chain_getFinalizedHead': return HEAD;
    case 'chain_getHeader': return { number: '0x10', parentHash: HEAD };
    case 'state_getRuntimeVersion': return { specName: 'node', specVersion: 393, implVersion: 1, transactionVersion: 3 };
    case 'state_getMetadata': return fx.metadata;
    case 'chain_getBlock': return { block: { header: { parentHash: HEAD }, extrinsics: fx.extrinsics.slice(0, 3).map((e) => e.hex) } };
    case 'state_call': {
      const [name, argsHex] = params as [string, string];
      if (name === 'Metadata_metadata_versions') return bytesToHex(concatBytes(encodeCompact(3), Uint8Array.of(14, 0, 0, 0, 15, 0, 0, 0, 16, 0, 0, 0)));
      if (name === 'Metadata_metadata_at_version') {
        const v = hexToBytes(argsHex)[0] as number;
        const md = hexToBytes(fx.metadataAtVersion[String(v)] as string);
        return bytesToHex(concatBytes(Uint8Array.of(1), encodeCompact(md.length), md));
      }
      if (name === 'AssetConversionApi_get_reserves') return bytesToHex(concatBytes(Uint8Array.of(1), encodeU128(R_PDEX), encodeU128(R_USDT)));
      if (name.startsWith('AssetConversionApi_quote')) return quote(name, argsHex);
      throw new Error(`unexpected state_call ${name}`);
    }
    default: throw new Error(`unexpected ${method}`);
  }
}

beforeAll(async () => {
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => server.on('listening', () => r()));
  port = (server.address() as { port: number }).port;
  server.on('connection', (ws) => {
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as { id: number; method: string; params: unknown[] };
      try { ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: answer(msg.method, msg.params) })); } catch (e) {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { message: (e as Error).message } }));
      }
    });
  });
});

afterAll(() => { server.close(); rmSync(out, { recursive: true, force: true }); });

function runScript(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: REPO });
    let text = '';
    p.stdout.on('data', (d) => { text += String(d); });
    p.stderr.on('data', (d) => { text += String(d); });
    p.on('close', (code) => resolve({ code: code ?? -1, out: text }));
  });
}

describe('fetch-metadata-393.mjs (offline)', () => {
  test('writes the fixture and answers U1, the error list and the live quote', async () => {
    const r = await runScript(['scripts/spikes/fetch-metadata-393.mjs', '--rpc', `ws://127.0.0.1:${port}`, '--out', out, '--blocks', '2']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/genesis 0xc8e4.* MATCHES the app config/);
    expect(r.out).toMatch(/HyperFungibleToken: 72/);
    expect(r.out).toMatch(/Ismp: 68/);
    expect(r.out).toMatch(/TokenGateway: ABSENT/);
    expect(r.out).toMatch(/AssetConversion errors: .*ProvidedMinimumNotSufficientForSwap/);
    expect(r.out).toMatch(/\[quote\] 10 PDEX -> tUSDT at #16: 0x01d8421b0+ = 1786584 base units = 1.786584 tUSDT/);
    const written = join(out, 'metadata-393.json');
    expect(existsSync(written)).toBe(true);
    const w = JSON.parse(readFileSync(written, 'utf8')) as { specVersion: number; metadata: string; metadataAtVersion: Record<string, string> };
    expect(w.specVersion).toBe(393);
    expect(w.metadata).toBe(fx.metadata);
    expect(w.metadataAtVersion['16']).toBe(fx.metadataAtVersion['16']);
  });
});

describe('live-quote-check.mjs (offline)', () => {
  test('passes when the runtime quote equals the local recompute', async () => {
    lie = 0n;
    const r = await runScript(['--no-warnings', '--experimental-strip-types', 'scripts/spikes/live-quote-check.mjs', '--rpc', `ws://127.0.0.1:${port}`]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/MATCH    exact in 10 PDEX -> tUSDT: runtime 1786584 vs local 1786584/);
    expect(r.out).toMatch(/MATCH    exact out 5 PDEX bought with tUSDT: runtime (\d+) vs local \1/);
    expect(r.out).toMatch(/OK: every runtime API quote equals the local recompute/);
  });
  test('fails, readably, when the node lies by one base unit', async () => {
    lie = 1n;
    const r = await runScript(['--no-warnings', '--experimental-strip-types', 'scripts/spikes/live-quote-check.mjs', '--rpc', `ws://127.0.0.1:${port}`]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/MISMATCH exact in 10 PDEX -> tUSDT: runtime 1786585 vs local 1786584/);
    expect(r.out).toMatch(/FAIL: 3 quote\(s\) did not match/);
    lie = 0n;
  });
});
