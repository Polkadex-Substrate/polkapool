// The menu owns the subscriptions. Closing it or switching accounts discards
// its last read. Results use a fresh read, independent of the form's snapshot.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { spendableNative } from '../core/amounts/balances.ts';
import { toDecimalString } from '../core/amounts/format.ts';
import { positionOf } from '../core/pool/position.ts';
import { t } from '../copy/en.ts';
import type { MoveController } from '../features/bridge/controller.ts';
import type { AppServicesValue } from './AppServices.tsx';
import { wholeTokens } from './wholeTokens.tsx';
import type { Head } from '../chain/swapSession.ts';
import { noSub } from './noSub.ts';
import { dateTimeText } from './dateTime.ts';

type Account = { svc: AppServicesValue; address: string };
type Asset = { symbol: string; decimals: number };
const amount = (value: bigint, asset: Asset) => `${toDecimalString(value, asset.decimals)}\u00a0${asset.symbol}`;
type ReadState<T> = { phase: 'reading' | 'failed' | 'ready'; last?: { data: T; at: Date } };

function useRead<T>(read: { (): Promise<T> }, now: () => number, refresh = '') {
  const [state, set] = useState<ReadState<T>>({ phase: 'reading' });
  useEffect(() => {
    let current = true;
    set(s => ({ ...s, phase: 'reading' }));
    void read().then(data => {
      if (current) set({ phase: 'ready', last: { data, at: new Date(now()) } });
    }, () => {
      if (current) set(s => ({ ...s, phase: 'failed' }));
    });
    return () => { current = false; };
  }, [read, now, refresh]);
  return state;
}

function ReadNotice({ phase, last }: ReadState<unknown>) {
  if (phase === 'ready') return null;
  return <p className="small">{t(phase === 'reading' ? 'swap.readingBalances' : 'wallet.balanceError')}
    {last && <> {t('wallet.lastRead')} <time dateTime={last.at.toISOString()}>{dateTimeText(last.at.getTime())}</time></>}
  </p>;
}

function EthereumBalances({ svc, move, address, refresh }: Account & { move: MoveController; refresh: string }) {
  const read = useCallback(() => move.walletBalances(address), [move, address]);
  const state = useRead(read, svc.factories.now, refresh);
  const data = state.last?.data;
  const { chainName, nativeCurrency, explorerName, explorerUrl, walletTokens } = svc.net.bridge!;
  const link = (value: bigint, asset: Asset & { address?: string }) => {
    const url = asset.address ? `${explorerUrl}/token/${asset.address}?a=${address}` : `${explorerUrl}/address/${address}`;
    return <a href={url} rel="noopener noreferrer" target="_blank" title={t('wallet.explorer', { symbol: asset.symbol, explorer: explorerName })}>
      {wholeTokens(amount(value, asset))} <span className="sr-only">{explorerName}</span>
    </a>;
  };
  return <>
    <h4 className="wallet-group-title">{chainName}</h4>
    <ReadNotice {...state} />
    {data && <dl className="kv">
      <div><dt>{walletTokens.PDEX.symbol}</dt><dd>{link(data.pdex, walletTokens.PDEX)}</dd></div>
      <div><dt>{walletTokens.USDT.symbol}</dt><dd>{link(data.usdt, walletTokens.USDT)}</dd></div>
      <div><dt>{t('wallet.gas')}</dt><dd>{link(data.gas, nativeCurrency)}</dd></div>
    </dl>}
  </>;
}

type Tx = { state: { name: string }; record: { id: string } } | null;
const finalized = (tx: Tx) => tx?.state.name === 'finalized' ? tx.record.id : '';

function PolkadexBalances({ svc, address, head, refresh }: Account & { head: Head | null | undefined; refresh: string }) {
  const { session, net } = svc;
  const read = useCallback(async () => {
    if (!head || !session) throw new Error('No block');
    const [b, p] = await Promise.all([session.balances(address), session.poolState(head, address)]);
    const position = p.held !== null && p.lpSupply !== null && p.reserves !== 'none'
      ? positionOf(p.held, { reservePdex: p.reserves[0], reserveUsdt: p.reserves[1], lpSupply: p.lpSupply }) : null;
    return { spendable: spendableNative(b.native, net.assets.PDEX.minBalance, true), usdt: b.usdt.balance, shares: p.held, position };
  }, [session, head, address, net]);
  const state = useRead(read, svc.factories.now, refresh);
  const data = state.last?.data;
  const { PDEX, USDT } = net.assets;
  return <>
    <h4 className="wallet-group-title">{net.label}</h4>
    <ReadNotice {...state} />
    {data && <dl className="kv">
      <div><dt>{t('wallet.spendable')}</dt><dd>{wholeTokens(amount(data.spendable, PDEX))}</dd></div>
      <div><dt>{t('wallet.minimum')}</dt><dd>{wholeTokens(amount(PDEX.minBalance, PDEX))}</dd></div>
      {USDT && <div><dt>{USDT.symbol}</dt><dd>{wholeTokens(amount(data.usdt, USDT))}</dd></div>}
      <div><dt>{t('pool.yourShares')}</dt><dd>{data.shares?.toString() ?? t('value.unknown')}</dd></div>
      <div><dt>{t('pool.yourValue')}</dt><dd>{data.position && USDT ? wholeTokens(t('pool.both', {
        pdex: amount(data.position.pdex, PDEX), usdt: amount(data.position.usdt, USDT),
      })) : t('value.unknown')}</dd></div>
    </dl>}
  </>;
}

export function WalletBalances({ svc, address, onMove }: { svc: AppServicesValue; address: string | null; onMove: boolean }) {
  const { swap, pool, move } = svc;
  const local = useSyncExternalStore(swap?.subscribe ?? noSub, () => swap?.getSnapshot());
  const poolId = useSyncExternalStore(pool?.subscribe ?? noSub, () => pool && finalized(pool.getSnapshot().tx));
  const remote = useSyncExternalStore(move?.subscribe ?? noSub, () => move?.getSnapshot());
  const head = local?.head;
  const delivered = remote?.record?.state === 'delivered' ? remote.record.id : '';
  const refresh = `${head?.hash}:${local && finalized(local.tx)}:${poolId}:${delivered}`;
  const eth = onMove && remote && !remote.evmWrongChain && remote.evmAccount;
  if (!address && !eth) return null;
  return <section aria-label={t('wallet.balances')} className="wallet-balances">
    <h3 className="popover-title">{t('wallet.balances')}</h3>
    {address && <PolkadexBalances svc={svc} address={address} head={head} refresh={refresh} />}
    {eth && move && <EthereumBalances key={eth} svc={svc} address={eth} move={move} refresh={refresh} />}
  </section>;
}

/** Mount only for a confirmed result belonging to the selected recipient. */
export function NowInWallet({ svc, address, move }: Account & { move?: MoveController | null }) {
  const { session, net } = svc;
  const read = useCallback(async () => {
    if (move) {
      const b = await move.walletBalances(address), { PDEX, USDT } = net.bridge!.walletTokens;
      return { pdex: amount(b.pdex, PDEX), usdt: amount(b.usdt, USDT) };
    }
    const b = await session!.balances(address);
    return { pdex: amount(b.native.free, net.assets.PDEX), usdt: amount(b.usdt.balance, net.assets.USDT!) };
  }, [session, net, move, address]);
  const state = useRead(read, svc.factories.now);
  return state.last ? <p className="wallet-now">{wholeTokens(t('wallet.now', state.last.data))}</p> : <ReadNotice {...state} />;
}
