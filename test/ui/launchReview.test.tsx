// @vitest-environment happy-dom
// Launch design review for #98 (2026-12-23), one case per finding.
import { createRef } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { TokenPanel } from '../../src/ui/TokenPanel.tsx';

afterEach(cleanup);
const answer = (key: 'help.q.times' | 'help.q.noDeadline') => screen.getByText(t(key)).closest('details')!.textContent!;

describe('Help on a network without moves', () => {
  test('does not promise a delivery window or explain an expired transfer', () => {
    expect(MAINNET.bridge).toBeNull();
    render(<HelpPage net={MAINNET} />);
    expect(answer('help.q.times')).toContain('A swap or a pool change is usually done within a minute or two');
    expect(document.body.textContent).not.toMatch(/New moves use|delivery window|reviewed window|Transfer expired/);
  });
  test('keeps the move answers where moves exist', () => {
    render(<HelpPage net={TESTNET} />);
    expect(answer('help.q.times')).toContain('A move between networks takes longer'); expect(answer('help.q.noDeadline')).toContain('cannot expire');
  });
});

test('the inbound estimate does not give a confirmation time that the measured sample contradicts', () => {
  expect(COPY['move.waitIn']).toBe('Most moves take around 20 minutes in all. Ethereum needs most of that time to confirm.');
  expect(COPY['help.deliverySample']).toContain('about 16 to 19 minutes'); // the measured figure stays in Help
});

test('each Max button says which balance it uses', () => {
  const panel = (id: string, asset: 'PDEX' | 'USDT', balance: string) => <TokenPanel key={id} id={id} net={TESTNET} asset={asset} label={`You add ${asset}`} name={id} value="" computed={false} tag={null}
    inputRef={createRef<HTMLInputElement>()} updating={false} balance={balance} onChange={() => {}} issueId="issue" max={{ disabled: false, onClick: () => {} }} />;
  render(<>{panel('one', 'PDEX', 'Balance: 12 PDEX')}{panel('two', 'USDT', 'Balance: 7 tUSDT')}</>);
  const said = screen.getAllByRole('button', { name: 'Max' }).map(b => document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent);
  expect(said).toEqual(['Balance: 12 PDEX', 'Balance: 7 tUSDT']);
});
