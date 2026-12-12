// Issue 98. Run only after both opt-in Playwright suites have succeeded.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'release-inventory';
const commit = process.env.GITHUB_SHA;
const report = JSON.parse(readFileSync('screen-results.json', 'utf8'));
const fail = message => { throw new Error('Screen inventory: ' + message); };
if (!/^[a-f0-9]{40}$/.test(commit ?? '')) fail('missing checkout SHA');
const { expected, unexpected, skipped, flaky } = report.stats;
if (expected !== 45 || skipped !== 7 || unexpected || flaky) fail('expected 45 passes and 7 classified skips');

const pending = [];
let passed = 0;
function visit(suite) {
  for (const spec of suite.specs) {
    for (const test of spec.tests) {
      const status = test.results.at(-1)?.status;
      if (status === 'passed') { passed++; continue; }
      if (status !== 'skipped') fail('unfinished or failed case');
      const sprint = spec.file.match(/(?:^|\/)sprint([45])-screens\.spec\.ts$/)?.[1];
      const screen = spec.title.match(/^(\d+) /)?.[1];
      pending.push({ id: sprint + '/' + screen, title: spec.title });
    }
  }
  for (const group of suite.suites ?? []) visit(group);
}
report.suites.forEach(visit);
if (passed !== expected) fail('inconsistent test results');
const required = ['4/7', '4/8', '4/10', '4/29', '5/11', '5/14', '5/15'];
if (pending.map(row => row.id).sort().join() !== required.sort().join()) fail('unexpected skipped cases');

const states = JSON.parse(readFileSync(new URL('./release-screens.json', import.meta.url), 'utf8'));
const names = [
  ...states.details,
  ...states.sprint4.flatMap(id => [id + '.png', id + '-phone.png']),
  ...states.sprint5.flatMap(id => [320, 1280].flatMap(width => [
    id + '-' + width + '.png', id + '-' + width + '-full.png',
  ])),
];
const files = new Set(readdirSync(dir).filter(file => file.endsWith('.png')));
const images = names.sort().map(file => {
  if (!files.delete(file)) fail('missing ' + file);
  const bytes = readFileSync(join(dir, file));
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || bytes.toString('ascii', 12, 16) !== 'IHDR' || !bytes.includes('IDAT')
    || bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082') fail('incomplete PNG ' + file);
  return { file, sha256: createHash('sha256').update(bytes).digest('hex') };
});
if (files.size) fail('unexpected images ' + [...files].join(', '));
const inventory = { commit, passed: expected, pending, images };
writeFileSync(join(dir, 'index.json'), JSON.stringify(inventory, null, 2) + '\n');
console.log(commit, expected, 'passed,', images.length, 'images. Still needed on a live or staged route:');
for (const row of pending) console.log(row.id, row.title);
