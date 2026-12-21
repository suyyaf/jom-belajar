// End-to-end: real browser, real clicks, a whole daily session played to the summary.
//   node tests/e2e.mjs [baseUrl] [--shots <dir>]
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:4173';
const shotsIdx = process.argv.indexOf('--shots');
const shotsDir = shotsIdx > -1 ? process.argv[shotsIdx + 1] : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const itemsById = new Map();
for (const s of ['bm', 'math', 'bi', 'adm']) {
  const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
  for (const it of bank.items) itemsById.set(it.id, { ...it, subject: s });
}
const bmItems = [...itemsById.values()].filter((it) => it.subject === 'bm').length;
const bankTotal = itemsById.size;
// Reading comprehension questions answer through the same machinery, so the
// helpers can find them here too — but they are NOT part of the daily pool.
for (const s of ['bm', 'bi']) {
  const reading = JSON.parse(readFileSync(join(root, 'data', 'reading', `t1-${s}.json`), 'utf8'));
  for (const p of reading.passages) for (const q of p.questions) itemsById.set(q.id, { ...q, subject: s, reading: true });
}

// If the dev server is not already up, start one for this run.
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

async function shot(page, name) {
  if (!shotsDir) return;
  await page.waitForTimeout(320);   // let the 0.22s rise animation finish before capturing
  await page.screenshot({ path: join(shotsDir, name + '.png'), fullPage: true });
}

async function newProfile(page, name) {
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.fill('#nameInput', name);
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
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

async function answerCurrent(page, { wrong = false } = {}) {
  const st = await state(page);
  const id = st.queue[0];
  const item = itemsById.get(id);
  if (!item) throw new Error('unknown current item ' + id);

  if (item.type === 'mcq' || item.type === 'listen') {
    const opts = page.locator('#answers .opt');
    const n = await opts.count();
    let target = null;
    for (let i = 0; i < n; i++) {
      const t = (await opts.nth(i).textContent()).trim();
      if (wrong ? t !== item.answer : t === item.answer) { target = opts.nth(i); break; }
    }
    if (!target) throw new Error('no option to click for ' + id);
    await target.click();
  } else if (item.type === 'type') {
    await page.fill('#typeInput', wrong ? 'zzzz' : item.answer);
    await page.click('#typeForm button[type=submit]');
  } else {
    const glyph = await page.getAttribute('#traceCanvas', 'data-glyph');
    await page.locator('#traceCanvas').scrollIntoViewIfNeeded();
    const box = await page.locator('#traceCanvas').boundingBox();
    if (wrong) {
      await page.mouse.move(box.x + 12, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + 14, box.y + 14);
      await page.mouse.up();
    } else {
      const pts = await page.evaluate(async (g) => {
        const t = await import('/js/trace.js');
        const m = t.buildGlyphMask(g, 200);
        return t.sampleMaskPoints(m, 90);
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
      await shot(page, 'trace-drawn');
    }
    await page.click('#traceDone');
  }
  await page.waitForSelector('.sheet');
  return item;
}

async function playThrough(page, { wrongOn = null, barLog = null } = {}) {
  let answered = 0, wrongDone = false;
  const sample = async () => {
    if (!barLog) return;
    const v = await readBar(page);
    if (v !== null) barLog.push(v);
  };
  for (let guard = 0; guard < 60; guard++) {
    const st = await state(page);
    if (st.view !== 'session') break;
    if (st.phase === 'summary') break;
    if (st.phase === 'feedback') {
      await sample();
      await page.click('#nextBtn');
      await page.waitForTimeout(60);
      await sample();
      continue;
    }
    await sample();
    const doWrong = wrongOn !== null && !wrongDone && answered === wrongOn;
    if (doWrong) wrongDone = true;
    const cur = (await state(page)).queue[0];
    const it = itemsById.get(cur);
    console.log(`   #${answered + 1} ${it.type} ${cur}`);
    await answerCurrent(page, { wrong: doWrong });
    await sample();
    answered++;
  }
  return answered;
}

async function readBar(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[role=progressbar]');
    return el ? Number(el.getAttribute('aria-valuenow')) : null;
  });
}

function nonDecreasing(values) {
  return values.every((v, i) => i === 0 || v >= values[i - 1]);
}

async function noOverflow(page, label) {
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  ok(m.sw <= m.iw + 1, `${label}: no horizontal overflow (${m.sw} <= ${m.iw})`);
}

async function run() {
  await ensureServer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  console.log('\n■ onboarding');
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  ok((await page.locator('h1').first().textContent()).includes('Jom Belajar'), 'welcome heading');
  await shot(page, '01-welcome-mobile');
  await noOverflow(page, 'welcome');
  await page.fill('#nameInput', 'Adam');
  await page.locator('.avatar-chip').nth(3).click();          // 🦁
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
  ok((await page.locator('.hello h1').textContent()).includes('Hai, Adam'), 'greeting shows the child name');
  ok(await page.locator('#dailyBtn').isVisible(), 'daily task button on home');
  ok((await page.locator('[data-testid=subject-bm] .count').textContent()).startsWith(String(bmItems)), `BM tile shows all ${bmItems} BM questions`);
  await shot(page, '02-home-mobile');
  await noOverflow(page, 'home');

  console.log('\n■ daily session — all 10 correct');
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  await shot(page, '03-question-mobile');
  await noOverflow(page, 'session');
  const dailyBar = [];
  const asked = await playThrough(page, { barLog: dailyBar });
  ok(asked === 10, `played 10 questions (got ${asked})`);
  ok(dailyBar.length >= 20, `progress bar sampled through the session (${dailyBar.length} samples)`);
  ok(nonDecreasing(dailyBar), `progress bar never steps backwards (${dailyBar.join(' ')})`);
  ok(dailyBar[dailyBar.length - 1] === 100, `progress bar ends at 100% (got ${dailyBar[dailyBar.length - 1]})`);
  const sum = await page.locator('.summary').innerText();
  ok(/Semua betul!/.test(sum), 'an all-correct day still says "Semua betul!"');
  ok(/10 daripada 10 betul/.test(sum), 'summary reports 10 of 10');
  ok(await page.locator('.summary .sticker-card').count() === 1, 'a sticker is awarded');
  await shot(page, '04-summary-mobile');

  console.log('\n■ persistence');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('jom-belajar:v1')));
  const prof = stored.profiles[0];
  const todayKey = Object.keys(stored.data[prof.id].days)[0];
  ok(stored.data[prof.id].days[todayKey].done === true, 'day marked done in storage');
  ok(stored.data[prof.id].streak.count === 1, 'streak is 1');
  ok(stored.data[prof.id].stickers.length === 1, 'one sticker stored');
  ok(Object.keys(stored.data[prof.id].items).length === 10, '10 item records stored');

  await page.reload({ waitUntil: 'networkidle' });
  ok((await page.locator('.daily h2').textContent()).includes('Siap'), 'home still done after reload');
  ok(await page.locator('#dailyBtn').count() === 0, 'daily button gone once done');

  console.log('\n■ album');
  await page.click('#albumBtn');
  await page.waitForSelector('.album-grid');
  ok(await page.locator('.album-cell.owned').count() === 1, 'album shows 1 owned sticker');
  await shot(page, '05-album-mobile');
  await noOverflow(page, 'album');
  await page.click('#backBtn');

  console.log('\n■ reading mode (Baca)');
  await page.waitForSelector('#bacaBtn');
  await page.click('#bacaBtn');
  await page.waitForSelector('.baca .passage-card');
  ok((await page.locator('.baca h1').first().textContent()).trim() === 'Baca', 'Baca view opens from home');
  ok(await page.locator('.passage-card').count() === 18, `Baca lists all 18 passages (got ${await page.locator('.passage-card').count()})`);
  ok(await page.locator('[data-testid=passage-baca-bm-01]').count() === 1 && await page.locator('[data-testid=passage-baca-bi-08]').count() === 1, 'both BM and English passages are listed');
  await shot(page, '20-baca-list-mobile');
  await noOverflow(page, 'baca list');

  // read a BM passage
  await page.click('[data-testid=passage-baca-bm-01]');
  await page.waitForSelector('#passageText');
  const pText = (await page.locator('#passageText').innerText()).trim();
  ok(pText.split(/\s+/).length >= 25, `passage text is rendered (${pText.split(/\s+/).length} words)`);
  const pFont = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#passageText')).fontSize));
  ok(pFont >= 22, `passage text is big on a phone (${pFont}px)`);
  ok(await page.locator('#readAloud').isVisible(), 'the Baca (read aloud) button is there');
  await page.click('#readAloud');                 // exercise the TTS path — headless may have no voice
  await page.waitForTimeout(120);
  const wordRows = page.locator('.word-row');
  const wordCount = await wordRows.count();
  ok(wordCount >= 2 && wordCount <= 4, `Perkataan baharu lists ${wordCount} words`);
  ok((await wordRows.first().innerText()).replace(/\s+/g, ' ').trim().length > 8, 'a new-word row shows the word and its meaning');
  await shot(page, '21-passage-mobile');
  await noOverflow(page, 'passage screen');

  // answer the three questions: miss the first, get the rest right
  await page.click('#startQuestions');
  await page.waitForSelector('#prompt');
  ok(await page.locator('.passage-ref').count() === 1, 'the passage stays visible above the comprehension question');
  ok((await readBar(page)) === 33, `reading progress starts at 33% (got ${await readBar(page)})`);
  await answerCurrent(page, { wrong: true });
  ok((await page.locator('.sheet').getAttribute('class')).includes('try'), 'a reading miss shows the warm "Belum tepat" sheet');
  ok((await page.locator('.sheet').innerText()).includes('Belum tepat'), 'the miss wording is "Belum tepat"');
  ok(await page.locator('.passage-ref').count() === 0, 'the story steps aside on the feedback sheet');
  const sheetOverlap = await page.evaluate(() => {
    const sheet = document.querySelector('.sheet').getBoundingClientRect();
    const card = document.querySelector('.card.q').getBoundingClientRect();
    const hit = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const opts = [...document.querySelectorAll('#answers .opt, #typeInput, #typeForm button')].map((el) => el.getBoundingClientRect());
    return hit(sheet, card) || opts.some((o) => hit(sheet, o));
  });
  ok(sheetOverlap === false, 'the feedback sheet does not cover the question or its options');
  await shot(page, '22-reading-question-mobile');
  await noOverflow(page, 'reading question');
  await page.click('#nextBtn');
  const stR = await state(page);
  ok(stR.mode === 'baca' && stR.queue[stR.queue.length - 1] === 'baca-bm-01-q1', 'the missed reading question is requeued to the end');
  await playThrough(page);
  ok(await page.locator('.summary').count() === 1, 'the reading sitting reaches a summary');
  const sumR = (await page.locator('.summary').innerText()).replace(/\n+/g, ' · ');
  ok(/2 daripada 3 betul/.test(sumR), `reading summary scores the first attempt (got "${sumR}")`);
  ok(/1 soalan diulang/.test(sumR), 'reading summary mentions the repeated question');
  ok(await page.locator('.summary .sticker-card').count() === 0, 'reading awards no daily sticker');
  await shot(page, '23-reading-summary-mobile');

  await page.click('#moreBtn');
  await page.waitForSelector('.baca .passage-card');
  const doneCard = (await page.locator('[data-testid=passage-baca-bm-01]').innerText()).replace(/\n+/g, ' ');
  ok(/Siap/.test(doneCard), `the finished passage is marked Siap on the Baca list (got "${doneCard}")`);

  const storedR = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
    return db.data[db.profiles[0].id].reading;
  });
  ok(storedR['baca-bm-01'] && storedR['baca-bm-01'].done === true, 'reading progress is stored in the profile');
  ok(storedR['baca-bm-01'].answers['baca-bm-01-q1'] === false, 'the stored reading record keeps the first attempt, not the retry');
  ok(Object.keys(storedR['baca-bm-01'].answers).length === 3 && Object.keys(storedR['baca-bm-01'].answers).every((k) => k.startsWith('baca-bm-01-q')), 'three question answers stored for the passage');
  const dayBefore = await page.evaluate((n) => window.__jb.items === n, bankTotal);
  ok(dayBefore, `reading questions never enter the daily pool (${bankTotal} items)`);

  // an English passage: one of its questions is typed, not picked
  await page.click('[data-testid=passage-baca-bi-01]');
  await page.waitForSelector('#passageText');
  ok(/house/i.test(await page.locator('#passageText').innerText()), 'an English passage reads in English');
  await page.click('#startQuestions');
  await page.waitForSelector('#prompt');
  const biTypes = ['baca-bi-01-q1', 'baca-bi-01-q2', 'baca-bi-01-q3'].map((id) => itemsById.get(id).type);
  await playThrough(page);
  const sumBi = (await page.locator('.summary').innerText()).replace(/\n+/g, ' · ');
  ok(/3 daripada 3 betul/.test(sumBi), `English passage scored 3/3 with a typed answer (${biTypes.join('/')} → "${sumBi}")`);

  // resume: a passage left half-answered picks up where the child stopped
  await page.click('#moreBtn');
  await page.waitForSelector('.baca .passage-card');
  await page.click('[data-testid=passage-baca-bm-02]');
  await page.waitForSelector('#startQuestions');
  await page.click('#startQuestions');
  await page.waitForSelector('#prompt');
  await answerCurrent(page);
  await page.click('#nextBtn');
  await page.waitForTimeout(60);
  await page.click('#quitBtn');
  await page.waitForSelector('.baca .passage-card');
  ok(await page.evaluate(() => window.__jb.view === 'baca'), 'quitting a reading sitting returns to the Baca list');
  await page.click('[data-testid=passage-baca-bm-02]');
  await page.waitForSelector('#startQuestions');
  await page.click('#startQuestions');
  await page.waitForSelector('#prompt');
  const stResumeBaca = await state(page);
  ok(stResumeBaca.queue.length === 2, `reopening queues only the 2 unanswered questions (got ${stResumeBaca.queue.length})`);
  ok((await readBar(page)) === 67, `the resumed reading bar starts at 67% (got ${await readBar(page)})`);
  await page.click('#quitBtn');
  await page.waitForSelector('.baca .passage-card');
  await page.click('#backBtn');
  await page.waitForSelector('#bacaBtn');
  ok((await page.locator('#bacaBtn').innerText()).includes('2 / 18'), `home counts the 2 passages read (${(await page.locator('#bacaBtn').innerText()).replace(/\n+/g, ' · ')})`);

  console.log('\n■ parent gate');
  // the child cannot see or reach the parent progress view: nothing is rendered until the gate opens
  ok(await page.locator('[data-testid=parent-progress]').count() === 0, 'no parent progress view on the child screen');
  ok(await page.locator('#parentBtn').isVisible(), 'the parent entry point is the ⚙️ button');
  await page.click('#parentBtn');
  await page.waitForSelector('.modal');
  ok((await page.evaluate(() => window.__jb.view)) === 'home', 'the gate opens over the child screen, not a parent view');
  ok(await page.locator('[data-testid=parent-progress]').count() === 0, 'no progress view behind the gate');
  const q = await page.locator('.gate-q').textContent();
  const [a, b] = q.match(/\d+/g).map(Number);
  await page.fill('#gateInput', String(a + b + 1));
  await page.click('#gateOk');
  ok(await page.locator('.modal').count() === 1, 'wrong gate answer keeps the modal shut');
  ok(await page.locator('[data-testid=parent-progress]').count() === 0, 'a wrong gate answer still shows no progress view');
  await page.fill('#gateInput', String(a * b));
  await page.click('#gateOk');
  await page.waitForSelector('.stat-row');
  ok((await page.locator('h1').first().textContent()).includes('Untuk ibu bapa'), 'parent screen opens');
  await shot(page, '06-parent-mobile');
  await noOverflow(page, 'parent');

  console.log('\n■ parent progress view (played day)');
  const progTxt = (sel) => page.locator(sel).innerText();
  ok(await page.locator('[data-testid=parent-progress]').isVisible(), 'the progress section renders behind the gate');
  ok((await progTxt('[data-testid=val-days]')).trim() === '1', `7 days: 1 day completed (got ${(await progTxt('[data-testid=val-days]')).trim()})`);
  ok((await progTxt('[data-testid=val-questions]')).trim() === '10', `7 days: 10 questions answered (got ${(await progTxt('[data-testid=val-questions]')).trim()})`);
  ok((await progTxt('[data-testid=val-stickers]')).trim() === '1', `7 days: 1 sticker (got ${(await progTxt('[data-testid=val-stickers]')).trim()})`);
  ok(/7 hari lepas/.test(await progTxt('[data-testid=window-range]')), 'the window is labelled as the last 7 days');
  for (const sub of ['bm', 'math', 'bi', 'adm']) {
    ok(await page.locator(`[data-testid=prog-${sub}]`).count() === 1, `subject block ${sub} renders`);
  }
  // every standard row matches the standards of the items actually answered in the day record
  const dayCodes = new Map();   // subject -> Set of codes
  for (const id of Object.keys(stored.data[prof.id].days[todayKey].answers)) {
    const it = itemsById.get(id);
    if (!dayCodes.has(it.subject)) dayCodes.set(it.subject, new Set());
    dayCodes.get(it.subject).add(it.code);
  }
  const bmRows = await page.$$eval('[data-testid=prog-bm] .std-row', (els) => els.map((e) => e.getAttribute('data-testid')));
  const bmShown = bmRows.map((t) => t.replace('std-bm-', '')).sort();
  ok(bmShown.length === dayCodes.get('bm').size && bmShown.every((c) => dayCodes.get('bm').has(c)),
    `BM standards listed are the ones in the day record (${bmShown.join(', ')} vs ${[...dayCodes.get('bm')].sort().join(', ')})`);
  ok(bmShown.length >= 1 && bmRows.length >= 1, 'at least one standard row exists');
  const firstStd = await page.locator('[data-testid=prog-bm] .std-row').first().innerText();
  ok(/^\d+\.\d+\.\d+/.test(firstStd.replace(/\n/g, ' ').trim()), `a standard row starts with its printed code (got "${firstStd.replace(/\n/g, ' · ')}")`);
  ok(/1\/1 · 100%/.test(firstStd), `a standard row shows first-attempt count and % (got "${firstStd.replace(/\n/g, ' · ')}")`);
  ok((await page.locator('[data-testid=prog-bm] .std-row .std-text').first().innerText()).trim().length > 8,
    'a standard row shows the standard wording from the curriculum map');
  ok(/dilihat \d+ soalan · terakhir /.test(firstStd), 'a standard row shows seen count and last-seen date');
  ok((await progTxt('[data-testid=acc-bm]')).trim() === 'Ketepatan 100%', `BM accuracy is labelled and 100% on an all-correct day (got ${(await progTxt('[data-testid=acc-bm]')).trim()})`);
  ok(await page.locator('[data-testid=parent-repeat] .repeat-row').count() === 0, 'Perlu ulang is empty after a clean day');
  ok(/Belum ada standard yang perlu diulang/.test(await progTxt('[data-testid=parent-repeat]')), 'Perlu ulang says so in words when empty');
  ok(/sekurang-kurangnya 3 cubaan pertama/.test(await progTxt('[data-testid=parent-repeat]')), 'Perlu ulang states its minimum-attempts rule');
  ok(await page.locator('[data-testid=parent-subjects]').isVisible(), 'per-standard list renders');

  await page.locator('[data-size="6"]').click();
  ok(await page.locator('[data-size="6"]').getAttribute('class') === 'chip is-on', 'daily size switched to 6');
  await page.click('#extraBtn');
  const stored2 = await page.evaluate(() => JSON.parse(localStorage.getItem('jom-belajar:v1')));
  ok(stored2.profiles[0].settings.dailySize === 6, 'size saved to the profile');
  ok(Object.values(stored2.data[prof.id].extraRounds)[0] === 1, 'extra round granted');
  await page.click('#backBtn');

  console.log('\n■ extra round — one wrong answer comes back');
  await page.click('#extraBtn');
  await page.waitForSelector('#prompt');
  const st0 = await state(page);
  const firstId = st0.queue[0];
  await answerCurrent(page, { wrong: true });
  const sheetClass = await page.locator('.sheet').getAttribute('class');
  ok(sheetClass.includes('try'), 'wrong answer shows the warm "belum tepat" sheet');
  await shot(page, '07-feedback-mobile');
  await page.click('#nextBtn');
  const st1 = await state(page);
  ok(st1.queue[st1.queue.length - 1] === firstId, 'the missed item was requeued to the end');
  ok(st1.phase === 'ask', 'back to the question after the sheet');
  await playThrough(page);
  ok((await page.locator('.summary').count()) === 1, 'extra round reaches a summary');
  const extraSum = await page.locator('.summary').innerText();
  ok(/5 daripada 6 betul/.test(extraSum), `extra summary scores the first attempt (got "${extraSum.replace(/\n+/g, ' · ')}")`);
  ok(!/Semua betul/.test(extraSum), 'a missed-then-corrected question is not reported as "Semua betul!"');
  await page.click('#homeBtn');

  console.log('\n■ free practice (BM)');
  await page.click('[data-testid=subject-bm]');
  await page.waitForSelector('#prompt');
  const practiceN = await playThrough(page, { wrongOn: 0 });
  ok(practiceN >= 8, `practice asks at least 8 questions (got ${practiceN})`);
  ok((await page.locator('.summary').count()) === 1, 'practice reaches a summary');
  const sumText = await page.locator('.summary').innerText();
  ok(!/Pelekat baharu/.test(sumText), 'practice awards no sticker');
  await page.click('#homeBtn');

  console.log('\n■ daily resume — picks up where the child stopped and scores the first attempt');
  await page.evaluate(() => localStorage.removeItem('jom-belajar:v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.fill('#nameInput', 'Budi');
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  const fullQueue = (await state(page)).queue.slice();
  ok(fullQueue.length === 10, `Budi's day starts with 10 questions (got ${fullQueue.length})`);
  for (let i = 0; i < 3; i++) {
    await answerCurrent(page);
    await page.click('#nextBtn');
    await page.waitForTimeout(60);
  }
  await page.click('#quitBtn');
  await page.waitForSelector('.daily');
  const homeMid = await page.locator('.daily').innerText();
  ok(/Sambung tugasan/.test(homeMid) && /3 daripada 10/.test(homeMid), `home offers to resume (${homeMid.replace(/\n+/g, ' · ')})`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  const stResume = await state(page);
  ok(stResume.queue.length === 7, `resume queues the 7 unanswered questions (got ${stResume.queue.length})`);
  ok(stResume.queue[0] === fullQueue[3], `resume starts at question 4 (${stResume.queue[0]} vs ${fullQueue[3]})`);
  const startPct = await readBar(page);
  ok(startPct === 40, `resume bar starts at 40% (got ${startPct})`);
  const resumeBar = [];
  await playThrough(page, { wrongOn: 0, barLog: resumeBar });
  ok(nonDecreasing(resumeBar), `resume bar never steps backwards (${resumeBar.join(' ')})`);
  const daySum = await page.locator('.summary').innerText();
  ok(/9 daripada 10 betul/.test(daySum), `day summary counts the first attempt (got "${daySum.replace(/\n+/g, ' · ')}")`);
  ok(!/Semua betul/.test(daySum), 'one first-attempt miss is not "Semua betul!"');
  ok(/1 soalan diulang/.test(daySum), 'summary mentions the repeated question');
  const storedB = await page.evaluate(() => JSON.parse(localStorage.getItem('jom-belajar:v1')));
  const profB = storedB.profiles.find((p) => p.name === 'Budi');
  const dayKeyB = Object.keys(storedB.data[profB.id].days)[0];
  const dayB = storedB.data[profB.id].days[dayKeyB];
  ok(dayB.answers[fullQueue[3]] === false, 'the stored day keeps the wrong first attempt, not the retry');
  ok(Object.keys(dayB.answers).length === 10, `all 10 answers recorded (got ${Object.keys(dayB.answers).length})`);
  await page.click('#homeBtn');

  console.log('\n■ trace stroke guidance (real question) + parent progress with history');
  // A fresh profile whose day is one trace item — the new confusable lowercase 'd' —
  // so the numbered start point and the ghost first stroke are on screen through the real UI.
  await page.evaluate(() => localStorage.removeItem('jom-belajar:v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.fill('#nameInput', 'Dewi');
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
  const seedDay = await page.evaluate(async () => {
    const sched = await import('/js/scheduler.js');
    const today = sched.todayStr();
    const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
    const pid = db.profiles[0].id;
    db.data[pid].days[today] = { ids: ['t1-bm-0100'], answers: {}, done: false, sticker: null };
    localStorage.setItem('jom-belajar:v1', JSON.stringify(db));
    return { pid, today };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.daily');
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  ok((await page.getAttribute('#traceCanvas', 'data-glyph')) === 'd', 'the seeded trace question is the new lowercase d item');
  ok(/'d'/.test(await page.locator('#prompt').innerText()), 'the prompt names the letter to trace');
  ok(await page.locator('[data-testid=trace-hint]').isVisible(), 'the trace screen tells the child where to start');
  ok((await page.locator('[data-testid=trace-hint]').innerText()).includes('nombor 1'), 'the hint names the numbered start point');
  await shot(page, '30-trace-guidance-mobile');
  {
    await page.locator('#traceCanvas').scrollIntoViewIfNeeded();
    const box = await page.locator('#traceCanvas').boundingBox();
    const pts = await page.evaluate(async () => {
      const t = await import('/js/trace.js');
      return t.sampleMaskPoints(t.buildGlyphMask('d', 200), 90);
    });
    const at = ([x, y]) => [box.x + (x / 200) * box.width, box.y + (y / 200) * box.height];
    const [sx, sy] = at(pts[0]);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (const p of pts.slice(1)) { const [x, y] = at(p); await page.mouse.move(x, y, { steps: 2 }); }
    await page.mouse.up();
    await page.click('#traceDone');
    await page.waitForSelector('.sheet.ok');
    ok(true, 'a real stroke on the new d glyph passes');
  }
  await page.click('#nextBtn');
  await page.waitForSelector('.summary');
  const sumD = await page.locator('.summary').innerText();
  ok(/1 daripada 1 betul/.test(sumD), `the one-question trace day is scored (got "${sumD.replace(/\n+/g, ' · ')}")`);
  await page.click('#homeBtn');
  await page.waitForSelector('#bacaBtn');

  // Two earlier days each missed the same standard (4.1.2); one day ten days back
  // (a different standard, answered right) must fall outside the 7-day window.
  const stdItems = [...itemsById.values()].filter((it) => it.subject === 'bm' && it.code === '4.1.2' && it.id !== 't1-bm-0100');
  const outsideItem = [...itemsById.values()].find((it) => it.subject === 'bm' && it.code === '3.1.1');
  await page.evaluate(({ today, missIds, outsideId }) => {
    const addDays = (iso, n) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dd = new Date(y, m - 1, d + n);
      return `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
    };
    const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
    const pid = db.profiles[0].id;
    const days = db.data[pid].days;
    days[addDays(today, -1)] = { ids: [missIds[0]], answers: { [missIds[0]]: false }, done: true, sticker: '🌟' };
    days[addDays(today, -2)] = { ids: [missIds[1]], answers: { [missIds[1]]: false }, done: true, sticker: '🍎' };
    days[addDays(today, -10)] = { ids: [outsideId], answers: { [outsideId]: true }, done: true, sticker: '🐣' };
    // the item records the app would have written alongside those days
    const data = db.data[pid];
    const rec = (id, ok, date) => { data.items[id] = { box: ok ? 1 : 0, seen: 1, wrong: ok ? 0 : 1, due: date, lastSeen: date }; };
    rec(missIds[0], false, addDays(today, -1));
    rec(missIds[1], false, addDays(today, -2));
    rec(outsideId, true, addDays(today, -10));
    localStorage.setItem('jom-belajar:v1', JSON.stringify(db));
  }, { today: seedDay.today, missIds: stdItems.slice(0, 2).map((i) => i.id), outsideId: outsideItem.id });

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#bacaBtn');
  ok(await page.locator('[data-testid=parent-progress]').count() === 0, 'no progress view before the gate on the reloaded profile');
  await page.click('#parentBtn');
  await page.waitForSelector('.gate-q');
  const qg = await page.locator('.gate-q').textContent();
  const [ga, gb] = qg.match(/\d+/g).map(Number);
  await page.fill('#gateInput', String(ga * gb));
  await page.click('#gateOk');
  await page.waitForSelector('#parentProgress');
  ok((await progTxt('[data-testid=val-days]')).trim() === '3', `7 days: 3 days completed, the -10 day excluded (got ${(await progTxt('[data-testid=val-days]')).trim()})`);
  ok((await progTxt('[data-testid=val-questions]')).trim() === '3', `7 days: 3 questions answered (got ${(await progTxt('[data-testid=val-questions]')).trim()})`);
  ok((await progTxt('[data-testid=val-stickers]')).trim() === '3', `7 days: 3 stickers (got ${(await progTxt('[data-testid=val-stickers]')).trim()})`);
  ok((await progTxt('[data-testid=acc-bm]')).trim() === 'Ketepatan 50%', `BM first-attempt accuracy is 2/4 = 50% (got ${(await progTxt('[data-testid=acc-bm]')).trim()})`);
  const std412 = await page.locator('[data-testid="std-bm-4.1.2"]').innerText();
  ok(/1\/3 · 33%/.test(std412), `the weak standard shows 1/3 first attempts and 33% (got "${std412.replace(/\n+/g, ' · ')}")`);
  ok(/Membentuk dan menekap abjad/.test(std412), 'the standard row carries the printed standard wording');
  ok(/dilihat 3 soalan/.test(std412), `the standard row counts the 3 items seen for it (got "${std412.replace(/\n+/g, ' · ')}")`);
  ok(/terakhir 2\d /.test(std412), `the standard row shows its last-seen date (got "${std412.replace(/\n+/g, ' · ')}")`);
  ok(await page.locator('[data-testid="repeat-bm-4.1.2"]').count() === 1, 'Perlu ulang lists the weakest standard (4.1.2)');
  ok(await page.locator('.repeat-row').count() === 1, `Perlu ulang lists only standards at or above the minimum attempts (got ${await page.locator('.repeat-row').count()})`);
  const rep = await page.locator('[data-testid="repeat-bm-4.1.2"]').innerText();
  ok(/1\/3 betul · 33%/.test(rep), `Perlu ulang shows the first-attempt rate (got "${rep.replace(/\n+/g, ' · ')}")`);
  ok((await progTxt('[data-testid=acc-math]')).trim() === 'Tiada cubaan', 'a subject with no attempts says so instead of 0%');
  await shot(page, '31-parent-progress-history-mobile');
  await noOverflow(page, 'parent progress with history');
  await page.click('#backBtn');
  await page.waitForSelector('#bacaBtn');

  console.log('\n■ daily closed on the final feedback still gets its sticker and streak');
  await page.evaluate(() => localStorage.removeItem('jom-belajar:v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.fill('#nameInput', 'Cika');
  await page.click('#profileForm button[type=submit]');
  await page.waitForSelector('.daily');
  await page.click('#dailyBtn');
  await page.waitForSelector('#prompt');
  for (let i = 0; i < 10; i++) {
    await answerCurrent(page);
    if (i < 9) { await page.click('#nextBtn'); await page.waitForTimeout(60); }
  }
  const readCika = () => page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
    const p = db.profiles[0];
    const k = Object.keys(db.data[p.id].days)[0];
    const day = db.data[p.id].days[k];
    return { date: k, done: day.done, answers: Object.keys(day.answers).length, sticker: day.sticker, stickers: db.data[p.id].stickers, streak: db.data[p.id].streak };
  });
  const preC = await readCika();
  ok(preC.done === false && preC.answers === 10, `10 answered on the final feedback, day not yet done (${JSON.stringify(preC)})`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.daily');
  const homeMidC = await page.locator('.daily').innerText();
  ok(/Sambung/.test(homeMidC) && /10 daripada 10/.test(homeMidC), `home offers to finish the answered day (${homeMidC.replace(/\n+/g, ' · ')})`);
  await page.click('#dailyBtn');
  await page.waitForSelector('.summary');
  const sumC = await page.locator('.summary').innerText();
  ok(/Semua betul!/.test(sumC) && /10 daripada 10 betul/.test(sumC), `summary shows the earned result (${sumC.replace(/\n+/g, ' · ')})`);
  ok(await page.locator('.summary .sticker-card').count() === 1, 'the sticker is shown in the summary');
  const postC = await readCika();
  ok(postC.done === true, 'day marked done after Sambung');
  ok(postC.stickers.length === 1 && postC.sticker === postC.stickers[0], `sticker minted and pushed to the album (${JSON.stringify(postC.stickers)})`);
  ok(postC.streak.count === 1 && postC.streak.lastDone === postC.date, `streak bumped to 1 (${JSON.stringify(postC.streak)})`);
  await page.click('#homeBtn');
  await page.waitForSelector('.daily');
  const homeStickerC = (await page.locator('.daily .sticker-card span').first().textContent()).trim();
  ok(homeStickerC === postC.sticker, `home shows the earned sticker ${postC.sticker}, not a placeholder (got ${homeStickerC})`);

  console.log('\n■ trace geometry (in-browser canvas)');
  const traceRes = await page.evaluate(async () => {
    const t = await import('/js/trace.js');
    const m = t.buildGlyphMask('A', 200);
    const good = t.scorePoints(m, t.sampleMaskPoints(m, 90));
    const corner = t.scorePoints(m, Array.from({ length: 30 }, (_, i) => [8, 8 + i * 0.5]));
    const b = t.buildGlyphMask('a', 200);
    const bd = t.scorePoints(b, t.sampleMaskPoints(b, 90));
    return { inkA: m.ink, good, corner, inkA_lower: b.ink, bd };
  });
  ok(traceRes.inkA > 100, `glyph mask has ink (${traceRes.inkA}px)`);
  ok(traceRes.good.pass === true, `tracing along the glyph passes (coverage ${traceRes.good.coverage.toFixed(2)}, spill ${traceRes.good.spill.toFixed(2)})`);
  ok(traceRes.corner.pass === false, `a scribble in the corner fails (coverage ${traceRes.corner.coverage.toFixed(2)})`);
  ok(traceRes.bd.pass === true, 'lowercase glyph also scores pass');
  const glyphs = [...new Set([...itemsById.values()].filter((it) => it.type === 'trace').map((it) => it.answer))];
  const untraceable = await page.evaluate(async (list) => {
    const t = await import('/js/trace.js');
    return list.filter((g) => {
      const m = t.buildGlyphMask(g, 200);
      return !(m.ink > 100 && t.scorePoints(m, t.sampleMaskPoints(m, 90)).pass);
    });
  }, glyphs);
  ok(untraceable.length === 0, `all ${glyphs.length} distinct trace glyphs in the banks are traceable${untraceable.length ? ' — failed: ' + untraceable.map((g) => JSON.stringify(g)).join(', ') : ''}`);

  // the sweep still rejects wrong strokes for every glyph: unfixed thresholds
  const neg = await page.evaluate(async (list) => {
    const t = await import('/js/trace.js');
    const corner = Array.from({ length: 30 }, (_, i) => [8, 8 + i * 0.5]);
    const vline = [[100, 10], [100, 100], [100, 190]];
    const hline = [[10, 100], [100, 100], [190, 100]];
    const circle = Array.from({ length: 48 }, (_, i) => [100 + 70 * Math.cos((i / 47) * Math.PI * 2), 100 + 70 * Math.sin((i / 47) * Math.PI * 2)]);
    const bad = { scribble: [], vline: [], hline: [], circle: [] };
    for (const g of list) {
      const m = t.buildGlyphMask(g, 200);
      if (t.scorePoints(m, corner).pass) bad.scribble.push(g);
      if (t.scorePoints(m, vline).pass) bad.vline.push(g);
      if (t.scorePoints(m, hline).pass) bad.hline.push(g);
      if (t.scorePoints(m, circle).pass) bad.circle.push(g);
    }
    return bad;
  }, glyphs);
  ok(neg.scribble.length === 0, `a corner scribble fails all ${glyphs.length} glyphs${neg.scribble.length ? ' — passed: ' + neg.scribble.join(' ') : ''}`);
  ok(neg.vline.length === 0, `a straight vertical line fails all ${glyphs.length} glyphs${neg.vline.length ? ' — passed: ' + neg.vline.join(' ') : ''}`);
  ok(neg.hline.length === 0, `a straight horizontal line fails all ${glyphs.length} glyphs${neg.hline.length ? ' — passed: ' + neg.hline.join(' ') : ''}`);
  ok(neg.circle.length === 0, `a circle fails all ${glyphs.length} glyphs${neg.circle.length ? ' — passed: ' + neg.circle.join(' ') : ''}`);

  // stroke guidance: numbered start point + ghost first stroke, on an empty canvas
  const guide = await page.evaluate(async () => {
    const t = await import('/js/trace.js');
    const c = document.createElement('canvas');
    c.id = 'probeGuideCanvas';
    c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:320px;opacity:0.01;pointer-events:none';
    document.body.appendChild(c);
    const h = t.mountTrace(c, 'b', { size: 320 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const px = () => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const d0 = px();
    let green = 0;
    for (let i = 0; i < d0.length; i += 4) {
      if (d0[i + 3] && d0[i + 1] > d0[i] + 30 && d0[i + 1] > 90) green++;
    }
    const frameA = c.toDataURL();
    await new Promise((r) => setTimeout(r, 600));
    const frameB = c.toDataURL();
    const m = t.buildGlyphMask('b', 200);
    const out = {
      green,
      moved: frameA !== frameB,
      start: h.start,
      maskStart: m.start,
      leg: h.leg,
      legOnInk: h.leg.every(([x, y]) => m.mask[y * 200 + x] === 1),
    };
    h.destroy();
    c.remove();
    return out;
  });
  ok(guide.green > 200, `the numbered start badge and ghost stroke are painted (${guide.green} green px)`);
  ok(guide.start[0] === guide.maskStart[0] && guide.start[1] === guide.maskStart[1],
    `the start point is the scoring mask's start (${guide.start} vs ${guide.maskStart})`);
  ok(guide.leg.length >= 5 && guide.leg[0][0] === guide.maskStart[0] && guide.leg[0][1] === guide.maskStart[1],
    `the ghost stroke starts at the start point (${guide.leg.length} points)`);
  ok(guide.legOnInk, 'every ghost-stroke point sits on the glyph ink of the same mask');
  ok(guide.moved, 'the ghost stroke animates while the canvas is empty');

  console.log('\n■ no runtime errors');
  ok(errors.length === 0, errors.length ? 'errors: ' + errors.slice(0, 3).join(' | ') : 'no console/page errors');

  await ctx.close();

  console.log('\n■ desktop layout');
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await ctx2.newPage();
  await newProfile(p2, 'Aina');
  await shot(p2, '10-home-desktop');
  await p2.click('#dailyBtn');
  await p2.waitForSelector('#prompt');
  await shot(p2, '11-question-desktop');
  await noOverflow(p2, 'desktop session');
  await p2.click('#quitBtn');
  await p2.waitForSelector('#bacaBtn');
  await p2.click('#bacaBtn');
  await p2.waitForSelector('.baca .passage-card');
  await shot(p2, '12-baca-desktop');
  await noOverflow(p2, 'desktop baca list');
  await p2.click('[data-testid=passage-baca-bi-04]');
  await p2.waitForSelector('#passageText');
  const deskFont = await p2.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#passageText')).fontSize));
  ok(deskFont >= 22, `passage text is big on a desktop too (${deskFont}px)`);
  await shot(p2, '13-passage-desktop');
  await noOverflow(p2, 'desktop passage');
  await ctx2.close();

  await browser.close();
  if (serverProc) serverProc.kill();

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
