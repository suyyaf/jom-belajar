#!/usr/bin/env node
// Validate question banks against the topic maps.
//   node scripts/validate-items.mjs <items.json> [more.json ...]
// Topic map for each subject is read from data/curriculum/t1-<subject>.json.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = new Set(['mcq', 'listen', 'type', 'trace']);

export function codesOf(doc) {
  const set = new Set();
  for (const theme of doc.themes || [])
    for (const sub of theme.subthemes || [])
      for (const std of sub.standards || []) set.add(std.code);
  return set;
}

export function validateBank(bank, codes, subject) {
  const errs = [];
  const ids = new Set();
  if (bank.year !== 1) errs.push(`bank.year must be 1 (got ${bank.year})`);
  if (bank.subject !== subject) errs.push(`bank.subject ${bank.subject} != ${subject}`);
  if (!Array.isArray(bank.items) || !bank.items.length) return ['bank.items must be a non-empty array'];

  const idRe = new RegExp(`^t1-${subject}-\\d{4}$`);
  for (const [i, it] of bank.items.entries()) {
    const w = `items[${i}] (${it && it.id})`;
    if (!it || typeof it !== 'object') { errs.push(`${w}: not an object`); continue; }
    if (!idRe.test(it.id || '')) errs.push(`${w}: id must match ${idRe}`);
    if (ids.has(it.id)) errs.push(`${w}: duplicate id`);
    ids.add(it.id);
    if (!TYPES.has(it.type)) errs.push(`${w}: bad type ${JSON.stringify(it.type)}`);
    if (!codes.has(it.code)) errs.push(`${w}: code ${JSON.stringify(it.code)} not in topic map`);
    if (typeof it.prompt !== 'string' || it.prompt.trim().length < 3) errs.push(`${w}: prompt too short`);
    if (it.prompt && it.prompt.length > 140) errs.push(`${w}: prompt too long (${it.prompt.length})`);
    if (it.speak !== undefined && it.speak !== null && typeof it.speak !== 'string') errs.push(`${w}: speak must be a string`);
    if (it.audio !== undefined && it.audio !== null && typeof it.audio !== 'string') errs.push(`${w}: audio must be null or a string path`);
    if (it.audio && /^(tts|speech):/i.test(it.audio)) errs.push(`${w}: audio must not point at TTS`);
    if (it.emoji !== undefined && [...(it.emoji || '')].length > 24) errs.push(`${w}: emoji line too long`);

    const needChoices = it.type === 'mcq' || it.type === 'listen';
    if (needChoices) {
      if (!Array.isArray(it.choices) || it.choices.length < 2 || it.choices.length > 4) errs.push(`${w}: choices must have 2-4 entries`);
      const ch = (it.choices || []).map((c) => String(c));
      if (new Set(ch).size !== ch.length) errs.push(`${w}: duplicate choices`);
      if (!ch.includes(String(it.answer))) errs.push(`${w}: answer ${JSON.stringify(it.answer)} not in choices`);
    } else if (it.choices !== undefined) {
      errs.push(`${w}: ${it.type} items must not have choices`);
    }
    if (typeof it.answer !== 'string' || !it.answer.trim()) errs.push(`${w}: answer missing`);
    if (it.type === 'trace' && !/^[A-Za-z]{1,3}$|^\d$/.test(it.answer || '')) errs.push(`${w}: trace answer must be 1 digit or 1-3 letters (got ${JSON.stringify(it.answer)})`);
    if (it.type === 'type' && (it.answer || '').length < 1) errs.push(`${w}: type answer empty`);
    if (it.accept !== undefined && !Array.isArray(it.accept)) errs.push(`${w}: accept must be an array`);
    if (it.level !== undefined && ![1, 2, 3].includes(it.level)) errs.push(`${w}: level must be 1, 2 or 3`);
    if (it.type === 'listen' && !it.speak && !it.audio) errs.push(`${w}: listen item needs speak or audio`);
  }
  return errs;
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length) { console.error('usage: node scripts/validate-items.mjs <items.json|dir>...'); process.exit(2); }
  const files = args.flatMap((a) => {
    try {
      if (statSync(a).isDirectory()) return readdirSync(a).filter((f) => f.endsWith('.json')).map((f) => join(a, f));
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
    const errs = validateBank(bank, codes, bank.subject);
    if (errs.length) {
      failed++;
      console.error(`FAIL ${basename(file)} (${errs.length} error${errs.length > 1 ? 's' : ''})`);
      for (const e of errs.slice(0, 40)) console.error('  - ' + e);
      if (errs.length > 40) console.error(`  ... ${errs.length - 40} more`);
    } else {
      const byType = {};
      for (const it of bank.items) byType[it.type] = (byType[it.type] || 0) + 1;
      const used = new Set(bank.items.map((i) => i.code)).size;
      console.log(`ok   ${basename(file)} — ${bank.items.length} items, ${used}/${codes.size} codes covered, ${JSON.stringify(byType)}`);
    }
  }
  if (failed) process.exit(1);
  console.log(`\n${files.length} bank(s) valid.`);
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('validate-items.mjs')) main();
