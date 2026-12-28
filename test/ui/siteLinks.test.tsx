// @vitest-environment happy-dom
// Support and terms live on the website (#116). The app links to both from every page and from Help.
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { NETWORKS } from '../../src/config/networks.ts';
import { mountApp } from '../helpers/mountApp.tsx';

afterEach(cleanup);
const LINKS = [
  ['Support (opens in a new tab)', 'https://polkadex.ee/polkapool/support'],
  ['Terms of use (opens in a new tab)', 'https://polkadex.ee/polkapool/terms'],
] as const;
const check = (root: HTMLElement) => {
  for (const [name, href] of LINKS) {
    const link = within(root).getByRole('link', { name });
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([href, '_blank', 'noopener noreferrer']);
  }
};

test.each(['/', '/pool', '/activity', '/status', '/help', '/no-such-page'])('the footer on %s links to support and terms, without a wallet', (path) => {
  mountApp({ path });
  check(screen.getByRole('contentinfo'));
});

test.each(Object.values(NETWORKS).map((net) => [net.id, net] as const))('Help on %s links to both, and still when it is shown outside the router', (_id, net) => {
  const routed = render(<MemoryRouter><HelpPage net={net} /></MemoryRouter>);
  check(routed.container);
  routed.unmount();
  check(render(<HelpPage net={net} />).container);
});
