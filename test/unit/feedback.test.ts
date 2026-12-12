// The problem report form's rules (issue #200, DECISIONS 280): what a valid
// report is, exactly what the app attaches, and what each answer of
// POST /api/feedback means. Fake the page URL and fetch without using a DOM.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  buildPayload, CONTACT_MAX, contactProblem, FEEDBACK_PATH, FEEDBACK_TIMEOUT_MS, feedbackOutcome, feedbackRoute, latestSupportCode,
  MESSAGE_MAX, MESSAGE_MIN, messageProblem, sendFeedback, userAgentText, type FeedbackPayload,
} from '../../src/features/feedback/feedback.ts';
import worker from '../../worker/index.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the message', () => {
  test('10 to 2000 characters after trimming', () => {
    expect([MESSAGE_MIN, MESSAGE_MAX, CONTACT_MAX]).toEqual([10, 2000, 100]);
    expect(messageProblem('')).toBe('feedback.messageShort');
    expect(messageProblem('   short   ')).toBe('feedback.messageShort');
    expect(messageProblem('123456789')).toBe('feedback.messageShort');
    expect(messageProblem('  1234567890  ')).toBeNull();
    expect(messageProblem('x'.repeat(2000))).toBeNull();
    expect(messageProblem('x'.repeat(2001))).toBe('feedback.messageLong');
  });
});

describe('the contact', () => {
  test('empty, an email address or a Telegram handle; anything else, or over 100 characters, is refused', () => {
    for (const ok of ['', '   ', 'me@example.org', 'a.b+c@mail.example.co.uk', '@polka_user', 'polka_user', ' @abcde ']) expect(contactProblem(ok), ok).toBeNull();
    for (const bad of ['me', '@abc', 'me@example', 'me @example.org', 'not a contact', 'x@y.org<script>', '@has-dash', 'a@' + 'b'.repeat(95) + '.org']) {
      expect(contactProblem(bad), bad).toBe('feedback.contactInvalid');
    }
  });
});

describe('the route', () => {
  test('the page the report was opened from, read defensively from the router state; else the feedback page itself', () => {
    expect(feedbackRoute({ from: '/pool' })).toBe('/pool');
    expect(feedbackRoute({ from: '/' })).toBe('/');
    expect(feedbackRoute({ from: '/help' })).toBe('/help');
    for (const bad of [null, undefined, 'x', 7, [], {}, { from: 7 }, { from: 'pool' }, { from: '/pool?x=1' }, { from: '/' + 'a'.repeat(40) }, { from: '/x/../y' }]) {
      expect(feedbackRoute(bad), JSON.stringify(bad)).toBe('/feedback');
    }
    const throwing = Object.defineProperty({}, 'from', { get() { throw new Error('getter'); } });
    expect(feedbackRoute(throwing)).toBe('/feedback');
  });
});

describe('the support code', () => {
  test('the code of the newest transaction or move, or null when there is none', () => {
    expect(latestSupportCode([])).toBeNull();
    expect(latestSupportCode([{ at: 5, code: '0x11111111' }, { at: 9, code: '0x22222222' }, { at: 7, code: '0x33333333' }])).toBe('0x22222222');
    expect(latestSupportCode([{ at: 5, code: 'bad' }, { at: 3, code: '0x44444444' }])).toBe('0x44444444');
    expect(latestSupportCode([{ at: Number.NaN, code: '0x55555555' }])).toBe('0x55555555');
    expect(latestSupportCode([{ at: 1, code: '0x1234' }])).toBeNull();
  });
});

describe('the user agent', () => {
  test('printable ASCII only, cut at 300 characters, and never anything but a string', () => {
    expect(userAgentText('Mozilla/5.0 (X11)')).toBe('Mozilla/5.0 (X11)');
    expect(userAgentText('a\nb\u0000céd')).toBe('a b c d');
    expect(userAgentText('x'.repeat(400))).toHaveLength(300);
    expect(userAgentText(undefined)).toBe('');
    expect(userAgentText(42)).toBe('');
  });
});

describe('the payload', () => {
  const base = {
    message: '  The swap did nothing.  ', contact: '  @polka_user ', honeypot: '', build: { version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' },
    network: 'polkadex-testnet', route: '/pool', supportCode: '0x1234abcd', userAgent: 'Mozilla/5.0', nowMs: Date.UTC(2026, 11, 10, 12, 0, 0, 5),
  };
  test('exactly these fields, trimmed, the time in UTC; the address only when the person opted in', () => {
    const p = buildPayload({ ...base, address: 'esADDRESS', includeAddress: false });
    expect(p).toEqual({
      message: 'The swap did nothing.', contact: '@polka_user', website: '', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet',
      route: '/pool', supportCode: '0x1234abcd', userAgent: 'Mozilla/5.0', time: '2026-12-10T12:00:00.005Z', address: null,
    } satisfies FeedbackPayload);
    expect(buildPayload({ ...base, address: 'esADDRESS', includeAddress: true }).address).toBe('esADDRESS');
    expect(buildPayload({ ...base, address: null, includeAddress: true }).address).toBeNull();
    expect(buildPayload({ ...base, honeypot: 'filled', address: null, includeAddress: false }).website).toBe('filled');
  });
  test('what the form builds is what the Worker accepts (one set of rules on both sides)', async () => {
    const hook = 'https://hooks.slack.com/services/T0FAKE/B0FAKE/notarealvalue123';
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { sent.push(url); return new Response('ok'); });
    const env = { FEEDBACK_SLACK_WEBHOOK: hook, FEEDBACK_LIMIT: { limit: async () => ({ success: true }) }, FEEDBACK_GLOBAL_LIMIT: { limit: async () => ({ success: true }) } };
    const ask = (p: FeedbackPayload) => worker.fetch(new Request('https://swap-testnet.polkadex.ee' + FEEDBACK_PATH, {
      method: 'POST', headers: { origin: 'https://swap-testnet.polkadex.ee', 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify(p),
    }), env);
    const address = 'esqZdrqhgH8zy1wbt5S6LxhJbFX2yNrc9bbEnFS1Ak5W1Y7N7';
    for (const message of ['x'.repeat(MESSAGE_MIN), 'x'.repeat(MESSAGE_MAX)]) {
      for (const contact of ['', 'me@example.org', '@polka_user', 'c'.repeat(32)]) {
        const p = buildPayload({ ...base, message, contact, address, includeAddress: true, userAgent: userAgentText('U'.repeat(500)) });
        expect(messageProblem(message)).toBeNull(); expect(contactProblem(contact)).toBeNull();
        expect((await ask(p)).status, `${message.length} ${contact}`).toBe(204);
      }
    }
    for (const route of ['/', '/pool', '/activity', '/status', '/help', '/faucet', '/feedback']) {
      expect((await ask(buildPayload({ ...base, route: feedbackRoute(route === '/feedback' ? null : { from: route }), address: null, includeAddress: false }))).status, route).toBe(204);
    }
    expect((await ask(buildPayload({ ...base, supportCode: null, address: null, includeAddress: false }))).status).toBe(204);
    expect((await ask(buildPayload({ ...base, message: 'x'.repeat(MESSAGE_MAX + 1), address: null, includeAddress: false }))).status).toBe(400);
    expect(sent.every((u) => u === hook)).toBe(true);
  });
});

describe('what an answer means', () => {
  test('2xx sent; 429 the limit with whole seconds from Retry-After; 400 and 413 a refused report; anything else not sent', () => {
    expect(feedbackOutcome(204, null)).toEqual({ kind: 'sent' });
    expect(feedbackOutcome(200, null)).toEqual({ kind: 'sent' });
    expect(feedbackOutcome(429, '60')).toEqual({ kind: 'limited', seconds: '60' });
    expect(feedbackOutcome(429, null)).toEqual({ kind: 'limited', seconds: null });
    expect(feedbackOutcome(429, 'Wed, 21 Oct 2026 07:28:00 GMT')).toEqual({ kind: 'limited', seconds: null });
    expect(feedbackOutcome(429, '0')).toEqual({ kind: 'limited', seconds: null });
    expect(feedbackOutcome(400, null)).toEqual({ kind: 'invalid' });
    expect(feedbackOutcome(413, null)).toEqual({ kind: 'invalid' });
    for (const status of [0, 301, 403, 404, 405, 500, 502, 503]) expect(feedbackOutcome(status, null), String(status)).toEqual({ kind: 'failed' });
  });
});

describe('sendFeedback', () => {
  beforeEach(() => { vi.stubGlobal('location', new URL('https://swap.polkadex.ee/')); });
  const payload = buildPayload({
    message: 'Something broke here.', contact: '', honeypot: '', build: { version: '0.1.0', commit: 'abc' }, network: 'polkadex',
    route: '/', supportCode: null, userAgent: 'UA', nowMs: 0, address: null, includeAddress: false,
  });
  test.each([
    ['polkadex-testnet', 'https://swap.polkadex.ee/'],
    ['polkadex', 'https://swap-testnet.polkadex.ee/'],
    ['polkadex-testnet', 'https://gateway.example/ipfs/bafy/#/feedback'],
    ['polkadex', 'https://bafy.ipfs.gateway.example/'],
    ['polkadex', 'https://swap.polkadex.ee.example/'],
    ['polkadex', 'https://swap.polkadex.ee:4040/'],
    ['polkadex', 'http://swap.polkadex.ee/'],
    ['polkadex', 'file:///tmp/index.html'],
    ['unknown', 'https://swap.polkadex.ee/'],
  ])('no request from another origin for %s at %s', async (network, url) => {
    vi.stubGlobal('location', new URL(url));
    const spy = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', spy);
    const outcome = await sendFeedback({ ...payload, network, contact: '@test_user', address: 'private wallet' });
    expect(spy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ kind: 'failed' });
  });
  test('an unavailable page location cannot authorize a report', async () => {
    vi.stubGlobal('location', undefined);
    const spy = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', spy);
    expect(await sendFeedback(payload)).toEqual({ kind: 'failed' });
    expect(spy).not.toHaveBeenCalled();
  });
  test('testnet sends only on its own official site', async () => {
    vi.stubGlobal('location', new URL('https://swap-testnet.polkadex.ee/#/feedback'));
    const spy = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', spy);
    expect(await sendFeedback({ ...payload, network: 'polkadex-testnet' })).toEqual({ kind: 'sent' });
    expect(spy).toHaveBeenCalledExactlyOnceWith('/api/feedback', expect.objectContaining({ mode: 'same-origin' }));
  });
  test.each(['https://gateway.example/ipfs/id/', 'https://id.ipfs.gateway.example/', 'https://swap-testnet.polkadex.ee/', 'https://swap.polkadex.ee.example/'])('no report or screenshot goes to %s', async (url) => {
    vi.stubGlobal('location', new URL(url));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await sendFeedback(payload)).toEqual({ kind: 'failed' });
    expect(await sendFeedback(payload, 'data:image/jpeg;base64,/9j/')).toEqual({ kind: 'failed' });
    expect(fetch).not.toHaveBeenCalled();
  });
  test('one same-origin POST of the JSON to /api/feedback: no cookies, no referrer, no cache, no redirect', async () => {
    const calls: Array<[string, RequestInit]> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push([url, init]); return new Response(null, { status: 204 }); });
    expect(await sendFeedback(payload)).toEqual({ kind: 'sent' });
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe('/api/feedback');
    expect(FEEDBACK_PATH).toBe('/api/feedback');
    expect(init).toMatchObject({ method: 'POST', mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(init.body))).toEqual(payload);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  test('the limit and the refusal are passed on; a network error or a thrown fetch is not sent', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
    expect(await sendFeedback(payload)).toEqual({ kind: 'limited', seconds: '60' });
    vi.stubGlobal('fetch', async () => new Response(null, { status: 400 }));
    expect(await sendFeedback(payload)).toEqual({ kind: 'invalid' });
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    expect(await sendFeedback(payload)).toEqual({ kind: 'failed' });
  });
  test('it gives up after 15 seconds', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      signal = init.signal!; signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    const pending = sendFeedback(payload);
    expect(FEEDBACK_TIMEOUT_MS).toBe(15000);
    await vi.advanceTimersByTimeAsync(14999);
    expect(signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ kind: 'failed' });
  });
});
