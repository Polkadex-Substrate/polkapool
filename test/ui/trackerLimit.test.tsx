// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { TxProgress } from '../../src/ui/TxProgress.tsx';

afterEach(cleanup);

function renderOverflow(vars: Record<string, string>) {
  render(<TxProgress net={TESTNET} title="Your swap"
    state={{ name: 'failed', failure: { code: 'assetConversion.Overflow' } }}
    retracted={false} supportCode="0x12345678" txHash={null} vars={vars}
    result={null} againLabel="Swap again" onAgain={() => {}} />);
  return Array.from(screen.getByRole('status').querySelectorAll('p'), p => p.textContent);
}

test.each([t('value.unknown'), '', undefined])('an unavailable limit (%s) gives advice without a made-up amount', limit => {
  expect(renderOverflow(limit === undefined ? {} : { limit })).toEqual([
    'This amount is too large for one swap.', 'Try a smaller amount.',
  ]);
});

test('a known limit keeps the exact amount and token', () => {
  expect(renderOverflow({ limit: '891,181.261864\u00a0tUSDT' })).toEqual([
    'This amount is too large for one swap.', 'Swap at most 891,181.261864\u00a0tUSDT at a time.',
  ]);
});
