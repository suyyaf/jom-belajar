// Pure scheduling logic — no DOM, no storage. Tested by tests/unit.mjs.

// Days until an item comes back, indexed by its new box (0 = got it wrong).
export const INTERVALS = [0, 1, 2, 4, 8];
export const MAX_BOX = 4;
export const DEFAULT_WEIGHTS = { bm: 3, math: 3, bi: 2, adm: 2 };
export const DEFAULT_SIZE = 10;

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
}

// Split a set size across subjects by weight; always sums to size.
export function quotas(size, weights = DEFAULT_WEIGHTS) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  if (!entries.length || size <= 0) return {};
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const raw = entries.map(([k, w]) => [k, (size * w) / total]);
  const out = {};
  let used = 0;
  for (const [k, v] of raw) { out[k] = Math.floor(v); used += out[k]; }
  const order = raw
    .map(([k, v], i) => [k, v - Math.floor(v), i])
    .sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  for (let i = 0; used < size; i++, used++) out[order[i % order.length][0]]++;
  return out;
}

function stateOf(progress, id) {
  return progress[id] || null;
}

// Box 0 means "got it wrong" — due the same day, so a miss can never be parked
// behind unseen items. Any record whose due date has arrived is due.
function isDue(progress, id, date) {
  const s = stateOf(progress, id);
  return !!(s && s.due && s.due <= date);
}

// Deterministic per (profileId, date): the same child on the same day gets the same set.
export function pickSet({ items, progress = {}, date, profileId = 'p', size = DEFAULT_SIZE, weights = DEFAULT_WEIGHTS }) {
  const rand = mulberry32(hashSeed(`${profileId}|${date}|${size}|${JSON.stringify(weights)}`));
  const quota = quotas(size, weights);

  const pool = new Map();
  for (const it of items) {
    if (!pool.has(it.subject)) pool.set(it.subject, []);
    pool.get(it.subject).push(it);
  }

  const chosen = [];
  const taken = new Set();

  for (const [subject, want] of Object.entries(quota)) {
    const all = pool.get(subject) || [];
    if (!all.length) continue;

    const due = all
      .filter((i) => isDue(progress, i.id, date))
      .map((i) => [progress[i.id].due, rand(), i])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))
      .map((x) => x[2]);
    const fresh = shuffle(all.filter((i) => !stateOf(progress, i.id)), rand);
    const later = shuffle(all.filter((i) => stateOf(progress, i.id) && !isDue(progress, i.id, date)), rand);

    // At least one due item whenever one is due, whatever the subject's quota:
    // a quota of 1-2 (BI/ADM at size 10, every subject at size 6) must still review,
    // or a missed item sits behind every unseen item in its subject.
    const reviewWant = due.length ? Math.min(due.length, Math.max(1, Math.floor(want * 0.4))) : 0;
    const picked = [];
    for (const i of due.slice(0, reviewWant)) picked.push(i);
    for (const i of fresh) { if (picked.length >= want) break; picked.push(i); }
    for (const i of later) { if (picked.length >= want) break; picked.push(i); }

    for (const i of picked) { chosen.push(i); taken.add(i.id); }
  }

  // Any subject short of its quota: fill from everything left, fresh first.
  if (chosen.length < size) {
    const rest = [];
    for (const all of pool.values()) for (const i of all) if (!taken.has(i.id)) rest.push(i);
    const freshRest = shuffle(rest.filter((i) => !stateOf(progress, i.id)), rand);
    const seenRest = shuffle(rest.filter((i) => stateOf(progress, i.id)), rand);
    for (const i of [...freshRest, ...seenRest]) {
      if (chosen.length >= size) break;
      chosen.push(i); taken.add(i.id);
    }
  }

  return shuffle(chosen, rand).map((i) => i.id).slice(0, size);
}

export function applyAnswer(progress, itemId, correct, date) {
  const cur = progress[itemId] || { box: 0, seen: 0, wrong: 0, due: null, lastSeen: null };
  const box = correct ? Math.min(cur.box + 1, MAX_BOX) : 0;
  const due = addDays(date, INTERVALS[box]);
  return {
    ...progress,
    [itemId]: {
      box,
      seen: (cur.seen || 0) + 1,
      wrong: (cur.wrong || 0) + (correct ? 0 : 1),
      due,
      lastSeen: date,
    },
  };
}

// A day counts once the daily set is finished. Same day twice does not double it.
export function updateStreak(streak, date) {
  const s = streak || { count: 0, best: 0, lastDone: null };
  if (s.lastDone === date) return { ...s };
  const count = s.lastDone === addDays(date, -1) ? (s.count || 0) + 1 : 1;
  return { count, best: Math.max(s.best || 0, count), lastDone: date };
}

export const STICKERS = [
  '🌟', '🐣', '🍎', '🚀', '🐠', '🌈', '🦋', '🍩', '🐼', '🎈',
  '🌻', '🦖', '🍉', '⭐', '🐢', '🎨', '🧩', '🐬', '🍭', '🦁',
  '🌙', '🚂', '🍓', '🐝', '🏆', '🧸', '🪁', '🐧', '🍊', '🦄',
];

export function nextSticker(owned, rand) {
  const rest = STICKERS.filter((s) => !owned.includes(s));
  const pool = rest.length ? rest : STICKERS;
  return pool[Math.floor(rand() * pool.length)];
}
