// Silence the OS voice in the browser-driven suites without losing TTS coverage.
//
// Headless Chromium's speechSynthesis goes to the system voice — SAPI on Windows — and
// chromium's `--mute-audio` does not silence SAPI. A test run therefore read every
// question aloud out of the developer's speakers. Replacing speechSynthesis with a
// recording fake keeps the app's real TTS path (js/speech.js → speak/cancel, the voice
// picked for the language, the text) and turns the output into assertions on
// `window.__spoken` instead of noise.
//
// Install it on the context BEFORE any page is created:
//   import { silenceSpeech } from './fake-speech.mjs';
//   await silenceSpeech(ctx);
//
// Then in a test: window.__spoken.utterances → [{ text, lang, voice, rate, pitch }]
export async function silenceSpeech(context) {
  await context.addInitScript(fakeSpeech);
}

// Serialised into the page by addInitScript — must be self-contained.
function fakeSpeech() {
  const spoken = [];
  let cancels = 0;
  // Enough voices for js/speech.js pickVoice(): BM first, Indonesian as the fallback,
  // English for the English passages. Named so the harness can assert which one was used.
  const voices = [
    { name: 'Fake BM', lang: 'ms-MY', default: true, localService: true, voiceURI: 'fake-bm' },
    { name: 'Fake ID', lang: 'id-ID', default: false, localService: true, voiceURI: 'fake-id' },
    { name: 'Fake EN', lang: 'en-GB', default: false, localService: true, voiceURI: 'fake-en' },
  ];
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    onvoiceschanged: null,
    getVoices: () => voices,
    speak(u) {
      spoken.push({
        text: u.text,
        lang: u.lang,
        voice: u.voice && u.voice.name ? u.voice.name : null,
        rate: u.rate,
        pitch: u.pitch,
      });
      this.speaking = true;
      setTimeout(() => {
        this.speaking = false;
        if (typeof u.onend === 'function') u.onend();
      }, 0);
    },
    cancel() { cancels++; this.speaking = false; },
    pause() { this.paused = true; },
    resume() { this.paused = false; },
    addEventListener() {},
    removeEventListener() {},
  };
  class FakeUtterance {
    constructor(text) {
      this.text = String(text);
      this.lang = '';
      this.voice = null;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
    }
  }
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true, writable: true });
  window.__fakeSpeech = true;
  window.__spoken = {
    utterances: spoken,
    get count() { return spoken.length; },
    get cancels() { return cancels; },
    last: () => spoken[spoken.length - 1] || null,
    clear: () => { spoken.length = 0; },
  };
}
