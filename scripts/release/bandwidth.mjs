// Offline arithmetic only. No provider queries, purchases or route changes.
import { readFileSync } from 'node:fs';
import { assessBandwidth } from './lib/bandwidth.ts';

try {
  const report = assessBandwidth(JSON.parse(readFileSync(0, 'utf8')));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.some(row => !row.covered)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON input.' : String(error));
  process.exitCode = 2;
}
