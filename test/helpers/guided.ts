import { screen, within } from '@testing-library/react';

export function guided(route: 'buy' | 'sell', side: 'From' | 'To' = 'From'): HTMLInputElement {
  const remote = (route === 'buy') === (side === 'From');
  return within(screen.getByRole('group', { name: side })).getByRole('radio', {
    name: remote ? 'tUSDT on Sepolia' : 'PDEX on Polkadex testnet',
  });
}

export const guidedTitle = {
  buy: 'Buy PDEX with tUSDT on Sepolia',
  sell: 'Sell PDEX for tUSDT on Sepolia',
};
