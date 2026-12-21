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

// Bahasa Melayu first, then Indonesian (close enough to be understood), else nothing.
export function pickVoice() {
  if (!cachedVoices.length) refreshVoices();
  const by = (re) => cachedVoices.find((v) => re.test(v.lang || ''));
  return by(/^ms[-_]/i) || by(/^id[-_]/i) || null;
}

export function voiceLabel() {
  const v = pickVoice();
  return v ? `${v.name} (${v.lang})` : 'tiada suara BM';
}

export function stopSpeaking() {
  if (!available()) return;
  try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
}

export function speak(text, { rate = 0.88, pitch = 1.05 } = {}) {
  if (!text || !available()) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'ms-MY';
    u.rate = rate;
    u.pitch = pitch;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

// Recorded clip if the item has one, otherwise speech.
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
  return speak(item.speak || item.prompt);
}
