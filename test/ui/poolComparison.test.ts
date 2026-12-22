// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { previewPool } from '../../e2e/support/previewPool.ts';

test('Pool comparison keeps fee, risk text and share information without changing Add', () => {
  const card = document.createElement('section');
  card.innerHTML = `<div class="pool-notes"><p class="info-chip"><span>Full risk</span></p><p>Fee</p></div>
    <details class="pool-overview" open><summary>Pool<svg class="chev"></svg></summary>
    <dl class="pool-stats">${['Reserves', 'Price', 'Supply', 'Depth', 'Rate'].map(name => '<div><dt>' + name + '</dt></div>').join('')}</dl>
    <section class="pool-position">My share</section></details>`;
  const original = card.innerHTML;
  const proposal = previewPool(card);
  expect(card.innerHTML).toBe(original);
  expect(proposal.querySelector('.pool-notes a')?.getAttribute('href')).toBe('#/help?topic=pool-shares');
  expect(proposal.querySelector('.pool-notes p:last-child')?.textContent).toBe('Fee');
  expect(proposal.querySelector('.pool-overview > dl')?.textContent).toBe('ReservesPrice');
  expect(proposal.querySelector('.pool-overview > .pool-position')?.textContent).toBe('My share');
  const details = proposal.querySelector('details details');
  expect(details?.querySelector('summary .chev')).toBeTruthy();
  expect(details?.querySelector('dl.pool-stats')).toBeTruthy();
  expect(details?.hasAttribute('open')).toBe(false);
  for (const text of ['Full risk', 'Supply', 'Depth', 'Rate']) expect(details?.textContent).toContain(text);
});
