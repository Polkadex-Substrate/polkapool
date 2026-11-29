import type { ApiPromise, Keyring } from '@polkadot/api';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { readAssetBalance, readNativeBalance } from '../../src/chain/queries.ts';
import { spendableNative } from '../../src/core/amounts/balances.ts';
import { TESTNET } from '../../src/config/networks.ts';

const grantSize = 10n;
const nativeAmount = grantSize * 10n ** BigInt(TESTNET.assets.PDEX.decimals);
const token = TESTNET.assets.USDT!;
const assetAmount = grantSize * 10n ** BigInt(token.decimals);

/** Atomic payout. A failed tUSDT transfer rolls the native transfer back too. */
export function grantCall(api: ApiPromise, recipient: string) {
  if (api.genesisHash.toHex() !== TESTNET.genesisHash) throw Error('Expected Polkadex testnet');
  const native = api.tx.balances!.transferKeepAlive!(recipient, nativeAmount);
  const asset = api.tx.assets!.transferKeepAlive!(token.assetsPalletId, recipient, assetAmount);
  return api.tx.utility!.batchAll!([native, asset]);
}

export async function prepareGrant(chain: PolkadexClient, signer: ReturnType<Keyring['addFromMnemonic']>, recipient: string) {
  const session = chain.api();
  const healthy = () => chain.api() === session && chain.state() === 'connected' && chain.capabilities().signing.ok;
  if (recipient === signer.address || !healthy()) throw Error('Signer unavailable');
  const api = session as unknown as ApiPromise;
  const tx = grantCall(api, recipient);
  const [native, account, fee] = await Promise.all([
    readNativeBalance(api, signer.address),
    readAssetBalance(api, token.assetsPalletId!, signer.address),
    tx.paymentInfo(signer.address),
  ]);
  if (account.status !== 'Liquid' || account.balance < assetAmount + token.minBalance ||
      spendableNative(native, TESTNET.assets.PDEX.minBalance, true) < nativeAmount + fee.partialFee.toBigInt()) {
    throw Error('Insufficient spendable faucet inventory');
  }
  if (!healthy()) throw Error('Connection changed');
  await tx.signAsync(signer, {nonce: -1});
  const hash = tx.hash.toHex();
  return { hash, async send() {
    if (!healthy()) throw Error('Connection changed');
    const accepted = await api.rpc.author.submitExtrinsic(tx.toHex());
    if (accepted.toHex() !== hash) throw Error('Unexpected transaction hash');
  }};
}
