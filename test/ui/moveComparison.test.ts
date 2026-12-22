// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { previewMove } from '../../e2e/support/previewMove.ts';

for (const incoming of [true, false]) {
  test(`Move comparison preserves the original and puts the sender first (incoming=${incoming})`, () => {
    const card = document.createElement('section');
    card.innerHTML = `<p>Intro</p><ol>Steps</ol><p>Separate approval</p>
      <form><fieldset><div class="token-panel">From</div><div class="token-panel">To</div>
      <p class="move-wide note" id="linked">Linked tokens</p>
      ${incoming ? '' : '<label class="check"><input type="checkbox">First swap</label>'}
      ${incoming ? '<p>Paste help</p><label>Address<input placeholder="es"></label>' : '<label>Recipient<input placeholder="0x"></label>'}
      <div class="quote-summary"><dl>Fees</dl><p>Review</p><p>Time</p><p>No refund</p></div></fieldset>
      <div class="move-wallets"><button>Polkadex</button><button>Ethereum</button></div>
      <button type="submit">Review move</button></form>`;
    const original = card.innerHTML;
    const preview = previewMove(card, incoming);
    expect(card.innerHTML).toBe(original);
    expect([...preview.querySelectorAll('.token-panel')].map(panel => panel.firstElementChild?.textContent))
      .toEqual(incoming ? ['Ethereum', 'Polkadex'] : ['Polkadex', 'Ethereum']);
    expect(preview.querySelector('details dl')?.textContent).toBe('Fees');
    expect(preview.querySelector('.quote-summary > p')?.textContent).toBe('Time');
    expect(preview.querySelector('.quote-summary details')?.textContent).toContain('No refund');
    expect(preview.querySelector('input[placeholder]')?.closest('details')?.open).toBe(false);
    expect(preview.querySelector('.quote-summary details #linked')?.textContent).toBe('Linked tokens');
    if (!incoming) expect(preview.querySelector('input[type=checkbox]')?.closest('details')?.open).toBe(false);
    for (const summary of preview.querySelectorAll('summary')) expect(summary.style.minHeight).toBe('44px');
    expect(preview.querySelector('button[type=submit]')?.textContent).toBe('Review move');
  });
}
