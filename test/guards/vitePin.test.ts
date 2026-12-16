// #339. Keep the audited Vite 6 line in sync across the build and test tools.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'));

test('the Vite 6 pin includes the 6.4.6 fix and the lock has no second copy', () => {
  const pkg = read('package.json');
  const pin: string = pkg.devDependencies.vite;
  const lock = read('package-lock.json').packages;
  expect(pkg.overrides.vite).toBe(pin);
  expect(lock[''].devDependencies.vite).toBe(pin);
  expect(Object.keys(lock).filter(path => path.endsWith('/vite'))).toEqual(['node_modules/vite']);
  expect(lock['node_modules/vite'].version).toBe(pin);
  expect(pin).toMatch(/^6\.\d+\.\d+$/);
  const [, minor, patch] = pin.split('.').map(Number);
  expect(minor! > 4 || (minor === 4 && patch! >= 6), pin).toBe(true);
});
