// Offline arithmetic only. No provider queries, purchases or route changes.
import { readFileSync } from 'node:fs';
import { assessBandwidth } from './lib/bandwidth.ts';

try {
  const raw = readFileSync(0, 'utf8');
  const input = JSON.parse(raw);
  const report = assessBandwidth(input);
  // The validated fields use plain ASCII with no spaces, and the only
  // JSON number is the literal 0. A round trip detects duplicate names
  // and a nonzero exponent that JSON.parse would silently round to zero.
  if (raw.replace(/\s/g, '') !== JSON.stringify(input)) throw new Error('Use unique fields, plain strings and literal zero.');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.some(row => !row.covered)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON input.' : String(error));
  process.exitCode = 2;
}
