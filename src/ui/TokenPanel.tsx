import type { ChangeEvent, RefObject } from 'react';
import { t } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { symbolOf } from '../features/swap/format.ts';
import { TokenIcon } from './icons.tsx';
import { wholeTokens } from './wholeTokens.tsx';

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
  max: { disabled: boolean; onClick: () => void } | null;
}) {
  const symbol = symbolOf(p.net, p.asset);
  const tagId = `${p.id}-tag`, balanceId = `${p.id}-balance`;
  const describedBy = [p.hintId, p.tag ? tagId : null, p.balance === null ? null : balanceId, p.issueId].filter(Boolean).join(' ');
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
        <span className="token-chip" aria-hidden="true">
          <TokenIcon asset={p.asset} size={32} />
          <span className="token-identity">
            <span>{symbol}</span>
            <span className="token-name">{t(p.asset === 'PDEX' ? 'swap.token.pdex' : p.net.isTestnet ? 'swap.token.testUsdt' : 'swap.token.usdt')}</span>
          </span>
        </span>
      </div>
      {p.balance !== null && <div className="panel-bottom">
        <span id={balanceId} className="panel-balance">{wholeTokens(p.balance)}</span>
        {p.max && <button type="button" className="pill-button" onClick={p.max.onClick} disabled={p.max.disabled}>{t('swap.max')}</button>}
      </div>}
    </div>
  );
}
