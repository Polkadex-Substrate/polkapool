// Public reads only. Run it from a checkout of main. The separate reporting
// job is the only place with permission to comment on #496.
import { dailyCheck } from './lib/daily.mjs';

const site = 'https://swap.polkadex.ee';
const d = dailyCheck({ name: 'mainnet', network: 'polkadex', site,
  failures: /^(FAIL\b|FAILED\b|NOT SET\b|curl:|npm error)/ });

await d.finish(async () => {
  // Every mainnet release has a vX.Y.Z-mainnet tag (docs/RELEASE.md section 6a), newest first here.
  const newest = d.run('git', ['tag', '-l', '--sort=-v:refname', 'v*-mainnet']).trim().split('\n')[0];
  if (newest === '') {
    // Until the first one the address shows the look-only preview, which alone asks search engines to skip it.
    // Anything else there without a tag is a release nobody signed, or the tags are gone.
    const headers = await d.read('curl', ['-fsS', '--max-time', '20', '--head', site + '/']);
    if (/^x-robots-tag: *noindex\s*$/im.test(headers)) return 'SKIP';
    throw new Error('Mainnet serves a release, but no v*-mainnet tag exists');
  }
  await d.inLiveRelease(async (release, commit) => {
    if (d.run('git', ['rev-list', '-n', '1', newest]).trim() !== commit) throw new Error(`The live release is not the newest tag, ${newest}`);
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
