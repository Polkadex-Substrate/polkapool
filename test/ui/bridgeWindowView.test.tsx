// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import type { MoveController, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
function progress(record = savedMove(), now = 7_201_000, bridge = TESTNET.bridge) {
  const snapshot = { record, unchecked: [] } as unknown as MoveSnapshot;
  const controller = { subscribe: () => () => {}, getSnapshot: () => snapshot, poll: vi.fn() } as unknown as MoveController;
  const svc = { net: { ...TESTNET, bridge }, factories: { now: () => now } } as AppServicesValue;
  render(<MemoryRouter><MoveProgress svc={svc} c={controller} /></MemoryRouter>);
  return controller;
}
const windowRow = () => screen.getByText('Time limit you reviewed').closest('div')!;

test('progress uses the saved one-hour window even though the current app offers 24 hours', () => {
  const c = progress();
  expect(windowRow().textContent).toContain('1 hour');
  expect(screen.getByText('This move started at least 1 hour ago. That was the time limit you reviewed. The app cannot yet confirm that the funds arrived. Your device clock cannot confirm expiry or a refund. Keep this reference. See Help for recovery steps.')).toBeTruthy();
  expect(document.body.textContent).not.toContain('24 hour');
  // Testnet has no delivery deadline, so Help shows "A transfer has not arrived" in place of "Transfer expired" (review S1 L3).
  expect(screen.getByRole('link', { name: t('help.q.noDeadline') }).getAttribute('href')).toBe('/help');
  fireEvent.click(screen.getByRole('button', { name: t('move.recheck') }));
  expect(c.poll).toHaveBeenCalledExactlyOnceWith('savedmove');
});

test('progress does not shorten a saved window to match a newer app setting', () => {
  progress(savedMove({ timeoutSeconds: 86400 }), 7_201_000, { ...TESTNET.bridge!, timeoutSeconds: 3600 });
  expect(windowRow().textContent).toContain('24 hours');
  expect(screen.getByText('This move is taking longer. A delay alone does not prove the move failed or that you got a refund. Keep this reference. Check again. Do not send again.')).toBeTruthy();
  expect(screen.queryByText(/Your device clock cannot confirm expiry or a refund/)).toBeNull();
});

test.each(['absent', 'null'] as const)('an older record with an %s window gives an unknown value, never the current timeout', (kind) => {
  const record = savedMove({ timeoutSeconds: null }); if (kind === 'absent') delete record.timeoutSeconds;
  progress(record, 100_000_000);
  expect(windowRow().textContent).toContain('Not saved for this transfer');
  expect(screen.getByText('This record does not show the time limit you reviewed. The app cannot tell when it ends. Keep this reference. Check again to see if the funds arrived.')).toBeTruthy();
  expect(screen.queryByText(/Your device clock cannot confirm expiry or a refund/)).toBeNull();
  expect(document.body.textContent).not.toContain('24 hour');
});

test('a recorded window remains visible when this build has no bridge config', () => {
  progress(savedMove({ timeoutSeconds: 7200 }), 8_000_000, null);
  expect(windowRow().textContent).toContain('2 hours');
  expect(screen.getByText(/Your device clock cannot confirm expiry or a refund/)).toBeTruthy();
});

test.each([[1, '1 second'], [3601, '3601 seconds']] as const)('a historical %s-second window is shown exactly without rounded hours', (timeoutSeconds, label) => {
  progress(savedMove({ timeoutSeconds }));
  expect(windowRow().textContent).toContain(label);
  expect(screen.getByText(/Your device clock cannot confirm expiry or a refund/).textContent).toContain(label);
});

test.each(['unknown', 'source', 'delivered', 'failed'] as const)('%s progress shows its reviewed window without an expiry warning', (state) => {
  progress(savedMove({ state }), 100_000_000);
  expect(windowRow().textContent).toContain('1 hour');
  expect(screen.queryByText(/Your device clock cannot confirm expiry or a refund/)).toBeNull();
});

test('a token allowance approval has no delivery window row or warning', () => {
  progress(savedMove({ approval: true, state: 'approved', timeoutSeconds: null }), 100_000_000);
  expect(screen.queryByText('Time limit you reviewed')).toBeNull();
  expect(screen.queryByText('This record does not show the time limit you reviewed. The app cannot tell when it ends. Keep this reference. Check again to see if the funds arrived.')).toBeNull();
});

test('Help distinguishes the setting for new moves from saved transfers and does not treat the device clock as proof', () => {
  // A network with a 24 hour window; testnet sends use timeout 0 and Help answers differently there (noDeadline.test.tsx).
  render(<HelpPage net={{ ...TESTNET, bridge: { ...TESTNET.bridge!, timeoutSeconds: 86400 } }} />);
  const answer = screen.getByText(t('help.q.expired')).closest('details')!.textContent!;
  expect(answer).toContain('New moves'); expect(answer).toContain('24 hours');
  expect(answer).toContain('older transfers'); expect(answer).toContain('device clock');
  const times = screen.getByText(t('help.q.times')).closest('details')!.textContent!;
  expect(times).toContain('New moves'); expect(times).toContain('Older transfers');
});
