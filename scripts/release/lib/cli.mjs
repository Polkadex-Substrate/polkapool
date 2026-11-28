// Shared helpers for the status command line scripts. Kept out of the pure
// modules because they touch the terminal, the file system and the process.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_PASSPHRASE_CHARS } from './status.ts';
import { STATUS_KEY_SLOTS, statusKeysFrom, statusKeysProblem } from '../../../src/config/statusKeys.ts';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** @param {string} msg @returns {never} */
export function die(msg) {
  process.stderr.write(`ERROR: ${msg}\n`);
  process.exit(1);
}

/** @param {string} msg */
export function note(msg) {
  process.stderr.write(`${msg}\n`);
}

/** @param {string} path @param {string} what @returns {string} */
export function readText(path, what) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return die(`cannot read ${what} at ${path}`);
  }
}

/**
 * Write a new file (never overwrite) or print to stdout when no path is given.
 * @param {string | undefined | null} path @param {string} text @param {number} [mode]
 */
export function writeNew(path, text, mode = 0o644) {
  if (!path) {
    process.stdout.write(text);
    return;
  }
  try {
    writeFileSync(path, text, { flag: 'wx', mode });
  } catch (e) {
    die(e instanceof Error && 'code' in e && e.code === 'EEXIST' ? `${path} already exists; choose a new file name` : `cannot write ${path}`);
  }
}

/**
 * True when path is inside this repository or any git work tree.
 * @param {string} path @returns {boolean}
 */
export function insideGitTree(path) {
  const abs = resolve(path);
  const rel = relative(REPO_ROOT, abs);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return true;
  try {
    execFileSync('git', ['-C', dirname(abs), 'rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

/**
 * The status public keys for a network: from src/config/statusKeys.ts, or,
 * for a drill or a test only, from --keys a,b,c (announced on stderr).
 * @param {'polkadex-testnet' | 'polkadex'} network @param {string | undefined} [keysFlag]
 * @returns {import('../../../src/config/statusKeys.ts').StatusKeys}
 */
export function resolveKeys(network, keysFlag) {
  if (keysFlag) {
    const parts = keysFlag.split(',').map((s) => s.trim());
    const [k0, k1, k2] = parts;
    if (parts.length !== 3 || k0 === undefined || k1 === undefined || k2 === undefined) {
      die('--keys needs exactly three comma-separated public keys');
    }
    const slots = /** @type {[string, string, string]} */ ([k0, k1, k2]);
    const problem = statusKeysProblem(network, slots);
    if (problem) die(problem.replace(/; fill after ceremony.*$/, ''));
    note('DRILL: using the public keys given with --keys, not the ones in src/config/statusKeys.ts. The app accepts only the configured keys.');
    return keysOrDie(slots);
  }
  const problem = statusKeysProblem(network);
  if (problem) die(problem);
  return keysOrDie(STATUS_KEY_SLOTS[network]);
}

/**
 * statusKeysProblem has already refused empty slots, so null cannot happen here; the
 * check lets the type say so.
 * @param {import('../../../src/config/statusKeys.ts').StatusKeySlots} slots
 * @returns {import('../../../src/config/statusKeys.ts').StatusKeys}
 */
function keysOrDie(slots) {
  const keys = statusKeysFrom(slots);
  if (keys === null) die('the status public keys are empty');
  return keys;
}

/** @param {string | undefined} v @returns {'polkadex-testnet' | 'polkadex'} */
export function parseNetwork(v) {
  if (v !== 'polkadex-testnet' && v !== 'polkadex') die('--network must be polkadex-testnet or polkadex');
  return v;
}

/**
 * Read a line from the terminal without echoing it. Refuses when stdin is not a terminal.
 * @param {string} prompt @returns {Promise<string>}
 */
export function askHidden(prompt) {
  if (!process.stdin.isTTY) die('a passphrase is needed and this is not an interactive terminal; run the script yourself in Terminal');
  return new Promise((done) => {
    process.stderr.write(prompt);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    /** @param {string} chunk */
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stderr.write('\n');
          done(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/**
 * Ask for a typed confirmation word on the terminal.
 * @param {string} prompt @param {string} word @returns {Promise<boolean>}
 */
export function askConfirm(prompt, word) {
  if (!process.stdin.isTTY) die(`not an interactive terminal; re-run in Terminal, or pass --yes after reading the summary`);
  return new Promise((done) => {
    process.stderr.write(prompt);
    const stdin = process.stdin;
    stdin.setEncoding('utf8');
    // askHidden leaves stdin explicitly paused, and a paused stream stays paused when a data
    // listener is added: resume it, or nothing keeps the event loop alive and Node exits with
    // the top-level await unsettled. Pause again once answered so the process can exit.
    stdin.resume();
    stdin.once('data', (d) => {
      stdin.pause();
      done(String(d).trim() === word);
    });
  });
}

/**
 * Ask twice for a new passphrase (at least MIN_PASSPHRASE_CHARS) without echo.
 * @returns {Promise<string>}
 */
export async function askNewPassphrase() {
  note(`Choose a passphrase of at least ${MIN_PASSPHRASE_CHARS} characters. Write it down and keep it apart from the key file.`);
  const first = await askHidden('New passphrase: ');
  if (first.length < MIN_PASSPHRASE_CHARS) die(`the passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters`);
  const again = await askHidden('Same passphrase again: ');
  if (again !== first) die('the two passphrases differ; nothing was written');
  return first;
}
