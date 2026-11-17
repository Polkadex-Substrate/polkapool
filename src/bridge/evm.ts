import type { BridgeConfig } from '../config/bridge.ts';
import type { Route } from './polkadex.ts';
import { address, addressWord, asciiHex, bytesCall, call, hex, returnedAddress, returnedBytes, sendCall, SENT_TOPIC, uint, word, type EvmSend } from './abi.ts';

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<any>;
  on?(event: string, listener: (...args: any[]) => void): void;
  removeListener?(event: string, listener: (...args: any[]) => void): void;
}
export type Rpc = (method: string, params: unknown[]) => Promise<any>;
export interface EvmTransaction { from: string; to: string; data: string; value: string }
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
export function publicRpc(url: string): Rpc {
  let id = 0;
  return async (method, params) => {
    const requestId = ++id;
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }), signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('move.rpc');
    const body = await response.json();
    if (body.id !== requestId || body.error || !('result' in body)) throw new Error('move.rpc');
    return body.result;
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
    // The subsidised route is explicitly free only when both fee components
    // are zero on chain/config. Uniswap's quote(0) reverts, so do not call it
    // for this case. A failed nonzero quote is never treated as free.
    const perByte = uint(await this.read(this.config.host, bytesCall('perByteFee(bytes)', dest)));
    const free = this.config.relayerFee === 0n && perByte === 0n;
    const value = free ? 0n : uint(await this.read(route.contract, sendCall('quote', params), sender));
    if (!free && value === 0n) throw new Error('move.nativeFeeUnavailable');
    const [balance, allowance, nativeBalance, gasPrice] = await Promise.all([
      this.read(token, call('balanceOf(address)', addressWord(sender))),
      token === route.contract ? Promise.resolve(`0x${word(total)}`) : this.read(token, call('allowance(address,address)', addressWord(sender), addressWord(route.contract))),
      this.rpc('eth_getBalance', [sender, 'latest']), this.rpc('eth_gasPrice', []),
    ]);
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
    const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
    try {
      return same(tx.from, expected.from) && same(tx.to, expected.to) && same(tx.input, expected.data)
        && BigInt(tx.value) === BigInt(expected.value) ? 'found' : 'other';
    } catch { return 'other'; }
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
