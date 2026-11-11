// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { ActivitySaveStatus } from '../../src/features/activity/ActivitySaveStatus.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function failedWrite() {
  const storage = memoryStorage(), activity = new ActivityStore(storage, TESTNET.id);
  vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  activity.retrySave(); return activity;
}
test('an initial render reports a known local save failure without inventing one for an unloaded move controller', () => {
  const activity = failedWrite();
  const html = renderToString(<ActivitySaveStatus activity={activity} move={null} />);
  expect(html).toContain('This browser could not save your latest swap and pool activity.'); expect(html).not.toContain('Retry saving moves');
});
test('replacing the local store discards previous retry feedback', () => {
  const activity = failedWrite();
  const view = render(<ActivitySaveStatus activity={activity} move={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Retry saving swaps and pools' }));
  expect(screen.getByRole('status', { name: 'Swap and pool save status' }).textContent).toContain('Saving still failed.');
  view.rerender(<ActivitySaveStatus activity={new ActivityStore(memoryStorage(), TESTNET.id)} move={null} />);
  expect(screen.queryByRole('status', { name: 'Swap and pool save status' })).toBeNull();
});
