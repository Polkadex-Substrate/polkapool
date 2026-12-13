// Read-only bridge diagnosis, runtime 394, 12 Dec 2026, job 150588873864.
// Keep these observations independent of the app's pins. Only PDEX uses
// the same address for the HFT route and the ERC-20 held in a wallet.
export const sepoliaToken = {
  PDEX: '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9',
  USDT: '0xefead3fd6e56a1721789eef2f23865d137f4ae69',
} as const;
export const usdtGateway = '0x48224cdca08dbeb1b388ad1d408584c23e33db3b';
