// The only Worker code of the Cloudflare deploy (worker/index.ts, the
// wrangler.jsonc "main", exports this as its fetch handler).
//
// Workers static assets run this ONLY when no file matches the request: every
// real file (index.html, the hashed files under /assets/, version.json) is
// served by the asset layer with dist/_headers, without this code, and costs
// no Worker request (/status.json is not a file: worker/index.ts reads it
// from KV). A miss is answered here, and _headers is
// not applied to a Worker's response, so this list alone is what a miss gets.
//
// Why it exists: with no Worker, Cloudflare served the 404 of a missing
// /assets/ file under the /assets/* rule of _headers, "public,
// max-age=31536000, immutable". A browser that asked a chunk name that is not
// (or no longer, or not yet) deployed could keep that 404 for a year, and a
// rollback that serves the same name again would not reach it. Here a miss is
// "no-store": nothing keeps it. The security headers are those of the /*
// rule (test/unit/notFoundWorker.test.ts compares them with
// scripts/release/lib/headers.ts); the CSP allows nothing, since the body is
// one line of plain text. It imports nothing, so the uploaded script is this
// file and the two lines of worker/index.ts.
// Docs: docs/RELEASE.md section 6, docs/DECISIONS.md 128.

export const NOT_FOUND_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['Content-Type', 'text/plain; charset=utf-8'],
  ['Cache-Control', 'no-store, max-age=0'],
  ['Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"],
  ['X-Frame-Options', 'DENY'],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'no-referrer'],
  ['Permissions-Policy', 'accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=(), browsing-topics=()'],
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
];

/** Every request that matches no deployed file: a 404 nothing may keep. */
export function notFound(request: Request): Response {
  return new Response(request.method === 'HEAD' ? null : 'Not found\n', { status: 404, headers: NOT_FOUND_HEADERS.map(([k, v]): [string, string] => [k, v]) });
}
