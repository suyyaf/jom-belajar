// Unit tests for the pure logic: node --test tests/unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  quotas, pickSet, applyAnswer, updateStreak, addDays, todayStr,
  INTERVALS, MAX_BOX, DEFAULT_WEIGHTS, STICKERS, nextSticker, mulberry32, shuffle,
} from '../js/scheduler.js';
import { emptyState, load, save, createProfile, deleteProfile, profileData, activeProfile, reviewFlags, KEY } from '../js/store.js';
import {
  recordReading, sittingQueue, passageState, readingCounts, voiceLang, wordCount,
} from '../js/reading.js';
import {
  buildProgress, shortDate, compareCode, MIN_ATTEMPTS, WINDOW_DAYS, REPEAT_LIMIT,
} from '../js/progress.js';
import {
  isFlagged, toggleFlag, reviewItems, flaggedEntries, exportJson, exportText,
  SUBJECT_LABELS, TYPE_LABELS, EXPORT_KIND, EXPORT_VERSION,
} from '../js/review.js';
import { strokePaths, sampleMaskPoints, scorePoints, MASK, TOL } from '../js/trace.js';
import { STROKE_PLANS } from '../js/strokes.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}

function makeItems() {
  const out = [];
  const counts = { bm: 60, math: 60, bi: 40, adm: 40 };
  for (const [subject, n] of Object.entries(counts)) {
    for (let i = 0; i < n; i++) out.push({ id: `t1-${subject}-${String(i + 1).padStart(4, '0')}`, subject });
  }
  return out;
}

const DATE = '2027-01-04';

test('quotas sum to the requested size and follow the weights', () => {
  assert.deepEqual(quotas(10, DEFAULT_WEIGHTS), { bm: 3, math: 3, bi: 2, adm: 2 });
  for (const size of [4, 6, 8, 10, 12, 14, 20]) {
    const q = quotas(size, DEFAULT_WEIGHTS);
    const total = Object.values(q).reduce((a, b) => a + b, 0);
    assert.equal(total, size, `size ${size} → ${JSON.stringify(q)}`);
  }
  assert.deepEqual(quotas(10, { bm: 1 }), { bm: 10 });
});

test('pickSet is deterministic for profile + date and varies across dates', () => {
  const items = makeItems();
  const a = pickSet({ items, date: DATE, profileId: 'p1' });
  const b = pickSet({ items, date: DATE, profileId: 'p1' });
  assert.deepEqual(a, b);
  assert.equal(a.length, 10);
  assert.equal(new Set(a).size, 10, 'no duplicates');
  const other = pickSet({ items, date: '2027-01-05', profileId: 'p1' });
  assert.notDeepEqual(a, other);
  const otherKid = pickSet({ items, date: DATE, profileId: 'p2' });
  assert.notDeepEqual(a, otherKid);
});

test('pickSet respects subject quotas on a full pool', () => {
  const items = makeItems();
  const byId = new Map(items.map((i) => [i.id, i]));
  const set = pickSet({ items, date: DATE, profileId: 'p1' });
  const counts = {};
  for (const id of set) counts[byId.get(id).subject] = (counts[byId.get(id).subject] || 0) + 1;
  assert.deepEqual(counts, { bm: 3, math: 3, bi: 2, adm: 2 });
});

test('pickSet gives only unseen items when the pool is big enough', () => {
  const items = makeItems();
  const set = pickSet({ items, date: DATE, profileId: 'p1' });
  for (const id of set) assert.ok(items.find((i) => i.id === id));
});

test('pickSet brings back items that are due, ahead of unseen ones', () => {
  const items = makeItems();
  const progress = {};
  const dueIds = items.filter((i) => i.subject === 'bm').slice(0, 3).map((i) => i.id);
  for (const id of dueIds) progress[id] = { box: 1, seen: 1, wrong: 0, due: '2027-01-01', lastSeen: '2026-12-31' };
  const set = pickSet({ items, progress, date: DATE, profileId: 'p1' });
  const hits = dueIds.filter((id) => set.includes(id));
  assert.ok(hits.length >= 1, `expected at least one due item back, got ${JSON.stringify(set)}`);
  // and a due item never exceeds its subject quota
  assert.ok(set.filter((id) => id.startsWith('t1-bm-')).length <= 3);
});

test('a missed item (box 0 via applyAnswer) is due and picked the next day, ahead of unseen ones', () => {
  const items = makeItems();
  const DAY1 = '2027-01-04';
  const DAY2 = '2027-01-05';
  const missedId = 't1-math-0007';
  const progress = applyAnswer({}, missedId, false, DAY1);
  assert.equal(progress[missedId].box, 0);
  assert.equal(progress[missedId].due, DAY1);
  // pool is 60 math items with only this one seen — plenty of unseen ones to lose to
  const set = pickSet({ items, progress, date: DAY2, profileId: 'p1', size: 10, weights: { math: 1 } });
  assert.equal(set.length, 10);
  assert.ok(set.includes(missedId), `missed item not in next day's set: ${JSON.stringify(set)}`);
});

test('a missed item keeps returning each day until answered right, then follows the box intervals', () => {
  const items = makeItems();
  const missedId = 't1-bm-0001';
  let progress = {};
  let date = DATE;
  for (let i = 0; i < 5; i++) {
    progress = applyAnswer(progress, missedId, false, date);
    const next = addDays(date, 1);
    const set = pickSet({ items, progress, date: next, profileId: 'p1' });
    assert.ok(set.includes(missedId), `after a miss on ${date}, ${next}'s set should contain it`);
    date = next;
  }
  // right on `date` → box 1, due the next day; right again → box 2, due in 2 days
  progress = applyAnswer(progress, missedId, true, date);
  let set = pickSet({ items, progress, date: addDays(date, 1), profileId: 'p1' });
  assert.ok(set.includes(missedId), 'box 1 is due the next day');
  progress = applyAnswer(progress, missedId, true, addDays(date, 1));
  set = pickSet({ items, progress, date: addDays(date, 2), profileId: 'p1' });
  assert.ok(!set.includes(missedId), 'box 2 is not due after one day');
});

test('a missed item returns the next day in BI and ADM at default size 10, and in every subject at parent size 6', () => {
  const items = makeItems();          // 60 bm, 60 math, 40 bi, 40 adm — plenty unseen to lose to
  const DAY1 = '2027-01-04';
  const DAY2 = '2027-01-05';
  // default size 10 → quotas bm 3, math 3, bi 2, adm 2: the two small quotas used to get 0 review slots
  for (const [subject, id] of [['bi', 't1-bi-0003'], ['adm', 't1-adm-0003']]) {
    const progress = applyAnswer({}, id, false, DAY1);
    const set = pickSet({ items, progress, date: DAY2, profileId: 'p1' });
    assert.ok(set.includes(id), `size 10: missed ${subject} item not in next day's set: ${JSON.stringify(set)}`);
  }
  // parent size 6 → quotas bm 2, math 2, bi 1, adm 1: every subject used to get 0 review slots
  for (const id of ['t1-bm-0003', 't1-math-0003', 't1-bi-0003', 't1-adm-0003']) {
    const progress = applyAnswer({}, id, false, DAY1);
    const set = pickSet({ items, progress, date: DAY2, profileId: 'p1', size: 6 });
    assert.equal(set.length, 6);
    assert.ok(set.includes(id), `size 6: missed ${id} not in next day's set: ${JSON.stringify(set)}`);
  }
});

test('pickSet fills the shortfall when a subject has fewer items than its quota', () => {
  const items = [
    { id: 't1-bm-0001', subject: 'bm' },
    { id: 't1-math-0001', subject: 'math' },
    { id: 't1-math-0002', subject: 'math' },
    { id: 't1-bi-0001', subject: 'bi' },
    { id: 't1-adm-0001', subject: 'adm' },
  ];
  const set = pickSet({ items, date: DATE, profileId: 'p1' });
  assert.equal(set.length, 5, 'picks everything available, no crash on a thin pool');
  assert.equal(new Set(set).size, 5);
});

test('pickSet never returns more than the pool holds', () => {
  const items = [{ id: 't1-bm-0001', subject: 'bm' }];
  assert.deepEqual(pickSet({ items, date: DATE, profileId: 'p1' }), ['t1-bm-0001']);
  assert.deepEqual(pickSet({ items: [], date: DATE, profileId: 'p1' }), []);
});

test('pickSet for a single subject practice round', () => {
  const items = makeItems();
  const set = pickSet({
    items: items.filter((i) => i.subject === 'adm'),
    date: DATE, profileId: 'p1', size: 6, weights: { adm: 1 },
  });
  assert.equal(set.length, 6);
  assert.ok(set.every((id) => id.startsWith('t1-adm-')));
});

test('applyAnswer: correct promotes the box and pushes the due date out', () => {
  let p = {};
  p = applyAnswer(p, 'x', true, DATE);          // box 1
  assert.equal(p.x.box, 1);
  assert.equal(p.x.due, addDays(DATE, INTERVALS[1]));
  p = applyAnswer(p, 'x', true, DATE);          // box 2
  assert.equal(p.x.box, 2);
  assert.equal(p.x.seen, 2);
  for (let i = 0; i < 10; i++) p = applyAnswer(p, 'x', true, DATE);
  assert.equal(p.x.box, MAX_BOX, 'box caps at MAX_BOX');
});

test('applyAnswer: a miss sends the item back to box 0, due today', () => {
  let p = {};
  p = applyAnswer(p, 'x', true, DATE);
  p = applyAnswer(p, 'x', true, DATE);
  p = applyAnswer(p, 'x', false, DATE);
  assert.equal(p.x.box, 0);
  assert.equal(p.x.due, DATE);
  assert.equal(p.x.wrong, 1);
  assert.equal(p.x.seen, 3);
});

test('applyAnswer does not mutate the input progress', () => {
  const before = { a: { box: 1, seen: 1, wrong: 0, due: DATE, lastSeen: DATE } };
  const snapshot = JSON.stringify(before);
  const after = applyAnswer(before, 'a', true, DATE);
  assert.equal(JSON.stringify(before), snapshot);
  assert.equal(after.a.box, 2);
});

test('updateStreak counts consecutive days, resets after a gap, and is idempotent per day', () => {
  let s = { count: 0, best: 0, lastDone: null };
  s = updateStreak(s, '2027-01-04');
  assert.equal(s.count, 1);
  s = updateStreak(s, '2027-01-04');
  assert.equal(s.count, 1, 'same day twice is still one day');
  s = updateStreak(s, '2027-01-05');
  assert.equal(s.count, 2);
  s = updateStreak(s, '2027-01-06');
  assert.equal(s.count, 3);
  assert.equal(s.best, 3);
  s = updateStreak(s, '2027-01-09'); // gap
  assert.equal(s.count, 1);
  assert.equal(s.best, 3, 'best is kept');
});

test('addDays and todayStr cross month and year boundaries', () => {
  assert.equal(addDays('2027-01-31', 1), '2027-02-01');
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.match(todayStr(), /^\d{4}-\d{2}-\d{2}$/);
});

test('nextSticker never repeats a sticker the child already owns', () => {
  const owned = STICKERS.slice(0, STICKERS.length - 2);
  const rand = mulberry32(7);
  for (let i = 0; i < 50; i++) {
    const s = nextSticker(owned, rand);
    assert.ok(!owned.includes(s));
  }
  assert.ok(STICKERS.includes(nextSticker(owned, rand)));
});

test('shuffle keeps the same members', () => {
  const rand = mulberry32(42);
  const src = Array.from({ length: 20 }, (_, i) => i);
  const out = shuffle(src, rand);
  assert.deepEqual([...out].sort((a, b) => a - b), src);
});

test('store: create, save, reload round-trips a profile', () => {
  const st = fakeStorage();
  let state = load(st);
  assert.deepEqual(state, emptyState());
  const p = createProfile(state, { name: '  Adam  ', avatar: '🦊', year: 1 });
  assert.equal(p.name, 'Adam', 'name is trimmed');
  assert.equal(state.activeId, p.id);
  assert.equal(activeProfile(state).id, p.id);
  assert.equal(save(state, st), true);

  const again = load(st);
  assert.equal(again.profiles.length, 1);
  assert.equal(again.profiles[0].name, 'Adam');
  assert.deepEqual(again.data[p.id].streak, { count: 0, best: 0, lastDone: null });
  assert.deepEqual(again.data[p.id].stickers, []);
});

test('store: a corrupt or foreign payload falls back to an empty state', () => {
  const st = fakeStorage();
  st.setItem(KEY, '{not json');
  assert.deepEqual(load(st), emptyState());
  st.setItem(KEY, JSON.stringify({ schema: 999, profiles: 'x' }));
  assert.deepEqual(load(st), emptyState());
  st.setItem(KEY, JSON.stringify({ hello: 'world' }));
  assert.deepEqual(load(st), emptyState());
});

test('store: a blank name still makes a usable profile', () => {
  const state = emptyState();
  const p = createProfile(state, { name: '   ' });
  assert.ok(p.name.length > 0);
  assert.ok(state.data[p.id]);
});

test('store: deleting the active profile moves the active pointer', () => {
  const state = emptyState();
  const a = createProfile(state, { name: 'A' });
  const b = createProfile(state, { name: 'B' });
  assert.equal(state.activeId, b.id);
  deleteProfile(state, b.id);
  assert.equal(state.activeId, a.id);
  assert.equal(state.profiles.length, 1);
  assert.ok(!state.data[b.id]);
  deleteProfile(state, a.id);
  assert.equal(state.activeId, null);
  assert.equal(activeProfile(state), null);
});

test('store: profileData repairs a half-written bucket', () => {
  const state = emptyState();
  const p = createProfile(state, { name: 'A' });
  state.data[p.id] = { items: 'oops' };
  const d = profileData(state, p.id);
  assert.deepEqual(d.items, {});
  assert.deepEqual(d.days, {});
  assert.deepEqual(d.stickers, []);
  assert.equal(d.streak.count, 0);
});

test('store: profileData drops tampered day and item records instead of throwing', () => {
  const state = emptyState();
  const p = createProfile(state, { name: 'A' });
  state.data[p.id] = {
    items: {
      good: { box: 2, due: '2027-01-06', seen: 3, wrong: 0 },
      bad: 'garbage',
      outOfRange: { box: 99 },
    },
    days: {
      '2027-01-04': { ids: ['a', 42, null], answers: {} },
      '2027-01-05': 'garbage',
      '2027-01-06': { ids: 'nope', answers: null },
    },
  };
  const d = profileData(state, p.id);
  assert.deepEqual(Object.keys(d.items), ['good']);
  assert.deepEqual(Object.keys(d.days), ['2027-01-04']);
  assert.deepEqual(d.days['2027-01-04'].ids, ['a']);
});

test('reading: the first attempt per question is kept and done flips after all three', () => {
  let rec = recordReading(undefined, 'q1', false, DATE, 3);
  assert.deepEqual(rec.answers, { q1: false });
  assert.equal(rec.done, false);
  rec = recordReading(rec, 'q1', true, DATE, 3);          // a retry
  assert.equal(rec.answers.q1, false, 'a retry never rewrites the first attempt');
  rec = recordReading(rec, 'q2', true, DATE, 3);
  assert.equal(rec.done, false);
  rec = recordReading(rec, 'q3', true, DATE, 3);
  assert.deepEqual(rec.answers, { q1: false, q2: true, q3: true });
  assert.equal(rec.done, true);
  assert.equal(rec.lastRead, DATE);
  const frozen = JSON.stringify(rec);
  recordReading(rec, 'q2', false, addDays(DATE, 1), 3);
  assert.equal(JSON.stringify(rec), frozen, 'recordReading does not mutate its input');
});

test('reading: a sitting resumes at the unanswered question and a finished passage restarts', () => {
  const passage = { questions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
  assert.deepEqual(sittingQueue(passage, undefined), ['a', 'b', 'c']);
  assert.deepEqual(sittingQueue(passage, { answers: { a: true } }), ['b', 'c']);
  assert.deepEqual(sittingQueue(passage, { answers: { a: true, b: false, c: true } }), ['a', 'b', 'c']);
  assert.deepEqual(passageState(passage, { answers: { a: true, b: false } }), { answered: 2, correct: 1, total: 3, done: false });
  assert.equal(passageState(passage, { answers: { a: true, b: false, c: true } }).done, true);
  assert.deepEqual(readingCounts([passage, { id: 'p2', questions: [{ id: 'z' }] }], { p2: { answers: { z: true } } }), { done: 1, total: 2 });
  assert.equal(voiceLang('bi'), 'en');
  assert.equal(voiceLang('bm'), 'ms');
  assert.equal(wordCount('  satu dua   tiga '), 3);
});

test('store: a profile saved before reading existed keeps its day and streak and gains a reading bucket', () => {
  const st = fakeStorage();
  // exactly what v0.1 wrote: schema 1, no `reading` key anywhere
  st.setItem(KEY, JSON.stringify({
    schema: 1,
    activeId: 'p_old',
    profiles: [{ id: 'p_old', name: 'Adam', avatar: '🦊', year: 1, createdAt: 1, settings: { dailySize: 10 } }],
    data: {
      p_old: {
        items: { 't1-bm-0001': { box: 2, seen: 3, wrong: 0, due: '2027-01-06', lastSeen: '2027-01-04' } },
        days: { '2027-01-04': { ids: ['t1-bm-0001'], answers: { 't1-bm-0001': true }, done: true, sticker: '🌟' } },
        streak: { count: 4, best: 4, lastDone: '2027-01-04' },
        stickers: ['🌟'],
      },
    },
  }));
  const state = load(st);
  assert.equal(state.schema, 1, 'no schema bump');
  const d = profileData(state, 'p_old');
  assert.deepEqual(d.reading, {});
  assert.equal(d.streak.count, 4, 'streak survives');
  assert.equal(d.days['2027-01-04'].done, true, 'the finished day survives');
  assert.equal(Object.keys(d.items).length, 1);
  d.reading['baca-bm-01'] = recordReading(undefined, 'baca-bm-01-q1', true, '2027-01-05', 3);
  assert.equal(save(state, st), true);
  const again = profileData(load(st), 'p_old');
  assert.equal(again.reading['baca-bm-01'].answers['baca-bm-01-q1'], true);
  assert.equal(again.streak.count, 4);
  assert.equal(again.days['2027-01-04'].sticker, '🌟');
});

test('store: profileData drops a tampered reading record instead of throwing', () => {
  const state = emptyState();
  const p = createProfile(state, { name: 'A' });
  state.data[p.id].reading = {
    'baca-bm-01': { answers: { 'baca-bm-01-q1': true, 'baca-bm-01-q2': 'yes', 'baca-bm-01-q3': false }, done: false },
    'baca-bm-02': 'garbage',
    'baca-bm-03': { answers: 'nope' },
  };
  const d = profileData(state, p.id);
  assert.deepEqual(Object.keys(d.reading), ['baca-bm-01']);
  assert.deepEqual(Object.keys(d.reading['baca-bm-01'].answers), ['baca-bm-01-q1', 'baca-bm-01-q3']);
});

test('reading passages: shape, reading-standard codes and new words hold for both files', () => {
  const minimum = { bm: 10, bi: 8 };
  for (const s of ['bm', 'bi']) {
    const topics = JSON.parse(readFileSync(join(root, 'data', 'curriculum', `t1-${s}.json`), 'utf8'));
    const codes = new Set();
    for (const t of topics.themes) for (const st of t.subthemes) for (const c of st.standards) codes.add(c.code);
    const readingCodes = [...codes].filter((c) => c.startsWith('3.'));

    const bank = JSON.parse(readFileSync(join(root, 'data', 'reading', `t1-${s}.json`), 'utf8'));
    assert.equal(bank.year, 1);
    assert.equal(bank.subject, s);
    assert.ok(bank.passages.length >= minimum[s], `${s}: expected at least ${minimum[s]} passages, got ${bank.passages.length}`);

    const ids = new Set();
    const texts = new Set();
    const used = new Set();
    const levels = new Set();
    let typeQs = 0;
    for (const p of bank.passages) {
      assert.match(p.id, new RegExp(`^baca-${s}-\\d{2}$`), `${p.id} id`);
      assert.ok(!ids.has(p.id), `duplicate passage id ${p.id}`);
      ids.add(p.id);
      levels.add(p.level);
      assert.equal(p.questions.length, 3, `${p.id}: exactly 3 questions`);
      const n = wordCount(p.text);
      const caps = { 1: 60, 2: 75, 3: 85 };
      assert.ok(n >= 25 && n <= (caps[p.level] ?? 85), `${p.id}: ${n} words at level ${p.level}`);
      assert.ok(!/\n/.test(p.text), `${p.id}: one paragraph`);
      assert.ok(!texts.has(p.text), `${p.id}: duplicate text`);
      texts.add(p.text);
      assert.ok(!/\b(adam|aina)\b/i.test(p.text), `${p.id}: uses the child's name`);

      assert.ok(p.words.length >= 2 && p.words.length <= 4, `${p.id}: 2-4 new words`);
      for (const w of p.words) {
        assert.ok(p.text.toLowerCase().includes(w.word.toLowerCase()), `${p.id}: "${w.word}" is not in the text`);
        assert.ok(w.meaning.length >= 5 && w.meaning.length <= 90, `${p.id}: meaning length of "${w.word}"`);
      }

      p.questions.forEach((q, i) => {
        assert.equal(q.id, `${p.id}-q${i + 1}`, `${p.id} question id order`);
        assert.ok(codes.has(q.code), `${q.id}: code ${q.code} not in the topic map`);
        assert.ok(q.code.startsWith('3.'), `${q.id}: code ${q.code} is not a reading standard`);
        assert.ok(readingCodes.includes(q.code));
        used.add(q.code);
        assert.ok(q.explain && q.explain.length >= 5, `${q.id}: explain missing`);
        assert.ok(!/\b(adam|aina)\b/i.test(q.prompt + ' ' + q.explain), `${q.id}: uses the child's name`);
        if (q.type === 'mcq') {
          assert.ok(Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.length <= 4, `${q.id}: choices`);
          assert.ok(q.choices.includes(q.answer), `${q.id}: answer must be one of the choices`);
          assert.equal(new Set(q.choices.map((c) => c.toLowerCase())).size, q.choices.length, `${q.id}: duplicate choices`);
        } else {
          assert.equal(q.type, 'type', `${q.id}: type must be mcq or type`);
          assert.ok(typeof q.answer === 'string' && q.answer.length > 0, `${q.id}: answer`);
          assert.equal(q.choices, undefined, `${q.id}: type question must not carry choices`);
          typeQs++;
        }
      });
    }
    assert.deepEqual([...levels].sort(), [1, 2, 3], `${s}: every level 1-3 appears`);
    assert.deepEqual(readingCodes.filter((c) => !used.has(c)), [], `${s}: reading standards with no question`);
    assert.ok(typeQs >= 2, `${s}: expected at least 2 type questions, got ${typeQs}`);
  }
});

test('every authored item is reachable: ids unique, codes exist in the topic map', () => {
  const subjects = ['bm', 'math', 'bi', 'adm'];
  const seenIds = new Set();
  let total = 0;
  for (const s of subjects) {
    const topicsPath = join(root, 'data', 'curriculum', `t1-${s}.json`);
    const itemsPath = join(root, 'data', 'items', `t1-${s}.json`);
    const topics = JSON.parse(readFileSync(topicsPath, 'utf8'));
    const codes = new Set();
    for (const t of topics.themes) for (const st of t.subthemes) for (const c of st.standards) codes.add(c.code);
    const bank = JSON.parse(readFileSync(itemsPath, 'utf8'));
    assert.equal(bank.subject, s);
    assert.ok(bank.items.length >= 40, `${s}: expected a bank, got ${bank.items.length}`);
    for (const it of bank.items) {
      assert.ok(!seenIds.has(it.id), `duplicate id ${it.id}`);
      seenIds.add(it.id);
      assert.ok(codes.has(it.code), `${it.id}: code ${it.code} not in t1-${s}.json`);
      total++;
    }
  }
  assert.ok(total >= 200, `pool too thin for a daily random set: ${total}`);
});

// Content depth: the daily set runs through the pool, so every standard that has a
// learning standard text must carry at least 3 items. The three English standards the
// BPK document prints as "No Learning Standard." are skipped — there is nothing to test.
test('every Tahun 1 standard with a learning standard carries at least 3 items', () => {
  const subjects = ['bm', 'math', 'bi', 'adm'];
  const thin = [];
  let standards = 0;
  for (const s of subjects) {
    const topics = JSON.parse(readFileSync(join(root, 'data', 'curriculum', `t1-${s}.json`), 'utf8'));
    const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
    const counts = {};
    for (const it of bank.items) counts[it.code] = (counts[it.code] || 0) + 1;
    for (const t of topics.themes) for (const st of t.subthemes) for (const c of st.standards) {
      if (/^No Learning Standard/i.test(c.text)) continue;
      standards++;
      const n = counts[c.code] || 0;
      if (n < 3) thin.push(`${s} ${c.code} (${n})`);
    }
  }
  assert.equal(standards, 163, `expected 163 taught standards, got ${standards}`);
  assert.deepEqual(thin, [], `standards with fewer than 3 items: ${thin.join(', ')}`);
});

// ---------------------------------------------------------------- parent progress

test('progress: subjects, standards and the 7-day window come from day answers + item records', () => {
  const items = [
    { id: 't1-bm-0001', subject: 'bm', code: '4.1.2' },
    { id: 't1-bm-0002', subject: 'bm', code: '4.1.2' },
    { id: 't1-bm-0003', subject: 'bm', code: '4.1.2' },
    { id: 't1-bm-0004', subject: 'bm', code: '3.1.1' },
    { id: 't1-bm-0005', subject: 'bm', code: '2.1.1' },
    { id: 't1-math-0001', subject: 'math', code: '1.1.1' },
  ];
  const rec = () => ({ box: 1, seen: 1, wrong: 0, due: '2027-01-05', lastSeen: '2027-01-01' });
  const data = {
    items: {
      't1-bm-0001': rec(), 't1-bm-0002': rec(), 't1-bm-0004': rec(), 't1-bm-0005': rec(), 't1-math-0001': rec(),
    },
    days: {
      '2026-12-20': { ids: ['t1-bm-0001'], answers: { 't1-bm-0001': true }, done: true, sticker: '🐣' },   // outside the window
      '2027-01-01': { ids: ['t1-bm-0001', 't1-bm-0005'], answers: { 't1-bm-0001': false, 't1-bm-0005': false }, done: true, sticker: '🌟' },
      '2027-01-02': { ids: ['t1-bm-0002', 't1-bm-0004'], answers: { 't1-bm-0002': false, 't1-bm-0004': true }, done: true, sticker: '🍎' },
      '2027-01-04': { ids: ['t1-bm-0003', 't1-math-0001'], answers: { 't1-bm-0003': false, 't1-math-0001': true }, done: false, sticker: null },
    },
  };
  const p = buildProgress({ items, data, today: '2027-01-04' });

  assert.deepEqual(p.window, {
    from: '2026-12-29', to: '2027-01-04', days: WINDOW_DAYS,
    daysCompleted: 2, playedDays: 3, questions: 6, stickers: 2,
  }, 'the 2026-12-20 day is outside the 7-day window');

  const bm = p.subjects.find((s) => s.id === 'bm');
  const math = p.subjects.find((s) => s.id === 'math');
  // accuracy is lifetime (the 2026-12-20 first attempt still counts); the window is 7 days
  assert.deepEqual(bm, { id: 'bm', pool: 5, seen: 4, attempts: 6, correct: 2, accuracy: 2 / 6 });
  assert.deepEqual(math, { id: 'math', pool: 1, seen: 1, attempts: 1, correct: 1, accuracy: 1 });
  assert.equal(p.subjects.find((s) => s.id === 'bi').accuracy, null, 'no attempts → null, not 0%');

  assert.deepEqual(p.standards.map((s) => [s.subject, s.code]), [
    ['bm', '2.1.1'], ['bm', '3.1.1'], ['bm', '4.1.2'], ['math', '1.1.1'],
  ]);
  const s412 = p.standards.find((s) => s.code === '4.1.2');
  assert.deepEqual({ seen: s412.seen, attempts: s412.attempts, correct: s412.correct, lastSeen: s412.lastSeen },
    { seen: 2, attempts: 4, correct: 1, lastSeen: '2027-01-04' });

  // only 4.1.2 has MIN_ATTEMPTS first attempts with a miss — a single miss (2.1.1) must not top the list
  assert.deepEqual(p.weakest.map((s) => s.code), ['4.1.2']);
  assert.ok(MIN_ATTEMPTS >= 2, 'a single miss is never enough to be listed');
});

test('progress: weakest first, a retry never counts twice, junk records are ignored', () => {
  const items = [
    { id: 'a1', subject: 'bm', code: '4.1.2' }, { id: 'a2', subject: 'bm', code: '4.1.2' }, { id: 'a3', subject: 'bm', code: '4.1.2' },
    { id: 'b1', subject: 'bm', code: '3.1.1' }, { id: 'b2', subject: 'bm', code: '3.1.1' }, { id: 'b3', subject: 'bm', code: '3.1.1' },
    { id: 'c1', subject: 'math', code: '1.1.1' },
  ];
  const data = {
    items: {},
    days: {
      '2027-01-04': { ids: ['a1', 'a2', 'a3', 'b1', 'b2', 'c1'], answers: { a1: false, a2: true, a3: false, b1: true, b2: true, c1: false } },
      '2027-01-03': { ids: ['a1', 'b3'], answers: { a1: true, b3: true } },
    },
  };
  const p = buildProgress({ items, data, today: '2027-01-04' });
  const s412 = p.standards.find((s) => s.code === '4.1.2');
  assert.deepEqual([s412.attempts, s412.correct], [4, 2], 'a1 answered on two days = two first attempts, one per day');
  assert.deepEqual(p.weakest.map((s) => [s.code, s.attempts, s.correct]), [['4.1.2', 4, 2]]);

  // a day record is the only source of attempts: unknown ids and non-boolean answers count for nothing
  const junk = buildProgress({
    items,
    data: { items: {}, days: { '2027-01-04': { ids: [], answers: { 't1-bm-9999': false, a1: 'yes', a2: false } } } },
    today: '2027-01-04',
  });
  assert.equal(junk.subjects.find((s) => s.id === 'bm').attempts, 1);
  assert.equal(junk.standards.find((s) => s.code === '4.1.2').attempts, 1, 'a1 \"yes\" is not an attempt');

  // the list is capped
  const many = [];
  const days = {};
  for (let k = 0; k < 10; k++) {
    many.push({ id: `m${k}`, subject: 'bm', code: `9.${k}.1` });
    days[`2027-01-0${k % 9 + 1}`] = { ids: [], answers: {} };
  }
  for (let k = 0; k < 10; k++) {
    for (let d = 1; d <= 3; d++) days[`2027-01-0${d}`].answers[`m${k}`] = k < 4;   // 4 perfect, 6 weak
  }
  const capped = buildProgress({ items: many, data: { items: {}, days }, today: '2027-01-04' });
  assert.equal(capped.weakest.length, REPEAT_LIMIT);
  assert.ok(capped.weakest.every((s) => s.attempts >= MIN_ATTEMPTS));
});

test('progress: compareCode sorts dotted codes numerically and shortDate reads BM months', () => {
  assert.equal(compareCode('4.1.2', '4.1.10') < 0, true);
  assert.equal(compareCode('4.2.1', '4.1.9') > 0, true);
  assert.equal(compareCode('1.1.1', '1.1.1'), 0);
  assert.equal(shortDate('2026-12-22'), '22 Dis');
  assert.equal(shortDate('2027-01-05'), '5 Jan');
  assert.equal(shortDate('nope'), '');
  assert.equal(shortDate(null), '');
});

// ---------------------------------------------------------------- content review (flags + export)

const REVIEW_ITEMS = [
  { id: 't1-bm-0001', subject: 'bm', code: '4.1.2', type: 'trace', prompt: "Surih huruf 'd'.", answer: 'd', explain: "Huruf 'd' ada garis tinggi di kanan." },
  { id: 't1-bm-0002', subject: 'bm', code: '3.1.1', type: 'mcq', prompt: 'Pilih perkataan yang betul.', choices: ['Bola', 'Bela', 'Bula'], answer: 'Bola', explain: '' },
  { id: 't1-math-0001', subject: 'math', code: '1.1.1', type: 'type', prompt: '3 + 4 = ?', answer: '7', explain: '3 dan 4 jadi 7.' },
  { id: 't1-bi-0001', subject: 'bi', code: '3.1.1', type: 'listen', prompt: 'Listen and choose.', speak: 'cat', choices: ['cat', 'dog'], answer: 'cat', explain: 'The word is cat.' },
  { id: 't1-adm-0001', subject: 'adm', code: '2.1.1', type: 'mcq', prompt: 'Bahagian tumbuhan yang menyerap air?', choices: ['Akar', 'Daun'], answer: 'Akar', explain: 'Akar menyerap air.' },
];
const STD_TEXT = { 'bm:4.1.2': 'Membentuk dan menekap abjad', 'bm:3.1.1': 'Membaca perkataan' };

test('review: toggleFlag sets and clears without mutating the input, and needs a real date', () => {
  const empty = {};
  const a = toggleFlag(empty, 't1-bm-0001', '2026-12-22');
  assert.deepEqual(empty, {}, 'the input object is untouched');
  assert.deepEqual(a, { flags: { 't1-bm-0001': '2026-12-22' }, flagged: true });
  assert.equal(isFlagged(a.flags, 't1-bm-0001'), true);
  assert.equal(isFlagged(a.flags, 't1-bm-0002'), false);
  const b = toggleFlag(a.flags, 't1-bm-0001', '2026-12-23');
  assert.deepEqual(b, { flags: {}, flagged: false }, 'clearing needs no date check');
  assert.deepEqual(a.flags, { 't1-bm-0001': '2026-12-22' }, 'the previous flags object is untouched');
  assert.throws(() => toggleFlag({}, 't1-bm-0001', '22/12/2026'), /date/);
  assert.throws(() => toggleFlag({}, 't1-bm-0001', ''), /date/);
  assert.throws(() => toggleFlag({}, '', '2026-12-22'), /id/);
  assert.equal(SUBJECT_LABELS.bm, 'Bahasa Melayu');
  assert.equal(TYPE_LABELS.trace, 'Surih');
});

test('review: flaggedEntries lists flags in bank order with code, wording, answer and explain', () => {
  // flag order is deliberately the reverse of bank order; one id no longer exists in the banks
  const flags = { 't1-adm-0001': '2026-12-22', 't1-gone-9999': '2026-12-22', 't1-bm-0001': '2026-12-21' };
  const entries = flaggedEntries({ items: REVIEW_ITEMS, flags, standardText: STD_TEXT });
  assert.deepEqual(entries.map((e) => e.id), ['t1-bm-0001', 't1-adm-0001'], 'subject order, stale flag skipped');
  const bm = entries[0];
  assert.equal(bm.subjectName, 'Bahasa Melayu');
  assert.equal(bm.code, '4.1.2');
  assert.equal(bm.standard, 'Membentuk dan menekap abjad');
  assert.equal(bm.type, 'trace');
  assert.equal(bm.typeLabel, 'Surih');
  assert.equal(bm.prompt, "Surih huruf 'd'.");
  assert.equal(bm.answer, 'd');
  assert.equal(bm.explain, "Huruf 'd' ada garis tinggi di kanan.");
  assert.deepEqual(bm.choices, [], 'a trace item has no choices');
  assert.equal(bm.flaggedOn, '2026-12-21');
  assert.deepEqual(entries[1].choices, ['Akar', 'Daun']);
  assert.equal(entries[1].standard, '', 'no wording for a code the map does not have');
  assert.deepEqual(flaggedEntries({ items: REVIEW_ITEMS, flags: {} }), [], 'nothing flagged → empty list');
});

test('review: the browse filter picks a subject and matches code, answer or standard wording', () => {
  const ids = (opts) => reviewItems({ items: REVIEW_ITEMS, ...opts }).map((i) => i.id);
  assert.deepEqual(ids({ subject: 'bm' }), ['t1-bm-0001', 't1-bm-0002']);
  assert.deepEqual(ids({ subject: 'bm', query: '4.1.2' }), ['t1-bm-0001'], 'code match');
  assert.deepEqual(ids({ subject: 'bm', query: 'BOLA' }), ['t1-bm-0002'], 'answer match, case-insensitive');
  assert.deepEqual(ids({ subject: 'bm', query: 'membaca perkataan', standardText: STD_TEXT }), ['t1-bm-0002'], 'standard wording match');
  assert.deepEqual(ids({ subject: 'bm', query: 'zzzz' }), [], 'no match → empty');
  assert.deepEqual(ids({ subject: 'adm', query: '  akar ' }), ['t1-adm-0001'], 'query is trimmed');
  assert.equal(ids({}).length, REVIEW_ITEMS.length, 'no subject → the whole pool');
});

test('review: export text and JSON carry every flagged item and round-trip', () => {
  const flags = { 't1-bm-0001': '2026-12-22', 't1-math-0001': '2026-12-22' };
  const entries = flaggedEntries({ items: REVIEW_ITEMS, flags, standardText: STD_TEXT });

  const json = JSON.parse(exportJson(entries, { today: '2026-12-22' }));
  assert.equal(json.app, 'jom-belajar');
  assert.equal(json.kind, EXPORT_KIND);
  assert.equal(json.version, EXPORT_VERSION);
  assert.equal(json.generated, '2026-12-22');
  assert.equal(json.count, entries.length);
  assert.deepEqual(json.items.map((i) => [i.id, i.subject, i.code, i.type, i.answer]), [
    ['t1-bm-0001', 'bm', '4.1.2', 'trace', 'd'],
    ['t1-math-0001', 'math', '1.1.1', 'type', '7'],
  ]);
  assert.equal(json.items[0].standard, 'Membentuk dan menekap abjad');
  assert.equal(json.items[0].flaggedOn, '2026-12-22');
  assert.equal('choices' in json.items[1], false, 'no empty choices array on a typed item');
  assert.equal(exportJson([], { today: 'bad' }).includes('"generated": null'), true, 'a bad date is dropped, not invented');

  const text = exportText(entries, { today: '2026-12-22' });
  assert.match(text, /Jom Belajar — soalan perlu disemak/);
  assert.match(text, /Dijana: 2026-12-22 · 2 soalan/);
  assert.match(text, /1\. t1-bm-0001 · Bahasa Melayu · 4\.1\.2/);
  assert.match(text, /Standard: Membentuk dan menekap abjad/);
  assert.match(text, /Jenis   : Surih/);
  assert.match(text, /Soalan  : Surih huruf 'd'\./);
  assert.match(text, /Jawapan : d/);
  assert.match(text, /Huraian : Huruf 'd' ada garis tinggi di kanan\./);
  assert.match(text, /Ditanda : 2026-12-22/);
  assert.match(text, /2\. t1-math-0001 · Matematik · 1\.1\.1/);
  assert.ok(text.endsWith('\n'));

  const mcq = flaggedEntries({ items: REVIEW_ITEMS, flags: { 't1-bi-0001': '2026-12-22' }, standardText: STD_TEXT });
  assert.match(exportText(mcq, { today: '2026-12-22' }), /Pilihan : cat \| dog/, 'choices are listed for a listen item');
});

test('store: review flags are additive (no schema bump), repaired on load, and survive a profile delete', () => {
  const st = fakeStorage();
  // exactly what v0.3 wrote: schema 1, no `review` key anywhere
  st.setItem(KEY, JSON.stringify({
    schema: 1,
    activeId: 'p_old',
    profiles: [{ id: 'p_old', name: 'Adam', avatar: '🦊', year: 1, createdAt: 1, settings: { dailySize: 10 } }],
    data: {
      p_old: {
        items: { 't1-bm-0001': { box: 2, seen: 3, wrong: 0, due: '2027-01-06', lastSeen: '2027-01-04' } },
        days: { '2026-12-22': { ids: ['t1-bm-0001'], answers: { 't1-bm-0001': true }, done: true, sticker: '🌟' } },
        streak: { count: 3, best: 3, lastDone: '2026-12-22' },
        stickers: ['🌟'],
      },
    },
  }));
  const state = load(st);
  assert.equal(state.schema, 1, 'no schema bump');
  assert.deepEqual(reviewFlags(state), {}, 'an older record gains an empty flags bucket');
  state.review.flags = toggleFlag(reviewFlags(state), 't1-bm-0001', '2026-12-22').flags;
  assert.equal(save(state, st), true);
  const again = load(st);
  assert.deepEqual(reviewFlags(again), { 't1-bm-0001': '2026-12-22' }, 'the flag round-trips through storage');
  assert.equal(profileData(again, 'p_old').streak.count, 3, 'streak survives');
  assert.equal(profileData(again, 'p_old').days['2026-12-22'].done, true, 'the finished day survives');
  deleteProfile(again, 'p_old');
  assert.deepEqual(reviewFlags(again), { 't1-bm-0001': '2026-12-22' }, 'a flag is about the content, not the child');

  // tampered values are dropped, never thrown on
  const bad = JSON.parse(st.getItem(KEY));
  bad.review = { flags: { ok: '2026-12-22', bad1: 'yesterday', bad2: 5, bad3: null, '': '2026-12-22' } };
  st.setItem(KEY, JSON.stringify(bad));
  assert.deepEqual(reviewFlags(load(st)), { ok: '2026-12-22' });
  const broken = JSON.parse(st.getItem(KEY));
  broken.review = 'nope';
  st.setItem(KEY, JSON.stringify(broken));
  assert.deepEqual(reviewFlags(load(st)), {}, 'a non-object review bucket is replaced, not fatal');
});

// ---------------------------------------------------------------- trace guidance + thresholds

// A synthetic glyph raster: `inside(x,y)` is the ink. Same fields buildGlyphMask returns.
function syntheticMask(size, inside) {
  const mask = new Uint8Array(size * size);
  let ink = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (inside(x, y)) { mask[y * size + x] = 1; ink++; }
  }
  const dilated = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let dy = -TOL; dy <= TOL && !hit; dy++) {
        for (let dx = -TOL; dx <= TOL; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size && mask[yy * size + xx]) { hit = 1; break; }
        }
      }
      dilated[y * size + x] = hit;
    }
  }
  let start = [size / 2, size / 2];
  scan: for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (mask[y * size + x]) { start = [x, y]; break scan; }
  }
  return { glyph: 'test', size, mask, dilated, ink, start };
}

test('trace: every trace glyph in the banks has a stroke plan, and every plan is used', () => {
  const glyphs = new Set();
  for (const s of ['bm', 'math', 'bi', 'adm']) {
    const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
    for (const it of bank.items) if (it.type === 'trace') glyphs.add(String(it.answer));
  }
  assert.ok(glyphs.size >= 40, `expected the banks' trace glyphs, got ${glyphs.size}`);
  assert.deepEqual(Object.keys(STROKE_PLANS).sort(), [...glyphs].sort(),
    'js/strokes.js must cover exactly the glyphs the trace items use — add a plan with a new item');
  for (const [g, plan] of Object.entries(STROKE_PLANS)) {
    assert.ok(Array.isArray(plan) && plan.length >= 1, `${g}: needs at least one stroke`);
    assert.ok(plan.length <= 6, `${g}: ${plan.length} strokes is more than a child can follow`);
    plan.forEach((stroke, si) => {
      assert.ok(Array.isArray(stroke) && stroke.length >= 2, `${g} stroke ${si + 1}: needs a start and an end`);
      for (const [x, y] of stroke) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y), `${g} stroke ${si + 1}: waypoint is not a pair of numbers`);
        assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, `${g} stroke ${si + 1}: waypoint ${x},${y} is outside the ink box`);
      }
    });
  }
});

test('trace: a plan resolves onto the ink and runs the way it was written', () => {
  // a plain bar: one stroke, down the middle
  const bar = syntheticMask(MASK, (x, y) => x >= 80 && x <= 90 && y >= 20 && y <= 180);
  const r1 = strokePaths(bar, [[[0.5, 0.06], [0.5, 0.5], [0.5, 0.94]]]);
  assert.equal(r1.misses, 0, 'every waypoint of a good plan lands on ink');
  assert.equal(r1.paths.length, 1);
  const path = r1.paths[0];
  assert.ok(path && path.length >= 5, `bar path length ${path && path.length}`);
  for (const [x, y] of path) assert.ok(bar.mask[y * MASK + x] === 1, `bar point ${x},${y} is off the ink`);
  for (const [x] of path) assert.ok(x > 80 && x < 90, `bar point hugs the edge of the stroke (x=${x})`);
  assert.ok(path[0][1] < path[path.length - 1][1], 'the guide runs downwards, as the plan says');
  // the guide path is itself a valid trace under the unchanged thresholds
  const s1 = scorePoints(bar, path);
  assert.ok(s1.pass && s1.coverage >= 0.6, `a trace along the guide must pass: ${JSON.stringify(s1)}`);
});

test('trace: a closed plan goes round a ring without cutting across the counter', () => {
  const ring = syntheticMask(MASK, (x, y) => {
    const r = Math.hypot(x - 100, y - 100);
    return r >= 70 && r <= 84;
  });
  const plan = [[[0.5, 0.02], [0.08, 0.2], [0.02, 0.5], [0.08, 0.8], [0.5, 0.98], [0.92, 0.8], [0.98, 0.5], [0.92, 0.2], [0.5, 0.02]]];
  const res = strokePaths(ring, plan);
  assert.equal(res.misses, 0, 'no waypoint of a ring plan should miss the ring');
  const path = res.paths[0];
  assert.ok(path && path.length >= 20, `ring path length ${path && path.length}`);
  for (const [x, y] of path) {
    const r = Math.hypot(x - 100, y - 100);
    assert.ok(r >= 70 && r <= 84, `ring point ${x},${y} left the band (r=${r.toFixed(1)})`);
  }
  const quads = new Set(path.map(([x, y]) => `${x >= 100 ? 'r' : 'l'}${y >= 100 ? 'd' : 'u'}`));
  assert.equal(quads.size, 4, `the loop covers all four sides (got ${[...quads].join(',')})`);
  const sc = scorePoints(ring, path);
  assert.ok(sc.pass && sc.coverage >= 0.9, `a trace along the guide loop must pass: ${JSON.stringify(sc)}`);
});

test('trace: a multi-stroke plan keeps each stroke on its own part of the glyph', () => {
  const h = syntheticMask(MASK, (x, y) => (x >= 60 && x <= 72 && y >= 20 && y <= 180)
    || (x >= 128 && x <= 140 && y >= 20 && y <= 180)
    || (x >= 60 && x <= 140 && y >= 94 && y <= 106));
  const plan = [
    [[0.07, 0.05], [0.07, 0.5], [0.07, 0.95]],   // left stem
    [[0.93, 0.05], [0.93, 0.5], [0.93, 0.95]],   // right stem
    [[0.07, 0.5], [0.5, 0.5], [0.93, 0.5]],      // crossbar
  ];
  const res = strokePaths(h, plan);
  assert.equal(res.misses, 0);
  assert.equal(res.paths.length, 3);
  const [l, r, c] = res.paths;
  for (const p of res.paths.flat()) assert.ok(h.mask[p[1] * MASK + p[0]] === 1, `H point ${p} is off the ink`);
  for (const [x] of l) assert.ok(x >= 60 && x <= 72, `the left stem wandered to x=${x}`);
  for (const [x] of r) assert.ok(x >= 128 && x <= 140, `the right stem wandered to x=${x}`);
  for (const [, y] of c) assert.ok(y >= 94 && y <= 106, `the crossbar left the bar (y=${y})`);
  assert.ok(l[0][1] < l[l.length - 1][1], 'the left stem runs downwards');
  assert.ok(c[0][0] < c[c.length - 1][0], 'the crossbar runs left to right');
  const sc = scorePoints(h, res.paths.flat());
  assert.ok(sc.pass && sc.coverage >= 0.9, `the three strokes together are a valid trace: ${JSON.stringify(sc)}`);
});

test('trace: a waypoint that misses the ink is reported, not silently guessed', () => {
  const bar = syntheticMask(MASK, (x, y) => x >= 80 && x <= 90 && y >= 20 && y <= 180);
  const res = strokePaths(bar, [[[0.5, 0.1], [8, 0.5], [0.5, 0.9]]]);
  assert.equal(res.misses, 1, 'the waypoint far off the bar must count as a miss');
  assert.equal(strokePaths(bar, undefined).paths.length, 0, 'no plan → no guidance, no throw');
  assert.equal(strokePaths(null, [[[0, 0], [1, 1]]]).paths.length, 0, 'no mask → no guidance, no throw');
  const empty = syntheticMask(MASK, () => false);
  assert.equal(strokePaths(empty, [[[0.5, 0], [0.5, 1]]]).paths.length, 0, 'an empty mask has no ink box to map into');
});

test('trace: thresholds unchanged — scribble, line and a wrong-glyph circle fail; a circle on a ring passes', () => {
  const bar = syntheticMask(MASK, (x, y) => x >= 80 && x <= 90 && y >= 20 && y <= 180);
  const corner = Array.from({ length: 30 }, (_, i) => [8, 8 + i * 0.5]);
  const line = Array.from({ length: 40 }, (_, i) => [10 + i * 5, 100]);
  const ring = Array.from({ length: 48 }, (_, i) => [100 + 45 * Math.cos((i / 47) * Math.PI * 2), 100 + 45 * Math.sin((i / 47) * Math.PI * 2)]);

  const s1 = scorePoints(bar, corner);
  const s2 = scorePoints(bar, line);
  const s3 = scorePoints(bar, ring);
  assert.equal(s1.pass, false, `corner scribble passes: ${JSON.stringify(s1)}`);
  assert.equal(s2.pass, false, `straight line through the glyph passes: ${JSON.stringify(s2)}`);
  assert.equal(s3.pass, false, `circle on a bar glyph passes: ${JSON.stringify(s3)}`);

  const circle = syntheticMask(MASK, (x, y) => {
    const r = Math.hypot(x - 100, y - 100);
    return r >= 41 && r <= 49;
  });
  const s4 = scorePoints(circle, ring.map(([x, y]) => [100 + (x - 100) * 0.93, 100 + (y - 100) * 0.93]));
  assert.equal(s4.pass, true, `a circle traced on a ring glyph must pass: ${JSON.stringify(s4)}`);
  assert.equal(scorePoints(circle, line).pass, false, 'a straight line across a ring glyph fails');
});

test('PWA: sw.js cache name matches package.json, precache is complete, manifest icons are real PNGs', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  assert.equal((sw.match(/const CACHE = '([^']+)'/) || [])[1], `jom-belajar-v${pkg.version}`,
    'sw.js CACHE and package.json version must be bumped together');

  const assets = [...((sw.match(/const ASSETS = \[([\s\S]*?)\];/) || [])[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(assets.length >= 25, `expected the full precache list, got ${assets.length}`);
  for (const a of assets) assert.ok(existsSync(join(root, a)), `sw.js precaches a file that does not exist: ${a}`);
  assert.equal(new Set(assets).size, assets.length, 'no duplicate entries in ASSETS');
  for (const need of ['./', './index.html', './css/app.css', './manifest.webmanifest', './js/app.js',
    './data/items/t1-bm.json', './data/reading/t1-bi.json', './icons/apple-touch-icon.png']) {
    assert.ok(assets.includes(need), `sw.js must precache ${need}`);
  }

  // every same-origin asset the shell loads must be in the precache, or it breaks offline
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const headRefs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(headRefs.length >= 5, `index.html references: ${headRefs.join(', ')}`);
  for (const ref of headRefs) assert.ok(assets.includes(ref), `index.html loads ${ref} but sw.js does not precache it`);

  const man = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  for (const k of ['name', 'short_name', 'start_url']) assert.ok(man[k], `manifest.${k} missing`);
  assert.equal(man.display, 'standalone');
  assert.equal(man.lang, 'ms');
  assert.ok(man.theme_color && man.background_color, 'manifest theme/background colours');
  const pngDim = (file) => {
    const b = readFileSync(join(root, file));
    assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  const iconFor = (sizes, purpose) => (man.icons || []).find(
    (i) => i.sizes === sizes && String(i.purpose || '').split(/\s+/).includes(purpose));
  for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const ic = iconFor(sizes, purpose);
    assert.ok(ic, `manifest missing a ${sizes} ${purpose} icon`);
    assert.deepEqual(pngDim(ic.src), sizes.split('x').map(Number), `${ic.src} must be ${sizes}`);
    assert.ok(assets.includes(ic.src), `${ic.src} is not precached by sw.js`);
  }
  for (const ic of man.icons) assert.ok(existsSync(join(root, ic.src)), `manifest names a missing icon: ${ic.src}`);

  // iOS ignores manifest icons: the apple-touch-icon link must point at a real 180×180 PNG
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/icons\/apple-touch-icon\.png" sizes="180x180">/);
  assert.deepEqual(pngDim('icons/apple-touch-icon.png'), [180, 180]);
  for (const meta of ['mobile-web-app-capable', 'apple-mobile-web-app-capable',
    'apple-mobile-web-app-status-bar-style', 'apple-mobile-web-app-title', 'theme-color']) {
    assert.ok(html.includes(`<meta name="${meta}"`), `index.html missing <meta name="${meta}">`);
  }
});
