import type { COPY } from '../../src/copy/en.ts';

export type State = 'deposit' | 'withdrawal' | 'incoming' | 'outgoing';

// Runs in the page against an empty disconnected form. Only modify the
// static design copy. The running app does not import this fixture.
export function layoutProposal({ source, state, copy }: { source: HTMLElement; state: State; copy: typeof COPY }) {
  const preview = source.cloneNode(true) as HTMLElement;
  const doc = source.ownerDocument;
  const form = preview.querySelector('form')!;
  const action = form.querySelector<HTMLButtonElement>('.btn-cta')!;
  const reason = doc.createElement('p');
  reason.id = 'design-next-step';
  reason.className = 'muted small center';
  reason.textContent = state === 'withdrawal' ? copy['pool.cta.chooseAmount'] : copy['swap.cta.enterAmount'];
  action.disabled = true;
  action.setAttribute('aria-describedby', reason.id);
  preview.querySelector('.trade-support')!.remove();

  if (state === 'deposit' || state === 'withdrawal') {
    action.textContent = state === 'deposit' ? 'Add liquidity' : copy['pool.tab.remove'];
    preview.querySelector('.pool-card .card-subtitle')!.remove();
    const overview = preview.querySelector('.pool-overview')!;
    overview.append(preview.querySelector('.pool-position')!);
    const sourceNote = form.querySelector(':scope > .info-chip');
    if (sourceNote) overview.append(sourceNote);
    form.querySelectorAll('.panel-bottom').forEach(row => row.remove());
    form.querySelectorAll('input[aria-describedby]').forEach(field => {
      const ids = field.getAttribute('aria-describedby')!.split(' ').filter(id => !id.endsWith('-balance'));
      field.setAttribute('aria-describedby', ids.join(' '));
    });
    form.querySelector('.cta-bar')!.replaceChildren(action, reason);
  } else {
    // cloneNode does not preserve a select's current choice in every browser.
    form.querySelectorAll('select').forEach((field, index) => {
      field.value = source.querySelectorAll<HTMLSelectElement>('form select')[index]!.value;
    });
    preview.querySelector('#move-title + p')!.remove();
    action.after(reason);
  }
  return preview;
}
