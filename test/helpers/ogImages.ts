// The link-preview images in og/ as they were drawn (issue #187, DECISIONS 285 and 289): each image's sha256 and
// the text it shows. render.py draws them from the copy with the design sources in the CTO team's
// design/polkapool-og/ folder, outside this repository, so nothing here can draw one again. When the copy an image
// shows changes, draw the image again, copy it into og/, and update its sha256 and text here together:
// test/unit/shareImages.test.ts checks each pin separately. Compare the copy with the image visually.
// test/unit/shareBuild.test.ts checks that a build ships these bytes.
import type { ImageText } from '../../src/ui/shareLinks.ts';

export interface Drawn { sha256: string; text: ImageText }

const TESTNET = { app: 'Polkapool', badge: 'Test network', host: 'swap-testnet.polkadex.ee' } as const;
const MAINNET = { app: 'Polkapool', badge: null, host: 'swap.polkadex.ee' } as const;

const LINE = {
  swap: 'Exchange tokens straight from your wallet.',
  pool: 'Add tokens, manage your share, or withdraw to your wallet.',
  activity: 'Your swaps, pool changes and moves, saved in this browser.',
  status: 'New swaps, price checks and moves across networks.',
  help: 'The real app lives at one address only. Check the address bar before you approve anything.',
  faucet: 'Request test PDEX and tUSDT together for your Polkadex test wallet.',
} as const;

export const DRAWN: Readonly<Record<'testnet' | 'mainnet', Readonly<Record<string, Drawn>>>> = {
  mainnet: {
    swap: { sha256: '729ae3076a09e7d2544471230bd4719d4366bc1ca86ed5d5b1680d581020ecec', text: { ...MAINNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to USDT swap' } },
    pool: { sha256: 'd0b0e8bf8c5c42c21024d968d7e86288cce495a44ac30fe1a4566c79c7a5d6cf', text: { ...MAINNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and USDT pool and its share bar' } },
    activity: { sha256: 'a9bb6ee03a28007ba1583351820d85712bbadf94e55a26ce6a6c383eb7f8720e', text: { ...MAINNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: '695c1e74c13039f88a08b8df8fb306869377ac2b273e3c2508a69b5cc2b00f52', text: { ...MAINNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: '5660aa718879933b1b73f5326a8431ea154520a24b49149120b1c275cf10dbb8', text: { ...MAINNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
  },
  testnet: {
    swap: { sha256: '1a91cb3ec6951dd60d3c30f527ca70cfd49628bd5922fe7b7f37bdb8532561b6', text: { ...TESTNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to tUSDT swap' } },
    pool: { sha256: '61fca45bae0f305d8cedb4968ca6316c3c9e8eb8d3ca588fc0cdeb9ad806e554', text: { ...TESTNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and tUSDT pool and its share bar' } },
    activity: { sha256: 'fd247c568c18305e1e4c59b9eb73b0746383f733607cf94eead6b063bfebb70d', text: { ...TESTNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: 'e5e1686b61036a6a773934dead801dbf9f0f87be61e82cee007aecee5baa54de', text: { ...TESTNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: 'ea993ce2946636363c9f093ea1516371a6703dea0be98db5c91fd7fa1f268a2b', text: { ...TESTNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
    faucet: { sha256: 'e64927359af7ab30538f69eca6402237ba5c4568dd5fcc8205e1fc4b4706c396', text: { ...TESTNET, name: 'Get test tokens', line: LINE.faucet, picture: 'a drop over the PDEX and tUSDT tokens' } },
  },
};
