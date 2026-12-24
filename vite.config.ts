import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { previewProblems } from './src/config/validate.ts';
import { getNetwork, parseNetworkId, type PolkadexNetworkConfig } from './src/config/networks.ts';
import { withRpcOverride } from './src/config/rpcOverride.ts';
import { cspForCommand } from './src/config/csp.ts';
import { escapeAttr, renderPage, shareFiles, sharePage } from './src/ui/shareLinks.ts';

// One build per network (LLD 8.1). P0 builds are testnet; NETWORK=polkadex
// builds the mainnet variant, which fails closed at start while mainnet
// values are null, and which scripts/guards/mainnet-nulls.sh refuses to release.
const networkId = parseNetworkId(process.env.NETWORK ?? 'polkadex-testnet');
const mainnetPreview = process.env.MAINNET_PREVIEW === '1';
if (!networkId) throw new Error(`NETWORK must be polkadex or polkadex-testnet, got ${process.env.NETWORK}`);

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

function gitCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}
const commit = process.env.APP_COMMIT ?? gitCommit();

// CSP meta (generated from the network config, so connect-src follows it;
// strict for every build, relaxed for styles, the refresh preamble and HMR in
// `npm run dev` only, see src/config/csp.ts) and static link-preview tags (UX rule 9.8: a runtime title is invisible to
// previews). A build renders the template once per page (issue #187, DECISIONS 285, src/ui/shareLinks.ts):
// index.html, one share page per tab (pool.html, served at /pool) and this network's preview images as
// og/<tab>.png. The pages differ only in their head values, so every page loads the same bundle under the same CSP.
// enforce 'post': generateBundle then runs after Vite has written index.html with its script tags.
function staticHead(net: Readonly<PolkadexNetworkConfig>): Plugin {
  let command: 'build' | 'serve' = 'build';
  return {
    name: 'polkapool-static-head',
    enforce: 'post',
    configResolved(config) {
      command = config.command;
    },
    transformIndexHtml(html) {
      const withCsp = html.replace('%CSP%', escapeAttr(cspForCommand(command, net)));
      // A build keeps the page placeholders until generateBundle renders each page from the finished template.
      return command === 'build' ? withCsp : renderPage(withCsp, sharePage(net, null));
    },
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset') throw new Error('polkapool-static-head: vite wrote no index.html asset');
      const template = String(index.source);
      for (const f of shareFiles(template, net, (path) => readFileSync(new URL(`./${path}`, import.meta.url)))) {
        if (f.fileName === 'index.html') index.source = f.source;
        else this.emitFile({ type: 'asset', fileName: f.fileName, source: f.source });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_POLKADEX_RPC_URL');
  const rpc = process.env.VITE_POLKADEX_RPC_URL ?? env.VITE_POLKADEX_RPC_URL ?? null;
  // Throws for a mainnet build with the override set (testnet only).
  const net = withRpcOverride(getNetwork(networkId), rpc);
  // The look-only mainnet preview (docs/RELEASE.md section 11a) stops here as soon as the config could trade.
  const refused = mainnetPreview ? previewProblems(net) : [];
  if (refused.length > 0) throw new Error(`MAINNET_PREVIEW refused: ${refused.join('; ')}`);
  if (rpc?.trim()) process.stdout.write(`[polkapool] ${networkId}: RPC override VITE_POLKADEX_RPC_URL=${rpc.trim()}\n`);
  return {
  base: './',
  plugins: [react(), staticHead(net)],
  define: {
    __NETWORK_ID__: JSON.stringify(networkId),
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit),
    __POLKADEX_RPC_URL__: JSON.stringify(rpc),
    __MAINNET_PREVIEW__: JSON.stringify(mainnetPreview),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    modulePreload: { polyfill: false },
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: { port: 5173, strictPort: true },
  };
});
