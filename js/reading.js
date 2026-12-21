// Reading mode ("Baca") — pure passage logic. No DOM, no storage, unit-tested.
//
// A passage record lives in profile data at `data.reading[passageId]`:
//   { answers: { questionId: true|false }, done: bool, lastRead: 'YYYY-MM-DD' }
// `answers` keeps the FIRST attempt per question — a retry never overwrites it,
// the same rule the daily set uses for `day.answers`.

export const READING_SUBJECTS = [
  { id: 'bm', name: 'Bahasa Melayu', heading: 'Bacaan Bahasa Melayu' },
  { id: 'bi', name: 'English', heading: 'English Reading' },
];

export function questionIds(passage) {
  return (passage?.questions || []).map((q) => q.id);
}

export function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

// TTS language for a reading subject: English passages are read with an English voice.
export function voiceLang(subject) {
  return subject === 'bi' ? 'en' : 'ms';
}

// Pure: returns a new record. The first answer to a question is kept forever;
// `done` flips true once every question of the passage has been answered once.
export function recordReading(prev, questionId, ok, date, total) {
  const cur = prev && typeof prev === 'object' ? prev : {};
  const answers = { ...(cur.answers || {}) };
  if (!(questionId in answers)) answers[questionId] = ok === true;
  const answered = Object.keys(answers).length;
  return { answers, done: answered >= total, lastRead: date };
}

// Where a sitting should start: the questions never answered yet, in order.
// A passage answered through and through restarts from the first question —
// every question again, but the stored first attempts stay untouched.
export function sittingQueue(passage, record) {
  const answers = (record && record.answers) || {};
  const all = questionIds(passage);
  const pending = all.filter((id) => !(id in answers));
  return pending.length ? pending : all;
}

// What the Baca list and the home tile show for one passage.
export function passageState(passage, record) {
  const answers = (record && record.answers) || {};
  const ids = questionIds(passage);
  const answered = ids.filter((id) => id in answers).length;
  const correct = ids.filter((id) => answers[id] === true).length;
  return { answered, correct, total: ids.length, done: answered >= ids.length };
}

export function readingCounts(passages, reading) {
  const list = passages || [];
  const records = reading || {};
  const done = list.filter((p) => passageState(p, records[p.id]).done).length;
  return { done, total: list.length };
}
