// Used by status-min-seq.sh. Run with: node --experimental-strip-types
// Reads status.minSeq from the real config module of this tree and of each
// reference commit (extracted with git archive into a temporary folder), so
// nothing is parsed by hand. A reference from before DECISIONS 264 has no
// minSeq and counts as 0; a value that is not a safe whole number, 0 or more,
// fails by name, in this tree or in a reference (review L4: NaN < x is false).
// References: every release tag (v[0-9]*) reachable from HEAD, compared with
// the highest value among them (review L1: the nearest tag can be a hotfix
// from an older release), and the merge base with the main branch.
// Argument: the tree to check.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2] ?? '.';
const NETS = 'src/config/networks.ts';
let failed = 0;
const fail = (m: string) => { console.log(`FAIL status-min-seq: ${m}`); failed++; };
const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const shown = (v: unknown) => (typeof v === 'string' ? `'${v}'` : String(v));

type Values = Record<string, number>;
async function minSeqs(dir: string, what: string, label: (id: string, v: unknown) => string): Promise<Values | null> {
  let m: { NETWORKS: Record<string, { status: { minSeq?: unknown } }> };
  try {
    m = await import(pathToFileURL(join(dir, NETS)).href) as typeof m;
  } catch (e) {
    fail(`cannot read ${what} ${NETS} (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`);
    return null;
  }
  const out: Values = {};
  let ok = true;
  for (const [id, net] of Object.entries(m.NETWORKS)) {
    const v = 'minSeq' in net.status ? net.status.minSeq : 0;
    if (!whole(v)) { fail(`${label(id, v)} is not a safe whole number, 0 or more`); ok = false; continue; }
    out[id] = v;
  }
  return ok ? out : null;
}
function git(...args: string[]): string | null {
  try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}
async function at(rev: string, label: string): Promise<Values | null> {
  const dir = mkdtempSync(join(tmpdir(), 'polkapool-minseq-'));
  try {
    execFileSync('sh', ['-c', 'git -C "$1" archive "$2" src | tar -x -C "$3"', 'sh', root, rev, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch {
    rmSync(dir, { recursive: true, force: true });
    fail(`cannot extract src from ${label}`);
    return null;
  }
  try {
    return await minSeqs(dir, `${label}'s`, (id, v) => `${id} status.minSeq ${shown(v)} at ${label}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const here = await minSeqs(root, 'this tree\'s', (id, v) => `${NETS}: ${id} status.minSeq ${shown(v)}`);
const said: string[] = [];
if (here) {
  // The highest value per network among the release tags, and the first tag that holds it. Tags that share a src
  // tree are read once.
  const tags = (git('tag', '--merged', 'HEAD', '--list', 'v[0-9]*') ?? '').split('\n').filter(Boolean);
  const best: Record<string, { v: number; tag: string }> = {};
  const byTree = new Map<string, Values | null>();
  for (const tag of tags) {
    const tree = git('rev-parse', `${tag}^{commit}:src`) ?? tag;
    if (!byTree.has(tree)) byTree.set(tree, await at(tag, `the release tag ${tag}`));
    for (const [id, v] of Object.entries(byTree.get(tree) ?? {})) if (!best[id] || v > best[id].v) best[id] = { v, tag };
  }
  for (const [id, v] of Object.entries(here)) {
    const b = best[id];
    if (b && v < b.v) fail(`${NETS}: ${id} status.minSeq ${v} is below ${b.v} at the release tag ${b.tag}; it never goes down (DECISIONS 264)`);
  }
  if (tags.length) said.push(`the ${tags.length} release tag(s) reachable from HEAD (highest: ${Object.entries(best).map(([id, b]) => `${id} ${b.v} at ${b.tag}`).join(', ')})`);
  for (const main of ['refs/remotes/main/main', 'refs/remotes/origin/main']) {
    if (git('rev-parse', '--verify', '--quiet', main) === null) continue;
    const base = git('merge-base', 'HEAD', main);
    if (base) {
      const label = `the merge base ${base.slice(0, 12)} with ${main}`;
      const then = await at(base, label);
      for (const [id, v] of Object.entries(here)) {
        const was = then?.[id] ?? 0;
        if (v < was) fail(`${NETS}: ${id} status.minSeq ${v} is below ${was} at ${label}; it never goes down (DECISIONS 264)`);
      }
      said.push(label);
    }
    break;
  }
  if (said.length === 0) fail('no release tag and no main branch to compare with (not a git tree, or a clone without tags or a main ref): fetch the history and tags and run again');
}
if (failed) process.exit(1);
console.log(`OK   status-min-seq: ${Object.entries(here ?? {}).map(([id, v]) => `${id} ${v}`).join(', ')}; not below ${said.join(' or ')}`);
