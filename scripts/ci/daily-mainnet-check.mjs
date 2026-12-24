// Public reads only. This command can be run locally. The separate reporting
// job is the only place with permission to comment on #496.
import { dailyCheck } from './lib/daily.mjs';

const d = dailyCheck({ name: 'mainnet', network: 'polkadex', site: 'https://swap.polkadex.ee' });

await d.finish(async () => {
  // Every mainnet release has a vX.Y.Z-mainnet tag (docs/RELEASE.md section 6a). Until the first one the address
  // shows the look-only preview. After it, a live commit without a signed tag is a failure.
  if (d.run('git', ['tag', '-l', 'v*-mainnet']).trim() === '') return 'SKIP';
  await d.inLiveRelease(async (release) => {
    // check-tag.sh reads main under the name the release Mac uses. In the workflow HEAD is main; never touch it locally.
    if (process.env.GITHUB_ACTIONS === 'true') d.run('git', ['update-ref', 'refs/remotes/main/main', 'HEAD']);
    d.run('bash', ['scripts/release/check-tag.sh', 'mainnet'], release);
    await d.read('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], release);
    d.run('bash', ['scripts/release/build.sh'], release);
    await d.read('bash', ['scripts/release/verify-live.sh', 'mainnet', '--daily', release]);
    // The settings of the live release against the chain: assets, pool, quotes and fee.
    await d.read('node', ['--no-warnings', '--experimental-strip-types', 'scripts/spikes/mainnet-smoke.mjs', '--network', 'polkadex'], release);
  });
  await d.unchanged();
});
