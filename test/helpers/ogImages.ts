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
    swap: { sha256: 'eb7cd7cc2a013bea0b68c3488258b4ea03dab827f02653e683103e48d419077e', text: { ...MAINNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to USDT swap' } },
    pool: { sha256: 'dad28d209ff83df1320e06988fc7f81117f138a80eb97c409211a2c3a884dc71', text: { ...MAINNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and USDT pool and its share bar' } },
    activity: { sha256: '30688afee4e43a9699a1d4b6317c7e6550f4e79b3e495e1ad40718e9c39dd4bb', text: { ...MAINNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: '3eb47143c7567d0c82d448452f12397bbb68b5191804d58947cdd389fa731992', text: { ...MAINNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: '4f811d9291f91ab3c55b2e54758492805a1d95a8b179aac269882914750ee51d', text: { ...MAINNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
  },
  testnet: {
    swap: { sha256: '9637272bc0fd08c8168ecf004d9912bc046f561e93dc6309adb9bd300eaa7c74', text: { ...TESTNET, name: 'Swap', line: LINE.swap, picture: 'a PDEX to tUSDT swap' } },
    pool: { sha256: '0d5a89be4529dcfc015081868150fcc10e8ab90df56c4f96fcc36d9ed1b53d9f', text: { ...TESTNET, name: 'Pool', line: LINE.pool, picture: 'the PDEX and tUSDT pool and its share bar' } },
    activity: { sha256: 'e030aff1a98912af6f458b4c795c44634d9e4d71b2fa34552c021043d47d3e02', text: { ...TESTNET, name: 'Activity', line: LINE.activity, picture: 'a list of swaps and pool changes' } },
    status: { sha256: '2b6f5abefb00e88b81681a271d6c51017527ae7fc25545d0083e7c038f6f57b8', text: { ...TESTNET, name: 'Status', line: LINE.status, picture: 'the Connection, Price checks, New swaps and Pool rows' } },
    help: { sha256: '996f9aa662559913cb4c706dc8dc8580a83dc6775a3f7c84a3bd312a9c26bf8e', text: { ...TESTNET, name: 'Help', line: LINE.help, picture: 'a question mark over a list of help topics' } },
    faucet: { sha256: 'eca24218d9dde7bccb902430861d2340854480fbeeacd56f00062f600f943698', text: { ...TESTNET, name: 'Get test tokens', line: LINE.faucet, picture: 'a drop over the PDEX and tUSDT tokens' } },
  },
};
