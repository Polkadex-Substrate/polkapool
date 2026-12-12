// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import * as services from '../../src/ui/AppServices.tsx';
import { SwapPage } from '../../src/features/swap/SwapPage.tsx';
import { PoolPage } from '../../src/features/pool/PoolPage.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { BridgeSwap } from '../../src/features/bridge/BridgeSwap.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
test('pages without services render a useful initial state, including server rendering', () => {
  vi.spyOn(services, 'useAppServices').mockReturnValue(null);
  render(<MemoryRouter><SwapPage /><PoolPage /><ActivityPage /><BridgeSwap svc={null} localSwap={() => null} onLocal={() => {}} /></MemoryRouter>);
  expect(screen.getAllByText(t('conn.connecting'))).toHaveLength(3);
  expect(screen.getByText(t('activity.localOnly'))).toBeTruthy();
  expect(renderToString(<ActivityPage />)).toContain(t('activity.localOnly'));
});
test.each(['offline', 'reconnecting', 'wrong-network'] as const)('uninitialized trade screens explain %s', (conn) => {
  vi.spyOn(services, 'useAppServices').mockReturnValue({ conn, net: TESTNET, swap: null, pool: null, loadMove: () => {}, moveGate: { allows: () => true, allowsRoute: () => true } } as unknown as services.AppServicesValue);
  expect(renderToString(<MemoryRouter><SwapPage /></MemoryRouter>)).toContain(t(conn === 'wrong-network' ? 'conn.wrongNetwork' : 'conn.offline'));
  render(<MemoryRouter><SwapPage /><PoolPage /></MemoryRouter>);
  expect(screen.getAllByText(t(conn === 'wrong-network' ? 'conn.wrongNetwork' : 'conn.offline'))).toHaveLength(2);
});
