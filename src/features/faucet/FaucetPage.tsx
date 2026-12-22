import { useEffect, useRef, useState, type FormEvent } from 'react';
import { blake2b } from '@noble/hashes/blake2b';
import { checkSs58 } from '../../core/encoding/ss58.ts';
import { t } from '../../copy/en.ts';
import { readFaucetStatus, requestDrip, type DripOutcome, type FaucetStats } from './faucetApi.ts';

import type { PageProps } from '../../ui/pageLoaders.ts';

type Result = { kind: 'sent'; address: string; hash: string | null } | { kind: 'error'; message: string };

function errorText(outcome: Exclude<DripOutcome, { kind: 'sent' }>): string {
  if (outcome.kind === 'limited') return outcome.seconds ? t('faucet.retry', { seconds: outcome.seconds }) : t('faucet.limited');
  return t(outcome.kind === 'invalid' ? 'faucet.invalid' : 'faucet.uncertain');
}

// The browser calls the faucet host itself (DECISIONS 278): the base is the
// network's faucetUrl, and the page sends nothing but the address.
export function FaucetPage({ net }: PageProps) {
  const base = net.faucetUrl;
  const [stats, setStats] = useState<FaucetStats | 'offline' | null>(null);
  useEffect(() => {
    if (!base) return;
    let active = true;
    void readFaucetStatus(base).then((value) => { if (active) setStats(value ?? 'offline'); });
    return () => { active = false; };
  }, [base]);
  const available = stats !== null && stats !== 'offline';
  const mismatch = available && String(stats.assetId) !== net.assets.USDT!.assetsPalletId;
  const [address, setAddress] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);

  async function claim(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || mismatch || !base) return;
    const recipient = address.trim();
    if (!checkSs58(recipient, blake2b).ok) {
      setResult({ kind: 'error', message: t('faucet.invalid') });
      return;
    }
    inFlight.current = true;
    setPending(true);
    setResult(null);
    const outcome = await requestDrip(base, recipient);
    setResult(outcome.kind === 'sent' ? { kind: 'sent', address: recipient, hash: outcome.hash } : { kind: 'error', message: errorText(outcome) });
    inFlight.current = false;
    setPending(false);
  }

  return <section className="card page-card" aria-labelledby="faucet-title">
    <h1 id="faucet-title" className="card-title" tabIndex={-1}>{t('nav.faucet')}</h1>
    <p className="faucet-intro">{t('faucet.intro', { usdt: net.assets.USDT?.symbol ?? t('share.usdt') })}</p>
    {available && (mismatch ? <p role="alert">{t('faucet.mismatch')}</p> : <div className="task-group">
      <p>{t('faucet.amounts', { pdex: String(stats.pdex), tusdt: String(stats.tusdt) })}</p>
      <p className="muted small">{t('faucet.limits', { address: String(stats.perAddress), ip: String(stats.perIp), total: String(stats.total) })}</p>
    </div>)}
    {stats === 'offline' && <p className="text-warning">{t('faucet.noStatus')}</p>}
    {!base && <p className="text-danger">{t('faucet.unavailable')}</p>}
    <form className="faucet-form" onSubmit={claim}>
      <label htmlFor="faucet-address">{t('faucet.address')}</label>
      <input id="faucet-address" className="input" value={address} maxLength={64}
        autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={pending}
        onChange={event => { setAddress(event.target.value); setResult(null); }} />
      <button className="btn btn-accent" type="submit" disabled={pending || mismatch || !base}>{t(pending ? 'faucet.sending' : 'faucet.submit')}</button>
    </form>
    {result?.kind === 'error' && <p role="alert" className="issue issue-block">{result.message}</p>}
    {result?.kind === 'sent' && <div role="status" className="faucet-receipt">
      <p>{t('faucet.sent', { address: result.address })}</p>
      {result.hash && <p>{t('faucet.hash')} <code>{result.hash}</code></p>}
    </div>}
  </section>;
}
