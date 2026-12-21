// Parent progress view — pure aggregation over what is already on the device.
// No DOM, no storage, no network. Unit-tested by tests/unit.mjs.
//
// Sources, nothing else:
//   data.days[date].answers   first attempts of that day's daily set. An item
//                             appears at most once per day (a retry never adds an
//                             entry), so a retry is never counted twice.
//   data.items[itemId]        the spaced-repetition record; its presence means the
//                             item has been answered at least once (seen).
// An item's subject and standard code come from the question banks.
import { addDays } from './scheduler.js';

export const SUBJECT_ORDER = ['bm', 'math', 'bi', 'adm'];
export const WINDOW_DAYS = 7;
// A standard needs this many first attempts before "Perlu ulang" may list it —
// one miss out of one attempt is noise, not a weak standard.
export const MIN_ATTEMPTS = 3;
export const REPEAT_LIMIT = 6;

const MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

// '2026-12-22' → '22 Dis' (empty string for anything else)
export function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  const mon = MONTHS[Number(m[2]) - 1];
  return mon ? `${Number(m[3])} ${mon}` : '';
}

// 4.1.2 sorts before 4.1.10 — dotted standard codes are numbers per segment.
export function compareCode(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? -1;
    const y = pb[i] ?? -1;
    if (x !== y) return x - y;
  }
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

function rate(correct, attempts) {
  return attempts > 0 ? correct / attempts : null;
}

// buildProgress({ items, data, today })
//   items: [{ id, subject, code, ... }] — the question-bank pool
//   data:  profile data ({ days, items, ... })
//   today: 'YYYY-MM-DD'
export function buildProgress({ items, data, today }) {
  const pool = Array.isArray(items) ? items : [];
  const days = (data && data.days) || {};
  const records = (data && data.items) || {};
  const byId = new Map(pool.map((it) => [it.id, it]));

  const subjects = SUBJECT_ORDER.map((id) => ({ id, pool: 0, seen: 0, attempts: 0, correct: 0 }));
  const subjectRank = Object.fromEntries(SUBJECT_ORDER.map((id, i) => [id, i]));
  const subjectById = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const stdByKey = new Map();

  for (const it of pool) {
    const sub = subjectById[it.subject];
    if (!sub) continue;
    sub.pool++;
    const seen = !!records[it.id];
    if (seen) sub.seen++;
    if (!it.code) continue;
    const key = `${it.subject}:${it.code}`;
    if (!stdByKey.has(key)) {
      stdByKey.set(key, {
        code: it.code, subject: it.subject, seen: 0, attempts: 0, correct: 0, lastSeen: null,
      });
    }
    if (seen) stdByKey.get(key).seen++;
  }

  for (const [date, day] of Object.entries(days)) {
    const answers = (day && day.answers) || {};
    for (const [itemId, ok] of Object.entries(answers)) {
      if (typeof ok !== 'boolean') continue;
      const it = byId.get(itemId);
      if (!it) continue;
      const sub = subjectById[it.subject];
      if (!sub) continue;
      sub.attempts++;
      if (ok) sub.correct++;
      const std = it.code ? stdByKey.get(`${it.subject}:${it.code}`) : null;
      if (std) {
        std.attempts++;
        if (ok) std.correct++;
        if (!std.lastSeen || date > std.lastSeen) std.lastSeen = date;
      }
    }
  }

  const standards = [...stdByKey.values()]
    .filter((s) => s.attempts > 0)
    .map((s) => ({ ...s, accuracy: rate(s.correct, s.attempts) }))
    .sort((a, b) => (subjectRank[a.subject] - subjectRank[b.subject]) || compareCode(a.code, b.code));

  const weakest = standards
    .filter((s) => s.attempts >= MIN_ATTEMPTS && s.correct < s.attempts)
    .slice()
    .sort((a, b) => (a.accuracy - b.accuracy) || (b.attempts - a.attempts) || compareCode(a.code, b.code))
    .slice(0, REPEAT_LIMIT);

  let daysCompleted = 0, playedDays = 0, questions = 0, stickers = 0;
  for (let k = 0; k < WINDOW_DAYS; k++) {
    const date = addDays(today, -k);
    const day = days[date];
    if (!day) continue;
    const n = Object.keys(day.answers || {}).length;
    questions += n;
    if (n > 0) playedDays++;
    if (day.done === true) daysCompleted++;
    if (day.sticker) stickers++;
  }

  return {
    subjects: subjects.map((s) => ({ ...s, accuracy: rate(s.correct, s.attempts) })),
    standards,
    weakest,
    window: { from: addDays(today, -(WINDOW_DAYS - 1)), to: today, days: WINDOW_DAYS, daysCompleted, playedDays, questions, stickers },
  };
}
