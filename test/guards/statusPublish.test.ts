// scripts/release/status-publish.sh: the status switch, published on its own
// (audit REL-7, CEO decision 2026-11-17). It checks the file with the app's
// own rules (signatures of the configured keys and network, as a status file
// has no expiry) and that its sequence is above the one in the STATUS KV namespace and the
// one the site serves, asks for PUBLISH, and writes ONLY the KV value with
// `wrangler kv key put`. It never deploys, lists or rolls back code. The
// publisher token (KV write only) is never taken from the environment (review
// S3 M2): the script asks for it (or reads the Keychain) and only the wrangler
// process gets it; every other command it starts, and the start environment
// of the script itself, hold no token.
// Runs in a throwaway copy of the repository (scripts, src, wrangler.jsonc
// with filled namespace ids, statusKeys.ts with three throwaway test keys),
// with a fake wrangler (npx) that keeps the KV value in a file, a fake curl
// that plays the site, and a node wrapper that records its environment.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { childEnv } from './childEnv.ts';
import { patchStatusKeys } from '../../e2e/support/buildVariant.ts';
import { fileURLToPath } from 'node:url';
import { bodyFromIntent, statusFileText, type StatusIntent } from '../../scripts/release/lib/status.ts';
import { legacyBody, legacyStatusFile } from '../helpers/legacyStatus.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-publish-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const T_STATUS = 'tok-status-5f4e3d2c1b-SECRET';
const cleanEnv = (): NodeJS.ProcessEnv => childEnv();

function node(script: string, args: string[]) {
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release', script), ...args], { encoding: 'utf8', cwd: REPO });
  if (r.status !== 0) throw new Error(`${script}: ${r.stderr}`);
  return r.stdout;
}

// Review S5 M2: the minCommit shapes a publisher may paste, against a live build abcdef012345.
const LIVE_12 = 'abcdef012345';
const MIN_CASES: [string, string][] = [['minExact', LIVE_12], ['minShort', 'abcdef0'], ['minFull', `${LIVE_12}6789abcdef0123456789abcdef01`], ['minSuffix', 'ef012345'], ['minOther', '1234567']];
const pubs: string[] = [];
const files: Record<string, string> = {};
beforeAll(() => {
  for (const k of ['a', 'b', 'c']) pubs.push(node('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', join(TMP, `${k}.pem`), '--test-key']).trim());
  const now = Math.floor(Date.now() / 1000);
  // A minCommit comes only from a file signed before DECISIONS 263 (a new intent with it is refused): such a file
  // is signed here the way the tools of that time signed it.
  const make = (name: string, seq: number, minCommit?: string, issuedAt = now - 60) => {
    const intent: StatusIntent = { network: 'polkadex-testnet', sequence: seq, issuedAt, swapsOpen: seq % 2 === 0, poolOpen: true, moveOpen: true, message: null };
    files[name] = join(TMP, `${name}.json`);
    if (minCommit) {
      const pems = ['a', 'b'].map((k) => readFileSync(join(TMP, `${k}.pem`), 'utf8'));
      writeFileSync(files[name]!, statusFileText(legacyStatusFile(JSON.stringify({ ...JSON.parse(bodyFromIntent(intent)), minCommit }), pems)));
      return;
    }
    writeFileSync(join(TMP, `${name}.intent.json`), JSON.stringify(intent));
    for (const k of ['a', 'b']) node('status-sign.mjs', ['--intent', join(TMP, `${name}.intent.json`), '--key', join(TMP, `${k}.pem`), '--keys', pubs.join(','), '--yes', '--out', join(TMP, `${name}.sig-${k}.json`)]);
    node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', pubs.join(','), '--out', files[name]!, join(TMP, `${name}.sig-a.json`), join(TMP, `${name}.sig-b.json`)]);
  };
  make('s5', 5); make('s6', 6); make('s7', 7); make('s8', 8); make('old8', 8, undefined, now - 400 * 86_400); make('min7', 7, 'abcdef012345');
  for (const [name, min] of MIN_CASES) make(name, 7, min);
}, 120_000);

// The error lines are what wrangler 4.153 and 4.156 print for a failed KV read
// (fetchKVGetValueBase: "Failed to fetch <url> - <status>: <statusText>").
const FAKE_NPX = `#!/usr/bin/env bash
{ printf 'npx|%s|' "$*"; { env; [ -r /proc/$PPID/environ ] && tr '\\0' '\\n' < /proc/$PPID/environ | sed 's/^/parent:/'; } | grep -e '-SECRET$' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "$FAKE/calls"
N=$(( $(cat "$FAKE/wcount" 2>/dev/null || echo 0) + 1 )); echo "$N" > "$FAKE/wcount"
{ echo "ARGS $*"; echo "CWD $(pwd -P)"; env; } > "$FAKE/wrangler-env-$N"
[ "$1 $2" = "--no-install wrangler" ] || exit 99
shift 2
# Another publisher writes KV just before call N (review S3 M4): $FAKE/kv-at-call-N holds what it writes.
[ -f "$FAKE/kv-at-call-$N" ] && cp "$FAKE/kv-at-call-$N" "$FAKE/kv"
# Something else on the Mac writes a file into the repository after the first wrangler call (review S3 H1).
if [ -f "$FAKE/plant-after-first" ] && [ "$N" = 1 ]; then f="$(cat "$FAKE/plant-after-first")"; mkdir -p "$(dirname "$f")"; echo 'CLOUDFLARE_API_BASE_URL=http://127.0.0.1:9' > "$f"; fi
case "$1 $2 $3" in
  "kv key get")
    # A read after this run's write that fails with 401 (review of the 2026-11-28 incident: a read error is never "not yet").
    if [ -f "$FAKE/kv-get-fails-after-put" ] && [ -f "$FAKE/put-done" ]; then echo "X [ERROR] Failed to fetch https://api.cloudflare.com/client/v4/accounts/acc123/storage/kv/namespaces/0123456789abcdef0123456789abcdef/values/status.json - 401: Unauthorized" >&2; exit 1; fi
    # The key is gone after this run's write (deleted by someone else): "not found" is not a stale read when KV held a file before.
    if [ -f "$FAKE/kv-gone-after-put" ] && [ -f "$FAKE/put-done" ]; then echo "X [ERROR] Failed to fetch https://api.cloudflare.com/client/v4/accounts/acc123/storage/kv/namespaces/0123456789abcdef0123456789abcdef/values/status.json - 404: Not Found" >&2; exit 1; fi
    # KV caches reads at the edge (up to about 60 s, "not found" included): the first $FAKE/kv-stale-reads reads after
    # the write answer what KV held before it, or 404 when it held nothing (the 2026-11-28 first publish).
    L=$(cat "$FAKE/stale-left" 2>/dev/null || echo 0)
    if [ "$L" -gt 0 ]; then
      echo $((L - 1)) > "$FAKE/stale-left"
      [ -f "$FAKE/kv-before-put" ] && { cat "$FAKE/kv-before-put"; exit 0; }
      echo "X [ERROR] Failed to fetch https://api.cloudflare.com/client/v4/accounts/acc123/storage/kv/namespaces/0123456789abcdef0123456789abcdef/values/status.json - 404: Not Found" >&2; exit 1
    fi
    if [ -f "$FAKE/kv-get-fails" ]; then echo "X [ERROR] Failed to fetch https://api.cloudflare.com/client/v4/accounts/acc123/storage/kv/namespaces/0123456789abcdef0123456789abcdef/values/status.json - 403: Forbidden" >&2; exit 1; fi
    if [ -f "$FAKE/kv" ]; then cat "$FAKE/kv"; exit 0; fi
    echo "X [ERROR] Failed to fetch https://api.cloudflare.com/client/v4/accounts/acc123/storage/kv/namespaces/0123456789abcdef0123456789abcdef/values/status.json - 404: Not Found" >&2; exit 1 ;;
  "kv key put")
    P=""; while [ $# -gt 0 ]; do [ "$1" = "--path" ] && P="$2"; shift; done
    [ -f "$FAKE/kv-put-fails" ] && { echo "X [ERROR] put failed" >&2; exit 1; }
    rm -f "$FAKE/kv-before-put"; [ -f "$FAKE/kv" ] && cp "$FAKE/kv" "$FAKE/kv-before-put"
    touch "$FAKE/put-done"; [ -f "$FAKE/kv-stale-reads" ] && cp "$FAKE/kv-stale-reads" "$FAKE/stale-left"
    if [ -f "$FAKE/kv-put-corrupt" ]; then echo '{"sigs":"other"}' > "$FAKE/kv"; else cp "$P" "$FAKE/kv"; fi
    echo "Writing the contents of $P to the key \\"status.json\\""; exit 0 ;;
esac
exit 98
`;
// The site: an old deployment serves its uploaded status file ($FAKE/live);
// a deployment with the KV Worker serves the KV value.
const FAKE_CURL = `#!/usr/bin/env bash
{ printf 'curl|%s|' "$*"; { env; [ -r /proc/$PPID/environ ] && tr '\\0' '\\n' < /proc/$PPID/environ | sed 's/^/parent:/'; } | grep -e '-SECRET$' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "$FAKE/calls"
OUT=""; URL=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && OUT="$2"; case "$1" in https://*) URL="$1" ;; esac; shift; done
# The live build's version.json (review S3 L6): $FAKE/version when present, else a 404.
case "$URL" in */version.json) [ -f "$FAKE/version" ] && { cp "$FAKE/version" "$OUT"; exit 0; }; echo "curl: (22) The requested URL returned error: 404" >&2; exit 22 ;; esac
if [ -f "$FAKE/live" ]; then SRC="$FAKE/live"; elif [ -f "$FAKE/kv" ]; then SRC="$FAKE/kv"; else echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; fi
cp "$SRC" "$OUT"; exit 0
`;

interface Run { env?: Record<string, string>; kv?: string; live?: string; history?: string; input?: string; token?: string; answer?: string; keychain?: string; fake?: string[]; kvId?: string; mainKvId?: string; target?: 'testnet' | 'mainnet'; plant?: string[]; plantAfterFirst?: string; staleReads?: number; kvAtCall?: Record<number, string>; liveCommit?: string; git?: boolean; wranglerText?: (t: string) => string; minSeq?: number }
let n = 0;
function prepare(file: string, o: Run) {
  const dir = join(TMP, `p${++n}`), repo = join(dir, 'repo'), bin = join(dir, 'bin'), fake = join(dir, 'fake');
  for (const d of [repo, bin, fake]) mkdirSync(d, { recursive: true });
  for (const d of ['scripts', 'src']) cpSync(join(REPO, d), join(repo, d), { recursive: true });
  for (const f of ['package.json', 'tsconfig.json']) cpSync(join(REPO, f), join(repo, f));
  symlinkSync(join(REPO, 'node_modules'), join(repo, 'node_modules'));
  const w = readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8');
  const wtext = w.replace('f710d9f7a7de44e08ea1713fa1251617', o.kvId ?? '0123456789abcdef0123456789abcdef').replace('216d42e8a57848fba0e7a885f57a278e', o.mainKvId ?? 'fedcba9876543210fedcba9876543210');
  writeFileSync(join(repo, 'wrangler.jsonc'), o.wranglerText ? o.wranglerText(wtext) : wtext);
  // DECISIONS 264: this checkout's testnet minSeq, as a release that raised it would have it. 0 unless a test sets it,
  // so these tests keep testing what they name when a release raises the real value (review M1).
  {
    const np = join(repo, 'src/config/networks.ts'), before = readFileSync(np, 'utf8');
    writeFileSync(np, before.replace(/(export const TESTNET[\s\S]*?minSeq: )\d+/, `$1${o.minSeq ?? 0}`));
  }
  const keysTs = join(repo, 'src/config/statusKeys.ts');
  const k = readFileSync(keysTs, 'utf8');
  writeFileSync(keysTs, patchStatusKeys(k, pubs));
  const put = (name: string, body: string) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
  // wrangler starts with an environment built from nothing (review S3 H1), so the fake carries its folder in its text.
  put('npx', FAKE_NPX.replaceAll('$FAKE', fake)); put('curl', FAKE_CURL);
  // sleep records how long the script waits and returns at once (review S3 M4 residual).
  put('sleep', `#!/usr/bin/env bash\necho "sleep|$*|" >> "${fake}/calls"\n`);
  // The macOS Keychain (TOKEN_FROM_KEYCHAIN=1): prints the stored token for the one entry o.keychain names.
  put('security', `#!/usr/bin/env bash\necho "security|$*|" >> "$FAKE/calls"\n[ "$1 $2 $3 $4" = "find-generic-password -s ${o.keychain ?? 'none'} -w" ] && { echo '${T_STATUS}'; exit 0; }\necho "security: The specified item could not be found in the keychain." >&2; exit 44\n`);
  // Review M1: what the children started through release_child see. node (status-verify.mjs) and previous-status.sh (through a bash shim that
  // only records when the script is previous-status.sh) log the names of any TOKEN_FROM_KEYCHAIN, CLOUDFLARE_*, CF_*, WRANGLER_* variable to $FAKE/hostile.
  put('bash', `#!/bin/bash\ncase "$1" in *previous-status.sh) { printf 'bash-previous-status|'; env | grep -oE '^(TOKEN_FROM_KEYCHAIN|CLOUDFLARE_[A-Za-z_]*|CF_[A-Za-z_]*|WRANGLER_[A-Za-z_]*)=' | tr -d '=' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "$FAKE/hostile" ;; esac\nexec /bin/bash "$@"\n`);
  put('node', `#!/usr/bin/env bash
if [ "$3" = scripts/release/status-verify.mjs ]; then
  for last; do :; done
  printf '%s\\n' "$last" >> "${fake}/verified"
fi
{ printf 'node|%s|' "$1 $2 $3"; { env; [ -r /proc/$PPID/environ ] && tr '\\0' '\\n' < /proc/$PPID/environ | sed 's/^/parent:/'; } | grep -e '-SECRET$' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "$FAKE/calls"\n{ printf 'node|'; env | grep -oE '^(TOKEN_FROM_KEYCHAIN|CLOUDFLARE_[A-Za-z_]*|CF_[A-Za-z_]*|WRANGLER_[A-Za-z_]*)=' | tr -d '=' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "$FAKE/hostile"\nexec "${process.execPath}" "$@"\n`);
  if (o.kv !== undefined) writeFileSync(join(fake, 'kv'), readFileSync(o.kv));
  if (o.history !== undefined) {
    mkdirSync(join(repo, '.deploy/history'), { recursive: true });
    writeFileSync(join(repo, '.deploy/history/testnet-status.json'), o.history);
  }
  if (o.live !== undefined) writeFileSync(join(fake, 'live'), readFileSync(o.live));
  for (const f of o.fake ?? []) writeFileSync(join(fake, f), '');
  if (o.fake?.includes('digest-fails')) put('sha256sum', '#!/bin/sh\nexit 1\n');
  if (o.fake?.includes('temp-fails')) put('mktemp', '#!/bin/sh\nexit 1\n');
  if (o.staleReads !== undefined) writeFileSync(join(fake, 'kv-stale-reads'), String(o.staleReads));
  copyFileSync(join(REPO, '.env.example'), join(repo, '.env.example'));
  for (const f of o.plant ?? []) { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), 'CLOUDFLARE_API_BASE_URL=http://127.0.0.1:9\n'); }
  if (o.git) {
    const g = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...cleanEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    g('init', '-q'); writeFileSync(join(repo, '.gitignore'), 'node_modules\n.deploy/\n'); g('add', '-A'); g('commit', '-qm', 'x');
  }
  if (o.liveCommit !== undefined) writeFileSync(join(fake, 'version'), JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: o.liveCommit === 'HEAD' ? spawnSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim() : o.liveCommit, network: 'polkadex-testnet' }));
  for (const [k, f] of Object.entries(o.kvAtCall ?? {})) writeFileSync(join(fake, `kv-at-call-${k}`), readFileSync(f));
  if (o.plantAfterFirst) writeFileSync(join(fake, 'plant-after-first'), join(repo, o.plantAfterFirst));
  const args = [join(repo, 'scripts/release/status-publish.sh'), o.target ?? 'testnet', file];
  const env = { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, FAKE: fake, STATUS_PUBLISH_RETRY_SLEEP: '0', CLOUDFLARE_ACCOUNT_ID: 'acc123', ...o.env };
  return { dir, repo, fake, args, env };
}
function publish(file: string, o: Run = {}) {
  const { dir, repo, fake, args, env } = prepare(file, o);
  const r = spawnSync('bash', args, { cwd: dir, encoding: 'utf8', env, input: o.input ?? `${o.token ?? T_STATUS}\n${o.answer ?? 'PUBLISH'}\n` });
  const calls = existsSync(join(fake, 'calls')) ? readFileSync(join(fake, 'calls'), 'utf8').trim().split('\n') : [];
  const kv = existsSync(join(fake, 'kv')) ? readFileSync(join(fake, 'kv'), 'utf8') : null;
  const wenv: string[][] = [];
  for (let i = 1; existsSync(join(fake, `wrangler-env-${i}`)); i++) wenv.push(readFileSync(join(fake, `wrangler-env-${i}`), 'utf8').split('\n'));
  const hostile = existsSync(join(fake, 'hostile')) ? readFileSync(join(fake, 'hostile'), 'utf8').trim().split('\n') : [];
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, stdout: r.stdout, calls, hostile, kv, repo, wenv, wrangler: calls.filter((l) => l.startsWith('npx|')).map((l) => l.split('|')[1] ?? '').map((a) => a.replace(/ --config \S+$/, '')) };
}
const body = (f: string) => readFileSync(f, 'utf8');

describe('operator approval binds the signed bytes (#206)', () => {
  test.each(['publish', 'cancel', 'failed write'] as const)('%s after replacing the original at the actual prompt', async (outcome) => {
    const file = join(TMP, `operator input ${outcome}.json`);
    const approved = body(files.s7!) + '\n';
    const digest = createHash('sha256').update(approved).digest('hex');
    writeFileSync(file, approved);
    const { dir, repo, fake, args, env } = prepare(file, { kv: files.s6!, fake: outcome === 'failed write' ? ['kv-put-fails'] : [] });
    const child = spawn('bash', args, { cwd: dir, env, timeout: 20_000 });
    const closed = once(child, 'close');
    let out = '', answered = false, snapshot = '', mode = 0;
    child.stderr.on('data', chunk => { out += String(chunk); });
    child.stdin.write(T_STATUS + '\n');
    for await (const chunk of child.stdout) {
      out += String(chunk);
      if (!answered && out.includes('Type PUBLISH to continue:')) {
        answered = true;
        snapshot = resolve(repo, body(join(fake, 'verified')).split('\n')[0]!);
        mode = statSync(snapshot).mode & 0o777;
        copyFileSync(files.s8!, file);
        child.stdin.end(outcome === 'cancel' ? 'NO\n' : 'PUBLISH\n');
      }
    }
    const [code] = await closed;
    expect(answered, out).toBe(true);
    expect(out).toContain('sha256:       ' + digest);
    expect(out).toContain('File:         ' + file);
    const history = join(repo, '.deploy/history/testnet-status.json');
    if (outcome === 'publish') {
      expect(code, out).toBe(0);
      expect(body(join(fake, 'kv'))).toBe(approved);
      expect(body(history)).toBe(approved);
      expect(body(join(repo, '.deploy/history/testnet-status.log'))).toContain(' 7 ' + digest);
      expect(out).toContain('sha256 ' + digest + ' verified in KV (sequence 7)');
    } else {
      expect(code, out).toBe(1);
      expect(body(join(fake, 'kv'))).toBe(body(files.s6!));
      expect(existsSync(history)).toBe(false);
      expect(body(join(fake, 'calls')).includes('kv key put')).toBe(outcome === 'failed write');
    }
    expect(body(file)).toBe(body(files.s8!));
    expect(snapshot).not.toBe(file);
    expect(mode & 0o077).toBe(0);
    expect(existsSync(snapshot)).toBe(false);
    expect(existsSync(dirname(snapshot))).toBe(false);
  });

  test('a missing approval digest stops before confirmation and cleans up', () => {
    const r = publish(files.s7!, { kv: files.s6!, fake: ['digest-fails'] });
    expect(r.code).toBe(1);
    expect(r.out).not.toContain('Type PUBLISH');
    expect(r.wrangler.some(line => line.includes('kv key put'))).toBe(false);
    expect(r.kv).toBe(body(files.s6!));
    expect(existsSync(resolve(r.repo, body(join(r.repo, '../fake/verified')).split('\n')[0]!))).toBe(false);
  });

  test('a rejected signature leaves no private copy and never calls KV', () => {
    const bad = join(TMP, 'invalid-input.json');
    writeFileSync(bad, '{}');
    const r = publish(bad);
    expect(r.code).toBe(1);
    expect(r.wrangler).toEqual([]);
    const snapshot = resolve(r.repo, body(join(r.repo, '../fake/verified')).trim());
    expect(snapshot).not.toBe(bad);
    expect(existsSync(snapshot)).toBe(false);
    expect(body(bad)).toBe('{}');
  });

  test('snapshot creation failure stops before the publisher token and reports TMPDIR', () => {
    const r = publish(files.s7!, { fake: ['temp-fails'] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: could not create a temporary dir under .*TMPDIR/);
    expect(r.out).not.toContain('publisher token');
    expect(r.wrangler).toEqual([]);
  });
});

describe('status-publish.sh: a new status file goes to KV, nothing else', () => {
  test('a higher sequence is checked, confirmed and written; only wrangler gets the publisher token; the KV value is read back', () => {
    const r = publish(files.s7!, { kv: files.s6! });
    expect(r.code, r.out).toBe(0);
    expect(r.kv).toBe(body(files.s7!));
    const get = '--no-install wrangler kv key get status.json --binding STATUS --env testnet --remote';
    const verified = body(join(r.repo, '../fake/verified')).trim().split('\n');
    const snapshot = verified[0]!;
    expect(verified.length).toBeGreaterThanOrEqual(3);
    expect(new Set(verified)).toEqual(new Set([snapshot]));
    expect(snapshot).not.toBe(files.s7);
    expect(existsSync(resolve(r.repo, snapshot))).toBe(false);
    expect(r.wrangler).toEqual([get, get, `--no-install wrangler kv key put status.json --path ${snapshot} --binding STATUS --env testnet --remote`, get, get]);
    for (const line of r.calls) {
      const [name, , env] = line.split('|');
      expect(env!.trim(), line).toBe(name === 'npx' ? `CLOUDFLARE_API_TOKEN=${T_STATUS}` : '');
    }
    expect(r.calls.some((l) => l.startsWith('node|'))).toBe(true);
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.out).toMatch(/sequence 6 in KV, publishing 7/);
    expect(r.out).toMatch(/OK   status-publish: KV now holds this file/);
    expect(r.out).toMatch(/OK   status-publish: https:\/\/swap-testnet\.polkadex\.ee\/status\.json serves it/);
    expect(readFileSync(join(r.repo, '.deploy/history/testnet-status.json'), 'utf8')).toBe(body(files.s7!));
  });
  test('hostile outer environment: TOKEN_FROM_KEYCHAIN=1 and an account id exported, the status-verify node calls and previous-status.sh see no TOKEN_FROM_KEYCHAIN, CLOUDFLARE_*, CF_* or WRANGLER_* variable; wrangler still gets the account id (review M1)', () => {
    const r = publish(files.s7!, { kv: files.s6!, keychain: 'polkapool-status-testnet', input: 'PUBLISH\n', env: { TOKEN_FROM_KEYCHAIN: '1', CLOUDFLARE_ACCOUNT_ID: 'acc-hostile' } });
    expect(r.code, r.out).toBe(0);
    expect(r.hostile.filter((l) => l.startsWith('node|')).length).toBeGreaterThanOrEqual(3);
    expect(r.hostile.filter((l) => l.startsWith('bash-previous-status|')).length).toBe(1);
    for (const l of r.hostile) expect(l.split('|')[1]!.trim(), l).toBe('');
    expect(r.wenv[0]!.find((l) => l.startsWith('CLOUDFLARE_ACCOUNT_ID='))).toBe('CLOUDFLARE_ACCOUNT_ID=acc-hostile');
  });
  test('flipping the switch never deploys, lists or rolls back code', () => {
    const r = publish(files.s7!, { kv: files.s6! });
    expect(r.wrangler.length).toBeGreaterThan(0);
    for (const a of r.wrangler) expect(a).toMatch(/^--no-install wrangler kv key (get|put) status\.json /);
    const src = readFileSync(join(REPO, 'scripts/release/status-publish.sh'), 'utf8');
    expect(src).not.toMatch(/wrangler (deploy|rollback|versions)|npm (run|test|ci)|repro-check|build\.sh/);
  });
  describe('publication summary (#243)', () => {
    const inspect = (o: Run) => {
      const r = publish(files.s7!, { kv: files.s5!, answer: 'NO', ...o });
      expect(r.code).toBe(1);
      expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
      return r.out;
    };
    test('distinguishes KV, live and proposed values, even when local history differs', () => {
      const out = inspect({ live: files.s6!, history: body(files.s7!) });
      expect(out).toContain('FAIL status-publish: not published');
      expect(out).toMatch(/Current source: STATUS KV\nCurrent sequence: 5\nProposed status file\n  network: +polkadex-testnet\n  sequence: +7/);
      expect(out).toMatch(/Current source: the live status\.json[^\n]*\nCurrent sequence: 6\nProposed status file\n  network: +polkadex-testnet\n  sequence: +7/);
      expect(out).not.toContain('Current sequence: 7');
    });
    test('JSON escapes in both envelopes keep the final sequence summary consistent', () => {
      const escaped = (name: string) => {
        const file = join(TMP, name + '-escaped.json');
        const original = body(files[name]!);
        const encoded = original.replace('seq', '\\u0073eq');
        expect(encoded).not.toBe(original);
        expect(JSON.parse(encoded)).toEqual(JSON.parse(original));
        writeFileSync(file, encoded);
        return file;
      };
      const r = publish(escaped('s7'), { kv: escaped('s5'), answer: 'NO' });
      expect(r.out).toContain('FAIL status-publish: not published');
      expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
      expect(r.out).toContain('sequence 5 in KV, publishing 7');
    });
    test('names local history as fallback without calling it live', () => {
      const out = inspect({ history: body(files.s6!), fake: ['live'] });
      expect(out).toMatch(/could not read the live status\.json[^\n]*\nFallback source: local history[^\n]*\nPrevious sequence: 6\nProposed status file/);
      expect(out).not.toContain('Current sequence: 6');
      expect(out).toContain('FAIL status-publish: not published');
    });
    test('reports no site evidence when both sources are unavailable', () => {
      const out = inspect({ fake: ['live'] });
      expect(out).toContain('Site sequence unavailable. No local history.');
      expect(out).toContain('FAIL status-publish: not published');
    });
    test('an unreadable body supplies no sequence, even with a plausible outer value', () => {
      const out = inspect({ fake: ['live'], history: '{"body":"{}","seq":6,"sigs":[]}' });
      expect(out).toContain('Previous sequence: unavailable');
      expect(out).not.toContain('Previous sequence: 6');
      expect(out).toContain('FAIL status-publish: not published');
    });
    test('filesystem read errors identify the affected sequence and still refuse', () => {
      // A directory exists but cannot be read as a status file on macOS or Linux.
      const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types',
        join(REPO, 'scripts/release/status-verify.mjs'), '--network', 'polkadex-testnet',
        '--keys', pubs.join(','), '--previous', TMP, files.s7!],
      { encoding: 'utf8', env: cleanEnv() });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Previous sequence: unavailable');
      expect(r.stderr).toContain('cannot read the previous status file');
      expect(r.stdout).toBe('');
    });
    test('malformed local JSON still refuses before confirmation', () => {
      const out = inspect({ fake: ['live'], history: '{' });
      expect(out).toContain('Fallback source: local history');
      expect(out).toContain('Previous sequence: unavailable');
      expect(out).toContain('is not valid JSON');
      expect(out).not.toContain('Type PUBLISH');
    });
  });
  test('a sequence not above the one in KV is refused and KV is not written', () => {
    for (const f of [files.s6!, files.s5!]) {
      const r = publish(f, { kv: files.s6! === f ? files.s7! : files.s6! });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/is not higher than the last published/);
      expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
    }
  });
  test('the very same file already in KV: says so and writes nothing', () => {
    const r = publish(files.s7!, { kv: files.s7! });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/KV already holds exactly this file; nothing to publish/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  test('the site serves a higher sequence than KV (an older deployment with an uploaded file): that is the floor too', () => {
    const r = publish(files.s6!, { kv: files.s5!, live: files.s7! });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/is not higher than the last published 7/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  // No expiry (DECISIONS 262): a file signed long ago is still a file the app accepts, so nothing asks for time left.
  test('a file signed long ago is published: there is no time left to check', () => {
    const r = publish(files.old8!, { kv: files.s7! });
    expect(r.code, r.out).toBe(0);
    expect(r.kv).toBe(body(files.old8!));
  });
  // The guard the switch rests on now that nothing expires: the sequence only goes up (DECISIONS 262).
  test('an older open file put back after swaps were switched off is refused: the file in KV is the floor', () => {
    const r = publish(files.s6!, { kv: files.s7! });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/its sequence 6 is not higher than the last published 7/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  test('a different file with the same sequence as the one in KV is refused', () => {
    const r = publish(files.min7!, { kv: files.s7! });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/its sequence 7 is not higher than the last published 7/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  test('an answer other than PUBLISH writes nothing', () => {
    const r = publish(files.s7!, { kv: files.s6!, answer: 'yes' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: not published/);
    expect(r.kv).toBe(body(files.s6!));
  });
  test('a read-back that differs is a FAIL; a failed write is a FAIL that says the live status is unchanged', () => {
    const c = publish(files.s7!, { kv: files.s6!, fake: ['kv-put-corrupt'] });
    expect(c.code).toBe(1);
    expect(c.out).toMatch(/FAIL status-publish: the KV value read back is not the file just written/);
    expect(c.wrangler.filter((a) => a.includes('kv key get'))).toHaveLength(3);
    expect(existsSync(join(c.repo, '.deploy/history/testnet-status.json'))).toBe(false);
    const f = publish(files.s7!, { kv: files.s6!, fake: ['kv-put-fails'] });
    expect(f.code).toBe(1);
    expect(f.out).toMatch(/FAIL status-publish: wrangler kv key put failed/);
    expect(f.kv).toBe(body(files.s6!));
  });
  test('the site still serves another file after the retries: a FAIL (review S3 M4); only the first publish, before the KV deploy, is a WARN', () => {
    const r = publish(files.s7!, { kv: files.s5!, live: files.s6! });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: https:\/\/swap-testnet\.polkadex\.ee\/status\.json does not serve this file after 7 tries/);
    expect(r.out).not.toMatch(/^OK   status-publish: https/m);
    const first = publish(files.s7!, { live: files.s6!, env: { FIRST_PUBLISH: '1' } });
    expect(first.code, first.out).toBe(0);
    expect(first.out).toMatch(/WARN status-publish: https:\/\/swap-testnet\.polkadex\.ee\/status\.json does not serve this file yet .*FIRST_PUBLISH/);
  });
});

describe('status-publish.sh: the KV floor must be read, never guessed', () => {
  test('a KV read that fails (not "key not found") stops it', () => {
    const r = publish(files.s7!, { kv: files.s6!, fake: ['kv-get-fails'] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: could not read the current status from KV/);
    expect(r.out).toMatch(/- 403: Forbidden/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  test('an empty namespace needs FIRST_PUBLISH=1; with it the first file is written', () => {
    const no = publish(files.s7!);
    expect(no.code).toBe(1);
    expect(no.out).toMatch(/FAIL status-publish: the STATUS KV namespace holds no status file.*FIRST_PUBLISH=1/);
    expect(no.kv).toBeNull();
    const yes = publish(files.s7!, { env: { FIRST_PUBLISH: '1' } });
    expect(yes.code, yes.out).toBe(0);
    expect(yes.kv).toBe(body(files.s7!));
  });
  test('FIRST_PUBLISH=1 when KV already holds a file is refused', () => {
    const r = publish(files.s7!, { kv: files.s6!, env: { FIRST_PUBLISH: '1' } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FIRST_PUBLISH=1 is set but KV already holds a status file/);
  });
  test('migration: the first KV publish must beat the file the old deployment still serves', () => {
    const low = publish(files.s5!, { live: files.s6!, env: { FIRST_PUBLISH: '1' } });
    expect(low.code).toBe(1);
    expect(low.out).toMatch(/is not higher than the last published 6/);
    const ok = publish(files.s7!, { live: files.s6!, env: { FIRST_PUBLISH: '1' } });
    expect(ok.code, ok.out).toBe(0);
    expect(ok.kv).toBe(body(files.s7!));
  });
  test('a KV value that is not a status file for this network is refused, not skipped', () => {
    const junk = join(TMP, 'junk.json'); writeFileSync(junk, '{"sigs":[],"body":"not json"}');
    const r = publish(files.s7!, { kv: junk });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/is not a status file for polkadex-testnet/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
});

describe('status-publish.sh: tokens and setup', () => {
  test.each(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_STATUS_TOKEN_TESTNET', 'CLOUDFLARE_STATUS_TOKEN_MAINNET', 'CLOUDFLARE_API_TOKEN_TESTNET', 'CF_API_TOKEN'])('a token in the environment (%s) is refused by name, before anything runs (review S3 M2)', (v) => {
    const r = publish(files.s7!, { kv: files.s6!, env: { [v]: T_STATUS } });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL status-publish: ${v} is set in the environment. A token is never taken from the environment`);
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.calls).toEqual([]);
  });
  test('the token is asked for once the file passed the app rules, before the first KV read, and names the token to paste (review S3 M2)', () => {
    const r = publish(files.s7!, { kv: files.s6! });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   .*the app accepts this status file[\s\S]*Paste the testnet status publisher token \(polkapool-status-testnet; input hidden\): [\s\S]*== 3\/5 sequence floor/);
    const invalid = join(TMP, 'invalid-approval-signatures.json');
    const envelope = JSON.parse(body(files.s8!));
    envelope.sigs = JSON.parse(body(files.s7!)).sigs;
    writeFileSync(invalid, JSON.stringify(envelope));
    const bad = publish(invalid, { kv: files.s7! });
    expect(bad.out).toContain('fewer than the required number of valid signatures');
    expect(bad.out).not.toContain('the app accepts this status file');
    expect(bad.out).not.toContain('Proposed status file');
    expect(bad.wrangler).toEqual([]);
    expect(bad.out).not.toMatch(/Paste the/);
  });
  test('no token typed: nothing is read or written (review S3 M2)', () => {
    const r = publish(files.s7!, { kv: files.s6!, token: '' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: no token was given; nothing was published/);
    expect(r.wrangler).toEqual([]);
  });
  test('TOKEN_FROM_KEYCHAIN=1 reads the Keychain entry named like the token; only wrangler sees it (review S3 M2)', () => {
    const r = publish(files.s7!, { kv: files.s6!, env: { TOKEN_FROM_KEYCHAIN: '1' }, input: 'PUBLISH\n', keychain: 'polkapool-status-testnet' });
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toContain('security|find-generic-password -s polkapool-status-testnet -w|');
    for (const line of r.calls) {
      const [name, , env] = line.split('|');
      expect(env!.trim(), line).toBe(name === 'npx' ? `CLOUDFLARE_API_TOKEN=${T_STATUS}` : '');
    }
    const missing = publish(files.s7!, { kv: files.s6!, env: { TOKEN_FROM_KEYCHAIN: '1' }, input: 'PUBLISH\n' });
    expect(missing.code).toBe(1);
    expect(missing.out).toMatch(/FAIL status-publish: no Keychain entry polkapool-status-testnet \(docs\/RELEASE\.md section 1\); nothing was published/);
    expect(missing.wrangler).toEqual([]);
  });
  test('usage, a missing file, no account id and an unfilled namespace id are refused before anything runs', () => {
    expect(publish(files.s7!, { target: 'kusama' as 'testnet' }).out).toMatch(/usage: bash scripts\/release\/status-publish\.sh testnet\|mainnet <signed-status\.json>/);
    expect(publish(join(TMP, 'nope.json')).out).toMatch(/FAIL status-publish: .*nope\.json does not exist/);
    expect(publish(files.s7!, { env: { CLOUDFLARE_ACCOUNT_ID: '' } }).out).toMatch(/FAIL status-publish: CLOUDFLARE_ACCOUNT_ID is not set/);
    const id = publish(files.s7!, { kvId: 'FILL_TESTNET_STATUS_KV_ID' });
    expect(id.out).toMatch(/FAIL status-publish: wrangler\.jsonc env\.testnet has no STATUS KV namespace id/);
    expect(id.calls).toEqual([]);
    const main = publish(files.s7!, { target: 'mainnet', mainKvId: 'FILL_MAINNET_STATUS_KV_ID' });
    expect(main.out).toMatch(/FAIL status-publish: wrangler\.jsonc env\.mainnet has no STATUS KV namespace id \(32 hex characters; found 'FILL_MAINNET_STATUS_KV_ID'\)/);
    expect(main.calls).toEqual([]);
  });
  test('a pause that is not a whole number of seconds (STATUS_PUBLISH_RETRY_SLEEP, STATUS_PUBLISH_FINAL_AFTER) is refused before anything runs, so a run never stops halfway after the write', () => {
    for (const [name, value] of [['STATUS_PUBLISH_RETRY_SLEEP', 'abc'], ['STATUS_PUBLISH_RETRY_SLEEP', '1.5'], ['STATUS_PUBLISH_RETRY_SLEEP', '-1'], ['STATUS_PUBLISH_RETRY_SLEEP', '10s'], ['STATUS_PUBLISH_FINAL_AFTER', 'abc'], ['STATUS_PUBLISH_FINAL_AFTER', '-5']] as const) {
      const r = publish(files.s7!, { kv: files.s6!, env: { [name]: value } });
      expect(r.code, `${name}=${value}: ${r.out}`).toBe(1);
      expect(r.out).toMatch(new RegExp(`FAIL status-publish: ${name} must be a whole number of seconds`));
      expect(r.calls, `${name}=${value}`).toEqual([]);
      expect(r.kv).toBe(body(files.s6!));
    }
  });
  test('a testnet file sent to mainnet is refused by the app rules (mainnet keys are not issued yet)', () => {
    const r = publish(files.s7!, { target: 'mainnet' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/status public keys for polkadex are empty|different network/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
});

// Variables bash itself adds to the environment of the script it runs (the fake wrangler is a bash script).
const BASH_OWN = ['PWD', 'SHLVL', '_', 'OLDPWD'];
const envNames = (lines: string[]) => lines.slice(2).filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.slice(0, l.indexOf('='))).filter((k) => !BASH_OWN.includes(k)).sort();
const envValue = (lines: string[], k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);

describe('status-publish.sh: nothing wrangler reads besides its command line comes from outside the release (review S3 H1)', () => {
  test('every wrangler call has --config naming the committed wrangler.jsonc and an environment built from nothing', () => {
    const r = publish(files.s7!, { kv: files.s6!, env: { npm_config_registry: 'http://127.0.0.1:9/', SOME_OTHER: 'x' } });
    expect(r.code, r.out).toBe(0);
    expect(r.wenv.length).toBeGreaterThanOrEqual(3);
    for (const w of r.wenv) {
      expect(w[0]).toMatch(/^ARGS --no-install wrangler kv key (get|put) status\.json .*--binding STATUS --env testnet --remote --config \S+\/wrangler\.jsonc$/);
      expect(w[0]!.endsWith(` --config ${w[1]!.slice(4)}/wrangler.jsonc`)).toBe(true);
      expect(envNames(w)).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_BASE_URL', 'CLOUDFLARE_API_TOKEN', 'HOME', 'PATH', 'WRANGLER_SEND_METRICS']);
      expect(envValue(w, 'CLOUDFLARE_API_BASE_URL')).toBe('https://api.cloudflare.com/client/v4');
      expect(envValue(w, 'CLOUDFLARE_API_TOKEN')).toBe(T_STATUS);
    }
  });
  test('git-ignored files wrangler would read are refused by name before any wrangler call', () => {
    const r = publish(files.s7!, { kv: files.s6!, plant: ['.env', '.env.testnet', '.dev.vars', 'wrangler.toml', '.wrangler/deploy/config.json'] });
    expect(r.code).toBe(1);
    for (const f of ['.env', '.env.testnet', '.dev.vars', 'wrangler.toml', '.wrangler/deploy']) expect(r.out).toContain(`FAIL status-publish: ${f} is present`);
    expect(r.wrangler).toEqual([]);
    expect(r.kv).toBe(body(files.s6!));
  });
  test.each([
    ['.env.testnet', /FAIL status-publish: \.env\.testnet is present\. wrangler reads \.env files/],
    ['.wrangler/deploy/config.json', /FAIL status-publish: \.wrangler\/deploy is present\. It redirects wrangler/],
  ])('%s written after the first KV read stops the write: the check runs before every wrangler call', (f, re) => {
    const r = publish(files.s7!, { kv: files.s6!, plantAfterFirst: f });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
    expect(r.kv).toBe(body(files.s6!));
  });
  test('CLOUDFLARE_*, CF_* and WRANGLER_* variables other than CLOUDFLARE_ACCOUNT_ID are refused by name, before any wrangler call', () => {
    const r = publish(files.s7!, { kv: files.s6!, env: { CLOUDFLARE_API_BASE_URL: 'http://127.0.0.1:9', WRANGLER_HOME: '/tmp/x', CF_API_BASE_URL: 'x' } });
    expect(r.code).toBe(1);
    for (const v of ['CLOUDFLARE_API_BASE_URL', 'WRANGLER_HOME', 'CF_API_BASE_URL']) expect(r.out).toContain(`FAIL status-publish: ${v} is set in the environment`);
    expect(r.wrangler).toEqual([]);
  });
});

describe('status-publish.sh: two publishers at once (review S3 M4)', () => {
  // wrangler calls in a normal run: 1 get (floor), 2 get (again after PUBLISH), 3 put, 4 get (read back), 5 get (after the site check).
  test('KV changed between the first read and PUBLISH (another holder published 8 meanwhile): FAIL, nothing written', () => {
    const r = publish(files.s7!, { kv: files.s6!, kvAtCall: { 2: files.s8! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the value in KV changed after it was read \(another publish\?\)\. Nothing was written\. Only one person publishes at a time/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
    expect(r.kv).toBe(body(files.s8!));
  });
  test('the first publish: KV was empty when read and holds a file at PUBLISH: FAIL, nothing written', () => {
    const r = publish(files.s7!, { env: { FIRST_PUBLISH: '1' }, kvAtCall: { 2: files.s8! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the value in KV changed after it was read/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
  test('another holder writes a lower sequence after this write: the final KV read fails loudly, so both cannot succeed', () => {
    const r = publish(files.s8!, { kv: files.s6!, kvAtCall: { 5: files.s7! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/OK   status-publish: KV now holds this file/);
    expect(r.out).toMatch(/FAIL status-publish: KV no longer holds the file this run wrote: someone published after it/);
    expect(r.wrangler.filter((a) => a.includes('kv key get'))).toHaveLength(4);
  });
  test('another holder writes between the write and the read back: FAIL', () => {
    const r = publish(files.s8!, { kv: files.s6!, kvAtCall: { 4: files.s7! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the KV value read back is not the file just written.*another publisher/);
  });
  test('the last KV read is never sooner than a minute after the write, even when the site serves the file at once (review S3 M4 residual)', () => {
    const r = publish(files.s7!, { kv: files.s6! });
    expect(r.code, r.out).toBe(0);
    const put = r.calls.findIndex((l) => l.startsWith('npx|') && l.includes('kv key put'));
    const last = r.calls.map((l, i) => (l.startsWith('npx|') && l.includes('kv key get') ? i : -1)).filter((i) => i >= 0).at(-1)!;
    const waits = r.calls.slice(put, last).filter((l) => l.startsWith('sleep|')).map((l) => Number(l.split('|')[1]));
    expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(55);
    expect(r.calls.at(-1)).not.toMatch(/^sleep\|/);
    // STATUS_PUBLISH_FINAL_AFTER sets that minimum; already past it, nothing more is waited.
    const now = publish(files.s7!, { kv: files.s6!, env: { STATUS_PUBLISH_FINAL_AFTER: '0' } });
    expect(now.code, now.out).toBe(0);
    expect(now.calls.filter((l) => l.startsWith('sleep|'))).toEqual([]);
  });
  test('a normal run reads KV again after PUBLISH and once more at the end', () => {
    const r = publish(files.s7!, { kv: files.s6! });
    expect(r.code, r.out).toBe(0);
    expect(r.wrangler.map((a) => a.split(' ').slice(2, 5).join(' '))).toEqual(['kv key get', 'kv key get', 'kv key put', 'kv key get', 'kv key get']);
    expect(r.out).toMatch(/OK   status-publish: KV still holds this file after the site check/);
  });
});

// Incident 2026-11-28, the first publish to the empty testnet namespace: the write landed (the site served the
// file within minutes) but the read right after it did not see it yet, and the run stopped before recording it.
// wrangler calls: 1 get (floor), 2 get (after PUBLISH), 3 put, 4.. read back, then the final get.
describe('status-publish.sh: the read back waits out KV read caching, and still stops at once on another writer', () => {
  const HIST = '.deploy/history/testnet-status.json';
  const gets = (r: { wrangler: string[] }) => r.wrangler.filter((a) => a.includes('kv key get')).length;
  const sleepsAfterPut = (r: { calls: string[] }) => r.calls.slice(r.calls.findIndex((l) => l.includes('kv key put'))).filter((l) => l.startsWith('sleep|'));
  const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
  test('first publish: "not found" for 3 reads after the write, then the file: it succeeds and records the file and the log line', () => {
    const r = publish(files.s7!, { env: { FIRST_PUBLISH: '1' }, staleReads: 3 });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   status-publish: KV now holds this file \(sequence 7\)/);
    expect(gets(r)).toBe(2 + 4 + 1);
    expect(readFileSync(join(r.repo, HIST), 'utf8')).toBe(body(files.s7!));
    const log = readFileSync(join(r.repo, '.deploy/history/testnet-status.log'), 'utf8').trim().split('\n');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ 7 ${sha(files.s7!)}$`));
  });
  test('the value from before the write for 3 reads, then the file: it succeeds and records the file', () => {
    const r = publish(files.s7!, { kv: files.s6!, staleReads: 3 });
    expect(r.code, r.out).toBe(0);
    expect(gets(r)).toBe(2 + 4 + 1);
    expect(readFileSync(join(r.repo, HIST), 'utf8')).toBe(body(files.s7!));
    expect(r.out).toMatch(/OK   status-publish: KV still holds this file after the site check/);
  });
  test('a third value (neither this file nor the one from before), even after stale reads: FAIL at once, nothing recorded', () => {
    const r = publish(files.s8!, { kv: files.s6!, staleReads: 2, kvAtCall: { 6: files.s7! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the KV value read back is not the file just written: another publisher may have written at the same moment/);
    expect(gets(r)).toBe(2 + 3);
    expect(sleepsAfterPut(r)).toHaveLength(2);
    expect(existsSync(join(r.repo, HIST))).toBe(false);
    expect(existsSync(join(r.repo, '.deploy/history/testnet-status.log'))).toBe(false);
  });
  test('a third value on the first read back (no stale read at all): FAIL at once, no retry, nothing recorded', () => {
    const r = publish(files.s8!, { kv: files.s6!, kvAtCall: { 4: files.s7! } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the KV value read back is not the file just written: another publisher may have written at the same moment/);
    expect(gets(r)).toBe(2 + 1);
    expect(sleepsAfterPut(r)).toHaveLength(0);
    expect(r.out).not.toMatch(/reading again/);
    expect(existsSync(join(r.repo, HIST))).toBe(false);
  });
  test('"not found" after the write when KV held a file before it is not a stale read: FAIL at once, no retry, nothing recorded', () => {
    const r = publish(files.s7!, { kv: files.s6!, fake: ['kv-gone-after-put'] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the KV value read back is not the file just written: KV answered "not found" although it held a status file before the write/);
    expect(gets(r)).toBe(2 + 1);
    expect(sleepsAfterPut(r)).toHaveLength(0);
    expect(existsSync(join(r.repo, HIST))).toBe(false);
  });
  test('never converges: retries for the whole window, then a FAIL that says the write may have landed and not to publish this sequence again; nothing recorded', () => {
    const r = publish(files.s7!, { kv: files.s6!, staleReads: 99 });
    expect(r.code).toBe(1);
    expect(gets(r)).toBe(2 + 8);
    expect(sleepsAfterPut(r)).toHaveLength(7);
    expect(r.out).toMatch(/FAIL status-publish: after the write, KV still answered the value from before it \(or "not found"\)/);
    expect(r.out).toMatch(/The write may have landed and the site may serve it within minutes/);
    expect(r.out).toMatch(/Do not publish sequence 7 again/);
    expect(r.out).toContain('bash scripts/release/verify-live.sh testnet');
    expect(r.out).toContain(sha(files.s7!));
    expect(r.out).not.toMatch(/another publisher/);
    expect(existsSync(join(r.repo, HIST))).toBe(false);
    expect(existsSync(join(r.repo, '.deploy/history/testnet-status.log'))).toBe(false);
  });
  test('a run that succeeds ends with the sha256 it verified in KV, and how to compare it with the live file', () => {
    const last = (r: { stdout: string }) => r.stdout.trim().split('\n').at(-1);
    const line = new RegExp(`^OK   status-publish: sha256 ${sha(files.s7!)} verified in KV \\(sequence 7\\)\\. Compare it with the live file: curl -fsS https://swap-testnet\\.polkadex\\.ee/status\\.json \\| shasum -a 256$`);
    for (const o of [{ kv: files.s6! }, { kv: files.s6!, staleReads: 3 }, { env: { FIRST_PUBLISH: '1' }, staleReads: 2 }, { env: { FIRST_PUBLISH: '1' }, live: files.s5! }] as Run[]) {
      const r = publish(files.s7!, o);
      expect(r.code, r.out).toBe(0);
      expect(last(r), r.out).toMatch(line);
    }
  });
  test('the read back fails with 401: FAIL as a read failure at once, with wrangler\'s message; nothing recorded', () => {
    const r = publish(files.s7!, { kv: files.s6!, fake: ['kv-get-fails-after-put'] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/- 401: Unauthorized/);
    expect(r.out).toMatch(/FAIL status-publish: could not read KV back after the write \(wrangler's message above\)/);
    expect(gets(r)).toBe(2 + 1);
    expect(sleepsAfterPut(r)).toHaveLength(0);
    expect(existsSync(join(r.repo, HIST))).toBe(false);
  });
});

describe('docs/RELEASE.md section 7: one publisher at a time (review S3 M4)', () => {
  test('says two holders must not publish at once, and what the script does when they do', () => {
    const d = readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
    const s = d.slice(d.indexOf('## 7. '), d.indexOf('## 8. '));
    expect(s).toMatch(/One person publishes at a time/);
    expect(s).toMatch(/no compare-and-set/);
  });
});

describe('status-publish.sh: review S3 lows', () => {
  test('L3: an empty namespace (404) names the namespace id and the account, since a wrong one also answers 404', () => {
    const r = publish(files.s7!);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL status-publish: the STATUS KV namespace holds no status file\. A wrong namespace id or account id also answers 404: check that namespace 0123456789abcdef0123456789abcdef is in account acc123 in the dashboard first/);
  });
  test('L6: the live build is another commit than this checkout: a WARN that the file was checked with this checkout\'s rules, naming both', () => {
    const r = publish(files.s7!, { kv: files.s6!, git: true, liveCommit: 'abcdef012345' });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/WARN status-publish: the site runs commit abcdef012345, this checkout is [0-9a-f]{12}\. The file was checked with this checkout's rules \(file format, message keys, minCommit\)/);
    // Review of #143: a live build from before DECISIONS 262 cannot read a file without expiresAt, so the WARN says so.
    // Second review of #143: that minCommit rule applies only to a file that has one.
    expect(r.out).toContain('A live build from before DECISIONS 262 cannot read a file without expiresAt, and one from before DECISIONS 263 also turns new operations off unless its commit starts with the file\'s minCommit, when the file has one.');
    const same = publish(files.s7!, { kv: files.s6!, git: true, liveCommit: 'HEAD' });
    expect(same.code, same.out).toBe(0);
    expect(same.out).not.toMatch(/WARN status-publish: the site runs/);
    expect(same.out).toMatch(/the site runs this checkout's commit [0-9a-f]{12}/);
    const none = publish(files.s7!, { kv: files.s6! });
    expect(none.out).toMatch(/WARN status-publish: could not read https:\/\/swap-testnet\.polkadex\.ee\/version\.json/);
  });
  // DECISIONS 263: the app ignores minCommit, so a mismatch no longer stops a publish. Only a build from before that
  // decision still enforces it, so the script warns (REL-18) and publishes.
  test('REL-18: a minCommit the live build does not match is published with a warning, as only a build from before DECISIONS 263 enforces it, and a matching one passes without it', () => {
    const bad = publish(files.min7!, { kv: files.s6!, git: true, liveCommit: '999999999999' });
    expect(bad.code, bad.out).toBe(0);
    expect(bad.out).toContain('WARN status-publish: the file sets minCommit abcdef012345 and the site runs commit 999999999999. This app ignores minCommit (DECISIONS 263), but a build from before that decision would show "update required" to everyone.');
    expect(bad.kv).toBe(body(files.min7!));
    const match = publish(files.min7!, { kv: files.s6!, git: true, liveCommit: 'abcdef012345' });
    expect(match.code, match.out).toBe(0);
    expect(match.out).not.toContain('WARN status-publish: the file sets minCommit');
    const unread = publish(files.min7!, { kv: files.s6! });
    expect(unread.code, unread.out).toBe(0);
    expect(unread.out).toContain('WARN status-publish: the file sets minCommit abcdef012345 and the site runs commit unknown.');
  });
  test('review S5 M2: the warning keeps the rule of the builds before DECISIONS 263 (the live commit starts with minCommit), a full SHA and a suffix included, and every file is published', () => {
    expect(MIN_CASES.find(([n]) => n === 'minFull')![1]).toHaveLength(40);
    const warned: string[] = [];
    for (const [name, min] of MIN_CASES) {
      const r = publish(files[name]!, { kv: files.s6!, git: true, liveCommit: LIVE_12 });
      expect(r.code, `${name}\n${r.out}`).toBe(0);
      expect(r.out).toContain(`minCommit: ${min}`);
      if (r.out.includes(`WARN status-publish: the file sets minCommit ${min} and the site runs commit ${LIVE_12}.`)) warned.push(name);
    }
    expect(warned).toEqual(['minFull', 'minSuffix', 'minOther']);
  });
  test('review S5 M2: a file with no minCommit says so, so a skipped check is never silent', () => {
    const r = publish(files.s7!, { kv: files.s6!, git: true, liveCommit: LIVE_12 });
    expect(r.code, r.out).toBe(0); expect(r.out).toContain('minCommit: none');
  });
  test('L8: a commented-out STATUS binding above the real one is skipped, as wrangler (JSONC) skips it', () => {
    const other = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const r = publish(files.s7!, { kv: files.s6!, wranglerText: (t) => t.replace('      "kv_namespaces": [{ "binding": "STATUS", "id": "0123456789abcdef0123456789abcdef" }]', `      // "kv_namespaces": [{ "binding": "STATUS", "id": "${other}" }],\n      "kv_namespaces": [{ "binding": "STATUS", "id": "0123456789abcdef0123456789abcdef" }]`) });
    expect(r.out).toMatch(/STATUS KV namespace: 0123456789abcdef0123456789abcdef/);
    expect(r.out).not.toContain(other);
  });
});

// DECISIONS 262: the files signed before the change carry expiresAt, the one in the testnet's KV among them.
// status-publish.sh takes them long after that time, and reads the sequence floor from one in KV.
describe('status-publish.sh across the change: files signed before it still carry expiresAt', () => {
  const legacy: string[] = [];
  beforeAll(() => {
    const now = Math.floor(Date.now() / 1000), pems = ['a', 'b'].map((k) => readFileSync(join(TMP, `${k}.pem`), 'utf8'));
    for (const seq of [1, 2]) {
      legacy[seq] = join(TMP, `legacy${seq}.json`);
      writeFileSync(legacy[seq]!, statusFileText(legacyStatusFile(legacyBody({ seq, issuedAt: now - 8 * 86_400, expiresAt: now - 86_400 }), pems)));
    }
  });
  test('KV holds a file signed before the change: one signed before it with a higher sequence is published, and so is a new one', () => {
    const r = publish(legacy[2]!, { kv: legacy[1]! });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/sequence 1 in KV, publishing 2/);
    expect(r.kv).toBe(body(legacy[2]!));
    const s = publish(files.s5!, { kv: legacy[2]! });
    expect(s.code, s.out).toBe(0);
    expect(s.kv).toBe(body(files.s5!));
  });
  test('the floor is read from a file signed before the change: a lower sequence is refused and KV is not written', () => {
    const r = publish(legacy[1]!, { kv: legacy[2]! });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/is not higher than the last published 2/);
    expect(r.wrangler.some((a) => a.includes('kv key put'))).toBe(false);
  });
});

// DECISIONS 264: the app refuses a file below the release minSeq as a rollback, so the script refuses it by name, with
// this checkout's value, before the token is asked for and before KV is read or written.
describe('status-publish.sh: the release minSeq', () => {
  test('a file below this checkout\'s minSeq is refused by name, and nothing is read or written', () => {
    const r = publish(files.s7!, { kv: files.s6!, minSeq: 8 });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('its sequence 7 is below minSeq 8 for polkadex-testnet in this checkout (src/config/networks.ts, DECISIONS 264): the app refuses it as a rollback');
    expect(r.out).toMatch(/FAIL status-publish: the app would not accept/);
    expect(r.wrangler).toEqual([]);
    expect(r.kv).toBe(body(files.s6!));
  });
  test('a file at this checkout\'s minSeq is published', () => {
    const r = publish(files.s8!, { kv: files.s7!, minSeq: 8 });
    expect(r.code, r.out).toBe(0);
    expect(r.kv).toBe(body(files.s8!));
  });
});
