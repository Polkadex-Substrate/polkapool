// @vitest-environment happy-dom
// O4: two moves of the same token and direction are told apart by their start time in the screen reader prefix.
import { afterEach, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { dateTimeText } from '../../src/ui/dateTime.ts';

afterEach(cleanup);
test('the hidden prefix names the title and the same start time the row shows', () => {
  const svc = { net: TESTNET, hash, factories: { now: () => 10_000_000 } } as AppServicesValue;
  const rows = [savedMove({ id: 'a', state: 'delivered', created: 3_600_000 }), savedMove({ id: 'b', state: 'delivered', created: 7_200_000 })];
  render(<MemoryRouter><MoveHistory svc={svc} c={null} records={rows} /></MemoryRouter>);
  const prefixes = [...document.querySelectorAll('.move-progress')].map((card) => ({
    prefix: card.querySelector('.sr-only')!.textContent!, title: card.querySelector('h3')!.textContent!, when: card.querySelector('p.muted')!.textContent!,
  }));
  expect(prefixes[0]!.prefix).not.toBe(prefixes[1]!.prefix);
  rows.forEach((r, i) => {
    const time = dateTimeText(r.created);
    expect(prefixes[i]!.when).toBe(t('activity.when', { time }));
    expect(prefixes[i]!.prefix).toBe(t('move.stateFor', { title: prefixes[i]!.title, time }));
  });
  expect(t('move.stateFor', { title: 'X', time: 'T' })).toBe('X, started T:');
});
