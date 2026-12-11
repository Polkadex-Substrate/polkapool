import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { buildLine, isFramed, isPathGateway } from './ui/environment.ts';
import { getNetwork } from './config/networks.ts';
import { withRpcOverride } from './config/rpcOverride.ts';
import { validateNetwork } from './config/validate.ts';
import { shareRedirect } from './ui/shareLinks.ts';
import './ui/styles.css';

const build = { version: __APP_VERSION__, commit: __APP_COMMIT__, network: __NETWORK_ID__ };
console.log(buildLine(build));

const net = withRpcOverride(getNetwork(__NETWORK_ID__), __POLKADEX_RPC_URL__);
const check = validateNetwork(net);
if (!check.ok) console.error('[polkapool] config problems, app blocked:', check.problems.join('; '));

// A share address (/pool, issue #187) opens its tab: the URL becomes /#/pool in place, before the router reads it.
// A query string stays in front of the hash route (/pool?ref=x becomes /?ref=x#/pool, DECISIONS 289).
const shared = shareRedirect(net, window.location.pathname, window.location.search, window.location.hash);
if (shared) window.history.replaceState(null, '', shared);

let framed = true;
try { framed = isFramed(window.self, window.top); } catch { framed = true; }

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App
        net={net}
        build={build}
        framed={framed}
        pathGateway={isPathGateway(window.location.pathname)}
        configOk={check.ok}
      />
    </StrictMode>,
  );
}
