# jom-belajar — Tahun 1 learning app

Tahun 1 learning app for a Malaysian 7-year-old (KP2027 cohort, sekolah kebangsaan; Tahun 1 starts
2027-01-04). Static site, no build step, no runtime dependencies. Bahasa Melayu primary. Owner: Cibu.

**Detailed facts live in `docs/PROJECT-FACTS.md`** (kept current by every run — content, PWA,
security posture, traps, UI changes). Design plan: `docs/UI-REVIEW.md`. Data schema:
`docs/CONTENT-SCHEMA.md`. This file is the short map.

## Stack

- `index.html` + `css/app.css` + ES modules in `js/` (native modules — no bundler).
- Data: `data/curriculum/t1-<subject>.json` (topic maps), `data/items/t1-<subject>.json` (question
  banks), `data/reading/t1-<bm|bi>.json` (Baca passages).
- State: `localStorage` key `jom-belajar:v1`, schema 1 (`js/store.js`) — additive fields only.
- `sw.js` precaches the shell, modules, data, manifest and icons; cache name holds the version —
  bump it and `package.json` together (`tests/unit.mjs` fails on drift). PWA: installable, offline.

## Gate

```bash
npm run check       # validate topics + items + reading + audit (must be 0 flags)
npm run test:unit   # node --test tests/unit.mjs (46 tests)
npm run test:e2e    # tests/e2e.mjs (316 checks; phone 390×844, tablet, desktop)
node tests/security.mjs [url]   # 45 checks: XSS/escaping, tampered storage, egress, headers
npm test            # check + unit + e2e
npm start           # http://localhost:4173
```

Playwright is pinned exactly at **1.64.0** (no caret): the installed build is
`chromium_headless_shell-1248`; 1.66 wants build 1260 and fails to launch.

## Non-negotiables

- **Never invent curriculum.** Topic maps and item codes come from `sources/kp2027/tahun-1/*.txt`
  (BPK documents, URLs + sha256 in `sources/kp2027/MANIFEST.json`). Every standard carries the
  printed code and page. **Tahun 1 only** — Tahun 2/3 are not published (BPK 404, 2026-12-21) and
  stay "akan datang"; never fill the gap from KSSR 2017 or memory. The 3 BI standards printed "No
  Learning Standard." (2.3.1, 4.3.1, 4.3.2) stay empty on purpose.
- **No TTS text in the data.** `speak` is the phrase, `audio` is null or a recorded clip path.
- **No failure states, no timers.** A miss says "Belum tepat" and the item returns.
- **Daily set is deterministic per profile+date** — stored in `days[date]`, resumed never regenerated.
- Every `innerHTML` interpolation goes through `esc()`; CSP is strict (`vercel.json` headers), no
  network calls, no analytics.
- Stroke order (`js/strokes.js`) is letter-formation guidance from the glyph, not a KPM standard.

## Where things live

- `js/scheduler.js` — pure: `pickSet`, `applyAnswer`, `updateStreak`, `nextSticker`, `quotas`.
  `isDue` is `due <= date` for any box (box 0 = missed today, due the same day); `reviewWant` takes
  at least 1 due item per subject whenever one is due.
- `js/trace.js` — glyph mask 200×200, `scorePoints` (coverage ≥ 0.6, spill ≤ 0.35), `inkDepth`,
  `strokePaths(mask, plan)`; guide and scoring mask come from the same `fitGlyphFont` rasterisation
  — do not fork them. `js/strokes.js` holds `STROKE_PLANS` for exactly the 47 trace glyphs.
- `js/quiz.js` — `isCorrect`, `orderedChoices` (deterministic shuffle per item id).
- `js/progress.js` — pure parent-progress aggregation (first attempts only, `MIN_ATTEMPTS = 3`
  before a standard can reach "Perlu ulang"). `js/review.js` — parent content review + flag export.
- `js/reading.js` — Baca passages + comprehension. `js/speech.js` — TTS (`ms-*` then `id-*`;
  English uses an English voice; `audio` clip wins if present).
- `js/app.js` — views welcome/home/session/summary/album/parent + gate; session queue shifts only
  in `nextQuestion()`, `firstAnswers` freezes first attempts, `completeDaily` pays out once.
  `window.__jb` is the test probe.
- Tests: `tests/e2e.mjs`, `tests/unit.mjs`, `tests/security.mjs`; `tests/fake-speech.mjs` replaces
  `speechSynthesis` with a recorder — **do not let the suites talk to the OS voice** (on Windows,
  headless Chromium speaks audibly through SAPI; `--mute-audio` does not silence it).

## Traps already hit

- `renderSession` must check `phase === 'feedback'` before `queue.length`.
- The trace canvas can sit below the fold at 390×844 — scroll it into view before pointer events.
- Test scripts must live inside the repo (`playwright` does not resolve from a `C:/tmp` script).
- Screenshots < 220 ms after a view change catch the `rise` animation mid-flight — wait 320 ms.
- `node -e` / `python -c` are blocked in this unattended shell — write a script file and run it.
- Unattended runs cannot answer approval prompts: `git push` and writes to `AGENTS.md` fail there
  (timeout = denial). Citam pushes and owns this file.

## Deploy

- **Live:** <https://jom-belajar.vercel.app> — Vercel project `jom-belajar`, team
  `syafiq-naims-projects`; **repo:** <https://github.com/suyyaf/jom-belajar> (public, `main`).
- Git-connected: push to `main` is the production deploy. Version read-back: `sw.js`
  (`jom-belajar-vX.Y.Z`; Vercel 404s `/package.json`). Verify: `node tests/e2e.mjs <url>`.
- `main` is branch-protected (no force-push, no deletion). Security settings: secret scanning +
  push protection + Dependabot alerts/security updates on; non-provider patterns and validity
  checks still off (API ignored them — manual toggle in repo Settings → Code security).

## Shared rules

- Never commit or push without explicit approval in the current session.
- Docs land in the same commit as the code they describe; no trailing "update docs" commit.
- Deploy is not a separate act from push for Vercel-connected repos. Treat push as release.
- Verify a claim before writing it down, and name the command that proves it.
