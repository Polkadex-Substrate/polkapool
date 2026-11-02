// The wallet control in the top bar: "Connect wallet" (or "Get a wallet"
// when this browser has none, UX rule 7.2) opening a small menu of the
// installed wallets; once connected, an account chip whose menu switches
// account and disconnects. The Swap card's primary button opens the same
// menu (UX rule 5.8), so the open state lives in a context.

import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { t, tKey } from '../copy/en.ts';
import type { WalletController, WalletSnapshot } from '../wallets/walletController.ts';
import { shortAddress } from '../features/swap/format.ts';
import type { WalletPhase } from '../features/swap/view.ts';
import { AccountDot, CheckIcon, ChevronIcon, CloseIcon, WalletIcon } from './icons.tsx';

const noSub = (): (() => void) => () => {};
const noSnap = (): null => null;

export function useWalletSnapshot(w: WalletController | null): WalletSnapshot | null {
  return useSyncExternalStore(w ? w.subscribe : noSub, w ? w.getSnapshot : noSnap, w ? w.getSnapshot : noSnap);
}

/** Extension keys as people know them; unknown keys are shown as given. */
const NAMES: Record<string, string> = { 'polkadot-js': 'polkadot.js', talisman: 'Talisman', 'subwallet-js': 'SubWallet', nova: 'Nova' };
export const extensionName = (k: string): string => NAMES[k] ?? k;

/** Where the wallet stands, for the primary button and the top bar. */
export function walletPhase(s: WalletSnapshot | null): WalletPhase {
  if (!s) return 'loading';
  if (s.status === 'connected' && s.accounts.length > 0) return 'connected';
  if (s.extensions.length === 0) return 'none';
  return 'disconnected';
}

interface MenuState { open: boolean; setOpen(v: boolean): void }
const MenuCtx = createContext<MenuState>({ open: false, setOpen: () => {} });

export function WalletMenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <MenuCtx.Provider value={{ open, setOpen }}>{children}</MenuCtx.Provider>;
}

export function useWalletMenu(): MenuState {
  return useContext(MenuCtx);
}

/** The installed wallets as connect buttons, or what to install when there are none. */
export function WalletConnectOptions({ wallet, snapshot }: { wallet: WalletController | null; snapshot: WalletSnapshot | null }) {
  if (!wallet || !snapshot) return <p className="muted" role="status">{t('wallet.loading')}</p>;
  const s = snapshot;
  if (s.extensions.length === 0) {
    return (
      <div className="connect-none">
        <p>{t('wallet.none')}</p>
        <p className="muted small">{t('wallet.get')}</p>
      </div>
    );
  }
  return (
    <div className="connect-options">
      <ul className="option-list">
        {s.extensions.map((k) => (
          <li key={k}>
            <button type="button" className="option" disabled={s.status === 'connecting'} onClick={() => { void wallet.connect(k); }}>
              <WalletIcon className="option-icon" />
              <span>{t('wallet.connectWith', { name: extensionName(k) })}</span>
            </button>
          </li>
        ))}
      </ul>
      <div role="status" aria-live="polite" className="small">
        {s.status === 'connecting' && <p className="muted">{t('wallet.connecting')}</p>}
        {s.error && <p className="text-danger">{tKey(`wallet.error.${s.error}`)}</p>}
      </div>
    </div>
  );
}

export function WalletButton({ wallet }: { wallet: WalletController | null }) {
  const s = useWalletSnapshot(wallet);
  const { open, setOpen } = useWalletMenu();
  const phase = walletPhase(s);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  // Close once a connection is made from the menu.
  const wasConnected = useRef(phase === 'connected');
  useEffect(() => {
    if (phase === 'connected' && !wasConnected.current) setOpen(false);
    wasConnected.current = phase === 'connected';
  }, [phase, setOpen]);

  // Opening moves focus into the menu; Escape and a click outside close it.
  useEffect(() => {
    if (!open) return undefined;
    // The open panel is mounted before this effect and always has its Close button.
    panel.current!.querySelector<HTMLElement>('button:not([disabled])')!.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    const onDown = (e: PointerEvent): void => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open, setOpen]);

  const selected = s?.selected ?? null;
  return (
    <div className="wallet-menu" ref={wrap}>
      {phase === 'connected' && selected ? (
        <button type="button" ref={trigger} className="chip-button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          <AccountDot address={selected.address} />
          <span className="mono">{shortAddress(selected.address)}</span>
          <ChevronIcon className="chev" />
        </button>
      ) : (
        <button type="button" ref={trigger} className="btn btn-accent btn-sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          <WalletIcon />
          <span>{t(phase === 'none' ? 'wallet.getWallet' : 'wallet.connectWallet')}</span>
        </button>
      )}
      {open && (
        <div className="popover wallet-panel" id={panelId} ref={panel} role="group" aria-labelledby={titleId} tabIndex={-1}>
          <div className="popover-head">
            <h2 id={titleId} className="popover-title">{t(phase === 'connected' ? 'wallet.yourAccounts' : 'wallet.chooseWallet')}</h2>
            <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={() => { setOpen(false); trigger.current?.focus(); }}>
              <CloseIcon />
            </button>
          </div>
          {phase === 'connected' && s && wallet ? (
            <>
              <ul className="option-list">
                {s.accounts.map((a) => {
                  const on = selected?.address === a.address;
                  return (
                    <li key={`${a.source}:${a.address}`}>
                      <button type="button" className="option account-option" aria-pressed={on} onClick={() => { wallet.select(a.address); setOpen(false); trigger.current?.focus(); }}>
                        <AccountDot address={a.address} size={24} />
                        <span className="account-text">
                          <span className="account-name">{a.name ?? t('wallet.unnamed')}</span>
                          <span className="mono account-address">{a.address}</span>
                        </span>
                        {on && <CheckIcon className="text-accent" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => { wallet.disconnect(); setOpen(false); trigger.current?.focus(); }}>
                {t('wallet.disconnect')}
              </button>
            </>
          ) : (
            <WalletConnectOptions wallet={wallet} snapshot={s} />
          )}
        </div>
      )}
    </div>
  );
}
