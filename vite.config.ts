import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { getNetwork, parseNetworkId, type PolkadexNetworkConfig } from './src/config/networks.ts';
import { withRpcOverride } from './src/config/rpcOverride.ts';
import { cspForCommand } from './src/config/csp.ts';
import { COPY } from './src/copy/en.ts';

// One build per network (LLD 8.1). P0 builds are testnet; NETWORK=polkadex
// builds the mainnet variant, which fails closed at start while mainnet
// values are null, and which scripts/guards/mainnet-nulls.sh refuses to release.
const networkId = parseNetworkId(process.env.NETWORK ?? 'polkadex-testnet');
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

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// CSP meta (generated from the network config, so connect-src follows it;
// strict for every build, relaxed for styles, the refresh preamble and HMR in
// `npm run dev` only, see src/config/csp.ts) and static link-preview tags (UX rule 9.8: a runtime title is invisible to
// previews).
function staticHead(net: Readonly<PolkadexNetworkConfig>): Plugin {
  let command: 'build' | 'serve' = 'build';
  return {
    name: 'polkapool-static-head',
    configResolved(config) {
      command = config.command;
    },
    transformIndexHtml(html) {
      const title = net.isTestnet ? COPY['app.titleTestnet'].replace('{app}', COPY['app.name']) : COPY['app.name'];
      return html
        .replace('%CSP%', escapeAttr(cspForCommand(command, net)))
        .replaceAll('%TITLE%', escapeAttr(title))
        .replaceAll('%DESCRIPTION%', escapeAttr(COPY['app.description']))
        .replaceAll('%SITE_URL%', escapeAttr(net.siteUrl));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_POLKADEX_RPC_URL');
  const rpc = process.env.VITE_POLKADEX_RPC_URL ?? env.VITE_POLKADEX_RPC_URL ?? null;
  // Throws for a mainnet build with the override set (testnet only).
  const net = withRpcOverride(getNetwork(networkId), rpc);
  if (rpc?.trim()) process.stdout.write(`[polkapool] ${networkId}: RPC override VITE_POLKADEX_RPC_URL=${rpc.trim()}\n`);
  return {
  base: './',
  plugins: [react(), staticHead(net)],
  define: {
    __NETWORK_ID__: JSON.stringify(networkId),
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit),
    __POLKADEX_RPC_URL__: JSON.stringify(rpc),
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
