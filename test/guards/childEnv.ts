// The environment of every script a guard test starts. Built from nothing
// (an allowlist), never from process.env: a release run (deploy-cloudflare.sh
// starts `npm test`) or a person's shell (direnv, TOKEN_FROM_KEYCHAIN=1,
// CLOUDFLARE_ACCOUNT_ID, a Keychain-backed HOME) must not change what a test
// sees. Only PATH, a HOME that is an empty temp folder, TMPDIR and a fixed
// locale come from here; each test adds the rest.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let home: string | undefined;

export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  home ??= mkdtempSync(join(tmpdir(), 'polkapool-childhome-'));
  const e: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', HOME: home, TMPDIR: tmpdir(), LC_ALL: 'C' };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) e[k] = v;
  return e;
}
