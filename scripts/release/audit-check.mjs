// The blocking dependency audit: fails on any high or critical advisory except
// the dated, reasoned entries in audit-exceptions.json at the repo root.
//
//   node scripts/release/audit-check.mjs      (npm run audit)
//
// Rules:
//   - Production dependencies (npm audit --omit=dev): any high or critical
//     fails, always, with no exception possible.
//   - Everything else: a high or critical fails unless an exception names its
//     advisory id and package. An exception needs a reason, scope "dev only",
//     and an expiry date no more than 30 days ahead.
//   - An expired exception fails. An exception matching no finding fails
//     ("remove the stale exception"), so a patched release forces cleanup.
//   - An exception whose advisory appears in production dependencies is refused.
// Test seams (environment): AUDIT_NPM, AUDIT_EXCEPTIONS, AUDIT_TODAY.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = process.env.AUDIT_EXCEPTIONS ?? fileURLToPath(new URL('../../audit-exceptions.json', import.meta.url));
const NPM = process.env.AUDIT_NPM ?? 'npm';
const TODAY = process.env.AUDIT_TODAY ?? new Date().toISOString().slice(0, 10);
const MAX_DAYS = 30;
const SERIOUS = new Set(['high', 'critical']);
const NAME = 'audit-exceptions.json';

const problems = [];
const fail = (msg) => problems.push(msg);
const dayNumber = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / 86400000);
const realDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Every high or critical root advisory in an `npm audit --json` report: Map "id|package" -> finding. */
function findings(args) {
  const r = spawnSync(NPM, ['audit', ...args, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let j;
  try { j = JSON.parse(r.stdout); } catch { j = null; }
  if (!j || typeof j !== 'object' || j.error || typeof j.vulnerabilities !== 'object' || j.vulnerabilities === null) {
    const why = j?.error?.summary ?? (r.error ? String(r.error.message) : 'no readable report');
    console.error(`ERROR: npm audit ${args.join(' ')} gave no usable report (${why}). Failing closed.`);
    process.exit(1);
  }
  const out = new Map();
  for (const v of Object.values(j.vulnerabilities)) {
    for (const via of v.via ?? []) {
      if (typeof via !== 'object' || !SERIOUS.has(via.severity)) continue;
      const id = String(via.url ?? '').split('/').pop();
      out.set(`${id}|${via.name}`, { id, package: via.name, severity: via.severity, title: via.title, range: via.range });
    }
  }
  return out;
}

function loadExceptions() {
  if (!existsSync(FILE)) return [];
  let list;
  try { list = JSON.parse(readFileSync(FILE, 'utf8')); } catch { list = null; }
  if (!Array.isArray(list)) { fail(`${NAME} must be a JSON array of exceptions`); return []; }
  const seen = new Set();
  const ok = [];
  list.forEach((e, i) => {
    const at = `${NAME} entry ${i + 1}`;
    const bad = [];
    if (typeof e !== 'object' || e === null) { fail(`${at}: not an object`); return; }
    if (typeof e.id !== 'string' || !/^GHSA(-[2-9cfghjmpqrvwx]{4}){3}$/.test(e.id)) bad.push('id must be a GHSA advisory id');
    if (typeof e.package !== 'string' || e.package === '') bad.push('package is required');
    if (typeof e.reason !== 'string' || e.reason.trim() === '') bad.push('reason is required');
    if (e.scope !== 'dev only') bad.push('scope must be exactly "dev only"');
    if (!realDate(e.expires)) bad.push('expires must be a real date, YYYY-MM-DD');
    else if (dayNumber(e.expires) - dayNumber(TODAY) > MAX_DAYS) bad.push(`expires ${e.expires} is more than ${MAX_DAYS} days ahead`);
    if (bad.length) { fail(`${at} (${e.id ?? '?'}): ${bad.join('; ')}`); return; }
    const key = `${e.id}|${e.package}`;
    if (seen.has(key)) { fail(`${at}: ${e.id} listed twice`); return; }
    seen.add(key);
    ok.push(e);
  });
  return ok;
}

const exceptions = loadExceptions();
const all = findings([]);
const prod = findings(['--omit=dev']);

for (const f of prod.values()) {
  fail(`PRODUCTION ${f.severity} ${f.id} in ${f.package} (${f.title}): never excepted, fix or remove the dependency`);
}

const used = new Set();
for (const e of exceptions) {
  const key = `${e.id}|${e.package}`;
  const f = all.get(key);
  if (!f) { fail(`${NAME}: ${e.id} (${e.package}) matches no current finding: remove the stale exception`); continue; }
  used.add(key);
  if ([...prod.values()].some((p) => p.id === e.id)) {
    fail(`${NAME}: ${e.id} (${e.package}) appears in production dependencies; "dev only" is not true, exception refused`);
  } else if (e.expires < TODAY) {
    fail(`${NAME}: ${e.id} (${e.package}) expired on ${e.expires}: fix it or renew with the CTO (max ${MAX_DAYS} days)`);
  } else {
    console.log(`EXCEPTED ${e.id} ${f.severity} in ${e.package} (${f.title}); dev only; expires ${e.expires}; reason: ${e.reason}`);
  }
}
for (const [key, f] of all) {
  if (used.has(key) || prod.has(key)) continue;
  fail(`${f.severity} ${f.id} in ${f.package} (${f.title}, ${f.range}): no exception in ${NAME}`);
}

if (problems.length) {
  for (const p of problems) console.error(`FAIL ${p}`);
  console.error(`audit: ${problems.length} problem(s). See docs/QUALITY.md, "Dependency audit exceptions".`);
  process.exit(1);
}
console.log(`audit: no unexcepted high or critical advisories (${exceptions.length} exception(s) in force)`);
