// Profile + progress persistence. Browser: localStorage. Node tests: pass a fake storage.
import { MAX_BOX } from './scheduler.js';

export const KEY = 'jom-belajar:v1';
export const SCHEMA = 1;

export function emptyState() {
  return { schema: SCHEMA, activeId: null, profiles: [], data: {} };
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validShape(s) {
  if (!isObj(s) || s.schema !== SCHEMA) return false;
  if (!Array.isArray(s.profiles)) return false;
  if (!isObj(s.data)) return false;
  for (const p of s.profiles) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.name !== 'string') return false;
  }
  return true;
}

export function load(storage) {
  let raw = null;
  try { raw = storage.getItem(KEY); } catch { raw = null; }
  if (!raw) return emptyState();
  try {
    const parsed = JSON.parse(raw);
    if (!validShape(parsed)) return emptyState();
    // every profile must have a data bucket
    for (const p of parsed.profiles) if (!isObj(parsed.data[p.id])) parsed.data[p.id] = emptyProfileData();
    return parsed;
  } catch {
    return emptyState();
  }
}

export function save(state, storage) {
  try {
    storage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function emptyProfileData() {
  return {
    items: {},        // itemId -> { box, seen, wrong, due, lastSeen }
    days: {},         // 'YYYY-MM-DD' -> { ids, answers, done, sticker }
    streak: { count: 0, best: 0, lastDone: null },
    stickers: [],     // earned sticker emoji, in order
    reading: {},      // passageId -> { answers: { questionId: bool }, done, lastRead }
  };
}

export function newId() {
  return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function createProfile(state, { name, avatar = '🦊', year = 1, dailySize = 10 } = {}) {
  const clean = String(name || '').trim().slice(0, 20);
  const profile = {
    id: newId(),
    name: clean || 'Kawan',
    avatar,
    year,
    createdAt: Date.now(),
    settings: { dailySize },
  };
  state.profiles.push(profile);
  state.data[profile.id] = emptyProfileData();
  state.activeId = profile.id;
  return profile;
}

export function deleteProfile(state, id) {
  state.profiles = state.profiles.filter((p) => p.id !== id);
  delete state.data[id];
  if (state.activeId === id) state.activeId = state.profiles[0] ? state.profiles[0].id : null;
  return state;
}

export function activeProfile(state) {
  return state.profiles.find((p) => p.id === state.activeId) || null;
}

export function profileData(state, id) {
  if (!isObj(state.data[id])) state.data[id] = emptyProfileData();
  const d = state.data[id];
  if (!isObj(d.items)) d.items = {};
  if (!isObj(d.days)) d.days = {};
  if (!isObj(d.streak)) d.streak = { count: 0, best: 0, lastDone: null };
  if (!Array.isArray(d.stickers)) d.stickers = [];
  // `reading` arrived after schema 1 shipped: an older profile simply has no bucket
  // yet, so it is created on read — no schema/key bump, nothing is lost.
  if (!isObj(d.reading)) d.reading = {};
  // localStorage is untrusted input: a tampered or half-written record must not
  // break a view. Drop anything that is not the shape this module writes — a bad
  // item record just looks unseen again, a bad day just regenerates.
  for (const [k, v] of Object.entries(d.items)) {
    if (!isObj(v) || !Number.isInteger(v.box) || v.box < 0 || v.box > MAX_BOX) delete d.items[k];
  }
  for (const [k, v] of Object.entries(d.days)) {
    if (!isObj(v) || !Array.isArray(v.ids) || !isObj(v.answers)) { delete d.days[k]; continue; }
    v.ids = v.ids.filter((id) => typeof id === 'string');
  }
  for (const [k, v] of Object.entries(d.reading)) {
    if (!isObj(v) || !isObj(v.answers)) { delete d.reading[k]; continue; }
    for (const [q, ok] of Object.entries(v.answers)) if (typeof ok !== 'boolean') delete v.answers[q];
  }
  return d;
}

export function setActive(state, id) {
  if (state.profiles.some((p) => p.id === id)) state.activeId = id;
  return state;
}
