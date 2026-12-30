import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { t } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { symbolOf } from '../features/swap/format.ts';
import { CheckIcon, ChevronIcon, TokenIcon } from './icons.tsx';
import { Listbox, focusListbox } from './Listbox.tsx';
import { wholeTokens } from './wholeTokens.tsx';

type Asset = 'PDEX' | 'USDT';
type Picker = { side: 'from' | 'to'; disabled: boolean; describedBy: string; choose: (from: Asset) => void };

/** The compact token chooser used by Swap and by the Other Networks form. */
export function TokenPicker({ asset, net, label, ariaLabel, describedBy, disabled, onChange }: {
  asset: Asset; net: Readonly<PolkadexNetworkConfig>; label: string; ariaLabel?: string; describedBy?: string; disabled: boolean; onChange: (asset: Asset) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const symbol = symbolOf(net, asset);
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    if (disabled) { setOpen(false); return; }
    focusListbox(root.current!);
    const outside = (event: Event) => { if (!root.current!.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open, disabled]);
  return <div className="local-token move-token-picker" ref={root}
    onKeyDown={e => {
      if (e.key === 'Escape' && open) { e.preventDefault(); dismiss(); }
      else if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setOpen(true); }
    }}>
    <button ref={trigger} type="button" className="token-chip" disabled={disabled}
      aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel ?? `${label} ${symbol}`} aria-describedby={describedBy} onClick={() => setOpen(!open)}>
      <TokenIcon asset={asset} size={32} />
      <span className="token-identity"><span>{symbol}</span>{' '}<span className="token-name">{net.label}</span></span>
      <ChevronIcon className="chev" />
    </button>
    {open && !disabled && <Listbox label={label} className="option-list popover token-options">
      {(['PDEX', 'USDT'] as const).map(choice => <li key={choice} role="presentation">
        <button type="button" role="option" className="option" aria-selected={choice === asset}
          onClick={() => { dismiss(); onChange(choice); }}>
          <TokenIcon asset={choice} size={28} />
          <span className="token-identity"><span>{symbolOf(net, choice)}</span>{' '}<span className="token-name">{net.label}</span></span>
          {choice === asset && <CheckIcon />}
        </button>
      </li>)}
    </Listbox>}
  </div>;
}

function LocalToken({ asset, net, picker }: { asset: Asset; net: Readonly<PolkadexNetworkConfig>; picker: Picker }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = t(picker.side === 'from' ? 'move.from' : 'move.to', { network: net.label });
  const symbol = symbolOf(net, asset);
  const dismiss = () => {
    setOpen(false);
    trigger.current!.focus();
  };
  useEffect(() => {
    if (!open) return;
    if (picker.disabled) { setOpen(false); return; }
    focusListbox(root.current!);
    // Some browsers blur a button before clicking another without a focus target.
    // Only dismiss when focus or a pointer actually goes outside the picker.
    const outside = (event: Event) => {
      if (!root.current!.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open, picker.disabled]);

  return <div className="local-token" ref={root}
    onKeyDown={e => {
      if (e.key === 'Escape' && open) { e.preventDefault(); dismiss(); }
      else if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setOpen(true); }
    }}>
    <button ref={trigger} type="button" className="token-chip" value={asset} disabled={picker.disabled}
      aria-haspopup="listbox" aria-expanded={open}
      aria-label={t(picker.side === 'from' ? 'swap.token.from' : 'swap.token.to', { token: symbol, network: net.label })}
      aria-describedby={picker.describedBy}
      onClick={() => setOpen(!open)}>
      <TokenIcon asset={asset} size={32} />
      <span className="token-identity"><span>{symbol}</span>{' '}<span className="token-name">{net.label}</span></span>
      <ChevronIcon className="chev" />
    </button>
    {open && !picker.disabled && <Listbox label={label} className="option-list popover token-options">
      {(['PDEX', 'USDT'] as const).map(choice => <li key={choice} role="presentation">
        <button type="button" role="option" className="option" aria-selected={choice === asset}
          onClick={() => {
            dismiss();
            picker.choose((choice === 'PDEX') === (picker.side === 'from') ? 'PDEX' : 'USDT');
          }}>
          <TokenIcon asset={choice} size={28} />
          <span className="token-identity"><span>{symbolOf(net, choice)}</span>{' '}<span className="token-name">{net.label}</span></span>
          {choice === asset && <CheckIcon />}
        </button>
      </li>)}
    </Listbox>}
  </div>;
}

/**
 * The one amount panel for Swap and Pool (UI-19): label, optional tag, the amount input (always named),
 * the token chip, the balance and an optional Max. The differences are props: the label text, the id of
 * the issue region the field is described by, an optional hint id and an optional Max.
 */
export function TokenPanel(p: {
  id: string; name: string; label: string; asset: 'PDEX' | 'USDT';
  net: Readonly<PolkadexNetworkConfig>;
  inputRef: RefObject<HTMLInputElement>;
  value: string; computed: boolean; tag: string | null; updating: boolean; balance: string | null;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  issueId: string; hintId?: string;
  picker?: Picker | null;
  max: { disabled: boolean; onClick: () => void } | null;
}) {
  const symbol = symbolOf(p.net, p.asset);
  const tagId = `${p.id}-tag`, balanceId = `${p.id}-balance`;
  const describedBy = [p.hintId, p.tag ? tagId : null, p.balance === null ? null : balanceId, p.issueId].filter(Boolean).join(' ');
  const picker = p.picker;
  // Keep the network label attached to the native token on every page. The
  // pool and swap cards should not identify the same PDEX differently.
  const names = [p.net.label, t(p.net.isTestnet ? 'swap.token.testUsdt' : 'swap.token.usdt')];
  const [name, other] = p.asset === 'PDEX' ? names : names.reverse();
  const chip = picker ? <LocalToken asset={p.asset} net={p.net} picker={picker} /> : (
    <span className="token-chip" aria-hidden="true">
      <TokenIcon asset={p.asset} size={32} />
      <span className="token-identity">
        <span>{symbol}</span>
        <span className="token-name" data-other={other}>{name}</span>
      </span>
    </span>
  );
  return (
    <div className={p.computed ? 'token-panel is-computed' : 'token-panel'}>
      <div className="panel-top">
        <label htmlFor={p.id} className="panel-label">
          {p.label}
          <span className="sr-only">{` ${symbol}`}</span>
        </label>
        {p.tag && <span id={tagId} className="panel-tag">{p.tag}</span>}
      </div>
      <div className="panel-main">
        <input
          id={p.id} ref={p.inputRef} name={p.name} className={p.updating ? 'amount-input updating' : 'amount-input'}
          inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0.00"
          value={p.value} onChange={p.onChange} aria-describedby={describedBy}
        />
        {chip}
      </div>
      {p.balance !== null && <div className="panel-bottom">
        <span id={balanceId} className="panel-balance">{wholeTokens(p.balance)}</span>
        {p.max && <button type="button" className="pill-button" aria-describedby={balanceId} onClick={p.max.onClick} disabled={p.max.disabled}>{t('swap.max')}</button>}
      </div>}
    </div>
  );
}
