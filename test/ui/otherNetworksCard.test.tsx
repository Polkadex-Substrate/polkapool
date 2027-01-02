// @vitest-environment happy-dom
// The Other Networks card: own network names, the arrow, and each wallet beside its network (#539, #540).
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { currentDirection, directionButton } from '../helpers/direction.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const NET = { ...TESTNET, label: 'Home', bridge: { ...TESTNET.bridge!, chainName: 'Peer' } };
const panels = () => [...document.querySelectorAll<HTMLElement>('.move-panels > .token-panel')];
const chips = () => panels().map(p => p.querySelector('.token-name')!.textContent);
const wallets = () => panels().map(p => within(p).getAllByRole('button').map(b => b.textContent));
const described = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent?.trim()).join(' ');
const said = () => document.querySelector('.move-switched')!.textContent;

async function openCard(net = NET) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixtures only')));
  let paused: string[] = [];
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => !paused.includes(op));
  const m = mountApp({ net }), user = userEvent.setup();
  await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  const move = m.services().move!;
  const pause = async (...keys: string[]) => {
    paused = keys;
    await act(async () => { await m.services().status!.refresh(); await flush(); });
  };
  return { m, user, move, pause };
}

test('each token names the network of its own side, in both directions', async () => {
  const { user } = await openCard();
  expect(chips()).toEqual(['Peer', 'Home']);
  await user.click(directionButton());
  expect(chips()).toEqual(['Home', 'Peer']);
  expect(screen.getByRole('combobox', { name: 'From Home' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'To Peer' })).toBeTruthy();
});

test('the card says what it does, and the mode keeps its name', async () => {
  await openCard();
  expect(screen.getByRole('heading', { level: 1, name: 'Move tokens between networks' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Other Networks' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('Networks to use')).toBeNull();
});

test('the arrow sits between the panels and says where it leads', async () => {
  const { user, m } = await openCard();
  const button = directionButton();
  expect(button.parentElement!.previousElementSibling).toBe(panels()[0]);
  expect(button.parentElement!.nextElementSibling).toBe(panels()[1]);
  expect(button.getAttribute('aria-label')).toBe('Send the other way: Home to Peer');
  expect(button.type).toBe('button');
  expect(described(button)).toBe(t('move.linkedWay'));
  button.focus();
  await user.keyboard('{Enter}');
  expect(currentDirection()).toBe('out');
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-label')).toBe('Send the other way: Peer to Home');
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('a switch clears the amount and the address check, and says what changed until the next edit', async () => {
  const { user, move } = await openCard();
  expect(document.querySelector('.move-switched')!.getAttribute('role')).toBe('status');
  expect(said()).toBe('');
  await user.click(directionButton());
  expect(said()).toBe('Now Home to Peer.');
  await user.type(screen.getByLabelText('Amount of PDEX'), '4');
  expect(said()).toBe('');
  act(() => move.confirmRecipient(true));
  await user.click(directionButton());
  expect(move.getSnapshot()).toMatchObject({ form: { direction: 'in', asset: 'PDEX', text: '' }, recipientConfirmed: false });
  expect(said()).toBe('Now Peer to Home. Your amount was cleared.');
  await user.selectOptions(screen.getByRole('combobox', { name: 'From Peer' }), 'USDT');
  expect(said()).toBe('');
});

test('a switch turns First swap off, says so, and never turns it back on', async () => {
  const { user, move } = await openCard();
  await user.click(directionButton());
  await user.click(screen.getByRole('checkbox', { name: /First swap/ }));
  await user.click(directionButton());
  expect(said()).toBe('Now Peer to Home. First swap is off.');
  await user.click(directionButton());
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /First swap/ }).checked).toBe(false);
  expect(move.getSnapshot().workspace.swapFirst).toBe(false);
});

test('a typed address on the other network is kept but must be checked again', async () => {
  const { user, move } = await openCard();
  await user.click(directionButton());
  await user.click(screen.getByRole('button', { name: t('move.otherAddress') }));
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Peer' })), '0x123');
  act(() => move.confirmRecipient(true));
  await user.click(directionButton());
  await user.click(directionButton());
  expect(screen.getByLabelText<HTMLInputElement>(t('move.recipient', { chain: 'Peer' })).value).toBe('0x123');
  expect(move.getSnapshot().recipientConfirmed).toBe(false);
});

test('each wallet button sits in the panel of its network and moves with it', async () => {
  const { user } = await openCard();
  const ethereum = COPY['move.connectEthereum'], polkadex = COPY['move.connectPolkadex'];
  expect(wallets()).toEqual([[ethereum], [polkadex]]);
  await user.click(directionButton());
  expect(wallets()).toEqual([[polkadex], [ethereum]]);
});

test('a closed way cannot be picked and the page says why; an open way out stays usable', async () => {
  const { user, move, pause } = await openCard();
  await user.type(screen.getByLabelText('Amount of PDEX'), '45');
  await pause('moveOut');
  const form = move.getSnapshot().form, button = directionButton();
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.disabled).toBe(false);
  expect(described(button)).toBe('Home to Peer is closed. ' + t('status.dir.why.unverified') + ' Help with moves');
  await user.click(button);
  expect(move.getSnapshot().form).toBe(form);
  expect(said()).toBe('');
  await pause('moveIn');
  expect(button.hasAttribute('aria-disabled')).toBe(false);
  await user.click(button);
  expect(currentDirection()).toBe('out');
  await pause('moveIn', 'moveOut');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(described(button)).toContain('Both ways are closed.');
});

test('pressing the arrow toward a closed way leaves an error on the page alone', async () => {
  const { user, move, pause } = await openCard();
  await pause('moveOut');
  act(() => move.setError('move.noEvmWallet'));
  await user.click(directionButton());
  expect(move.getSnapshot().error).toBe('move.noEvmWallet');
});

test('nothing in the pair can change while the app is busy', async () => {
  const { user, move } = await openCard();
  await user.type(screen.getByLabelText('Amount of PDEX'), '3');
  let done!: () => void;
  vi.spyOn(move, 'checkDirectWallet').mockImplementation(() => new Promise<void>(resolve => { done = resolve; }));
  await user.click(document.querySelector<HTMLButtonElement>('.move-card button[type=submit]')!);
  const button = directionButton();
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(described(button)).toContain('Wait for this step to end.');
  await user.click(button);
  expect(move.getSnapshot().form).toMatchObject({ direction: 'in', text: '3' });
  for (const field of panels().flatMap(p => [...p.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')])) expect(field.closest('fieldset[disabled]')).toBeTruthy();
  expect(wallets()).toEqual([[COPY['move.connectEthereum']], [COPY['move.connectPolkadex']]]);
  for (const button of panels().flatMap(p => [...p.querySelectorAll('button')])) expect(button.closest('fieldset[disabled]')).toBeNull();
  await act(async () => { done(); await flush(); });
  expect(button.hasAttribute('aria-disabled')).toBe(false);
});
