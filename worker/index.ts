// The Worker entry named by wrangler.jsonc "main". It exports only the fetch
// handler: Cloudflare reads every export of the entry module as an entrypoint.
// It runs only for requests that match no deployed file (worker/notFound.ts).
import { notFound } from './notFound.ts';

export default { fetch: notFound };
