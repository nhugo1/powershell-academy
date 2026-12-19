// Renders the app icons from inline SVG using the pre-installed Playwright Chromium.
// Run: node tools/make-icons.mjs   (only needed if the icon design changes)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // global install
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'icons');
// pad = fraction of the size kept clear around the glyph (maskable needs ~20%)
const svg = (size, pad, rounded) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="#012456"/>
  <g transform="translate(${pad * 100} ${pad * 100}) scale(${1 - 2 * pad})">
    <path d="M22 32 L44 50 L22 68" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M50 70 H78" stroke="#58b4ff" stroke-width="9" stroke-linecap="round"/>
  </g>
</svg>`;
const jobs = [
  ['icon-192.png', 192, 0.06, true],
  ['icon-512.png', 512, 0.06, true],
  ['icon-maskable-512.png', 512, 0.18, false],
  ['apple-touch-icon.png', 180, 0.08, false],
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, pad, rounded] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, pad, rounded)}</body></html>`);
  await page.screenshot({ path: path.join(out, name), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
console.log('icons written to', out);
