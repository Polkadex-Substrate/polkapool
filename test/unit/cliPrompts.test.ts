// The terminal prompts of the status scripts (scripts/release/lib/cli.mjs), driven with a fake
// terminal. First real signing: after the passphrase prompt the confirmation prompt never saw
// the typed word and Node exited with an unsettled top-level await.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { askConfirm, askHidden } from '../../scripts/release/lib/cli.mjs';

type FakeTty = PassThrough & { isTTY: boolean; setRawMode: ReturnType<typeof vi.fn> };
let tty: FakeTty;
const realStdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;

beforeEach(() => {
  tty = Object.assign(new PassThrough(), { isTTY: true, setRawMode: vi.fn() });
  Object.defineProperty(process, 'stdin', { value: tty, configurable: true });
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  Object.defineProperty(process, 'stdin', realStdin);
  vi.restoreAllMocks();
});

const HUNG = Symbol('hung');
/** Resolves with the promise value, or HUNG when it has not settled after ms. */
function settle<T>(p: Promise<T>, ms = 800): Promise<T | typeof HUNG> {
  return Promise.race([p, new Promise<typeof HUNG>((r) => setTimeout(() => r(HUNG), ms))]);
}
const typeLine = (s: string) => setImmediate(() => tty.write(s));

describe('askConfirm after askHidden (the passphrase prompt pauses the terminal)', () => {
  test('still receives the typed word and resolves true for SIGN', async () => {
    const pass = askHidden('Key passphrase: ');
    typeLine('hunter2-hunter2\n');
    expect(await pass).toBe('hunter2-hunter2');
    const confirm = askConfirm('Type SIGN to sign it: ', 'SIGN');
    typeLine('SIGN\n');
    expect(await settle(confirm)).toBe(true);
  });

  test('resolves false for a wrong word', async () => {
    const pass = askHidden('Key passphrase: ');
    typeLine('x\n');
    await pass;
    const confirm = askConfirm('Type SIGN to sign it: ', 'SIGN');
    typeLine('sign\n');
    expect(await settle(confirm)).toBe(false);
  });

  test('the order of the legacy rewrap path works: passphrase, REWRAP, then a new passphrase', async () => {
    const pass = askHidden('Key passphrase: ');
    typeLine('old\n');
    await pass;
    const confirm = askConfirm('Type REWRAP: ', 'REWRAP');
    typeLine('REWRAP\n');
    expect(await settle(confirm)).toBe(true);
    const fresh = askHidden('New passphrase: ');
    typeLine('brand-new-one\n');
    expect(await settle(fresh)).toBe('brand-new-one');
  });

  test('leaves the terminal paused again, so the process can exit', async () => {
    const pass = askHidden('Key passphrase: ');
    typeLine('x\n');
    await pass;
    const confirm = askConfirm('Type SIGN: ', 'SIGN');
    typeLine('SIGN\n');
    await settle(confirm);
    expect(tty.isPaused()).toBe(true);
    expect(tty.listenerCount('data')).toBe(0);
  });
});

describe('askConfirm twice in a row', () => {
  test('answers each prompt: true for the word, false for anything else', async () => {
    const yes = askConfirm('Type SIGN: ', 'SIGN');
    typeLine('SIGN\n');
    expect(await settle(yes)).toBe(true);
    const no = askConfirm('Type SIGN: ', 'SIGN');
    typeLine('nope\n');
    expect(await settle(no)).toBe(false);
  });
});

describe('askHidden', () => {
  test('raw mode is on while typing and always off after Enter', async () => {
    const pass = askHidden('Passphrase: ');
    typeLine('ab\u007fc\n');
    expect(await pass).toBe('ac');
    expect(tty.setRawMode.mock.calls.map((c) => c[0])).toEqual([true, false]);
  });

  test('Ctrl-C restores raw mode and exits 130', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    const pass = askHidden('Passphrase: ');
    pass.catch(() => {});
    expect(() => tty.emit('data', '\u0003')).toThrow('exit 130');
    expect(exit).toHaveBeenCalledWith(130);
    expect(tty.setRawMode.mock.calls.map((c) => c[0])).toEqual([true, false]);
  });
});
