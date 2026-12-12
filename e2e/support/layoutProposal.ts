import type { COPY } from '../../src/copy/en.ts';

export type State = 'deposit' | 'withdrawal' | 'incoming' | 'outgoing';

// Runs in the page against an empty disconnected form. Only modify the
// static design copy. The running app does not import this fixture.
export function layoutProposal({ source, state, copy, transferCard }: {
  source: HTMLElement; state: State; copy: typeof COPY; transferCard?: { native: string };
}) {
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
    if (!transferCard) preview.querySelector('#move-title + p')!.remove();
    action.after(reason);

    // Separate #225 comparison. The original #258 pictures keep their own layout.
    if (transferCard) {
      // Keep the introduction explaining the optional swap, outside the numbered direct move.
      for (const step of preview.querySelectorAll('.move-steps li')) {
        if (step.textContent === copy['move.stepSwap']) step.remove();
      }
      const fields = form.querySelector('.move-fields')!;
      const amount = fields.querySelector('input[inputmode="decimal"]')!.closest('label')!;
      const panels = Array.from(fields.querySelectorAll<HTMLSelectElement>('label > select'), select => {
        const panel = doc.createElement('div');
        panel.className = 'token-panel';
        const label = select.closest('label')!;
        label.replaceWith(panel);
        panel.append(label);
        return panel;
      });
      panels[0]!.append(amount);
      const receive = doc.createElement('label');
      receive.append(copy['move.receiveAmount']);
      const output = doc.createElement('output');
      output.className = 'muted';
      output.textContent = copy['value.unknown'];
      receive.append(output);
      panels[1]!.append(receive);

      const summary = doc.createElement('div');
      summary.className = 'move-wide quote-summary';
      const fees = doc.createElement('dl');
      fees.className = 'kv quote-essentials';
      const token = panels[0]!.querySelector('select')!.selectedOptions[0]!.text;
      for (const [title, unit] of [[copy['move.tokenFee'], token], [copy['move.deliveryFee'], transferCard.native],
        [copy['wallet.gas'], transferCard.native]] as const) {
        const row = doc.createElement('div'), name = doc.createElement('dt'), value = doc.createElement('dd');
        name.textContent = title + ' (' + unit + ')';
        value.textContent = copy['value.unknown'];
        row.append(name, value);
        fees.append(row);
      }
      const hint = doc.createElement('p'), timing = doc.createElement('p'), warning = doc.createElement('p');
      hint.className = 'muted small';
      hint.textContent = copy['swap.reviewHint'];
      timing.textContent = copy[state === 'incoming' ? 'move.waitIn' : 'move.waitOut'];
      warning.className = 'note';
      warning.textContent = copy['move.expiryNoteNone'];
      summary.append(fees, hint, timing, warning);
      fields.querySelector('.move-wide.note')!.after(summary);
    }
  }
  return preview;
}
