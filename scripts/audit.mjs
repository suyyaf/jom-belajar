#!/usr/bin/env node
// Content QA that a schema validator cannot see: leaks, answer-key spread, arithmetic.
//   node scripts/audit.mjs            → full report
//   node scripts/audit.mjs --sample   → 12 random items (seeded) to eyeball
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderedChoices } from '../js/quiz.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUBJECTS = ['bm', 'math', 'bi', 'adm'];

const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

let problems = 0;
const flag = (msg) => { problems++; console.log('  ! ' + msg); };

for (const s of SUBJECTS) {
  const bank = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8'));
  const items = bank.items;
  console.log(`\n=== ${s}: ${items.length} items`);

  // prompt duplicates across the whole bank (raw text: punctuation and emoji are part of the prompt)
  const seenPrompts = new Map();
  for (const it of items) {
    const k = String(it.prompt).trim().toLowerCase();
    if (seenPrompts.has(k)) flag(`${it.id}: same prompt as ${seenPrompts.get(k)}`);
    seenPrompts.set(k, it.id);
  }

  // a listen item whose prompt shows the word would hand over the answer
  for (const it of items) {
    if (it.type === 'listen') {
      const p = norm(it.prompt), a = norm(it.answer);
      if (a.length >= 3 && p.includes(a)) {
        flag(`${it.id} (listen): answer "${it.answer}" appears in prompt "${it.prompt}"`);
      }
    }
  }

  // mcq answer position spread — measured on the order the child actually sees
  // (the app shuffles choices per item id in js/quiz.js orderedChoices)
  const pos = [0, 0, 0, 0];
  for (const it of items) {
    if (it.type !== 'mcq' && it.type !== 'listen') continue;
    const shown = orderedChoices(it).map(String);
    const i = shown.indexOf(String(it.answer));
    pos[i] = (pos[i] || 0) + 1;
  }
  console.log(`  answer position as shown (1st/2nd/3rd/4th): ${pos.join(' / ')}`);
  if (items.filter((i) => i.type === 'mcq' || i.type === 'listen').length >= 12) {
    const total = pos.reduce((a, b) => a + b, 0);
    const worst = Math.max(...pos) / total;
    if (worst > 0.55) flag(`answer position is skewed: ${pos.join('/')}`);
  }

  // arithmetic answer keys, recomputed independently
  let mathChecked = 0;
  for (const it of items) {
    if (it.type !== 'type' && it.type !== 'mcq') continue;
    const m = String(it.prompt).match(/(\d+)\s*([+\-x×÷])\s*(\d+)/);
    if (!m) continue;
    const a = Number(m[1]), op = m[2], b = Number(m[3]);
    let want = null;
    if (op === '+') want = a + b;
    if (op === '-') want = a - b;
    if (op === 'x' || op === '×') want = a * b;
    if (op === '÷') want = b === 0 ? null : a / b;
    if (want === null) continue;
    const got = Number(String(it.answer).replace(/[^\d.-]/g, ''));
    mathChecked++;
    if (got !== want) flag(`${it.id}: ${m[0]} = answer ${it.answer}, recomputed ${want}`);
  }
  console.log(`  arithmetic recomputed: ${mathChecked}`);

  // coverage per code
  const perCode = {};
  for (const it of items) perCode[it.code] = (perCode[it.code] || 0) + 1;
  const once = Object.entries(perCode).filter(([, n]) => n === 1).map(([c]) => c);
  console.log(`  codes covered: ${Object.keys(perCode).length}; with only one item: ${once.length}${once.length ? ' (' + once.join(', ') + ')' : ''}`);
  console.log(`  emoji items: ${items.filter((i) => i.emoji).length} · with explain: ${items.filter((i) => i.explain).length} · with speak: ${items.filter((i) => i.speak).length}`);
}

// Reading passages: the comprehension questions shuffle like question-bank mcq,
// so the same answer-position check applies. Plus a whole-file duplicate prompt guard.
for (const s of ['bm', 'bi']) {
  const reading = JSON.parse(readFileSync(join(root, 'data', 'reading', `t1-${s}.json`), 'utf8'));
  const qs = reading.passages.flatMap((p) => p.questions);
  console.log(`\n=== reading ${s}: ${reading.passages.length} passages, ${qs.length} questions`);

  const seenPrompts = new Map();
  for (const q of qs) {
    const k = String(q.prompt).trim().toLowerCase();
    if (seenPrompts.has(k)) flag(`${q.id}: same prompt as ${seenPrompts.get(k)}`);
    seenPrompts.set(k, q.id);
  }

  const pos = [0, 0, 0, 0];
  let mcq = 0;
  for (const q of qs) {
    if (q.type !== 'mcq') continue;
    mcq++;
    const shown = orderedChoices(q).map(String);
    const i = shown.indexOf(String(q.answer));
    pos[i] = (pos[i] || 0) + 1;
  }
  console.log(`  answer position as shown (1st/2nd/3rd/4th): ${pos.join(' / ')}`);
  if (mcq >= 8) {
    const total = pos.reduce((a, b) => a + b, 0);
    if (Math.max(...pos) / total > 0.55) flag(`reading ${s} answer position is skewed: ${pos.join('/')}`);
  }
  console.log(`  types: mcq ${mcq} · type ${qs.length - mcq} · codes used: ${new Set(qs.map((q) => q.code)).size}`);
}

console.log(`\n${problems} flag(s).`);

if (process.argv.includes('--sample')) {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const s of SUBJECTS) {
    const items = JSON.parse(readFileSync(join(root, 'data', 'items', `t1-${s}.json`), 'utf8')).items;
    const byType = {};
    for (const it of items) (byType[it.type] = byType[it.type] || []).push(it);
    console.log(`\n──── ${s} samples`);
    for (const [type, arr] of Object.entries(byType)) {
      for (let k = 0; k < 2; k++) {
        const it = arr[Math.floor(rnd() * arr.length)];
        console.log(`  [${type}] ${it.id} · code ${it.code}`);
        console.log(`    prompt : ${it.prompt}`);
        if (it.speak) console.log(`    speak  : ${it.speak}`);
        if (it.emoji) console.log(`    emoji  : ${it.emoji}`);
        if (it.choices) console.log(`    choices: ${it.choices.join(' | ')}`);
        console.log(`    answer : ${it.answer}${it.accept ? ' (accept: ' + it.accept.join(', ') + ')' : ''}`);
        if (it.explain) console.log(`    explain: ${it.explain}`);
      }
    }
  }
}
process.exit(problems ? 1 : 0);
