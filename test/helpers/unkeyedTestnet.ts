// Explicit pre-ceremony configuration for isolated UI/development tests.
// Production status-key and signed-status integration tests use the real config.
import { TESTNET } from '../../src/config/networks.ts';
export const UNKEYED_TESTNET = { ...TESTNET, status: { ...TESTNET.status, publicKeys: null } };
