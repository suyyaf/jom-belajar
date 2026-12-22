#!/usr/bin/env node
// Renders the app icon (icons/icon.svg) to the PNG sizes a tablet needs:
//   icons/icon-192.png            manifest "any", 192×192 (transparent corners)
//   icons/icon-512.png            manifest "any", 512×512
//   icons/icon-maskable-512.png   manifest "maskable", 512×512, full-bleed square
//   icons/apple-touch-icon.png    iOS home screen, 180×180, opaque full-bleed
// Run: node scripts/make-icons.mjs      (dev tool — needs the pinned Playwright)
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'icons', 'icon.svg'), 'utf8');

// Maskable icons get cropped to a circle/shape by the launcher: the background must
// fill the whole square (no rounded transparent corners). iOS masks the touch icon
// itself and fills transparency black, so that one is full-bleed too.
const fullBleed = svg.replace(/<rect width="512" height="512" rx="112"/, '<rect width="512" height="512"');
if (fullBleed === svg) throw new Error('icon.svg: the background rect changed — update make-icons.mjs');

const OUT = [
  { file: 'icons/icon-192.png', size: 192, art: svg, transparent: true },
  { file: 'icons/icon-512.png', size: 512, art: svg, transparent: true },
  { file: 'icons/icon-maskable-512.png', size: 512, art: fullBleed, transparent: false },
  { file: 'icons/apple-touch-icon.png', size: 180, art: fullBleed, transparent: false },
];

function pngSize(buf) {
  const sig = '89504e470d0a1a0a';
  if (buf.subarray(0, 8).toString('hex') !== sig) throw new Error('not a PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const browser = await chromium.launch();
try {
  for (const o of OUT) {
    const ctx = await browser.newContext({ viewport: { width: o.size, height: o.size }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const img = `<img src="data:image/svg+xml;base64,${Buffer.from(o.art).toString('base64')}" width="${o.size}" height="${o.size}" style="display:block;width:${o.size}px;height:${o.size}px">`;
    await page.setContent(`<style>html,body{margin:0;padding:0;background:transparent}</style>${img}`);
    await page.locator('img').evaluate((el) => el.decode());
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: o.size, height: o.size }, omitBackground: o.transparent });
    const dim = pngSize(png);
    if (dim.w !== o.size || dim.h !== o.size) throw new Error(`${o.file}: got ${dim.w}×${dim.h}`);
    writeFileSync(join(root, o.file), png);
    console.log(`${o.file} ${dim.w}×${dim.h} ${png.length} bytes`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
