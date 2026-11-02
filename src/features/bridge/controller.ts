import type { AssetKey, PolkadexNetworkConfig } from '../../config/networks.ts';
import { checkSs58, type Blake2b512 } from '../../core/encoding/ss58.ts';
import { parseAmount } from '../../core/amounts/parse.ts';
import { spendableAsset, spendableNative } from '../../core/amounts/balances.ts';
import { bridgeBudget, convertAmount } from '../../core/bridge/amount.ts';
import type { ChainSession } from '../../chain/swapSession.ts';
import { address } from '../../bridge/abi.ts';
import type { MovePlan, Route } from '../../bridge/polkadex.ts';
import { EvmBridge, SubmissionNotStarted, type Eip1193, type EvmQuote, type EvmTransaction } from '../../bridge/evm.ts';
import type { SwapAccount, StorageLike } from '../swap/controller.ts';

export type Direction = 'in' | 'out';
export interface MoveForm { direction: Direction; asset: AssetKey; text: string; recipient: string }
export interface MoveReview {
  form: MoveForm; route: Route; sender: string; recipient: string; amount: bigint; received: bigint;
  tokenFee: bigint; networkFee: bigint; deliveryFee: bigint; callHex: string; plan: MovePlan | null;
  evm: EvmQuote | null; created: number;
}
export interface MoveRecord {
  id: string; network: string; form: MoveForm; sender: string; recipient: string;
  amount: string; received: string; route: Route; created: number; firstBlock: number;
  hash: string | null; commitment: string | null; evmTx: EvmTransaction | null; callHex: string;
  approval: boolean; state: 'unknown' | 'source' | 'delivery' | 'delivered' | 'approved' | 'failed';
}
export interface MoveSnapshot {
  form: MoveForm; evmAccount: string | null; account: string | null; review: MoveReview | null;
  busy: boolean; error: string | null; record: MoveRecord | null; saved: boolean;
}
export interface MoveDeps {
  net: Readonly<PolkadexNetworkConfig>; session: ChainSession; evm: EvmBridge; hash: Blake2b512;
  storage: StorageLike | null; now(): number; randomId(): string;
  allowed(direction: Direction): boolean;
  routeAllowed(direction: Direction): boolean;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}
const failure = (e: unknown): string => e instanceof Error && /^move\.[a-zA-Z]+$/.test(e.message) ? e.message : 'move.unavailable';
const fingerprint = (r: MoveReview): string => JSON.stringify({ ...r, created: 0, networkFee: 0n, evm: r.evm ? { ...r.evm, gasFee: 0n, approvalGasFee: 0n, nativeBalance: 0n, balance: 0n } : null }, (_, v) => typeof v === 'bigint' ? v.toString() : v);

export class MoveController {
  private d: MoveDeps;
  private account: SwapAccount | null = null;
  private provider: Eip1193 | null = null;
  private version = 0;
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private stopped = true;
  private polling = false;
  private offWallet: (() => void) | null = null;
  private offRuntime: (() => void) | null = null;
  private connecting = false;
  private s: MoveSnapshot;
  constructor(d: MoveDeps) {
    this.d = d;
    this.s = { form: { direction: 'in', asset: 'PDEX', text: '', recipient: '' }, evmAccount: null, account: null,
      review: null, busy: false, error: null, record: null, saved: true };
    try {
      const raw = d.storage?.getItem(this.key());
      if (raw) {
        const r = JSON.parse(raw) as MoveRecord;
        if (r.network === d.net.genesisHash && (r.form.direction === 'in' || r.form.direction === 'out')
          && (r.form.asset === 'PDEX' || r.form.asset === 'USDT') && /^\d+$/.test(r.amount) && /^\d+$/.test(r.received)
          && /^0x[0-9a-fA-F]+$/.test(r.callHex) && Number.isSafeInteger(r.firstBlock) && r.firstBlock >= 0 && Number.isSafeInteger(r.created)
          && (r.hash === null || /^0x[0-9a-fA-F]{64}$/.test(r.hash))) {
          r.route.tokenFee = BigInt(r.route.tokenFee);
          // Storage is a hint, never proof of source success or delivery.
          r.state = r.hash ? 'source' : r.state === 'failed' ? 'failed' : 'unknown'; r.commitment = null;
          this.s = { ...this.s, record: r, form: r.form };
        }
      }
    } catch { this.s.error = 'move.historyInvalid'; }
  }
  private key() { return `polkapool:v1:${this.d.net.id}:move`; }
  getSnapshot = (): MoveSnapshot => this.s;
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  private update(p: Partial<MoveSnapshot>): void { this.s = { ...this.s, ...p }; for (const cb of this.listeners) cb(); }
  private record(r: MoveRecord): void {
    let saved = false;
    try { if (this.d.storage) { this.d.storage.setItem(this.key(), JSON.stringify(r, (_, v) => typeof v === 'bigint' ? v.toString() : v)); saved = true; } } catch { /* user sees unsaved notice */ }
    this.update({ record: r, saved });
  }
  start(): void {
    this.stopped = false;
    this.offRuntime = this.d.session.onRuntimeChange(() => { this.version++; this.update({ review: null, error: 'move.changed' }); });
    void this.poll();
  }
  stop(): void {
    this.stopped = true; this.version++; this.offRuntime?.(); this.offWallet?.();
    if (this.timer !== null) this.d.clearTimeout(this.timer);
  }
  setAccount(a: SwapAccount | null): void {
    if (a?.address === this.account?.address) { this.account = a; return; }
    this.account = a; this.version++; this.update({ account: a?.address ?? null, review: null });
  }
  setForm(p: Partial<MoveForm>): void {
    if (this.s.busy || this.pending()) return;
    this.version++; this.update({ form: { ...this.s.form, ...p }, review: null, error: null });
  }
  pending(): boolean { return !!this.s.record && !['approved', 'failed', 'delivered'].includes(this.s.record.state); }
  allowsRoute(direction: Direction): boolean { return this.d.routeAllowed(direction); }
  async checkRoute(asset: AssetKey, combined = false): Promise<Route> {
    if (!this.d.allowed('out') || (combined && !this.allowsRoute('out')) || !this.d.session.bridge) throw new Error('move.paused');
    const route = await this.d.session.bridge.route(asset);
    await this.d.evm.checkRoute(route);
    return route;
  }
  async connect(provider: Eip1193 | null): Promise<void> {
    if (this.connecting || this.s.busy || this.stopped) return;
    if (!this.d.allowed(this.s.form.direction)) { this.update({ error: 'move.paused' }); return; }
    if (!provider) { this.update({ error: 'move.noEvmWallet' }); return; }
    this.connecting = true;
    const version = ++this.version;
    this.offWallet?.(); this.offWallet = null; this.provider = null;
    this.update({ busy: true, evmAccount: null, review: null, error: null });
    const valid = () => !this.stopped && version === this.version;
    try {
      await provider.request({ method: 'eth_requestAccounts' });
      if (!valid()) return;
      if (BigInt(await provider.request({ method: 'eth_chainId' })) !== BigInt(this.d.evm.config.chainId)) {
        if (!valid()) return;
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${this.d.evm.config.chainId.toString(16)}` }] });
      }
      // Switching networks can also switch accounts. The pre-switch response
      // cannot be used as the connected account for a transfer review.
      if (!valid()) return;
      const chain = await provider.request({ method: 'eth_chainId' });
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (!valid()) return;
      if (BigInt(chain) !== BigInt(this.d.evm.config.chainId)) throw new Error('move.wrongNetwork');
      const selected = address(accounts[0]);
      this.provider = provider;
      const changed = () => { this.version++; this.update({ evmAccount: null, review: null, error: 'move.accountChanged' }); };
      provider.on?.('accountsChanged', changed); provider.on?.('chainChanged', changed);
      this.offWallet = () => { provider.removeListener?.('accountsChanged', changed); provider.removeListener?.('chainChanged', changed); };
      this.update({ evmAccount: selected, review: null, error: null });
    } catch (e) { if (valid()) this.update({ error: failure(e) === 'move.unavailable' ? 'move.walletCancelled' : failure(e) }); }
    finally { this.connecting = false; this.update({ busy: false }); }
  }
  private async prepare(): Promise<MoveReview> {
    const d = this.d, chain = d.session.bridge, form = { ...this.s.form }, account = this.account, evmAccount = this.s.evmAccount;
    if (!chain || !d.net.bridge || d.session.state() !== 'connected') throw new Error('move.offline');
    if (!d.allowed(form.direction)) throw new Error('move.paused');
    if (!account) throw new Error('move.connectPolkadex');
    if ((await d.session.selfCheck()).length) throw new Error('move.routeMismatch');
    const route = await chain.route(form.asset);
    const sender = form.direction === 'in' ? evmAccount : account.address;
    if (!sender) throw new Error('move.connectEthereum');
    let recipient: string;
    try { recipient = form.direction === 'in' ? account.address : address(form.recipient || evmAccount || ''); }
    catch { throw new Error('move.invalid'); }
    const sourceDecimals = form.direction === 'in' ? route.evmDecimals : route.localDecimals;
    const destDecimals = form.direction === 'in' ? route.localDecimals : route.evmDecimals;
    const parsed = parseAmount(form.text, sourceDecimals);
    if (!parsed.ok) throw new Error('move.amountInvalid');
    let received: bigint;
    try { received = convertAmount(parsed.value, sourceDecimals, destDecimals); } catch { throw new Error('move.precision'); }
    let evm: EvmQuote | null = null, plan: MovePlan | null = null, tokenFee: bigint, networkFee: bigint, deliveryFee: bigint, callHex: string;
    if (form.direction === 'in') {
      const receiving = await d.session.balances(account.address);
      if ((form.asset === 'PDEX' && receiving.native.free + received < d.net.assets.PDEX.minBalance)
        || (form.asset === 'USDT' && ['Frozen', 'Blocked'].includes(receiving.usdt.status))) throw new Error('move.receivingBalance');
      const decoded = checkSs58(recipient, d.hash);
      if (!decoded.ok) throw new Error('move.invalid');
      const to = `0x${Array.from(decoded.publicKey, (b) => b.toString(16).padStart(2, '0')).join('')}`;
      evm = await d.evm.quote(route, sender, to, parsed.value);
      tokenFee = evm.tokenFee; networkFee = evm.approval ? evm.approvalGasFee : evm.gasFee; deliveryFee = evm.value;
      const budget = bridgeBudget(parsed.value, tokenFee, deliveryFee, networkFee, false);
      if (evm.balance < budget.token || evm.nativeBalance < budget.native) throw new Error('move.balance');
      callHex = (evm.approval ?? evm.send).data;
    } else {
      await d.evm.checkRoute(route);
      tokenFee = account.address === route.collector ? 0n : route.tokenFee;
      deliveryFee = d.net.bridge.relayerFee;
      plan = { assetId: route.assetId, destination: { Evm: d.net.bridge.chainId }, recipient,
        amount: parsed.value, timeout: d.net.bridge.timeoutSeconds, relayerFee: deliveryFee, callData: null };
      networkFee = await chain.fee(plan, account.address); callHex = chain.describe(plan);
      const balances = await d.session.balances(account.address);
      const budget = bridgeBudget(parsed.value, tokenFee, deliveryFee, networkFee, form.asset === 'PDEX');
      if (spendableNative(balances.native, d.net.assets.PDEX.minBalance, true) < budget.native
        || (form.asset === 'USDT' && spendableAsset(balances.usdt, d.net.assets.USDT!.minBalance, true) < budget.token)) throw new Error('move.balance');
    }
    return { form, route, sender, recipient, amount: parsed.value, received, tokenFee, networkFee, deliveryFee, callHex, plan, evm, created: d.now() };
  }
  async review(): Promise<void> {
    if (this.s.busy || this.pending()) return;
    const version = ++this.version; this.update({ busy: true, review: null, error: null });
    try { const review = await this.prepare(); if (version === this.version) this.update({ review }); }
    catch (e) { if (version === this.version) this.update({ error: failure(e) }); }
    finally { this.update({ busy: false }); }
  }
  closeReview(): void { this.version++; this.update({ review: null }); }
  recoverHash(hash: string): void {
    const r = this.s.record;
    if (!r || r.hash || r.state !== 'unknown') return;
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash.trim())) { this.update({ error: 'move.invalid' }); return; }
    this.record({ ...r, hash: hash.trim(), state: 'source' }); void this.poll();
  }
  async confirm(): Promise<void> {
    const review = this.s.review;
    if (!review || this.s.busy || this.pending()) return;
    const version = this.version; this.update({ busy: true, error: null });
    try {
      const fresh = await this.prepare();
      if (version !== this.version || this.stopped) return;
      if (fingerprint(review) !== fingerprint(fresh) || fresh.networkFee > review.networkFee * 12n / 10n) {
        this.update({ review: fresh, error: 'move.changed' }); return;
      }
      if (!this.d.allowed(fresh.form.direction)) throw new Error('move.paused');
      const firstBlock = await this.d.session.bridge!.head();
      if (version !== this.version || this.stopped) return;
      if (!this.d.allowed(fresh.form.direction)) throw new Error('move.paused');
      const r: MoveRecord = { id: this.d.randomId(), network: this.d.net.genesisHash!, form: fresh.form, sender: fresh.sender, recipient: fresh.recipient,
        amount: fresh.amount.toString(), received: fresh.received.toString(), route: fresh.route, created: this.d.now(), firstBlock,
        hash: null, commitment: null, callHex: fresh.callHex, evmTx: fresh.evm ? fresh.evm.approval ?? fresh.evm.send : null,
        approval: !!fresh.evm?.approval, state: 'unknown' };
      this.record(r); this.update({ review: null });
      const beforeWallet = () => {
        if (this.stopped || version !== this.version) throw new Error('move.cancelled');
        if (!this.d.allowed(fresh.form.direction)) throw new Error('move.paused');
      };
      if (fresh.form.direction === 'in') {
        const hash = await this.d.evm.send(this.provider!, r.evmTx!, beforeWallet);
        this.record({ ...r, hash, state: 'source' });
      } else {
        let walletRequested = false;
        try {
          this.d.session.bridge!.send(fresh.plan!, fresh.callHex, this.account!, {
            beforeWallet,
            onWalletRequest: () => { walletRequested = true; },
            onSentBlock: (firstBlock) => { if (this.s.record?.id === r.id) this.record({ ...this.s.record, firstBlock }); },
            onTxHash: (hash) => { if (this.s.record?.id === r.id) this.record({ ...this.s.record, hash, state: 'source' }); },
            emit: (e) => {
              if (this.s.record?.id !== r.id) return;
              // Never call an interrupted broadcast a failure. Keep its hash for rechecking.
              if (e.type === 'walletRejected' || (e.type === 'thrown' && !walletRequested)) {
                this.record({ ...this.s.record!, state: 'failed' }); this.update({ error: e.type === 'walletRejected' ? 'move.walletCancelled' : 'move.failed' });
              }
            },
          });
        } catch (e) {
          if (!walletRequested) throw new SubmissionNotStarted(e);
          throw e;
        }
      }
    } catch (e) {
      const r = this.s.record;
      if (r?.state === 'unknown' && (e instanceof SubmissionNotStarted || (e as { code?: number })?.code === 4001)) this.record({ ...r, state: 'failed' });
      this.update({ error: failure(e) });
    } finally { this.update({ busy: false }); }
  }
  async poll(): Promise<void> {
    if (this.stopped || this.polling) return;
    if (this.timer !== null) { this.d.clearTimeout(this.timer); this.timer = null; }
    this.polling = true;
    const r = this.s.record;
    try {
      if (r?.hash && this.pending()) {
        let next = { ...r };
        if (r.state === 'source') {
          if (r.form.direction === 'in') {
            if (r.approval) {
              if (await this.d.evm.receipt(r.hash, r.evmTx!)) next.state = 'approved';
            } else {
              const commitment = await this.d.evm.sent(r.hash, r.evmTx!);
              if (commitment) { next.commitment = commitment; next.state = 'delivery'; }
            }
          } else {
            const result = await this.d.session.bridge!.source(r.hash, r.firstBlock, r.callHex, r.sender);
            if (result.state === 'sent') { next.commitment = result.commitment!; next.state = 'delivery'; }
            else if (result.state === 'failed') next.state = 'failed';
          }
        }
        if (next.state === 'delivery' && next.commitment) {
          const arrived = next.form.direction === 'in' ? await this.d.session.bridge!.delivered(next.commitment) : await this.d.evm.delivered(next.commitment);
          if (arrived) next.state = 'delivered';
        }
        if (!this.stopped && this.s.record?.id === r.id) { this.record(next); this.update({ error: null }); }
      }
    } catch (e) {
      if (!this.stopped && this.s.record?.id === r?.id) {
        if (r && failure(e) === 'move.failed') this.record({ ...r, state: 'failed' });
        this.update({ error: failure(e) });
      }
    } finally {
      this.polling = false;
      if (!this.stopped) this.timer = this.d.setTimeout(() => { void this.poll(); }, 12_000);
    }
  }
}
