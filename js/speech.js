// Text-to-speech wrapper. Never stores TTS text in the data — the item supplies it.
let cachedVoices = [];
let ready = false;

function refreshVoices() {
  try {
    const v = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    if (v && v.length) cachedVoices = v;
  } catch { /* no speechSynthesis */ }
}

export function initSpeech() {
  if (ready) return;
  ready = true;
  if (typeof window === 'undefined' || !window.speechSynthesis) return;
  refreshVoices();
  try { window.speechSynthesis.onvoiceschanged = refreshVoices; } catch { /* ignore */ }
}

export function available() {
  return typeof window !== 'undefined' && !!window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function speaking() {
  if (!available()) return false;
  try { return !!window.speechSynthesis.speaking; } catch { return false; }
}

// Bahasa Melayu first, then Indonesian (close enough to be understood), else nothing.
// English passages want an English voice instead — never read English with the BM voice.
export function pickVoice(lang = 'ms') {
  if (!cachedVoices.length) refreshVoices();
  const prefs = lang === 'en' ? [/^en[-_]/i] : [/^ms[-_]/i, /^id[-_]/i];
  for (const re of prefs) {
    const v = cachedVoices.find((x) => re.test(x.lang || ''));
    if (v) return v;
  }
  return null;
}

export function voiceLabel(lang = 'ms') {
  const v = pickVoice(lang);
  return v ? `${v.name} (${v.lang})` : (lang === 'en' ? 'tiada suara Inggeris' : 'tiada suara BM');
}

export function stopSpeaking() {
  if (!available()) return;
  try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
}

export function speak(text, { rate = 0.88, pitch = 1.05, lang = 'ms' } = {}) {
  if (!text || !available()) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    const v = pickVoice(lang);
    if (v) u.voice = v;
    u.lang = v ? v.lang : (lang === 'en' ? 'en-US' : 'ms-MY');
    u.rate = rate;
    u.pitch = pitch;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

// Recorded clip if the item has one, otherwise speech in the item's language.
export function sayItem(item, audioEl) {
  if (!item) return false;
  if (item.audio) {
    try {
      if (audioEl) {
        audioEl.src = item.audio;
        audioEl.play();
        return true;
      }
    } catch { /* fall through to speech */ }
  }
  return speak(item.speak || item.prompt, { lang: item.lang === 'en' ? 'en' : 'ms' });
}
