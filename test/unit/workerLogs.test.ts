// What the Worker logs and which settings it has, per environment
// (wrangler.jsonc). Testnet keeps Workers Logs on (DECISIONS 268); mainnet keeps
// only the Worker's own console lines and no invocation logs (DECISIONS 270).
// The faucet relay and every setting it needed are gone: the browser calls the
// faucet host directly (DECISIONS 278, issue 158).
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';

const wranglerConfig = () => JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
// What wrangler resolves for an environment: observability is inheritable, so an environment without its own key takes the top-level one.
const resolvedLogs = (config: any, env: string) => {
  const own = config.env[env].observability ?? config.observability ?? {};
  return {invocation: own.enabled === true && own.logs?.invocation_logs !== false, console: own.logs?.enabled === true};
};

test('testnet turns Workers observability logs on (it still keeps invocation logs)', () => {
  const config = wranglerConfig();
  expect(config.env.testnet.observability).toMatchObject({enabled: true});
  expect(resolvedLogs(config, 'testnet').invocation).toBe(true);
  expect(config.observability).toBeUndefined();
});

test('mainnet keeps only the Worker console lines: invocation logs off, console logs on, and nothing can turn invocation logs on', () => {
  const config = wranglerConfig();
  expect(config.env.mainnet.observability).toEqual({enabled: true, logs: {enabled: true, invocation_logs: false}});
  expect(resolvedLogs(config, 'mainnet')).toEqual({invocation: false, console: true});
  // a top-level setting would be inherited by an environment that lacks its own, so there must be none
  expect(config.observability).toBeUndefined();
  // the resolver is not fooled: each of these would put invocation logs on for mainnet
  for (const bad of [
    {env: {mainnet: {}}, observability: {enabled: true}},
    {env: {mainnet: {observability: {enabled: true}}}},
    {env: {mainnet: {observability: {enabled: true, logs: {enabled: true}}}}},
    {env: {mainnet: {observability: {enabled: true, logs: {enabled: true, invocation_logs: true}}}}},
  ]) expect(resolvedLogs(bad, 'mainnet').invocation).toBe(true);
});

test('no environment has the faucet relay settings: no rate limit binding, no FAUCET_API var, no /api/faucet route (DECISIONS 278)', () => {
  const config = wranglerConfig();
  expect(config.assets.run_worker_first).toEqual(['/status.json']);
  for (const where of [config, config.env.testnet, config.env.mainnet]) {
    expect(where.ratelimits).toBeUndefined();
    expect(where.vars).toBeUndefined();
  }
  expect(JSON.stringify(config)).not.toMatch(/faucet/i);
  expect(readFileSync('worker/index.ts', 'utf8')).not.toMatch(/faucet/i);
});
