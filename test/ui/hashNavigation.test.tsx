// @vitest-environment happy-dom
// Exercise the production router style under a shared path gateway. Memory
// router tests alone cannot catch a dependency upgrade changing URL handling.
import { expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

test('deep links, navigation and unknown routes preserve the static gateway path', async () => {
  const original = location.href, base = '/ipfs/polkapool-preview/';
  history.replaceState(null, '', `${base}#/help`);
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const f = fakeSession(), timers = manualTimers();
  const router = createHashRouter(appRoutes({
    net: TESTNET, build: { version: 'test', commit: 'test', network: TESTNET.id },
    configOk: true, pathGateway: true,
    factories: {
      connect: async () => f.session, loadHash: async () => (d: Uint8Array) => blake2AsU8a(d, 512),
      win: {}, storage: memoryStorage(), ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'test',
    },
  }));
  try {
    render(<RouterProvider router={router} />);
    await act(async () => { await flush(); });
    const nav = within(screen.getByRole('navigation', { name: t('nav.main') }));
    expect(nav.getByRole('link', { name: t('nav.help') }).getAttribute('aria-current')).toBe('page');
    const user = userEvent.setup();
    for (const [label, path] of [['nav.activity', '/activity'], ['nav.pool', '/pool'], ['nav.swap', '/']] as const) {
      await user.click(nav.getByRole('link', { name: t(label) }));
      await act(async () => { await flush(); });
      expect(location.pathname).toBe(base);
      expect(location.hash).toBe(`#${path}`);
      expect(nav.getByRole('link', { name: t(label) }).getAttribute('aria-current')).toBe('page');
    }
    await act(async () => { await router.navigate('/missing-page'); });
    expect(screen.getByRole('heading', { name: t('shell.notFound') })).toBeTruthy();
    await user.click(screen.getByRole('link', { name: t('shell.backToSwap') }));
    expect(location.pathname).toBe(base); expect(location.hash).toBe('#/');
    expect(screen.getByRole('alert').textContent).toContain(t('shell.pathGateway'));
  } finally {
    cleanup(); router.dispose(); warning.mockRestore(); history.replaceState(null, '', original);
  }
});
