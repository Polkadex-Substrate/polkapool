// Serialized into the comparison browser. Only the disconnected, direct move
// fixture is supported. The clone has no React handlers or wallet access.
export function previewMove(card: HTMLElement, incoming: boolean): HTMLElement {
  const preview = card.cloneNode(true) as HTMLElement;
  const disclosure = (title: string) => {
    const details = document.createElement('details');
    details.className = 'move-wide';
    const summary = document.createElement('summary');
    summary.textContent = title;
    summary.style.minHeight = '44px';
    summary.style.paddingBlock = '10px';
    details.append(summary);
    return details;
  };
  const panels = preview.querySelectorAll('.token-panel');
  const wallets = preview.querySelector('.move-wallets')!;
  const buttons = wallets.querySelectorAll('button');
  for (const index of [0, 1]) {
    const button = buttons[incoming ? 1 - index : index]!;
    button.style.whiteSpace = 'normal';
    button.style.paddingBlock = '10px';
    panels[index]!.prepend(button);
  }
  wallets.remove();
  const address = preview.querySelector(incoming ? 'input[placeholder="es"]' : 'input[placeholder="0x"]')!.closest('label')!;
  const recipient = disclosure('Send to another address');
  if (incoming) recipient.append(address.previousElementSibling!);
  address.replaceWith(recipient);
  recipient.append(address);
  const costs = preview.querySelector('.quote-summary')!;
  const time = costs.querySelectorAll('p')[1]!;
  const more = disclosure('Details');
  more.append(...preview.querySelectorAll(':scope > p, :scope > ol'), ...costs.children);
  const linked = preview.querySelector('.token-panel + p.move-wide.note')!;
  more.prepend(linked);
  const optionalSwap = preview.querySelector('label.check');
  if (optionalSwap) more.append(optionalSwap);
  const prompt = preview.querySelector('form > p.small:not(.center)');
  if (prompt) more.append(prompt);
  const total = document.createElement('strong');
  total.textContent = 'Total fees';
  const hint = document.createElement('span');
  hint.textContent = 'Enter an amount';
  const row = document.createElement('div');
  row.className = 'row';
  row.append(total, hint);
  costs.append(row, time, more);
  return preview;
}
