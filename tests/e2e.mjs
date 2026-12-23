// End-to-end: real browser, real clicks, a whole daily session played to the summary.
//   node tests/e2e.mjs [baseUrl] [--shots <dir>]
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { silenceSpeech } from './fake-speech.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:4173';
const shotsIdx = process.argv.indexOf('--shots');
const shotsDir = shotsIdx > -1 ? process.argv[shotsIdx + 1] : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const itemsById = new Map();
// Reading passages by id — the source text the Baca screen must render unchanged.
const passagesById = new Map();
for (const s of ['bm', 'math', 'bi', 'adm']) {
  const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
  for (const it of bank.items) itemsById.set(it.id, { ...it, subject: s });
}
const bmItems = [...itemsById.values()].filter((it) => it.subject === 'bm').length;
const bankTotal = itemsById.size;
// Printed standard wording, keyed 'subject:code' exactly as js/app.js builds it.
const stdText = new Map();
for (const s of ['bm', 'math', 'bi', 'adm']) {
  const topics = JSON.parse(readFileSync(join(root, 'data', 'curriculum', `t1-${s}.json`), 'utf8'));
  for (const th of topics.themes) for (const sub of th.subthemes) for (const std of sub.standards) {
    if (std && std.code && std.text) stdText.set(`${topics.subject}:${std.code}`, std.text);
  }
}
// Reading comprehension questions answer through the same machinery, so the
// helpers can find them here too — but they are NOT part of the daily pool.
for (const s of ['bm', 'bi']) {
  const reading = JSON.parse(readFileSync(join(root, 'data', 'reading', `t1-${s}.json`), 'utf8'));
  for (const p of reading.passages) {
    passagesById.set(p.id, p);
    for (const q of p.questions) itemsById.set(q.id, { ...q, subject: s, reading: true });
  }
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

// 30 stickers must fill whole rows: the grid's column count has to divide 30, or the
// last row is a short ragged remnant (7 columns on a tablet left 2 cells).
async function albumGridIsEven(page, label) {
  const g = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('.album-grid .album-cell')];
    const rows = new Map();
    for (const c of cells) {
      const top = Math.round(c.getBoundingClientRect().top);
      rows.set(top, (rows.get(top) || 0) + 1);
    }
    return { n: cells.length, counts: [...rows.values()] };
  });
  const cols = g.counts[0] || 0;
  ok(g.n === 30 && cols > 0 && 30 % cols === 0 && g.counts.every((c) => c === cols),
    `${label}: the 30 sticker slots fill whole rows (${g.counts.length} rows of ${cols}: ${g.counts.join(',')})`);
}

async function run() {
  await ensureServer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await silenceSpeech(ctx);   // the OS voice (SAPI) is not muted by --mute-audio: record instead of speak
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  console.log('\n■ onboarding');
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  ok((await page.locator('h1').first().textContent()).includes('Jom Belajar'), 'welcome heading');
  ok((await page.locator('form legend').first().textContent()).trim() === 'Pilih kawan', 'the avatar picker is labelled "Pilih kawan", not "Pilih wakil"');
  await shot(page, '01-welcome-mobile');
  await noOverflow(page, 'welcome');
  const avFit = await page.evaluate(() => {
    const card = document.querySelector('.card');
    const grid = document.querySelector('.avatar-grid');
    const cs = getComputedStyle(card);
    const cr = card.getBoundingClientRect();
    const gr = grid.getBoundingClientRect();
    return {
      over: Math.round(gr.right - (cr.right - parseFloat(cs.paddingRight))),
      cardOverflow: card.scrollWidth - card.clientWidth,
      chip: Math.round(document.querySelector('.avatar-chip').getBoundingClientRect().width),
    };
  });
  ok(avFit.over <= 1 && avFit.cardOverflow <= 1,
    `the 5-column avatar grid fits inside the card at 390px (${avFit.chip}px chips, right overhang ${avFit.over}px, card overflow ${avFit.cardOverflow}px)`);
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
  // TTS runs against a recording fake (tests/fake-speech.mjs): the app's real speech path
  // is exercised, but nothing reaches the OS voice, so a test run is silent.
  const q1 = itemsById.get((await state(page)).queue[0]);
  const spokenQ1 = await page.evaluate(() => ({ fake: window.__fakeSpeech === true, n: window.__spoken.count, last: window.__spoken.last() }));
  ok(spokenQ1.fake, 'the OS voice is replaced by a recording fake (the test run makes no sound)');
  ok(spokenQ1.n >= 1 && spokenQ1.last.text === (q1.speak || q1.prompt) && spokenQ1.last.voice === 'Fake BM' && spokenQ1.last.lang === 'ms-MY',
    `the question is read aloud in the BM voice (${JSON.stringify(spokenQ1.last)})`);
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
  ok(await page.locator('.daily .daily-sticker').count() === 1, 'the earned sticker sits in a centered .daily-sticker card (no inline style)');
  ok((await page.locator('.daily-sticker').getAttribute('style')) === null, 'the done-state sticker card carries no inline style attribute');

  console.log('\n■ album');
  await page.click('#albumBtn');
  await page.waitForSelector('.album-grid');
  await albumGridIsEven(page, 'phone');
  ok(await page.locator('.album-cell.owned').count() === 1, 'album shows 1 owned sticker');
  const albumBar = page.locator('.album-bar[role=progressbar]');
  ok(await albumBar.count() === 1 && await albumBar.getAttribute('aria-valuenow') === '3',
    `album progress bar reads 1/30 = 3% (got ${await albumBar.count() ? await albumBar.getAttribute('aria-valuenow') : 'no bar'})`);
  const ownedSlot = await page.locator('.album-cell.owned').getAttribute('data-slot');
  const ownedSticker = await page.locator('.album-cell.owned').getAttribute('data-sticker');
  const emptyNums = await page.$$eval('.album-cell.empty', (els) => els.map((e) => e.textContent.trim()));
  const wantNums = Array.from({ length: 30 }, (_, i) => String(i + 1)).filter((n) => n !== ownedSlot);
  ok(emptyNums.length === 29 && emptyNums.every((n, i) => n === wantNums[i]),
    `29 empty slots are numbered 1..30 around #${ownedSlot} (got start ${emptyNums.slice(0, 4).join(',')}…)`);
  ok(await page.locator('.album-cell.owned .sticker-art').count() === 1, 'the earned sticker is rendered as die-cut art');
  const artFilter = await page.locator('.album-cell.owned .sticker-art').evaluate((el) => getComputedStyle(el).filter);
  ok(/drop-shadow/.test(artFilter), `the sticker art carries the white die-cut drop-shadow filter (${artFilter.slice(0, 48)}…)`);
  await page.click('.album-cell.owned');
  await page.waitForSelector('#toast.show');
  const albumToast = (await page.locator('#toast').innerText()).trim();
  ok(albumToast.includes(`Pelekat #${ownedSlot}: ${ownedSticker}`), `tapping an earned sticker names it in a toast (got "${albumToast}")`);
  ok((await page.locator('.album-cell.owned').getAttribute('class')).includes('is-pop'), 'tapping an earned sticker plays the pop bounce');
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
  ok(await page.locator('.passage-card .p-go').count() === 18, `every unread passage card shows the chevron (got ${await page.locator('.passage-card .p-go').count()})`);
  await shot(page, '20-baca-list-mobile');
  await noOverflow(page, 'baca list');

  // read a BM passage
  await page.click('[data-testid=passage-baca-bm-01]');
  await page.waitForSelector('#passageText');
  const pText = (await page.locator('#passageText').innerText()).trim();
  ok(pText.split(/\s+/).length >= 25, `passage text is rendered (${pText.split(/\s+/).length} words)`);
  const srcBm1 = passagesById.get('baca-bm-01');
  const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
  ok(squash(pText) === squash(srcBm1.text), 'highlighting the new words leaves the passage text itself unchanged');
  const hlWords = (await page.locator('#passageText mark.word-hl').allInnerTexts()).map((w) => w.trim().toLowerCase());
  const curated = srcBm1.words.map((w) => w.word.toLowerCase());
  ok(hlWords.length >= 2, `Perkataan baharu are highlighted inside the passage text (${hlWords.length} marks)`);
  ok(hlWords.every((w) => curated.includes(w)), `every highlight is one of the passage's Perkataan baharu (${[...new Set(hlWords)].join(', ')} vs ${curated.join(', ')})`);
  const pFont = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#passageText')).fontSize));
  ok(pFont >= 22, `passage text is big on a phone (${pFont}px)`);
  ok(await page.locator('#readAloud').isVisible(), 'the Baca (read aloud) button is there');
  await page.click('#readAloud');                 // TTS path: the recorder fake, not the OS voice
  await page.waitForTimeout(120);
  const readBm = await page.evaluate(() => window.__spoken.last());
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  ok(readBm && readBm.text.length > 50 && norm(readBm.text).startsWith(norm(pText).slice(0, 20)),
    `Baca reads the passage text aloud (${readBm ? readBm.text.length : 0} chars)`);
  ok(readBm && readBm.voice === 'Fake BM' && readBm.lang === 'ms-MY',
    `the BM passage uses the BM voice (got ${JSON.stringify(readBm && { voice: readBm.voice, lang: readBm.lang })})`);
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
  await page.click('#readAloud');
  const readEn = await page.evaluate(() => window.__spoken.last());
  ok(readEn && readEn.voice === 'Fake EN' && readEn.lang === 'en-GB',
    `an English passage is read with the English voice, not the BM one (got ${JSON.stringify(readEn && { voice: readEn.voice, lang: readEn.lang })})`);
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
  ok((await page.locator('[data-testid=acc-bm]').getAttribute('class')) === 'pill is-done', 'a 100% accuracy pill is green (is-done)');
  const accPills = await page.$$eval('[data-testid^=acc-]', (els) => els.map((e) => ({ txt: e.textContent.trim(), cls: e.className })));
  ok(accPills.filter((p) => p.txt === 'Tiada cubaan').every((p) => p.cls === 'pill')
    && accPills.filter((p) => p.txt !== 'Tiada cubaan').every((p) => p.cls !== 'pill'),
    `no-attempt subjects stay neutral while attempted ones are coloured (${accPills.map((p) => `${p.txt}=${p.cls}`).join('; ')})`);
  const chipGeom = await page.$$eval('.size-chips .chip', (els) => els.map((e) => ({
    top: Math.round(e.getBoundingClientRect().top),
    fits: e.scrollWidth <= e.clientWidth + 1,
  })));
  ok(chipGeom.length === 3 && new Set(chipGeom.map((g) => g.top)).size === 1,
    `the 3 daily-size chips sit on one row at 390px (tops ${chipGeom.map((g) => g.top).join(', ')})`);
  ok(chipGeom.every((g) => g.fits), 'each daily-size chip label fits inside its pill');
  ok((await page.locator('#deleteBtn').getAttribute('class')).includes('btn-danger'),
    'the delete-profile button uses the destructive .btn-danger style');
  await page.click('#deleteBtn');
  ok((await page.locator('#deleteBtn').getAttribute('class')).includes('btn-danger is-confirm'),
    'a first tap arms the delete with is-confirm without firing it');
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

  console.log('\n■ trace stroke guidance (real question, stroke by stroke) + parent progress with history');
  // A fresh profile whose day is one trace item — the confusable lowercase 'd' (2 strokes:
  // the bowl, then the tall line on the right) — so the numbered strokes are on screen
  // through the real UI and the child's own swipes follow them.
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
  const hintTxt = async () => (await page.locator('[data-testid=trace-hint]').innerText()).trim();
  ok((await page.getAttribute('#traceCanvas', 'data-glyph')) === 'd', 'the seeded trace question is the new lowercase d item');
  ok(/'d'/.test(await page.locator('#prompt').innerText()), 'the prompt names the letter to trace');
  ok(await page.locator('[data-testid=trace-hint]').isVisible(), 'the trace screen tells the child where to start');
  ok((await hintTxt()) === 'Mulakan di nombor 1.', `the hint starts on stroke 1 (got "${await hintTxt()}")`);
  const dPaths = await page.evaluate(async () => {
    const t = await import('/js/trace.js');
    const { STROKE_PLANS } = await import('/js/strokes.js');
    return t.strokePaths(t.buildGlyphMask('d', 200), STROKE_PLANS['d']).paths;
  });
  ok(dPaths.length === 2 && dPaths.every((p) => p && p.length > 5), `lowercase d is guided as 2 strokes, bowl then stem (got ${dPaths.length})`);
  ok((await page.evaluate(() => window.__jb.trace && window.__jb.trace.total)) === 2, 'the mounted trace knows the glyph has 2 strokes');
  await page.waitForTimeout(320);
  await shot(page, '30-trace-guidance-stroke1-mobile');
  {
    await page.locator('#traceCanvas').scrollIntoViewIfNeeded();
    const box = await page.locator('#traceCanvas').boundingBox();
    const at = ([x, y]) => [box.x + (x / 200) * box.width, box.y + (y / 200) * box.height];
    const swipe = async (pts) => {
      const [sx, sy] = at(pts[0]);
      await page.mouse.move(sx, sy);
      await page.mouse.down();
      for (const p of pts.slice(1)) { const [x, y] = at(p); await page.mouse.move(x, y, { steps: 2 }); }
      await page.mouse.up();
    };
    await swipe(dPaths[0]);
    ok((await hintTxt()) === 'Seterusnya: nombor 2.', `after the bowl the guide moves on to stroke 2 (got "${await hintTxt()}")`);
    ok((await page.evaluate(() => window.__jb.trace.guide)) === 2, 'the guide is on stroke 2 of 2');
    await page.waitForTimeout(320);
    await shot(page, '30-trace-guidance-stroke2-mobile');
    await swipe(dPaths[1]);
    ok((await hintTxt()) === 'Bagus! Tekan Siap!', `after the last stroke the guide goes quiet (got "${await hintTxt()}")`);
    await page.click('#traceClear');
    ok((await hintTxt()) === 'Mulakan di nombor 1.', 'Padam puts the guide back on stroke 1');
    ok((await page.evaluate(() => window.__jb.trace.guide)) === 1, 'Padam resets the guide to stroke 1');
    await swipe(dPaths[0]);
    await swipe(dPaths[1]);
    await page.click('#traceDone');
    await page.waitForSelector('.sheet.ok');
    ok(true, 'two swipes that follow the guide score the d glyph as correct');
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
  ok((await page.locator('[data-testid=acc-bm]').getAttribute('class')) === 'pill is-try', 'a below-80% accuracy pill is amber (is-try), not the neutral lavender');
  ok((await page.locator('[data-testid=acc-math]').getAttribute('class')) === 'pill', 'no-attempt subjects stay neutral while an attempted subject is amber');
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

  console.log('\n■ content review — flag, list, export (parent gate only)');
  ok(await page.locator('[data-testid=review-open]').count() === 1, 'the parent view offers the content-review entry');
  ok(await page.locator('[data-testid=review-view]').count() === 0, 'no content-review view is rendered inside the parent view');
  // quick jump from a weak standard: Perlu ulang → review, pre-filtered to that code
  const bm412 = [...itemsById.values()].filter((it) => it.subject === 'bm' && it.code === '4.1.2');
  await page.evaluate(() => window.scrollTo(0, 1400));   // deep into the parent page first
  await page.click('[data-testid="repeat-open-bm-4.1.2"]');
  await page.waitForSelector('[data-testid=review-view]');
  ok((await page.evaluate(() => window.scrollY)) === 0,
    'a view opened from the far end of the parent page starts at the top, not mid-list');
  ok((await page.evaluate(() => window.__jb.view)) === 'review', 'the review view opens from the Perlu ulang row');
  ok((await page.inputValue('#revQuery')) === '4.1.2', 'the jump pre-fills the code filter');
  ok(await page.locator('.rev-item').count() === bm412.length, `the code filter shows the ${bm412.length} BM 4.1.2 items (got ${await page.locator('.rev-item').count()})`);
  ok((await page.locator('[data-testid=rev-shown]').innerText()).startsWith(`${bm412.length} soalan`), 'the match count is shown');

  // clear the filter → the whole BM bank
  await page.fill('#revQuery', '');
  await page.waitForTimeout(80);
  ok(await page.locator('.rev-item').count() === bmItems, `clearing the filter shows all ${bmItems} BM items (got ${await page.locator('.rev-item').count()})`);
  ok((await page.locator('[data-testid=rev-shown]').innerText()).startsWith(`${bmItems} soalan`), 'the counter follows the filter');
  const it1 = itemsById.get('t1-bm-0001');
  const card1 = await page.locator('[data-testid="rev-t1-bm-0001"]').innerText();
  ok(card1.includes(it1.prompt), 'a review card shows the prompt');
  ok(card1.includes('1.1.1'), 'a review card shows the printed standard code');
  ok(card1.includes(stdText.get('bm:1.1.1')), 'a review card shows the printed standard wording');
  ok(/Dengar & pilih/.test(card1), 'a review card shows the item type in words');
  ok(card1.includes(`Pilihan: ${it1.choices.join(' / ')}`), 'a listen item lists its choices');
  ok(card1.includes(`Jawapan`) && card1.includes(it1.answer), 'a review card shows the answer');
  ok(card1.includes(it1.explain), 'a review card shows the explanation');
  await shot(page, '32-parent-review-browse-mobile');
  await noOverflow(page, 'parent review browse');

  // flag one BM and one Matematik item
  const readFlags = () => page.evaluate(() => JSON.parse(localStorage.getItem('jom-belajar:v1')).review.flags);
  ok(await page.getAttribute('[data-testid="flag-t1-bm-0001"]', 'aria-pressed') === 'false', 'an unflagged item says aria-pressed=false');
  await page.click('[data-testid="flag-t1-bm-0001"]');
  await page.waitForTimeout(120);
  ok(await page.getAttribute('[data-testid="flag-t1-bm-0001"]', 'aria-pressed') === 'true', 'flagging sets aria-pressed=true');
  ok((await page.locator('[data-testid="rev-t1-bm-0001"]').getAttribute('data-flagged')) === 'true', 'the card is marked as flagged');
  let fl = await readFlags();
  ok(fl['t1-bm-0001'] === seedDay.today, `the flag is stored with today's date (${JSON.stringify(fl)})`);
  ok((await page.locator('[data-testid=rev-count]').innerText()).trim() === '1', 'the header counts the flagged item');
  ok((await page.locator('[data-testid=rev-tab-flagged]').innerText()).includes('(1)'), 'the flagged tab shows the count');

  const mathCount = [...itemsById.values()].filter((it) => it.subject === 'math').length;
  await page.click('[data-testid=rev-subject-math]');
  await page.waitForSelector('[data-testid="rev-t1-math-0001"]');
  ok(await page.locator('.rev-item').count() === mathCount, `the Matematik tab shows ${mathCount} items (got ${await page.locator('.rev-item').count()})`);
  const itM = itemsById.get('t1-math-0001');
  const cardM = await page.locator('[data-testid="rev-t1-math-0001"]').innerText();
  ok(cardM.includes(itM.prompt) && cardM.includes(itM.answer), 'a Matematik card shows its prompt and answer');
  await page.click('[data-testid="flag-t1-math-0001"]');
  await page.waitForTimeout(120);
  fl = await readFlags();
  ok(Object.keys(fl).length === 2 && fl['t1-math-0001'] === seedDay.today, `a second flag from another subject is stored (${JSON.stringify(fl)})`);

  // the flagged list
  await page.click('[data-testid=rev-tab-flagged]');
  await page.waitForSelector('[data-testid=review-flagged-pane]');
  ok((await page.locator('[data-testid=rev-count]').innerText()).trim() === '2', 'the flagged tab header counts 2');
  ok(await page.locator('.rev-item').count() === 2, `the flagged list shows only the flagged items (got ${await page.locator('.rev-item').count()})`);
  ok(await page.locator('[data-testid="rev-t1-bm-0001"]').count() === 1 && await page.locator('[data-testid="rev-t1-math-0001"]').count() === 1, 'both flagged items are listed (subject order)');
  const flCard = await page.locator('[data-testid="rev-t1-bm-0001"]').innerText();
  ok(flCard.includes(stdText.get('bm:1.1.1')) && flCard.includes(it1.prompt) && flCard.includes(it1.explain), 'a flagged card carries wording, prompt and explanation');
  ok(flCard.includes('Bahasa Melayu'), `a flagged card names its subject (got "${flCard.replace(/\n+/g, ' · ')}")`);
  const flCardM = await page.locator('[data-testid="rev-t1-math-0001"]').innerText();
  ok(flCardM.includes('Matematik'), 'the Matematik flagged card names its subject too');
  ok(!card1.includes('Bahasa Melayu'), 'the browse card stays unlabelled (the subject chip already scopes it)');
  await shot(page, '33-parent-review-flagged-mobile');
  await noOverflow(page, 'parent review flagged');

  // export: .json download (client-side Blob, under the real CSP)
  const [dlJson] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=dl-json]')]);
  ok(dlJson.suggestedFilename() === `jom-belajar-semak-${seedDay.today}.json`, `the .json download is dated (${dlJson.suggestedFilename()})`);
  const exJson = JSON.parse(readFileSync(await dlJson.path(), 'utf8'));
  ok(exJson.app === 'jom-belajar' && exJson.kind === 'review-flags' && exJson.version === 1, 'export JSON header: app, kind, version');
  ok(exJson.generated === seedDay.today && exJson.count === 2, `export JSON: generated date and count (${exJson.generated}, ${exJson.count})`);
  ok(exJson.items.length === 2 && exJson.items[0].id === 't1-bm-0001' && exJson.items[1].id === 't1-math-0001', 'export JSON lists both items in bank order');
  const ex1 = exJson.items[0];
  ok(ex1.subject === 'bm' && ex1.subjectName === 'Bahasa Melayu' && ex1.code === '1.1.1' && ex1.type === 'listen', 'export JSON row: subject, code, type');
  ok(ex1.prompt === it1.prompt && ex1.answer === it1.answer && ex1.explain === it1.explain, 'export JSON row: prompt, answer, explain');
  ok(ex1.standard === stdText.get('bm:1.1.1'), 'export JSON row: the printed standard wording');
  ok(ex1.flaggedOn === seedDay.today && Array.isArray(ex1.choices) && ex1.choices.length >= 2, 'export JSON row: flagged date and choices');
  ok(exJson.items[1].id === 't1-math-0001' && exJson.items[1].answer === itM.answer && !('choices' in exJson.items[1]), 'export JSON row: the Matematik item, no empty choices');

  // export: .txt download
  const [dlTxt] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=dl-txt]')]);
  ok(dlTxt.suggestedFilename() === `jom-belajar-semak-${seedDay.today}.txt`, `the .txt download is dated (${dlTxt.suggestedFilename()})`);
  const exTxt = readFileSync(await dlTxt.path(), 'utf8');
  ok(exTxt.includes('Jom Belajar — soalan perlu disemak') && exTxt.includes('2 soalan'), 'the .txt opens with its title and count');
  ok(exTxt.includes('t1-bm-0001 · Bahasa Melayu · 1.1.1') && exTxt.includes(it1.prompt) && exTxt.includes(`Jawapan : ${it1.answer}`), 'the .txt carries id, subject, code, prompt and answer');
  ok(exTxt.includes(`Standard: ${stdText.get('bm:1.1.1')}`) && exTxt.includes(`Huraian : ${it1.explain}`), 'the .txt carries the standard wording and explanation');
  ok(exTxt.includes('t1-math-0001 · Matematik ·'), 'the .txt carries the second flagged item');

  // export: copy to clipboard, then the visible fallback when the clipboard is refused
  await page.click('[data-testid=copy-export]');
  await page.waitForTimeout(150);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  ok(clip.includes('t1-bm-0001') && clip.includes(it1.prompt) && clip.includes(`Jawapan : ${it1.answer}`), 'Salin teks puts the same text on the clipboard');
  ok(await page.locator('[data-testid=copy-fallback]').isHidden(), 'the manual-copy box stays hidden when the clipboard worked');
  await page.evaluate(() => { Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('denied')), configurable: true }); });
  await page.click('[data-testid=copy-export]');
  await page.waitForFunction(() => { const t = document.querySelector('[data-testid=copy-fallback]'); return t && !t.hidden && t.value.length > 40; });
  ok(await page.locator('[data-testid=copy-fallback]').isVisible(), 'when the clipboard is refused the text box appears');
  const fbText = await page.inputValue('[data-testid=copy-fallback]');
  ok(fbText.includes('t1-bm-0001') && fbText.includes(`Jawapan : ${it1.answer}`), 'the fallback box holds the export text');
  ok(await page.locator('[data-testid=copy-hint]').isVisible(), 'the fallback explains how to copy by hand');
  await shot(page, '34-parent-review-export-fallback-mobile');
  await noOverflow(page, 'parent review export fallback');

  // the gate again on a reloaded page: nothing of the review is reachable without it, flags persist
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#bacaBtn');
  ok(await page.locator('[data-testid=review-view]').count() === 0 && await page.locator('[data-testid=review-open]').count() === 0, 'after a reload the child screen has no review entry or view');
  ok(await page.locator('[data-testid="flag-t1-bm-0001"]').count() === 0, 'no flag control on the child screen');
  await page.click('#parentBtn');
  await page.waitForSelector('.gate-q');
  const qr = await page.locator('.gate-q').textContent();
  const [ra, rb] = qr.match(/\d+/g).map(Number);
  await page.fill('#gateInput', String(ra * rb + 1));
  await page.click('#gateOk');
  ok(await page.locator('[data-testid=review-open]').count() === 0 && (await page.evaluate(() => window.__jb.view)) === 'home', 'a wrong gate answer still shows no review entry');
  await page.fill('#gateInput', String(ra * rb));
  await page.click('#gateOk');
  await page.waitForSelector('#parentProgress');
  ok((await page.locator('#reviewOpen').innerText()).includes('2 ditanda'), `the parent entry counts the 2 stored flags (got "${(await page.locator('#reviewOpen').innerText()).trim()}")`);

  // unflag both → the flagged list empties and export disables
  await page.click('#reviewOpen');
  await page.waitForSelector('[data-testid=review-view]');
  ok((await page.locator('[data-testid=rev-count]').innerText()).trim() === '2', 'the 2 flags survived the reload');
  await page.click('[data-testid=rev-tab-flagged]');
  await page.waitForSelector('[data-testid="rev-t1-bm-0001"]');
  await page.click('[data-testid="flag-t1-bm-0001"]');
  await page.waitForTimeout(120);
  fl = await readFlags();
  ok(!('t1-bm-0001' in fl) && 't1-math-0001' in fl, `unflagging removes it from storage (${JSON.stringify(fl)})`);
  ok(await page.locator('.rev-item').count() === 1 && (await page.locator('[data-testid=rev-count]').innerText()).trim() === '1', 'the flagged list and the header drop to 1');
  await page.click('[data-testid="flag-t1-math-0001"]');
  await page.waitForTimeout(120);
  ok(await page.locator('[data-testid=rev-empty]').count() === 1, 'an empty flagged list says so in words');
  ok(await page.locator('[data-testid=dl-json]').isDisabled() && await page.locator('[data-testid=dl-txt]').isDisabled() && await page.locator('[data-testid=copy-export]').isDisabled(), 'export buttons are disabled with nothing flagged');
  await page.click('[data-testid=rev-tab-browse]');
  await page.waitForSelector('#revQuery');
  await page.click('#backBtn');
  await page.waitForSelector('#parentProgress');
  ok((await page.locator('#reviewOpen').innerText()).includes('ditanda') === false, 'the parent entry shows no flag count once empty');
  ok((await page.evaluate(() => window.__jb.view)) === 'parent', 'back from the review view returns to the parent view, not home');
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

  // stroke guidance: every trace glyph is guided by strokes that follow its own ink.
  // Same rasterisation as the scoring mask (buildGlyphMask), so this is measured on the
  // exact pixels the child is graded against.
  const plans = await page.evaluate(async (list) => {
    const t = await import('/js/trace.js');
    const { STROKE_PLANS } = await import('/js/strokes.js');
    const bad = [];
    let minCov = 1, maxStep = 0, minDrop = 1, minPts = 1e9, strokes = 0;
    for (const g of list) {
      const m = t.buildGlyphMask(g, 200);
      const plan = STROKE_PLANS[g];
      if (!plan) { bad.push(`${g}: no stroke plan`); continue; }
      const res = t.strokePaths(m, plan);
      if (res.misses) bad.push(`${g}: ${res.misses} waypoint(s) found no ink`);
      if (res.paths.length !== plan.length || res.paths.some((p) => !p)) { bad.push(`${g}: a stroke did not resolve`); continue; }
      strokes += res.paths.length;
      let offInk = 0;
      for (const st of res.paths) {
        minPts = Math.min(minPts, st.length);
        if (st.length < 2) bad.push(`${g}: a stroke has ${st.length} point(s)`);
        for (let i = 0; i < st.length; i++) {
          const [x, y] = st[i];
          if (!m.mask[y * 200 + x]) offInk++;
          if (i) maxStep = Math.max(maxStep, Math.hypot(x - st[i - 1][0], y - st[i - 1][1]));
        }
      }
      if (offInk) bad.push(`${g}: ${offInk} guide point(s) off the ink`);
      const sc = t.scorePoints(m, res.paths.flat());
      minCov = Math.min(minCov, sc.coverage);
      if (!sc.pass || sc.coverage < 0.75) bad.push(`${g}: the strokes cover only ${sc.coverage.toFixed(2)} of the glyph`);
      if (sc.spill > 0.02) bad.push(`${g}: the strokes spill ${sc.spill.toFixed(2)} outside the glyph`);
      if (res.paths.length > 1) {
        for (let i = 0; i < res.paths.length; i++) {
          const rest = res.paths.filter((_, j) => j !== i).flat();
          const drop = sc.coverage - t.scorePoints(m, rest).coverage;
          minDrop = Math.min(minDrop, drop);
          if (drop < 0.005) bad.push(`${g}: stroke ${i + 1} adds nothing the other strokes do not already cover`);
        }
      }
    }
    return { bad, minCov, maxStep, minDrop, minPts, strokes };
  }, glyphs);
  ok(plans.bad.length === 0, `all ${glyphs.length} trace glyphs are guided by strokes that follow their own ink${plans.bad.length ? ' — ' + plans.bad.slice(0, 4).join(' | ') : ''}`);
  ok(plans.strokes > glyphs.length, `the plans hold ${plans.strokes} strokes across ${glyphs.length} glyphs (multi-stroke glyphs are real)`);
  ok(plans.maxStep <= 12, `no guide stroke jumps across the glyph (largest step ${plans.maxStep.toFixed(1)} mask px)`);
  ok(plans.minCov >= 0.75, `the strokes cover the glyph ink (worst coverage ${plans.minCov.toFixed(2)}, worst stroke length ${plans.minPts} points)`);
  ok(plans.minDrop >= 0.005, `every stroke carries ink the others do not (smallest unique share ${plans.minDrop.toFixed(3)})`);

  // the guide paints: numbered badges for every stroke, the current one highlighted and
  // animated while the canvas is empty
  const guide = await page.evaluate(async () => {
    const t = await import('/js/trace.js');
    const c = document.createElement('canvas');
    c.id = 'probeGuideCanvas';
    c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:320px;opacity:0.01;pointer-events:none';
    document.body.appendChild(c);
    const seen = [];
    const h = t.mountTrace(c, 'b', { size: 320, onGuide: (cur, total) => seen.push([cur, total]) });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const px = () => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const d0 = px();
    let green = 0;
    for (let i = 0; i < d0.length; i += 4) {
      if (d0[i + 3] && d0[i + 1] > d0[i] + 30 && d0[i + 1] > 90) green++;
    }
    const frameA = c.toDataURL();
    const snaps = [frameA];
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 250));
      snaps.push(c.toDataURL());
    }
    const m = t.buildGlyphMask('b', 200);
    const out = {
      green,
      animated: new Set(snaps).size,
      total: h.total,
      guide: h.guide,
      strokes: h.paths.length,
      onInk: h.paths.flat().every(([x, y]) => m.mask[y * 200 + x] === 1),
      announced: seen[0],
    };
    h.destroy();
    c.remove();
    return out;
  });
  ok(guide.green > 200, `the numbered stroke badges and route are painted (${guide.green} green px)`);
  ok(guide.strokes === guide.total && guide.total === 2, `the lowercase b guide is 2 strokes (got ${guide.total}/${guide.strokes})`);
  ok(guide.onInk, 'every point of the guide strokes sits on the glyph ink of the same mask');
  ok(guide.announced && guide.announced[0] === 1 && guide.announced[1] === 2,
    `the guide announces stroke 1 of 2 on mount (got ${JSON.stringify(guide.announced)})`);
  ok(guide.animated >= 3, `the highlighted stroke animates while the canvas is empty (${guide.animated} distinct frames in 1 s)`);

  // stroke numbers never sit on top of each other: a glyph whose strokes start at the same
  // point (the two legs of an A, the stem and bowl of a b) nudges the later number along
  // its own route until it is clear
  const badges = await page.evaluate(async () => {
    const t = await import('/js/trace.js');
    const c = document.createElement('canvas');
    c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:320px;opacity:0.01;pointer-events:none';
    document.body.appendChild(c);
    const out = {};
    for (const g of ['A', 'b', 'mi', 'E', 'tu', 'B']) {
      const h = t.mountTrace(c, g, { size: 320 });
      let min = null;
      for (let i = 0; i < h.badges.length; i++) {
        for (let k = i + 1; k < h.badges.length; k++) {
          const d = Math.hypot(h.badges[i][0] - h.badges[k][0], h.badges[i][1] - h.badges[k][1]);
          if (min === null || d < min) min = d;
        }
      }
      out[g] = { n: h.badges.length, min: min === null ? null : +min.toFixed(1) };
      h.destroy();
    }
    c.remove();
    return out;
  });
  const closest = Math.min(...Object.values(badges).filter((b) => b.min !== null).map((b) => b.min));
  ok(Object.values(badges).every((b) => b.min === null || b.min >= 32),
    `stroke numbers are fully separated (closest pair ${closest} px between ${Object.values(badges).reduce((a, b) => a + b.n, 0)} badges)`);

  // prefers-reduced-motion: the numbered strokes stay, nothing runs along them
  const ctxR = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await silenceSpeech(ctxR);
  const pR = await ctxR.newPage();
  await pR.goto(base, { waitUntil: 'networkidle' });
  const still = await pR.evaluate(async () => {
    const t = await import('/js/trace.js');
    const c = document.createElement('canvas');
    c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:320px;opacity:0.01;pointer-events:none';
    document.body.appendChild(c);
    const h = t.mountTrace(c, 'b', { size: 320 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let green = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i + 1] > d[i] + 30 && d[i + 1] > 90) green++;
    const frames = [c.toDataURL()];
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 250));
      frames.push(c.toDataURL());
    }
    const total = h.total;
    h.destroy();
    c.remove();
    return { green, distinct: new Set(frames).size, total };
  });
  ok(still.total === 2 && still.green > 200, `reduced motion still paints the numbered guide (${still.green} green px)`);
  ok(still.distinct === 1, `reduced motion: nothing animates on the guide canvas (${still.distinct} distinct frame(s) in 1 s)`);
  await ctxR.close();

  console.log('\n■ no runtime errors');
  ok(errors.length === 0, errors.length ? 'errors: ' + errors.slice(0, 3).join(' | ') : 'no console/page errors');

  await ctx.close();

  console.log('\n■ PWA: installability — manifest, icons, iOS meta');
  {
    const ctxO = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await silenceSpeech(ctxO);
    const p = await ctxO.newPage();
    const pageErrs = [];
    p.on('pageerror', (e) => pageErrs.push('pageerror: ' + e.message));
    await p.goto(base + '/', { waitUntil: 'load' });

    const manRes = await fetch(base + '/manifest.webmanifest');
    ok(manRes.status === 200 && /manifest\+json/.test(manRes.headers.get('content-type') || ''),
      `manifest.webmanifest served (HTTP ${manRes.status}, ${manRes.headers.get('content-type')})`);
    const man = await manRes.json().catch(() => null);
    ok(!!man && !!man.name && !!man.short_name && man.display === 'standalone' && !!man.start_url
      && !!man.theme_color && !!man.background_color && man.lang === 'ms' && !!man.id,
      `manifest declares name/short_name/standalone/start_url/theme/background/lang=ms/id (display=${man && man.display})`);
    const pngDims = (buf) => {
      if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    };
    const icons = (man && man.icons) || [];
    for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
      const ic = icons.find((i) => i.sizes === sizes && String(i.purpose || '').split(/\s+/).includes(purpose));
      ok(!!ic, `manifest declares a ${sizes} ${purpose} icon${ic ? ' (' + ic.src + ')' : ''}`);
      if (!ic) continue;
      const r = await fetch(new URL(ic.src, base + '/manifest.webmanifest'));
      const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      const dim = buf && pngDims(buf);
      const [w, h] = sizes.split('x').map(Number);
      ok(r.status === 200 && /image\/png/.test(r.headers.get('content-type') || '') && !!dim && dim.w === w && dim.h === h,
        `${ic.src}: HTTP ${r.status}, image/png, ${dim ? dim.w + '×' + dim.h : 'not a PNG'}`);
    }
    const svgIc = icons.find((i) => /svg/.test(i.type || ''));
    const svgRes = svgIc ? await fetch(new URL(svgIc.src, base + '/manifest.webmanifest')) : null;
    ok(!!svgRes && svgRes.status === 200 && /image\/svg\+xml/.test(svgRes.headers.get('content-type') || ''),
      'the SVG icon is declared and served as image/svg+xml');

    const head = await p.evaluate(() => {
      const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') ?? null;
      const at = document.querySelector('link[rel="apple-touch-icon"]');
      const mn = document.querySelector('link[rel="manifest"]');
      return {
        manifestHref: mn ? mn.href : null,
        appleHref: at ? at.href : null, appleSizes: at ? at.getAttribute('sizes') : null,
        mobile: meta('mobile-web-app-capable'), capable: meta('apple-mobile-web-app-capable'),
        status: meta('apple-mobile-web-app-status-bar-style'), title: meta('apple-mobile-web-app-title'),
        theme: meta('theme-color'),
      };
    });
    ok(head.manifestHref && head.manifestHref.endsWith('/manifest.webmanifest'), `index.html links the manifest (${head.manifestHref})`);
    ok(head.appleHref && head.appleHref.endsWith('/icons/apple-touch-icon.png') && head.appleSizes === '180x180',
      `apple-touch-icon is the 180×180 PNG, not the SVG (${head.appleHref}, sizes ${head.appleSizes})`);
    ok(head.mobile === 'yes' && head.capable === 'yes' && !!head.status && !!head.title && head.theme === '#FFF8EC',
      `iOS / mobile stand-alone metas (mobile=${head.mobile}, capable=${head.capable}, status=${head.status}, title=${head.title}, theme=${head.theme})`);
    const atRes = await fetch(head.appleHref);
    const atBuf = atRes.ok ? Buffer.from(await atRes.arrayBuffer()) : null;
    const atDim = atBuf && pngDims(atBuf);
    ok(atRes.status === 200 && /image\/png/.test(atRes.headers.get('content-type') || '') && !!atDim && atDim.w === 180 && atDim.h === 180,
      `apple-touch-icon.png: HTTP ${atRes.status}, image/png, ${atDim ? atDim.w + '×' + atDim.h : 'not a PNG'}`);

    // full-bleed opacity: a launcher masks the maskable icon and iOS masks the touch icon,
    // so their corners must be opaque; the "any" icon keeps its rounded transparent corners
    const iconAlpha = await p.evaluate(async () => {
      const read = async (rel) => {
        const img = new Image();
        img.src = new URL(rel, location.href).href;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const px = (x, y) => [...g.getImageData(x, y, 1, 1).data];
        return { corner: px(1, 1), center: px(Math.floor(c.width / 2), Math.floor(c.height / 2)), w: c.width, h: c.height };
      };
      return {
        maskable: await read('./icons/icon-maskable-512.png'),
        apple: await read('./icons/apple-touch-icon.png'),
        any: await read('./icons/icon-192.png'),
      };
    });
    ok(iconAlpha.maskable.corner[3] === 255 && iconAlpha.apple.corner[3] === 255,
      `maskable and apple-touch icons are opaque to the corner (alpha ${iconAlpha.maskable.corner[3]}, ${iconAlpha.apple.corner[3]})`);
    ok(iconAlpha.any.corner[3] === 0 && iconAlpha.any.center[3] === 255,
      `the 192 "any" icon keeps its transparent rounded corners (corner alpha ${iconAlpha.any.corner[3]})`);

    console.log('\n■ PWA offline — service worker cache, offline day, stale-cache cleanup');
    const swText = await (await fetch(base + '/sw.js')).text();
    const cacheName = (swText.match(/const CACHE = '([^']+)'/) || [])[1];
    const assetsBlock = (swText.match(/const ASSETS = \[([\s\S]*?)\];/) || [])[1] || '';
    const assets = [...assetsBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const assetPaths = assets.map((a) => new URL(a, base + '/').pathname);
    ok(!!cacheName && assets.length >= 20, `sw.js served: cache ${cacheName}, ${assets.length} precached assets`);

    await p.evaluate(async () => { await navigator.serviceWorker.ready; });
    await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    const cached = await p.evaluate(async () => {
      const names = await caches.keys();
      const paths = [];
      for (const n of names) {
        const c = await caches.open(n);
        paths.push(...(await c.keys()).map((r) => new URL(r.url).pathname));
      }
      return { names, paths };
    });
    ok(cached.names.length === 1 && cached.names[0] === cacheName,
      `one cache, named for the worker (${cached.names.join(', ')})`);
    const missing = assetPaths.filter((x) => !cached.paths.includes(x));
    ok(missing.length === 0 && cached.paths.length === assets.length,
      `all ${assets.length} precached assets are in the cache (${cached.paths.length} entries${missing.length ? ', missing ' + missing.join(', ') : ''})`);

    // offline reload → the app shell + modules + banks all come from the cache
    await ctxO.setOffline(true);
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('#nameInput');
    ok((await p.locator('h1').first().textContent()).includes('Jom Belajar'), 'offline reload: the app opens from the cache (welcome screen)');

    // a whole daily session, offline
    await p.fill('#nameInput', 'Offline');
    await p.click('#profileForm button[type=submit]');
    await p.waitForSelector('.daily');
    await p.click('#dailyBtn');
    await p.waitForSelector('#prompt');
    const answeredO = await playThrough(p);
    await p.waitForSelector('.summary');
    ok(answeredO === 10, `offline: the daily set has 10 questions (answered ${answeredO})`);
    const sumO = await p.locator('.summary').innerText();
    ok(/Semua betul!/.test(sumO) && await p.locator('.summary .sticker-card').count() === 1,
      'offline: a full 10-question daily session finishes on the summary with a sticker');

    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('.daily');
    ok(/Siap/.test(await p.locator('.daily h2').textContent()), 'offline: the finished day survives a reload (localStorage + cached shell)');

    // data files offline — both the cache-first and the network-first path
    const dataO = await p.evaluate(async () => {
      const plain = await fetch('/data/items/t1-bm.json').then((r) => r.json()).catch((e) => ({ err: String(e) }));
      const nf = await fetch('/data/items/t1-bm.json', { cache: 'no-cache' })
        .then(async (r) => ({ status: r.status, ct: r.headers.get('content-type'), json: await r.json() }))
        .catch((e) => ({ err: String(e) }));
      return { plain: plain.items ? plain.items.length : null, nf: nf.json ? nf.json.items.length : null, nfStatus: nf.status };
    });
    ok(dataO.plain > 0 && dataO.nf === dataO.plain,
      `offline: the BM bank is served from the cache on both paths (${dataO.plain} items; network-first ${dataO.nf}, HTTP ${dataO.nfStatus})`);

    // an uncached file offline is a real network error — never index.html
    const uncached = await p.evaluate(async () => {
      const res = await fetch('/data/items/t1-tahun2.json', { cache: 'no-cache' })
        .then(async (r) => ({ status: r.status, ct: r.headers.get('content-type'), body: (await r.text()).slice(0, 40) }))
        .catch(() => ({ netErr: true }));
      const js = await fetch('/js/tiada.js')
        .then((r) => ({ status: r.status, ct: r.headers.get('content-type') }))
        .catch(() => ({ netErr: true }));
      return { res, js };
    });
    ok(!!uncached.res.netErr, `offline: an uncached data file is a network error, not HTML (${JSON.stringify(uncached.res).slice(0, 90)})`);
    ok(!!uncached.js.netErr, `offline: an uncached script is a network error too (${JSON.stringify(uncached.js).slice(0, 90)})`);

    // an unknown navigation path offline falls back to the app shell
    const p2 = await ctxO.newPage();
    const p2Errs = [];
    p2.on('pageerror', (e) => p2Errs.push(e.message));
    await p2.goto(base + '/tiada-halaman', { waitUntil: 'load' });
    await p2.waitForSelector('.daily');
    ok(p2Errs.length === 0 && /Siap/.test(await p2.locator('.daily h2').textContent()),
      'offline: a navigation to an unknown path falls back to the cached app shell and boots (profile intact)');
    await p2.close();

    // online: network-first data fetch beats a poisoned cache entry and rewrites it
    await ctxO.setOffline(false);
    const fresh = await p.evaluate(async (name) => {
      const url = new URL('/data/items/t1-bm.json', location.href).href;
      const c = await caches.open(name);
      await c.put(url, new Response(JSON.stringify({ subject: 'bm', items: [{ id: 'stale', stale: true }] }),
        { headers: { 'content-type': 'application/json' } }));
      const bank = await (await fetch('/data/items/t1-bm.json', { cache: 'no-cache' })).json();
      const kept = await (await c.match(url)).json();
      return {
        n: bank.items.length, staleLive: bank.items.some((i) => i.stale === true),
        keptN: (kept.items || []).length, keptStale: (kept.items || []).some((i) => i.stale === true),
      };
    }, cacheName);
    ok(fresh.n === dataO.plain && !fresh.staleLive,
      `online: a no-cache data fetch goes to the network, not the cached copy (${fresh.n} items)`);
    ok(fresh.keptN === fresh.n && !fresh.keptStale,
      `online: the fresh response replaces the cached copy (${fresh.keptN} items, stale=${fresh.keptStale})`);

    // A deploy that bumps CACHE and serves the new sw.js: the new worker's install fills
    // the new cache, and its activate deletes the previous cache and any stale leftover.
    const bumped = cacheName + '-next';
    const swBumped = swText.replace(cacheName, bumped);
    await ctxO.route('**/sw.js?bump=1', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: swBumped }));
    const staleName = 'jom-belajar-v0.0.1-stale';
    await p.evaluate(async (stale) => {
      const url = new URL('/data/items/t1-bm.json', location.href).href;
      const old = await caches.open(stale);
      await old.put(url, new Response(JSON.stringify({ subject: 'bm', items: [{ id: 'stale', stale: true }] }),
        { headers: { 'content-type': 'application/json' } }));
      await navigator.serviceWorker.register('./sw.js?bump=1');
    }, staleName);
    let afterBump = null;
    for (let i = 0; i < 100; i++) {
      await p.waitForTimeout(100);
      afterBump = await p.evaluate(async (name) => {
        const names = await caches.keys();
        if (names.length !== 1 || names[0] !== name) return { names, n: 0, bankN: 0, stale: null };
        const c = await caches.open(name);
        const url = new URL('/data/items/t1-bm.json', location.href).href;
        const hit = await c.match(url);
        const bank = hit ? await hit.json() : { items: [] };
        return { names, n: (await c.keys()).length, bankN: (bank.items || []).length, stale: (bank.items || []).some((x) => x.stale === true) };
      }, bumped);
      if (afterBump.names.length === 1 && afterBump.n >= assets.length) break;
    }
    ok(afterBump.names.length === 1 && afterBump.names[0] === bumped,
      `a bumped CACHE replaces the old cache and deletes the stale one (${afterBump.names.join(', ')})`);
    ok(afterBump.n === assets.length && afterBump.stale === false && afterBump.bankN === dataO.plain,
      `the new cache holds all ${assets.length} assets with the real bank (${afterBump.n} entries, ${afterBump.bankN} items, stale=${afterBump.stale})`);

    await ctxO.setOffline(true);
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('.daily');
    ok(pageErrs.length === 0 && /Siap/.test(await p.locator('.daily h2').textContent()),
      `after the cache swap the app still opens offline with the profile intact${pageErrs.length ? ' — ' + pageErrs.slice(0, 2).join(' | ') : ''}`);
    await ctxO.setOffline(false);
    await ctxO.close();
  }

  console.log('\n■ desktop layout');
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await silenceSpeech(ctx2);
  const p2 = await ctx2.newPage();
  await p2.goto(base + '/', { waitUntil: 'networkidle' });
  const deskChip = await p2.evaluate(() => Math.round(document.querySelector('.avatar-chip').getBoundingClientRect().width));
  ok(deskChip <= 100, `the avatar chips stay a sensible size on desktop instead of ballooning (${deskChip}px)`);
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
  const deskCols = await p2.evaluate(() => getComputedStyle(document.querySelector('.passage-list')).gridTemplateColumns.split(' ').filter(Boolean).length);
  ok(deskCols === 2, `the Baca list lays out in 2 columns on desktop (got ${deskCols})`);
  await p2.click('[data-testid=passage-baca-bi-04]');
  await p2.waitForSelector('#passageText');
  const deskFont = await p2.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#passageText')).fontSize));
  ok(deskFont >= 22, `passage text is big on a desktop too (${deskFont}px)`);
  const raW = (await p2.locator('#readAloud').boundingBox()).width;
  ok(raW >= 200 && raW < 420, `the Baca button reads as an audio control on desktop, not a full-width banner (${Math.round(raW)}px)`);
  ok(await p2.locator('#passageText mark.word-hl').count() >= 2, 'English new words are highlighted on desktop too');
  await shot(p2, '13-passage-desktop');
  await noOverflow(p2, 'desktop passage');
  await p2.click('#quitBtn');
  await p2.waitForSelector('.baca .passage-card');
  await p2.click('#backBtn');
  await p2.waitForSelector('#albumBtn');
  await p2.click('#albumBtn');
  await p2.waitForSelector('.album-grid');
  await albumGridIsEven(p2, 'desktop');
  await noOverflow(p2, 'desktop album');
  await ctx2.close();

  console.log('\n■ tablet (768×1024): listen replay, trace canvas, question art');
  const ctx3 = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true });
  await silenceSpeech(ctx3);
  const t1 = await ctx3.newPage();
  const t1Errs = [];
  t1.on('pageerror', (e) => t1Errs.push(e.message));
  const seedOneItemDay = async (pg, itemId) => {
    await pg.evaluate(async (id) => {
      const sched = await import('/js/scheduler.js');
      const db = JSON.parse(localStorage.getItem('jom-belajar:v1'));
      db.data[db.profiles[0].id].days[sched.todayStr()] = { ids: [id], answers: {}, done: false, sticker: null };
      localStorage.setItem('jom-belajar:v1', JSON.stringify(db));
    }, itemId);
    await pg.reload({ waitUntil: 'networkidle' });
    await pg.waitForSelector('.daily');
    await pg.click('#dailyBtn');
    await pg.waitForSelector('#prompt');
  };

  // a listen question: the replay button lives inside the card and speaks the item again
  await newProfile(t1, 'Zara');
  await seedOneItemDay(t1, 't1-bm-0001');
  const listenItem = itemsById.get('t1-bm-0001');
  ok(await t1.locator('[data-testid=listen-again]').isVisible(), 'a listen question shows the replay button inside the question card');
  ok((await t1.locator('#listenAgain').innerText()).includes('Dengar semula'), 'the replay button is labelled "Dengar semula"');
  ok(await t1.locator('.session-top #sayBtn').count() === 1, 'the top-bar speaker button stays as well');
  const speakBefore = await t1.evaluate(() => window.__spoken.count);
  await t1.click('#listenAgain');
  await t1.waitForTimeout(80);
  const speakAfter = await t1.evaluate(() => ({ n: window.__spoken.count, last: window.__spoken.last() }));
  ok(speakAfter.n === speakBefore + 1 && speakAfter.last && speakAfter.last.text === (listenItem.speak || listenItem.prompt),
    `tapping Dengar semula speaks the item again (${speakBefore} → ${speakAfter.n}, "${speakAfter.last && speakAfter.last.text}")`);
  await shot(t1, '40-tablet-listen');
  await noOverflow(t1, 'tablet listen');
  await answerCurrent(t1);
  ok(/Betul!/.test(await t1.locator('.sheet').innerText()), 'answering the listen item right shows the ok sheet');
  await t1.click('#nextBtn');
  await t1.waitForSelector('.summary');
  ok(/1 daripada 1 betul/.test(await t1.locator('.summary').innerText()), 'the seeded listen day is scored through the real options');

  // a trace question: canvas display widens to 360px on tablet, internal buffer stays 320
  await t1.evaluate(() => localStorage.removeItem('jom-belajar:v1'));
  await t1.reload({ waitUntil: 'networkidle' });
  await t1.fill('#nameInput', 'Tari');
  await t1.click('#profileForm button[type=submit]');
  await t1.waitForSelector('.daily');
  await seedOneItemDay(t1, 't1-bm-0100');
  const tabletTrace = await t1.evaluate(() => {
    const c = document.querySelector('#traceCanvas');
    const hint = getComputedStyle(document.querySelector('#traceHint'));
    return { cssW: c.getBoundingClientRect().width, bufW: c.width, hintRadius: hint.borderRadius, hintBg: hint.backgroundColor };
  });
  ok(Math.round(tabletTrace.cssW) === 360 && tabletTrace.bufW === 320,
    `tablet trace canvas draws at 360px while scoring stays on the 320 buffer (got ${Math.round(tabletTrace.cssW)}px / ${tabletTrace.bufW})`);
  ok(tabletTrace.hintRadius === '999px' && tabletTrace.hintBg !== 'rgba(0, 0, 0, 0)',
    `the trace hint is framed as a green pill (radius ${tabletTrace.hintRadius}, bg ${tabletTrace.hintBg})`);
  await shot(t1, '41-tablet-trace');
  await noOverflow(t1, 'tablet trace');

  // a visual question: the art is scaled up and the card no longer stretches the full tablet height
  await t1.evaluate(() => localStorage.removeItem('jom-belajar:v1'));
  await t1.reload({ waitUntil: 'networkidle' });
  await t1.fill('#nameInput', 'Mira');
  await t1.click('#profileForm button[type=submit]');
  await t1.waitForSelector('.daily');
  await seedOneItemDay(t1, 't1-math-0013');
  const artGeom = await t1.evaluate(() => {
    const art = document.querySelector('.q-art');
    const q = document.querySelector('.card.q').getBoundingClientRect();
    return { font: parseFloat(getComputedStyle(art).fontSize), artW: art.getBoundingClientRect().width, qH: q.height, vh: innerHeight };
  });
  ok(artGeom.font === 64, `question art scales up to 64px on tablet (got ${artGeom.font}px)`);
  ok(artGeom.artW < 652, `the art stage fits inside the tablet card (${Math.round(artGeom.artW)}px)`);
  ok(artGeom.qH < artGeom.vh - 150, `the question card no longer stretches to fill the tablet screen (${Math.round(artGeom.qH)}px of ${artGeom.vh}px)`);
  await shot(t1, '42-tablet-question');
  await noOverflow(t1, 'tablet question');

  // typed answer at phone width: the placeholder text has to fit inside the box
  // (at 26px it was clipped to "Taip jawap" at 390px), then the tablet album grid.
  await seedOneItemDay(t1, 't1-math-0070');
  await t1.setViewportSize({ width: 390, height: 844 });
  await t1.waitForTimeout(80);
  const phFit = await t1.evaluate(() => {
    const el = document.querySelector('#typeInput');
    const cs = getComputedStyle(el);
    const ps = getComputedStyle(el, '::placeholder');
    const cv = document.createElement('canvas').getContext('2d');
    cv.font = `${ps.fontWeight} ${ps.fontSize} ${ps.fontFamily}`;
    const ph = el.getAttribute('placeholder');
    const w = cv.measureText(ph).width + ph.length * (parseFloat(ps.letterSpacing) || 0);
    return { ph, w: Math.round(w), avail: Math.round(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), fs: ps.fontSize, inputFs: cs.fontSize };
  });
  ok(phFit.w <= phFit.avail && phFit.inputFs === '26px',
    `the typed-answer placeholder fits the box at 390px (${phFit.w}px of ${phFit.avail}px at ${phFit.fs}, typed text still ${phFit.inputFs})`);
  await t1.setViewportSize({ width: 768, height: 1024 });
  await t1.click('#quitBtn');
  await t1.waitForSelector('#albumBtn');
  await t1.click('#albumBtn');
  await t1.waitForSelector('.album-grid');
  await albumGridIsEven(t1, 'tablet');
  await noOverflow(t1, 'tablet album');
  ok(t1Errs.length === 0, `tablet screens ran with no page errors${t1Errs.length ? ' — ' + t1Errs.slice(0, 2).join(' | ') : ''}`);
  await ctx3.close();

  await browser.close();
  if (serverProc) serverProc.kill();

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
