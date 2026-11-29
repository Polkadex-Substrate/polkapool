// Separate loopback-only service behind a dedicated Cloudflare Tunnel hostname.
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Keyring } from '@polkadot/api';
import { cryptoWaitReady, mnemonicValidate } from '@polkadot/util-crypto';
import { connectPolkadex, browserDeps } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { prepareGrant } from './chain.ts';
import { createListener } from './http.ts';
import { createFaucet } from './service.ts';

process.umask(0o077);
const { FAUCET_SEED_FILE: seedPath, FAUCET_DB: dbPath } = process.env;
if (!seedPath || !dbPath || !isAbsolute(seedPath) || !isAbsolute(dbPath)) throw Error('Set FAUCET_SEED_FILE and FAUCET_DB to absolute paths.');
const info = statSync(seedPath);
if (!info.isFile() || (info.mode & 0o077)) throw Error('The faucet mnemonic file must be private (chmod 600).');
await cryptoWaitReady();
const phrase = readFileSync(seedPath, 'utf8').trim();
if (!mnemonicValidate(phrase)) throw Error('Invalid dedicated faucet mnemonic.');
const signer = new Keyring({type: 'sr25519', ss58Format: TESTNET.ss58Prefix}).addFromMnemonic(phrase);
console.log('Testnet faucet funding address:', signer.address);
const chain = await connectPolkadex(TESTNET, browserDeps());
const db = new DatabaseSync(dbPath);
const handle = createFaucet(db, address => prepareGrant(chain, signer, address));
const server = createServer({requestTimeout: 15_000, headersTimeout: 10_000}, createListener(handle));
server.listen(8788, '127.0.0.1', () => console.log('Faucet listening on 127.0.0.1:8788'));
