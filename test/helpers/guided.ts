import { screen, within } from '@testing-library/react';

const name = { buy: 'Buy PDEX', sell: 'Sell PDEX' };

/** The two choices under "Buy or sell PDEX with your Ethereum wallet" (#520). */
export function guided(route: 'buy' | 'sell'): HTMLInputElement {
  return within(screen.getByRole('group', { name: 'What do you want to do?' })).getByRole('radio', { name: name[route] });
}

/** What a screen reader adds after the name, one entry for each described element. */
export const described = (el: Element): string[] => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  .map(id => document.getElementById(id)!.textContent!);

export const guidedLine = {
  buy: 'Pay tUSDT on Sepolia. Get PDEX on Polkadex testnet.',
  sell: 'Pay PDEX on Polkadex testnet. Get tUSDT on Sepolia.',
};

export const guidedTitle = {
  buy: 'Buy PDEX with tUSDT on Sepolia',
  sell: 'Sell PDEX for tUSDT on Sepolia',
};
