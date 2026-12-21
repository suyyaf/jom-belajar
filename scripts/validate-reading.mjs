#!/usr/bin/env node
// Validate reading passage files against the topic maps.
//   node scripts/validate-reading.mjs <reading.json|dir>...
// Topic map for each subject is read from data/curriculum/t1-<subject>.json.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The six teaching themes printed in the Bahasa Melayu Tahun 1 curriculum document
// (sources/kp2027/tahun-1/bahasa-melayu-tahun-1.txt, "Tema", p.14-16). Exact wording.
export const BM_THEMES = [
  'Kekeluargaan',
  'Kemasyarakatan',
  'Kesihatan dan Kebersihan',
  'Keselamatan',
  'Perpaduan',
  'Kebudayaan, Kesenian dan Estetika',
];

export const MIN_PASSAGES = { bm: 10, bi: 8 };
// level 1 = earliest reader, level 3 = the hardest passage in the file
export const MAX_WORDS_BY_LEVEL = { 1: 60, 2: 75, 3: 85 };
export const MIN_WORDS = 25;
const FORBIDDEN_NAMES = ['adam', 'aina'];   // the child's name may be Adam or Aina

export function wordCount(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

export function codesOf(doc) {
  const set = new Set();
  for (const theme of doc.themes || [])
    for (const sub of theme.subthemes || [])
      for (const std of sub.standards || []) set.add(std.code);
  return set;
}

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ');

export function validateReading(bank, codes, subject) {
  const errs = [];
  if (bank.year !== 1) errs.push(`year must be 1 (got ${bank.year})`);
  if (bank.subject !== subject) errs.push(`subject ${bank.subject} != ${subject}`);
  if (!isStr(bank.title)) errs.push('title missing');
  if (!Array.isArray(bank.passages) || !bank.passages.length) return [...errs, 'passages must be a non-empty array'];

  const min = MIN_PASSAGES[subject] ?? 8;
  if (bank.passages.length < min) errs.push(`need at least ${min} passages, got ${bank.passages.length}`);

  const passageIds = new Set();
  const questionIds = new Set();
  const texts = new Map();
  const titles = new Map();
  const levels = new Set();
  const usedCodes = new Set();
  let typeCount = 0;

  const idRe = new RegExp(`^baca-${subject}-\\d{2}$`);

  for (const [i, p] of bank.passages.entries()) {
    const w = `passages[${i}] (${p && p.id})`;
    if (!p || typeof p !== 'object') { errs.push(`${w}: not an object`); continue; }
    if (!idRe.test(p.id || '')) errs.push(`${w}: id must match ${idRe}`);
    if (passageIds.has(p.id)) errs.push(`${w}: duplicate passage id`);
    passageIds.add(p.id);

    if (!isStr(p.title) || p.title.length > 40) errs.push(`${w}: title must be 2-40 chars`);
    else {
      const k = norm(p.title);
      if (titles.has(k)) errs.push(`${w}: same title as ${titles.get(k)}`);
      titles.set(k, p.id);
    }

    if (![1, 2, 3].includes(p.level)) errs.push(`${w}: level must be 1, 2 or 3`);
    else levels.add(p.level);

    if (subject === 'bm') {
      if (!BM_THEMES.includes(p.theme)) errs.push(`${w}: theme ${JSON.stringify(p.theme)} must be one of the six BM curriculum themes`);
    } else if (!isStr(p.theme) || p.theme.length > 30) {
      errs.push(`${w}: theme must be a short English topic tag (2-30 chars)`);
    }

    if (!isStr(p.text)) { errs.push(`${w}: text missing`); }
    else {
      if (/\n/.test(p.text)) errs.push(`${w}: text must be a single paragraph (no newlines)`);
      const n = wordCount(p.text);
      const cap = MAX_WORDS_BY_LEVEL[p.level] ?? 85;
      if (n < MIN_WORDS) errs.push(`${w}: text too short (${n} words, min ${MIN_WORDS})`);
      if (n > cap) errs.push(`${w}: text too long for level ${p.level} (${n} words, max ${cap})`);
      if (n > 85) errs.push(`${w}: text too long (${n} words, max 85)`);
      const tk = norm(p.text);
      if (texts.has(tk)) errs.push(`${w}: same text as ${texts.get(tk)}`);
      texts.set(tk, p.id);
      for (const name of FORBIDDEN_NAMES) {
        if (new RegExp(`\\b${name}\\b`, 'i').test(p.text)) errs.push(`${w}: text uses the name "${name}" — pick another name`);
      }
    }
    if (p.emoji !== undefined && [...String(p.emoji)].length > 12) errs.push(`${w}: emoji line too long`);

    // "Perkataan baharu" — 2-4 new words, each actually printed in the passage
    if (!Array.isArray(p.words) || p.words.length < 2 || p.words.length > 4) {
      errs.push(`${w}: words must have 2-4 entries`);
    } else {
      const seenWords = new Set();
      for (const [k, entry] of p.words.entries()) {
        const ww = `${w}.words[${k}]`;
        if (!entry || typeof entry !== 'object') { errs.push(`${ww}: not an object`); continue; }
        if (!isStr(entry.word) || entry.word.length > 24) errs.push(`${ww}: word must be 2-24 chars`);
        if (!isStr(entry.meaning) || entry.meaning.length < 5 || entry.meaning.length > 90) errs.push(`${ww}: meaning must be 5-90 chars`);
        if (seenWords.has(norm(entry.word))) errs.push(`${ww}: duplicate word ${JSON.stringify(entry.word)}`);
        seenWords.add(norm(entry.word));
        if (isStr(p.text) && isStr(entry.word) && !norm(p.text).includes(norm(entry.word))) {
          errs.push(`${ww}: word ${JSON.stringify(entry.word)} does not appear in the passage text`);
        }
      }
    }

    if (!Array.isArray(p.questions) || p.questions.length !== 3) {
      errs.push(`${w}: questions must be exactly 3`);
      continue;
    }
    const prompts = new Set();
    for (const [qi, q] of p.questions.entries()) {
      const wq = `${w}.questions[${qi}]`;
      if (!q || typeof q !== 'object') { errs.push(`${wq}: not an object`); continue; }
      const wantId = `${p.id}-q${qi + 1}`;
      if (q.id !== wantId) errs.push(`${wq}: id must be ${wantId}`);
      if (questionIds.has(q.id)) errs.push(`${wq}: duplicate question id`);
      questionIds.add(q.id);

      if (!codes.has(q.code)) errs.push(`${wq}: code ${JSON.stringify(q.code)} not in topic map`);
      else if (!String(q.code).startsWith('3.')) errs.push(`${wq}: code ${q.code} is not a reading standard (3.x)`);
      else usedCodes.add(q.code);

      if (!['mcq', 'type'].includes(q.type)) errs.push(`${wq}: type must be mcq or type (got ${JSON.stringify(q.type)})`);
      if (q.type === 'type') typeCount++;

      if (!isStr(q.prompt) || q.prompt.length < 5 || q.prompt.length > 170) errs.push(`${wq}: prompt must be 5-170 chars`);
      else {
        const k = norm(q.prompt);
        if (prompts.has(k)) errs.push(`${wq}: duplicate prompt in the same passage`);
        prompts.add(k);
        for (const name of FORBIDDEN_NAMES) {
          if (new RegExp(`\\b${name}\\b`, 'i').test(q.prompt)) errs.push(`${wq}: prompt uses the name "${name}" — pick another name`);
        }
      }
      if (!isStr(q.explain) || q.explain.length < 5 || q.explain.length > 200) errs.push(`${wq}: explain must be 5-200 chars`);

      if (q.type === 'mcq') {
        if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 4) errs.push(`${wq}: choices must have 2-4 entries`);
        else {
          const ch = q.choices.map(String);
          if (new Set(ch.map(norm)).size !== ch.length) errs.push(`${wq}: duplicate choices`);
        }
        if (!isStr(q.answer) || !(q.choices || []).map(String).includes(String(q.answer))) {
          errs.push(`${wq}: answer ${JSON.stringify(q.answer)} not in choices`);
        }
      } else if (q.type === 'type') {
        if (q.choices !== undefined) errs.push(`${wq}: type questions must not have choices`);
        if (!isStr(q.answer) || String(q.answer).length > 40) errs.push(`${wq}: answer must be 1-40 chars`);
        if (q.accept !== undefined && (!Array.isArray(q.accept) || q.accept.some((a) => !isStr(a)))) {
          errs.push(`${wq}: accept must be an array of strings`);
        }
      }
    }
  }

  // every level is represented, and the file exercises the reading standards it claims
  for (const lvl of [1, 2, 3]) if (!levels.has(lvl)) errs.push(`no level-${lvl} passage`);
  const readingCodes = [...codes].filter((c) => String(c).startsWith('3.'));
  const missing = readingCodes.filter((c) => !usedCodes.has(c));
  if (missing.length) errs.push(`reading standards with no question: ${missing.join(', ')}`);
  if (typeCount < 2) errs.push(`need at least 2 type questions, got ${typeCount}`);

  return errs;
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length) { console.error('usage: node scripts/validate-reading.mjs <reading.json|dir>...'); process.exit(2); }
  const files = args.flatMap((a) => {
    try {
      if (statSync(a).isDirectory()) return readdirSync(a).filter((f) => f.endsWith('.json')).sort().map((f) => join(a, f));
    } catch { /* not a path */ }
    return [a];
  });
  let failed = 0;
  for (const file of files) {
    let bank;
    try { bank = JSON.parse(readFileSync(file, 'utf8')); }
    catch (e) { console.error(`${basename(file)}: not JSON — ${e.message}`); failed++; continue; }
    const topicPath = join(root, 'data', 'curriculum', `t1-${bank.subject}.json`);
    if (!existsSync(topicPath)) { console.error(`${basename(file)}: no topic map at ${topicPath}`); failed++; continue; }
    const codes = codesOf(JSON.parse(readFileSync(topicPath, 'utf8')));
    const errs = validateReading(bank, codes, bank.subject);
    if (errs.length) {
      failed++;
      console.error(`FAIL ${basename(file)} (${errs.length} error${errs.length > 1 ? 's' : ''})`);
      for (const e of errs.slice(0, 60)) console.error('  - ' + e);
      if (errs.length > 60) console.error(`  ... ${errs.length - 60} more`);
    } else {
      const qs = bank.passages.reduce((n, p) => n + p.questions.length, 0);
      const words = bank.passages.map((p) => wordCount(p.text));
      const byType = {};
      for (const p of bank.passages) for (const q of p.questions) byType[q.type] = (byType[q.type] || 0) + 1;
      const used = new Set(bank.passages.flatMap((p) => p.questions.map((q) => q.code))).size;
      console.log(`ok   ${basename(file)} — ${bank.passages.length} passages, ${qs} questions, ${used} reading codes, words ${Math.min(...words)}-${Math.max(...words)}, ${JSON.stringify(byType)}`);
    }
  }
  if (failed) process.exit(1);
  console.log(`\n${files.length} reading file(s) valid.`);
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('validate-reading.mjs')) main();
