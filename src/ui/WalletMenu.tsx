// The wallet control in the top bar opens a menu of the
// installed wallets; once connected, an account chip whose menu switches
// account and disconnects. The Swap card's primary button opens the same
// menu (UX rule 5.8), so the open state lives in a context.

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { t, tKey } from '../copy/en.ts';
import { TESTNET } from '../config/networks.ts';
import { polkadexAccountUrl } from './explorerLinks.ts';
import type { HiddenNetworks } from '../wallets/injected.ts';
import type { WalletController, WalletSnapshot } from '../wallets/walletController.ts';
import { shortAddress } from '../features/swap/format.ts';
import type { WalletPhase } from '../features/swap/view.ts';
import { AccountDot, CheckIcon, ChevronIcon, CloseIcon, WalletIcon } from './icons.tsx';
import { Listbox, focusListbox } from './Listbox.tsx';
import { ReceivingAddress } from './ReceivingAddress.tsx';
import { PageLinkCopy } from './PageLinkCopy.tsx';
import { pageReload, RetryLoadButton, ReloadPageButton } from './reload.tsx';
import { useAppServices } from './AppServices.tsx';
import { extensionLabel, polkadexGuidance, type WalletEnvironment } from '../wallets/environment.ts';
import { WalletBalances } from './WalletBalances.tsx';
import { noSub } from './noSub.ts';

const noSnap = (): null => null;

export function useWalletSnapshot(w: WalletController | null): WalletSnapshot | null {
  return useSyncExternalStore(w ? w.subscribe : noSub, w ? w.getSnapshot : noSnap, w ? w.getSnapshot : noSnap);
}

/** Extension keys as people know them; unknown keys are shown as given. */
export const extensionName = (k: string, env?: WalletEnvironment): string => extensionLabel(k, env);

/** Where the wallet stands, for the primary button and the top bar. */
export function walletPhase(s: WalletSnapshot | null): WalletPhase {
  if (!s) return 'loading';
  // Asking a second extension while accounts are shared keeps the wallet connected.
  if ((s.status === 'connected' || s.status === 'connecting') && s.accounts.length > 0) return 'connected';
  if (s.extensions.length === 0) return 'none';
  return 'disconnected';
}

interface MenuState {
  open: boolean;
  opener?: HTMLButtonElement | undefined;
  setOpen(v: boolean, opener?: HTMLButtonElement, allowed?: () => boolean): void;
  canConnect?(): boolean;
  onMove: boolean;
  setOnMove(v: boolean): void;
}
const ignore = () => {};
const MenuCtx = createContext<MenuState>({ open: false, setOpen: ignore, onMove: false, setOnMove: ignore });

export function WalletMenuProvider({ children }: { children: ReactNode }) {
  const [open, setVisible] = useState(false);
  const [opener, setOpener] = useState<HTMLButtonElement>();
  // A form may open the header picker. Recheck that specific form before
  // requesting extension access. Opening from the header clears the check.
  const check = useRef<(() => boolean) | undefined>(undefined);
  const setOpen = useCallback((visible: boolean, button?: HTMLButtonElement, allowed?: () => boolean) => {
    if (visible && allowed && !allowed()) return;
    check.current = allowed;
    setOpener(button);
    setVisible(visible);
  }, []);
  const [onMove, setOnMove] = useState(false);
  return <MenuCtx.Provider value={{ open, opener, setOpen, onMove, setOnMove, canConnect: () => check.current?.() ?? true }}>{children}</MenuCtx.Provider>;
}

export function useWalletMenu(): MenuState {
  return useContext(MenuCtx);
}

/** J7: a phone browser with no Polkadex wallet gets told where the wallet is. */
function PhoneGuidance({ kind }: { kind: 'openInApp' | 'evmOnly' }) {
  return (
    <div className="connect-none phone-guidance">
      <p>{t(kind === 'evmOnly' ? 'wallet.mobile.evmOnly' : 'wallet.mobile.openInApp')}</p>
      <PageLinkCopy />
    </div>
  );
}

/**
 * #154: how many accounts an extension shares only for another network, which the picker leaves out. Only the
 * wallet shown as polkadot.js gets steps, because the three dots and Allow use on any chain are its own.
 */
function otherNetworkNote(label: string, n: number, counts: HiddenNetworks): string {
  const groups = [
    [counts.mainnet, t('wallet.restrictedMainnet')],
    [counts.testnet, TESTNET.label],
    [counts.other, t('wallet.restrictedOther')],
  ] as const;
  const why = groups.filter(([count]) => count > 0).map(([count, network]) =>
    t(count === 1 ? 'wallet.otherNetworkOne' : 'wallet.otherNetworkMany', { name: label, n: String(count), network }),
  ).join(' ');
  if (label !== extensionLabel('polkadot-js')) return why;
  return `${why} ${t(n === 1 ? 'wallet.otherNetworkFixOne' : 'wallet.otherNetworkFixMany', { name: label })}`;
}

const HELP_AFTER_MS = 8_000;

/** A hidden or locked wallet never answers. Say what to do after a while (#548). */
function WalletWait() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), HELP_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return <><p className="muted">{t('wallet.connecting')}</p>{late && <p>{t('wallet.connectingHelp')}</p>}</>;
}

/**
 * The wallet picker (FR-W1, explorer wallet-picker.js): every extension in this
 * browser as a group, its accounts once it shares them, the connected account
 * marked, the accounts it leaves out for another network counted, and a way
 * out when the wanted account is not listed.
 */
export function WalletConnectOptions({ wallet, snapshot, onDone, primary = false }: { wallet: WalletController | null; snapshot: WalletSnapshot | null; onDone?: () => void; primary?: boolean }) {
  const svc = useAppServices();
  const menu = useWalletMenu();
  const empty = snapshot?.extensions.length === 0;
  const options = useRef<HTMLDivElement>(null);
  const guidanceFocused = useRef(false);
  const guidanceNode = useRef<HTMLDivElement | null>(null);
  // Capture focus before React removes the old controls and the browser blurs them.
  const rememberGuidance = useCallback((node: HTMLDivElement | null) => {
    if (guidanceNode.current) guidanceFocused.current = guidanceNode.current.contains(document.activeElement);
    guidanceNode.current = node;
  }, []);
  useEffect(() => {
    if (!empty && guidanceFocused.current) {
      guidanceFocused.current = false;
      options.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    }
  }, [empty]);

  // Extensions may become available after the startup checks have finished.
  useEffect(() => {
    if (!empty || !wallet) return;
    const detect = () => wallet.detectExtensions();
    detect();
    window.addEventListener('focus', detect);
    document.addEventListener('visibilitychange', detect);
    return () => {
      window.removeEventListener('focus', detect);
      document.removeEventListener('visibilitychange', detect);
    };
  }, [empty, wallet]);

  const requestAccess = (request: () => void) => {
    if (menu.canConnect?.() === false) {
      menu.setOpen(false);
      menu.opener?.focus();
      return;
    }
    request();
  };
  if (!wallet || !snapshot) {
    // The wallet-crypto chunk failed (UI-6): a wallet can never appear without Try again or a reload.
    if (svc?.hashLoadFailed) return <div className="connect-options">
      <p className="issue issue-block" role="alert">{t('wallet.loadFailed')}</p>
      <div className="row"><RetryLoadButton onRetry={svc.retryHash} className="btn btn-secondary btn-sm" /><ReloadPageButton className="btn btn-secondary btn-sm" /></div>
    </div>;
    return <p className="muted" role="status">{t('wallet.loading')}</p>;
  }
  const s = snapshot;
  if (s.extensions.length === 0) {
    const guidance = polkadexGuidance(s.env, false);
    return (
      <div key="guidance" ref={rememberGuidance}>
        {guidance ? <PhoneGuidance kind={guidance} /> : <div className="connect-none">
          {!onDone && <p>{t('wallet.none')}</p>}
          <p>{t('wallet.get')}</p>
          <p className="muted small">{t('wallet.toolbar')}</p>
        </div>}
        <div className="small muted">
          {!guidance && <span>{t('wallet.justInstalled')} </span>}
          <button type="button" className="link-button wallet-refresh" onClick={() => pageReload.run()}>{t('wallet.refreshPage')}</button>
        </div>
      </div>
    );
  }
  const selected = s.selected;
  const emptyGroupError = s.error === 'noAccounts' && s.errorSource !== null && s.enabled.includes(s.errorSource);
  return (
    <div className="connect-options" ref={options}>
      {selected && <p className="small">{t('wallet.currentAs', { address: shortAddress(selected.address), name: extensionLabel(selected.source, s.env) })}</p>}
      {selected && <ReceivingAddress key={`${selected.source}:${selected.address}`} address={selected.address} />}
      {s.missing && <p className="issue issue-block small">{t('wallet.missingAccount')}</p>}
      {s.extensions.map((k) => {
        const label = extensionLabel(k, s.env);
        const list = s.accounts.filter((a) => a.source === k);
        const elsewhere = s.otherNetwork[k] ?? 0;
        const note = elsewhere > 0 ? <p className="muted small">{otherNetworkNote(label, elsewhere, s.hiddenNetworks[k]!)}</p> : null;
        return (
          <section key={k} className="wallet-group" aria-label={label}>
            <h3 className="wallet-group-title">{label}</h3>
            {!s.enabled.includes(k) ? (
              <button type="button" className={primary && s.status !== 'connecting' && k === s.extensions.find(key => !s.enabled.includes(key)) ? 'option btn-cta' : 'option'} disabled={s.status === 'connecting'} onClick={() => requestAccess(() => wallet.connect(k))}>
                <WalletIcon className="option-icon" />
                <span>{t('wallet.connectWith', { name: label })}</span>
              </button>
            ) : list.length === 0 ? (
              note ?? <p className="muted small">{t('wallet.groupEmpty', { name: label })}</p>
            ) : (
              <Listbox label={label} className="option-list">
                {list.map((a) => {
                  const on = !!selected && selected.address === a.address && selected.source === a.source;
                  return (
                    <li key={`${a.source}:${a.address}`} role="presentation">
                      <button type="button" role="option" className="option account-option" aria-selected={on} onClick={() => { wallet.select(a.address, a.source); onDone?.(); }}>
                        <AccountDot address={a.address} size={24} />
                        <span className="account-text">
                          <span className="account-name">{a.name ?? t('wallet.unnamed')}{on && <span className="badge">{t('wallet.connected')}</span>}</span>
                          <span className="mono account-address">{a.address}</span>
                        </span>
                        {on && <CheckIcon className="text-accent" />}
                      </button>
                    </li>
                  );
                })}
              </Listbox>
            )}
            {list.length > 0 && note}
          </section>
        );
      })}
      <div role="status" aria-live="polite" className="small">
        {s.status === 'connecting' && <WalletWait key={s.pending} />}
        {s.error && !emptyGroupError && <p className="text-danger">{tKey(`wallet.error.${s.error}`, {}, 'wallet.error.other')}</p>}
      </div>
      {s.enabled.length > 0 && (
        <div className="wallet-help">
          {(s.accounts.length > 0 || s.enabled.some((key) => !s.otherNetwork[key])) && (
            <p className="muted small">{t('wallet.notListed')}</p>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => requestAccess(() => wallet.refresh())}>{t('wallet.refresh')}</button>
        </div>
      )}
      {(s.enabled.length > 0 || selected) && (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => { wallet.disconnect(); onDone?.(); }}>
          {t('wallet.disconnect')}
        </button>
      )}
    </div>
  );
}

export function WalletButton({ wallet }: { wallet: WalletController | null }) {
  const s = useWalletSnapshot(wallet);
  const empty = s?.extensions.length === 0;
  const { open, opener, setOpen, onMove } = useWalletMenu();
  const svc = useAppServices();
  const phase = walletPhase(s);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  // Close once an account is in use; with several accounts the menu stays open for the pick.
  const inUse = phase === 'connected' && !!s?.selected;
  const wasInUse = useRef(inUse);
  useEffect(() => {
    if (inUse && !wasInUse.current) setOpen(false);
    wasInUse.current = inUse;
  }, [inUse, setOpen]);

  const dismiss = useCallback(() => {
    setOpen(false);
    // The form can open the header picker without moving the user's task.
    (opener?.isConnected && !opener.disabled ? opener : trigger.current)?.focus();
  }, [opener, setOpen]);

  // This is a non-modal panel: focus may leave naturally. Dismiss without
  // returning focus when the user moves to another control outside the wrapper.
  useEffect(() => {
    if (!open) return undefined;
    // On a short screen the header scrolls. Align it before focusing
    // the picker so that the trigger and the last option both fit.
    const header = panel.current!.closest<HTMLElement>('.topbar');
    if (header && getComputedStyle(header).position === 'relative') header.scrollIntoView({ block: 'start' });
    // The open panel is mounted before this effect and always has its Close button. Focus goes to
    // the account list (the connected account, else the first) when there is one.
    if (!focusListbox(panel.current!)) panel.current!.querySelector<HTMLElement>('button:not([disabled])')!.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (!e.isComposing && e.key === 'Escape') dismiss();
    };
    const onOutside = (e: Event): void => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open, setOpen, dismiss]);

  const selected = s?.selected ?? null;
  const accountUrl = svc && selected ? polkadexAccountUrl(svc.net, selected.address) : null;
  return (
    <div className="wallet-menu" ref={wrap}>
      {phase === 'connected' && selected ? (
        <button type="button" ref={trigger} className="chip-button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
          <AccountDot address={selected.address} />
          <span className="mono">{shortAddress(selected.address)}</span>
          <ChevronIcon className="chev" />
        </button>
      ) : (
        <button type="button" ref={trigger} className="btn btn-ghost btn-sm" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
          <WalletIcon />
          <span>{t('wallet.connectWallet')}</span>
        </button>
      )}
      {open && (
        <div className="popover wallet-panel" id={panelId} ref={panel} role="group" aria-labelledby={titleId} tabIndex={-1}>
          <div className="popover-head">
            <h2 id={titleId} className="popover-title">{t(phase === 'connected' ? 'wallet.yourAccounts' : empty ? 'wallet.none' : 'wallet.chooseWallet')}</h2>
            <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={dismiss}>
              <CloseIcon />
            </button>
          </div>
          {svc && (selected || onMove) && <WalletBalances key={`${svc.net.id}:${selected?.address}`} svc={svc} address={selected?.address ?? null} onMove={onMove} />}
          {accountUrl && <p><a className="link small wallet-explorer" href={accountUrl} target="_blank" rel="noopener noreferrer">{t('explorer.viewAccount')} <span className="sr-only">{t('shell.newTab')}</span></a></p>}
          <WalletConnectOptions wallet={wallet} snapshot={s} onDone={() => { setOpen(false); trigger.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}
