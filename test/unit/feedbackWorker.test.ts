// The problem report endpoint of the Worker, POST /api/feedback (issue #200,
// DECISIONS 280). The app posts a small JSON report to its own origin; the
// Worker checks it and forwards plain text to the Slack incoming webhook kept
// in the Worker secret FEEDBACK_SLACK_WEBHOOK. No network: the handler is
// called directly, fetch is faked, and the rate limit binding is a fake.
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../../worker/index.ts';
import { NO_STORE } from '../../scripts/release/lib/headers.ts';

const TESTNET_ORIGIN = 'https://swap-testnet.polkadex.ee';
const MAINNET_ORIGIN = 'https://swap.polkadex.ee';
const HOOK = 'https://hooks.slack.com/services/T0FAKE/B0FAKE/notarealvalue123';
const IP = '198.51.100.23';
const ADDRESS = 'esqZdrqhgH8zy1wbt5S6LxhJbFX2yNrc9bbEnFS1Ak5W1Y7N7';
const MESSAGE = 'The swap button did nothing after I picked an amount.';
const CONTACT = 'someone@example.org';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36';

type Report = Record<string, unknown>;
const report = (over: Report = {}): Report => ({
  message: MESSAGE, contact: CONTACT, website: '', version: '0.1.0', commit: 'abc1234def56', network: 'polkadex-testnet',
  route: '/pool', supportCode: '0x1234abcd', userAgent: UA, time: '2026-12-10T12:34:56.789Z', address: ADDRESS, ...over,
});

interface Limiter { keys: string[]; success: boolean; fail?: boolean }
const limiter = (l: Limiter) => ({ limit: async ({ key }: { key: string }) => { l.keys.push(key); if (l.fail) throw new TypeError('binding down'); return { success: l.success }; } });
function env(over: Record<string, unknown> = {}, l: Limiter = { keys: [], success: true }) {
  return { FEEDBACK_SLACK_WEBHOOK: HOOK, FEEDBACK_LIMIT: limiter(l), ...over };
}
function post(body: unknown, o: { origin?: string | null; url?: string; type?: string | null; ip?: string | null; method?: string; length?: string } = {}) {
  const headers: Record<string, string> = {};
  if (o.origin !== null) headers.origin = o.origin ?? TESTNET_ORIGIN;
  if (o.type !== null) headers['content-type'] = o.type ?? 'application/json';
  if (o.ip !== null) headers['cf-connecting-ip'] = o.ip ?? IP;
  if (o.length) headers['content-length'] = o.length;
  const method = o.method ?? 'POST';
  return new Request(o.url ?? `${TESTNET_ORIGIN}/api/feedback`, { method, headers, ...(method === 'GET' || method === 'HEAD' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
}

let lines: string[] = [];
let sent: Array<[string, RequestInit]> = [];
function slack(answer: () => Promise<Response> | Response = () => new Response('ok', { status: 200 })) {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { sent.push([String(url), init]); return answer(); }));
}
function capture() {
  lines = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const logged = () => lines.join('\n');
/** One structured line per failure: "feedback {json}" with a fixed reason code. */
const reasons = () => lines.filter((l) => l.startsWith('feedback ')).map((l) => JSON.parse(l.slice('feedback '.length)).reason as string);
const noPrivate = () => {
  const text = logged();
  for (const secret of [HOOK, 'notarealvalue123', 'hooks.slack.com', MESSAGE, 'swap button', CONTACT, IP, ADDRESS, UA, 'Linux']) expect(text, secret).not.toContain(secret);
};
const text = () => JSON.parse(String(sent[0]![1].body)).text as string;

describe('POST /api/feedback: a valid report from the site itself', () => {
  test('is forwarded once to the Slack webhook as plain text and answered 204 with no body, nothing cached', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report()), env({}, l));
    expect(r.status).toBe(204);
    expect(await r.text()).toBe('');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(l.keys).toEqual([IP]);
    expect(sent).toHaveLength(1);
    const [url, init] = sent[0]!;
    expect(url).toBe(HOOK);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const payload = JSON.parse(String(init.body));
    expect(Object.keys(payload).sort()).toEqual(['mrkdwn', 'text', 'unfurl_links', 'unfurl_media']);
    expect(payload).toMatchObject({ mrkdwn: false, unfurl_links: false, unfurl_media: false });
    noPrivate();
  });

  test('the testnet message, line by line', async () => {
    slack();
    await worker.fetch(post(report({ message: '  ' + MESSAGE + '\nSecond line.  ' })), env());
    expect(text()).toBe([
      '[testnet] Polkapool problem report',
      'Network: polkadex-testnet',
      'App: 0.1.0, commit abc1234def56',
      'Page: /pool',
      'Support code: 0x1234abcd',
      `Wallet address: ${ADDRESS}`,
      `Contact: ${CONTACT}`,
      `Browser: ${UA}`,
      'Sent (UTC): 2026-12-10T12:34:56.789Z',
      'What happened:',
      MESSAGE,
      'Second line.',
    ].join('\n'));
  });

  test('mainnet: no [testnet] prefix, and the optional fields say what was not given', async () => {
    slack();
    const r = await worker.fetch(post(report({ network: 'polkadex', contact: '', supportCode: null, address: null }), { origin: MAINNET_ORIGIN, url: `${MAINNET_ORIGIN}/api/feedback` }), env());
    expect(r.status).toBe(204);
    expect(text().split('\n').slice(0, 7)).toEqual([
      'Polkapool problem report',
      'Network: polkadex',
      'App: 0.1.0, commit abc1234def56',
      'Page: /pool',
      'Support code: none',
      'Wallet address: not shared',
      'Contact: none given',
    ]);
  });

  test('Slack control characters are escaped and mentions cannot fire', async () => {
    slack();
    const evil = 'Look <!channel> and <@U123> <!here> & <https://evil.example|click> @channel @here @everyone now';
    await worker.fetch(post(report({ message: evil, contact: '@some_handle' })), env());
    const body = text();
    expect(body).not.toMatch(/[<>]/);
    expect(body).toContain('Look &lt;!channel&gt; and &lt;@U123&gt; &lt;!here&gt; &amp; &lt;https://evil.example|click&gt;');
    for (const word of ['@channel', '@here', '@everyone']) expect(body, word).not.toContain(word);
    expect(body).toContain('@\u200bchannel @\u200bhere @\u200beveryone now');
    expect(body).toContain('Contact: @some_handle');
    expect(body).not.toContain('&amp;lt;');
  });

  test('a contact may be an email address or a Telegram handle, with or without @', async () => {
    for (const contact of ['a.b+c@mail.example.org', '@polka_user', 'polka_user', '  someone@example.org  ']) {
      slack();
      const r = await worker.fetch(post(report({ contact })), env());
      expect(r.status, contact).toBe(204);
      expect(text(), contact).toContain(`Contact: ${contact.trim()}`);
    }
  });

  test('control characters in the message other than new lines and tabs become spaces', async () => {
    slack();
    await worker.fetch(post(report({ message: 'Broken\u0000 here\u0007 again\ttab\r\nnext line' })), env());
    expect(text().split('What happened:\n')[1]).toBe('Broken  here  again\ttab\nnext line');
  });
});

describe('the honeypot', () => {
  test('a filled hidden field gets the same 204, sends nothing to Slack and logs only a reason code', async () => {
    capture(); slack();
    const r = await worker.fetch(post(report({ website: 'http://spam.example' })), env());
    expect(r.status).toBe(204);
    expect(await r.text()).toBe('');
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['honeypot']);
    expect(logged()).not.toContain('spam.example');
    noPrivate();
  });
});

describe('refusals', () => {
  test.each(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS'])('%s is a 405 that names POST and calls nothing', async (method) => {
    capture(); slack();
    const r = await worker.fetch(post(report(), { method }), env());
    expect(r.status).toBe(405);
    expect(r.headers.get('allow')).toBe('POST');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(await r.text()).toBe('');
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['method_not_allowed']);
  });

  test.each([
    ['no Origin header', null, undefined],
    ['another site', 'https://evil.example', undefined],
    ['the other network\'s site', MAINNET_ORIGIN, undefined],
    ['http instead of https', 'http://swap-testnet.polkadex.ee', undefined],
    ['a host that is not the site (workers.dev)', 'https://polkapool-testnet.example.workers.dev', 'https://polkapool-testnet.example.workers.dev/api/feedback'],
  ])('%s: 403, nothing sent, nothing counted', async (_name, origin, url) => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report(), { origin, ...(url ? { url } : {}) }), env({}, l));
    expect(r.status).toBe(403);
    expect(sent).toHaveLength(0);
    expect(l.keys).toEqual([]);
    expect(reasons()).toEqual(['bad_origin']);
  });

  test.each([['text/plain'], ['application/x-www-form-urlencoded'], [null], ['multipart/form-data; boundary=x']])('content type %s: 400', async (type) => {
    capture(); slack();
    const r = await worker.fetch(post(report(), { type }), env());
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['bad_content_type']);
  });

  test('application/json with a charset is accepted', async () => {
    slack();
    expect((await worker.fetch(post(report(), { type: 'application/json; charset=utf-8' }), env())).status).toBe(204);
  });

  test('a body over 8 KB is a 413, by its declared length and by what actually arrives', async () => {
    capture(); slack();
    const big = JSON.stringify(report({ message: 'x'.repeat(9000) }));
    expect((await worker.fetch(post(big), env())).status).toBe(413);
    expect((await worker.fetch(post('{}', { length: '9000' }), env())).status).toBe(413);
    expect((await worker.fetch(post('{}', { length: 'many' }), env())).status).toBe(413);
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['too_large', 'too_large', 'too_large']);
    // Exactly 8192 bytes is still read.
    const pad = 8192 - JSON.stringify(report({ userAgent: '' })).length;
    const edge = JSON.stringify(report({ userAgent: 'a'.repeat(pad) }));
    expect(new TextEncoder().encode(edge).length).toBe(8192);
    slack();
    expect((await worker.fetch(post(edge), env())).status).toBe(400); // the user agent is then too long, but the body was read
    capture();
    expect((await worker.fetch(post(edge + ' '), env())).status).toBe(413);
  });

  test('a body that is not JSON, not an object, or not UTF-8 is a 400', async () => {
    capture(); slack();
    for (const body of ['not json', '[]', 'null', '"text"', '42']) expect((await worker.fetch(post(body), env())).status, body).toBe(400);
    const bad = new Request(`${TESTNET_ORIGIN}/api/feedback`, { method: 'POST', headers: { origin: TESTNET_ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP }, body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) });
    expect((await worker.fetch(bad, env())).status).toBe(400);
    const empty = new Request(`${TESTNET_ORIGIN}/api/feedback`, { method: 'POST', headers: { origin: TESTNET_ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP } });
    expect((await worker.fetch(empty, env())).status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(new Set(reasons())).toEqual(new Set(['bad_json']));
  });

  test('a body that breaks off while it is read is a 400 with a reason code', async () => {
    capture(); slack();
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('{"message":')); c.error(new TypeError('connection reset')); } });
    const r = await worker.fetch(new Request(`${TESTNET_ORIGIN}/api/feedback`, { method: 'POST', headers: { origin: TESTNET_ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP }, body, duplex: 'half' } as RequestInit), env());
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'body_read_error', error: 'TypeError' }]);
  });

  const INVALID: Array<[string, Report]> = [
    ['message', { message: 'too short' }],
    ['message', { message: '          x         ' }],
    ['message', { message: 'x'.repeat(2001) }],
    ['message', { message: 42 }],
    ['contact', { contact: 'not a contact' }],
    ['contact', { contact: 'abc' }],
    ['contact', { contact: 'a@' + 'b'.repeat(100) + '.org' }],
    ['contact', { contact: null }],
    ['contact', { contact: 'x@y.org\nInjected: line' }],
    ['website', { website: 7 }],
    ['version', { version: '' }],
    ['version', { version: '1.0 beta' }],
    ['commit', { commit: '' }],
    ['commit', { commit: 'a'.repeat(41) }],
    ['network', { network: 'polkadex' }],
    ['network', { network: 'kusama' }],
    ['route', { route: 'pool' }],
    ['route', { route: '/pool?x=1' }],
    ['route', { route: '/' + 'a'.repeat(40) }],
    ['supportCode', { supportCode: '0x123' }],
    ['supportCode', { supportCode: '' }],
    ['userAgent', { userAgent: 'a'.repeat(301) }],
    ['userAgent', { userAgent: 'Mozilla\nInjected: line' }],
    ['userAgent', { userAgent: undefined }],
    ['time', { time: '2026-12-10' }],
    ['time', { time: 'yesterday' }],
    ['address', { address: 'not an address' }],
    ['address', { address: '' }],
    ['address', { address: 42 }],
  ];
  test.each(INVALID)('an invalid %s is a 400 that names only the field in the log', async (field, over) => {
    capture(); slack();
    const r = await worker.fetch(post(report(over)), env());
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
    const parsed = lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice('feedback '.length)));
    expect(parsed).toEqual([{ reason: 'invalid_field', field }]);
  });

  test('a field the app never sends (a balance, a storage dump) is a 400, and nothing is forwarded', async () => {
    capture(); slack();
    for (const extra of ['"balance":"1000 PDEX"', '"storage":"{}"', '"__proto__":{"message":"x"}', '"constructor":1']) {
      const body = JSON.stringify(report()).slice(0, -1) + ',' + extra + '}';
      expect((await worker.fetch(post(body), env())).status, body).toBe(400);
    }
    expect(sent).toHaveLength(0);
    expect(new Set(reasons())).toEqual(new Set(['invalid_field']));
  });

  test('a message of exactly 10 and exactly 2000 characters after trimming is accepted', async () => {
    for (const message of ['0123456789', 'y'.repeat(2000), '  0123456789  ']) {
      slack();
      expect((await worker.fetch(post(report({ message, userAgent: 'x' })), env())).status, String(message.length)).toBe(204);
    }
  });
});

describe('the rate limit (FEEDBACK_LIMIT, per client IP)', () => {
  test('over the limit: 429 with Retry-After in seconds, nothing sent, the IP never logged', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: false };
    const r = await worker.fetch(post(report()), env({}, l));
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(l.keys).toEqual([IP]);
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['rate_limited']);
    noPrivate();
  });
  test('a honeypot report is counted too, so a bot cannot use it to test the limit', async () => {
    slack();
    const l: Limiter = { keys: [], success: false };
    expect((await worker.fetch(post(report({ website: 'x' })), env({}, l))).status).toBe(429);
  });
  test('a limiter that throws is a 503 with a reason code; nothing is sent', async () => {
    capture(); slack();
    const r = await worker.fetch(post(report()), env({}, { keys: [], success: true, fail: true }));
    expect(r.status).toBe(503);
    expect(sent).toHaveLength(0);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'limiter_error', error: 'TypeError' }]);
  });
  test('no client IP header: 503, the limiter is not asked with an empty key', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report(), { ip: null }), env({}, l));
    expect(r.status).toBe(503);
    expect(l.keys).toEqual([]);
    expect(reasons()).toEqual(['no_client_ip']);
  });
});

describe('the Slack webhook secret', () => {
  test.each([
    ['missing', undefined, { missing: ['FEEDBACK_SLACK_WEBHOOK'], invalid: [] }],
    ['empty', '', { missing: ['FEEDBACK_SLACK_WEBHOOK'], invalid: [] }],
    ['not Slack', 'https://example.org/services/x', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
    ['http', 'http://hooks.slack.com/services/T0FAKE/B0FAKE/notarealvalue123', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
    ['a lookalike host', 'https://hooks.slack.com.evil.example/services/x', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
    ['credentials', 'https://user:pw@hooks.slack.com/services/x', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }], // keyed-url: fixture
    ['a port', 'https://hooks.slack.com:8443/services/x', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
    ['spaces around it', ` ${HOOK}\n`, { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
    ['not a URL', 'https://hooks.slack.com/%zz bad', { missing: [], invalid: ['FEEDBACK_SLACK_WEBHOOK'] }],
  ])('%s: 503 and a not_configured line that names the setting, never its value', async (_name, value, detail) => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report()), env({ FEEDBACK_SLACK_WEBHOOK: value }, l));
    expect(r.status).toBe(503);
    expect(sent).toHaveLength(0);
    expect(l.keys).toEqual([]);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'not_configured', ...detail }]);
    noPrivate();
    expect(logged()).not.toContain('evil.example');
    expect(logged()).not.toContain('pw@');
  });
  test('no rate limit binding is also not configured (503): the endpoint never runs without its limit', async () => {
    capture(); slack();
    const r = await worker.fetch(post(report()), { FEEDBACK_SLACK_WEBHOOK: HOOK });
    expect(r.status).toBe(503);
    expect(sent).toHaveLength(0);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'not_configured', missing: ['FEEDBACK_LIMIT'], invalid: [] }]);
  });
});

describe('Slack failures', () => {
  test.each([
    [() => new Response('invalid_token', { status: 403 }), { reason: 'slack_http', status: 403 }],
    [() => new Response('no_service', { status: 404 }), { reason: 'slack_http', status: 404 }],
    [() => new Response('rate limited', { status: 429 }), { reason: 'slack_http', status: 429 }],
    [() => new Response('', { status: 500 }), { reason: 'slack_http', status: 500 }],
    [() => { throw new DOMException('The operation timed out.', 'TimeoutError'); }, { reason: 'slack_timeout' }],
    [() => { throw new DOMException('aborted', 'AbortError'); }, { reason: 'slack_timeout' }],
    [() => { throw new TypeError('fetch failed: ' + HOOK); }, { reason: 'slack_fetch_error', error: 'TypeError' }],
    [() => { throw 'a string, not an Error'; }, { reason: 'slack_fetch_error', error: 'unknown' }],
  ])('%#: 503 and one line with a reason code; never the webhook URL, the message or the contact', async (answer, line) => {
    capture(); slack(answer as () => Response);
    const r = await worker.fetch(post(report()), env());
    expect(r.status).toBe(503);
    expect(await r.text()).toBe('');
    expect(sent).toHaveLength(1);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([line]);
    noPrivate();
    expect(logged()).not.toMatch(/invalid_token|no_service|rate limited|fetch failed/);
  });
  test('the Slack call has a time limit of 5 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    slack();
    await worker.fetch(post(report()), env());
    expect(timeout).toHaveBeenCalledWith(5000);
  });
});

describe('the rest of the Worker is unchanged', () => {
  test('only the exact path is the endpoint: /api/feedback/ and /api/feedbackx are the not-found 404', async () => {
    slack();
    for (const p of ['/api/feedback/', '/api/feedbackx', '/api/Feedback']) {
      const r = await worker.fetch(post(report(), { url: TESTNET_ORIGIN + p }), env());
      expect(r.status, p).toBe(404);
    }
    expect(sent).toHaveLength(0);
  });
  test('a query string still reaches the endpoint', async () => {
    slack();
    expect((await worker.fetch(post(report(), { url: `${TESTNET_ORIGIN}/api/feedback?x=1` }), env())).status).toBe(204);
  });
});
