// Share addresses for the tabs (issue #187, DECISIONS 285 and 289).
//
// The tabs are hash routes (/#/pool). Link-preview crawlers drop the fragment, so a shared /#/pool previews as
// the root page. Each tab therefore has a share address, /pool, served from a static page that the release
// build makes from the same index.html template (vite.config.ts): the same app bundle and CSP, with that tab's
// title, description and preview image in the head. Opening it starts the app, which replaces /pool with
// /#/pool before anything renders (main.tsx, history.replaceState: no reload and no inline script, which the
// CSP forbids). The Faucet tab exists on testnet only, so mainnet has no /faucet page or image.
//
// Pure: no DOM, no file access. The build passes the image reader; main.tsx passes the location.
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { t, type CopyKey } from '../copy/en.ts';

export type ShareTab = 'swap' | 'pool' | 'activity' | 'status' | 'help' | 'faucet';
const ALL_TABS: readonly ShareTab[] = Object.freeze(['swap', 'pool', 'activity', 'status', 'help', 'faucet']);

/** The size every preview image is drawn at (cto-team design/polkapool-og). */
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

type ShareNet = Pick<PolkadexNetworkConfig, 'isTestnet' | 'siteUrl' | 'assets'>;

// The names the app shows for its tabs, so a share card and the app say the same (DECISIONS 289).
const PAGE_NAME: Readonly<Record<ShareTab, CopyKey>> = {
  swap: 'nav.swap', pool: 'nav.pool', activity: 'nav.activity', status: 'nav.status', help: 'nav.help', faucet: 'nav.faucet',
};
const DESCRIPTION: Readonly<Record<ShareTab, CopyKey>> = {
  swap: 'swap.subtitle', pool: 'pool.intro', activity: 'share.activity', status: 'share.status', help: 'help.realApp', faucet: 'faucet.intro',
};
const PICTURE: Readonly<Record<ShareTab, CopyKey>> = {
  swap: 'share.picture.swap', pool: 'share.picture.pool', activity: 'share.picture.activity',
  status: 'share.picture.status', help: 'share.picture.help', faucet: 'share.picture.faucet',
};

/** The tabs with a share address on this network, in tab order. Faucet only where its route exists (testnet). */
export function shareTabs(net: Pick<PolkadexNetworkConfig, 'isTestnet'>): ShareTab[] {
  return ALL_TABS.filter((tab) => tab !== 'faucet' || net.isTestnet);
}

/**
 * Where the app goes at start: `/#/<tab>` (Swap is the index route, `/#/`) when the path is exactly a share
 * address of this network and the URL has no hash route; otherwise null. Hash links (`#/...`), the root, a
 * trailing slash, a path gateway and unknown paths are left exactly as they are. The query string stays, in
 * front of the hash route (`/pool?ref=x` becomes `/?ref=x#/pool`, DECISIONS 289), so the result is always a
 * path on this origin.
 */
export function shareRedirect(net: Pick<PolkadexNetworkConfig, 'isTestnet'>, pathname: string, search: string | undefined, hash: string): string | null {
  const tab = shareTabs(net).find((x) => pathname === `/${x}`);
  if (!tab || hash.startsWith('#/')) return null;
  const q = typeof search === 'string' && search.startsWith('?') ? search : '';
  return `/${q}#/${tab === 'swap' ? '' : tab}`;
}

/** The repository path of a tab's preview image for this network (the build copies it to og/<tab>.png). */
export function ogImageSource(net: Pick<PolkadexNetworkConfig, 'isTestnet'>, tab: ShareTab): string {
  return `og/${net.isTestnet ? 'testnet' : 'mainnet'}/${tab}.png`;
}

export interface SharePage {
  /** The file in dist. */
  file: string;
  /** The address it is served at. */
  path: string;
  title: string;
  description: string;
  /** Absolute, on the network's siteUrl. */
  url: string;
  /** Absolute https URL of the preview image, on the network's siteUrl. */
  image: string;
  imageAlt: string;
}

/**
 * What a tab's preview image shows, from the copy: the app name, the Test network badge (testnet only), the
 * tab's name and line, the site's host, and the picture as the image's alt text names it. The images are drawn
 * from this text outside the repository (DECISIONS 285), so test/unit/shareImages.test.ts pins each image's
 * sha256 and expected text separately. Reviewers compare the rendered image with the copy (DECISIONS 289).
 */
export interface ImageText {
  app: string;
  badge: string | null;
  name: string;
  line: string;
  host: string;
  picture: string;
}

function appTitle(net: Pick<PolkadexNetworkConfig, 'isTestnet'>): string {
  return net.isTestnet ? t('app.titleTestnet', { app: t('app.name') }) : t('app.name');
}

/**
 * A tab's title, as the app sets it on the tab's route (src/App.tsx) and as its share page carries it: "Pool |
 * Polkapool", on testnet "Pool | Polkapool (test network)" (CEO, 2026-12-11, DECISIONS 289).
 */
export function pageTitle(net: Pick<PolkadexNetworkConfig, 'isTestnet'>, page: string): string {
  return t('page.title', { page, app: appTitle(net) });
}

function tokenSymbol(net: ShareNet): string {
  return net.assets.USDT?.symbol ?? t('share.usdt');
}

/** The line on the card also starts the page description. */
function lineOf(tab: ShareTab, usdt: string): string {
  const text = t(DESCRIPTION[tab], { usdt });
  // The faucet's introduction is two sentences; its preview uses the first (test/unit/shareLinks.test.ts pins it).
  // An introduction of one sentence (no '. ') is used whole, never cut to nothing.
  const end = text.indexOf('. ');
  return tab === 'faucet' && end >= 0 ? text.slice(0, end + 1) : text;
}

/** A page description: on testnet it ends with the sentence that the tokens have no value (DECISIONS 289). */
function pageDescription(net: ShareNet, text: string): string {
  return net.isTestnet ? t('share.descriptionTestnet', { description: text, banner: t('network.testnet.banner') }) : text;
}

export function imageText(net: ShareNet, tab: ShareTab): ImageText {
  const usdt = tokenSymbol(net);
  return {
    app: t('app.name'),
    badge: net.isTestnet ? t('network.testnet.badge') : null,
    name: t(PAGE_NAME[tab]),
    line: lineOf(tab, usdt),
    host: new URL(net.siteUrl).host,
    picture: t(PICTURE[tab], { usdt }),
  };
}

function imageAlt(net: ShareNet, tab: ShareTab): string {
  const shown = imageText(net, tab);
  const alt = t('share.imageAlt', { page: shown.name, picture: shown.picture, description: shown.line });
  return shown.badge === null ? alt : t('share.imageAltTestnet', { alt, badge: shown.badge });
}

/** The head values of one page: a tab's share page, or (null) the root page, which shows the Swap image. */
export function sharePage(net: ShareNet, tab: ShareTab | null): SharePage {
  const usdt = tokenSymbol(net);
  const image = (x: ShareTab) => new URL(`og/${x}.png`, net.siteUrl).href;
  if (tab === null) {
    return { file: 'index.html', path: '/', title: appTitle(net), description: pageDescription(net, t('app.description', { usdt })), url: net.siteUrl, image: image('swap'), imageAlt: imageAlt(net, 'swap') };
  }
  const description = lineOf(tab, usdt);
  return {
    file: `${tab}.html`, path: `/${tab}`,
    title: pageTitle(net, t(PAGE_NAME[tab])),
    description: pageDescription(net, tab === 'faucet' ? description : t('share.pair', { description, usdt })),
    url: new URL(tab, net.siteUrl).href,
    image: image(tab),
    imageAlt: imageAlt(net, tab),
  };
}

/** Every page a build of this network has: the root first, then one per share tab. */
export function sharePages(net: ShareNet): SharePage[] {
  return [sharePage(net, null), ...shareTabs(net).map((tab) => sharePage(net, tab))];
}

export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The page placeholders of the index.html template and the head value each one takes. */
const PLACEHOLDERS: ReadonlyArray<readonly [string, 'title' | 'description' | 'url' | 'imageAlt' | 'image']> = [
  ['%TITLE%', 'title'], ['%DESCRIPTION%', 'description'], ['%PAGE_URL%', 'url'], ['%OG_IMAGE_ALT%', 'imageAlt'], ['%OG_IMAGE%', 'image'],
];

/**
 * Fills the page placeholders of the index.html template (the CSP is filled before, by vite.config.ts).
 * Refuses a template that lacks one of them, and a placeholder left over, so a renamed tag cannot ship a
 * preview with a literal %NAME% in it.
 */
export function renderPage(template: string, page: SharePage): string {
  let html = template;
  for (const [name, key] of PLACEHOLDERS) {
    if (!html.includes(name)) throw new Error(`index.html has no ${name} placeholder`);
    html = html.replaceAll(name, escapeAttr(page[key]));
  }
  const left = /%[A-Z][A-Z_]*%/.exec(html);
  if (left) throw new Error(`index.html still has ${left[0]} after rendering ${page.file}`);
  return html;
}

/**
 * The part of the index.html template that renderPage fills: from the tag that holds the first page
 * placeholder to the end of the tag that holds the last one, the fixed tags between them included. Vite writes
 * these lines into dist/index.html as they are.
 */
export function headBlock(template: string): string {
  const at = PLACEHOLDERS.flatMap(([name]) => [template.indexOf(name), template.lastIndexOf(name)]).filter((i) => i >= 0);
  if (at.length === 0) throw new Error('index.html has no page placeholders');
  return template.slice(template.lastIndexOf('<', Math.min(...at)), template.indexOf('>', Math.max(...at)) + 1);
}

/**
 * Every page of a build made again from its dist/index.html, for the release-files guard (DECISIONS 289): the
 * root's head values, in the block of the template that holds them, go back to placeholders, and each page is
 * that rendered with its own values. A built page equal to its counterpart here differs from index.html in its
 * own head values and nothing else.
 */
export function pagesFromIndex(indexHtml: string, template: string, net: ShareNet): Array<{ file: string; html: string }> {
  const block = headBlock(template);
  const parts = indexHtml.split(renderPage(block, sharePage(net, null)));
  if (parts.length !== 2) throw new Error('index.html does not hold the head values of the root page exactly once');
  const built = parts.join(block);
  return sharePages(net).map((page) => ({ file: page.file, html: renderPage(built, page) }));
}

/**
 * What the release build writes from the template: index.html for the root, one page per share tab, and this
 * network's preview images (only those) as og/<tab>.png. `readImage` reads a repository path.
 */
export function shareFiles(template: string, net: ShareNet, readImage: (path: string) => Uint8Array): Array<{ fileName: string; source: string | Uint8Array }> {
  return [
    ...sharePages(net).map((page) => ({ fileName: page.file, source: renderPage(template, page) })),
    ...shareTabs(net).map((tab) => ({ fileName: `og/${tab}.png`, source: readImage(ogImageSource(net, tab)) })),
  ];
}
