import { useEffect, useRef, useState, type FormEvent } from 'react';
import { blake2b } from '@noble/hashes/blake2b';
import { checkSs58 } from '../../core/encoding/ss58.ts';
import { t } from '../../copy/en.ts';

import type { PageProps } from '../../ui/pageLoaders.ts';

interface Stats { pdex: number; tusdt: number; assetId: number; perAddress: number; perIp: number; total: number }
type Result = { kind: 'sent'; address: string; hash: string | null } | { kind: 'error'; message: string };

export function FaucetPage({ net }: PageProps) {
  const [stats, setStats] = useState<Stats | 'offline' | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      let value: Stats | 'offline';
      try {
        const response = await fetch('/api/faucet');
        if (!response.ok) throw Error();
        value = await response.json();
      } catch { value = 'offline'; }
      if (active) setStats(value);
    }
    void load();
    return () => { active = false; };
  }, []);
  const available = stats !== null && stats !== 'offline';
  const mismatch = available && String(stats.assetId) !== net.assets.USDT!.assetsPalletId;
  const [address, setAddress] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);

  async function claim(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || mismatch) return;
    const recipient = address.trim();
    if (!checkSs58(recipient, blake2b).ok) {
      setResult({ kind: 'error', message: t('faucet.invalid') });
      return;
    }
    inFlight.current = true;
    setPending(true);
    setResult(null);
    try {
      const response = await fetch('/api/faucet', { method: 'POST', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'same-origin', headers: { 'X-Faucet-Address': recipient } });
      if (response.status === 429) {
        const seconds = response.headers.get('retry-after');
        setResult({ kind: 'error', message: seconds && /^\d{1,8}$/.test(seconds)
          ? t('faucet.retry', { seconds }) : t('faucet.limited') });
      } else if (response.status === 503 || response.status === 400) {
        setResult({ kind: 'error', message: t(response.status === 400 ? 'faucet.invalid' : 'faucet.unavailable') });
      } else {
        if (!response.ok) throw Error();
        const { hash } = await response.json();
        if (hash !== null && !/^0x[0-9a-f]{64}$/i.test(hash)) throw Error();
        setResult({ kind: 'sent', address: recipient, hash });
      }
    } catch {
      setResult({ kind: 'error', message: t('faucet.uncertain') });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <section className="card page-card" aria-labelledby="faucet-title">
    <h1 id="faucet-title" className="card-title" tabIndex={-1}>{t('nav.faucet')}</h1>
    <p className="muted">{t('faucet.intro')}</p>
    {available && (mismatch ? <p role="alert">{t('faucet.mismatch')}</p> : <div>
      <p>{t('faucet.amounts', { pdex: String(stats.pdex), tusdt: String(stats.tusdt) })}</p>
      <p className="muted small">{t('faucet.limits', { address: String(stats.perAddress), ip: String(stats.perIp), total: String(stats.total) })}</p>
    </div>)}
    {stats === 'offline' && <p className="muted">{t('faucet.noStatus')}</p>}
    <form className="faucet-form" onSubmit={claim}>
      <label htmlFor="faucet-address">{t('faucet.address')}</label>
      <input id="faucet-address" className="input" value={address} maxLength={64}
        autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={pending}
        onChange={event => { setAddress(event.target.value); setResult(null); }} />
      <button className="btn btn-accent" type="submit" disabled={pending || mismatch}>{t(pending ? 'faucet.sending' : 'faucet.submit')}</button>
    </form>
    {result?.kind === 'error' && <p role="alert" className="issue issue-block">{result.message}</p>}
    {result?.kind === 'sent' && <div role="status" className="faucet-receipt">
      <p>{t('faucet.sent', { address: result.address })}</p>
      {result.hash && <p>{t('faucet.hash')} <code>{result.hash}</code></p>}
    </div>}
  </section>;
}
