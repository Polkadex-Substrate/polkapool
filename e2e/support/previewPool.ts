// Disconnected Add comparison only. Keep the full notice, including the
// comparison with holding both tokens, in a second disclosure.
export function previewPool(card: HTMLElement): HTMLElement {
  const preview = card.cloneNode(true) as HTMLElement;
  const overview = preview.querySelector('.pool-overview')!;
  const stats = overview.querySelector('.pool-stats')!;
  const extra = document.createElement('details');
  extra.className = 'details-row';
  const label = document.createElement('summary');
  label.textContent = 'More about fees and risks';
  label.append(overview.querySelector('summary .chev')!.cloneNode(true));
  const more = document.createElement('dl');
  more.className = 'kv pool-stats';
  more.append(...Array.from(stats.children).slice(2));
  const notice = preview.querySelector('.pool-notes .info-chip span')!;
  const full = document.createElement('p');
  full.append(...notice.childNodes);
  const help = document.createElement('a');
  help.className = 'link';
  help.href = '#/help?topic=pool-shares';
  help.textContent = 'Learn more';
  notice.append('If prices change, you may get back less than you put in. ', help);
  extra.append(label, full, more);
  overview.append(extra);
  return preview;
}
