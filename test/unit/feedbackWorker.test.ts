// The problem report endpoint of the Worker, POST /api/feedback (issue #200,
// DECISIONS 280). The app posts a small JSON report to its own origin; the
// Worker checks it and forwards plain text to the Slack incoming webhook kept
// in the Worker secret FEEDBACK_SLACK_WEBHOOK. No network: the handler is
// called directly, fetch is faked, and both rate limit bindings (per client,
// FEEDBACK_LIMIT, and for the whole network, FEEDBACK_GLOBAL_LIMIT) are fakes.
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
function env(over: Record<string, unknown> = {}, l: Limiter = { keys: [], success: true }, g: Limiter = { keys: [], success: true }) {
  return { FEEDBACK_SLACK_WEBHOOK: HOOK, FEEDBACK_LIMIT: limiter(l), FEEDBACK_GLOBAL_LIMIT: limiter(g), ...over };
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
    const l: Limiter = { keys: [], success: true }, g: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report()), env({}, l, g));
    expect(r.status).toBe(204);
    expect(await r.text()).toBe('');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(l.keys).toEqual([IP]);
    expect(g.keys).toHaveLength(1);
    expect(sent).toHaveLength(1);
    const [url, init] = sent[0]!;
    expect(url).toBe(HOOK);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    // Workers accept only 'follow' and 'manual' (workerd throws a TypeError for 'error'), so 'manual': a redirect answer is not ok and counts as a failure.
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const payload = JSON.parse(String(init.body));
    expect(Object.keys(payload).sort()).toEqual(['mrkdwn', 'text', 'unfurl_links', 'unfurl_media']);
    expect(payload).toMatchObject({ mrkdwn: false, unfurl_links: false, unfurl_media: false });
    noPrivate();
  });

  test('is sent on the Workers runtime, whose fetch throws a TypeError for any redirect mode other than follow or manual', async () => {
    capture();
    sent = [];
    // The live testnet Worker logged slack_fetch_error TypeError on 11 Dec: workerd refuses redirect 'error'.
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (init.redirect !== undefined && init.redirect !== 'follow' && init.redirect !== 'manual') throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"');
      sent.push([String(url), init]);
      return new Response('ok', { status: 200 });
    }));
    const r = await worker.fetch(post(report()), env({}, { keys: [], success: true }, { keys: [], success: true }));
    expect(reasons()).toEqual([]);
    expect(r.status).toBe(204);
    expect(sent).toHaveLength(1);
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
      `| ${MESSAGE}`,
      '| Second line.',
    ].join('\n'));
  });

  test('mainnet: a [mainnet] prefix, so one shared channel tells the networks apart, and the optional fields say what was not given', async () => {
    slack();
    const r = await worker.fetch(post(report({ network: 'polkadex', contact: '', supportCode: null, address: null }), { origin: MAINNET_ORIGIN, url: `${MAINNET_ORIGIN}/api/feedback` }), env());
    expect(r.status).toBe(204);
    expect(text().split('\n').slice(0, 7)).toEqual([
      '[mainnet] Polkapool problem report',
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
    expect(body).toContain('| Look &lt;!channel&gt; and &lt;@U123&gt; &lt;!here&gt; &amp; &lt;hxxps://evil.example|click&gt;');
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
    expect(text().split('What happened:\n')[1]).toBe('| Broken  here  again\ttab\n| next line');
  });

  test('the user agent line is escaped too: no mention, no link, no Slack control character', async () => {
    slack();
    const userAgent = 'Mozilla/5.0 <!channel> <https://x|y> <@U1> @here & done';
    expect((await worker.fetch(post(report({ userAgent })), env())).status).toBe(204);
    const line = text().split('\n').find((x) => x.startsWith('Browser: '))!;
    expect(line).toBe('Browser: Mozilla/5.0 &lt;!channel&gt; &lt;hxxps://x|y&gt; &lt;@U1&gt; @\u200bhere &amp; done');
    expect(text()).not.toMatch(/[<>]/);
  });

  test('bidi controls, zero-width characters, line and paragraph separators and C1 controls are removed from what the person typed', async () => {
    slack();
    const hidden = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200e\u200f\u200b\u200c\u200d\u2060\ufeff\u2028\u2029\u0080\u0085\u009b\u009f';
    const message = `Swap ${hidden}failed\u202e here @${'\u200b'}channel @channel`;
    const contact = `some\u202eone\u200b@example.org`;
    expect((await worker.fetch(post(report({ message, contact })), env())).status).toBe(204);
    const body = text();
    for (const c of hidden) expect(body.replace(/@\u200b(channel|here|everyone)/g, ''), `U+${c.charCodeAt(0).toString(16)}`).not.toContain(c);
    expect(body).toContain('| Swap failed here @\u200bchannel @\u200bchannel');
    expect(body).toContain('Contact: someone@example.org');
    // The only zero-width spaces left are the Worker's own, one after each broken mention.
    expect(body.match(/\u200b/g)).toHaveLength(2);
  });

  test('every line of the message starts with "| ", so it cannot pass for one of the Worker\'s own lines', async () => {
    slack();
    const message = 'Fine\nNetwork: polkadex\nWallet address: 5Fake\n[testnet] Polkapool problem report\n\nWhat happened:';
    await worker.fetch(post(report({ message })), env());
    const lines = text().split('\n');
    const start = lines.indexOf('What happened:');
    expect(start).toBe(9);
    expect(lines.slice(start + 1)).toEqual(['| Fine', '| Network: polkadex', '| Wallet address: 5Fake', '| [testnet] Polkapool problem report', '| ', '| What happened:']);
    expect(lines.filter((x) => x.startsWith('Network: '))).toEqual(['Network: polkadex-testnet']);
  });

  test('the message is cut at 30 lines, and the report says how many were left out', async () => {
    slack();
    const many = Array.from({ length: 45 }, (_, i) => `line ${i + 1}`).join('\n');
    await worker.fetch(post(report({ message: many })), env());
    const shown = text().split('What happened:\n')[1]!.split('\n');
    expect(shown).toHaveLength(31);
    expect(shown[0]).toBe('| line 1');
    expect(shown[29]).toBe('| line 30');
    expect(shown[30]).toBe('(15 more lines not shown)');
    slack();
    const thirty = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    await worker.fetch(post(report({ message: thirty })), env());
    const all = text().split('What happened:\n')[1]!.split('\n');
    expect(all).toHaveLength(30);
    expect(all.every((x) => x.startsWith('| '))).toBe(true);
  });

  test('links in the message, the contact and the user agent are defanged (http to hxxp), so nothing in the report is clickable', async () => {
    slack();
    const message = 'Go to http://evil.example/x or HTTPS://evil.example/y or https://evil.example';
    const r = await worker.fetch(post(report({ message, contact: 'http://a@b.example', userAgent: 'Bot (+http://bot.example)' })), env()); // keyed-url: fixture (an email-shaped contact that starts with http://)
    expect(r.status).toBe(204);
    const body = text();
    expect(body).not.toMatch(/https?:/i);
    expect(body).toContain('| Go to hxxp://evil.example/x or hxxPS://evil.example/y or hxxps://evil.example');
    expect(body).toContain('Contact: hxxp://a@b.example');
    expect(body).toContain('Browser: Bot (+hxxp://bot.example)');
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
    ['a lookalike host that starts with the site\'s name', 'https://swap-testnet.polkadex.ee.evil.example', undefined],
    ['the site with a port', 'https://swap-testnet.polkadex.ee:8443', undefined],
    ['a prefix of the site', 'https://swap-testnet.polkadex.e', undefined],
    ['the site in capitals', 'https://SWAP-TESTNET.polkadex.ee', undefined],
    ['a host that is not the site (workers.dev)', 'https://polkapool-testnet.example.workers.dev', 'https://polkapool-testnet.example.workers.dev/api/feedback'],
  ])('%s: 403, nothing sent, nothing counted', async (_name, origin, url) => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report(), { origin, ...(url ? { url } : {}) }), env({}, l, l));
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

  test('a refused body never spends a rate limit slot: the body is checked before either limit is asked', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true }, g: Limiter = { keys: [], success: true };
    expect((await worker.fetch(post(report({ message: 'short' })), env({}, l, g))).status).toBe(400);
    expect((await worker.fetch(post('not json'), env({}, l, g))).status).toBe(400);
    expect((await worker.fetch(post(report({ balance: '1' })), env({}, l, g))).status).toBe(400);
    expect((await worker.fetch(post(JSON.stringify(report({ message: 'x'.repeat(9000) }))), env({}, l, g))).status).toBe(413);
    expect((await worker.fetch(post(report(), { type: 'text/plain' }), env({}, l, g))).status).toBe(400);
    expect(l.keys).toEqual([]);
    expect(g.keys).toEqual([]);
    expect(sent).toHaveLength(0);
    // The same client then sends a good report and it goes through.
    expect((await worker.fetch(post(report()), env({}, l, g))).status).toBe(204);
    expect(l.keys).toEqual([IP]);
  });

  test('a message of exactly 10 and exactly 2000 characters after trimming is accepted', async () => {
    for (const message of ['0123456789', 'y'.repeat(2000), '  0123456789  ']) {
      slack();
      expect((await worker.fetch(post(report({ message, userAgent: 'x' })), env())).status, String(message.length)).toBe(204);
    }
  });
});

describe('the rate limit (FEEDBACK_LIMIT, per client: an IPv4 address or an IPv6 /64)', () => {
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
  test.each([
    ['2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::1', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
    ['2001:db8::7', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1:2:3:4', 'fe80:0:0:0::/64'],
    ['2001:db8:1:2:3:4:192.0.2.1', '2001:db8:1:2::/64'],
    ['::ffff:198.51.100.23', '198.51.100.23'],
    ['::FFFF:198.51.100.23', '198.51.100.23'],
    ['198.51.100.23', '198.51.100.23'],
    ['203.0.113.250', '203.0.113.250'],
  ])('client %s is counted as %s: IPv6 by its /64, so one home network cannot rotate through its addresses; IPv4 as it is', async (ip, key) => {
    slack();
    const l: Limiter = { keys: [], success: true };
    expect((await worker.fetch(post(report(), { ip }), env({}, l))).status).toBe(204);
    expect(l.keys).toEqual([key]);
  });
  test('two addresses of the same /64 share one count; the next /64 has its own', async () => {
    slack();
    const l: Limiter = { keys: [], success: true };
    for (const ip of ['2001:db8:aa:bb::1', '2001:db8:aa:bb:ffff::9', '2001:db8:aa:bc::1']) await worker.fetch(post(report(), { ip }), env({}, l));
    expect(l.keys[0]).toBe(l.keys[1]);
    expect(l.keys[2]).not.toBe(l.keys[0]);
  });
  test.each(['', 'not-an-ip', '2001:db8::1::2', '1:2:3:4:5:6:7:8:9', '12345::1', '2001:db8:1:2:3:4:5:6:7.8.9.10', 'g::1', '1.2.3', '1.2.3.4.5', '256.1.1.1', '::ffff:1.2.3'])('a client IP that is not an address (%j): 503, no limiter asked', async (ip) => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report(), { ip }), env({}, l, l));
    expect(r.status).toBe(503);
    expect(l.keys).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['no_client_ip']);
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

describe('the limit for the whole network (FEEDBACK_GLOBAL_LIMIT, 10 per 60 s)', () => {
  test('asked after the per-client limit and before Slack; over it: 429 with Retry-After, nothing sent', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true }, g: Limiter = { keys: [], success: false };
    const r = await worker.fetch(post(report()), env({}, l, g));
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(l.keys).toEqual([IP]);
    expect(g.keys).toHaveLength(1);
    expect(g.keys[0]).not.toContain(IP);
    expect(sent).toHaveLength(0);
    expect(reasons()).toEqual(['global_rate_limited']);
    noPrivate();
  });
  test('one key for every client, so many addresses together still share the 10', async () => {
    slack();
    const g: Limiter = { keys: [], success: true };
    for (const ip of ['198.51.100.1', '203.0.113.9', '2001:db8:1:2::1']) await worker.fetch(post(report(), { ip }), env({}, { keys: [], success: true }, g));
    expect(g.keys).toHaveLength(3);
    expect(new Set(g.keys).size).toBe(1);
  });
  test('a client already over its own limit does not use up the shared one', async () => {
    slack();
    const g: Limiter = { keys: [], success: true };
    expect((await worker.fetch(post(report()), env({}, { keys: [], success: false }, g))).status).toBe(429);
    expect(g.keys).toEqual([]);
  });
  test('a honeypot report does not use up the shared limit (it is dropped before)', async () => {
    slack();
    const g: Limiter = { keys: [], success: false };
    expect((await worker.fetch(post(report({ website: 'x' })), env({}, { keys: [], success: true }, g))).status).toBe(204);
    expect(g.keys).toEqual([]);
    expect(sent).toHaveLength(0);
  });
  test('a shared limiter that throws is a 503 with a reason code; nothing is sent', async () => {
    capture(); slack();
    const r = await worker.fetch(post(report()), env({}, { keys: [], success: true }, { keys: [], success: true, fail: true }));
    expect(r.status).toBe(503);
    expect(sent).toHaveLength(0);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'limiter_error', error: 'TypeError' }]);
  });
  test('no shared limit binding is not configured (503) and asks nothing', async () => {
    capture(); slack();
    const l: Limiter = { keys: [], success: true };
    const r = await worker.fetch(post(report()), { FEEDBACK_SLACK_WEBHOOK: HOOK, FEEDBACK_LIMIT: limiter(l) });
    expect(r.status).toBe(503);
    expect(l.keys).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(lines.filter((x) => x.startsWith('feedback ')).map((x) => JSON.parse(x.slice(9)))).toEqual([{ reason: 'not_configured', missing: ['FEEDBACK_GLOBAL_LIMIT'], invalid: [] }]);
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
    const r = await worker.fetch(post(report()), { FEEDBACK_SLACK_WEBHOOK: HOOK, FEEDBACK_GLOBAL_LIMIT: limiter({ keys: [], success: true }) });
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
    [() => new Response(null, { status: 302, headers: { location: 'https://example.com/' } }), { reason: 'slack_http', status: 302 }],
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

describe('a report with one optional screenshot (#221)', () => {
  const type = 'application/vnd.polkapool.feedback+json';
  const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
  const uploadUrl = 'https://files.slack.com/upload/v1/fake';
  const token = 'test-only';
  const channel = 'C123ABC456';
  const image = new Uint8Array([255, 216, 255, 1, 255, 217]);
  const jpeg = { 'Content-Type': 'image/jpeg' };
  const meta = { format: 'image/jpeg', width: 1920, height: 1080 };
  const setup = () => {
    const output = vi.fn(async () => ({ response: () => new Response(image, { headers: jpeg }) }));
    const info = vi.fn(async (_stream: ReadableStream) => meta);
    const input = vi.fn((_stream: ReadableStream) => ({ output }));
    return { ...env(), FEEDBACK_SLACK_BOT_TOKEN: token, FEEDBACK_SLACK_CHANNEL_ID: channel, IMAGES: { info, input } };
  };
  const ask = (data: unknown = { report: report(), screenshot }, length?: string) => post(data, length ? { type, length } : { type });
  const ready = { ok: true, upload_url: uploadUrl, file_id: 'F123ABC456' };
  const done = { ok: true, files: [{ id: ready.file_id }] };
  function answers(...responses: Response[]) {
    capture();
    slack(() => responses.shift()!);
  }

  test('only the re-encoded image and safe plain text reach the configured channel, once, with no bot token on the upload', async () => {
    const e = setup();
    answers(Response.json(ready), new Response('ok'), Response.json(done));
    const message = 'See <!channel> @here https://example.org\n' + '&'.repeat(1900);
    expect((await worker.fetch(ask({ report: report({ message }), screenshot }), e)).status).toBe(204);
    expect(e.IMAGES.info).toHaveBeenCalledOnce();
    expect(new Uint8Array(await new Response(e.IMAGES.input.mock.calls[0]![0]).arrayBuffer())).toEqual(new Uint8Array([255, 216, 255, 217]));
    expect(e.IMAGES.input.mock.results[0]!.value.output).toHaveBeenCalledWith(expect.objectContaining({ format: 'image/jpeg' }));
    expect(sent.map(([url]) => url)).toEqual(['https://slack.com/api/files.getUploadURLExternal', uploadUrl, 'https://slack.com/api/files.completeUploadExternal']);
    for (const [i, [, init]] of sent.entries()) {
      expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(init.headers).get('authorization')).toBe(i === 1 ? null : 'Bearer ' + token);
    }
    const start = new URLSearchParams(String(sent[0]![1].body));
    expect(start.get('length')).toBe(String(image.byteLength));
    expect(start.get('filename')).toBe('screenshot.jpg');
    expect(new Uint8Array(await new Response(sent[1]![1].body).arrayBuffer())).toEqual(image);
    const end = new URLSearchParams(String(sent[2]![1].body));
    expect(end.get('channel_id')).toBe(channel);
    expect(JSON.parse(end.get('files')!)).toEqual([{ id: ready.file_id, title: 'Screenshot' }]);
    const blocks = JSON.parse(end.get('blocks')!) as { text: { type: string; text: string } }[];
    expect(blocks.every(b => b.text.type === 'plain_text' && b.text.text.length <= 3000)).toBe(true);
    const text = blocks.map(b => b.text.text).join('');
    expect(text).toContain('[testnet] Polkapool problem report');
    expect(text).toContain('| See &lt;!channel&gt; @\u200bhere hxxps://example.org');
    expect(text).toContain('&amp;'.repeat(1900));
    expect(logged()).toBe('');
  });

  test('the report budget stays at 8 KiB, the image is capped at 2 MiB, and malformed envelopes fail before limits or decoding', async () => {
    answers();
    const e = setup();
    const limit = vi.spyOn(e.FEEDBACK_LIMIT, 'limit');
    for (const data of [null, 'bad', [], { screenshot }, { report: report(), screenshot, extra: 1 },
      { report: report({ message: '' }), screenshot }, { report: report(), screenshot: 7 },
      { report: report(), screenshot: 'data:image/svg+xml;base64,AAAA' },
      { report: report(), screenshot: 'data:image/jpeg;base64,!!!!' },
      { report: report(), screenshot: 'data:image/jpeg;base64,AAAA' }]) {
      expect((await worker.fetch(ask(data), e)).status).toBe(400);
    }
    for (const req of [ask(undefined, '3000000'), ask({ report: report({ website: 'x'.repeat(8200) }), screenshot }),
      ask({ report: report(), screenshot: 'data:image/jpeg;base64,' + '/'.repeat(2796204) })]) {
      expect((await worker.fetch(req, e)).status).toBe(413);
    }
    expect(limit).not.toHaveBeenCalled();
    expect(e.IMAGES.info).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    noPrivate();
  });

  test('the same client and global limits and trap apply before image processing or posting', async () => {
    answers();
    const e = setup();
    vi.spyOn(e.FEEDBACK_LIMIT, 'limit').mockResolvedValueOnce({ success: false });
    vi.spyOn(e.FEEDBACK_GLOBAL_LIMIT, 'limit').mockResolvedValueOnce({ success: false });
    expect((await worker.fetch(ask(), e)).status).toBe(429);
    expect((await worker.fetch(ask({ report: report({ website: 'bot' }), screenshot }), e)).status).toBe(204);
    expect((await worker.fetch(ask(), e)).status).toBe(429);
    expect(e.IMAGES.info).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  test('missing image configuration fails explicitly, without sending a text-only report or logging credentials', async () => {
    answers();
    for (const missing of [{ IMAGES: undefined }, { FEEDBACK_SLACK_BOT_TOKEN: '' }, { FEEDBACK_SLACK_CHANNEL_ID: '' }, { FEEDBACK_SLACK_CHANNEL_ID: 'C1,C2' }]) {
      expect((await worker.fetch(ask(), { ...setup(), ...missing } as ReturnType<typeof setup>)).status).toBe(503);
    }
    expect(sent).toHaveLength(0);
    expect(logged()).not.toContain(token);
    noPrivate();
  });

  test.each([
    ['failed conversion', new Response(image, { status: 500, headers: jpeg })],
    ['partial response', new Response(image, { status: 206, headers: jpeg })],
    ['missing format', new Response(image)],
    ['wrong format', new Response(image, { headers: { 'Content-Type': 'image/png' } })],
    ['unexpected bytes', new Response('not an image', { headers: jpeg })],
    ['markers only', new Response(new Uint8Array([255, 216, 255, 217]), { headers: jpeg })],
    ['bad end marker', new Response(new Uint8Array([255, 216, 255, 1, 0, 217]), { headers: jpeg })],
    ['wrong first byte', new Response(new Uint8Array([0, 216, 255, 1, 255, 217]), { headers: jpeg })],
    ['wrong start', new Response(new Uint8Array([255, 1, 255, 1, 255, 217]), { headers: jpeg })],
    ['missing marker', new Response(new Uint8Array([255, 216, 1, 1, 255, 217]), { headers: jpeg })],
    ['truncated data', new Response(image.slice(0, -1), { headers: jpeg })],
    ['wrong end', new Response(new Uint8Array([255, 216, 255, 1, 255, 0]), { headers: jpeg })],
  ] as const)('stops before delivery when the image service returns %s', async (_, result) => {
    const e = setup();
    answers(Response.json(ready), new Response('ok'), Response.json(done));
    e.IMAGES.input(new ReadableStream()).output.mockResolvedValueOnce({ response: () => result });
    const response = await worker.fetch(ask(), e);
    expect(sent).toHaveLength(0);
    expect(response.status).toBe(400);
    noPrivate();
  });

  test('accepts a JPEG media type with mixed case and parameters', async () => {
    const e = setup();
    answers(Response.json(ready), new Response('ok'), Response.json(done));
    e.IMAGES.input(new ReadableStream()).output.mockResolvedValueOnce({
      response: () => new Response(image, { headers: { 'Content-Type': 'Image/JPEG; quality=90' } }),
    });
    expect((await worker.fetch(ask(), e)).status).toBe(204);
    expect(sent).toHaveLength(3);
  });

  test('the binding must decode a real, bounded image and emit a bounded file', async () => {
    answers();
    const e = setup();
    for (const over of [{ format: 'image/svg+xml' }, { width: 0 }, { height: 0 }, { width: 1921 }, { height: 1921 }]) {
      e.IMAGES.info.mockResolvedValueOnce({ ...meta, ...over });
      expect((await worker.fetch(ask(), e)).status).toBe(400);
    }
    e.IMAGES.info.mockRejectedValueOnce(new Error('corrupt'));
    expect((await worker.fetch(ask(), e)).status).toBe(400);
    const output = e.IMAGES.input(new ReadableStream()).output;
    output.mockRejectedValueOnce(new Error('corrupt'));
    expect((await worker.fetch(ask(), e)).status).toBe(400);
    for (const size of [0, 2097153]) {
      output.mockResolvedValueOnce({ response: () => new Response(new Uint8Array(size), { headers: jpeg }) });
      expect((await worker.fetch(ask(), e)).status).toBe(413);
    }
    expect(sent).toHaveLength(0);
    noPrivate();
  });

  test('the Worker rejects redirects, wrong upload hosts, failed API replies and missing or mismatched file IDs at every stage', async () => {
    const redirect = () => new Response(null, { status: 302 });
    for (const responses of [
      [redirect()], [Response.json({ ok: false })], [Response.json({ ...ready, file_id: null })],
      [Response.json({ ...ready, upload_url: 'https://files.slack.com.example/upload/v1/x' })],
      [Response.json({ ...ready, upload_url: 'https://files.slack.com@other.example/upload/v1/x' })], // keyed-url: fixture for an impostor host
      [Response.json({ ...ready, upload_url: null })],
      [Response.json(ready), redirect()], [Response.json(ready), new Response('ok'), redirect()],
      [Response.json(ready), new Response('ok'), Response.json({ ok: false })],
      [Response.json(ready), new Response('ok'), Response.json({ ok: true })],
      [Response.json(ready), new Response('ok'), Response.json({ ok: true, files: [{ id: 'FOTHER' }] })],
    ]) {
      answers(...responses);
      expect((await worker.fetch(ask(), setup())).status).toBe(503);
      expect(sent).toHaveLength(responses.length);
      for (const value of [token, channel, uploadUrl, screenshot]) expect(logged()).not.toContain(value);
      noPrivate();
    }
  });
});
