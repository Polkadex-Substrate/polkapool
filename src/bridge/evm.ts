import { walletToken, type BridgeConfig } from '../config/bridge.ts';
import type { Route } from './polkadex.ts';
import { address, addressWord, asciiHex, bytesCall, call, hex, returnedAddress, returnedBytes, sendCall, SENT_TOPIC, uint, word, type EvmSend } from './abi.ts';

export interface Eip1193<ExtraRequest = never> {
  request(args: { method: string; params?: unknown[] } | ExtraRequest): Promise<any>;
  on?(event: string, listener: (...args: any[]) => void): void;
  removeListener?(event: string, listener: (...args: any[]) => void): void;
}
export type Rpc = (method: string, params: unknown[]) => Promise<any>;
export interface EvmTransaction { from: string; to: string; data: string; value: string }
/** The sender's nonce of a sent transaction, and the first block a transaction using it can be in (audit MON-10). */
export interface EvmNonce { nonce: number; since: number }
/**
 * What used a nonce (audit MON-10): 'pending' while no final transaction has
 * used it, or when the saved one did; 'replaced' by the same call under another
 * reference (sped up); 'cancelled' by a different transaction; 'unknown' when
 * a final transaction used it but which one could not be read.
 */
export type EvmReplacement = { kind: 'pending' | 'unknown' } | { kind: 'replaced' | 'cancelled'; hash: string };
const REFERENCE = /^0x[0-9a-fA-F]{64}$/;
const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
export interface EvmQuote {
  token: string; tokenFee: bigint; value: bigint; allowance: bigint; balance: bigint;
  nativeBalance: bigint; gasFee: bigint; approvalGasFee: bigint; approval: EvmTransaction | null; send: EvmTransaction;
}
/** Only errors before eth_sendTransaction cross this boundary. A rejection
 * after that request may have lost a broadcast response and stays unknown. */
export class SubmissionNotStarted extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'move.unavailable', { cause });
    this.name = 'SubmissionNotStarted';
  }
}
/**
 * How often an HTTP 429 (the node's rate limit) is tried again, and how to
 * wait between tries: told the method and how many tries it has made.
 */
export interface RpcRetry { retries: number; wait: (ms: number, method: string, tried: number) => Promise<void> }
/**
 * JSON-RPC over HTTP, 15 s a try. An HTTP error, a JSON-RPC error or another
 * request's reply is 'move.rpc'. With a retry policy, an HTTP 429 on a read
 * can be tried again. The suggested wait is Retry-After (at most 60 s) or
 * 1, 2, 4, 8 s, with the 429 answer's body cancelled first. A send (any
 * eth_send* method) is never sent again: a 429 on it is 'move.rpc' at once
 * (review of #190).
 */
export function publicRpc(url: string, retry?: RpcRetry): Rpc {
  let id = 0;
  return async (method, params) => {
    const requestId = ++id;
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }), signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 429 && retry && attempt < retry.retries && !method.startsWith('eth_send')) {
        const after = response.headers.get('Retry-After') ?? '';
        await response.body?.cancel();
        await retry.wait(/^\d+$/.test(after) ? Math.min(Number(after), 60) * 1000 : 1000 * 2 ** attempt, method, attempt + 1);
        continue;
      }
      // The message stays move.rpc; the status or JSON-RPC error is the cause, for a caller that tells a rate limit or a range refusal apart (#335).
      // A gateway may say the reason only in `data` (the public Sepolia gateway's range refusal is -32602 invalid params): it rides along, at most 500 characters.
      if (!response.ok) throw new Error('move.rpc', { cause: { status: response.status } });
      const body = await response.json();
      if (body.id !== requestId) throw new Error('move.rpc');
      if (body.error) {
        const { code, message, data } = body.error;
        throw new Error('move.rpc', { cause: data === undefined ? { code, message } : { code, message, data: (typeof data === 'string' ? data : JSON.stringify(data)).slice(0, 500) } });
      }
      if (!('result' in body)) throw new Error('move.rpc');
      return body.result;
    }
  };
}
export class EvmBridge {
  readonly config: Readonly<BridgeConfig>;
  readonly rpc: Rpc;
  constructor(config: Readonly<BridgeConfig>, rpc: Rpc) { this.config = config; this.rpc = rpc; }
  async identity(): Promise<void> {
    if (BigInt(await this.rpc('eth_chainId', [])) !== BigInt(this.config.chainId)) throw new Error('move.wrongNetwork');
  }
  async read(to: string, data: string, from?: string, at = 'latest'): Promise<string> {
    return this.rpc('eth_call', [{ to, data, ...(from ? { from } : {}) }, at]);
  }
  /** Read the configured assets from the same retrying node as Move. No wallet RPC. */
  async walletBalances(who: string) {
    const pdexToken = walletToken(this.config, 'PDEX'), usdtToken = walletToken(this.config, 'USDT');
    if (!pdexToken || !usdtToken) throw new Error('move.routeMismatch');
    await this.identity();
    const query = call('balanceOf(address)', addressWord(who));
    const [pdex, usdt, gas] = await Promise.all([
      this.read(pdexToken.address, query),
      this.read(usdtToken.address, query),
      this.rpc('eth_getBalance', [who, 'latest']),
    ]);
    const validWord = (v: unknown) => typeof v === 'string' && /^0x[0-9a-f]{64}$/i.test(v);
    if (!validWord(pdex) || !validWord(usdt) || typeof gas !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(gas)) throw new Error('move.rpc');
    return { pdex: uint(pdex), usdt: uint(usdt), gas: BigInt(gas) };
  }
  /** Read both counters from the same block on the configured HFT proxy.
   * The USDT underlying token does not own the bridge's payout limit. */
  async dailyRemaining(route: Route): Promise<bigint> {
    if (route.contract !== this.config.tokens[route.asset].toLowerCase()) throw new Error('move.routeMismatch');
    await this.identity();
    const block = await this.rpc('eth_blockNumber', []);
    if (typeof block !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(block)) throw new Error('move.rpc');
    const counter = async (name: string) => {
      const data = await this.read(route.contract, call(name), undefined, block);
      if (typeof data !== 'string' || !/^0x[0-9a-f]{64}$/i.test(data)) throw new Error('move.rpc');
      return uint(data);
    };
    const [cap, used] = await Promise.all([counter('dailyCap()'), counter('usedToday()')]);
    // A reduced limit can be below what the contract has already paid.
    return used < cap ? cap - used : 0n;
  }
  async checkRoute(route: Route): Promise<string> {
    await this.identity();
    if (await this.rpc('eth_getCode', [route.contract, 'latest']) === '0x') throw new Error('move.routeMismatch');
    const host = returnedAddress(await this.read(route.contract, call('host()')));
    if (host !== address(this.config.host)) throw new Error('move.routeMismatch');
    const peer = returnedBytes(await this.read(route.contract, bytesCall('supportedChain(bytes)', asciiHex(this.config.stateMachine))));
    if (peer !== this.config.palletId) throw new Error('move.routeMismatch');
    if (uint(await this.read(route.contract, call('paused()'))) !== 0n || uint(await this.read(host, call('frozen()'))) !== 0n) throw new Error('move.paused');
    const token = route.asset === 'PDEX' ? route.contract : returnedAddress(await this.read(route.contract, call('underlying()')));
    if (Number(uint(await this.read(token, call('decimals()')))) !== route.evmDecimals) throw new Error('move.routeMismatch');
    // The wallet panel and "Add to wallet" use the configured token, so it must be the one the bridge contract moves.
    const held = walletToken(this.config, route.asset);
    if (held?.address.toLowerCase() !== token.toLowerCase() || held.decimals !== route.evmDecimals) throw new Error('move.routeMismatch');
    return token;
  }
  /**
   * The token issuer's block list (Tether's `isBlackListed(address)`, PRD
   * FR-B10, LLD 3.8). Never a pass on doubt: a token the configuration does
   * not mark as supported is not asked, and a revert or an answer that is not
   * a boolean is 'notChecked'.
   */
  async blockList(token: string, who: string, supported: boolean): Promise<'clear' | 'listed' | 'notChecked'> {
    if (!supported) return 'notChecked';
    try {
      const v = uint(await this.read(token, call('isBlackListed(address)', addressWord(who))));
      return v === 0n ? 'clear' : v === 1n ? 'listed' : 'notChecked';
    } catch { return 'notChecked'; }
  }
  async quote(route: Route, sender: string, recipient: string, amount: bigint): Promise<EvmQuote> {
    const token = await this.checkRoute(route);
    const dest = asciiHex(this.config.stateMachine);
    // Unreadable fees are never replaced with zero. A configured zero is valid.
    const fee = await this.read(route.contract, bytesCall('feeOf(bytes)', dest));
    const unit = uint(fee, 2);
    if (uint(fee) !== 1n || unit === 0n || amount % unit !== 0n) throw new Error('move.feeUnavailable');
    returnedAddress(await this.read(route.contract, call('feeCollector()')));
    const tokenFee = uint(fee, 1), total = amount + tokenFee;
    const params: EvmSend = { dest, to: recipient, amount, timeout: this.config.timeoutSeconds, relayerFee: this.config.relayerFee };
    // The host charges a request only its relayer fee: Hyperbridge's hosts on
    // Sepolia and Ethereum have no per-byte fee (issue #193, DECISIONS 284).
    // So the subsidised route is free exactly when the configured relayer fee
    // is zero. Uniswap's quote(0) reverts, so do not call it for this case.
    // A failed nonzero quote is never treated as free.
    const free = this.config.relayerFee === 0n;
    const value = free ? 0n : uint(await this.read(route.contract, sendCall('quote', params), sender));
    if (!free && value === 0n) throw new Error('move.nativeFeeUnavailable');
    const [balance, allowance, nativeBalance, gasPrice] = await Promise.all([
      this.read(token, call('balanceOf(address)', addressWord(sender))),
      token === route.contract ? Promise.resolve(`0x${word(total)}`) : this.read(token, call('allowance(address,address)', addressWord(sender), addressWord(route.contract))),
      this.rpc('eth_getBalance', [sender, 'latest']), this.rpc('eth_gasPrice', []),
    ]);
    // A node refuses to estimate a send the wallet cannot make, with an error that names no reason. Say it here (#549).
    if (BigInt(nativeBalance) === 0n) throw new Error('move.noFeeToken');
    if (uint(balance) < total) throw new Error('move.balance');
    const approval = uint(allowance) < total
      ? { from: sender, to: token, data: call('approve(address,uint256)', addressWord(route.contract), word(uint(allowance) === 0n ? total : 0n)), value: '0x0' } : null;
    const send = { from: sender, to: route.contract, data: sendCall('send', params), value: `0x${value.toString(16)}` };
    // Send simulation may require allowance first. Estimate it only after the
    // approval, then require a fresh send review; never guess a gas limit.
    const gas = approval ? 0n : BigInt(await this.rpc('eth_estimateGas', [send]));
    const approvalGas = approval ? BigInt(await this.rpc('eth_estimateGas', [approval])) : 0n;
    return { token, tokenFee, value, balance: uint(balance), allowance: uint(allowance), nativeBalance: BigInt(nativeBalance),
      gasFee: gas * BigInt(gasPrice), approvalGasFee: approvalGas * BigInt(gasPrice), approval, send };
  }
  async send(provider: Eip1193, tx: EvmTransaction, beforeWallet: () => void = () => {}): Promise<string> {
    const walletMatches = async (): Promise<void> => {
      const chain = await provider.request({ method: 'eth_chainId' });
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (BigInt(chain) !== BigInt(this.config.chainId)) throw new Error('move.wrongNetwork');
      if (!Array.isArray(accounts) || accounts[0]?.toLowerCase() !== tx.from.toLowerCase()) throw new Error('move.accountChanged');
    };
    try {
      beforeWallet();
      await this.identity();
      await walletMatches();
      // Simulation can take long enough for the user to cancel, change account
      // or leave the page. Recheck both the wallet and the controller afterward.
      await this.rpc('eth_estimateGas', [tx]);
      await walletMatches();
      beforeWallet();
    } catch (e) { throw new SubmissionNotStarted(e); }
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ ...tx, chainId: `0x${this.config.chainId.toString(16)}` }] });
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('move.unknown');
    return hash;
  }
  async receipt(hash: string, expected: EvmTransaction): Promise<any | null> {
    await this.identity();
    const r = await this.rpc('eth_getTransactionReceipt', [hash]);
    if (!r) return null;
    const final = await this.rpc('eth_getBlockByNumber', ['finalized', false]);
    if (!final || BigInt(final.number) < BigInt(r.blockNumber)) return null;
    const block = await this.rpc('eth_getBlockByNumber', [r.blockNumber, false]);
    if (!block || block.hash !== r.blockHash) return null;
    const tx = await this.rpc('eth_getTransactionByHash', [hash]);
    if (!tx || address(tx.from) !== address(expected.from) || address(tx.to) !== address(expected.to)
      || tx.input.toLowerCase() !== expected.data.toLowerCase() || BigInt(tx.value) !== BigInt(expected.value)) throw new Error('move.changed');
    if (BigInt(r.status) !== 1n) throw new Error('move.failed');
    return r;
  }
  /**
   * What a typed reference names (audit UI-2): 'found' only when the node
   * knows a transaction under it with the saved sender, contract, data and
   * value; 'missing' when it knows none; 'other' for anything else.
   */
  async match(hash: string, expected: EvmTransaction): Promise<'found' | 'missing' | 'other'> {
    await this.identity();
    const tx = await this.rpc('eth_getTransactionByHash', [hash]);
    if (!tx) return 'missing';
    try {
      return same(tx.from, expected.from) && same(tx.to, expected.to) && same(tx.input, expected.data)
        && BigInt(tx.value) === BigInt(expected.value) ? 'found' : 'other';
    } catch { return 'other'; }
  }
  /**
   * The sender's nonce of a sent transaction, read once (audit MON-10), with
   * the block to start looking from: its block when it is in one, else the
   * current head. Null while the node does not know the reference.
   */
  async nonce(hash: string, expected: EvmTransaction): Promise<EvmNonce | null> {
    await this.identity();
    const tx = await this.rpc('eth_getTransactionByHash', [hash]);
    if (!tx) return null;
    if (!same(tx.from, expected.from)) throw new Error('move.changed');
    const since = tx.blockNumber ? tx.blockNumber : await this.rpc('eth_blockNumber', []);
    return { nonce: Number(BigInt(tx.nonce)), since: Number(BigInt(since)) };
  }
  /**
   * Which final transaction used the saved nonce (audit MON-10). The sender's
   * final transaction count passes the nonce in exactly one block; that block
   * is found by halving the range from `since` to the final head, and its
   * transaction with this sender and nonce is compared with the saved call.
   * Nothing is guessed: a count read before the nonce is known to be used
   * throws, and any later read that fails, or a block without such a
   * transaction, is 'unknown'.
   */
  async replacement(hash: string, expected: EvmTransaction, at: EvmNonce): Promise<EvmReplacement> {
    await this.identity();
    const nonce = BigInt(at.nonce), tag = (n: number): string => `0x${n.toString(16)}`;
    const used = async (block: string): Promise<boolean> => BigInt(await this.rpc('eth_getTransactionCount', [expected.from, block])) > nonce;
    if (!await used('finalized')) return { kind: 'pending' };
    try {
      const final = Number(BigInt((await this.rpc('eth_getBlockByNumber', ['finalized', false])).number));
      // Used before the place this move was sent from: not this nonce's story.
      if (at.since > final || (at.since > 0 && await used(tag(at.since - 1)))) return { kind: 'unknown' };
      let low = at.since, high = final;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (await used(tag(middle))) high = middle; else low = middle + 1;
      }
      const block = await this.rpc('eth_getBlockByNumber', [tag(low), true]);
      const tx = (block.transactions as any[]).find((t) => same(t.from, expected.from) && BigInt(t.nonce) === nonce);
      if (!tx || !REFERENCE.test(tx.hash)) return { kind: 'unknown' };
      if (same(tx.hash, hash)) return { kind: 'pending' };
      const call = same(tx.to, expected.to) && same(tx.input, expected.data) && BigInt(tx.value) === BigInt(expected.value);
      return { kind: call ? 'replaced' : 'cancelled', hash: tx.hash };
    } catch { return { kind: 'unknown' }; }
  }
  async sent(hash: string, tx: EvmTransaction): Promise<string | null> {
    const receipt = await this.receipt(hash, tx);
    if (!receipt) return null;
    const events = receipt.logs.filter((l: any) => l.address.toLowerCase() === tx.to.toLowerCase() && l.topics?.[0]?.toLowerCase() === SENT_TOPIC);
    if (events.length !== 1) throw new Error('move.unknown');
    const data = hex(events[0].data);
    if (data.length < 320) throw new Error('move.unknown');
    return `0x${data.slice(256, 320)}`;
  }
  async delivered(commitment: string): Promise<boolean> {
    await this.identity();
    if (!/^0x[0-9a-fA-F]{64}$/.test(commitment)) throw new Error('move.invalid');
    const result = await this.read(this.config.host, call('requestReceipts(bytes32)', hex(commitment)), undefined, 'finalized');
    return uint(result) !== 0n;
  }
}
