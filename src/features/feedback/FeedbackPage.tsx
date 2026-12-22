import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { t, type CopyKey } from '../../copy/en.ts';
import { useAppServices } from '../../ui/AppServices.tsx';
import { useWalletSnapshot } from '../../ui/WalletMenu.tsx';
import { lostFocus } from '../../ui/focusFallback.ts';
import { supportCodeOf } from '../../core/activity/activity.ts';
import { readStoredMoves } from '../bridge/shared.ts';
import { shortAddress } from '../swap/format.ts';
import { captureScreenshot, selectedImage } from './screenshot.ts';
import type { PageProps } from '../../ui/pageLoaders.ts';
import {
  buildPayload, CONTACT_MAX, contactProblem, canSendFeedback, feedbackRoute, latestSupportCode, MESSAGE_MAX, messageProblem, sendFeedback,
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
  const svc = useAppServices()!; // Every page is inside AppServicesProvider.
  const wallet = useWalletSnapshot(svc.wallet);
  const address = wallet?.selected?.address ?? null;
  const { pathname, state } = useLocation();
  const standalone = pathname === '/feedback';
  const route = feedbackRoute(standalone ? state : { from: pathname });
  const Heading = standalone ? 'h1' : 'h2';
  const [image, setImage] = useState<string | null>(null);
  const [imageError, setImageError] = useState<CopyKey | null>(null);
  const [preparing, setPreparing] = useState<'file' | 'capture' | null>(null);
  const busy = preparing !== null;
  const fileInput = useRef<HTMLInputElement>(null);
  const imageAction = useRef<HTMLButtonElement>(null);
  const removed = useRef(false);
  const capture = useRef<AbortController | null>(null);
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
  useEffect(() => { live.current = true; return () => { live.current = false; capture.current?.abort(); }; }, []);
  useEffect(() => { setShare(false); }, [address]);
  useEffect(() => {
    if (image || removed.current) imageAction.current!.focus();
    removed.current = false;
  }, [image]);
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

  async function attach(file?: File) {
    const controller = new AbortController();
    capture.current = controller;
    setPreparing(file ? 'file' : 'capture');
    setImageError(null);
    setFailure(null);
    try {
      const result = await (file ? selectedImage(file) : captureScreenshot(controller.signal));
      if (live.current) setImage(result);
    } catch {
      if (live.current) setImageError(file ? 'feedback.imageError' : 'feedback.captureError');
    } finally {
      capture.current = null;
      setPreparing(null);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || busy) return;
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
    }), image);
    inFlight.current = false;
    if (!live.current) return;
    if (outcome.kind === 'sent') { setImage(null); setImageError(null); setPhase('sent'); return; }
    setPhase('editing');
    setFailure(image && outcome.kind === 'failed' ? t('feedback.uploadError') : failureText(outcome));
  }

  function another() {
    setMessage(''); setContact(''); setTrap(''); setShare(false); setFailure(null);
    restart.current = true;
    setPhase('editing');
  }

  const sending = phase === 'sending';
  const ids = { messageHint: `${id}-mh`, messageError: `${id}-me`, contactHint: `${id}-ch`, contactError: `${id}-ce`, addressHint: `${id}-ah`, trap: `${id}-trap` };
  return <section className={`card page-card feedback-panel${preparing === 'capture' ? ' feedback-capturing' : ''}`} aria-labelledby="feedback-title">
    <Heading id="feedback-title" className="card-title" tabIndex={-1}>{t('nav.feedback')}</Heading>
    {!canSendFeedback(net.id) ? <>
      <p className="muted">{t('feedback.officialOnly')}</p>
      <a className="link" target="_blank" rel="noopener noreferrer" href={new URL('#/feedback', net.siteUrl).href}>{t('feedback.officialLink')}</a>
    </> : phase === 'sent' ?
    <div role="status" className="feedback-sent">
      <p ref={sentRef} tabIndex={-1}>{t('feedback.sent')}</p>
      <button type="button" className="btn btn-secondary" onClick={another}>{t('feedback.another')}</button>
    </div> : <>
      <p className="muted">{t('feedback.intro')}</p>
      <form className="feedback-form" noValidate aria-busy={sending || busy} onSubmit={(e) => { void submit(e); }}>
        <div className="feedback-field">
          <label htmlFor={`${id}-message`}>{t('feedback.message')}</label>
          <p id={`${id}-warning`} className="small text-warning">{t('feedback.noSecrets')}</p>
          <textarea id={`${id}-message`} ref={messageRef} className="input feedback-message" rows={6} required maxLength={MESSAGE_MAX}
            value={message} readOnly={sending} aria-invalid={problems.message !== null}
            aria-describedby={[`${id}-warning`, problems.message && ids.messageError, ids.messageHint].filter(Boolean).join(' ')}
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
        <div className="feedback-field task-group">
          <p id={`${id}-privacy`} className="muted small">{t('feedback.privacy')}</p>
          {image ? <>
            <img className="feedback-preview" src={image} alt={t('feedback.preview')} />
            <button type="button" ref={imageAction} className="btn btn-secondary" disabled={sending}
              onClick={() => { removed.current = true; setImage(null); setFailure(null); }}>
              {t('feedback.remove')}
            </button>
          </> : <>
            <div className="feedback-tools">
              {typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
                <button type="button" className="btn btn-secondary" disabled={sending || busy} aria-describedby={`${id}-privacy`}
                  onClick={() => { void attach(); }}>{t('feedback.capture')}</button>}
              <button type="button" ref={imageAction} className="btn btn-secondary" disabled={sending || busy} aria-describedby={`${id}-privacy ${id}-limits`}
                onClick={() => fileInput.current!.click()}>{t('feedback.attach')}</button>
              <input hidden tabIndex={-1} type="file" ref={fileInput} accept="image/png,image/jpeg" onChange={event => {
                const file = event.target.files![0];
                event.target.value = '';
                if (file) void attach(file);
              }} />
            </div>
            <p id={`${id}-limits`} className="muted small">{t('feedback.limits')}</p>
          </>}
          {imageError && <p role="alert" className="issue issue-block">{t(imageError)}</p>}
        </div>
        {/* A field people never see or reach; a program that fills every field fills it, and the Worker then drops the report. */}
        <div className="feedback-trap" aria-hidden="true">
          <label htmlFor={ids.trap}>{t('feedback.trap')}</label>
          <input id={ids.trap} name="website" type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>
        <p className="muted small">{t('feedback.attached')}</p>
        {failure && <p role="alert" className="issue issue-block">{failure}</p>}
        <button type="submit" className="btn btn-accent" aria-disabled={sending || busy}>{t(sending ? 'feedback.sending' : 'feedback.send')}</button>
      </form>
    </>}
  </section>;
}
