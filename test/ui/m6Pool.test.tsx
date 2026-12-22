// @vitest-environment happy-dom
// FR-P3 on the Pool screen: the depth line in its four states.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PoolPage } from '../../src/features/pool/PoolPage.tsx';
import { DEPTH_BPS } from '../../src/core/pool/depth.ts';
import { sellSizeForImpactBps } from '../../src/core/amm/impact.ts';
import { amountText } from '../../src/features/swap/format.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops } from '../helpers/m6Setup.tsx';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach((s) => s()); vi.restoreAllMocks(); });
const depth = () => document.querySelector('.pool-depth');

test('a read pool shows the three sale sizes with their price change', async () => {
  const m = await setupM6(); const st = m.pool.getSnapshot().state!;
  render(<MemoryRouter><PoolPage /></MemoryRouter>);
  expect(screen.getByText(t('pool.depth.label'))).toBeTruthy();
  expect(depth()!.querySelector('p')?.textContent).toBe('Compare your average sale price with the pool price now. These drops do not include the pool fee.');
  const items = [...depth()!.querySelectorAll('li')];
  expect(items.map(li => li.querySelector('span')?.textContent)).toEqual(DEPTH_BPS.map(bps =>
    amountText(TESTNET, sellSizeForImpactBps(st.reservePdex, bps), 'PDEX', 'down')));
  expect(items.map(li => li.lastElementChild?.textContent)).toEqual([
    'About 1% less per PDEX', 'About 2% less per PDEX', 'About 5% less per PDEX',
  ]);
});
test.each([
  ['loading', { pool: 'unknown', state: null, head: null }, 'pool.depth.loading'],
  ['unknown', { pool: 'unknown', state: null }, 'value.unknown'],
  ['none', { pool: 'none', state: null }, 'value.none'],
] as const)('%s pool read says so and shows no numbers', async (_n, patch, key) => {
  const m = await setupM6(); vi.spyOn(m.pool, 'getSnapshot').mockReturnValue({ ...m.pool.getSnapshot(), ...patch } as never);
  render(<MemoryRouter><PoolPage /></MemoryRouter>);
  expect(depth()!.textContent).toContain(t(key)); expect(depth()!.querySelector('li')).toBeNull();
  expect(depth()!.querySelector('p')).toBeNull();
});

test('Add keeps only the risk note link to the shares answer (#464)', async () => {
  await setupM6();
  render(<MemoryRouter><PoolPage /></MemoryRouter>);
  expect(screen.queryByRole('link', { name: 'What do I get?' })).toBeNull();
  const link = screen.getByRole('link', { name: t('pool.learn') });
  expect(link.getAttribute('href')).toBe('/help?topic=pool-shares');
  expect(link.closest('.pool-notes')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: t('pool.tab.remove') }));
  expect(screen.queryByRole('link', { name: 'What do I get?' })).toBeNull();
});
