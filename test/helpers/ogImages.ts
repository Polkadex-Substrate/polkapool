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
    swap: { sha256: '209940c130a8b2759e5c5c6b0a248eac8d2fbfa9fcb211ffad948ff64871ee22', text: { ...MAINNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to USDT swap' } },
    pool: { sha256: '723b27c5fe61d3faccb4e5c3851058bf014730ad962d11816a0ba162633b403b', text: { ...MAINNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and USDT pool and its share bar' } },
    activity: { sha256: 'dfc2f3e6da08eef68d14bd8732c22e769796144af78ff3cda8df1a23b4f07f42', text: { ...MAINNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: '5da296bf90f011ffc06b426f890f2f6b9428762db47bd052ae58d0c52b353fb6', text: { ...MAINNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: '7c1534cfb9b14281c629f83a57f25b5fafcc62c959996820062755e501a32322', text: { ...MAINNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
  },
  testnet: {
    swap: { sha256: '9706a43491b4e8a031bf6b3785a2567f2cb86ebd58b2e21e564e365ea1809f3f', text: { ...TESTNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to tUSDT swap' } },
    pool: { sha256: 'ea41bd2f1d92acd95a5241c9bfc90d58f1ecfdf9f2879f66da7e8e863066560f', text: { ...TESTNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and tUSDT pool and its share bar' } },
    activity: { sha256: '8a9f6dca083f9b402212c9070f783ffa8c4b52cc3f46e19710b7cbd69ab83264', text: { ...TESTNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: 'ceb27ab58108c28e31030ae04cddbf3f464afda542773e6773c29a0bc53f2818', text: { ...TESTNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: '5133b27ef62e3c47498f14378a426ddc40dc799d9c717e854027d1b5803507bd', text: { ...TESTNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
    faucet: { sha256: '118cd43224762ff05c2d84ef36d72f90fb2fc27eb5f4024c667db4a8a2405b57', text: { ...TESTNET, name: 'Get test tokens', line: LINE.faucet, picture: 'a drop over the PDEX and tUSDT tokens' } },
  },
};
