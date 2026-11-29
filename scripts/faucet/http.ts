import type { RequestListener } from 'node:http';
import { ORIGIN } from './service.ts';

type Handler = (req: Request, ip: string) => Promise<Response>;
const MAX_BODY = 1024;
export function createListener(handle: Handler): RequestListener {
  return async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    try {
      if (req.headers.host !== new URL(ORIGIN).host) {
        res.writeHead(404).end();
        return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
          res.writeHead(413).end('Request too large');
          return;
        }
        chunks.push(chunk);
      }
      const request = new Request(ORIGIN + req.url, {
        method: req.method ?? 'GET',
        headers: {origin: req.headers.origin ?? '', 'content-type': req.headers['content-type'] ?? ''},
        ...(req.method === 'POST' ? {body: Buffer.concat(chunks).toString('utf8')} : {}),
      });
      const client = req.headers['cf-connecting-ip'];
      const reply = await handle(request, typeof client === 'string' ? client : '');
      res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
    } catch {
      res.writeHead(503).end('Faucet unavailable');
    }
  };
}
