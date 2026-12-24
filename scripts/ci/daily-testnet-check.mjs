// Public reads only. This command can be run locally. The separate reporting
// job is the only place with permission to comment on #157.
import { dailyCheck } from './lib/daily.mjs';

const d = dailyCheck({ name: 'testnet', network: 'polkadex-testnet', site: 'https://swap-testnet.polkadex.ee' });

await d.finish(async () => {
  await d.inLiveRelease(async (release) => {
    await d.read('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], release);
    d.run('bash', ['scripts/release/build.sh'], release);
    await d.read('bash', ['scripts/release/verify-live.sh', 'testnet', '--daily', release]);
  });
  await d.read('node', ['--no-warnings', '--experimental-strip-types', 'scripts/spikes/bridge-live-roundtrip.mjs',
    '--checks-only', '--sepolia-rpc', 'https://sepolia.gateway.tenderly.co', '--relayer-hours', '336', '--relayer-max-age-hours', '336']);
  await d.unchanged();
});
