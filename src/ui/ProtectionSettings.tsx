import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { t } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { limitVars, percentText } from '../features/swap/format.ts';
import { CloseIcon } from './icons.tsx';

/**
 * The one price-protection popover for Swap and Pool (UI-19). Heading, Close, presets, Custom field, error
 * line, Escape, outside press and focus rules are one implementation. Swap passes its wallet minimum block as
 * `children` (under the error line); Pool passes none.
 */
export function ProtectionSettings({ id, net, help, groupName, preset, custom, error, onPreset, onCustom, trigger, onClose, children }: {
  id: string; net: Readonly<PolkadexNetworkConfig>; help: string; groupName: string;
  preset: number | null; custom: string; error: 'empty' | string | null;
  onPreset: (bps: number) => void; onCustom: (text: string) => void;
  trigger: RefObject<HTMLButtonElement>; onClose: () => void; children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Initial focus goes to the checked option once, when the popover opens. It must not depend on anything
  // that changes while open: every keystroke in the custom field and every quote refresh re-renders this.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input[type="radio"]:checked')?.focus();
  }, []);
  useEffect(() => {
    const close = (): void => { onClose(); trigger.current?.focus(); };
    const onKey = (e: KeyboardEvent): void => { if (!e.isComposing && e.key === 'Escape') close(); };
    const onOutside = (e: Event): void => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (box.current?.contains(target) || trigger.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    // Settings are non-modal. Leaving by keyboard dismisses like an outside click, without returning focus
    // or discarding the current value.
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [onClose, trigger]);
  return (
    <div className="popover settings-panel" id={id} ref={box} role="group" aria-labelledby={titleId}>
      <div className="popover-head">
        <h2 id={titleId} className="popover-title">{t('swap.settingsTitle')}</h2>
        <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={() => { onClose(); trigger.current?.focus(); }}>
          <CloseIcon />
        </button>
      </div>
      <p className="muted small">{help}</p>
      <div className="segmented" role="radiogroup" aria-labelledby={titleId}>
        {net.limits.protectionPresetsBps.map((p) => (
          <label key={p} className="seg">
            <input type="radio" name={groupName} checked={preset === p} onChange={() => onPreset(p)} />
            <span>{t('swap.percent', { x: percentText(p) })}</span>
          </label>
        ))}
        <label className="seg">
          <input type="radio" name={groupName} checked={preset === null} onChange={() => onCustom(custom)} />
          <span>{t('swap.protection.custom')}</span>
        </label>
      </div>
      {preset === null && (
        <div className="custom-row">
          <input
            className="input" inputMode="decimal" autoComplete="off" aria-label={t('swap.protection.customLabel')}
            value={custom} onChange={(e) => onCustom(e.target.value)} placeholder="0.5"
          />
          <span className="custom-suffix" aria-hidden="true">%</span>
        </div>
      )}
      <div role="status" aria-live="polite" className="small">
        {error && <p className={error === 'empty' ? 'muted' : 'text-danger'}>{t('protection.invalid', limitVars(net))}</p>}
      </div>
      {children}
    </div>
  );
}
