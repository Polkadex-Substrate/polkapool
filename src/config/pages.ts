// The app's pages that have a share address (issue #187, DECISIONS 280).
//
// The tabs are hash routes (#/pool), and link preview crawlers drop
// everything after #, so every shared link showed one preview. Each page here
// also has a share address, /<page> (/swap for Swap, whose hash route is #/),
// served as its own file: the app's page with that page's link-preview tags
// and image. Built from the network config and src/copy/en.ts:
// vite.config.ts writes the Swap preview into index.html, which the root keeps;
// scripts/release/postbuild.mjs writes <page>.html from it for each share
// address and copies the network's images (previews/<network>/<page>.png,
// drawn by scripts/previews/render.mjs) to dist/previews/; src/main.tsx
// turns a share address into its hash route before the router starts. The tab
// title (src/App.tsx) takes its names from here too.

import { t, type CopyKey } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from './networks.ts';

type Net = Readonly<PolkadexNetworkConfig>;

/** Each page with a share address: its hash route, its name and its preview text. The faucet is on testnet only. */
export const PAGES = Object.freeze({
  swap: { route: '/', name: 'nav.swap', text: 'preview.swap' },
  pool: { route: '/pool', name: 'nav.pool', text: 'preview.pool' },
  activity: { route: '/activity', name: 'nav.activity', text: 'preview.activity' },
  status: { route: '/status', name: 'nav.status', text: 'preview.status' },
  help: { route: '/help', name: 'nav.help', text: 'preview.help' },
  faucet: { route: '/faucet', name: 'nav.faucet', text: 'preview.faucet' },
} as const satisfies Record<string, { route: string; name: CopyKey; text: CopyKey }>);
export type Page = keyof typeof PAGES;

/** The pages of a network, in tab order. */
export function pagesOf(net: Net): Page[] {
  return (Object.keys(PAGES) as Page[]).filter((p) => p !== 'faucet' || net.isTestnet);
}

/** The name of the page at a hash route of this network, or null when it has none. */
export function routeName(net: Net, route: string): CopyKey | null {
  return pagesOf(net).map((p) => PAGES[p]).find((p) => p.route === route)?.name ?? null;
}

/** The app's name as the tab title and the previews show it. */
export function appTitle(net: Net): string {
  return net.isTestnet ? t('app.titleTestnet', { app: t('app.name') }) : t('app.name');
}

/**
 * Where a share address (/pool, or pool.html on a gateway) goes before the router starts: its page's hash
 * route in the same folder, keeping the query. null when nothing changes: not a share address, or a hash
 * route is already given (it wins, so existing #/ links behave as before).
 */
export function shareTarget(loc: { pathname: string; search: string; hash: string }, net: Net): string | null {
  const m = /^(.*\/)([a-z]+)(?:\.html)?$/.exec(loc.pathname);
  if (!m || loc.hash.length > 1 || !(pagesOf(net) as string[]).includes(m[2]!)) return null;
  return `${m[1]}${loc.search}#${PAGES[m[2] as Page].route}`;
}

/** An attribute value, escaped for HTML. */
export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A page's link preview. The root (index.html) has Swap's, with the root as its address. */
export function preview(net: Net, page: Page, root = false) {
  const p = PAGES[page];
  const text = t(p.text, { usdt: net.assets.USDT?.symbol ?? 'USDT' });
  const title = t('page.title', { page: t(p.name), app: appTitle(net) });
  const description = net.isTestnet ? `${text} ${t('network.testnet.banner')}` : text;
  const url = root ? net.siteUrl : new URL(page, net.siteUrl).href;
  return { title, text, description, url, image: new URL(`previews/${page}.png`, net.siteUrl).href, alt: `${title}. ${description}` };
}

/** The head tags of a page's link preview, as index.html holds them at %PREVIEW%. */
export function previewTags(net: Net, page: Page, root = false): string {
  const v = preview(net, page, root);
  const meta = (attr: 'name' | 'property', key: string, value: string) => `<meta ${attr}="${key}" content="${escapeAttr(value)}" />`;
  return [
    meta('name', 'description', v.description),
    `<link rel="canonical" href="${escapeAttr(v.url)}" />`,
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'Polkadex'),
    meta('property', 'og:title', v.title),
    meta('property', 'og:description', v.description),
    meta('property', 'og:url', v.url),
    meta('property', 'og:image', v.image),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('property', 'og:image:alt', v.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', v.title),
    meta('name', 'twitter:description', v.description),
    meta('name', 'twitter:image', v.image),
    meta('name', 'twitter:image:alt', v.alt),
  ].join('\n    ');
}

/** A share page: the built index.html with the root's preview tags replaced by the page's, and nothing else changed. */
export function sharePage(indexHtml: string, net: Net, page: Page): string {
  const parts = indexHtml.split(previewTags(net, 'swap', true));
  if (parts.length !== 2) throw new Error('index.html does not hold the root link-preview tags exactly once (vite.config.ts writes them)');
  return parts.join(previewTags(net, page));
}

/** The text a page's preview image shows, top to bottom (scripts/previews/render.mjs draws it and writes it into the PNG). */
export function imageText(net: Net, page: Page) {
  const v = preview(net, page);
  return { banner: net.isTestnet ? t('network.testnet.banner') : null, app: t('app.name'), name: t(PAGES[page].name), text: v.text, address: v.url.replace(/^https:\/\//, '') };
}
