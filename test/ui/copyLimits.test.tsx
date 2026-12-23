// @vitest-environment happy-dom
// Copy states limits from config, never a hard-coded number (M9 review L1):
// the sell's price change limit, the delivery window and the protection maximum.
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { tKey } from '../../src/copy/en.ts';
import { percentText } from '../../src/features/swap/format.ts';
import { moveSetup } from '../helpers/moveSetup.ts';

afterEach(() => cleanup());
const answer = (q: string) => screen.getByText(q).closest('details')!.querySelector('p')!.textContent!;

test('Help reads the delivery window and the protection maximum from the network config', () => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, timeoutSeconds: 7200 }, limits: { ...TESTNET.limits, protectionMaxBps: 300 } };
  render(<HelpPage net={net} />);
  expect(answer('How long do things take?')).toMatch(/delivery window of 2 hours/);
  expect(answer('Transfer expired: how to recover')).toMatch(/delivery window of 2 hours/);
  expect(answer('What is price protection?')).toMatch(/The limit can be at most 3%/);
  const text = document.body.textContent!;
  expect(text).not.toMatch(/24 hours|[Aa]t most 5%|\{/);
});

test('without a bridge or a network, Help names no number it does not have', () => {
  render(<HelpPage net={{ ...TESTNET, bridge: null }} />);
  expect(answer('How long do things take?')).toBe('A swap or a pool change is usually done within a minute or two, and the screen shows each step.');
  expect(document.body.textContent).not.toMatch(/hours|\{/);
  cleanup(); render(<HelpPage />);
  expect(document.body.textContent).not.toMatch(/\{/);
});

test('the sell refusal for a large price change names the configured limit', async () => {
  const f = moveSetup({ sell: true }); f.deps.net = { ...f.deps.net, limits: { ...f.deps.net.limits, impactWarnBps: 1 } };
  await f.c.review();
  const s = f.c.getSnapshot();
  expect(s).toMatchObject({ error: 'move.sellImpact', errorVars: { percent: percentText(1) } });
  expect(tKey(s.error!, s.errorVars!)).toContain('0.01% or more'); expect(tKey(s.error!, s.errorVars!)).not.toMatch(/5%|\{/);
  f.c.stop();
});

test('an unmarked token says it was not checked, not that the token cannot be checked (M9 review L5)', () => {
  expect(tKey('move.blockList.notChecked')).toBe('Not checked for this token');
});
