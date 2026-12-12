import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { t, type CopyKey } from '../../copy/en.ts';
import { useAppServices } from '../../ui/AppServices.tsx';
import { useWalletSnapshot } from '../../ui/WalletMenu.tsx';
import { lostFocus } from '../../ui/focusFallback.ts';
import { supportCodeOf } from '../../core/activity/activity.ts';
import { readStoredMoves } from '../bridge/shared.ts';
import { shortAddress } from '../swap/format.ts';
import type { PageProps } from '../../ui/pageLoaders.ts';
import {
  buildPayload, canSendFeedback, CONTACT_MAX, contactProblem, feedbackRoute, latestSupportCode, MESSAGE_MAX, messageProblem, sendFeedback,
  userAgentText, type FeedbackOutcome,
} from './feedback.ts';

function failureText(outcome: Exclude<FeedbackOutcome, { kind: 'sent' }>): string {
  if (outcome.kind === 'limited') return outcome.seconds ? t('feedback.limitedFor', { seconds: outcome.seconds }) : t('feedback.limited');
  return t(outcome.kind === 'invalid' ? 'feedback.invalid' : 'feedback.failed');
}

/**
 * "Report a problem" (issue #200, DECISIONS 280). The report goes to the site's
 * own Worker (src/features/feedback/feedback.ts says exactly what is sent).
 * The wallet address goes only when the person ticks the box, and the box
 * exists only while a wallet is connected. It is unticked again whenever the
 * connected address changes or the wallet disconnects, so a tick given for one
 * account never sends another.
 */
export function FeedbackPage({ net, build }: PageProps) {
  if (!canSendFeedback(net.id)) {
    return <section className="card page-card" aria-labelledby="feedback-title">
      <h1 id="feedback-title" className="card-title" tabIndex={-1}>{t('nav.feedback')}</h1>
      <p className="muted">{t('feedback.officialOnly')}</p>
      <a href={new URL('#/feedback', net.siteUrl).href} target="_blank" rel="noopener noreferrer">{t('feedback.officialLink')}</a>
    </section>;
  }
  return <FeedbackForm net={net} build={build} />;
}

function FeedbackForm({ net, build }: PageProps) {
  const svc = useAppServices()!; // Every page is inside AppServicesProvider.
  const wallet = useWalletSnapshot(svc.wallet);
  const address = wallet?.selected?.address ?? null;
  const route = feedbackRoute(useLocation().state);
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [trap, setTrap] = useState('');
  const [share, setShare] = useState(false);
  const [problems, setProblems] = useState<{ message: CopyKey | null; contact: CopyKey | null }>({ message: null, contact: null });
  const [phase, setPhase] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [failure, setFailure] = useState<string | null>(null);
  const inFlight = useRef(false), live = useRef(true);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  const sentRef = useRef<HTMLParagraphElement>(null);
  const restart = useRef(false);
  const id = useId();
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setShare(false); }, [address]);
  // Sending replaced the form: its success line takes focus unless the person had moved on.
  useEffect(() => {
    if (phase === 'sent' && lostFocus()) sentRef.current!.focus();
    if (phase === 'editing' && restart.current) { restart.current = false; messageRef.current!.focus(); }
  }, [phase]);

  /** The support code of the newest swap, pool change or move saved in this browser; none when storage cannot be read. */
  function supportCode(): string | null {
    const items = svc.activity.getSnapshot().map((r) => ({ at: r.createdMs, code: r.supportCode }));
    try {
      for (const m of readStoredMoves(svc.factories.storage, net).records) items.push({ at: m.created, code: supportCodeOf(m.hash ?? undefined, m.id) });
    } catch { /* unreadable storage: only the in-memory history counts */ }
    return latestSupportCode(items);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const found = { message: messageProblem(message), contact: contactProblem(contact) };
    setProblems(found);
    setFailure(null);
    if (found.message) { messageRef.current!.focus(); return; }
    if (found.contact) { contactRef.current!.focus(); return; }
    inFlight.current = true;
    setPhase('sending');
    const outcome = await sendFeedback(buildPayload({
      message, contact, honeypot: trap, build, network: net.id, route, supportCode: supportCode(),
      userAgent: userAgentText(navigator.userAgent), nowMs: svc.factories.now(), address, includeAddress: share && address !== null,
    }));
    inFlight.current = false;
    if (!live.current) return;
    if (outcome.kind === 'sent') { setPhase('sent'); return; }
    setPhase('editing');
    setFailure(failureText(outcome));
  }

  function another() {
    setMessage(''); setContact(''); setTrap(''); setShare(false); setFailure(null);
    restart.current = true;
    setPhase('editing');
  }

  const sending = phase === 'sending';
  const ids = { messageHint: `${id}-mh`, messageError: `${id}-me`, contactHint: `${id}-ch`, contactError: `${id}-ce`, addressHint: `${id}-ah`, trap: `${id}-trap` };
  return <section className="card page-card" aria-labelledby="feedback-title">
    <h1 id="feedback-title" className="card-title" tabIndex={-1}>{t('nav.feedback')}</h1>
    {phase === 'sent' ? <div role="status" className="feedback-sent">
      <p ref={sentRef} tabIndex={-1}>{t('feedback.sent')}</p>
      <button type="button" className="btn btn-secondary" onClick={another}>{t('feedback.another')}</button>
    </div> : <>
      <p className="muted">{t('feedback.intro')}</p>
      <p className="muted small">{t('feedback.noSecrets')}</p>
      <form className="feedback-form" noValidate aria-busy={sending} onSubmit={(e) => { void submit(e); }}>
        <div className="feedback-field">
          <label htmlFor={`${id}-message`}>{t('feedback.message')}</label>
          <textarea id={`${id}-message`} ref={messageRef} className="input feedback-message" rows={6} required maxLength={MESSAGE_MAX}
            value={message} readOnly={sending} aria-invalid={problems.message !== null}
            aria-describedby={problems.message ? `${ids.messageError} ${ids.messageHint}` : ids.messageHint}
            onChange={(e) => { setMessage(e.target.value); setProblems((p) => ({ ...p, message: null })); }} />
          <p id={ids.messageHint} className="muted small">{t('feedback.messageHint')}</p>
          {problems.message && <p id={ids.messageError} className="issue issue-block">{t(problems.message)}</p>}
        </div>
        <div className="feedback-field">
          <label htmlFor={`${id}-contact`}>{t('feedback.contact')}</label>
          <input id={`${id}-contact`} ref={contactRef} className="input" type="text" maxLength={CONTACT_MAX} autoComplete="off"
            autoCapitalize="none" spellCheck={false} value={contact} readOnly={sending} aria-invalid={problems.contact !== null}
            aria-describedby={problems.contact ? `${ids.contactError} ${ids.contactHint}` : ids.contactHint}
            onChange={(e) => { setContact(e.target.value); setProblems((p) => ({ ...p, contact: null })); }} />
          <p id={ids.contactHint} className="muted small">{t('feedback.contactHint')}</p>
          {problems.contact && <p id={ids.contactError} className="issue issue-block">{t(problems.contact)}</p>}
        </div>
        {address !== null && <div className="feedback-check">
          <input id={`${id}-address`} type="checkbox" checked={share} disabled={sending} aria-describedby={ids.addressHint}
            onChange={(e) => setShare(e.target.checked)} />
          <label htmlFor={`${id}-address`}>{t('feedback.includeAddress', { address: shortAddress(address) })}</label>
          <p id={ids.addressHint} className="muted small">{t('feedback.includeAddressHint')}</p>
        </div>}
        {/* A field people never see or reach; a program that fills every field fills it, and the Worker then drops the report. */}
        <div className="feedback-trap" aria-hidden="true">
          <label htmlFor={ids.trap}>{t('feedback.trap')}</label>
          <input id={ids.trap} name="website" type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>
        <p className="muted small">{t('feedback.attached')}</p>
        {failure && <p role="alert" className="issue issue-block">{failure}</p>}
        <button type="submit" className="btn btn-accent" aria-disabled={sending}>{t(sending ? 'feedback.sending' : 'feedback.send')}</button>
      </form>
    </>}
  </section>;
}
