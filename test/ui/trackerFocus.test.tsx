// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TxProgress } from '../../src/ui/TxProgress.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import type { TxStateName } from '../../src/core/lifecycle/txMachine.ts';

afterEach(cleanup);
function setup() {
  const again = vi.fn();
  const content = (name: TxStateName) => <><TxProgress net={TESTNET} title="Swap progress" state={{ name }}
    retracted={false} supportCode="first" txHash={`0x${'ab'.repeat(32)}`} vars={{}} result={null}
    againLabel="Swap again" onAgain={again} /><button>Outside action</button></>;
  const view = render(content('broadcast'));
  return { update: (name: TxStateName) => view.rerender(content(name)), again };
}
for (const name of ['inBlock', 'finalized', 'rejected', 'failed', 'invalid', 'dropped'] as const) {
  test.each(['Outside action', 'Copy this text. Reference to check on the network'])(`${name} preserves focus on %s`, (label) => {
    const tracker = setup(); const control = screen.getByRole('button', { name: label }); control.focus();
    tracker.update(name);
    expect(document.activeElement).toBe(control); expect(tracker.again).not.toHaveBeenCalled();
    expect(document.querySelector('.tracker-status')?.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('.tracker-status')?.textContent).not.toBe('');
  });
}
// Passing characterizations of the existing fallback and nonterminal behavior.
test('a result focuses the heading when no control owns focus', () => {
  const tracker = setup(); expect(document.activeElement).toBe(document.body);
  tracker.update('finalized'); expect(document.activeElement).toBe(screen.getByRole('heading'));
});
test('an unresolved update leaves outside focus alone', () => {
  const tracker = setup(); const outside = screen.getByRole('button', { name: 'Outside action' }); outside.focus();
  tracker.update('signing'); expect(document.activeElement).toBe(outside);
});
