import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { blake2b } from '@noble/hashes/blake2b';
import { checkSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET, TESTNET_FAUCET_URL } from '../../src/config/networks.ts';

export const ORIGIN = new URL(TESTNET_FAUCET_URL).origin;
export type PrepareGrant = (address: string) => Promise<{ hash: string; send(): Promise<void> }>;
const DAY = 86_400_000;
const style = `
  html { color-scheme: dark; font: 100%/1.6 system-ui, sans-serif; background: #10121a; color: #f7f7fb; }
  main { max-width: 32rem; margin: 8vh auto; padding: 2rem; background: #191c28; border-radius: 1rem; }
  h1 { font-size: 2rem; line-height: 1.2; }
  a { color: #e5a6ff; }
  input, button { box-sizing: border-box; font: inherit; border-radius: .5rem; padding: .75rem; }
  input { width: 100%; margin: .4rem 0 1rem; border: 1px solid #898d9f; }
  button { background: #df9aff; color: #16111c; font-weight: 650; border: 0; cursor: pointer; }
  code { overflow-wrap: anywhere; }
  footer { margin-top: 2rem; }
`;
const form = `<p>Receive 10 test PDEX and 10 tUSDT in your Polkadex testnet wallet. PDEX also pays the network fee when you swap.</p>
<form action="/claim" method="post"><label for="address">Public Polkadex address</label>
<input id="address" name="address" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="es…">
<button>Request test tokens</button></form><p>One claim per address every 24 hours. No wallet signature is needed.</p>`;

function page(title: string, content: string, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Polkapool</title><style>${style}</style></head><body><main><h1>${title}</h1>${content}<footer><a href="${TESTNET.siteUrl}">Back to Polkapool swap</a></footer></main></body></html>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff' },
  });
}
const receiptLink = (id: string) => new Response(null, {status: 303, headers: {location: '/claim/'+id, 'cache-control': 'no-store'}});
type Receipt = { hash: string | null; submitted: number };

export function createFaucet(db: DatabaseSync, prepare: PrepareGrant, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, address TEXT NOT NULL, client TEXT NOT NULL, created INTEGER NOT NULL, hash TEXT, submitted INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS claim_time ON claims(created);
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, salt TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO settings VALUES (1,?)').run(randomBytes(32).toString('hex'));
  const { salt } = db.prepare('SELECT salt FROM settings WHERE id=1').get() as {salt: string};
  let busy = false;
  return async function handle(req: Request, ip: string): Promise<Response> {
    const { origin, pathname } = new URL(req.url);
    if (origin !== ORIGIN) return page('Unknown site', '', 404);
    if (req.method === 'GET') {
      if (pathname === '/') return page('Testnet faucet', form);
      const id = /^\/claim\/([0-9a-f-]{36})$/.exec(pathname)?.[1];
      const row = id ? db.prepare('SELECT hash, submitted FROM claims WHERE id=?').get(id) as Receipt | undefined : undefined;
      if (!row) return page('Claim not found', '<a href="/">Open faucet</a>', 404);
      return page(row.submitted ? 'Request submitted' : 'Submission unconfirmed',
        `<p>${row.submitted ? 'The testnet node accepted your transaction.' : 'The faucet reserved this claim. Its submission is unconfirmed.'} Check your wallet balance before requesting again.</p>${row.hash ? '<p>Transaction hash<br><code>'+row.hash+'</code></p>' : ''}<p>Keep this page to look up your claim.</p>`);
    }
    if (pathname !== '/claim' || req.method !== 'POST') return page('Unsupported request', '', 405);
    if (req.headers.get('origin') !== ORIGIN || !isIP(ip)) return page('Open the faucet to claim', '<a href="/">Open faucet</a>', 403);
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return page('Invalid form', '', 415);
    const address = new URLSearchParams(await req.text()).get('address')?.trim() ?? '';
    if (address.length > 64 || !checkSs58(address, blake2b).ok) return page('Check your address', '<p>Enter a public Polkadex address with the Polkadex network prefix.</p>'+form, 400);
    const time = now();
    const client = createHmac('sha256', salt).update(ip).digest('hex');
    const id = randomUUID();
    // Reserve all three quotas in one transaction, before the first signing await.
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM claims WHERE created <= ?').run(time-DAY);
      const prior = db.prepare('SELECT id FROM claims WHERE address=?').get(address) as {id: string} | undefined;
      if (prior) return receiptLink(prior.id);
      const counts = db.prepare('SELECT count(*) AS total, count(CASE WHEN client=? THEN 1 END) AS clientCount FROM claims').get(client) as {total: number; clientCount: number};
      if (counts.total >= 100 || counts.clientCount >= 3) return page('Faucet limit reached', '<p>Try again after the 24-hour limit resets.</p><a href="/">Open faucet</a>', 429);
      if (busy) return page('Faucet busy', '<p>Another claim is being prepared. Try again shortly.</p><a href="/">Open faucet</a>', 503);
      db.prepare('INSERT INTO claims(id,address,client,created) VALUES(?,?,?,?)').run(id,address,client,time);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    } finally {
      if (db.isTransaction) db.exec('COMMIT');
    }
    busy = true;
    try {
      let grant;
      try {
        grant = await prepare(address);
        if (!/^0x[0-9a-f]{64}$/i.test(grant.hash)) throw Error('Invalid signed hash');
        db.prepare('UPDATE claims SET hash=? WHERE id=?').run(grant.hash,id);
      } catch {
        db.prepare('DELETE FROM claims WHERE id=?').run(id);
        return page('Faucet unavailable', '<p>Nothing was submitted. Try again later.</p><a href="/">Open faucet</a>', 503);
      }
      try {
        await grant.send();
        db.prepare('UPDATE claims SET submitted=1 WHERE id=?').run(id);
      } catch { /* The node may already have the bytes. Retain the hash and the reservation. */ }
      return receiptLink(id);
    } finally {
      busy = false;
    }
  };
}
