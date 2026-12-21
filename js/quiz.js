// Answer checking + deterministic choice order.
import { hashSeed, mulberry32, shuffle } from './scheduler.js';

export function normalize(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

// value: the choice string (mcq/listen), the typed text (type), or true/false (trace).
export function isCorrect(item, value) {
  if (item.type === 'trace') return value === true;
  if (item.type === 'mcq' || item.type === 'listen') return String(value) === String(item.answer);
  const g = normalize(value);
  if (!g) return false;
  if (g === normalize(item.answer)) return true;
  return (item.accept || []).some((a) => normalize(a) === g);
}

// The authored order is kept in the data, but a child should not learn
// "the answer is always first" — so presentation order is shuffled per item id.
export function orderedChoices(item) {
  const c = (item.choices || []).slice();
  return shuffle(c, mulberry32(hashSeed('choice|' + item.id)));
}
