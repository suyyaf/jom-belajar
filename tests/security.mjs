// Security & privacy probe: profile-name escaping in every view, malformed
// localStorage resilience, cross-origin egress, the parent gate, and the
// response security headers.
//   node tests/security.mjs [baseUrl]
// Runs against the local static server by default (starts one if needed).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { silenceSpeech } from './fake-speech.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:4173';
const baseOrigin = new URL(base).origin;

const itemsById = new Map();
for (const s of ['bm', 'math', 'bi', 'adm']) {
  const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
  for (const it of bank.items) itemsById.set(it.id, { ...it, subject: s });
}

let serverProc = null;
async function ensureServer() {
  const up = await fetch(base).then((r) => r.ok).catch(() => false);
  if (up) return;
  const port = new URL(base).port || '4173';
  serverProc = spawn(process.execPath, [join(root, 'scripts', 'serve.mjs'), port], { stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await fetch(base).then((r) => r.ok).catch(() => false)) return;
  }
  throw new Error('could not start the dev server on ' + base);
}

let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (cond) console.log(`  ok   ${msg}`);
  else { failures++; console.log(`  FAIL ${msg}`); }
}

async function state(page) {
  return page.evaluate(() => {
    const s = window.__jb.session;
    return {
      view: window.__jb.view,
      hasSession: !!s,
      phase: s ? s.phase : null,
      queue: s ? s.queue.slice() : [],
      mode: s ? s.mode : null,
    };
  });
}

// Did any injected payload execute or leave an element behind?
async function probe(page) {
  return page.evaluate(() => ({
    fired: window.__xss ?? null,
    imgs: document.querySelectorAll('img').length,
    svgs: document.querySelectorAll('svg').length,
    handlers: document.querySelectorAll('[onerror],[onload]').length,
    bold: document.querySelectorAll('b').length,
  }));
}

const clean = (p) => p.fired === null && p.imgs === 0 && p.svgs === 0 && p.handlers === 0 && p.bold === 0;

async function answerCurrent(page) {
  const st = await state(page);
  const item = itemsById.get(st.queue[0]);
  if (!item) throw new Error('unknown current item ' + st.queue[0]);

  if (item.type === 'mcq' || item.type === 'listen') {
    const opts = page.locator('#answers .opt');
    const n = await opts.count();
    let target = null;
    for (let i = 0; i < n; i++) {
      if ((await opts.nth(i).textContent()).trim() === item.answer) { target = opts.nth(i); break; }
    }
    if (!target) throw new Error('no option to click for ' + item.id);
    await target.click();
  } else if (item.type === 'type') {
    await page.fill('#typeInput', item.answer);
    await page.click('#typeForm button[type=submit]');
  } else {
    const glyph = await page.getAttribute('#traceCanvas', 'data-glyph');
    await page.locator('#traceCanvas').scrollIntoViewIfNeeded();
    const box = await page.locator('#traceCanvas').boundingBox();
    const pts = await page.evaluate(async (g) => {
      const t = await import('/js/trace.js');
      return t.sampleMaskPoints(t.buildGlyphMask(g, 200), 90);
    }, glyph);
    const at = ([x, y]) => [box.x + (x / 200) * box.width, box.y + (y / 200) * box.height];
    const [sx, sy] = at(pts[0]);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (const p of pts.slice(1)) {
      const [x, y] = at(p);
      await page.mouse.move(x, y, { steps: 2 });
    }
    await page.mouse.up();
    await page.click('#traceDone');
  }
  await page.waitForSelector('.sheet');
}

async function playThrough(page) {
  for (let guard = 0; guard < 60; guard++) {
    const st = await state(page);
    if (st.view !== 'session' || st.phase === 'summary') break;
    if (st.phase === 'feedback') { await page.click('#nextBtn'); await page.waitForTimeout(60); continue; }
    await answerCurrent(page);
  }
}

async function solveGate(page) {
  const q = await page.locator('.gate-q').textContent();
  const m = q.match(/(\d+)\s*×\s*(\d+)/);
  if (!m) throw new Error('gate question not readable: ' + q);
  await page.fill('#gateInput', String(Number(m[1]) * Number(m[2])));
  await page.click('#gateOk');
  await page.waitForSelector('.screen');
}

async function run() {
  await ensureServer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await silenceSpeech(ctx);   // a security run plays sessions too — never out of the speakers
  const requests = [];
  ctx.on('request', (r) => requests.push(r.url()));
  const page = await ctx.newPage();
  let errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  // ---------------------------------------------------------------- 1. form input
  console.log('\n■ profile name escaping — entered through the form');
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.fill('#nameInput', '<img src=x onerror="window.__xss=1">');
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('jom-belajar:v1')).profiles[0].name);
  ok(stored.length <= 20, `input maxlength caps the stored name at 20 chars (${JSON.stringify(stored)})`);
  ok(clean(await probe(page)), 'home: payload rendered as text, no element, no script');
  ok((await page.locator('.hello h1').textContent()).startsWith('Hai, <img'), 'home: h1 text is the literal payload (escaped)');

  // ---------------------------------------------------------------- 2. tampered storage
  console.log('\n■ profile name escaping — tampered localStorage, full-length payloads');
  const EVIL = ['<img src=x onerror="window.__xss=2">', '"><svg/onload="window.__xss=3">'];
  await page.evaluate((names) => {
    const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
    db.profiles[0].name = names[0];
    db.profiles.push({ id: 'p_evil2', name: names[1], avatar: '<b>x</b>', year: 1, createdAt: 1, settings: { dailySize: 10 } });
    db.data.p_evil2 = { items: {}, days: {}, streak: { count: 0, best: 0, lastDone: null }, stickers: [] };
    localStorage.setItem('jom-belajar:v1', JSON.stringify(db));
  }, EVIL);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.daily');
  ok(clean(await probe(page)), 'home: both payloads inert (name + avatar)');
  ok((await page.locator('.hello h1').textContent()).includes('<img src=x'), 'home: evil name shown as text');

  // profile switcher modal
  await page.click('#profileBtn');
  await page.waitForSelector('.modal');
  ok(clean(await probe(page)), 'profile switcher: payloads inert');
  ok((await page.locator('.modal').textContent()).includes('<svg'), 'profile switcher: evil name shown as text');
  await page.click('#profCancel');

  // parent gate blocks the parent view
  await page.click('#parentBtn');
  await page.waitForSelector('.gate-q');
  ok((await state(page)).view === 'home', 'gate: view stays home while the gate is open');
  const leaked = await page.evaluate(() =>
    ['#speakToggle', '#deleteBtn', '[data-size]', '#extraBtn', '[data-testid=review-open]', '[data-testid=review-view]']
      .filter((s) => document.querySelector(s)).length);
  ok(leaked === 0, 'gate: no parent control is in the DOM behind the gate');
  await page.fill('#gateInput', '0');
  await page.click('#gateOk');
  ok((await state(page)).view === 'home', 'gate: a wrong answer keeps the parent view closed');
  ok(await page.locator('.gate-q').isVisible(), 'gate: the question is still up after a wrong answer');
  const setter = await page.evaluate(() => {
    const d = Object.getOwnPropertyDescriptor(window.__jb, 'view');
    return { hasSet: !!d.set, keys: Object.keys(window.__jb) };
  });
  ok(!setter.hasSet, `probe is read-only (keys: ${setter.keys.join(', ')})`);
  await solveGate(page);
  ok((await state(page)).view === 'parent', 'gate: correct answer opens the parent view');
  ok(clean(await probe(page)), 'parent view: payloads inert');
  ok((await page.locator('.hello').textContent()).includes('<img src=x'), 'parent view: evil name shown as text');

  // the content-review view (also behind the gate) renders the evil name as text only
  await page.click('[data-testid=review-open]');
  await page.waitForSelector('[data-testid=review-view]');
  ok(clean(await probe(page)), 'content review: payloads inert');
  ok((await page.locator('.hello').textContent()).includes('<img src=x'), 'content review: evil name shown as text');
  ok((await state(page)).view === 'review', 'content review: reached only from the parent view');
  await page.click('#backBtn');
  await page.waitForSelector('#parentProgress');
  ok((await state(page)).view === 'parent', 'content review: back goes to the parent view');

  // session + summary with the evil name
  await page.click('#backBtn');
  await page.waitForSelector('.daily');
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  ok(clean(await probe(page)), 'session: payloads inert');
  const tts = await page.evaluate(() => ({ fake: window.__fakeSpeech === true, n: window.__spoken.count }));
  ok(tts.fake && tts.n >= 1, `the session reads aloud through the recording fake, not the OS voice (${tts.n} utterance(s))`);
  await playThrough(page);
  await page.waitForSelector('.summary');
  ok((await state(page)).phase === 'summary', 'daily session played through to the summary');
  ok(clean(await probe(page)), 'summary: payloads inert');
  await page.click('#homeBtn');
  await page.waitForSelector('.daily');

  // album
  await page.click('#albumBtn');
  await page.waitForSelector('.album-grid');
  ok(clean(await probe(page)), 'album: payloads inert');
  await page.click('#backBtn');
  await page.waitForSelector('.daily');

  // ---------------------------------------------------------------- 3. egress
  console.log('\n■ network egress during the whole run');
  const origins = [...new Set(requests.map((u) => new URL(u).origin))];
  ok(origins.length === 1 && origins[0] === baseOrigin, `every request is same-origin (${origins.join(', ')})`);
  ok(requests.every((u) => !/googleapis|gstatic|cdn|analytics|sentry|segment|fonts\./i.test(u)), 'no CDN / font / analytics / telemetry host');

  // ---------------------------------------------------------------- 4. malformed storage
  console.log('\n■ malformed localStorage');
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const wrap = (data, extra = {}) => JSON.stringify({
    schema: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Adam', avatar: '🦊', year: 1, createdAt: 1, settings: { dailySize: 10 } }],
    data: { p1: data }, ...extra,
  });
  const cases = [
    ['not JSON at all', '{'],
    ['null', 'null'],
    ['array', '[]'],
    ['wrong schema', JSON.stringify({ schema: 2, profiles: [], data: {} })],
    ['profile without a data bucket', JSON.stringify({ schema: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Adam' }], data: {} })],
    ['day is a string', wrap({ days: { [today]: 'garbage' } })],
    ['day ids not an array, answers null', wrap({ days: { [today]: { ids: 'nope', answers: null, done: false } } })],
    ['day ids unknown / non-string', wrap({ days: { [today]: { ids: ['nope', 42, null], answers: {}, done: false } } })],
    ['items is an array, stickers a string, streak a number', wrap({ items: [], stickers: 'x', streak: 5 })],
    ['item record is a string', wrap({ items: { 'bm-001': 'garbage' }, days: {}, stickers: [] })],
    ['review flags tampered', wrap({ items: {}, days: {} }, { review: { flags: { 't1-bm-0001': 'nope', x: 5, y: null } } })],
    ['review bucket is a string', wrap({ items: {}, days: {} }, { review: 'garbage' })],
  ];
  for (const [label, raw] of cases) {
    errors = [];
    await page.evaluate((v) => localStorage.setItem('jom-belajar:v1', v), raw);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    const rendered = await page.evaluate(() => {
      const app = document.getElementById('app');
      return { screens: app ? app.querySelectorAll('.screen').length : 0, view: window.__jb?.view ?? null, items: window.__jb?.items ?? null };
    });
    // every case that reaches home should survive a daily round
    if (rendered.view === 'home') {
      await page.click('#dailyBtn').catch(() => {});
      await page.waitForTimeout(400);
    }
    ok(errors.length === 0 && rendered.screens > 0 && rendered.items === itemsById.size,
      `${label}: renders (${rendered.view}), ${rendered.items} items, 0 errors${errors.length ? ' — ' + errors.join(' | ') : ''}`);
  }
  // the one case with an unknown id in the day: answering must still reach a summary, not hang
  await page.evaluate((v) => localStorage.setItem('jom-belajar:v1', v), cases[7][1]);
  errors = [];
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(200);
  await page.click('#dailyBtn');
  await page.waitForTimeout(400);
  ok(errors.length === 0, `unknown ids in a saved day: no error (view ${(await state(page)).view})`);

  // ---------------------------------------------------------------- 4b. a corrupt question bank
  console.log('\n■ corrupt question bank (untrusted JSON)');
  {
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await silenceSpeech(ctx2);
    const p2 = await ctx2.newPage();
    const errs2 = [];
    p2.on('pageerror', (e) => errs2.push(e.message));
    await p2.route('**/data/items/t1-bm.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{not json' }));
    await p2.goto(base + '/', { waitUntil: 'networkidle' });
    await p2.waitForTimeout(200);
    const txt = await p2.locator('#app').innerText();
    ok(errs2.length === 0 && txt.includes('Data tidak dapat dimuat'), `bad bank JSON: shows the boot error card, no throw (${errs2.join(' | ') || 'clean'})`);
    await ctx2.close();
  }

  // ---------------------------------------------------------------- 5. headers
  console.log('\n■ response headers — ' + base);
  const res = await fetch(base + '/', { redirect: 'follow' });
  const h = (k) => res.headers.get(k);
  const isLocal = ['localhost', '127.0.0.1'].includes(new URL(base).hostname);
  const want = {
    'content-security-policy': /default-src 'self'/,
    'x-content-type-options': /^nosniff$/,
    'referrer-policy': /^(no-referrer|strict-origin|strict-origin-when-cross-origin)$/,
    'permissions-policy': /camera=\(\)/,
    'x-frame-options': /^DENY$/,
  };
  // HSTS is added by the Vercel edge, not by vercel.json, so it only exists on the live host.
  if (!isLocal) want['strict-transport-security'] = /max-age=\d+/;
  for (const [k, re] of Object.entries(want)) {
    const v = h(k);
    ok(!!v && re.test(v), `${k}: ${v ?? '(missing)'}`);
  }
  if (isLocal) console.log('  note  HSTS is the edge\'s job — run this against https://jom-belajar.vercel.app to check it');

  await browser.close();
  if (serverProc) serverProc.kill();
  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
