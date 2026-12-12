import type { COPY } from '../../src/copy/en.ts';

// Detached design comparison, only for the empty Swap screen. No listeners,
// credentials or live wallet. Retire this fixture with the approved design.
export function swapProposal({ source, copy }: { source: HTMLElement; copy: typeof COPY }) {
  const preview = source.cloneNode(true) as HTMLElement;
  const doc = source.ownerDocument;
  const form = preview.querySelector<HTMLFormElement>('.swap-form')!;
  const action = form.querySelector<HTMLButtonElement>('.btn-cta')!;
  const connect = preview.querySelector('header .wallet-menu button span')!;
  connect.textContent = copy['wallet.connectWallet'];
  preview.querySelector('.card-subtitle')!.remove();
  preview.querySelector('.trade-support')!.remove();

  // Keep the network modes. Make guided routes a disclosure without
  // replacing the routes, their disabled states or their status link.
  const routes = preview.querySelector('.route-entries')!;
  const group = doc.createElement('details');
  const summary = doc.createElement('summary');
  summary.textContent = copy['route.group'];
  summary.className = 'link-button small';
  routes.before(group);
  group.append(summary, routes);

  // Keep both field descriptions and all warnings. No disconnected balance
  // placeholders or unusable Max buttons compete with the two inputs.
  form.querySelectorAll<HTMLElement>('.panel-bottom').forEach(row => { row.className = 'sr-only'; });
  const details = doc.createElement('details');
  const label = doc.createElement('summary');
  label.textContent = copy['swap.details'];
  details.className = 'details-row';
  details.append(label, form.querySelector('#swap-amount-hint')!, ...form.querySelectorAll('.info-chip'));
  form.querySelector('.panels')!.after(details);

  const reason = doc.createElement('p');
  reason.id = 'swap-next-step';
  reason.className = 'muted small center';
  reason.textContent = copy['swap.cta.enterAmount'];
  action.textContent = copy['nav.swap'];
  action.disabled = true;
  action.setAttribute('aria-describedby', reason.id);
  form.querySelector('.cta-bar')!.replaceChildren(action, reason);
  return preview;
}
