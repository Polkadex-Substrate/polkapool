// The stateful fake chain for the e2e flows (not written yet: red).
import type { TypeRegistry } from '@polkadot/types';
import type { ChainFixture } from './fakeChain.ts';

export const PDEX_UNIT = 10n ** 12n;
export const USDT_UNIT = 10n ** 6n;
export const ED = PDEX_UNIT;
export const USDT_MIN = 1n;
export const FEE = 15_400_000_000n;
export const USDT_ID = 777001n;
export const LP_ID = 256008n;
export const MOVER = `0x${'77'.repeat(32)}`;
export type Asset = 'PDEX' | 'USDT';
export interface AccountState { nonce: number; free: bigint; reserved: bigint; frozen: bigint; usdt: bigint; lp: bigint }
export interface Seed { accounts: Record<string, Partial<AccountState>>; reserves: [bigint, bigint] | null; lpSupply: bigint }
export interface Included {
  block: number; blockHash: string; index: number; txHash: string; who: string; call: string; args: Record<string, unknown>;
  ok: boolean; error: string | null; fee: bigint; events: Array<{ section: string; method: string; data: Record<string, unknown> }>;
}
export interface Timers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }
export interface NodeOptions { seed: Seed; blockTimeMs?: number; inclusionDelayMs?: number; finalityDelayMs?: number; timers?: Timers }
export interface Served { message(text: string): void; close(): void }
const notYet = (): never => { throw new Error('fake node: not implemented'); };

export class FakeNode {
  readonly registry = undefined as unknown as TypeRegistry;
  readonly included: Included[] = [];
  readonly unknownCalls: string[] = [];
  readonly calls: string[] = [];
  constructor(_fx: ChainFixture, _o: NodeOptions) { notYet(); }
  best(): { number: number; hash: string } { return notYet(); }
  account(_pub: string): AccountState { return notYet(); }
  reserves(): [bigint, bigint] | null { return notYet(); }
  lpSupply(): bigint { return notYet(); }
  armFrontRun(_from: Asset, _amountIn: bigint): void { notYet(); }
  tick(): void { notYet(); }
  stop(): void { notYet(); }
  connect(_send: (message: string) => void): Served { return notYet(); }
}

export function defaultSeed(_user: string): Seed { return notYet(); }
