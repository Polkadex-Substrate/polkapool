// Draws the link-preview images (issue #187, DECISIONS 280): one 1200x630 PNG
// per share page and network, previews/<network>/<page>.png, in the app's own
// dark look (colours from src/ui/styles.css, Inter from public/fonts, the
// brand mark of public/favicon.svg). The text comes from src/config/pages.ts
// (imageText) and is also written into each PNG as its tEXt Description, so
// test/unit/pages.test.ts fails when the copy changes and the images were not
// drawn again. It stops when a card does not fit (a box outside 1200x630, a
// font face not loaded, a page name on two lines). The build only copies the
// committed images (postbuild), so a release never depends on how a machine
// draws text. Needs Chromium (as npm run test:e2e does). Look at every image
// before committing it:
//   npm run previews
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { NETWORKS } from '../../src/config/networks.ts';
import { imageText, pagesOf } from '../../src/config/pages.ts';

const root = new URL('../../', import.meta.url);
/** @param {number} w */
const font = (w) => `@font-face { font-family: Inter; font-weight: ${w}; src: url(data:font/woff2;base64,${readFileSync(new URL(`public/fonts/inter-latin-${w}-normal.woff2`, root)).toString('base64')}) format("woff2"); }`;
const mark = readFileSync(new URL('public/favicon.svg', root), 'utf8');
/** @param {string} s */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const CSS = `${[400, 600, 700].map(font).join('\n')}
* { margin: 0; box-sizing: border-box; }
html, body { width: 1200px; height: 630px; overflow: hidden; }
body { display: flex; flex-direction: column; color: #ffffff; font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased;
  background: radial-gradient(1100px 700px at 12% -260px, rgba(230, 0, 122, 0.24), transparent 75%), radial-gradient(900px 640px at 105% 120%, rgba(103, 69, 210, 0.16), transparent 75%), #08080c; }
.strip { flex: none; height: 64px; display: flex; align-items: center; justify-content: center; font-size: 27px; font-weight: 600;
  color: #f5b841; background: rgba(245, 184, 65, 0.12); border-bottom: 2px solid rgba(245, 184, 65, 0.4); }
main { flex: 1; position: relative; display: flex; flex-direction: column; padding: 60px 80px 56px; }
.app { font-size: 40px; font-weight: 700; letter-spacing: -0.01em; }
.mark { position: absolute; top: 48px; right: 80px; width: 136px; height: 136px; filter: drop-shadow(0 12px 40px rgba(230, 0, 122, 0.45)); }
.mark svg { width: 100%; height: 100%; }
h1 { margin-top: auto; font-size: 100px; font-weight: 700; line-height: 1.05; letter-spacing: -0.03em; }
p { margin-top: 20px; max-width: 980px; font-size: 34px; font-weight: 400; line-height: 1.38; color: #a1a8b5; }
.address { margin-top: 32px; font-size: 30px; font-weight: 600; color: #ff5cad; }`;

/** @param {ReturnType<typeof imageText>} v */
const card = (v) => `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
${v.banner ? `<div class="strip">${esc(v.banner)}</div>` : ''}<main><div class="app">${esc(v.app)}</div><div class="mark">${mark}</div>
<h1>${esc(v.name)}</h1><p>${esc(v.text)}</p><div class="address">${esc(v.address)}</div></main></body></html>`;

/** What does not fit: boxes outside the card, font faces not loaded, and the lines the page name takes (one). */
const fit = () => {
  const out = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; });
  const h1 = /** @type {HTMLElement} */ (document.querySelector('h1'));
  return { out: out.map((e) => e.tagName), fonts: [...document.fonts].filter((f) => f.status !== 'loaded').map((f) => f.weight), lines: Math.round(h1.offsetHeight / parseFloat(getComputedStyle(h1).lineHeight)) };
};

/** The PNG with a tEXt Description chunk (the drawn text, as JSON) before its last chunk, IEND. @param {Buffer} png @param {string} text */
function withText(png, text) {
  const data = Buffer.from(`Description\0${text}`, 'latin1');
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write('tEXt', 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return Buffer.concat([png.subarray(0, png.length - 12), chunk, png.subarray(png.length - 12)]);
}

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const net of Object.values(NETWORKS)) {
  mkdirSync(new URL(`previews/${net.id}/`, root), { recursive: true });
  for (const page of pagesOf(net)) {
    const v = imageText(net, page);
    await tab.setContent(card(v));
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    const f = await tab.evaluate(fit);
    if (f.out.length || f.fonts.length || f.lines !== 1) throw new Error(`previews/${net.id}/${page}.png: the card does not fit ${JSON.stringify(f)}`);
    const file = new URL(`previews/${net.id}/${page}.png`, root);
    writeFileSync(file, withText(await tab.screenshot({ type: 'png' }), JSON.stringify(v)));
    console.log(`previews/${net.id}/${page}.png`);
  }
}
await browser.close();
