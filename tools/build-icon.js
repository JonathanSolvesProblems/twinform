// The Twinform icon: the mark the gallery slides use (two form cards, the front one in the accent),
// centred on the brand's paper, as a square PNG. Used as the app avatar in the developer console
// (shown on the installation page) and as the Marketplace logo.
//   node tools/build-icon.js            writes marketplace/icon.png (512 x 512)
//   node tools/build-icon.js 144        another size, as marketplace/icon-144.png

import { chromium } from 'playwright-core';

const size = Number(process.argv[2]) || 512;
const out = size === 512 ? 'marketplace/icon.png' : `marketplace/icon-${size}.png`;
const INK = '#16181D';
const PAPER = '#F5F3EE';
const ACCENT = '#0F8A5F';
const CARD = '#FFFFFF';

// The same shapes as MARK in tools/render_gallery.js, in a square view box with room around them.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-7.5 -10.5 48 48">
  <rect x="-7.5" y="-10.5" width="48" height="48" fill="${PAPER}"/>
  <rect x="1" y="1" width="20" height="24" rx="3" fill="none" stroke="${INK}" stroke-width="2"/>
  <rect x="12" y="3" width="20" height="24" rx="3" fill="${ACCENT}"/>
  <rect x="16" y="9" width="12" height="2.5" rx="1.2" fill="${CARD}"/>
  <rect x="16" y="15" width="8" height="2.5" rx="1.2" fill="${CARD}"/>
</svg>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
  await page.locator('svg').screenshot({ path: out });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
}
