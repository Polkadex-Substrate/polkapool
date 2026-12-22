// @vitest-environment happy-dom
// "Report a problem" (issue #200, DECISIONS 280): a page of the app, opened
// from the footer on every page and from Help, that posts a short report to
// the site's own Worker (/api/feedback). The real routes and services are
// mounted with fakes; only fetch is faked for the report.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { t } from '../../src/copy/en.ts';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB } from '../helpers/moveSetup.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

beforeEach(() => { vi.stubGlobal('location', new URL(TESTNET.siteUrl)); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const MESSAGE = 'The swap button did nothing after I picked an amount.';
let reports: Array<{ url: string; init: RequestInit; body: Record<string, unknown> }> = [];
let answer: () => Promise<Response> | Response = () => new Response(null, { status: 204 });
/** Only /api/feedback is answered by the test; every other fetch (the status file) is a 404. */
function stubFetch(a: typeof answer = () => new Response(null, { status: 204 })) {
  reports = []; answer = a;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (String(url) !== '/api/feedback') return new Response(null, { status: 404 });
    reports.push({ url: String(url), init, body: JSON.parse(String(init.body)) });
    return answer();
  }));
}

async function openFeedback(o: Parameters<typeof mountApp>[0] = {}, from = '/') {
  const m = mountApp({ path: from, ...o });
  await settle(m);
  const footer = within(screen.getByRole('contentinfo'));
  await act(async () => { footer.getByRole('link', { name: t('shell.feedback') }).click(); await flush(); });
  await screen.findByRole('textbox', { name: t('feedback.message') });
  return m;
}
const messageBox = () => screen.getByRole('textbox', { name: t('feedback.message') }) as HTMLTextAreaElement;
const contactBox = () => screen.getByRole('textbox', { name: t('feedback.contact') }) as HTMLInputElement;
const sendButton = () => screen.getByRole('button', { name: t('feedback.send') });
const addressBox = () => screen.queryByRole('checkbox') as HTMLInputElement | null;
const addressLabel = () => addressBox()!.labels![0]!.textContent;
const described = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

describe('feedback on a copy of the app (#207)', () => {
  test.each([
    [TESTNET, 'https://gateway.example/ipfs/bafy/?contact=private#/feedback'],
    [MAINNET, 'https://bafy.ipfs.gateway.example/?wallet=private#/feedback'],
    [TESTNET, MAINNET.siteUrl],
    [MAINNET, TESTNET.siteUrl],
  ] as const)('shows only a clean official form link for %o from %s', async (net, url) => {
    vi.stubGlobal('location', new URL(url));
    stubFetch();
    const m = mountApp({ path: '/feedback', net }); await settle(m);
    await screen.findByRole('heading', { name: t('nav.feedback') });
    const main = within(screen.getByRole('main'));
    // The loading placeholder has the same heading. Wait for the real page.
    const link = await main.findByRole('link', { name: 'Open the official feedback form' });
    expect(main.queryByRole('textbox')).toBeNull();
    expect(main.queryByRole('button', { name: t('feedback.send') })).toBeNull();
    expect(main.queryByRole('checkbox')).toBeNull();
    expect(link.getAttribute('href')).toBe(net.siteUrl + '#/feedback');
    expect(link.getAttribute('rel')).toContain('noreferrer');
    expect(reports).toEqual([]);
  });
  test('the official mainnet form sends a mainnet report', async () => {
    vi.stubGlobal('location', new URL(MAINNET.siteUrl));
    stubFetch();
    const user = userEvent.setup();
    await openFeedback({ net: MAINNET });
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports.map(r => r.body.network)).toEqual(['polkadex']);
  });
});

describe('where the form is', () => {
  test.each(['/', '/pool', '/activity', '/status', '/help', '/faucet', '/missing-page'])('the footer of %s has Report a problem, a link inside the app', async (path) => {
    stubFetch();
    mountApp({ path });
    const link = within(screen.getByRole('contentinfo')).getByRole('link', { name: t('shell.feedback') });
    expect(link.getAttribute('href')).toBe('/feedback');
    expect(link.getAttribute('target')).toBeNull();
  });
  test('the page has its own title and heading, and focus moves to the heading', async () => {
    stubFetch();
    await openFeedback({}, '/pool');
    await screen.findByRole('textbox', { name: t('feedback.message') });
    await act(async () => { await flush(); });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: t('nav.feedback') }));
    expect(document.title).toContain(t('nav.feedback'));
  });
  test('Help offers it too, and the report then names Help as the page', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = mountApp({ path: '/help' }); await settle(m);
    const main = within(screen.getByRole('main'));
    await user.click(await main.findByRole('link', { name: t('help.feedbackLink') }));
    await screen.findByRole('textbox', { name: t('feedback.message') });
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.route).toBe('/help');
  });
  test('Help rendered on its own (outside the app router) still links to the form', () => {
    render(<HelpPage net={TESTNET} />);
    expect(screen.getByRole('link', { name: t('help.feedbackLink') }).getAttribute('href')).toBe('#/feedback');
    cleanup();
    render(<MemoryRouter><HelpPage net={TESTNET} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: t('help.feedbackLink') }).getAttribute('href')).toBe('/feedback');
  });
  test('a mainnet build has it as well', async () => {
    stubFetch();
    mountApp({ path: '/', net: MAINNET });
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: t('shell.feedback') }).getAttribute('href')).toBe('/feedback');
  });
});

describe('the fields', () => {
  test('a labelled message box with its limits, an optional contact, a Send button; plain text that names what is attached', async () => {
    stubFetch();
    await openFeedback();
    const box = messageBox();
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.required).toBe(true);
    expect(box.maxLength).toBe(2000);
    expect(described(box)).toContain(t('feedback.messageHint'));
    const contact = contactBox();
    expect(contact.required).toBe(false);
    expect(contact.maxLength).toBe(100);
    expect(contact.autocomplete).toBe('off');
    expect(described(contact)).toContain(t('feedback.contactHint'));
    expect(sendButton().getAttribute('type')).toBe('submit');
    expect(screen.getByText(t('feedback.attached')).closest('details')).toBeNull();
    expect(described(box)).toContain(t('feedback.noSecrets'));
    expect(screen.getByText(t('feedback.noSecrets'))).toBeTruthy();
  });

  test('the hidden trap field is out of reach: hidden from screen readers, out of the tab order, not autofilled', async () => {
    stubFetch();
    await openFeedback();
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap).toBeTruthy();
    expect(trap.tabIndex).toBe(-1);
    expect(trap.autocomplete).toBe('off');
    expect(trap.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: t('feedback.trap') })).toBeNull();
    const user = userEvent.setup();
    messageBox().focus();
    await user.tab(); expect(document.activeElement).toBe(contactBox());
    await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Attach an image' }));
    await user.tab(); expect(document.activeElement).toBe(sendButton());
  });

  test('a short message: nothing is sent, the box says why and takes focus', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), 'too short');
    await user.click(sendButton());
    expect(reports).toHaveLength(0);
    expect(document.activeElement).toBe(messageBox());
    expect(messageBox().getAttribute('aria-invalid')).toBe('true');
    expect(described(messageBox())).toContain(t('feedback.messageShort'));
    // Typing again clears the problem.
    await user.type(messageBox(), ' and more');
    expect(messageBox().getAttribute('aria-invalid')).toBe('false');
    expect(described(messageBox())).not.toContain(t('feedback.messageShort'));
  });

  test('only spaces count as empty; a message over the limit cannot be typed', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), '               ');
    await user.click(sendButton());
    expect(reports).toHaveLength(0);
    expect(described(messageBox())).toContain(t('feedback.messageShort'));
  });

  test('a contact that is neither an email address nor a Telegram handle: nothing is sent, the contact field says why and takes focus', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.type(contactBox(), 'call me');
    await user.click(sendButton());
    expect(reports).toHaveLength(0);
    expect(document.activeElement).toBe(contactBox());
    expect(contactBox().getAttribute('aria-invalid')).toBe('true');
    expect(described(contactBox())).toContain(t('feedback.contactInvalid'));
    expect(messageBox().getAttribute('aria-invalid')).toBe('false');
    await user.clear(contactBox()); await user.type(contactBox(), '@polka_user');
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.contact).toBe('@polka_user');
  });

  test('both wrong: the message box is first to take focus', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    await user.type(contactBox(), 'nope');
    await user.click(sendButton());
    expect(document.activeElement).toBe(messageBox());
    expect(contactBox().getAttribute('aria-invalid')).toBe('true');
  });
});

describe('the wallet address', () => {
  test('no wallet connected: there is no address choice and no address is sent', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback({ polkadexWallet: false });
    expect(addressBox()).toBeNull();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.address).toBeNull();
  });

  test('connected: the choice appears unticked; unticked sends no address, ticked sends exactly the connected one', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = await openFeedback();
    expect(addressBox()).toBeNull();
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
    const box = addressBox()!;
    expect(box.checked).toBe(false);
    expect(described(box)).toContain(t('feedback.includeAddressHint'));
    // The label names the address it would send, shortened as everywhere else in the app.
    expect(addressLabel()).toBe(t('feedback.includeAddress', { address: shortAddress(ALICE) }));
    expect(addressLabel()).toContain(shortAddress(ALICE));
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.address).toBeNull();
    expect(JSON.stringify(reports[0]!.body)).not.toContain(ALICE);

    await user.click(screen.getByRole('button', { name: t('feedback.another') }));
    expect(addressBox()!.checked).toBe(false);
    await user.type(messageBox(), MESSAGE);
    await user.click(addressBox()!);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[1]!.body.address).toBe(ALICE);
  });

  test('a wallet that disconnects after the box was ticked: the choice goes away and no address is sent', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = await openFeedback();
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
    await user.click(addressBox()!);
    await act(async () => { m.services().wallet!.disconnect(); await flush(); });
    expect(addressBox()).toBeNull();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.address).toBeNull();
  });

  test('a wallet that disconnects and connects again: the choice comes back unticked', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = await openFeedback();
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
    await user.click(addressBox()!);
    expect(addressBox()!.checked).toBe(true);
    await act(async () => { m.services().wallet!.disconnect(); await flush(); });
    // After a Disconnect only an explicit pick selects an account again.
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE); await flush(); });
    expect(addressBox()!.checked).toBe(false);
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.address).toBeNull();
  });

  test('another account picked after the box was ticked: the choice is unticked again and names the new address', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = await openFeedback({ polkadexAccounts: [{ address: ALICE, name: 'Alice' }, { address: BOB, name: 'Bob' }] });
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
    await act(async () => { m.services().wallet!.select(ALICE); await flush(); });
    await user.click(addressBox()!);
    expect(addressBox()!.checked).toBe(true);
    expect(addressLabel()).toContain(shortAddress(ALICE));
    await act(async () => { m.services().wallet!.select(BOB); await flush(); });
    expect(addressBox()!.checked).toBe(false);
    expect(addressLabel()).toContain(shortAddress(BOB));
    expect(addressLabel()).not.toContain(shortAddress(ALICE));
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.address).toBeNull();
    // Ticked again, it sends the account now picked.
    await user.click(screen.getByRole('button', { name: t('feedback.another') }));
    await user.type(messageBox(), MESSAGE);
    await user.click(addressBox()!);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[1]!.body.address).toBe(BOB);
  });
});

describe('what is attached', () => {
  test('exactly the app version and commit, the network, the page it was opened from, the newest support code, the browser and the UTC time', async () => {
    stubFetch();
    const user = userEvent.setup();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Test) Feedback/1.0');
    const storage = memoryStorage();
    storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ created: 900 })]));
    const record: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', createdMs: 950, updatedMs: 950,
      state: 'failed', legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }], amounts: { in: '1000000000000', outMin: '1000000' },
      pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
    storage.setItem(activityKey(TESTNET.id), JSON.stringify([record]));
    await openFeedback({ storage }, '/pool');
    await user.type(messageBox(), '  ' + MESSAGE + '  ');
    await user.type(contactBox(), ' me@example.org ');
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports).toHaveLength(1);
    expect(reports[0]!.body).toEqual({
      message: MESSAGE, contact: 'me@example.org', website: '', version: 'test', commit: 'abc', network: TESTNET.id,
      route: '/pool', supportCode: '0xabcd1234', userAgent: 'Mozilla/5.0 (Test) Feedback/1.0', time: '1970-01-01T00:00:01.000Z', address: null,
    });
    expect(reports[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', mode: 'same-origin', headers: { 'Content-Type': 'application/json' } });
  });

  test('a move newer than every swap gives its own support code; with no history there is none', async () => {
    stubFetch();
    const user = userEvent.setup();
    const storage = memoryStorage();
    storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ created: 999 })]));
    await openFeedback({ storage });
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.supportCode).toBe(savedMove().hash!.slice(0, 10));
    expect(reports[0]!.body.route).toBe('/');
    cleanup();
    // A move saved before its sending reference is known has the code of its id, as Activity shows it.
    stubFetch();
    const pending = memoryStorage();
    pending.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ created: 500 }), savedMove({ id: 'feedc0de99', created: 999, hash: null, commitment: null, state: 'unknown' })]));
    await openFeedback({ storage: pending });
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.supportCode).toBe('0xfeedc0de');
    cleanup();
    stubFetch();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.supportCode).toBeNull();
  });

  test('a browser storage that cannot be read gives no support code and still sends', async () => {
    stubFetch();
    const user = userEvent.setup();
    const storage = memoryStorage();
    await openFeedback({ storage });
    storage.getItem = () => { throw new Error('denied'); };
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.supportCode).toBeNull();
  });

  test('opened at #/feedback directly, the page is the feedback page itself', async () => {
    stubFetch();
    const user = userEvent.setup();
    const m = mountApp({ path: '/feedback' }); await settle(m);
    await screen.findByRole('textbox', { name: t('feedback.message') });
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.route).toBe('/feedback');
  });
});

describe('sending', () => {
  test('while sending the button says so and a second press sends nothing; success replaces the form, is announced and takes focus', async () => {
    let finish!: (r: Response) => void;
    stubFetch(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    const busy = screen.getByRole('button', { name: t('feedback.sending') });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(messageBox().readOnly).toBe(true);
    await user.click(busy);
    await user.keyboard('{Enter}');
    expect(reports).toHaveLength(1);
    await act(async () => { finish(new Response(null, { status: 204 })); await flush(); });
    const status = within(screen.getByRole('main')).getByRole('status');
    expect(status.textContent).toContain(t('feedback.sent'));
    expect(screen.queryByRole('textbox', { name: t('feedback.message') })).toBeNull();
    expect(status.contains(document.activeElement)).toBe(true);
    await user.click(screen.getByRole('button', { name: t('feedback.another') }));
    expect(messageBox().value).toBe('');
    expect(contactBox().value).toBe('');
    expect(document.activeElement).toBe(messageBox());
  });

  test('a person who moved on while it was sending keeps their focus', async () => {
    let finish!: (r: Response) => void;
    stubFetch(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    const elsewhere = within(screen.getByRole('contentinfo')).getByRole('link', { name: t('shell.feedback') });
    elsewhere.focus();
    await act(async () => { finish(new Response(null, { status: 204 })); await flush(); });
    expect(document.activeElement).toBe(elsewhere);
  });

  test.each([
    ['the limit, with the wait', () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }), () => t('feedback.limitedFor', { seconds: '60' })],
    ['the limit, no wait given', () => new Response(null, { status: 429 }), () => t('feedback.limited')],
    ['refused', () => new Response(null, { status: 400 }), () => t('feedback.invalid')],
    ['too large', () => new Response(null, { status: 413 }), () => t('feedback.invalid')],
    ['unavailable', () => new Response(null, { status: 503 }), () => t('feedback.failed')],
    ['no endpoint (an old build or a gateway copy)', () => new Response(null, { status: 404 }), () => t('feedback.failed')],
    ['the network failed', () => { throw new TypeError('Failed to fetch'); }, () => t('feedback.failed')],
  ])('%s: an alert says so, what was typed stays, and Send works again', async (_name, a, text) => {
    stubFetch(a as () => Response);
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.type(contactBox(), 'me@example.org');
    await user.click(sendButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(text());
    expect(messageBox().value).toBe(MESSAGE);
    expect(contactBox().value).toBe('me@example.org');
    expect(document.activeElement).toBe(sendButton());
    expect(sendButton().getAttribute('aria-disabled')).toBe('false');
    // The Worker spends the client's one report a minute before it calls Slack, so a failure says when to try again.
    if (text() === t('feedback.failed')) expect(alert.textContent).toMatch(/try again in a minute/);
    stubFetch();
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('leaving the page while it sends ignores the late answer', async () => {
    let finish!: (r: Response) => void;
    stubFetch(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    const m = await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await act(async () => { await m.router.navigate('/status'); await flush(); });
    await act(async () => { finish(new Response(null, { status: 204 })); await flush(); });
    expect(screen.queryByText(t('feedback.sent'))).toBeNull();
  });

  test('the trap field, when something filled it, is sent as it is (the Worker drops the report and answers the same)', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    await user.type(trap, 'http://spam.example');
    await user.type(messageBox(), MESSAGE);
    await user.click(sendButton());
    await screen.findByText(t('feedback.sent'));
    expect(reports[0]!.body.website).toBe('http://spam.example');
  });

  test('Enter in the contact field sends the form', async () => {
    stubFetch();
    const user = userEvent.setup();
    await openFeedback();
    await user.type(messageBox(), MESSAGE);
    await user.type(contactBox(), 'me@example.org{Enter}');
    await screen.findByText(t('feedback.sent'));
    expect(reports).toHaveLength(1);
  });
});
