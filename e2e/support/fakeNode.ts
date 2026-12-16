// A stateful in-memory Polkadex testnet for the e2e flows: one ledger (PDEX,
// tUSDT 777001, the PDEX/tUSDT pool and its share token 256008), real blocks
// with real hashes, storage encoded with the selected runtime metadata,
// the AssetConversion runtime API, and signed extrinsics that are decoded,
// signature-checked, applied with the pallet's maths (./amm.ts, an independent
// reference implementation) and reported with the events the chain emits.
// Every read (storage, runtime API, at any block) comes from the same state, so
// balances and the pool change after a transaction exactly as on chain.
//
// What it serves on top of the start-up fake (./fakeChain.ts, used here for
// metadata, runtime version and chain properties):
//   chain_getHeader / getBlock / getBlockHash / getFinalizedHead,
//   chain_subscribeNewHeads / FinalizedHeads / AllHeads,
//   state_getStorage / queryStorageAt / subscribeStorage / getKeysPaged (any block),
//   state_call AssetConversionApi_* and TransactionPaymentApi_query_info,
//   system_accountNextIndex, author_submitExtrinsic, author_submitAndWatchExtrinsic
//   (ready, inBlock, finalized). A method it does not know is answered with a
//   JSON-RPC error AND recorded in `unknownCalls`, so a test can insist on none.
//
// No Playwright import: test/e2eSupport drives the real @polkadot/api and the
// app's own chain session against this class without a browser.
import { Metadata, TypeRegistry, GenericExtrinsic, expandMetadata } from '@polkadot/types';
import { blake2AsHex, blake2AsU8a, decodeAddress, signatureVerify } from '@polkadot/util-crypto';
import { bnToU8a, compactStripLength, compactToU8a, hexToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import { createRpcHandler, type ChainFixture } from './fakeChain.ts';
import { installPolkadotFixes } from '../../src/chain/txExtensions.ts';
import { TESTNET } from '../../src/config/networks.ts';
import * as amm from './amm.ts';

export const PDEX_UNIT = 10n ** 12n;
export const USDT_UNIT = 10n ** 6n;
/** Existential deposit, 1 PDEX (balances.existentialDeposit in both fixtures). */
export const ED = PDEX_UNIT;
/** tUSDT min_balance. */
export const USDT_MIN = 1n;
/** The network fee of every extrinsic in this fake, charged in PDEX; query_info answers the same. */
export const FEE = 15_400_000_000n;
export const USDT_ID = BigInt(TESTNET.assets.USDT!.assetsPalletId!);
export const LP_ID = BigInt(TESTNET.pool.lpTokenId!);
/** Who moves the price in a front-run (no key: its swap is placed in the block, not signed). */
export const MOVER = `0x${'77'.repeat(32)}`;
const ASSET_OWNER = `0x${'0a'.repeat(32)}`;
const ZERO_HASH = `0x${'00'.repeat(32)}`;

export type Asset = 'PDEX' | 'USDT';

export interface AccountState { nonce: number; free: bigint; reserved: bigint; frozen: bigint; usdt: bigint; lp: bigint }

export interface LedgerState {
  /** Keyed by the 0x public key. */
  accounts: Map<string, AccountState>;
  /** Pool order [PDEX, tUSDT]; null when there is no pool. */
  reserves: [bigint, bigint] | null;
  lpSupply: bigint;
}

export interface Seed {
  accounts: Record<string, Partial<AccountState>>;
  reserves: [bigint, bigint] | null;
  lpSupply: bigint;
}

/** One included extrinsic, as the chain applied it (for assertions). */
export interface Included {
  block: number;
  blockHash: string;
  index: number;
  txHash: string;
  who: string;
  call: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** "assetConversion.ProvidedMinimumNotSufficientForSwap", "token.FundsUnavailable", ... */
  error: string | null;
  fee: bigint;
  events: Array<{ section: string; method: string; data: Record<string, unknown> }>;
}

export interface Timers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }

export interface NodeOptions {
  seed: Seed;
  /** An empty block every this many ms (0: only when asked or when a transaction arrives). */
  blockTimeMs?: number;
  /** From submission to the block that includes it. */
  inclusionDelayMs?: number;
  /** From inclusion to finality. */
  finalityDelayMs?: number;
  timers?: Timers;
  /**
   * The runtime's own RFC-0078 metadata hash, as a runtime built with the
   * metadata-hash feature has it (S9-2). Absent: built without it, so a
   * CheckMetadataHash mode 1 signature is checked over None and fails, as on
   * a real node.
   */
  metadataHash?: string | null;
}

interface HeaderJson { parentHash: string; number: string; stateRoot: string; extrinsicsRoot: string; digest: { logs: string[] } }

interface Block {
  number: number;
  hash: string;
  header: HeaderJson;
  extrinsics: string[];
  state: LedgerState;
  storage: Map<string, string>;
}

interface Pending { hex: string; txHash: string; who: string; ext: GenericExtrinsic; watcher: { conn: Connection; sub: string } | null; death: number | null }

interface Connection {
  send(message: string): void;
  closed: boolean;
  subs: Map<string, { kind: 'newHead' | 'finalizedHead' | 'allHead' | 'storage' | 'extrinsic'; keys?: string[] }>;
}

export interface Served { message(text: string): void; close(): void }

const RPC_METHODS = [
  'rpc_methods', 'system_chain', 'system_health', 'system_properties', 'system_accountNextIndex',
  'chain_getBlockHash', 'chain_getHeader', 'chain_getBlock', 'chain_getFinalizedHead',
  'chain_subscribeNewHead', 'chain_unsubscribeNewHead', 'chain_subscribeNewHeads', 'chain_unsubscribeNewHeads',
  'chain_subscribeFinalizedHeads', 'chain_unsubscribeFinalizedHeads', 'chain_subscribeAllHeads', 'chain_unsubscribeAllHeads',
  'state_getMetadata', 'state_getRuntimeVersion', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion',
  'state_call', 'state_getStorage', 'state_getKeysPaged', 'state_queryStorageAt', 'state_subscribeStorage', 'state_unsubscribeStorage',
  'author_submitExtrinsic', 'author_submitAndWatchExtrinsic', 'author_unwatchExtrinsic',
];

const cloneState = (s: LedgerState): LedgerState => ({
  accounts: new Map([...s.accounts].map(([k, v]) => [k, { ...v }])),
  reserves: s.reserves ? [s.reserves[0], s.reserves[1]] : null,
  lpSupply: s.lpSupply,
});

class DispatchFailure extends Error {
  readonly json: unknown;
  readonly label: string;
  constructor(json: unknown, label: string) { super(label); this.json = json; this.label = label; }
}

export class FakeNode {
  readonly registry: TypeRegistry;
  readonly included: Included[] = [];
  readonly unknownCalls: string[] = [];
  /** Every call the app made by name, in order (state_call is recorded with its runtime API method). */
  readonly calls: string[] = [];
  /** See NodeOptions.metadataHash; tests may change it between sends. */
  metadataHash: string | null;
  private readonly fx: ChainFixture;
  /** The decorated metadata (query keys, events, errors, calls); `any` because its section maps are index-typed. */
  private readonly d: any;
  private readonly fallback: (request: string) => string[];
  private readonly timers: Timers;
  private readonly opts: Required<Omit<NodeOptions, 'seed' | 'timers' | 'metadataHash'>>;
  private state: LedgerState;
  private blocks: Block[] = [];
  private byHash = new Map<string, Block>();
  private finalized = 0;
  private pending: Pending[] = [];
  private conns = new Set<Connection>();
  private nextSub = 1;
  private auto: unknown = null;
  private inclusion: unknown = null;
  private stopped = false;
  private holding = false;
  private frontRun: { from: Asset; amount: bigint; kind: 'exactIn' | 'exactOut' } | null = null;

  constructor(fx: ChainFixture, o: NodeOptions) {
    this.fx = fx;
    this.timers = o.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>) };
    this.opts = { blockTimeMs: o.blockTimeMs ?? 0, inclusionDelayMs: o.inclusionDelayMs ?? 150, finalityDelayMs: o.finalityDelayMs ?? 150 };
    this.metadataHash = o.metadataHash ?? null;
    installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
    this.registry = new TypeRegistry();
    const md = new Metadata(this.registry, (fx.metadataAtVersion['16'] ?? fx.metadataAtVersion['15'] ?? fx.metadata) as `0x${string}`);
    this.registry.setMetadata(md);
    this.registry.setChainProperties(this.registry.createType('ChainProperties', { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' }) as never);
    this.d = expandMetadata(this.registry, md);
    this.fallback = createRpcHandler(fx);
    this.state = {
      accounts: new Map(Object.entries(o.seed.accounts).map(([k, v]) => [k.toLowerCase(), { nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n, ...v }])),
      reserves: o.seed.reserves ? [o.seed.reserves[0], o.seed.reserves[1]] : null,
      lpSupply: o.seed.lpSupply,
    };
    // Block 0 carries the configured genesis hash; a short history follows so heads are not trivial.
    const genesis: Block = {
      number: 0, hash: fx.genesisHash,
      header: { parentHash: ZERO_HASH, number: '0x0', stateRoot: ZERO_HASH, extrinsicsRoot: ZERO_HASH, digest: { logs: [] } },
      extrinsics: [], state: cloneState(this.state), storage: new Map(),
    };
    genesis.storage = this.encodeStorage(genesis.state, 0, '0x00');
    this.blocks.push(genesis);
    this.byHash.set(genesis.hash, genesis);
    for (let i = 0; i < 9; i++) this.produceBlock([]);
    this.finalized = this.best().number;
    if (this.opts.blockTimeMs > 0) this.scheduleAuto();
  }

  // ---- state for tests ----------------------------------------------------

  /** Seed recorded SCALE values for a review on a stationary chain, before the app opens. */
  seedReviewStorage(entries: { item: string; args: unknown[]; value: string }[]): void {
    if (this.opts.blockTimeMs !== 0 || this.best() !== this.finalizedBlock()) throw new Error('Expected an idle chain');
    const section = (name: string) => name[0]!.toLowerCase() + name.slice(1);
    for (const { item, args, value } of entries) {
      const [pallet, name] = item.split('.') as [string, string];
      const entry = this.d.query[section(pallet)][section(name)];
      this.best().storage.set(this.key(entry, args), value);
    }
  }

  best(): Block { return this.blocks[this.blocks.length - 1]!; }
  finalizedBlock(): Block { return this.blocks[this.finalized]!; }
  account(pub: string): AccountState { return { ...(this.state.accounts.get(pub.toLowerCase()) ?? { nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n }) }; }
  reserves(): [bigint, bigint] | null { return this.state.reserves ? [this.state.reserves[0], this.state.reserves[1]] : null; }
  lpSupply(): bigint { return this.state.lpSupply; }

  /**
   * The next block that includes a transaction first applies this swap by MOVER (a price move between
   * quote and inclusion): `amount` in for exact in, `amount` out for exact out. MOVER is given what it pays.
   */
  armFrontRun(from: Asset, amount: bigint, kind: 'exactIn' | 'exactOut' = 'exactIn'): void { this.frontRun = { from, amount, kind }; }

  /**
   * Places a transaction signed (with a placeholder signature) by `address` in
   * a new final block, as a wallet the app did not drive would have sent it:
   * the recovery tests look its reference up (audit UI-2). It is not an app
   * submission, so `included` does not list it and nothing is applied; `ok`
   * picks the outcome event. Returns its reference, call and block number.
   */
  placeForeign(address: string, ok = true): { hash: string; callHex: string; block: number } {
    const ext = this.registry.createType('Extrinsic', this.d.tx.system.remark('0x00'));
    ext.signFake(address, { blockHash: this.fx.genesisHash, genesisHash: this.fx.genesisHash, nonce: 0,
      runtimeVersion: this.registry.createType('RuntimeVersion', { specVersion: this.fx.specVersion, transactionVersion: 3 }) } as never);
    const hex = ext.toHex();
    const block = this.produceBlock([{ hex, events: [ok ? { section: 'system', method: 'ExtrinsicSuccess', data: {} }
      : { section: 'system', method: 'ExtrinsicFailed', data: { dispatchError: { Other: null } } }] }]);
    this.finalize(block.number);
    return { hash: blake2AsHex(hexToU8a(hex)), callHex: ext.method.toHex(), block: block.number };
  }

  /** A new pool snapshot without a change in share supply or a wallet request. */
  tickWithReserves(pdex: bigint, usdt: bigint): void {
    this.state.reserves = [pdex, usdt];
    this.tick();
  }

  /** Simulate a pool with reserves but no shares, or restore its supply. */
  tickWithShareSupply(supply: bigint): void {
    this.state.lpSupply = supply;
    this.tick();
  }

  /** Finalize an empty block, optionally with a new holding for an existing pool member. */
  tick(holding?: { publicKey: string; shares: bigint }): Block {
    if (holding) {
      const account = this.state.accounts.get(holding.publicKey.toLowerCase());
      if (!account || holding.shares < 0n || holding.shares > account.lp) throw new Error('Expected a smaller pool holding');
      account.lp = holding.shares;
    }
    const b = this.produceBlock([]);
    this.finalize(b.number);
    return b;
  }

  /** While on, accepted transactions wait in the pool, one queued before the hold too, and blocks (tick) leave them out, as a node that holds them. */
  hold(on: boolean): void { this.holding = on; if (!on && this.pending.length > 0) this.scheduleInclusion(); }

  stop(): void {
    this.stopped = true;
    if (this.auto !== null) this.timers.clearTimeout(this.auto);
    if (this.inclusion !== null) this.timers.clearTimeout(this.inclusion);
    for (const c of this.conns) c.closed = true;
    this.conns.clear();
  }

  // ---- the socket ------------------------------------------------------------

  /** One WebSocket: requests in through message(), everything out through send. */
  connect(send: (message: string) => void): Served {
    const conn: Connection = { send, closed: false, subs: new Map() };
    this.conns.add(conn);
    return {
      message: (text) => { if (!conn.closed && !this.stopped) this.handle(conn, text); },
      close: () => { conn.closed = true; this.conns.delete(conn); },
    };
  }

  private out(conn: Connection, msg: unknown): void {
    if (!conn.closed) conn.send(JSON.stringify(msg));
  }

  private notify(conn: Connection, method: string, sub: string, result: unknown): void {
    this.out(conn, { jsonrpc: '2.0', method, params: { subscription: sub, result } });
  }

  private handle(conn: Connection, text: string): void {
    const { id, method, params } = JSON.parse(text) as { id: number; method: string; params?: unknown[] };
    const p = params ?? [];
    this.calls.push(method === 'state_call' ? `state_call:${String(p[0])}` : method);
    const reply = (result: unknown): void => this.out(conn, { jsonrpc: '2.0', id, result });
    const error = (code: number, message: string): void => this.out(conn, { jsonrpc: '2.0', id, error: { code, message } });
    const at = (h: unknown): Block | null => (h === undefined || h === null ? this.best() : this.byHash.get(String(h).toLowerCase()) ?? null);
    const subscribe = (kind: 'newHead' | 'finalizedHead' | 'allHead' | 'storage' | 'extrinsic', keys?: string[]): string => {
      const sub = `s${this.nextSub++}`;
      conn.subs.set(sub, keys ? { kind, keys } : { kind });
      reply(sub);
      return sub;
    };
    switch (method) {
      case 'rpc_methods': reply({ methods: RPC_METHODS }); return;
      // The api's keep-alive ping (every 15 s): a run slower than that must not count it as an unknown call.
      case 'system_health': reply({ peers: 1, isSyncing: false, shouldHavePeers: true }); return;
      case 'chain_getBlockHash': {
        if (p[0] === undefined || p[0] === null) { reply(this.best().hash); return; }
        const n = typeof p[0] === 'string' ? Number.parseInt(p[0], p[0].startsWith('0x') ? 16 : 10) : Number(p[0]);
        reply(this.blocks[n]?.hash ?? null);
        return;
      }
      case 'chain_getHeader': { const b = at(p[0]); if (b) reply(b.header); else error(-32000, `unknown block ${String(p[0])}`); return; }
      case 'chain_getBlock': { const b = at(p[0]); if (b) reply({ block: { header: b.header, extrinsics: b.extrinsics }, justifications: null }); else reply(null); return; }
      case 'chain_getFinalizedHead': reply(this.finalizedBlock().hash); return;
      case 'chain_subscribeNewHead': case 'chain_subscribeNewHeads': { const s = subscribe('newHead'); this.notify(conn, 'chain_newHead', s, this.best().header); return; }
      case 'chain_subscribeAllHeads': { const s = subscribe('allHead'); this.notify(conn, 'chain_allHead', s, this.best().header); return; }
      case 'chain_subscribeFinalizedHeads': { const s = subscribe('finalizedHead'); this.notify(conn, 'chain_finalizedHead', s, this.finalizedBlock().header); return; }
      case 'chain_unsubscribeNewHead': case 'chain_unsubscribeNewHeads': case 'chain_unsubscribeAllHeads': case 'chain_unsubscribeFinalizedHeads':
      case 'state_unsubscribeStorage': case 'author_unwatchExtrinsic':
        reply(conn.subs.delete(String(p[0])) || true); return;
      case 'state_getStorage': { const b = at(p[1]); reply(b ? b.storage.get(String(p[0]).toLowerCase()) ?? null : null); return; }
      case 'state_getKeysPaged': {
        const b = at(p[3]), prefix = String(p[0]).toLowerCase(), after = p[2] ? String(p[2]).toLowerCase() : '';
        reply(b ? [...b.storage.keys()].filter((k) => k.startsWith(prefix) && k > after).sort().slice(0, Number(p[1])) : []);
        return;
      }
      case 'state_queryStorageAt': {
        const b = at(p[1]) ?? this.best();
        const keys = (p[0] ?? []) as string[];
        reply([{ block: b.hash, changes: keys.map((k) => [k, b.storage.get(k.toLowerCase()) ?? null]) }]);
        return;
      }
      case 'state_subscribeStorage': {
        const keys = ((p[0] ?? []) as string[]).map((k) => k.toLowerCase());
        const s = subscribe('storage', keys);
        const b = this.best();
        this.notify(conn, 'state_storage', s, { block: b.hash, changes: keys.map((k) => [k, b.storage.get(k) ?? null]) });
        return;
      }
      case 'state_call': {
        const b = at(p[2]);
        if (!b) { error(-32000, `unknown block ${String(p[2])}`); return; }
        const r = this.runtimeCall(String(p[0]), String(p[1] ?? '0x'), b.state);
        if (r !== null) { reply(r); return; }
        break; // metadata calls: the start-up fake answers them
      }
      case 'system_accountNextIndex': {
        const pub = u8aToHex(decodeAddress(String(p[0])));
        reply(this.account(pub).nonce + this.pending.filter((x) => x.who === pub).length);
        return;
      }
      case 'author_submitExtrinsic': case 'author_submitAndWatchExtrinsic': {
        const r = this.accept(String(p[0]));
        if ('error' in r) { error(r.error.code, r.error.message); return; }
        if (method === 'author_submitExtrinsic') { reply(r.pending.txHash); return; }
        const s = subscribe('extrinsic');
        r.pending.watcher = { conn, sub: s };
        this.notify(conn, 'author_extrinsicUpdate', s, 'ready');
        return;
      }
      default:
        if (!['system_chain', 'system_properties', 'state_getMetadata', 'state_getRuntimeVersion', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion'].includes(method)) {
          this.unknownCalls.push(method);
          error(-32601, `e2e fake node: method not found: ${method}`);
          return;
        }
    }
    for (const outMsg of this.fallback(text)) {
      if (method === 'state_call') {
        const parsed = JSON.parse(outMsg) as { error?: unknown };
        if (parsed.error) this.unknownCalls.push(`state_call:${String(p[0])}`);
      }
      if (!conn.closed) conn.send(outMsg);
    }
  }

  // ---- runtime API -----------------------------------------------------------

  private apiMethod(name: string) {
    const [apiName, ...rest] = name.split('_');
    const method = rest.join('_');
    const api = this.registry.metadata.apis.find((a) => a.name.toString() === apiName);
    return api?.methods.find((m) => m.name.toString() === method) ?? null;
  }

  private decodeArgs(name: string, data: string): any[] {
    const m = this.apiMethod(name)!;
    let u8a = hexToU8a(data);
    const out: any[] = [];
    for (const input of m.inputs) {
      const v = this.registry.createType(this.registry.createLookupType(input.type), u8a);
      out.push(v);
      u8a = u8a.subarray(v.encodedLength);
    }
    return out;
  }

  /** The method's output; an Option output is built from its inner type (null: None), never from a plain array. */
  private encodeOutput(name: string, value: unknown): string {
    const m = this.apiMethod(name)!;
    const si = this.registry.lookup.getSiType(m.output);
    if (si.path.length === 1 && si.path[0]!.toString() === 'Option') {
      if (value === null) return '0x00';
      const inner = si.params[0]!.type.unwrap();
      return u8aToHex(u8aConcat(Uint8Array.of(1), this.registry.createType(this.registry.createLookupType(inner), value).toU8a()));
    }
    return this.registry.createType(this.registry.createLookupType(m.output), value).toHex();
  }

  private kindOf(codec: any): Asset | null {
    if (codec.isNative) return 'PDEX';
    if (codec.isWithId && codec.asWithId.toBigInt() === USDT_ID) return 'USDT';
    return null;
  }

  /** Reserves in the order asked; null when that pair has no pool. */
  private pairReserves(s: LedgerState, a: Asset | null, b: Asset | null): [bigint, bigint] | null {
    if (!s.reserves || a === null || b === null || a === b) return null;
    return a === 'PDEX' ? [s.reserves[0], s.reserves[1]] : [s.reserves[1], s.reserves[0]];
  }

  private runtimeCall(name: string, data: string, s: LedgerState): string | null {
    switch (name) {
      case 'AssetConversionApi_get_reserves': {
        const [a1, a2] = this.decodeArgs(name, data);
        const r = this.pairReserves(s, this.kindOf(a1), this.kindOf(a2));
        return this.encodeOutput(name, r && r[0] > 0n && r[1] > 0n ? r : null);
      }
      case 'AssetConversionApi_quote_price_exact_tokens_for_tokens':
      case 'AssetConversionApi_quote_price_tokens_for_exact_tokens': {
        const [a1, a2, amount, includeFee] = this.decodeArgs(name, data);
        const r = this.pairReserves(s, this.kindOf(a1), this.kindOf(a2));
        if (!r) return this.encodeOutput(name, null);
        const x = BigInt(amount.toString());
        const exactIn = name === 'AssetConversionApi_quote_price_exact_tokens_for_tokens';
        const res = !includeFee.isTrue ? (exactIn ? amm.quote(x, r[0], r[1]) : amm.quote(x, r[1], r[0]))
          : exactIn ? amm.amountOut(x, r[0], r[1]) : amm.amountIn(x, r[0], r[1]);
        return this.encodeOutput(name, res.ok ? res.v : null);
      }
      case 'TransactionPaymentApi_query_info':
        return this.encodeOutput(name, { weight: { refTime: 1_000_000_000, proofSize: 10_000 }, class: 'Normal', partialFee: FEE });
      default:
        return null;
    }
  }

  // ---- storage ----------------------------------------------------------------

  private valueType(entry: any): string {
    const t = entry.meta.type;
    return this.registry.createLookupType(t.isMap ? t.asMap.value : t.asPlain);
  }

  /** The storage key (the decorated entry returns it length-prefixed). */
  private key(entry: any, keyArgs: unknown[]): string {
    return u8aToHex(compactStripLength(entry(...keyArgs))[1]).toLowerCase();
  }

  private put(m: Map<string, string>, entry: any, keyArgs: unknown[], value: unknown): void {
    m.set(this.key(entry, keyArgs), this.registry.createType(this.valueType(entry), value).toHex());
  }

  private encodeStorage(s: LedgerState, number: number, eventsHex: string): Map<string, string> {
    const q = this.d.query;
    const m = new Map<string, string>();
    let usdtSupply = s.reserves ? s.reserves[1] : 0n;
    let usdtAccounts = s.reserves ? 1 : 0;
    for (const [pub, a] of s.accounts) {
      usdtSupply += a.usdt;
      if (a.usdt > 0n) usdtAccounts += 1;
      this.put(m, q.system.account, [pub], {
        nonce: a.nonce, consumers: consumers(a), providers: a.free + a.reserved > 0n ? 1 : 0, sufficients: a.usdt > 0n ? 1 : 0,
        data: { free: a.free, reserved: a.reserved, frozen: a.frozen, flags: 0 },
      });
      if (a.usdt > 0n) this.put(m, q.assets.account, [USDT_ID, pub], { balance: a.usdt, status: 'Liquid', reason: { Sufficient: null }, extra: null });
      if (a.lp > 0n) this.put(m, q.poolAssets.account, [LP_ID, pub], { balance: a.lp, status: 'Liquid', reason: { Consumer: null }, extra: null });
    }
    const details = (supply: bigint, minBalance: bigint, isSufficient: boolean, accounts: number) => ({
      owner: ASSET_OWNER, issuer: ASSET_OWNER, admin: ASSET_OWNER, freezer: ASSET_OWNER, supply, deposit: 0, minBalance,
      isSufficient, accounts, sufficients: isSufficient ? accounts : 0, approvals: 0, status: 'Live',
    });
    this.put(m, q.assets.asset, [USDT_ID], details(usdtSupply, USDT_MIN, true, usdtAccounts));
    this.put(m, q.assets.metadata, [USDT_ID], { deposit: 0, name: 'Test USDT', symbol: 'tUSDT', decimals: 6, isFrozen: false });
    if (s.reserves) {
      this.put(m, q.assetConversion.pools, [['Native', { WithId: USDT_ID }]], { lpToken: LP_ID });
      const holders = [...s.accounts.values()].filter((a) => a.lp > 0n).length;
      this.put(m, q.poolAssets.asset, [LP_ID], details(s.lpSupply, 1n, false, holders));
    }
    m.set(this.key(q.system.events, []), eventsHex);
    this.put(m, q.system.number, [], number);
    return m;
  }

  // ---- events ------------------------------------------------------------------

  private encodeEvent(section: string, method: string, data: Record<string, unknown>): Uint8Array {
    const ev = (this.d.events as any)[section][method];
    const pallet = this.registry.metadata.pallets.find((pl) => pl.name.toString().toLowerCase() === section.toLowerCase())!;
    const fields = ev.meta.fields as Array<{ name: { unwrap(): { toString(): string } }; type: unknown }>;
    const parts = fields.map((f) => {
      const camel = f.name.unwrap().toString().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      return this.registry.createType(this.registry.createLookupType(f.type as never), data[camel] as never).toU8a();
    });
    return u8aConcat(Uint8Array.of(pallet.index.toNumber(), ev.meta.index.toNumber()), ...parts);
  }

  private encodeEvents(records: Array<{ index: number; section: string; method: string; data: Record<string, unknown> }>): string {
    const evType = (this.d.query.system.events as any).meta.type.asPlain;
    const recType = this.registry.lookup.getSiType(evType).def.asSequence.type;
    const phaseType = this.registry.lookup.getSiType(recType).def.asComposite.fields[0]!.type;
    const phaseName = this.registry.createLookupType(phaseType);
    const parts = records.map((r) => u8aConcat(
      this.registry.createType(phaseName, { ApplyExtrinsic: r.index }).toU8a(),
      this.encodeEvent(r.section, r.method, r.data),
      Uint8Array.of(0), // no topics
    ));
    return u8aToHex(u8aConcat(compactToU8a(records.length), ...parts));
  }

  private moduleError(name: string): unknown {
    const pallet = this.registry.metadata.pallets.find((pl) => pl.name.toString() === 'AssetConversion')!;
    const idx = (this.d.errors as any).assetConversion[name].meta.index.toNumber();
    return { Module: { index: pallet.index.toNumber(), error: u8aToHex(Uint8Array.of(idx, 0, 0, 0)) } };
  }

  // ---- blocks ------------------------------------------------------------------

  private produceBlock(applied: Array<{ hex: string; events: Array<{ section: string; method: string; data: Record<string, unknown> }> }>): Block {
    const parent = this.best();
    const number = parent.number + 1;
    const timestamp = this.registry.createType('Extrinsic', this.d.tx.timestamp.set(1_700_000_000_000 + number * 6000)).toHex();
    const extrinsics = [timestamp, ...applied.map((a) => a.hex)];
    const dispatchInfo = { weight: { refTime: 1_000_000_000, proofSize: 10_000 }, class: 'Normal', paysFee: 'Yes' };
    const records = [
      { index: 0, section: 'system', method: 'ExtrinsicSuccess', data: { dispatchInfo: { ...dispatchInfo, class: 'Mandatory', paysFee: 'No' } } },
      ...applied.flatMap((a, i) => a.events.map((e) => ({ index: i + 1, ...e, data: e.method.startsWith('Extrinsic') ? { ...e.data, dispatchInfo } : e.data }))),
    ];
    const state = cloneState(this.state);
    const header: HeaderJson = {
      parentHash: parent.hash, number: `0x${number.toString(16)}`,
      stateRoot: blake2AsHex(`state:${number}:${JSON.stringify([...state.accounts].map(([k, v]) => [k, v.free.toString(), v.usdt.toString(), v.lp.toString()]))}`),
      extrinsicsRoot: blake2AsHex(u8aConcat(...extrinsics.map((x) => hexToU8a(x)))),
      digest: { logs: [] },
    };
    const hash = this.registry.createType('Header', header).hash.toHex();
    const block: Block = { number, hash, header, extrinsics, state, storage: this.encodeStorage(state, number, this.encodeEvents(records)) };
    this.blocks.push(block);
    this.byHash.set(hash, block);
    for (const c of this.conns) {
      for (const [sub, s] of c.subs) {
        if (s.kind === 'newHead') this.notify(c, 'chain_newHead', sub, header);
        else if (s.kind === 'allHead') this.notify(c, 'chain_allHead', sub, header);
        else if (s.kind === 'storage') {
          const changes = (s.keys ?? []).filter((k) => block.storage.get(k) !== parent.storage.get(k)).map((k) => [k, block.storage.get(k) ?? null]);
          if (changes.length > 0) this.notify(c, 'state_storage', sub, { block: hash, changes });
        }
      }
    }
    return block;
  }

  private finalize(n: number): void {
    if (n <= this.finalized) return;
    this.finalized = n;
    const b = this.blocks[n]!;
    for (const c of this.conns) for (const [sub, s] of c.subs) if (s.kind === 'finalizedHead') this.notify(c, 'chain_finalizedHead', sub, b.header);
  }

  private scheduleAuto(): void {
    if (this.stopped) return;
    this.auto = this.timers.setTimeout(() => {
      this.auto = null;
      if (this.stopped) return;
      if (this.pending.length === 0 && this.inclusion === null) this.tick();
      this.scheduleAuto();
    }, this.opts.blockTimeMs);
  }

  // ---- transactions ---------------------------------------------------------------

  /** Pool-level validation (what a node checks before a transaction enters its pool). */
  private accept(hex: string): { pending: Pending } | { error: { code: number; message: string } } {
    const invalid = (why: string) => ({ error: { code: 1010, message: `Invalid Transaction: ${why}` } });
    let ext: GenericExtrinsic;
    try { ext = this.registry.createType('Extrinsic', hex); } catch (e) {
      return { error: { code: 1002, message: `Verification Error: could not decode: ${e instanceof Error ? e.message : String(e)}` } };
    }
    if (!ext.isSigned) return invalid('Transaction call is not expected');
    const who = u8aToHex(decodeAddress(ext.signer.toString())).toLowerCase();
    const best = this.best().number;
    let checkpoint = this.blocks[0]!.hash;
    let death: number | null = null;
    if (ext.era.isMortalEra) {
      const birth = ext.era.asMortalEra.birth(best);
      death = ext.era.asMortalEra.death(best);
      if (best >= death) return invalid('Transaction is outdated');
      const b = this.blocks[birth];
      if (!b) return invalid('Transaction has an ancient birth block');
      checkpoint = b.hash;
    }
    if (!this.verify(ext, checkpoint)) return invalid('Transaction has a bad signature');
    const acct = this.account(who);
    const expected = acct.nonce + this.pending.filter((x) => x.who === who).length;
    const nonce = ext.nonce.toNumber();
    if (nonce < expected) return invalid('Transaction is outdated');
    if (nonce > expected) return invalid('Transaction will be valid in the future');
    if (acct.free - acct.frozen < FEE || acct.free - FEE < ED) return invalid('Inability to pay some fees (e.g. account balance too low)');
    const pending: Pending = { hex, txHash: blake2AsHex(hexToU8a(hex)), who, ext, watcher: null, death };
    this.pending.push(pending);
    this.scheduleInclusion();
    return { pending };
  }

  /**
   * The signature over method ++ extra ++ additional, built here from the
   * extrinsic's own bytes (not with the library's payload class the wallet
   * used), so a signer that signs the wrong thing is refused.
   */
  private verify(ext: GenericExtrinsic, checkpoint: string): boolean {
    const sig = (ext as any).inner.signature;
    const full: Uint8Array = sig.toU8a();
    // signer ++ MultiSignature (type byte and signature) ++ the extensions' explicit fields
    const lead = sig.signer.toU8a().length + sig.multiSignature.toU8a().length;
    const extra = full.subarray(lead);
    // CheckMetadataHash's additional-signed part: None for mode 0 (Disabled);
    // for mode 1 (Enabled) the runtime's own hash, or None when it has none.
    const mode = Number((ext as any).mode?.toNumber?.() ?? 0);
    const metadataHash = mode === 1 && this.metadataHash ? u8aConcat(Uint8Array.of(1), hexToU8a(this.metadataHash)) : Uint8Array.of(0);
    const additional = u8aConcat(
      bnToU8a(Number(this.fx.specVersion), { bitLength: 32 }),
      bnToU8a(3, { bitLength: 32 }), // transactionVersion of the start-up fake's runtime version
      hexToU8a(this.fx.genesisHash),
      hexToU8a(checkpoint),
      metadataHash,
    );
    const payload = u8aConcat(ext.method.toU8a(), extra, additional);
    const message = payload.length > 256 ? blake2AsU8a(payload) : payload;
    const raw: Uint8Array = sig.signature.toU8a(); // the bare 64-byte signature inside the MultiSignature
    try {
      return signatureVerify(message, raw, ext.signer.toString()).isValid;
    } catch {
      return false;
    }
  }

  private scheduleInclusion(): void {
    if (this.inclusion !== null || this.stopped || this.holding) return;
    this.inclusion = this.timers.setTimeout(() => { this.inclusion = null; this.includePending(); }, this.opts.inclusionDelayMs);
  }

  private includePending(): void {
    if (this.stopped || this.holding || this.pending.length === 0) return; // a hold set after the timer holds too
    // One whose era has ended is left out, as a node drops an outdated transaction from its pool.
    const inclusionBlock = this.best().number + 1;
    const batch = this.pending.filter((p) => p.death === null || inclusionBlock < p.death);
    this.pending = [];
    if (batch.length === 0) return;
    const applied: Array<{ hex: string; events: Array<{ section: string; method: string; data: Record<string, unknown> }> }> = [];
    const records: Array<Omit<Included, 'block' | 'blockHash'>> = [];
    if (this.frontRun) {
      const fr = this.frontRun;
      this.frontRun = null;
      const exactIn = fr.kind === 'exactIn';
      const assets: Asset[] = fr.from === 'PDEX' ? ['PDEX', 'USDT'] : ['USDT', 'PDEX'];
      const [rIn, rOut] = this.pairReserves(this.state, assets[0]!, assets[1]!) ?? [0n, 0n];
      const asked = amm.amountIn(fr.amount, rIn, rOut);
      const pays = exactIn ? fr.amount : asked.ok ? asked.v : 0n;
      const mover = this.state.accounts.get(MOVER) ?? { nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n };
      if (fr.from === 'PDEX') mover.free += pays + ED; else mover.usdt += pays + USDT_MIN;
      this.state.accounts.set(MOVER, mover);
      const path = fr.from === 'PDEX' ? ['Native', { WithId: USDT_ID }] : [{ WithId: USDT_ID }, 'Native'];
      const method = exactIn ? 'swapExactTokensForTokens' : 'swapTokensForExactTokens';
      const call = exactIn ? this.d.tx.assetConversion.swapExactTokensForTokens(path, fr.amount, 1, MOVER, true)
        : this.d.tx.assetConversion.swapTokensForExactTokens(path, fr.amount, pays, MOVER, true);
      const hex = this.registry.createType('Extrinsic', call).toHex();
      const r = this.dispatch(MOVER, method, { path: assets, ...(exactIn ? { amountIn: fr.amount, amountOutMin: 1n } : { amountOut: fr.amount, amountInMax: pays }), sendTo: MOVER, keepAlive: true });
      applied.push({ hex, events: [...r.events, r.ok ? { section: 'system', method: 'ExtrinsicSuccess', data: {} } : { section: 'system', method: 'ExtrinsicFailed', data: { dispatchError: r.errorJson } }] });
      records.push({ index: applied.length, txHash: blake2AsHex(hexToU8a(hex)), who: MOVER, call: `assetConversion.${method}`, args: {}, ok: r.ok, error: r.label, fee: 0n, events: applied[applied.length - 1]!.events });
    }
    for (const p of batch) {
      const acct = this.state.accounts.get(p.who) ?? { nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n };
      acct.free -= FEE;
      acct.nonce += 1;
      this.state.accounts.set(p.who, acct);
      const { section, method } = p.ext.method;
      // Only the pool calls are applied; any other call (the bridge send, a batch) is included as not supported.
      const args = section === 'assetConversion' ? this.callArgs(p.ext) : {};
      const r = section === 'assetConversion' ? this.dispatch(p.who, method, args)
        : { ok: false, events: [], errorJson: { Other: null }, label: 'other.CallNotSupportedByFake' };
      const events = [
        ...r.events,
        { section: 'transactionPayment', method: 'TransactionFeePaid', data: { who: p.who, actualFee: FEE, tip: 0n } },
        r.ok ? { section: 'system', method: 'ExtrinsicSuccess', data: {} } : { section: 'system', method: 'ExtrinsicFailed', data: { dispatchError: r.errorJson } },
      ];
      applied.push({ hex: p.hex, events });
      records.push({ index: applied.length, txHash: p.txHash, who: p.who, call: `${section}.${method}`, args, ok: r.ok, error: r.label, fee: FEE, events });
    }
    const block = this.produceBlock(applied);
    for (const r of records) this.included.push({ ...r, block: block.number, blockHash: block.hash });
    for (const p of batch) if (p.watcher) this.notify(p.watcher.conn, 'author_extrinsicUpdate', p.watcher.sub, { inBlock: block.hash });
    this.timers.setTimeout(() => {
      if (this.stopped) return;
      this.finalize(block.number);
      for (const p of batch) if (p.watcher) this.notify(p.watcher.conn, 'author_extrinsicUpdate', p.watcher.sub, { finalized: block.hash });
    }, this.opts.finalityDelayMs);
  }

  /** The call's arguments by camelCase name; NativeOrWithId as 'PDEX' / 'USDT' (null: another asset). */
  private callArgs(ext: GenericExtrinsic): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const call = ext.method;
    call.meta.args.forEach((a, i) => {
      const name = a.name.toString().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      const v: any = call.args[i];
      if (name === 'path') out[name] = [...v].map((x: any) => this.kindOf(x));
      else if (name === 'asset1' || name === 'asset2') out[name] = this.kindOf(v);
      else if (name === 'keepAlive') out[name] = v.isTrue;
      else if (['sendTo', 'mintTo', 'withdrawTo'].includes(name)) out[name] = v.toHex().toLowerCase();
      else out[name] = BigInt(v.toString());
    });
    return out;
  }

  // ---- dispatch: pallet-asset-conversion 27.0.0 behaviour --------------------------

  private dispatch(who: string, method: string, a: Record<string, unknown>): { ok: boolean; events: Array<{ section: string; method: string; data: Record<string, unknown> }>; errorJson: unknown; label: string | null } {
    const work = cloneState(this.state);
    try {
      const events = this.apply(work, who, method, a);
      this.state = work;
      return { ok: true, events, errorJson: null, label: null };
    } catch (e) {
      if (!(e instanceof DispatchFailure)) throw e;
      return { ok: false, events: [], errorJson: e.json, label: e.label };
    }
  }

  private pallet(name: string): never { throw new DispatchFailure(this.moduleError(name), `assetConversion.${name}`); }
  private token(name: string): never { throw new DispatchFailure({ Token: name }, `token.${name}`); }

  private acct(s: LedgerState, pub: string): AccountState {
    let a = s.accounts.get(pub);
    if (!a) { a = { nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n }; s.accounts.set(pub, a); }
    return a;
  }

  /**
   * fungibles withdraw with Preservation Preserve (keepAlive) or Expendable.
   * PDEX, keepAlive: the pallet's own reducible-balance check gives NotExpendable.
   * PDEX, Expendable: pallet_balances keeps the ED untouchable while the account
   * cannot drop its provider (it has a consumer: pool shares, a lock or a
   * reserve), so the withdrawal is FundsUnavailable; otherwise a balance left
   * under the ED is dust: free goes to 0 and, with no sufficient (tUSDT) or
   * shares left, the account is removed and its nonce starts again from 0.
   */
  private withdraw(s: LedgerState, pub: string, asset: Asset, amount: bigint, keepAlive: boolean): void {
    const a = this.acct(s, pub);
    if (asset === 'PDEX') {
      const floor = a.frozen > ED ? a.frozen : ED;
      if (amount > a.free - a.frozen) this.token('FundsUnavailable');
      if (keepAlive && a.free - amount < floor) this.token('NotExpendable');
      if (!keepAlive && consumers(a) > 0 && a.free - amount < floor) this.token('FundsUnavailable');
      a.free -= amount;
      if (a.free < ED) {
        a.free = 0n;
        if (a.usdt === 0n && a.lp === 0n && a.reserved === 0n) s.accounts.delete(pub);
      }
    } else {
      if (amount > a.usdt) this.token('FundsUnavailable');
      if (keepAlive && a.usdt - amount < USDT_MIN) this.token('NotExpendable');
      a.usdt -= amount;
    }
  }

  private deposit(s: LedgerState, pub: string, asset: Asset, amount: bigint): void {
    const a = this.acct(s, pub);
    if (asset === 'PDEX') {
      if (a.free === 0n && amount < ED) this.pallet('BelowMinimum');
      a.free += amount;
    } else {
      if (a.usdt === 0n && amount < USDT_MIN) this.pallet('BelowMinimum');
      a.usdt += amount;
    }
  }

  private apply(s: LedgerState, who: string, method: string, a: Record<string, unknown>): Array<{ section: string; method: string; data: Record<string, unknown> }> {
    const kind = (x: Asset) => (x === 'PDEX' ? { Native: null } : { WithId: USDT_ID });
    const minBal = (x: Asset) => (x === 'PDEX' ? ED : USDT_MIN);
    const unwrap = <T>(r: amm.Res<T>): T => (r.ok ? r.v : this.pallet(r.e));
    const poolId = [kind('PDEX'), kind('USDT')];
    if (method === 'swapExactTokensForTokens' || method === 'swapTokensForExactTokens') {
      const exactIn = method === 'swapExactTokensForTokens';
      const path = a.path as Array<Asset | null>;
      const limit = (exactIn ? a.amountOutMin : a.amountInMax) as bigint;
      const amount = (exactIn ? a.amountIn : a.amountOut) as bigint;
      if (amount === 0n || limit === 0n) this.pallet('ZeroAmount');
      if (path.length < 2) this.pallet('InvalidPath');
      if (path[0] === path[1] && path[0] !== null) this.pallet('NonUniquePath');
      const from = path[0] ?? null;
      const to = path[1] ?? null;
      if (path.length !== 2 || from === null || to === null || !s.reserves) this.pallet('PoolNotFound');
      const [rIn, rOut] = this.pairReserves(s, from, to)!;
      if (rIn === 0n || rOut === 0n) this.pallet('ZeroLiquidity');
      const amountIn = exactIn ? amount : unwrap(amm.amountIn(amount, rIn, rOut));
      const amountOut = exactIn ? unwrap(amm.amountOut(amount, rIn, rOut)) : amount;
      if (exactIn && amountOut < limit) this.pallet('ProvidedMinimumNotSufficientForSwap');
      if (!exactIn && amountIn > limit) this.pallet('ProvidedMaximumNotSufficientForSwap');
      this.withdraw(s, who, from, amountIn, a.keepAlive as boolean);
      // credit_swap pays the output with keep_alive, so the pool keeps the out token minimum (DECISIONS 256).
      if (rOut - amountOut < minBal(to)) this.token('NotExpendable');
      const r = s.reserves!;
      s.reserves = from === 'PDEX' ? [r[0] + amountIn, r[1] - amountOut] : [r[0] - amountOut, r[1] + amountIn];
      this.deposit(s, a.sendTo as string, to, amountOut);
      return [{ section: 'assetConversion', method: 'SwapExecuted', data: { who, sendTo: a.sendTo, amountIn, amountOut, path: [[kind(from), amountIn], [kind(to), amountOut]] } }];
    }
    if (method === 'addLiquidity' || method === 'removeLiquidity') {
      if (a.asset1 !== 'PDEX' || a.asset2 !== 'USDT') this.pallet('InvalidAssetPair');
      if (!s.reserves) this.pallet('PoolNotFound');
      const [r1, r2] = s.reserves!;
      if (method === 'addLiquidity') {
        const res = unwrap(amm.addLiquidity({
          desired1: a.amount1Desired as bigint, desired2: a.amount2Desired as bigint, min1: a.amount1Min as bigint, min2: a.amount2Min as bigint,
          reserve1: r1, reserve2: r2, supply: s.lpSupply, minBalance1: ED, minBalance2: USDT_MIN,
        }));
        this.withdraw(s, who, 'PDEX', res.amount1, true);
        this.withdraw(s, who, 'USDT', res.amount2, true);
        s.reserves = [r1 + res.amount1, r2 + res.amount2];
        s.lpSupply += res.minted;
        this.acct(s, a.mintTo as string).lp += res.minted;
        return [{ section: 'assetConversion', method: 'LiquidityAdded', data: { who, mintTo: a.mintTo, poolId, amount1Provided: res.amount1, amount2Provided: res.amount2, lpToken: LP_ID, lpTokenMinted: res.minted } }];
      }
      const burn = a.lpTokenBurn as bigint;
      const res = unwrap(amm.removeLiquidity({
        burn, min1: a.amount1MinReceive as bigint, min2: a.amount2MinReceive as bigint, reserve1: r1, reserve2: r2, supply: s.lpSupply, minBalance1: ED, minBalance2: USDT_MIN,
      }));
      const holder = this.acct(s, who);
      if (holder.lp < burn) this.token('FundsUnavailable');
      holder.lp -= burn;
      s.lpSupply -= burn;
      s.reserves = [r1 - res.amount1, r2 - res.amount2];
      this.deposit(s, a.withdrawTo as string, 'PDEX', res.amount1);
      this.deposit(s, a.withdrawTo as string, 'USDT', res.amount2);
      return [{ section: 'assetConversion', method: 'LiquidityRemoved', data: { who, withdrawTo: a.withdrawTo, poolId, amount1: res.amount1, amount2: res.amount2, lpToken: LP_ID, lpTokenBurned: burn, withdrawalFee: 0 } }];
    }
    throw new DispatchFailure({ Other: null }, `assetConversion.${method}NotSupportedByFake`);
  }
}

/** frame_system consumer references: the non-sufficient pool share token, and a lock or reserve on PDEX. */
function consumers(a: AccountState): number {
  return (a.lp > 0n ? 1 : 0) + (a.frozen > 0n || a.reserved > 0n ? 1 : 0);
}

/** The ledger the flows start from: a pool at 0.5 tUSDT per PDEX, and one funded account (1,000 PDEX and 500 tUSDT unless a test sets
 * others) that holds 1% of the pool shares. */
export function defaultSeed(user: string, { poolShares = true, free = 1000n * PDEX_UNIT, usdt = 500n * USDT_UNIT }: { poolShares?: boolean; free?: bigint; usdt?: bigint } = {}): Seed {
  const reserves: [bigint, bigint] = [2_000_000n * PDEX_UNIT, 1_000_000n * USDT_UNIT];
  const lpSupply = 1_414_213_562_373_095n; // isqrt(reserves product), as a first deposit would have minted (+ the 100 kept)
  return {
    reserves,
    lpSupply,
    accounts: {
      [user.toLowerCase()]: { free, usdt, lp: poolShares ? lpSupply / 100n : 0n },
    },
  };
}
