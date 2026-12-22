// Parent content review — flag a question for a human (teacher or parent to check)
// and build the list/export they can send. Pure: no DOM, no storage, no network.
// Unit-tested by tests/unit.mjs.
//
// Flags live on the device in the same localStorage record as the profiles
// (top-level `review.flags`, still `jom-belajar:v1`, schema 1): { itemId: 'YYYY-MM-DD' }.
// They are about the *content*, not about a child, so they are not inside a profile's
// data bucket — deleting a profile does not lose the review list.
import { SUBJECT_ORDER } from './progress.js';

// The single home of the subject display names (js/app.js builds SUBJECTS from these).
export const SUBJECT_LABELS = {
  bm: 'Bahasa Melayu',
  math: 'Matematik',
  bi: 'English',
  adm: 'Alam dan Manusia',
};

export const TYPE_LABELS = {
  mcq: 'Pilihan jawapan',
  listen: 'Dengar & pilih',
  type: 'Taip jawapan',
  trace: 'Surih',
};

export const FLAG_LABEL = 'Perlu disemak';
export const EXPORT_KIND = 'review-flags';
export const EXPORT_VERSION = 1;
export const EXPORT_FILE_PREFIX = 'jom-belajar-semak';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isFlagged(flags, id) {
  return !!flags && typeof flags[id] === 'string';
}

// Returns { flags, flagged }; the input object is never mutated.
// Flagging needs a 'YYYY-MM-DD' date (the day the parent marked it); clearing does not.
export function toggleFlag(flags, id, date) {
  if (typeof id !== 'string' || !id) throw new Error('toggleFlag: item id must be a non-empty string');
  const next = { ...(flags || {}) };
  if (typeof next[id] === 'string') {
    delete next[id];
    return { flags: next, flagged: false };
  }
  if (!DATE_RE.test(String(date || ''))) {
    throw new Error(`toggleFlag: date must be YYYY-MM-DD, got ${JSON.stringify(date)}`);
  }
  next[id] = String(date);
  return { flags: next, flagged: true };
}

// Standard wording for an item's code. `standardText` may be a Map (the app's
// state.standardText, keyed 'subject:code') or a plain object (tests).
export function stdFor(standardText, subject, code) {
  if (!code || !standardText) return '';
  const key = `${subject}:${code}`;
  const v = typeof standardText.get === 'function' ? standardText.get(key) : standardText[key];
  return typeof v === 'string' ? v : '';
}

// Browse filter: subject, then a case-insensitive substring over id, code, prompt,
// answer, explain and the standard wording. An empty query returns the whole subject.
export function reviewItems({ items, subject = null, query = '', standardText = null } = {}) {
  const pool = (Array.isArray(items) ? items : []).filter((it) => !subject || it.subject === subject);
  const q = String(query || '').trim().toLowerCase();
  if (!q) return pool.slice();
  return pool.filter((it) => {
    const hay = [it.id, it.code, it.prompt, it.answer, it.explain, stdFor(standardText, it.subject, it.code)]
      .filter((v) => v != null)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function entryOf(it, standardText, flaggedOn) {
  return {
    id: it.id,
    subject: it.subject,
    subjectName: SUBJECT_LABELS[it.subject] || it.subject,
    code: it.code || '',
    standard: stdFor(standardText, it.subject, it.code),
    type: it.type,
    typeLabel: TYPE_LABELS[it.type] || it.type,
    prompt: it.prompt,
    choices: Array.isArray(it.choices) ? it.choices.slice() : [],
    answer: it.answer,
    explain: it.explain || '',
    flaggedOn: flaggedOn || '',
  };
}

// The flagged items, in bank order (subject order, then the order the item appears in
// `items`). Ids that are flagged but no longer exist in the banks are skipped —
// a stale flag must not render a half-empty card or land in the export.
export function flaggedEntries({ items, flags, standardText = null } = {}) {
  const bank = Array.isArray(items) ? items : [];
  const f = flags || {};
  const rank = Object.fromEntries(SUBJECT_ORDER.map((id, i) => [id, i]));
  const index = new Map(bank.map((it, i) => [it.id, i]));
  const out = [];
  for (const it of bank) {
    if (isFlagged(f, it.id)) out.push(entryOf(it, standardText, f[it.id]));
  }
  out.sort((a, b) =>
    ((rank[a.subject] ?? SUBJECT_ORDER.length) - (rank[b.subject] ?? SUBJECT_ORDER.length)) ||
    ((index.get(a.id) ?? 0) - (index.get(b.id) ?? 0)));
  return out;
}

// What goes into the .json export (one object per flagged item).
export function exportRows(entries) {
  return entries.map((e) => ({
    id: e.id,
    subject: e.subject,
    subjectName: e.subjectName,
    code: e.code || null,
    standard: e.standard || null,
    type: e.type,
    prompt: e.prompt,
    ...(e.choices && e.choices.length ? { choices: e.choices } : {}),
    answer: e.answer,
    explain: e.explain || '',
    flaggedOn: e.flaggedOn || null,
  }));
}

export function exportJson(entries, { today = '' } = {}) {
  return JSON.stringify({
    app: 'jom-belajar',
    kind: EXPORT_KIND,
    version: EXPORT_VERSION,
    generated: DATE_RE.test(String(today)) ? today : null,
    count: entries.length,
    items: exportRows(entries),
  }, null, 2) + '\n';
}

// Plain text a parent can paste into WhatsApp / email for a teacher.
export function exportText(entries, { today = '' } = {}) {
  const lines = [];
  lines.push('Jom Belajar — soalan perlu disemak');
  lines.push(`Dijana: ${DATE_RE.test(String(today)) ? today : '-'} · ${entries.length} soalan`);
  entries.forEach((e, i) => {
    lines.push('');
    lines.push(`${i + 1}. ${e.id} · ${e.subjectName}${e.code ? ' · ' + e.code : ''}`);
    if (e.standard) lines.push(`   Standard: ${e.standard}`);
    lines.push(`   Jenis   : ${e.typeLabel || e.type}`);
    lines.push(`   Soalan  : ${e.prompt}`);
    if (e.choices && e.choices.length) lines.push(`   Pilihan : ${e.choices.join(' | ')}`);
    lines.push(`   Jawapan : ${e.answer}`);
    lines.push(`   Huraian : ${e.explain || '-'}`);
    if (e.flaggedOn) lines.push(`   Ditanda : ${e.flaggedOn}`);
  });
  lines.push('');
  return lines.join('\n');
}
