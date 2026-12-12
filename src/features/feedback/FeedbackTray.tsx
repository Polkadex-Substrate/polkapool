import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../copy/en.ts';
import { DeferredPage } from '../../ui/DeferredPage.tsx';
import type { PageProps } from '../../ui/pageLoaders.ts';
import { CloseIcon } from '../../ui/icons.tsx';

function Tray({ net, build, onClose }: PageProps & { onClose(): void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    panel.current!.showModal();
    close.current!.focus();
  }, []);
  return (
    <dialog className="feedback-tray" aria-label={t('nav.feedback')} ref={panel} onClose={onClose}>
      <button className="icon-button feedback-close" type="button" ref={close} aria-label={t('feedback.close')}
        onClick={() => panel.current!.close()}><CloseIcon /></button>
      <DeferredPage page="feedback" net={net} build={build} />
    </dialog>
  );
}

/** The native dialog keeps the page mounted, traps focus and handles Escape. */
export function FeedbackTray(props: PageProps) {
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={tab} className="feedback-tab" type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 2.5h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-4l-5 3v-3H5a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3Z" />
        <path d="M6 7h8M6 10h5" />
      </svg>
      <span>{t('feedback.tab')}</span>
    </button>
    {open && <Tray {...props} onClose={() => { setOpen(false); tab.current!.focus(); }} />}
  </>;
}
