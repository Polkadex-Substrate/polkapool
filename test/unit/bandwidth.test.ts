import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { assessBandwidth } from '../../scripts/release/lib/bandwidth.ts';

const sample = () => JSON.parse(readFileSync('docs/release-evidence/bandwidth.example.json', 'utf8'));
const run = (input: string) => spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', 'scripts/release/bandwidth.mjs'], { input, encoding: 'utf8' });

describe('per-sender bridge bandwidth evidence (#245)', () => {
  test('requires every sending chain and token and allows separate paid periods', () => {
    const rows = sample();
    expect(rows.map((r: any) => r.sender)).toEqual(['Polkadex/PDEX', 'Polkadex/USDT', 'Ethereum/PDEX', 'Ethereum/USDT']);
    expect(assessBandwidth(rows).map(r => r.covered)).toEqual([true, true, true, true]);
    expect(assessBandwidth(rows.slice(0, 1).concat(rows.slice(2), rows[1]))).toHaveLength(4);
    expect(() => assessBandwidth(rows.slice(1))).toThrow();
    expect(() => assessBandwidth([...rows, rows[0]])).toThrow();
    expect(() => assessBandwidth([rows[0], rows[0], ...rows.slice(2)])).toThrow();
    expect(() => assessBandwidth([{ ...rows[0], sender: 'Sepolia/PDEX' }, ...rows.slice(1)])).toThrow();
  });
  test('uses whole base units, rounds required fees up and checks each sender separately', () => {
    const rows = sample();
    Object.assign(rows[0], { cost: '9007199254740993', transfers: '2', retainedFee: '4503599627370496' });
    const [short] = assessBandwidth(rows);
    expect(short).toMatchObject({ requiredFee: '4503599627370497', retained: '9007199254740992', margin: '-1', covered: false });
    rows[0].retainedFee = '4503599627370497';
    expect(assessBandwidth(rows)[0]).toMatchObject({ margin: '1', covered: true });
    rows[0].cost = '9007199254740994';
    expect(assessBandwidth(rows)[0]).toMatchObject({ margin: '0', covered: true });
    rows[0].retainedFee = '0';
    expect(assessBandwidth(rows)[0]?.covered).toBe(false);
  });
  test.each([null, {}, [null, null, null, null]])('refuses an incomplete input %#', value => {
    expect(() => assessBandwidth(value)).toThrow();
  });
  test.each([
    ['cost', '0'], ['transfers', '0'], ['transfers', 2], ['retainedFee', '-1'], ['retainedFee', '1.2'],
    ['cost', '10e3'], ['unit', ''], ['unit', null], ['periodDays', '0'], ['periodDays', '30x'],
    ['timeoutSeconds', 3600], ['timeoutSeconds', '0'], ['cost', '1'.repeat(90)], ['sender', null],
  ])('rejects malformed %s %s', (field, value) => {
    const rows = sample();
    rows[0][String(field)] = value;
    expect(() => assessBandwidth(rows)).toThrow();
  });
  test('the offline command returns nonzero for a shortfall or invalid evidence', () => {
    const rows = sample();
    const ok = run(JSON.stringify(rows));
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toEqual(assessBandwidth(rows));
    rows[2].retainedFee = '0';
    const short = run(JSON.stringify(rows));
    expect(short.status).toBe(1);
    expect(JSON.parse(short.stdout)[2].covered).toBe(false);
    expect(run('{').status).toBe(2);
    expect(run('[]').status).toBe(2);
  });
});

test('a hole cannot skip a required sender and unknown fields are refused', () => {
  const rows = sample();
  expect(() => assessBandwidth(new Array(4))).toThrow();
  delete rows[1];
  expect(() => assessBandwidth(rows)).toThrow();
  const extra = sample();
  extra[1].extraFee = '999';
  expect(() => assessBandwidth(extra)).toThrow();
});

test('ambiguous JSON cannot overwrite a cost or round a nonzero timeout to zero', () => {
  const raw = JSON.stringify(sample());
  expect(run(raw.replace('"cost":"101"', '"cost":"700","cost":"101"')).status).toBe(2);
  expect(run(raw.replace('"timeoutSeconds":0', '"timeoutSeconds":1e-400')).status).toBe(2);
  expect(run(JSON.stringify(sample(), null, 2) + '\n').status).toBe(0);
});
