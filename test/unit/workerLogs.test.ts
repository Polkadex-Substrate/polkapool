// What the Worker logs and which settings it has, per environment
// (wrangler.jsonc). Testnet keeps Workers Logs on (DECISIONS 268); mainnet keeps
// only the Worker's own console lines and no invocation logs (DECISIONS 270).
// The faucet relay and every setting it needed are gone: the browser calls the
// faucet host directly (DECISIONS 278, issue 158). The problem report endpoint
// (/api/feedback, DECISIONS 280) runs first on both networks with its own rate
// limit binding; mainnet keeps its log setting.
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

test('no environment has the faucet relay settings: no FAUCET_API var, no /api/faucet route (DECISIONS 278)', () => {
  const config = wranglerConfig();
  for (const where of [config, config.env.testnet, config.env.mainnet]) expect(where.vars).toBeUndefined();
  expect(JSON.stringify(config)).not.toMatch(/faucet/i);
  expect(readFileSync('worker/index.ts', 'utf8')).not.toMatch(/faucet/i);
});

test('the problem report endpoint runs first, and each network has two rate limit bindings, FEEDBACK_LIMIT and FEEDBACK_GLOBAL_LIMIT, each in its own namespace (DECISIONS 280)', () => {
  const config = wranglerConfig();
  expect(config.assets.run_worker_first).toEqual(['/status.json', '/api/feedback']);
  expect(config.ratelimits).toBeUndefined();
  const ids = ['testnet', 'mainnet'].flatMap((env) => {
    const limits = config.env[env].ratelimits;
    expect(limits, env).toHaveLength(2);
    // Cloudflare's binding counts per location over 10 or 60 seconds only; one report a minute per client is the nearest to the CEO's 3 per 10 minutes.
    expect(limits[0], env).toEqual({ name: 'FEEDBACK_LIMIT', namespace_id: expect.stringMatching(/^[1-9][0-9]*$/), simple: { limit: 1, period: 60 } });
    // And at most 10 a minute from everyone together, so many addresses cannot flood the channel.
    expect(limits[1], env).toEqual({ name: 'FEEDBACK_GLOBAL_LIMIT', namespace_id: expect.stringMatching(/^[1-9][0-9]*$/), simple: { limit: 10, period: 60 } });
    return limits.map((x: { namespace_id: string }) => x.namespace_id);
  });
  expect(new Set(ids).size).toBe(4);
  // The faucet relay's old namespace is not reused, so no old counter can carry over.
  expect(ids).not.toContain('9701');
  // The webhook is a secret (wrangler secret put), never a var in this file.
  expect(JSON.stringify(config)).not.toMatch(/hooks\.slack|FEEDBACK_SLACK_WEBHOOK/);
});

test('both networks use the Images decoder and keep bot credentials out of the config', () => {
  const config = wranglerConfig();
  for (const name of ['testnet', 'mainnet']) expect(config.env[name].images).toEqual({ binding: 'IMAGES' });
  expect(JSON.stringify(config)).not.toMatch(/FEEDBACK_SLACK_(BOT_TOKEN|CHANNEL_ID)/);
});
