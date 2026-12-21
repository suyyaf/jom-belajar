// Unit tests for the pure logic: node --test tests/unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  quotas, pickSet, applyAnswer, updateStreak, addDays, todayStr,
  INTERVALS, MAX_BOX, DEFAULT_WEIGHTS, STICKERS, nextSticker, mulberry32, shuffle,
} from '../js/scheduler.js';
import { emptyState, load, save, createProfile, deleteProfile, profileData, activeProfile, KEY } from '../js/store.js';
import {
  recordReading, sittingQueue, passageState, readingCounts, voiceLang, wordCount,
} from '../js/reading.js';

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
