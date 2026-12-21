#!/usr/bin/env node
// Validate a KP2027 topic map: node scripts/validate-topics.mjs <file|dir>...
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';

const args = process.argv.slice(2);
if (!args.length) {
  console.error('usage: node scripts/validate-topics.mjs <file-or-dir>...');
  process.exit(2);
}

function expand(p) {
  if (statSync(p).isDirectory()) {
    return readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => join(p, f));
  }
  return [p];
}

const files = args.flatMap(expand);
let failed = 0;

for (const file of files) {
  const errs = [];
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`${basename(file)}: not JSON — ${e.message}`);
    failed++;
    continue;
  }
  const need = (cond, msg) => { if (!cond) errs.push(msg); };

  need(doc.year === 1, 'year must be 1');
  need(typeof doc.subject === 'string' && doc.subject, 'subject missing');
  need(typeof doc.title === 'string' && doc.title, 'title missing');
  need(doc.source && typeof doc.source === 'object', 'source object missing');
  if (doc.source) {
    need(typeof doc.source.document === 'string' && doc.source.document, 'source.document missing');
    need(typeof doc.source.text === 'string' && doc.source.text, 'source.text missing');
    need(typeof doc.source.url === 'string' && /^https?:\/\//.test(doc.source.url), 'source.url missing');
    need(typeof doc.source.sha256_text === 'string' && /^[0-9a-f]{64}$/.test(doc.source.sha256_text), 'source.sha256_text must be 64 hex chars');
  }
  need(Array.isArray(doc.themes) && doc.themes.length > 0, 'themes must be a non-empty array');

  const seenCodes = new Set();
  let nSub = 0, nStd = 0;
  for (const [ti, theme] of (doc.themes || []).entries()) {
    const where = `themes[${ti}]`;
    need(/^\d+\.0$/.test(theme.code || ''), `${where}.code must look like 1.0 (got ${JSON.stringify(theme.code)})`);
    need(typeof theme.title === 'string' && theme.title.trim().length >= 3, `${where}.title too short`);
    need(Array.isArray(theme.subthemes) && theme.subthemes.length > 0, `${where}.subthemes empty`);
    for (const [si, sub] of (theme.subthemes || []).entries()) {
      const w2 = `${where}.subthemes[${si}]`;
      nSub++;
      need(/^\d+\.\d+$/.test(sub.code || ''), `${w2}.code must look like 1.1 (got ${JSON.stringify(sub.code)})`);
      need(typeof sub.title === 'string' && sub.title.trim().length >= 3, `${w2}.title too short`);
      need(Array.isArray(sub.standards) && sub.standards.length > 0, `${w2}.standards empty`);
      for (const [ci, std] of (sub.standards || []).entries()) {
        const w3 = `${w2}.standards[${ci}]`;
        nStd++;
        need(/^\d+\.\d+\.\d+$/.test(std.code || ''), `${w3}.code must look like 1.1.1 (got ${JSON.stringify(std.code)})`);
        need(typeof std.text === 'string' && std.text.trim().length >= 8, `${w3}.text too short`);
        need(Number.isInteger(std.page) && std.page > 0 && std.page < 500, `${w3}.page must be a printed page number`);
        if (seenCodes.has(std.code)) errs.push(`${w3}: duplicate code ${std.code}`);
        seenCodes.add(std.code);
      }
    }
  }

  if (errs.length) {
    failed++;
    console.error(`FAIL ${basename(file)} (${errs.length} error${errs.length > 1 ? 's' : ''})`);
    for (const e of errs.slice(0, 40)) console.error('  - ' + e);
    if (errs.length > 40) console.error(`  ... ${errs.length - 40} more`);
  } else {
    console.log(`ok   ${basename(file)} — ${doc.themes.length} themes, ${nSub} subthemes, ${nStd} standards`);
  }
}

if (failed) process.exit(1);
console.log(`\n${files.length} file(s) valid.`);
