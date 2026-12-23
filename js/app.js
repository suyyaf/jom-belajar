// Jom Belajar — Tahun 1 learning app (KP2027). Vanilla ES modules, no build step.
import * as store from './store.js';
import {
  pickSet, applyAnswer, updateStreak, nextSticker, todayStr, addDays,
  mulberry32, hashSeed, DEFAULT_WEIGHTS, STICKERS,
} from './scheduler.js';
import { isCorrect, orderedChoices } from './quiz.js';
import { mountTrace } from './trace.js';
import { initSpeech, sayItem, stopSpeaking, speak, speaking, voiceLabel, available as speechAvailable } from './speech.js';
import {
  READING_SUBJECTS, voiceLang, recordReading, sittingQueue, passageState, readingCounts,
} from './reading.js';
import { buildProgress, shortDate, MIN_ATTEMPTS } from './progress.js';
import {
  SUBJECT_LABELS, TYPE_LABELS, FLAG_LABEL, EXPORT_FILE_PREFIX,
  isFlagged, toggleFlag, stdFor, reviewItems, flaggedEntries, exportText, exportJson,
} from './review.js';

const SUBJECTS = [
  { id: 'bm', name: SUBJECT_LABELS.bm, emoji: '📖' },
  { id: 'math', name: SUBJECT_LABELS.math, emoji: '🔢' },
  { id: 'bi', name: SUBJECT_LABELS.bi, emoji: '🔤' },
  { id: 'adm', name: SUBJECT_LABELS.adm, emoji: '🌱' },
];
const SUBJECT_BY_ID = Object.fromEntries(SUBJECTS.map((s) => [s.id, s]));
const AVATARS = ['🦊', '🐼', '🐨', '🦁', '🐱', '🐰', '🐸', '🐧', '🦄', '🐙'];
const PRACTICE_SIZE = 8;

const state = {
  db: null,
  items: [],
  byId: new Map(),
  reading: null,
  standardText: new Map(),   // 'subject:code' -> standard pembelajaran text (parent view)
  view: 'home',
  screen: null,              // last rendered screen key — a change scrolls back to the top
  session: null,
  gate: null,
  review: { subject: 'bm', tab: 'browse', query: '' },   // parent content-review view (session state only)
  bootError: null,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (sel, el = document) => el.querySelector(sel);
const byIdAll = (sel, el = document) => [...el.querySelectorAll(sel)];

// Marks the curated "Perkataan baharu" inside an already-escaped passage. Text and each
// word are escaped BEFORE the regex runs and the replacement only wraps the matched
// span in our own <mark>, so innerHTML stays safe and innerText is unchanged.
function highlightPassageText(text, words) {
  const safe = esc(text);
  const list = (Array.isArray(words) ? words : [])
    .map((w) => esc(String(w?.word || '').trim()))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (!list.length) return safe;
  const pat = list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`\\b(${pat})\\b`, 'gi');
  return safe.replace(re, '<mark class="word-hl">$1</mark>');
}

// Trace guidance copy. `cur` is the stroke the guide is on (1-based) and `total` how
// many the glyph has; cur === total + 1 means the child has traced them all.
function traceHint(cur, total) {
  if (!total) return 'Surih huruf ini mengikut garis.';
  if (cur > total) return 'Bagus! Tekan Siap!';
  if (cur === 1) return 'Mulakan di nombor 1.';
  return `Seterusnya: nombor ${cur}.`;
}

function persist() {
  store.save(state.db, window.localStorage);
}

function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 1800);
}

function active() {
  return store.activeProfile(state.db);
}

function profileOrWelcome() {
  const p = active();
  if (!p) { state.view = 'welcome'; render(); return null; }
  return p;
}

// ---------------------------------------------------------------- boot

async function boot() {
  initSpeech();
  state.db = store.load(window.localStorage);
  try {
    const [banks, readingBanks, topics] = await Promise.all([
      Promise.all(
        SUBJECTS.map(async (s) => {
          const r = await fetch(`./data/items/t1-${s.id}.json`, { cache: 'no-cache' });
          if (!r.ok) throw new Error(`data t1-${s.id}.json: ${r.status}`);
          return r.json();
        }),
      ),
      Promise.all(
        READING_SUBJECTS.map(async (s) => {
          const r = await fetch(`./data/reading/t1-${s.id}.json`, { cache: 'no-cache' });
          if (!r.ok) throw new Error(`data reading t1-${s.id}.json: ${r.status}`);
          return r.json();
        }),
      ),
      // Topic maps are only needed for the wording of a standard in the parent view:
      // a failure there must never stop the app from booting.
      Promise.allSettled(
        SUBJECTS.map(async (s) => {
          const r = await fetch(`./data/curriculum/t1-${s.id}.json`, { cache: 'no-cache' });
          if (!r.ok) throw new Error(`kurikulum t1-${s.id}.json: ${r.status}`);
          return r.json();
        }),
      ),
    ]);
    // 'subject:code' — a code repeats across subjects (1.1.1 is a different
    // standard in Bahasa Melayu and in Matematik).
    for (const res of topics) {
      if (res.status !== 'fulfilled' || !res.value) continue;
      const subject = res.value.subject;
      for (const th of res.value.themes || []) {
        for (const sub of th.subthemes || []) {
          for (const std of sub.standards || []) {
            if (std && std.code && std.text) state.standardText.set(`${subject}:${std.code}`, std.text);
          }
        }
      }
    }
    for (const bank of banks) {
      for (const it of bank.items) {
        it.subject = bank.subject;
        state.byId.set(it.id, it);
      }
    }
    state.items = [...state.byId.values()];
    // Reading passages are a separate surface: their questions live in their own
    // lookup so they never enter `state.items` (the daily set's pool).
    const reading = { passages: [], byId: new Map(), qById: new Map() };
    for (const bank of readingBanks) {
      const lang = voiceLang(bank.subject);
      for (const p of bank.passages) {
        const passage = { ...p, subject: bank.subject, lang };
        reading.byId.set(passage.id, passage);
        reading.passages.push(passage);
        for (const q of passage.questions) {
          reading.qById.set(q.id, { ...q, subject: bank.subject, lang, passageId: passage.id });
        }
      }
    }
    state.reading = reading;
  } catch (err) {
    state.bootError = String(err && err.message ? err.message : err);
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  state.view = active() ? 'home' : 'welcome';
  render();
}

// ---------------------------------------------------------------- render

// Which *screen* is on display. Re-rendering the same screen (a question turning into its
// feedback sheet, a toast, the gate opening over home) must not move the page; moving to a
// different screen starts at the top. Without this a view opened from the far end of the
// parent page (Semak kandungan) inherited the scroll offset and opened mid-list.
function screenKey() {
  if (state.view === 'session' && state.session) {
    const ph = state.session.phase;
    if (ph === 'read') return 'session:read';
    if (ph === 'summary') return 'session:summary';
    return 'session:question';
  }
  return state.view;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;
  stopSpeaking();

  if (state.bootError) {
    root.innerHTML = `<div class="screen"><div class="card"><h2>Data tidak dapat dimuat</h2>
      <p class="note">${esc(state.bootError)}</p></div></div>`;
    return;
  }

  const key = screenKey();
  if (state.screen && state.screen !== key) window.scrollTo(0, 0);
  state.screen = key;

  if (state.view === 'welcome' || !active()) {
    renderWelcome(root);
  } else if (state.view === 'session' && state.session) {
    renderSession(root);
  } else if (state.view === 'baca') {
    renderBaca(root, active());
  } else if (state.view === 'album') {
    renderAlbum(root, active());
  } else if (state.view === 'parent') {
    renderParent(root, active());
  } else if (state.view === 'review' && state.review) {
    renderReview(root, active());
  } else {
    renderHome(root, active());
  }

  if (state.gate) renderGate(root);
}

// ---------------------------------------------------------------- welcome

function renderWelcome(root) {
  root.innerHTML = `
  <div class="screen welcome">
    <header class="welcome-head">
      <div class="logo" aria-hidden="true">📚</div>
      <h1>Jom Belajar!</h1>
      <p class="lede">Membaca, mengira dan mengenal dunia — ikut sukatan Tahun 1 KPM.</p>
    </header>
    <form class="card form" id="profileForm" novalidate>
      <label class="field">
        <span>Siapa nama awak?</span>
        <input class="input" id="nameInput" name="name" maxlength="20" placeholder="Taip nama" autocomplete="off">
      </label>
      <fieldset class="field">
        <legend>Pilih kawan</legend>
        <div class="avatar-grid" id="avatarGrid">
          ${AVATARS.map((a, i) => `<button type="button" class="avatar-chip" data-avatar="${a}" aria-pressed="${i === 0}" aria-label="Wakil ${a}">${a}</button>`).join('')}
        </div>
      </fieldset>
      <fieldset class="field">
        <legend>Tahun</legend>
        <div class="years">
          <button type="button" class="chip is-on" data-year="1" aria-pressed="true">Tahun 1</button>
          <button type="button" class="chip" disabled>Tahun 2 · akan datang</button>
          <button type="button" class="chip" disabled>Tahun 3 · akan datang</button>
        </div>
      </fieldset>
      <button class="btn btn-primary btn-lg" type="submit">Mula!</button>
    </form>
  </div>`;

  let avatar = AVATARS[0];
  byIdAll('#avatarGrid .avatar-chip', root).forEach((b) => {
    b.addEventListener('click', () => {
      avatar = b.dataset.avatar;
      byIdAll('#avatarGrid .avatar-chip', root).forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    });
  });

  byId('#profileForm', root).addEventListener('submit', (e) => {
    e.preventDefault();
    const name = byId('#nameInput', root).value.trim();
    store.createProfile(state.db, { name, avatar, year: 1 });
    persist();
    state.view = 'home';
    render();
  });
}

// ---------------------------------------------------------------- home

function renderHome(root, profile) {
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  const day = data.days[today];
  const size = profile.settings?.dailySize || 10;
  const answered = day ? Object.keys(day.answers || {}).length : 0;
  const done = !!(day && day.done);
  const started = !!(day && answered > 0 && !done);
  const extra = (data.extraRounds || {})[today] || 0;
  const streak = data.streak || { count: 0, lastDone: null };
  const streakLive = streak.lastDone === today || streak.lastDone === addDays(today, -1);
  const streakText = streakLive && streak.count > 0
    ? `🔥 ${streak.count} hari berturut-turut`
    : '🔥 Mula hari ini!';

  const subjCount = (id) => state.items.filter((i) => i.subject === id).length;
  const read = readingCounts(state.reading.passages, data.reading);

  let daily;
  if (done) {
    daily = `
      <section class="card daily is-done" aria-labelledby="dailyTitle">
        <div class="daily-top">
          <div class="daily-emoji" aria-hidden="true">🎉</div>
          <div>
            <h2 id="dailyTitle">Siap untuk hari ini!</h2>
            <p>Awak jawab ${answered} soalan. Jumpa lagi esok!</p>
          </div>
        </div>
        <div class="sticker-card daily-sticker">
          <span class="daily-sticker-art" aria-hidden="true">${esc(day.sticker || '🌟')}</span>
          <span class="tiny">Pelekat hari ini</span>
        </div>
        ${extra > 0 ? `<button class="btn btn-soft" id="extraBtn">Main satu pusingan lagi (${extra})</button>` : '<p class="tiny muted">Ibu bapa boleh buka pusingan tambahan di ⚙️.</p>'}
      </section>`;
  } else if (started) {
    daily = `
      <section class="card daily" aria-labelledby="dailyTitle">
        <div class="daily-top">
          <div class="daily-emoji" aria-hidden="true">⭐</div>
          <div>
            <h2 id="dailyTitle">Sambung tugasan</h2>
            <p>${answered} daripada ${day.ids.length} soalan sudah dijawab.</p>
          </div>
        </div>
        <div class="bar"><i style="width:${Math.round((answered / Math.max(1, day.ids.length)) * 100)}%"></i></div>
        <button class="btn btn-primary btn-lg" id="dailyBtn">Sambung</button>
      </section>`;
  } else {
    daily = `
      <section class="card daily" aria-labelledby="dailyTitle">
        <div class="daily-top">
          <div class="daily-emoji" aria-hidden="true">🌟</div>
          <div>
            <h2 id="dailyTitle">Tugasan Hari Ini</h2>
            <p>${size} soalan · lebih kurang 10 minit</p>
          </div>
        </div>
        <button class="btn btn-primary btn-lg" id="dailyBtn">Mula</button>
      </section>`;
  }

  root.innerHTML = `
  <div class="screen home">
    <header class="topbar">
      <button class="avatar-btn" id="profileBtn" aria-label="Tukar profil">${esc(profile.avatar)}</button>
      <div class="hello">
        <h1>Hai, ${esc(profile.name)}! 👋</h1>
        <p>${esc(streakText)} · Tahun ${esc(profile.year)}</p>
      </div>
      <button class="icon-btn" id="parentBtn" aria-label="Untuk ibu bapa">⚙️</button>
    </header>

    ${daily}

    <button class="baca-link" id="bacaBtn" data-testid="baca">
      <span class="emoji" aria-hidden="true">📖</span>
      <span class="grow"><strong>Baca</strong><small>Cerita pendek dengan suara</small></span>
      <span class="pill">${read.done} / ${read.total}</span>
    </button>

    <h2 class="section-title">Latihan bebas</h2>
    <div class="subjects">
      ${SUBJECTS.map((s) => `
        <button class="subject" data-subject="${s.id}" data-testid="subject-${s.id}">
          <span class="emoji" aria-hidden="true">${s.emoji}</span>
          <span class="name">${esc(s.name)}</span>
          <span class="count">${subjCount(s.id)} soalan</span>
        </button>`).join('')}
    </div>

    <button class="album-link" id="albumBtn">
      <span aria-hidden="true">🏅</span>
      <span class="grow">Album Pelekat</span>
      <span class="pill">${data.stickers.length} / ${STICKERS.length}</span>
    </button>
  </div>`;

  byId('#profileBtn', root)?.addEventListener('click', openProfiles);
  byId('#parentBtn', root)?.addEventListener('click', openGate);
  byId('#albumBtn', root)?.addEventListener('click', () => { state.view = 'album'; render(); });
  byId('#bacaBtn', root)?.addEventListener('click', () => { state.view = 'baca'; render(); });
  byId('#dailyBtn', root)?.addEventListener('click', startDaily);
  byId('#extraBtn', root)?.addEventListener('click', startExtra);
  byIdAll('.subject', root).forEach((b) => b.addEventListener('click', () => startPractice(b.dataset.subject)));
}

// ---------------------------------------------------------------- profiles modal

function openProfiles() {
  const list = state.db.profiles;
  const wrap = document.createElement('div');
  wrap.className = 'scrim';
  wrap.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="profTitle">
      <h2 id="profTitle">Siapa yang belajar?</h2>
      <div class="parent-list">
        ${list.map((p) => `<button class="btn ${p.id === state.db.activeId ? 'btn-soft' : ''}" data-id="${esc(p.id)}">${esc(p.avatar)} ${esc(p.name)}</button>`).join('')}
      </div>
      <div class="modal-actions">
        <button class="btn" id="profCancel" type="button">Tutup</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); });
  byId('#profCancel', wrap).addEventListener('click', () => wrap.remove());
  byIdAll('[data-id]', wrap).forEach((b) => b.addEventListener('click', () => {
    store.setActive(state.db, b.dataset.id);
    persist();
    wrap.remove();
    state.view = 'home';
    render();
  }));
}

// ---------------------------------------------------------------- gate

function openGate() {
  const a = 3 + Math.floor(Math.random() * 6);
  const b = 3 + Math.floor(Math.random() * 6);
  state.gate = { a, b, answer: a * b };
  render();
}

function renderGate(root) {
  const g = state.gate;
  const wrap = document.createElement('div');
  wrap.className = 'scrim';
  wrap.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="gateTitle">
      <h2 id="gateTitle">Untuk ibu bapa</h2>
      <p>Kira dulu, ya.</p>
      <div class="gate-q">${g.a} × ${g.b} = ?</div>
      <input class="input" id="gateInput" inputmode="numeric" autocomplete="off" aria-label="Jawapan">
      <div class="modal-actions">
        <button class="btn" id="gateCancel" type="button">Tutup</button>
        <button class="btn btn-primary" id="gateOk" type="button">Buka</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);

  const close = () => { state.gate = null; wrap.remove(); };
  const submit = () => {
    const v = Number(byId('#gateInput', wrap).value.trim());
    if (v === g.answer) {
      close();
      state.view = 'parent';
      render();
    } else {
      toast('Bukan itu. Cuba kira lagi.');
      byId('#gateInput', wrap).value = '';
      byId('#gateInput', wrap).focus();
    }
  };
  byId('#gateCancel', wrap).addEventListener('click', close);
  byId('#gateOk', wrap).addEventListener('click', submit);
  byId('#gateInput', wrap).addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  setTimeout(() => byId('#gateInput', wrap)?.focus(), 30);
}

// ---------------------------------------------------------------- baca (reading)

function renderBaca(root, profile) {
  const data = store.profileData(state.db, profile.id);
  const counts = readingCounts(state.reading.passages, data.reading);
  const sections = READING_SUBJECTS.map((sub) => {
    const list = state.reading.passages.filter((p) => p.subject === sub.id);
    if (!list.length) return '';
    return `
      <h2 class="section-title">${esc(sub.heading)}</h2>
      <div class="passage-list">
        ${list.map((p) => passageCard(p, (data.reading || {})[p.id])).join('')}
      </div>`;
  }).join('');

  root.innerHTML = `
  <div class="screen baca">
    <header class="topbar">
      <button class="icon-btn" id="backBtn" aria-label="Balik">←</button>
      <div class="hello"><h1>Baca</h1><p>${counts.done} daripada ${counts.total} cerita sudah dibaca</p></div>
    </header>
    ${sections}
  </div>`;

  byId('#backBtn', root)?.addEventListener('click', () => { state.view = 'home'; render(); });
  byIdAll('[data-passage]', root).forEach((b) => b.addEventListener('click', () => openPassage(b.dataset.passage)));
}

function passageCard(passage, record) {
  const st = passageState(passage, record);
  const pill = st.done
    ? '<span class="pill is-done">✓ Siap</span>'
    : (st.answered > 0 ? `<span class="pill">${st.answered}/${st.total}</span>` : '<span class="p-go" aria-hidden="true">›</span>');
  return `<button class="passage-card${st.done ? ' is-done' : ''}" data-passage="${esc(passage.id)}" data-testid="passage-${esc(passage.id)}">
    <span class="p-emoji" aria-hidden="true">${esc(passage.emoji || '📖')}</span>
    <span class="p-body">
      <span class="p-title">${esc(passage.title)}</span>
      <span class="p-meta">${esc(passage.theme)} · ${st.total} soalan</span>
    </span>
    ${pill}
  </button>`;
}

// Opens a passage at its reading screen (phase 'read'); the quiz starts from there.
function openPassage(passageId) {
  const passage = state.reading?.byId.get(passageId);
  if (!passage) return;
  const data = store.profileData(state.db, active().id);
  const record = data.reading[passageId] || { answers: {} };
  const answers = record.answers || {};
  const queue = sittingQueue(passage, record);
  // Partly answered → resume where the child stopped (the bar starts there).
  // Never answered, or answered through → a fresh sitting, all three questions.
  // The stored first attempts are never overwritten either way.
  const fresh = !Object.keys(answers).length || queue.length === passage.questions.length;
  state.session = {
    mode: 'baca', subject: passage.subject, passageId, passage,
    ids: passage.questions.map((q) => q.id), queue: queue.slice(), dayRef: null,
    currentId: queue[0], requeueNext: false, phase: 'read',
    requeued: new Set(), firstAnswers: fresh ? {} : { ...answers },
    sticker: null, streak: null,
  };
  state.view = 'session';
  render();
}

function wireAloud(button, text, lang, idleLabel) {
  if (!button) return;
  button.addEventListener('click', () => {
    if (speaking()) { stopSpeaking(); button.textContent = idleLabel; return; }
    if (!speak(text, { lang })) { toast('Pelayar ini tiada suara.'); return; }
    button.textContent = '⏹ Berhenti';
  });
}

// The passage itself: big text, the Baca button, the new words, then the questions.
function renderPassage(root, s) {
  const p = s.passage;
  const subj = SUBJECT_BY_ID[p.subject] || { name: p.subject, emoji: '📖' };
  const words = p.words || [];

  root.innerHTML = `
  <div class="screen session baca-read">
    <div class="session-top">
      <button class="icon-btn" id="quitBtn" aria-label="Keluar ke senarai cerita">✕</button>
      <span class="subject-chip">${subj.emoji} ${esc(subj.name)}</span>
      <span class="spacer"></span>
      <span class="subject-chip is-quiet">Tahap ${esc(p.level)}</span>
    </div>

    <main class="card passage-sheet">
      <div class="passage-head">
        <span class="p-emoji big" aria-hidden="true">${esc(p.emoji || '📖')}</span>
        <h1 class="passage-title" id="passageTitle">${esc(p.title)}</h1>
      </div>
      <p class="passage-text" id="passageText">${highlightPassageText(p.text, words)}</p>
      <button class="btn btn-soft btn-lg" id="readAloud" type="button">🔊 Baca</button>

      <section class="words" aria-labelledby="wordsTitle">
        <h2 class="section-title" id="wordsTitle">Perkataan baharu</h2>
        <ul class="word-list">
          ${words.map((w) => `<li>
            <button class="word-row" type="button" data-word="${esc(w.word)}" data-meaning="${esc(w.meaning)}">
              <span class="w"><strong>${esc(w.word)}</strong><span>${esc(w.meaning)}</span></span>
              <span class="w-say" aria-hidden="true">🔊</span>
            </button></li>`).join('')}
        </ul>
      </section>

      <button class="btn btn-primary btn-lg" id="startQuestions" type="button">Jawab soalan →</button>
    </main>
  </div>`;

  byId('#quitBtn', root)?.addEventListener('click', () => { state.session = null; state.view = 'baca'; render(); });
  wireAloud(byId('#readAloud', root), p.text, p.lang, '🔊 Baca');
  byIdAll('.word-row', root).forEach((b) => b.addEventListener('click', () => {
    if (!speak(`${b.dataset.word}. ${b.dataset.meaning}`, { lang: p.lang })) toast('Pelayar ini tiada suara.');
  }));
  byId('#startQuestions', root)?.addEventListener('click', () => {
    s.phase = 'ask';
    s.currentId = s.queue[0];
    render();
  });
}

// Shown above every question so the child can look back at the story.
function passageRef(passage) {
  return `<section class="card passage-ref" aria-label="Cerita">
    <div class="ref-head">
      <h2>📖 ${esc(passage.title)}</h2>
      <button class="icon-btn" id="refAloud" type="button" aria-label="Baca cerita">🔊</button>
    </div>
    <p class="passage-text small">${esc(passage.text)}</p>
  </section>`;
}

// ---------------------------------------------------------------- session start

function beginSession({ mode, ids, subject = null, dayRef = null }) {
  if (!ids.length) { toast('Tiada soalan untuk pusingan ini.'); return; }
  state.session = {
    mode, subject, ids, queue: ids.slice(), dayRef,
    currentId: ids[0], requeueNext: false,
    phase: 'ask', requeued: new Set(), firstAnswers: {}, sticker: null, streak: null,
  };
  state.view = 'session';
  persist();
  render();
}

function startDaily() {
  const profile = active();
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  let day = data.days[today];
  if (!day) {
    day = {
      ids: pickSet({
        items: state.items,
        progress: data.items,
        date: today,
        profileId: profile.id,
        size: profile.settings?.dailySize || 10,
        weights: DEFAULT_WEIGHTS,
      }),
      answers: {},
      done: false,
      sticker: null,
    };
    data.days[today] = day;
  }
  const queue = day.ids.filter((id) => !(id in day.answers));
  if (!queue.length) {
    // Everything answered but the session never reached its end (the child closed
    // the tab on the final feedback). Finish the day exactly as finishSession does:
    // mint the sticker, bump the streak, show the summary.
    const done = completeDaily(day, data, profile, today);
    state.session = {
      mode: 'daily', subject: null, ids: day.ids, queue: [], dayRef: day,
      currentId: null, requeueNext: false, phase: 'summary', requeued: new Set(),
      firstAnswers: {}, sticker: done.sticker, streak: done.streak,
    };
    state.view = 'session';
    persist();
    render();
    return;
  }
  beginSession({ mode: 'daily', ids: queue, dayRef: day });
}

// The one place a finished daily set pays out: sticker (minted once per day, pushed
// to the album) and the streak. Idempotent, so reaching it twice on the same day is safe.
function completeDaily(dayRef, data, profile, today) {
  dayRef.done = true;
  if (!dayRef.sticker) {
    const rand = mulberry32(hashSeed(`${profile.id}|${today}|sticker`));
    const st = nextSticker(data.stickers, rand);
    data.stickers.push(st);
    dayRef.sticker = st;
  }
  data.streak = updateStreak(data.streak, today);
  return { sticker: dayRef.sticker, streak: data.streak.count };
}

function startPractice(subjectId) {
  const profile = active();
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  data.practiceCount = (data.practiceCount || 0) + 1;
  const pool = state.items.filter((i) => i.subject === subjectId);
  const ids = pickSet({
    items: pool,
    progress: data.items,
    date: today,
    profileId: `${profile.id}#p${data.practiceCount}`,
    size: Math.min(PRACTICE_SIZE, pool.length),
    weights: { [subjectId]: 1 },
  });
  beginSession({ mode: 'practice', ids, subject: subjectId });
}

function startExtra() {
  const profile = active();
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  const rounds = (data.extraRounds || {})[today] || 0;
  if (rounds <= 0) { toast('Pusingan tambahan belum dibuka.'); return; }
  data.extraRounds[today] = rounds - 1;
  const ids = pickSet({
    items: state.items,
    progress: data.items,
    date: `${today}:x${rounds}`,
    profileId: profile.id,
    size: profile.settings?.dailySize || 10,
    weights: DEFAULT_WEIGHTS,
  });
  beginSession({ mode: 'extra', ids });
}

// ---------------------------------------------------------------- session render

function currentItem() {
  const id = state.session?.currentId;
  return state.byId.get(id) || state.reading?.qById.get(id) || null;
}

function renderSession(root) {
  const s = state.session;
  if (s.phase === 'summary') return renderSummary(root);
  if (s.mode === 'baca' && s.phase === 'read') return renderPassage(root, s);
  if (s.phase === 'ask' && !s.queue.length) return finishSession();

  const item = currentItem();
  if (!item) return finishSession();
  const passage = s.mode === 'baca' ? s.passage : null;

  const subj = SUBJECT_BY_ID[item.subject] || { name: item.subject, emoji: '❓' };
  // Progress counts first attempts from the day record (daily) or the session (practice/extra).
  // While asking an unanswered item it shows the 1-based question number; a retry is already
  // counted, so the bar never steps backwards.
  const total = s.dayRef ? s.dayRef.ids.length : s.ids.length;
  const answers = s.dayRef ? s.dayRef.answers : s.firstAnswers;
  const answered = Object.keys(answers).length;
  const step = Math.min(total, answered + (s.phase === 'ask' && !(s.currentId in answers) ? 1 : 0));
  const pct = Math.round((step / Math.max(1, total)) * 100);
  const fb = s.phase === 'feedback';

  let body = '';
  if (item.type === 'mcq' || item.type === 'listen') {
    const choices = orderedChoices(item);
    body = `<div class="answers ${choices.length === 4 ? '' : 'is-row'}" id="answers">
      ${choices.map((c) => {
        const cls = !fb ? '' : c === item.answer ? ' is-right' : c === s.given ? ' is-wrong' : ' is-dim';
        return `<button class="opt${cls}" data-choice="${esc(c)}" ${fb ? 'disabled' : ''}>${esc(c)}</button>`;
      }).join('')}
    </div>`;
  } else if (item.type === 'type') {
    body = `<form class="type-row" id="typeForm">
      <input class="input" id="typeInput" placeholder="Taip jawapan…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Jawapan" ${fb ? 'disabled' : ''}>
      <button class="btn btn-primary" type="submit" ${fb ? 'disabled' : ''}>Semak</button>
    </form>`;
  } else {
    body = `<div class="trace-wrap">
      <p class="trace-hint" id="traceHint" data-testid="trace-hint" aria-live="polite">Mulakan di nombor 1.</p>
      <canvas class="trace-canvas" id="traceCanvas" data-glyph="${esc(item.answer)}" aria-label="Surih ${esc(item.answer)}. Mulakan di nombor 1."></canvas>
      <div class="trace-actions">
        <button class="btn" id="traceClear" type="button">Padam</button>
        <button class="btn btn-primary" id="traceDone" type="button">Siap!</button>
      </div>
    </div>`;
  }

  const answerShown = fb && !s.ok
    ? `<p>Cuba lagi nanti. Jawapan: <span class="ans">${esc(item.answer)}</span></p>`
    : (item.explain ? `<p>${esc(item.explain)}</p>` : '');

  root.innerHTML = `
  <div class="screen session">
    <div class="session-top">
      <button class="icon-btn" id="quitBtn" aria-label="Keluar">✕</button>
      <span class="subject-chip">${subj.emoji} ${esc(subj.name)}</span>
      <span class="spacer"></span>
      <button class="icon-btn" id="sayBtn" aria-label="Dengar">🔊</button>
    </div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Kemajuan"><i style="width:${pct}%"></i></div>

    ${/* While answering, the story sits above the question so the child can look back.
         On the feedback sheet it steps aside: with the story there the page is taller than
         the phone, and the sticky sheet would cover the options. */ ''}
    ${passage && !fb ? passageRef(passage) : ''}

    <main class="card q">
      <div class="q-head">
        <p class="q-prompt" id="prompt">${esc(item.prompt)}</p>
        ${item.emoji ? `<div class="q-art" aria-hidden="true">${esc(item.emoji)}</div>` : ''}
        ${item.type === 'listen' ? '<button class="btn btn-soft listen-btn" id="listenAgain" type="button" data-testid="listen-again"><span aria-hidden="true">🔊</span> Dengar semula</button>' : ''}
      </div>
      ${body}
    </main>

    ${fb ? `<div class="sheet ${s.ok ? 'ok' : 'try'}" role="status" data-result="${s.ok ? 'ok' : 'try'}">
      <div class="sheet-head">${s.ok ? '✅ Betul!' : '💛 Belum tepat'}</div>
      ${answerShown}
      <button class="btn btn-primary btn-lg" id="nextBtn">Teruskan</button>
    </div>` : ''}
  </div>`;

  // wiring
  byId('#quitBtn', root)?.addEventListener('click', () => {
    const back = s.mode === 'baca' ? 'baca' : 'home';
    state.session = null; state.view = back; render();
  });
  byId('#sayBtn', root)?.addEventListener('click', () => sayItem(item, document.getElementById('clip')));
  byId('#listenAgain', root)?.addEventListener('click', () => sayItem(item, document.getElementById('clip')));
  byId('#refAloud', root)?.addEventListener('click', () => {
    if (!speak(passage.text, { lang: passage.lang })) toast('Pelayar ini tiada suara.');
  });

  if (!fb) {
    if (item.type === 'mcq' || item.type === 'listen') {
      byIdAll('#answers .opt', root).forEach((b) => b.addEventListener('click', () => answer(b.dataset.choice)));
    } else if (item.type === 'type') {
      byId('#typeForm', root)?.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = byId('#typeInput', root).value;
        if (v.trim()) answer(v);
      });
      setTimeout(() => byId('#typeInput', root)?.focus(), 30);
    } else {
      s.trace = mountTrace(byId('#traceCanvas', root), item.answer, {
        size: 320,
        onGuide: (cur, total) => {
          const el = byId('#traceHint', root);
          if (el) el.textContent = traceHint(cur, total);
        },
      });
      byId('#traceClear', root)?.addEventListener('click', () => s.trace.clear());
      byId('#traceDone', root)?.addEventListener('click', () => {
        if (s.trace.empty) { toast('Surih dulu ya!'); return; }
        answer(s.trace.score().pass);
      });
    }
    if (active()?.settings?.autoSpeak !== false) sayItem(item, document.getElementById('clip'));
  } else {
    byId('#nextBtn', root)?.addEventListener('click', nextQuestion);
    byId('#nextBtn', root)?.focus();
  }
}

function answer(value) {
  const s = state.session;
  if (!s || s.phase !== 'ask') return;
  const item = currentItem();
  const ok = isCorrect(item, value);
  s.phase = 'feedback';
  s.ok = ok;
  s.given = typeof value === 'string' ? value : '';

  // Score the first attempt: a retry at the end of the session never rewrites it.
  if (!(item.id in s.firstAnswers)) s.firstAnswers[item.id] = ok;

  const profile = active();
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  if (s.mode === 'baca') {
    // Reading progress lives in its own bucket, not in the daily spaced-repetition map.
    data.reading[s.passageId] = recordReading(data.reading[s.passageId], item.id, ok, today, s.ids.length);
  } else {
    data.items = applyAnswer(data.items, item.id, ok, today);
    if (s.dayRef && !(item.id in s.dayRef.answers)) s.dayRef.answers[item.id] = ok;
  }

  s.requeueNext = false;
  if (!ok && !s.requeued.has(item.id)) {
    s.requeued.add(item.id);
    s.requeueNext = true;   // same item comes back at the end of this session
  }
  persist();
  render();
}

function nextQuestion() {
  const s = state.session;
  if (!s) return;
  if (s.requeueNext) s.queue.push(s.queue.shift());
  else s.queue.shift();
  s.requeueNext = false;
  if (!s.queue.length) return finishSession();
  s.currentId = s.queue[0];
  s.phase = 'ask';
  s.ok = null;
  s.given = null;
  render();
}

function finishSession() {
  const s = state.session;
  if (!s) return;
  const profile = active();
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  if (s.mode === 'daily' && s.dayRef) {
    const done = completeDaily(s.dayRef, data, profile, today);
    s.sticker = done.sticker;
    s.streak = done.streak;
  }
  s.phase = 'summary';
  persist();
  render();
}

function renderSummary(root) {
  const s = state.session;
  const ids = s.dayRef ? s.dayRef.ids : s.ids;
  const answers = s.dayRef ? s.dayRef.answers : s.firstAnswers;
  const total = ids.length;
  const correct = ids.filter((id) => answers[id] === true).length;
  const missed = total - correct;
  const allRight = total > 0 && correct === total;

  root.innerHTML = `
  <div class="screen summary">
    <div class="big" aria-hidden="true">${allRight ? '🏆' : '🎉'}</div>
    <h1>${allRight ? 'Semua betul!' : 'Hebat!'}</h1>
    <p class="score">${correct} daripada ${total} betul</p>
    ${missed ? `<p class="muted">${missed} soalan diulang</p>` : ''}
    ${s.sticker ? `<div class="sticker-card">
        <span style="font-size:52px;line-height:1" aria-hidden="true">${esc(s.sticker)}</span>
        <span>Pelekat baharu!</span>
      </div>` : ''}
    ${s.streak ? `<p class="muted">🔥 ${s.streak} hari berturut-turut</p>` : ''}
    <div class="actions">
      ${s.mode === 'baca' ? '<button class="btn btn-soft btn-lg" id="moreBtn">Baca cerita lain</button>' : ''}
      <button class="btn btn-primary btn-lg" id="homeBtn">Balik ke rumah</button>
    </div>
  </div>`;

  byId('#moreBtn', root)?.addEventListener('click', () => {
    state.session = null;
    state.view = 'baca';
    render();
  });
  byId('#homeBtn', root)?.addEventListener('click', () => {
    state.session = null;
    state.view = 'home';
    render();
  });
}

// ---------------------------------------------------------------- album

function renderAlbum(root, profile) {
  const data = store.profileData(state.db, profile.id);
  const owned = data.stickers || [];
  const pct = Math.round((owned.length / STICKERS.length) * 100);
  root.innerHTML = `
  <div class="screen">
    <header class="topbar">
      <button class="icon-btn" id="backBtn" aria-label="Balik">←</button>
      <div class="hello"><h1>Album Pelekat</h1><p>${owned.length} daripada ${STICKERS.length} dikumpul</p></div>
    </header>
    <div class="card">
      <div class="bar album-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Kemajuan pelekat"><i style="width:${pct}%"></i></div>
      <div class="album-grid">
        ${STICKERS.map((st, i) => owned.includes(st)
          ? `<button type="button" class="album-cell owned" data-sticker="${esc(st)}" data-slot="${i + 1}" title="Pelekat #${i + 1}: ${esc(st)}" aria-label="Pelekat #${i + 1}: ${esc(st)}"><span class="sticker-art" aria-hidden="true">${esc(st)}</span></button>`
          : `<div class="album-cell empty" aria-label="belum ada">${i + 1}</div>`).join('')}
      </div>
    </div>
  </div>`;
  byId('#backBtn', root)?.addEventListener('click', () => { state.view = 'home'; render(); });
  byIdAll('.album-cell.owned', root).forEach((b) => b.addEventListener('click', () => {
    b.classList.remove('is-pop');
    void b.offsetWidth;   // restart the pop animation on a repeated tap
    b.classList.add('is-pop');
    toast(`✨ Pelekat #${b.dataset.slot}: ${b.dataset.sticker}`);
  }));
}

// ---------------------------------------------------------------- parent

function renderParent(root, profile) {
  const data = store.profileData(state.db, profile.id);
  const today = todayStr();
  const day = data.days[today];
  const size = profile.settings?.dailySize || 10;
  const autoSpeak = profile.settings?.autoSpeak !== false;
  const extra = (data.extraRounds || {})[today] || 0;
  const prog = buildProgress({ items: state.items, data, today });
  const stdTitle = (st) => state.standardText.get(`${st.subject}:${st.code}`) || '';
  const pctOf = (st) => Math.round((st.correct / Math.max(1, st.attempts)) * 100);
  const flags = store.reviewFlags(state.db);
  const flaggedN = flaggedEntries({ items: state.items, flags, standardText: state.standardText }).length;

  const subjectBlocks = prog.subjects.map((s) => {
    const meta = SUBJECT_BY_ID[s.id];
    const seenPct = s.pool ? Math.round((s.seen / s.pool) * 100) : 0;
    const stds = prog.standards.filter((st) => st.subject === s.id);
    const acc = s.accuracy === null ? 'Tiada cubaan' : `Ketepatan ${Math.round(s.accuracy * 100)}%`;
    const pillCls = s.accuracy === null ? '' : (s.accuracy >= 0.8 ? ' is-done' : ' is-try');
    return `
      <div class="prog-subject" data-testid="prog-${s.id}">
        <div class="prog-head">
          <span class="prog-name">${meta.emoji} ${esc(meta.name)}</span>
          <span class="pill${pillCls}" data-testid="acc-${s.id}">${acc}</span>
        </div>
        <div class="stat-row">
          <span>Dilihat</span>
          <span class="bar"><i style="width:${seenPct}%"></i></span>
          <span class="n">${s.seen}/${s.pool}</span>
        </div>
        <p class="tiny muted">${s.attempts
          ? `${s.correct} betul daripada ${s.attempts} cubaan pertama`
          : 'Belum ada cubaan pertama dalam tugasan harian'}</p>
        ${stds.length ? `<ul class="std-list">${stds.map((st) => `
          <li class="std-row" data-testid="std-${s.id}-${esc(st.code)}">
            <span class="std-line">
              <span class="std-code">${esc(st.code)}</span>
              <span class="std-num">${st.correct}/${st.attempts} · ${pctOf(st)}%</span>
            </span>
            ${stdTitle(st) ? `<span class="std-text">${esc(stdTitle(st))}</span>` : ''}
            <span class="std-last">dilihat ${st.seen} soalan · terakhir ${esc(shortDate(st.lastSeen))}</span>
          </li>`).join('')}</ul>` : ''}
      </div>`;
  }).join('');

  const weakestHtml = prog.weakest.length
    ? `<ol class="repeat-list">${prog.weakest.map((st, i) => {
        const meta = SUBJECT_BY_ID[st.subject];
        return `
        <li class="repeat-row" data-testid="repeat-${st.subject}-${esc(st.code)}">
          <span class="rep-rank" aria-hidden="true">${i + 1}</span>
          <span class="rep-body">
            <span class="rep-top"><strong>${esc(st.code)}</strong> <span class="tiny muted">${meta.emoji} ${esc(meta.name)}</span></span>
            ${stdTitle(st) ? `<span class="std-text">${esc(stdTitle(st))}</span>` : ''}
            <span class="tiny muted">${st.correct}/${st.attempts} betul · ${pctOf(st)}% cubaan pertama · terakhir ${esc(shortDate(st.lastSeen))}</span>
            <button class="btn btn-ghost rev-jump" type="button" data-review-subject="${esc(st.subject)}" data-review-code="${esc(st.code)}" data-testid="repeat-open-${esc(st.subject)}-${esc(st.code)}">Semak soalan →</button>
          </span>
        </li>`;
      }).join('')}</ol>`
    : '<p class="note">Belum ada standard yang perlu diulang.</p>';

  root.innerHTML = `
  <div class="screen">
    <header class="topbar">
      <button class="icon-btn" id="backBtn" aria-label="Balik">←</button>
      <div class="hello"><h1>Untuk ibu bapa</h1><p>${esc(profile.name)} · Tahun ${esc(profile.year)}</p></div>
    </header>

    <section class="card parent-progress" id="parentProgress" data-testid="parent-progress" aria-labelledby="progTitle">
      <h2 class="section-title" id="progTitle">Kemajuan ${esc(profile.name)}</h2>
      <p class="note">Dikira pada peranti ini sahaja — tiada akaun, tiada muat naik.</p>
      <div class="stat-tiles">
        <div class="stat-tile" data-testid="stat-days"><strong data-testid="val-days">${prog.window.daysCompleted}</strong><span>hari siap</span></div>
        <div class="stat-tile" data-testid="stat-questions"><strong data-testid="val-questions">${prog.window.questions}</strong><span>soalan dijawab</span></div>
        <div class="stat-tile" data-testid="stat-stickers"><strong data-testid="val-stickers">${prog.window.stickers}</strong><span>pelekat</span></div>
      </div>
      <p class="tiny muted" data-testid="window-range">7 hari lepas · ${esc(shortDate(prog.window.from))} – ${esc(shortDate(prog.window.to))}</p>
    </section>

    <section class="card parent-progress" id="parentRepeat" data-testid="parent-repeat" aria-labelledby="repeatTitle">
      <h2 class="section-title" id="repeatTitle">Perlu ulang</h2>
      <p class="note">Standard dengan ketepatan cubaan pertama paling rendah. Hanya standard dengan sekurang-kurangnya ${MIN_ATTEMPTS} cubaan pertama disenaraikan.</p>
      ${weakestHtml}
    </section>

    <section class="card parent-progress" data-testid="parent-subjects" aria-labelledby="subjTitle">
      <h2 class="section-title" id="subjTitle">Ikut mata pelajaran</h2>
      <p class="note">Ketepatan = cubaan pertama dalam tugasan harian; ulangan tidak dikira dua kali. Dilihat = soalan yang sudah dicuba.</p>
      <div class="prog-subjects">${subjectBlocks}</div>
    </section>

    <section class="card parent-list" id="parentReview" data-testid="parent-review" aria-labelledby="reviewTitle">
      <h2 class="section-title" id="reviewTitle">Semak kandungan</h2>
      <p class="note">${state.items.length} soalan ditulis oleh mesin dan belum disemak guru. Baca setiap soalan, tanda &ldquo;${esc(FLAG_LABEL)}&rdquo; pada yang meragukan, dan hantar senarainya kepada guru — tiada apa-apa dihantar oleh aplikasi.</p>
      <button class="btn btn-soft" id="reviewOpen" type="button" data-testid="review-open">Buka semakan soalan${flaggedN ? ` · ${flaggedN} ditanda` : ''}</button>
    </section>

    <section class="card parent-list">
      <h2 class="section-title">Tetapan</h2>
      <div class="field">
        <span>Bilangan soalan sehari</span>
        <div class="years size-chips">
          ${[6, 10, 14].map((n) => `<button class="chip ${size === n ? 'is-on' : ''}" data-size="${n}">${n} soalan</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <span>Suara</span>
        <button class="chip ${autoSpeak ? 'is-on' : ''}" id="speakToggle">${autoSpeak ? '🔊 Baca soalan automatik' : '🔇 Senyap'}</button>
      </div>
      <div class="field">
        <span>Tugasan hari ini</span>
        <button class="chip" id="extraBtn" ${day && day.done ? '' : 'disabled'}>
          ${day && day.done ? `Buka pusingan tambahan${extra > 0 ? ` · ${extra} belum dimainkan` : ''}` : 'Siapkan tugasan harian dulu'}
        </button>
      </div>
    </section>

    <section class="card parent-list">
      <h2 class="section-title">Suara &amp; sumber</h2>
      <p class="note">Suara: ${esc(speechAvailable() ? voiceLabel() : 'pelayar ini tiada suara')}.</p>
      <p class="note">Soalan ikut Dokumen Kurikulum KP2027 Tahun 1 (BPK, Kementerian Pendidikan Malaysia) — ${state.items.length} soalan.</p>
      <p class="note">Tahun 2 dan 3 belum diterbitkan oleh KPM.</p>
    </section>

    <section class="card parent-list">
      <h2 class="section-title">Profil</h2>
      <button class="btn btn-danger${state.confirmDelete === profile.id ? ' is-confirm' : ''}" id="deleteBtn">${state.confirmDelete === profile.id ? 'Tekan sekali lagi untuk padam' : `Padam profil ${esc(profile.name)}`}</button>
    </section>
  </div>`;

  byId('#backBtn', root)?.addEventListener('click', () => { state.view = 'home'; render(); });

  byId('#reviewOpen', root)?.addEventListener('click', () => openReview());
  byIdAll('[data-review-subject]', root).forEach((b) => b.addEventListener('click', () => openReview(b.dataset.reviewSubject, b.dataset.reviewCode)));

  byIdAll('[data-size]', root).forEach((b) => b.addEventListener('click', () => {
    profile.settings = { ...(profile.settings || {}), dailySize: Number(b.dataset.size) };
    persist();
    render();
  }));

  byId('#speakToggle', root)?.addEventListener('click', () => {
    profile.settings = { ...(profile.settings || {}), autoSpeak: !autoSpeak };
    persist();
    render();
  });

  byId('#extraBtn', root)?.addEventListener('click', () => {
    data.extraRounds = data.extraRounds || {};
    data.extraRounds[today] = (data.extraRounds[today] || 0) + 1;
    persist();
    render();
  });

  byId('#deleteBtn', root)?.addEventListener('click', () => {
    if (state.confirmDelete !== profile.id) {
      state.confirmDelete = profile.id;
      render();
      return;
    }
    state.confirmDelete = null;
    store.deleteProfile(state.db, profile.id);
    persist();
    state.view = 'home';
    render();
  });
}

// ---------------------------------------------------------------- content review (parent only)

// Session state of the review view (which subject, which tab, the search text). The flags
// themselves are persisted in state.db.review.flags (js/store.js).
function reviewState() {
  const rev = state.review || (state.review = { subject: 'bm', tab: 'browse', query: '' });
  if (!SUBJECT_BY_ID[rev.subject]) rev.subject = SUBJECTS[0].id;
  if (rev.tab !== 'flagged') rev.tab = 'browse';
  if (typeof rev.query !== 'string') rev.query = '';
  return rev;
}

function openReview(subject = null, code = '') {
  const rev = reviewState();
  rev.tab = 'browse';
  if (subject && SUBJECT_BY_ID[subject]) rev.subject = subject;
  rev.query = code || '';
  state.view = 'review';
  render();
}

function reviewCardHtml(it, flags, { showSubject = false } = {}) {
  const flagged = isFlagged(flags, it.id);
  const std = stdFor(state.standardText, it.subject, it.code);
  const subjectLabel = showSubject ? (it.subjectName || SUBJECT_LABELS[it.subject] || it.subject) : '';
  const choices = Array.isArray(it.choices) && it.choices.length
    ? `<p class="rev-choices">Pilihan: ${it.choices.map((c) => esc(c)).join(' / ')}</p>`
    : '';
  return `<article class="rev-item${flagged ? ' is-flagged' : ''}" data-testid="rev-${esc(it.id)}" data-flagged="${flagged}">
    <div class="rev-top">
      ${subjectLabel ? `<span class="rev-subject">${esc(subjectLabel)}</span>` : ''}
      <span class="rev-id">${esc(it.id)}</span>
      ${it.code ? `<span class="std-code">${esc(it.code)}</span>` : ''}
      <span class="pill">${esc(TYPE_LABELS[it.type] || it.type)}</span>
    </div>
    <p class="rev-prompt">${esc(it.prompt)}</p>
    ${std ? `<p class="std-text">${esc(std)}</p>` : ''}
    ${choices}
    <dl class="rev-qa">
      <div><dt>Jawapan</dt><dd>${esc(it.answer)}</dd></div>
      <div><dt>Huraian</dt><dd>${it.explain ? esc(it.explain) : '—'}</dd></div>
    </dl>
    <button class="btn rev-flag${flagged ? ' is-on' : ''}" type="button" data-flag="${esc(it.id)}" aria-pressed="${flagged}" data-testid="flag-${esc(it.id)}">${flagged ? `✓ ${esc(FLAG_LABEL)}` : esc(FLAG_LABEL)}</button>
  </article>`;
}

function reviewBrowseHtml(rev) {
  const flags = store.reviewFlags(state.db);
  const list = reviewItems({ items: state.items, subject: rev.subject, query: rev.query, standardText: state.standardText });
  if (!list.length) {
    return `<p class="note" data-testid="rev-no-match">Tiada soalan sepadan${rev.query ? ` dengan &ldquo;${esc(rev.query)}&rdquo;` : ''} dalam ${esc(SUBJECT_BY_ID[rev.subject].name)}.</p>`;
  }
  return list.map((it) => reviewCardHtml(it, flags)).join('');
}

function reviewFlaggedHtml() {
  const flags = store.reviewFlags(state.db);
  const entries = flaggedEntries({ items: state.items, flags, standardText: state.standardText });
  if (!entries.length) {
    return `<p class="note" data-testid="rev-empty">Belum ada soalan ditanda. Buka &ldquo;Semua soalan&rdquo;, baca soalan yang meragukan, dan tekan &ldquo;${esc(FLAG_LABEL)}&rdquo;.</p>`;
  }
  // The flagged list mixes subjects, so each card names its subject; the browse tab is already
  // scoped by the subject chip and stays unlabelled.
  return entries.map((e) => reviewCardHtml(e, flags, { showSubject: true })).join('');
}

function wireFlagButtons(root) {
  byIdAll('[data-flag]', root).forEach((b) => b.addEventListener('click', () => flipFlag(b.dataset.flag)));
}

function flipFlag(id) {
  const flags = store.reviewFlags(state.db);
  const res = toggleFlag(flags, id, todayStr());
  state.db.review.flags = res.flags;
  persist();
  toast(res.flagged ? 'Ditanda untuk disemak.' : 'Tanda dibuang.');
  render();
}

// Client-side only: a Blob URL and a hidden anchor. Nothing leaves the page.
function downloadFile(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function wireExport(root, entries, date) {
  byId('#copyExport', root)?.addEventListener('click', async () => {
    const body = exportText(entries, { today: date });
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(body);
        copied = true;
      }
    } catch { copied = false; }
    const fb = byId('#copyFallback', root);
    const hint = byId('#copyHint', root);
    if (copied) {
      if (fb) fb.hidden = true;
      if (hint) hint.hidden = true;
      toast('Teks disalin.');
      return;
    }
    // No clipboard (or denied): show the text selected so the parent can copy it by hand.
    if (hint) hint.hidden = false;
    if (fb) { fb.hidden = false; fb.value = body; fb.focus(); fb.select(); }
    toast('Salin secara manual.');
  });
  byId('#dlTxt', root)?.addEventListener('click', () =>
    downloadFile(`${EXPORT_FILE_PREFIX}-${date}.txt`, exportText(entries, { today: date }), 'text/plain;charset=utf-8'));
  byId('#dlJson', root)?.addEventListener('click', () =>
    downloadFile(`${EXPORT_FILE_PREFIX}-${date}.json`, exportJson(entries, { today: date }), 'application/json'));
}

// Parent-gated view: browse the item banks by subject, flag "Perlu disemak", list the
// flagged items and export them for a teacher. Reached only from the parent view.
function renderReview(root, profile) {
  const rev = reviewState();
  const flags = store.reviewFlags(state.db);
  const entries = flaggedEntries({ items: state.items, flags, standardText: state.standardText });
  const flaggedN = entries.length;
  const browse = rev.tab === 'browse';
  const date = todayStr();
  const subjCount = (id) => state.items.filter((i) => i.subject === id).length;
  const shown = browse
    ? reviewItems({ items: state.items, subject: rev.subject, query: rev.query, standardText: state.standardText }).length
    : 0;

  root.innerHTML = `
  <div class="screen review" data-testid="review-view">
    <header class="topbar">
      <button class="icon-btn" id="backBtn" aria-label="Balik ke ibu bapa">←</button>
      <div class="hello">
        <h1>Semak kandungan</h1>
        <p><span data-testid="rev-count">${flaggedN}</span> daripada ${state.items.length} soalan ditanda · ${esc(profile.name)}</p>
      </div>
    </header>

    <div class="rev-tabs">
      <button class="chip ${browse ? 'is-on' : ''}" id="tabBrowse" type="button" data-testid="rev-tab-browse" aria-pressed="${browse}">Semua soalan</button>
      <button class="chip ${browse ? '' : 'is-on'}" id="tabFlagged" type="button" data-testid="rev-tab-flagged" aria-pressed="${!browse}">${esc(FLAG_LABEL)} (${flaggedN})</button>
    </div>

    ${browse ? `
    <section class="card review-pane" id="reviewBrowse" data-testid="review-browse">
      <p class="note">Setiap soalan di sini ditulis oleh mesin dan belum disemak guru. Baca soalan, jawapan dan huraiannya; tekan &ldquo;${esc(FLAG_LABEL)}&rdquo; pada yang meragukan.</p>
      <div class="years rev-subjects">
        ${SUBJECTS.map((s) => `<button class="chip ${rev.subject === s.id ? 'is-on' : ''}" type="button" data-rev-subject="${s.id}" data-testid="rev-subject-${s.id}" aria-pressed="${rev.subject === s.id}">${esc(s.name)} · ${subjCount(s.id)}</button>`).join('')}
      </div>
      <input class="input rev-query" id="revQuery" type="search" autocomplete="off" placeholder="Cari kod, soalan atau jawapan" aria-label="Cari soalan" value="${esc(rev.query)}">
      <p class="tiny muted" id="revShown" data-testid="rev-shown">${shown} soalan ditunjukkan</p>
      <div class="rev-list" id="revList" data-testid="rev-list">${reviewBrowseHtml(rev)}</div>
    </section>` : `
    <section class="card review-pane" id="reviewFlagged" data-testid="review-flagged-pane">
      <h2 class="section-title">Senarai untuk guru</h2>
      <p class="note">Semua ini kekal di peranti ini. Salin teks atau muat turun fail, kemudian hantar kepada guru — aplikasi tidak menghantar apa-apa.</p>
      <div class="rev-export-actions">
        <button class="btn btn-primary" id="copyExport" type="button" data-testid="copy-export" ${flaggedN ? '' : 'disabled'}>Salin teks</button>
        <button class="btn" id="dlTxt" type="button" data-testid="dl-txt" ${flaggedN ? '' : 'disabled'}>Muat turun .txt</button>
        <button class="btn" id="dlJson" type="button" data-testid="dl-json" ${flaggedN ? '' : 'disabled'}>Muat turun .json</button>
      </div>
      <p class="note" id="copyHint" data-testid="copy-hint" hidden>Salin secara manual: tekan dan tahan dalam kotak di bawah, kemudian pilih &ldquo;Salin&rdquo;.</p>
      <textarea class="rev-fallback" id="copyFallback" data-testid="copy-fallback" readonly hidden aria-label="Teks untuk disalin"></textarea>
      <div class="rev-list" id="revList" data-testid="rev-flagged-list">${reviewFlaggedHtml()}</div>
    </section>`}
  </div>`;

  byId('#backBtn', root)?.addEventListener('click', () => { state.view = 'parent'; render(); });
  byId('#tabBrowse', root)?.addEventListener('click', () => { rev.tab = 'browse'; render(); });
  byId('#tabFlagged', root)?.addEventListener('click', () => { rev.tab = 'flagged'; render(); });

  if (browse) {
    byIdAll('[data-rev-subject]', root).forEach((b) => b.addEventListener('click', () => {
      rev.subject = b.dataset.revSubject;
      render();
    }));
    // Typing filters the list in place (the whole view is not re-rendered, so the input keeps focus).
    byId('#revQuery', root)?.addEventListener('input', (e) => {
      rev.query = e.target.value;
      const list = byId('#revList', root);
      // reviewBrowseHtml escapes every interpolated value with esc() (repo data or user text).
      if (list) list.innerHTML = reviewBrowseHtml(rev);
      const n = reviewItems({ items: state.items, subject: rev.subject, query: rev.query, standardText: state.standardText }).length;
      const shownEl = byId('#revShown', root);
      if (shownEl) shownEl.textContent = `${n} soalan ditunjukkan`;
      wireFlagButtons(root);
    });
  } else {
    wireExport(root, entries, date);
  }
  wireFlagButtons(root);
}

// ---------------------------------------------------------------- go

boot();

// Small read-only probe for the e2e suite.
window.__jb = {
  get view() { return state.view; },
  get session() { return state.session; },
  get items() { return state.items.length; },
  get passages() { return state.reading ? state.reading.passages.length : 0; },
  get trace() { return (state.session && state.session.trace) || null; },
};
