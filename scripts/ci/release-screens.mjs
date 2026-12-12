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
function visit(suite) {
  for (const spec of suite.specs) {
    for (const test of spec.tests) {
      if (test.results.at(-1)?.status !== 'skipped') continue;
      const sprint = spec.file.match(/(?:^|\/)sprint([45])-screens\.spec\.ts$/)?.[1];
      const screen = spec.title.match(/^(\d+) /)?.[1];
      pending.push({ id: sprint + '/' + screen, title: spec.title });
    }
  }
  for (const group of suite.suites ?? []) visit(group);
}
report.suites.forEach(visit);
const required = ['4/7', '4/8', '4/10', '4/29', '5/11', '5/14', '5/15'];
if (pending.map(row => row.id).sort().join() !== required.sort().join()) fail('unexpected skipped cases');

const images = readdirSync(dir).filter(file => file.endsWith('.png')).sort().map(file => {
  const bytes = readFileSync(join(dir, file));
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') fail('missing PNG signature in ' + file);
  return { file, sha256: createHash('sha256').update(bytes).digest('hex') };
});
if (images.length < 198) fail('incomplete capture set with ' + images.length + ' images');
const inventory = { commit, passed: expected, pending, images };
writeFileSync(join(dir, 'index.json'), JSON.stringify(inventory, null, 2) + '\n');
console.log(commit, expected, 'passed,', images.length, 'images. Still needed on a live or staged route:');
for (const row of pending) console.log(row.id, row.title);
