import { useSyncExternalStore } from 'react';
import { t, tKey } from '../../copy/en.ts';
import type { WalletController, WalletSnapshot } from '../../wallets/walletController.ts';
import { shortAddress } from './format.ts';

const noSub = (): (() => void) => () => {};
const noSnap = (): null => null;

export function useWalletSnapshot(w: WalletController | null): WalletSnapshot | null {
  return useSyncExternalStore(w ? w.subscribe : noSub, w ? w.getSnapshot : noSnap, w ? w.getSnapshot : noSnap);
}

/** Extension keys as people know them; unknown keys are shown as given. */
const NAMES: Record<string, string> = { 'polkadot-js': 'polkadot.js', talisman: 'Talisman', 'subwallet-js': 'SubWallet', nova: 'Nova' };
export const extensionName = (k: string): string => NAMES[k] ?? k;

export function WalletBar({ wallet, snapshot }: { wallet: WalletController | null; snapshot: WalletSnapshot | null }) {
  if (!wallet || !snapshot) return <div className="wallet" role="status">{t('wallet.loading')}</div>;
  const s = snapshot;
  if (s.status === 'connected' && s.accounts.length > 0) {
    return (
      <div className="wallet">
        <label htmlFor="wallet-account">{t('wallet.account')}</label>
        <select
          id="wallet-account" value={s.selected?.address ?? ''}
          onChange={(e) => wallet.select(e.target.value)}
        >
          {!s.selected && <option value="">{t('wallet.pickAccount')}</option>}
          {s.accounts.map((a) => (
            <option key={`${a.source}:${a.address}`} value={a.address}>
              {a.name ? `${a.name} (${shortAddress(a.address)})` : shortAddress(a.address)}
            </option>
          ))}
        </select>
        <button type="button" className="secondary" onClick={() => wallet.disconnect()}>{t('wallet.disconnect')}</button>
      </div>
    );
  }
  if (s.extensions.length === 0) {
    // Offering a wallet the browser lacks is not an error (UX rule 7.2).
    return (
      <div className="wallet">
        <p>{t('wallet.none')}</p>
        <p className="hint">{t('wallet.get')}</p>
      </div>
    );
  }
  return (
    <div className="wallet">
      <div className="wallet-buttons">
        {s.extensions.map((k) => (
          <button key={k} type="button" className="secondary" disabled={s.status === 'connecting'} onClick={() => { void wallet.connect(k); }}>
            {t('wallet.connectWith', { name: extensionName(k) })}
          </button>
        ))}
      </div>
      <div role="status" aria-live="polite">
        {s.status === 'connecting' && <p>{t('wallet.connecting')}</p>}
        {s.error && <p>{tKey(`wallet.error.${s.error}`)}</p>}
      </div>
    </div>
  );
}
