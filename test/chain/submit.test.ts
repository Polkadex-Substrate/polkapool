// submit.ts and events.ts with a fake SubmittableExtrinsic. The lifecycle
// events it emits are fed through the core reducer, end to end.

import { beforeAll, describe, expect, test, vi } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandMetadata, GenericExtrinsic, Metadata, TypeRegistry } from '@polkadot/types';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import { Keyring } from '@polkadot/keyring';
import { hexToU8a } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { checkedSigner, eraExpired, eventForThrow, eventsForResult, signAndSendOptions, submit, type AskedPayload, type ResultLike } from '../../src/chain/submit.ts';
import { outcomeFromEvents, readSwapExecuted, toDispatchErrorInput } from '../../src/chain/events.ts';
import { installPolkadotFixes } from '../../src/chain/txExtensions.ts';
import { replay, type TxEvent } from '../../src/core/lifecycle/txMachine.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import { e2eWallet, type E2eWallet } from '../../e2e/support/wallet.ts';

// A runtime with no transaction extensions: nothing for the FR-W5 check to refuse.
const registry = {
  metadata: { extrinsic: { transactionExtensions: [] } },
  findMetaError: ({ index, error }: { index: number; error: number }) => {
    if (index === 46 && error === 17) return { section: 'assetConversion', name: 'ProvidedMinimumNotSufficientForSwap' };
    throw new Error('unknown');
  },
};
const moduleErr = (index: number, error: number) => ({ isModule: true, asModule: { index, error } });
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const status = (type: string, hash = '0xbl') => ({
  type, isInBlock: type === 'InBlock', isFinalized: type === 'Finalized', asInBlock: { toHex: () => hash }, asFinalized: { toHex: () => hash },
});
const c = (v: bigint) => ({ toString: () => String(v) });
/** A signing payload as the library hands it to the signer, with no era to read (so no registry is needed). */
const asking = (address: string): AskedPayload => ({ version: 4, address, blockNumber: '0x64', era: '', tip: '0x00', nonce: '0x05', assetId: null, method: '0x2e03' });

function fakeTx(script: ResultLike[] | Error, captured: { options?: Record<string, unknown>; unsubscribed?: boolean } = {}) {
  return {
    async signAndSend(_addr: string, options: Record<string, unknown>, cb: (r: ResultLike) => void) {
      captured.options = options;
      if (script instanceof Error) throw script;
      queueMicrotask(() => { for (const r of script) cb(r); });
      return () => { captured.unsubscribed = true; };
    },
  };
}

async function run(script: ResultLike[] | Error, deps = {}) {
  const events: TxEvent[] = [];
  const captured: { options?: Record<string, unknown>; unsubscribed?: boolean } = {};
  const h = submit(fakeTx(script, captured), { address: 'es1', signer: { s: 1 } }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), deps);
  await h.done;
  await new Promise((r) => setTimeout(r, 0));
  return { events, captured, state: replay(events) };
}

describe('signing options (LLD 3.3)', () => {
  test('signed transaction accepted, call alteration refused, explicit era, no tip', () => {
    expect(signAndSendOptions('S', { feeAsset: null, mortalityBlocks: 64 })).toEqual({ signer: 'S', withSignedTransaction: true, allowCallDataAlteration: false, era: 64, tip: 0n });
    expect(signAndSendOptions('S', { feeAsset: { WithId: '777001' }, mortalityBlocks: 64 }).assetId).toEqual({ WithId: '777001' });
  });
  test('era expiry is decidable', () => {
    expect(eraExpired(164, 100, 64)).toBe(false);
    expect(eraExpired(165, 100, 64)).toBe(true);
  });
});

describe('submit end to end through the reducer', () => {
  test('clean swap: signing -> sent -> confirmed -> done', async () => {
    const ok = [ev('assetConversion', 'SwapExecuted', ['who', 'to', c(10n ** 13n), c(1_786_584n), []]), ev('system', 'ExtrinsicSuccess')];
    const r = await run([{ status: status('Ready'), events: [] }, { status: status('InBlock'), events: ok }, { status: status('Finalized'), events: ok }]);
    expect(r.events.map((e) => e.type)).toEqual(['openWallet', 'pool', 'inBlock', 'finalized']);
    expect(r.state).toEqual({ name: 'finalized', blockHash: '0xbl' });
    expect(r.captured.unsubscribed).toBe(true);
    expect(r.captured.options).toMatchObject({ withSignedTransaction: true, allowCallDataAlteration: false, era: 64 });
  });
  test('price protection hit: failed with the pallet error code once final; the watch stops at Finalized (audit MON-6)', async () => {
    const failed = [ev('system', 'ExtrinsicFailed', [moduleErr(46, 17)])];
    const r = await run([{ status: status('Ready'), events: [] }, { status: status('InBlock'), events: failed }, { status: status('Finalized'), events: failed }, { status: status('Finalized'), events: [] }]);
    expect(r.state).toEqual({ name: 'failed', blockHash: '0xbl', failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } });
    expect(r.events.filter((e) => e.type === 'finalized')).toHaveLength(1);
    expect(r.captured.unsubscribed).toBe(true);
  });
  test('wallet says no: rejected, nothing sent', async () => {
    const r = await run(new Error('Cancelled'));
    expect(r.state.name).toBe('rejected');
  });
  test('pool refuses for fees: failed with pool.Payment', async () => {
    const r = await run(new Error('1010: Invalid Transaction: Inability to pay some fees , e.g. account balance too low'));
    expect(r.state).toEqual({ name: 'failed', failure: { code: 'pool.Payment' } });
  });
  test('Invalid ends the watch; Dropped does not and is unknown, never "nothing happened" (audit MON-5)', async () => {
    expect((await run([{ status: status('Ready'), events: [] }, { status: status('Invalid'), events: [] }])).state.name).toBe('invalid');
    const dropped = await run([{ status: status('Ready'), events: [] }, { status: status('Dropped'), events: [] }]);
    expect(dropped.state).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(dropped.captured.unsubscribed).toBeUndefined();
  });
  test('era expiry from the head subscription makes a transaction that never landed unknown, for the by-hash check (audit MON-14)', async () => {
    let headCb: ((n: number) => void) | null = null;
    const events: TxEvent[] = [];
    const h = submit(fakeTx([{ status: status('Ready'), events: [] }]), { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
      currentHead: async () => 100,
      subscribeHeads: async (cb) => { headCb = cb; return () => { headCb = null; }; },
    });
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    (headCb as unknown as (n: number) => void)(150);
    expect(replay(events).name).toBe('broadcast');
    (headCb as unknown as (n: number) => void)(165);
    expect(replay(events)).toEqual({ name: 'unconfirmed', note: 'expiryCheck' }); // settled by hash on final blocks (audit MON-14)
    expect(headCb).toBeNull();
  });
  test('era expiry still fires after the transaction was included and then retracted', async () => {
    let headCb: ((n: number) => void) | null = null;
    const events: TxEvent[] = [];
    const h = submit(
      fakeTx([{ status: status('Ready'), events: [] }, { status: status('InBlock'), events: [ev('system', 'ExtrinsicSuccess')] }, { status: status('Retracted'), events: [] }]),
      { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
        currentHead: async () => 100,
        subscribeHeads: async (cb) => { headCb = cb; return () => { headCb = null; }; },
      },
    );
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    expect(replay(events).name).toBe('broadcast');
    (headCb as unknown as (n: number) => void)(165);
    expect(events.map((e) => e.type)).toContain('eraExpired');
    expect(replay(events)).toEqual({ name: 'unconfirmed', note: 'expiryCheck' }); // settled by hash on final blocks (audit MON-14)
    expect(headCb).toBeNull();
  });
  test('an included, never retracted transaction is not dropped by era expiry', async () => {
    let headCb: ((n: number) => void) | null = null;
    const events: TxEvent[] = [];
    const h = submit(
      fakeTx([{ status: status('InBlock'), events: [ev('system', 'ExtrinsicSuccess')] }]),
      { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
        currentHead: async () => 100,
        subscribeHeads: async (cb) => { headCb = cb; return () => { headCb = null; }; },
      },
    );
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    (headCb as unknown as (n: number) => void)(500);
    expect(events.map((e) => e.type)).not.toContain('eraExpired');
  });
  test('cancelWatch stops further events', async () => {
    const events: TxEvent[] = [];
    const h = submit(fakeTx([{ status: status('Ready'), events: [] }]), { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e));
    h.cancelWatch();
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    expect(events.map((e) => e.type)).toEqual(['openWallet']);
  });
  test('the final guard runs after asynchronous head lookup and can prevent signing', async () => {
    let release!: (head: number) => void;
    let cancelled = false;
    const tx = { signAndSend: vi.fn(async () => () => {}) }, onWalletRequest = vi.fn(), events: TxEvent[] = [];
    const h = submit(tx, { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
      currentHead: () => new Promise<number>((resolve) => { release = resolve; }),
      beforeWallet: () => { if (cancelled) throw new Error('move.cancelled'); }, onWalletRequest,
    });
    cancelled = true; release(100); await h.done;
    expect(tx.signAndSend).not.toHaveBeenCalled(); expect(onWalletRequest).not.toHaveBeenCalled();
    expect(events.at(-1)?.type).toBe('walletRejected');
  });
  // Issue #202: a request is recorded only when the extension is handed it, so a lost answer after that is a request
  // whose outcome is uncertain, and one lost while the library still reads its signing information was never a request.
  test.each([false, true])('reports the wallet request only once the extension has it, before a lost signAndSend response (asked: %s)', async (asked) => {
    const sequence: string[] = [];
    const wallet = async () => { sequence.push('wallet'); return { id: 1, signature: '0x00' }; };
    const tx = { signAndSend: async (address: string, options: Record<string, unknown>) => {
      sequence.push('sign');
      if (asked) await (options.signer as { signPayload(p: AskedPayload): Promise<unknown> }).signPayload(asking(address));
      throw new Error('connection lost');
    } };
    const h = submit(tx, { address: 'es1', signer: { signPayload: wallet } }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => sequence.push(e.type), {
      currentHead: async () => 100,
      beforeWallet: () => { sequence.push('guard'); }, onWalletRequest: () => { sequence.push('request'); },
    });
    await h.done;
    expect(sequence).toEqual(asked
      ? ['openWallet', 'guard', 'sign', 'guard', 'request', 'wallet', 'thrown']
      : ['openWallet', 'guard', 'sign', 'thrown']);
  });
});

describe('the last check when the extension is asked (issue #202)', () => {
  test('cancelling the watch while the library reads the signing information: the extension is never asked and nothing more is reported', async () => {
    let release!: () => void;
    const lookup = new Promise<void>((r) => { release = r; }), events: TxEvent[] = [];
    const extension = vi.fn(async () => ({ id: 1, signature: '0x00' }));
    const tx = { async signAndSend(address: string, options: Record<string, unknown>) {
      await lookup;
      await (options.signer as { signPayload(p: AskedPayload): Promise<unknown> }).signPayload(asking(address));
      return () => {};
    } };
    const deps = { currentHead: async () => 100, beforeWallet: vi.fn(), onWalletRequest: vi.fn() };
    const h = submit(tx, { address: 'es1', signer: { signPayload: extension } }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(deps.beforeWallet).toHaveBeenCalledOnce();
    h.cancelWatch(); release(); await h.done;
    expect(extension).not.toHaveBeenCalled(); expect(deps.onWalletRequest).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: 'openWallet' }]);
  });
});

describe('success requires ExtrinsicSuccess (M2 review, HIGH)', () => {
  test('no events at all is unknown, never success', () => {
    expect(outcomeFromEvents([], registry)).toEqual({ outcome: { ok: null, reason: 'noEvents' } });
    // A swap event alone is not success either: only system.ExtrinsicSuccess is.
    expect(outcomeFromEvents([ev('assetConversion', 'SwapExecuted', ['w', 't', c(1n), c(2n), []])], registry).outcome).toEqual({ ok: null, reason: 'noEvents' });
  });
  test('ExtrinsicFailed is failed with the decoded module error', () => {
    expect(outcomeFromEvents([ev('system', 'ExtrinsicFailed', [moduleErr(46, 17), {}])], registry).outcome)
      .toEqual({ ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } });
  });
  test('an included result with internalError, or with no events, is unknown', () => {
    const ok = [ev('system', 'ExtrinsicSuccess')];
    expect(eventsForResult({ status: status('InBlock'), events: ok, internalError: new Error('events not read') }, registry))
      .toEqual([{ type: 'inBlock', blockHash: '0xbl', outcome: { ok: null, reason: 'internalError' } }]);
    expect(eventsForResult({ status: status('Finalized'), events: [] }, registry))
      .toEqual([{ type: 'finalized', blockHash: '0xbl', outcome: { ok: null, reason: 'noEvents' } }]);
  });
  test('end to end: InBlock with no events keeps watching; the state is unconfirmed (outcome unknown), never done', async () => {
    const r = await run([{ status: status('Ready'), events: [] }, { status: status('InBlock'), events: [] }, { status: status('Finalized'), events: [] }]);
    expect(r.events.map((e) => e.type)).toEqual(['openWallet', 'pool', 'inBlock', 'finalized']);
    expect(r.state).toEqual({ name: 'unconfirmed', blockHash: '0xbl', note: 'outcomeUnknown' });
    expect(r.captured.unsubscribed).toBe(true);
  });
});

describe('events (explorer tx-status rules)', () => {
  test('batch item failures are failures even though the outer call succeeded', () => {
    expect(outcomeFromEvents([ev('utility', 'BatchInterrupted', [c(1n), moduleErr(46, 17)]), ev('system', 'ExtrinsicSuccess')], registry))
      .toEqual({ outcome: { ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } }, failedItem: 1 });
    expect(outcomeFromEvents([ev('utility', 'ItemFailed', [{ isToken: true, asToken: { type: 'FundsUnavailable' } }])], registry).outcome)
      .toEqual({ ok: false, failure: { code: 'token.FundsUnavailable' } });
    expect(outcomeFromEvents([ev('system', 'ExtrinsicSuccess')], registry)).toEqual({ outcome: { ok: true } });
  });
  test('dispatch error shapes', () => {
    expect(toDispatchErrorInput({ isArithmetic: true, asArithmetic: 'Underflow' }, registry)).toEqual({ kind: 'Arithmetic', name: 'Underflow' });
    expect(toDispatchErrorInput(moduleErr(1, 1), registry)).toEqual({ kind: 'Other', name: 'UnknownModuleError' });
    expect(toDispatchErrorInput({ type: 'BadOrigin' }, registry)).toEqual({ kind: 'Other', name: 'BadOrigin' });
    expect(toDispatchErrorInput({ type: 'x y' }, registry)).toEqual({ kind: 'Other', name: 'Other' });
    expect(toDispatchErrorInput({ get isModule(): boolean { throw new Error('x'); } }, registry)).toEqual({ kind: 'Other', name: 'Other' });
  });
  test('exact result amounts from SwapExecuted (FR-S6)', () => {
    expect(readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['who', 'to', c(10n), c(20n), []])])).toEqual({ amountIn: 10n, amountOut: 20n, pathFirst: null, pathLast: null });
    expect(readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['who'])])).toBeNull();
    expect(readSwapExecuted([])).toBeNull();
  });
  test('status mapping and throws', () => {
    expect(eventsForResult({ status: status('Broadcast'), events: [] }, registry)).toEqual([{ type: 'pool', status: 'Broadcast' }]);
    expect(eventsForResult({ status: status('Retracted'), events: [] }, registry)).toEqual([{ type: 'pool', status: 'Retracted' }]);
    expect(eventsForResult({ status: status('Unknown'), events: [] }, registry)).toEqual([]);
    expect(eventForThrow('Rejected by user')).toEqual({ type: 'walletRejected' });
    expect(eventForThrow(new Error('Transaction has a bad signature'))).toEqual({ type: 'thrown', failure: { code: 'pool.BadProof' } });
    // A transport timeout after signing is unknown; before signing nothing went out.
    expect(eventForThrow(new Error('No response received from RPC endpoint in 60s'), true)).toEqual({ type: 'sendUnknown' });
    expect(eventForThrow(new Error('No response received from RPC endpoint in 60s'), false)).toEqual({ type: 'thrown', failure: { code: 'pool.Other' } });
    // A node refusal stays a refusal even when the transaction was signed.
    expect(eventForThrow(new Error('1010: Invalid Transaction: Inability to pay some fees'), true)).toEqual({ type: 'thrown', failure: { code: 'pool.Payment' } });
  });
});

describe('a signed transaction whose submit gets no answer', () => {
  const HASH = `0x${'cd'.repeat(32)}`;
  const noAnswer = (signed: boolean, message = 'No response received from RPC endpoint in 60s') => ({
    isSigned: signed,
    hash: { toHex: () => HASH },
    async signAndSend(): Promise<() => void> { throw new Error(message); },
  });
  test('reports the hash, then sendUnknown: unconfirmed, never "not accepted, nothing spent"', async () => {
    const events: TxEvent[] = [];
    const hashes: string[] = [];
    const h = submit(noAnswer(true), { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { onTxHash: (x) => hashes.push(x) });
    await h.done;
    expect(hashes).toEqual([HASH]);
    expect(events.map((e) => e.type)).toEqual(['openWallet', 'sendUnknown']);
    expect(replay(events)).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
  });
  test.each(['Request cancelled: timed out', 'Disconnected from node: request rejected', 'Request cancelled', 'Request denied'])(
    'uncertain reply after signing keeps the reference for a recheck: %s', async (message) => {
      const events: TxEvent[] = [], hashes: string[] = [];
      await submit(noAnswer(true, message), { address: 'es1', signer: {} }, registry,
        { feeAsset: null, mortalityBlocks: 64 }, e => events.push(e), { onTxHash: hash => hashes.push(hash) }).done;
      expect(hashes).toEqual([HASH]);
      expect(replay(events)).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    },
  );
  test('a signed fee refusal remains a node refusal even when it says rejected', async () => {
    const events: TxEvent[] = [], hashes: string[] = [];
    await submit(noAnswer(true, 'Transaction rejected: Inability to pay some fees'), { address: 'es1', signer: {} }, registry,
      { feeAsset: null, mortalityBlocks: 64 }, e => events.push(e), { onTxHash: hash => hashes.push(hash) }).done;
    expect(hashes).toEqual([HASH]);
    expect(replay(events)).toEqual({ name: 'failed', failure: { code: 'pool.Payment' } });
  });
  test('a cancelled wallet prompt that timed out before signing stays rejected', async () => {
    const events: TxEvent[] = [], hashes: string[] = [];
    await submit(noAnswer(false, 'Request cancelled: timed out'), { address: 'es1', signer: {} }, registry,
      { feeAsset: null, mortalityBlocks: 64 }, e => events.push(e), { onTxHash: hash => hashes.push(hash) }).done;
    expect(hashes).toEqual([]);
    expect(replay(events)).toEqual({ name: 'rejected' });
  });
  test('before the signature exists the same timeout is a plain failure with no hash', async () => {
    const events: TxEvent[] = [];
    const hashes: string[] = [];
    const h = submit(noAnswer(false), { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { onTxHash: (x) => hashes.push(x) });
    await h.done;
    expect(hashes).toEqual([]);
    expect(replay(events)).toEqual({ name: 'failed', failure: { code: 'pool.Other' } });
  });
});

describe('cancellation before a metadata-hash wallet request', () => {
  const HASH = `0x${'ab'.repeat(32)}`;
  function deferred<T>() {
    let resolve!: (value: T) => void, reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }
  function start(metadataHash: () => Promise<string>, extra = {}) {
    const events: TxEvent[] = [], wallet = vi.fn(async () => ({ id: 1, signature: '0x00' }));
    // The library hands the payload to the signer, which asks the extension.
    const signAndSend = vi.fn(async (address: string, options: Record<string, unknown>) => {
      await (options.signer as { signPayload(p: AskedPayload): Promise<unknown> }).signPayload(asking(address));
      return () => {};
    });
    const deps = { currentHead: vi.fn(async () => 100), onSentBlock: vi.fn(), beforeWallet: vi.fn(), onWalletRequest: vi.fn(), ...extra };
    const h = submit({ signAndSend }, { address: 'es1', signer: { signPayload: wallet } }, registry,
      { feeAsset: null, mortalityBlocks: 64, metadataHash }, (e) => events.push(e), deps);
    return { h, events, signAndSend, deps, wallet };
  }
  test.each(['valid', 'invalid', 'rejected'] as const)('cancel during hash computation suppresses late %s completion', async (result) => {
    const hash = deferred<string>(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const p = start(() => hash.promise); p.h.cancelWatch();
      if (result === 'rejected') hash.reject(new Error('hash unavailable'));
      else hash.resolve(result === 'valid' ? HASH : 'invalid');
      await p.h.done;
      expect(p.events).toEqual([{ type: 'openWallet' }]); expect(error).not.toHaveBeenCalled();
      expect(p.deps.currentHead).not.toHaveBeenCalled(); expect(p.deps.onSentBlock).not.toHaveBeenCalled();
      expect(p.deps.beforeWallet).not.toHaveBeenCalled(); expect(p.deps.onWalletRequest).not.toHaveBeenCalled();
      expect(p.signAndSend).not.toHaveBeenCalled();
    } finally { error.mockRestore(); }
  });
  test.each(['resolved', 'rejected'] as const)('cancel during the head read suppresses late %s completion', async (result) => {
    const head = deferred<number>(), currentHead = vi.fn(() => head.promise);
    const p = start(async () => HASH, { currentHead });
    await Promise.resolve(); expect(currentHead).toHaveBeenCalledOnce(); p.h.cancelWatch();
    if (result === 'resolved') head.resolve(100); else head.reject(new Error('head unavailable'));
    await p.h.done;
    expect(p.events).toEqual([{ type: 'openWallet' }]); expect(p.deps.onSentBlock).not.toHaveBeenCalled();
    expect(p.deps.beforeWallet).not.toHaveBeenCalled(); expect(p.deps.onWalletRequest).not.toHaveBeenCalled();
    expect(p.signAndSend).not.toHaveBeenCalled();
  });
  test('without cancellation the hash, head and final guard precede the wallet request', async () => {
    const hash = deferred<string>(), order: string[] = [];
    const p = start(() => hash.promise, { currentHead: vi.fn(async () => { order.push('head'); return 100; }),
      beforeWallet: vi.fn(() => { order.push('guard'); }), onWalletRequest: vi.fn(() => { order.push('request'); }) });
    p.wallet.mockImplementation(async () => { order.push('wallet'); return { id: 1, signature: '0x00' }; });
    expect(p.signAndSend).not.toHaveBeenCalled(); hash.resolve(HASH); await p.h.done;
    // The guard runs before the library's own reads and again when the extension is asked (issue #202).
    expect(order).toEqual(['head', 'guard', 'guard', 'request', 'wallet']); expect(p.deps.onSentBlock).toHaveBeenCalledExactlyOnceWith(100);
    expect(p.signAndSend).toHaveBeenCalledExactlyOnceWith('es1', expect.objectContaining({ mode: 1, metadataHash: HASH }), expect.any(Function));
    p.h.cancelWatch();
  });
  test.each(['account changed', 'status halted'] as const)('the final guard can refuse after hashing: %s', async (reason) => {
    const hash = deferred<string>(); let allowed = true;
    const p = start(() => hash.promise, { beforeWallet: vi.fn(() => { if (!allowed) throw new Error(reason); }) });
    allowed = false; hash.resolve(HASH); await p.h.done;
    expect(p.deps.beforeWallet).toHaveBeenCalledOnce(); expect(p.deps.onWalletRequest).not.toHaveBeenCalled();
    expect(p.signAndSend).not.toHaveBeenCalled(); expect(p.events.at(-1)).toMatchObject({ type: 'thrown' });
  });
  test.each(['invalid', 'rejected'] as const)('without cancellation a %s hash still reports failure', async (result) => {
    const hash = deferred<string>(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const p = start(() => hash.promise);
      if (result === 'rejected') hash.reject(new Error('hash unavailable')); else hash.resolve('invalid');
      await p.h.done;
      expect(p.events).toHaveLength(2); expect(p.events.at(-1)).toMatchObject({ type: 'thrown' });
      expect(error).toHaveBeenCalledOnce(); expect(p.signAndSend).not.toHaveBeenCalled(); expect(p.deps.currentHead).not.toHaveBeenCalled();
    } finally { error.mockRestore(); }
  });
});

describe('a head subscription that arrives after cancellation', () => {
  for (const finish of ['cancel', 'finalized'] as const) test.each([false, true])(`late subscription after ${finish} is released once even if cleanup throws: %s`, async (throws) => {
    const events: TxEvent[] = [], txCleanup = vi.fn();
    let release!: (cleanup: () => void) => void, reportHead!: (n: number) => void, reportTx!: (r: ResultLike) => void;
    const headCleanup = vi.fn(() => { if (throws) throw new Error('cleanup failed'); });
    const subscribeHeads = vi.fn((cb: (n: number) => void) => {
      reportHead = cb; return new Promise<() => void>((resolve) => { release = resolve; });
    });
    const h = submit({ signAndSend: async (_address, _options, cb) => { reportTx = cb; return txCleanup; } }, { address: 'es1', signer: {} }, registry,
      { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { currentHead: async () => 100, subscribeHeads });
    await Promise.resolve(); await Promise.resolve(); expect(subscribeHeads).toHaveBeenCalledOnce();
    if (finish === 'cancel') h.cancelWatch();
    else reportTx({ status: status('Finalized'), events: [ev('system', 'ExtrinsicSuccess')] });
    h.cancelWatch(); expect(txCleanup).toHaveBeenCalledOnce();
    reportHead(500); release(headCleanup); await h.done;
    expect(headCleanup).toHaveBeenCalledOnce();
    reportHead(500); h.cancelWatch(); expect(headCleanup).toHaveBeenCalledOnce();
    expect(events.map((e) => e.type)).toEqual(finish === 'cancel' ? ['openWallet'] : ['openWallet', 'finalized']);
  });
  test('a live head subscription remains active until cancellation', async () => {
    const cleanup = vi.fn(); let release!: (cleanup: () => void) => void;
    const h = submit({ signAndSend: async () => () => {} }, { address: 'es1', signer: {} }, registry,
      { feeAsset: null, mortalityBlocks: 64 }, () => {}, { currentHead: async () => 100,
        subscribeHeads: () => new Promise<() => void>((resolve) => { release = resolve; }) });
    await Promise.resolve(); await Promise.resolve(); release(cleanup); await h.done;
    expect(cleanup).not.toHaveBeenCalled(); h.cancelWatch(); expect(cleanup).toHaveBeenCalledOnce();
  });
});

// Test gap 1 (review of 25 Nov 2026). The library hands the wallet's signer one payload and sends
// what comes back; when the signer throws it sends nothing (proved with the real api in
// test/e2eSupport/fakeNode.test.ts). This double does the same with a real payload and real bytes.
describe('a wallet that hands back its own signed transaction', () => {
  const FIX = loadFixture(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  let wallet: E2eWallet; let chain: TypeRegistry; let asked: SignerPayloadJSON; let askedUsdtFee: SignerPayloadJSON; let remark: `0x${string}`;
  beforeAll(async () => {
    wallet = await e2eWallet(FIX);
    installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
    chain = new TypeRegistry();
    const metadata = new Metadata(chain, (FIX.metadataAtVersion['16'] ?? FIX.metadata) as `0x${string}`);
    chain.setMetadata(metadata);
    const calls: any = expandMetadata(chain, metadata).tx;
    remark = calls.system.remark('0x00').toHex();
    const payload = (fee: unknown): SignerPayloadJSON => chain.createType('SignerPayload', {
      address: wallet.address, blockHash: `0x${'42'.repeat(32)}`, blockNumber: 100, era: chain.createType('ExtrinsicEra', { current: 100, period: 64 }),
      genesisHash: FIX.genesisHash, method: calls.assetConversion.swapExactTokensForTokens(['Native', { WithId: 777001 }], 10n ** 13n, 1n, wallet.address, true),
      nonce: 5, runtimeVersion: { specVersion: FIX.specVersion, transactionVersion: 3 }, signedExtensions: chain.signedExtensions, tip: 0, version: 4,
      withSignedTransaction: true, assetId: fee,
    }).toPayload();
    asked = payload(null);
    askedUsdtFee = payload({ WithId: 777001 });
  });

  /** One submit through a double of the library's signer step; `sign` is the wallet's signPayload. */
  async function sendWith(sign: (p: SignerPayloadJSON) => unknown, payload = asked) {
    const sent: unknown[] = [], hashes: string[] = [], events: TxEvent[] = [];
    const library = {
      async signAndSend(_address: string, options: Record<string, unknown>, cb: (r: ResultLike) => void) {
        // A new object each call, as the library's toPayload() makes one.
        sent.push(await (options.signer as { signPayload(p: SignerPayloadJSON): Promise<unknown> }).signPayload({ ...payload }));
        queueMicrotask(() => cb({ status: status('Ready'), events: [] }));
        return () => {};
      },
    };
    await submit(library, { address: wallet.address, signer: { signPayload: async (p: SignerPayloadJSON) => sign(p) } }, chain,
      { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { onTxHash: (h) => hashes.push(h) }).done;
    await new Promise((r) => setTimeout(r, 0));
    return { sent, hashes, state: replay(events) };
  }

  test('a signed transaction from the wallet with another era, tip, nonce or fee asset is refused before it is sent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const changes: Record<string, Partial<SignerPayloadJSON>> = {
        'an era of 4096 blocks': { era: chain.createType('ExtrinsicEra', { current: 100, period: 4096 }).toHex() },
        'no expiry': { era: '0x00', blockHash: FIX.genesisHash as `0x${string}` },
        'a 5 PDEX tip': { tip: chain.createType('Balance', 5n * 10n ** 12n).toHex() },
        'the next nonce': { nonce: chain.createType('Index', 6).toHex() },
        'the fee in tUSDT': { assetId: chain.createType('Option<TAssetConversion>', { WithId: 777001 }).toHex() as never },
        'another call': { method: remark },
      };
      const refused = async (what: string, sign: (p: SignerPayloadJSON) => unknown, payload = asked) => {
        const r = await sendWith(sign, payload);
        expect(r.sent, what).toEqual([]);
        expect(r.hashes, what).toEqual([]);
        expect(r.state, what).toEqual({ name: 'failed', failure: { code: 'sign.WalletChanged' } });
      };
      for (const [what, change] of Object.entries(changes)) await refused(what, (p) => wallet.signTransaction(p, change));
      await refused('bytes that are no transaction', () => ({ id: 1, signature: '0x00', signedTransaction: '0x1234' }));
      await refused('the fee in PDEX where tUSDT was asked', (p) => wallet.signTransaction(p, { assetId: null as never }), askedUsdtFee);
      expect(error).toHaveBeenCalledTimes(8);
      // The same wallet, faithful, with the fee in PDEX and in tUSDT: sent as it is.
      for (const payload of [asked, askedUsdtFee]) {
        const kept = await sendWith((p) => wallet.signTransaction(p), payload);
        expect(kept.sent).toHaveLength(1);
        expect(kept.state.name).toBe('broadcast');
      }
    } finally { error.mockRestore(); }
  });

  // Review of #86, P1: the wallet is handed the payload object itself, so an edit in place must not change what it is held to.
  test('a wallet that edits the payload it was handed and signs the edit is refused before it is sent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = await sendWith((p) => wallet.signTransaction(Object.assign(p, { era: '0x00', blockHash: FIX.genesisHash as `0x${string}` })));
      expect(r.sent).toEqual([]);
      expect(r.hashes).toEqual([]);
      expect(r.state).toEqual({ name: 'failed', failure: { code: 'sign.WalletChanged' } });
      expect(error).toHaveBeenCalledTimes(1);
    } finally { error.mockRestore(); }
  });

  // Review of #86, P2: a runtime without ChargeAssetTxPayment has no fee asset field at all, which is the native fee.
  test('on a runtime without ChargeAssetTxPayment, a faithful wallet-built transaction is sent as it is', async () => {
    const layout = chain.signedExtensions.map((x) => (x === 'ChargeAssetTxPayment' ? 'ChargeTransactionPayment' : x));
    const plain = new TypeRegistry();
    plain.setMetadata(new Metadata(plain, (FIX.metadataAtVersion['16'] ?? FIX.metadata) as `0x${string}`), layout);
    const kept: string[] = [], changed: string[][] = [];
    const signer = checkedSigner({ signPayload: async (q: SignerPayloadJSON) => wallet.signTransaction(q) }, plain, (h) => kept.push(h), (f) => changed.push(f)) as { signPayload(q: SignerPayloadJSON): Promise<{ signedTransaction: string }> };
    const r = await signer.signPayload({ ...asked, signedExtensions: layout });
    const tx = plain.createType('Extrinsic', r.signedTransaction);
    expect(tx.assetId).toBeUndefined();
    expect(changed).toEqual([]);
    expect(kept).toEqual([tx.hash.toHex()]);
  });

  // Review of #86, third round: a wallet that switches accounts during the approval signs with the other account. With
  // the same nonce every other field matches, so the account is compared by its bytes, whatever its SS58 prefix.
  test('a signed transaction from another account with the same nonce is refused before it is sent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const other = new Keyring({ type: 'sr25519', ss58Format: 88 }).addFromUri('//polkapool-other-account');
      const r = await sendWith((p) => {
        const { signature } = chain.createType('ExtrinsicPayload', p, { version: p.version }).sign(other);
        const tx = chain.createType('Extrinsic', chain.createType('Call', p.method), { version: p.version });
        tx.addSignature(other.address, signature, p as never);
        return { id: 1, signature, signedTransaction: tx.toHex() };
      });
      expect(r.sent).toEqual([]);
      expect(r.hashes).toEqual([]);
      expect(r.state).toEqual({ name: 'failed', failure: { code: 'sign.WalletChanged' } });
      expect(error).toHaveBeenCalledTimes(1);
    } finally { error.mockRestore(); }
  });

  test('the same account under another SS58 prefix is sent as it is', async () => {
    const elsewhere = encodeAddress(decodeAddress(wallet.address), 0);
    const r = await sendWith((p) => wallet.signTransaction({ ...p, address: wallet.address }), { ...asked, address: elsewhere });
    expect(r.sent).toHaveLength(1);
    expect(r.state.name).toBe('broadcast');
  });

  // Review of #86, third round: the app reads the head, then the library reads its own signing header. Blocks produced
  // between the two reads start the transaction's era later, so the watch and the record count from the era it carries.
  test('blocks produced between the app reading the head and the library reading its signing header: the watch and the record count from the era the transaction carries', async () => {
    const at = (n: number): SignerPayloadJSON => ({ ...asked, blockNumber: chain.createType('BlockNumber', n).toHex(), era: chain.createType('ExtrinsicEra', { current: n, period: 64 }).toHex() });
    const watch = async (payload: SignerPayloadJSON) => {
      let head: ((n: number) => void) | null = null;
      const events: TxEvent[] = [], sent: number[] = [];
      const library = {
        async signAndSend(_a: string, options: Record<string, unknown>, cb: (r: ResultLike) => void) {
          await (options.signer as { signPayload(p: SignerPayloadJSON): Promise<unknown> }).signPayload({ ...payload });
          queueMicrotask(() => cb({ status: status('Ready'), events: [] }));
          return () => {};
        },
      };
      await submit(library, { address: wallet.address, signer: { signPayload: async (p: SignerPayloadJSON) => wallet.signPayload(p) } }, chain,
        { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e),
        { currentHead: async () => 100, onSentBlock: (n) => sent.push(n), subscribeHeads: async (cb) => { head = cb; return () => { head = null; }; } }).done;
      await new Promise((r) => setTimeout(r, 0));
      return { sent, state: () => replay(events), head: (n: number) => (head as unknown as (n: number) => void)(n) };
    };
    const later = await watch(at(110));
    expect(later.sent).toEqual([100, 110]);
    later.head(165); // past the app's own read plus 64 blocks, inside the era
    expect(later.state().name).toBe('broadcast');
    later.head(175);
    expect(later.state()).toEqual({ name: 'unconfirmed', note: 'expiryCheck' });
    // An immortal payload (a chain at its first block) has no era to count from: the app's own read stays.
    expect((await watch({ ...asked, era: '0x00' })).sent).toEqual([100]);
  });

  test('the SDK receives a snapshot of the checked transaction even if the wallet reuses its buffer', async () => {
    const made = wallet.signTransaction(asked);
    const hex = String(made.signedTransaction);
    const bytes = hexToU8a(hex);
    const read = vi.fn(() => bytes);
    const result = { id: made.id, signature: made.signature, get signedTransaction() { return read(); } };
    const kept = vi.fn();
    const signer = checkedSigner({ signPayload: async () => result }, chain, kept, vi.fn()) as {
      signPayload(p: SignerPayloadJSON): Promise<unknown>;
    };
    const snapshot = await signer.signPayload(asked);
    bytes.fill(0);
    expect(snapshot).toEqual({ id: made.id, signature: made.signature, signedTransaction: hex });
    expect(read).toHaveBeenCalledOnce();
    expect(kept).toHaveBeenCalledExactlyOnceWith(chain.createType('Extrinsic', hex).hash.toHex());
  });

  test('a signature-only snapshot stays signature-only when the wallet reuses its result object', async () => {
    const signature = wallet.signPayload(asked);
    const result = { ...signature };
    const r = await sendWith(() => result);
    result.signedTransaction = '0x00';
    expect(r.sent).toEqual([signature]);
    expect(r.hashes).toEqual([]);
  });

  test('a wallet that answers with an empty signed transaction is a signature-only wallet, as the library reads it', async () => {
    for (const empty of [null, '']) {
      const r = await sendWith((p) => ({ ...wallet.signPayload(p), signedTransaction: empty }));
      expect(r.sent, String(empty)).toHaveLength(1);
      expect(r.state.name).toBe('broadcast');
    }
  });

  test('a raw-only signer receives the same bytes as the SDK and supplies only a signature', async () => {
    const payload = chain.createType('SignerPayload', {
      ...askedUsdtFee, runtimeVersion: { specVersion: FIX.specVersion, transactionVersion: 3 },
      metadataHash: FIX.genesisHash, mode: 1,
    });
    const start = vi.fn();
    const wallet = {
      id: 42,
      async signRaw(raw: unknown) {
        expect(start).toHaveBeenCalledWith(100);
        expect(raw).toEqual(payload.toRaw());
        return { id: this.id, signature: '0x00', signedTransaction: 'unused on raw signers' };
      },
    };
    const wrapped = checkedSigner(wallet, chain, vi.fn(), vi.fn(), start) as { signPayload(p: SignerPayloadJSON): Promise<unknown> };
    expect(await wrapped.signPayload(payload.toPayload())).toEqual({ id: 42, signature: '0x00' });
  });

  // Issue #202: the extension's other signing method, through the signer the library calls and through the passthrough.
  test.each(['signPayload', 'raw fallback', 'signRaw'])('%s: after one minute a late answer never reaches send', async route => {
    vi.useFakeTimers();
    try {
      const payload = chain.createType('SignerPayload', { ...asked, runtimeVersion: { specVersion: FIX.specVersion, transactionVersion: 3 } });
      let answer!: () => void;
      const wait = () => new Promise(resolve => { answer = () => resolve({ id: 1, signature: '0x00' }); });
      const signer = route === 'signPayload' ? { signPayload: wait } : { signRaw: wait };
      const sent = vi.fn(), events: TxEvent[] = [];
      const handle = submit({
        async signAndSend(_address, options) {
          const guard = options.signer as { signPayload(p: unknown): Promise<unknown>; signRaw(p: unknown): Promise<unknown> };
          await (route === 'signRaw' ? guard.signRaw(payload.toRaw()) : guard.signPayload(payload.toPayload()));
          sent();
          return () => {};
        },
      }, { address: wallet.address, signer }, chain, { feeAsset: null, mortalityBlocks: 64 }, e => events.push(e));
      await vi.advanceTimersByTimeAsync(59999);
      expect(events).toEqual([{ type: 'openWallet' }]);
      await vi.advanceTimersByTimeAsync(1);
      expect(replay(events)).toEqual({ name: 'failed', failure: { code: 'sign.WalletTimeout' } });
      await handle.done;
      answer();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).not.toHaveBeenCalled();
      expect(events).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  test.each(['signPayload', 'signRaw'] as const)('a raw-only extension reached through %s: checked again after the library\'s reads, asked only when the check passes', async (via) => {
    const payload = chain.createType('SignerPayload', { ...asked, runtimeVersion: { specVersion: FIX.specVersion, transactionVersion: 3 } });
    const run = async (haltDuringReads: boolean) => {
      const order: string[] = [], events: TxEvent[] = [];
      let halted = false;
      const extension = { async signRaw() { order.push('signRaw'); return { id: 1, signature: '0x00' }; } };
      const library = {
        async signAndSend(_a: string, options: Record<string, unknown>, cb: (r: ResultLike) => void) {
          await Promise.resolve(); // the nonce, header and runtime version
          halted = haltDuringReads;
          const signer = options.signer as { signPayload(p: unknown): Promise<unknown>; signRaw(p: unknown): Promise<unknown> };
          await (via === 'signPayload' ? signer.signPayload(payload.toPayload()) : signer.signRaw(payload.toRaw()));
          queueMicrotask(() => cb({ status: status('Ready'), events: [] }));
          return () => {};
        },
      };
      await submit(library, { address: wallet.address, signer: extension }, chain, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
        beforeWallet: () => { order.push('check'); if (halted) throw new Error('move.paused'); },
        onWalletRequest: () => { order.push('request'); },
      }).done;
      await new Promise((r) => setTimeout(r, 0));
      return { order, state: replay(events) };
    };
    expect(await run(false)).toEqual({ order: ['check', 'check', 'request', 'signRaw'], state: { name: 'broadcast' } });
    expect(await run(true)).toEqual({ order: ['check', 'check'], state: { name: 'failed', failure: { code: 'pool.Other' } } });
  });

  // Issue #202 review: nothing is awaited between the last check and the extension call, on any signing route. The check
  // marks the state it read as current and queues its own invalidation; the extension must see it still current. Any await
  // in between lets the queued microtask run first; the setTimeout variant also covers a wait on the event loop.
  const signingRoutes = ['signPayload', 'signPayload on a raw-only extension', 'signRaw'] as const;
  const queueLater = { queueMicrotask: (f: () => void) => queueMicrotask(f), 'setTimeout(0)': (f: () => void) => { setTimeout(f, 0); } };
  test.each(signingRoutes.flatMap((route) => (['queueMicrotask', 'setTimeout(0)'] as const).map((later) => [route, later] as const)))(
    'through %s, the extension is asked in the same turn as the last check (cleared by %s)', async (route, later) => {
      let current = false;
      const seen: boolean[] = [];
      const ask = async () => { seen.push(current); return { id: 1, signature: '0x00' }; };
      const extension = route === 'signPayload' ? { signPayload: ask } : { signRaw: ask };
      const wrapped = checkedSigner(extension, chain, () => {}, () => {}, () => {}, {
        check: () => { current = true; queueLater[later](() => { current = false; }); },
      }) as { signPayload(p: SignerPayloadJSON): Promise<unknown>; signRaw(p: unknown): Promise<unknown> };
      await (route === 'signRaw' ? wrapped.signRaw({ address: wallet.address, data: '0x00', type: 'bytes' }) : wrapped.signPayload({ ...asked }));
      expect(seen).toEqual([true]);
    });

  test('the checked signer keeps the wallet\'s signRaw and update, called on the wallet itself', async () => {
    const seen: unknown[] = [];
    const extension = { tag: 'ext', async signPayload() { return { id: 1, signature: '0x00' }; }, async signRaw(this: { tag: string }, p: unknown) { seen.push([this.tag, p]); return { id: 2 }; }, update(this: { tag: string }, id: number) { seen.push([this.tag, id]); } };
    const wrapped = checkedSigner(extension, chain, () => {}, () => {}) as typeof extension;
    expect(await wrapped.signPayload()).toEqual({ id: 1, signature: '0x00' });
    expect(await wrapped.signRaw('raw')).toEqual({ id: 2 });
    wrapped.update(7);
    expect(seen).toEqual([['ext', 'raw'], ['ext', 7]]);
    expect(Object.keys(checkedSigner({ signPayload: extension.signPayload }, chain, () => {}, () => {}) as object)).toEqual(['signPayload']);
  });
  test.each([null, {}, { signPayload: 'no', signRaw: 3 }])('a signer without either method refuses inside the guard (%j)', async signer => {
    const check = vi.fn(), requested = vi.fn();
    const wrapped = checkedSigner(signer, chain, () => {}, () => {}, undefined, { check, requested }) as {
      signPayload(): Promise<unknown>; signRaw(): Promise<unknown>;
    };
    expect(wrapped).toMatchObject({ signPayload: expect.any(Function), signRaw: expect.any(Function) });
    await expect(wrapped.signPayload()).rejects.toThrow('No wallet signing method');
    check.mockImplementation(() => { throw new Error('paused'); });
    await expect(wrapped.signRaw()).rejects.toThrow('paused');
    expect(check).toHaveBeenCalledTimes(2);
    expect(requested).not.toHaveBeenCalled();
  });
});
