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
//   - An expired exception fails, and only the expiry forces a review: a
//     patched release does not by itself fail anything, the finding stays
//     until we upgrade. An exception matching no finding fails ("remove the
//     stale exception").
//   - An exception whose advisory appears in production dependencies is refused.
//   - Fail closed: AUDIT_TODAY must be a real date, the report must be
//     auditReportVersion 2, any severity other than info, low or moderate is
//     serious, and a report whose own totals or package ratings say "high" yet
//     yields no advisory is refused. npm is called with explicit flags so
//     NODE_ENV, npm_config_omit or npm_config_offline cannot blind the run.
// Test seams (environment): AUDIT_NPM, AUDIT_EXCEPTIONS, AUDIT_TODAY. Each one
// that is set is named on the first lines of the output.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = process.env.AUDIT_EXCEPTIONS ?? fileURLToPath(new URL('../../audit-exceptions.json', import.meta.url));
const NPM = process.env.AUDIT_NPM ?? 'npm';
const TODAY = process.env.AUDIT_TODAY ?? new Date().toISOString().slice(0, 10);
const MAX_DAYS = 30;
const NOT_SERIOUS = new Set(['info', 'low', 'moderate']);
/** @param {string} sev */
const serious = (sev) => !NOT_SERIOUS.has(sev);
const NAME = 'audit-exceptions.json';

/** @type {string[]} */
const problems = [];
/** @param {string} msg */
const fail = (msg) => problems.push(msg);
for (const seam of ['AUDIT_NPM', 'AUDIT_EXCEPTIONS', 'AUDIT_TODAY']) {
  if (process.env[seam] !== undefined) console.error(`WARNING: test seam ${seam} is set (${JSON.stringify(process.env[seam])}); this is not a normal audit run`);
}
/** @param {string} s */
const dayNumber = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / 86400000);
/** @param {unknown} s @returns {s is string} */
const realDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

if (!realDate(TODAY)) {
  console.error(`ERROR: AUDIT_TODAY is ${JSON.stringify(TODAY)}, not a real YYYY-MM-DD date. Failing closed: an unreadable date would switch off the expiry check.`);
  process.exit(1);
}

/**
 * Every high or critical root advisory in an `npm audit --json` report: Map "id|package" -> finding.
 * @typedef {{ id: string, package: string, severity: string, title: string, range: string }} Finding
 * @param {string} label @param {string[]} args @param {{ needDev: boolean }} opts
 * @returns {Map<string, Finding>}
 */
function findings(label, args, { needDev }) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  const r = spawnSync(NPM, ['audit', ...args, '--offline=false', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env });
  let j;
  try { j = JSON.parse(r.stdout); } catch { j = null; }
  if (!j || typeof j !== 'object' || j.error || typeof j.vulnerabilities !== 'object' || j.vulnerabilities === null) {
    const why = j?.error?.summary || j?.message || (r.error ? String(r.error.message) : '') || 'no readable report';
    console.error(`ERROR: npm audit ${args.join(' ')} gave no usable report (${why}). Failing closed.`);
    process.exit(1);
  }
  if (j.auditReportVersion !== 2) {
    console.error(`ERROR: npm audit ${args.join(' ')} gave auditReportVersion ${JSON.stringify(j.auditReportVersion)}, expected 2. Failing closed: the format changed, review this script.`);
    process.exit(1);
  }
  if (needDev && !(j.metadata?.dependencies?.dev > 0)) {
    console.error(`ERROR: npm audit ${args.join(' ')} counted no dev dependencies (metadata.dependencies.dev is ${JSON.stringify(j.metadata?.dependencies?.dev)}). Failing closed: the full run is blind.`);
    process.exit(1);
  }
  /** @type {Map<string, Finding>} */
  const out = new Map();
  for (const v of Object.values(j.vulnerabilities)) {
    for (const via of v.via ?? []) {
      if (typeof via !== 'object' || via === null || !serious(via.severity)) continue;
      const id = String(via.url ?? '').split('/').pop() ?? '';
      out.set(`${id}|${via.name}`, { id, package: via.name, severity: via.severity ?? 'unknown', title: via.title, range: via.range });
    }
  }
  crossCheck(label, j, out);
  return out;
}

/**
 * The report's own totals and package ratings must agree with the advisories we extracted.
 * @param {string} label @param {any} j @param {Map<string, Finding>} roots
 */
function crossCheck(label, j, roots) {
  const meta = j.metadata?.vulnerabilities ?? {};
  const counted = Number(meta.high ?? 0) + Number(meta.critical ?? 0);
  if (counted > 0 && roots.size === 0) {
    fail(`${label}: metadata counts ${counted} high or critical package(s) but no root advisory was found in the report; the report format is not understood`);
  }
  /** @param {string} name @param {Set<string>} seen @returns {boolean} */
  const reaches = (name, seen) => {
    if (seen.has(name)) return false;
    seen.add(name);
    const v = j.vulnerabilities[name];
    if (!v) return false;
    return (v.via ?? []).some((/** @type {any} */ x) => (typeof x === 'object' && x !== null ? serious(x.severity) : reaches(String(x), seen)));
  };
  for (const [name, v] of Object.entries(j.vulnerabilities)) {
    if (serious(v.severity) && !reaches(name, new Set())) {
      fail(`${label}: package ${name} is rated ${v.severity} but no advisory was found behind it; the report format is not understood`);
    }
  }
}

/**
 * @typedef {{ id: string, package: string, reason: string, scope: string, expires: string }} Exception
 * @returns {Exception[]}
 */
function loadExceptions() {
  if (!existsSync(FILE)) return [];
  let list;
  try { list = JSON.parse(readFileSync(FILE, 'utf8')); } catch { list = null; }
  if (!Array.isArray(list)) { fail(`${NAME} must be a JSON array of exceptions`); return []; }
  const seen = new Set();
  /** @type {Exception[]} */
  const ok = [];
  list.forEach((/** @type {any} */ e, /** @type {number} */ i) => {
    const at = `${NAME} entry ${i + 1}`;
    /** @type {string[]} */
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
const all = findings('full audit', ['--include=dev'], { needDev: true });
const prod = findings('production audit', ['--omit=dev'], { needDev: false });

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
