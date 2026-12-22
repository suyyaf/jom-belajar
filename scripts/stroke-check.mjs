#!/usr/bin/env node
// Developer check for the trace stroke plans: dumps, per glyph, how the authored
// stroke plan resolves against the real rasterised glyph.
//   node scripts/stroke-check.mjs [baseUrl] [--glyphs 0123abc] [--art] [--fail-only]
// Needs the dev server + Playwright (same as tests/e2e.mjs) because the glyph is
// rasterised on a real canvas.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:4173';
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const wantArt = process.argv.includes('--art');
const failOnly = process.argv.includes('--fail-only');

const bankGlyphs = [];
for (const s of ['bm', 'math', 'bi', 'adm']) {
  const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
  for (const it of bank.items) if (it.type === 'trace' && !bankGlyphs.includes(it.answer)) bankGlyphs.push(it.answer);
}
const only = arg('--glyphs');
const glyphs = only ? only.split(',') : bankGlyphs;

let serverProc = null;
async function ensureServer() {
  const up = await fetch(base).then((r) => r.ok).catch(() => false);
  if (up) return;
  const port = new URL(base).port || '4173';
  serverProc = spawn(process.execPath, [join(root, 'scripts', 'serve.mjs'), port], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    if (await fetch(base).then((r) => r.ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('dev server did not start on ' + base);
}

const ART_W = 40;
const ART_H = 26;

async function run() {
  await ensureServer();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  const results = await page.evaluate(async ({ list, ART_W: aw, wantArt }) => {
    const t = await import('/js/trace.js');
    const { STROKE_PLANS } = await import('/js/strokes.js');
    const out = [];
    for (const g of list) {
      const m = t.buildGlyphMask(g, 200);
      const plan = STROKE_PLANS[g];
      const res = t.strokePaths(m, plan);
      const flat = res.paths.filter(Boolean).flat();
      const sc = t.scorePoints(m, flat);
      // what the union loses when any one stroke is dropped: every stroke has to carry
      // ink no other stroke carries, or the plan is describing the glyph incompletely.
      let minDrop = null;
      if (res.paths.filter(Boolean).length > 1) {
        for (let i = 0; i < res.paths.length; i++) {
          const without = res.paths.filter((s, j) => j !== i && s).flat();
          const d = sc.coverage - t.scorePoints(m, without).coverage;
          if (minDrop === null || d < minDrop) minDrop = +d.toFixed(3);
        }
      }
      let onInk = 0, offInk = 0, maxStep = 0, maxPoints = 0;
      for (const st of res.paths) {
        if (!st) continue;
        maxPoints = Math.max(maxPoints, st.length);
        for (let i = 0; i < st.length; i++) {
          const [x, y] = st[i];
          if (m.mask[y * 200 + x]) onInk++; else offInk++;
          if (i) maxStep = Math.max(maxStep, Math.hypot(x - st[i - 1][0], y - st[i - 1][1]));
        }
      }
      let art = '';
      if (wantArt) {
        const bb = res.bbox;
        const grid = [];
        if (bb) {
          const spanX = bb.x1 - bb.x0 || 1, spanY = bb.y1 - bb.y0 || 1;
          const ah = Math.max(4, Math.round((spanY / spanX) * aw * 0.5));
          for (let r = 0; r < ah; r++) grid.push(new Array(aw).fill(' '));
          const cell = ([x, y]) => [
            Math.min(aw - 1, Math.floor(((x - bb.x0) / spanX) * aw)),
            Math.min(ah - 1, Math.floor(((y - bb.y0) / spanY) * ah)),
          ];
          for (let y = bb.y0; y <= bb.y1; y++) {
            for (let x = bb.x0; x <= bb.x1; x++) {
              if (!m.mask[y * 200 + x]) continue;
              const [cx, cy] = cell([x, y]);
              grid[cy][cx] = '.';
            }
          }
          res.paths.forEach((st, si) => {
            if (!st) return;
            const ch = si < 9 ? String(si + 1) : String.fromCharCode(65 + si - 9);
            for (const [x, y] of st) {
              const [cx, cy] = cell([x, y]);
              grid[cy][cx] = ch;
            }
          });
          const ruler = new Array(aw).fill(' ');
          for (let c = 0; c < aw; c += 5) ruler[c] = String(Math.round((c / aw) * 10) % 10);
          art = ruler.join('') + '\n' + grid.map((r) => r.join('')).join('\n');
        }
      }
      // ink density per 24x16 cell, 0-9 (0-9 = tenths of the cell that is ink): a numeric
      // read of where the stems, arches and bowls actually are.
      let density = '';
      if (res.bbox) {
        const bb = res.bbox;
        const GW = 24, GH = 16;
        const spanX = bb.x1 - bb.x0 || 1, spanY = bb.y1 - bb.y0 || 1;
        const rows = [];
        for (let gy = 0; gy < GH; gy++) {
          let line = '';
          for (let gx = 0; gx < GW; gx++) {
            let n = 0, tot = 0;
            for (let y = bb.y0; y <= bb.y1; y++) {
              if (Math.floor(((y - bb.y0) / spanY) * GH) !== gy) continue;
              for (let x = bb.x0; x <= bb.x1; x++) {
                if (Math.floor(((x - bb.x0) / spanX) * GW) !== gx) continue;
                tot++;
                if (m.mask[y * 200 + x]) n++;
              }
            }
            line += tot && n / tot > 0.05 ? String(Math.min(9, Math.round((n / tot) * 9))) : '.';
          }
          rows.push(line);
        }
        density = rows.join('\n');
      }
      out.push({
        glyph: g,
        hasPlan: !!plan,
        planStrokes: plan ? plan.length : 0,
        paths: res.paths.length,
        nulls: res.paths.filter((s) => !s).length,
        misses: res.misses,
        ink: m.ink,
        bbox: res.bbox,
        points: flat.length,
        maxPoints,
        onInk, offInk,
        maxStep: +maxStep.toFixed(1),
        coverage: +sc.coverage.toFixed(3),
        spill: +sc.spill.toFixed(3),
        pass: sc.pass,
        minDrop,
        art,
        density,
        dirs: res.bbox ? res.paths.map((st) => {
          if (!st || !st.length) return null;
          const bb = res.bbox;
          const sx = bb.x1 - bb.x0 || 1, sy = bb.y1 - bb.y0 || 1;
          const n = ([x, y]) => [((x - bb.x0) / sx).toFixed(2), ((y - bb.y0) / sy).toFixed(2)];
          const picks = st.length > 2 ? [st[0], st[1], st[2], st[st.length - 1]] : [st[0], st[st.length - 1]];
          return picks.map(n);
        }) : [],
      });
    }
    return out;
  }, { list: glyphs, ART_W, wantArt });

  let bad = 0;
  for (const r of results) {
    const ok = r.hasPlan && r.nulls === 0 && r.misses === 0 && r.offInk === 0 && r.pass && r.maxPoints >= 3;
    if (!ok) bad++;
    if (failOnly && ok) continue;
    console.log(
      `${JSON.stringify(r.glyph).padEnd(5)} strokes ${String(r.planStrokes).padStart(2)}->${String(r.nulls ? 'X' : r.paths).padStart(2)}` +
      ` pts ${String(r.points).padStart(3)} miss ${r.misses}` +
      ` onInk ${r.onInk}/${r.onInk + r.offInk}` +
      ` step ${String(r.maxStep).padStart(4)}` +
      ` cov ${r.coverage.toFixed(2)} spill ${r.spill.toFixed(2)} ${r.pass ? 'pass' : 'FAIL'}` +
      ` dropMin ${r.minDrop === null ? '  -' : r.minDrop.toFixed(2)}` +
      ` bbox ${r.bbox ? `${r.bbox.x0},${r.bbox.y0}-${r.bbox.x1},${r.bbox.y1}` : '-'} ink ${r.ink}` +
      `${ok ? '' : '   <<<'}`,
    );
    if (process.argv.includes('--dirs')) {
      console.log('      ' + r.dirs.map((d, i) => (d ? `${i + 1}:${d.map((p) => p.join(',')).join(' > ')}` : `${i + 1}:X`)).join('\n      '));
    }
    if (r.art) console.log(r.art.split('\n').map((l) => '      ' + l).join('\n'));
    if (r.density && process.argv.includes('--density')) console.log(r.density.split('\n').map((l) => '      ' + l).join('\n'));
  }
  console.log(`\n${results.length - bad}/${results.length} glyphs ok`);
  await browser.close();
  if (serverProc) serverProc.kill();
  if (bad) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  if (serverProc) serverProc.kill();
  process.exit(1);
});
