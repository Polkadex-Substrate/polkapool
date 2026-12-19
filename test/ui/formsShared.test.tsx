// @vitest-environment happy-dom
// UI-19, UI-24, UI-25, 5.4 and O3: one settings popover and token panel, typed buttons, no dangling aria-controls,
// the protection error once, settings that never come back by themselves.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { COPY, t } from '../../src/copy/en.ts';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { LP_SUPPLY, flush, type manualTimers } from '../helpers/fakeSession.ts';
import { liveRegionBreaches } from '../helpers/liveRegions.ts';
import { startForm as start } from '../helpers/formsMount.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const settle = async (timers?: ReturnType<typeof manualTimers>) => { await act(async () => { timers?.runAll(); await flush(); }); };
const gear = () => screen.getByRole('button', { name: COPY['swap.settings'] });
const danglingControls = (): string[] => [...document.querySelectorAll('[aria-controls]')]
  .flatMap((e) => e.getAttribute('aria-controls')!.split(/\s+/).filter((id) => !document.getElementById(id)).map((id) => `${e.tagName}#${e.id} -> ${id}`));

test('Swap and Pool settings are the same panel: same structure, name, classes and buttons', async () => {
  const shape = (): string => {
    const p = document.querySelector('.settings-panel')!;
    return [...p.querySelectorAll('*')].map((e) => `${e.tagName}.${e.className}`).join('|');
  };
  const a = await start('/'); await a.user.click(gear()); const swapShape = shape();
  const swapRadios = [...document.querySelectorAll<HTMLInputElement>('.settings-panel input[type=radio]')].map((r) => r.name);
  cleanup();
  const b = await start('/pool'); await b.user.click(gear());
  const poolRadios = [...document.querySelectorAll<HTMLInputElement>('.settings-panel input[type=radio]')].map((r) => r.name);
  // Swap adds only the wallet minimum block under the error line.
  expect(swapShape.replace(/\|DIV\.advanced.*$/, '')).toBe(shape());
  expect(new Set(swapRadios).size).toBe(1); expect(new Set(poolRadios).size).toBe(1);
});

test('Pool settings open without a wallet even when the Pool page loads after the shell', async () => {
  const load = pageLoaders.pool;
  vi.spyOn(pageLoaders, 'pool').mockImplementationOnce(async () => {
    // Model a slow page import that outlasts the initial session updates.
    await flush(30);
    return load();
  });
  const { user } = await start('/pool', { connect: false });
  await user.click(gear());
  expect(screen.getByRole('group', { name: COPY['swap.settingsTitle'] })).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(gear());
});

test('every amount input on Swap and Pool carries a name, and no button is without an explicit type', async () => {
  for (const path of ['/', '/pool']) {
    cleanup(); await start(path);
    expect([...document.querySelectorAll('main input.amount-input')].every((i) => (i as HTMLInputElement).name !== '')).toBe(true);
    expect([...document.querySelectorAll('main button:not([type]), main form button:not([type])')].map((b) => b.outerHTML)).toEqual([]);
  }
  cleanup(); const w = await start('/pool', { held: LP_SUPPLY / 100n });
  await w.user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
  expect([...document.querySelectorAll('main button:not([type])')].map((b) => b.outerHTML)).toEqual([]);
});
test('aria-controls names an element only while the panel is open, on both settings triggers', async () => {
  for (const path of ['/', '/pool']) {
    cleanup(); const { user } = await start(path);
    expect(gear().getAttribute('aria-controls')).toBeNull(); expect(gear().getAttribute('aria-expanded')).toBe('false'); expect(danglingControls()).toEqual([]);
    await user.click(gear()); expect(gear().getAttribute('aria-controls')).not.toBeNull(); expect(gear().getAttribute('aria-expanded')).toBe('true'); expect(danglingControls()).toEqual([]);
  }
});
test('the wallet trigger names its menu only while it is open', async () => {
  const { user } = await start('/', { connect: false });
  const trigger = within(screen.getByRole('banner')).getByRole('button', { name: COPY['wallet.connectWallet'] });
  expect(trigger.getAttribute('aria-controls')).toBeNull(); expect(danglingControls()).toEqual([]);
  await user.click(trigger); expect(trigger.getAttribute('aria-controls')).not.toBeNull(); expect(trigger.getAttribute('aria-expanded')).toBe('true'); expect(danglingControls()).toEqual([]);
});
test('with the settings open and an invalid custom value, protection.invalid appears once; closed, the card shows it', async () => {
  for (const path of ['/', '/pool']) {
    cleanup(); const { user, timers } = await start(path);
    const field = path === '/' ? screen.getByLabelText(/You pay/) : screen.getByLabelText(/You add tUSDT/);
    await user.click(field); await user.keyboard('1'); await settle(timers);
    await user.click(gear()); await user.click(screen.getByRole('radio', { name: COPY['swap.protection.custom'] }));
    await user.type(screen.getByLabelText(COPY['swap.protection.customLabel']), '99'); await settle(timers);
    const text = t('protection.invalid', { protectionMax: '5%' });
    const count = () => [...document.querySelectorAll('p')].filter((p) => p.textContent === text).length;
    expect(count()).toBe(1);
    expect(document.querySelector<HTMLButtonElement>('.cta-bar button')!.disabled).toBe(true);
    await user.click(gear()); await settle(timers);
    expect(count()).toBe(1); expect(document.querySelector('.settings-panel')).toBeNull();
  }
});
test('the settings panel closes when a review opens, takes no focus, and never reopens by itself', async () => {
  const { user, timers } = await start('/'); const pay = screen.getByLabelText(/You pay/);
  await user.click(pay); await user.keyboard('10'); await settle(timers);
  await user.click(gear()); expect(gear().getAttribute('aria-expanded')).toBe('true');
  pay.focus(); await user.keyboard('{Enter}');
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(gear().getAttribute('aria-expanded')).toBe('false'); expect(document.querySelector('.settings-panel')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: COPY['swap.reviewTitle'] }));
  await user.keyboard('{Escape}'); expect(document.querySelector('.settings-panel')).toBeNull(); expect(gear().getAttribute('aria-expanded')).toBe('false');
});
test('the fee Try again button is a sibling of its live region on Swap, and on Pool, and neither region holds a control', async () => {
  const prepare = (f: { session: { estimateFee: unknown } }): void => { f.session.estimateFee = async () => { throw new Error('rpc'); }; };
  const swap = await start('/', { prepare }); const pay = screen.getByLabelText(/You pay/);
  await swap.user.click(pay); await swap.user.keyboard('10'); await settle(swap.timers);
  const retry = await screen.findAllByRole('button', { name: COPY['swap.feeRetry'] });
  expect(retry).toHaveLength(1); expect(retry[0]!.closest('[role="status"]')).toBeNull(); expect(liveRegionBreaches(document.body)).toEqual([]);
  expect(screen.getAllByText(COPY['preflight.feeFailed'])).toHaveLength(1);
  cleanup();
  const pool = await start('/pool', { prepare }); const usdt = screen.getByLabelText(/You add tUSDT/);
  await pool.user.click(usdt); await pool.user.keyboard('1'); await settle(pool.timers);
  const again = await screen.findAllByRole('button', { name: COPY['swap.feeRetry'] });
  expect(again[0]!.closest('[role="status"]')).toBeNull(); expect(liveRegionBreaches(document.body)).toEqual([]);
  fireEvent.click(again[0]!);
});

test('one h1 on every top-level screen and on the Move screen', async () => {
  for (const path of ['/', '/pool', '/activity', '/status', '/help']) {
    cleanup(); await start(path, { connect: false });
    await screen.findAllByRole('heading', { level: 1 });
    expect(screen.getAllByRole('heading', { level: 1 }), path).toHaveLength(1);
  }
});
test('the tracker title is an h3 when its card sits under another card', async () => {
  const { TxProgress } = await import('../../src/ui/TxProgress.tsx');
  const { render } = await import('@testing-library/react');
  const { TESTNET } = await import('../../src/config/networks.ts');
  const props = { net: TESTNET, title: 'Tracker', state: { name: 'broadcast' }, retracted: false, supportCode: '0xabcd1234', txHash: null, vars: {}, result: null, againLabel: 'Again', onAgain: () => {} } as unknown as Parameters<typeof TxProgress>[0];
  const a = render(<TxProgress {...props} titleLevel={3} />);
  expect(a.container.querySelector('h3.tracker-title')).not.toBeNull(); expect(a.container.querySelector('h2')).toBeNull();
  a.unmount();
  const b = render(<TxProgress {...props} />);
  expect(b.container.querySelector('h2.tracker-title')).not.toBeNull();
});

test.each([
  ['/', /You pay PDEX/, 'swap-issue'],
  ['/', /You receive tUSDT/, 'swap-issue'],
  ['/pool', /You add PDEX/, 'pool-issue'],
] as const)('one pending fee message describes the disabled action on %s for %s', async (path, label, id) => {
  const { user, timers } = await start(path, { prepare: f => {
    f.session.estimateFee = () => new Promise(() => {});
  } });
  await user.type(await screen.findByLabelText(label), '10');
  await settle(timers);
  const issue = document.getElementById(id)!;
  const action = document.querySelector<HTMLButtonElement>('.swap-form .cta-bar button')!;
  expect(action.disabled).toBe(true);
  expect(action.getAttribute('aria-describedby')).toBe(id);
  expect(issue.getAttribute('role')).toBe('status');
  expect.soft(issue.textContent).toBe('We are working out the network fee.');
  expect(screen.getAllByText(/network fee/i).filter(el => el.closest('[role="status"]'))).toHaveLength(1);
  if (id === 'swap-issue') expect(within(issue).getByText(COPY['swap.estimatingFee']).classList.contains('text-warning')).toBe(true);
});

test.each([['/', /You pay PDEX/], ['/pool', /You add PDEX/]] as const)(
  'a failed balance read on %s still explains the missing check without claiming success', async (path, label) => {
    const { user, timers } = await start(path, { prepare: f => {
      f.session.balances = async () => { throw new Error('offline'); };
    } });
    await user.type(await screen.findByLabelText(label), '10');
    await settle(timers);
    expect(screen.getByText('We need to check your balances.').closest('[role="status"]')).toBeTruthy();
    expect(document.querySelector<HTMLButtonElement>('.swap-form .cta-bar button')!.disabled).toBe(true);
  },
);
