# jom-belajar — Tahun 1 learning app

Tahun 1 learning app for a Malaysian 7-year-old (KP2027 cohort, sekolah kebangsaan). Static
site, no build step, no runtime dependencies. Bahasa Melayu primary. Owner: Cibu.

## Stack

- `index.html` + `css/app.css` + ES modules in `js/` (native modules — no bundler).
- Data is JSON: `data/curriculum/t1-<subject>.json` (topic maps), `data/items/t1-<subject>.json`
  (question banks). Schemas: `docs/CONTENT-SCHEMA.md`.
- State: `localStorage` key `jom-belajar:v1`, schema 1 (`js/store.js`).
- Service worker `sw.js` — cache name holds the version; bump both together.

## Gate

```bash
npm run check       # validate-topics + validate-items + audit (must be 0 flags)
npm run test:unit   # node --test tests/unit.mjs (24 tests)
npm run test:e2e    # tests/e2e.mjs (62 checks)
npm test            # all three
npm start           # http://localhost:4173
```

Playwright is pinned at **1.64.0**: the installed browser build is `chromium_headless_shell-1248`
under `%LOCALAPPDATA%\hermes\tools`; `^1.64.0` pulls 1.66 which wants build 1260 and fails to launch.

## Non-negotiables

- **Never invent curriculum.** Topic maps come from `sources/kp2027/tahun-1/*.txt` (extracted from
  the BPK documents; URLs + sha256 in `sources/kp2027/MANIFEST.json`). Every standard carries the
  printed code and page. Tahun 2/3 are **not published** (BPK 404 on 2026-12-21) — do not fill
  the gap from KSSR 2017 or memory; that choice belongs to the user.
- **Tahun 1 only** was confirmed by the user on 2026-12-21. Tahun 2/3 stay as "akan datang" until
  MOE publishes those documents (Tahun 2 expected around mid-2027).
- **No TTS text in the data.** `speak` is the phrase, `audio` is null or a recorded clip path.
- **No failure states, no timers.** A miss says "Belum tepat" and the item returns.
- **Daily set is deterministic per profile+date** — stored in `days[date]` on first generate and
  resumed, never regenerated.
- Every `innerHTML` interpolation goes through `esc()` (or is repo-owned data).

## Where things live

- `js/scheduler.js` — pure: `pickSet`, `applyAnswer`, `updateStreak`, `nextSticker`, `quotas`.
  `INTERVALS = [0,1,2,4,8]`, `MAX_BOX = 4`, weights `{bm:3, math:3, bi:2, adm:2}`. `isDue` is
  `due <= date` for **any** box (box 0 = missed today is due the same day; never re-add `box > 0`).
  `reviewWant` takes at least **1** due item per subject whenever one is due (never gate it on
  `want >= 3`), capped at 40 % of the quota for larger quotas.
- `js/trace.js` — `buildGlyphMask` (200×200), `scorePoints` (coverage ≥ 0.6, spill ≤ 0.35),
  `sampleMaskPoints` (farthest-point + nearest-neighbour walk), `mountTrace`. Guide glyph and
  scoring mask come from the same `fitGlyphFont` — do not fork them.
- `js/quiz.js` — `isCorrect`, `orderedChoices` (deterministic shuffle per item id).
- `js/app.js` — views welcome/home/session/summary/album/parent + gate modal. Session keeps
  `currentId`; the queue only shifts in `nextQuestion()`, and a miss sets `requeueNext`.
  `firstAnswers` freezes the first attempt per item (a retry never overwrites it); `startDaily`
  passes only the unanswered ids so `Sambung` resumes where the child stopped. Progress is
  `first attempts / total` (day record for daily, session for practice/extra) and never decreases.
  `day.answers` is written once per item; the summary reads it, not `correctCount`. A finished
  day pays out in one place — `completeDaily` (done flag, sticker minted once + pushed to album,
  streak) — called by `finishSession` and by `startDaily`'s empty-queue branch (all items
  answered, tab closed on the final feedback → summary instead of a flagged-but-unrewarded day).
- `window.__jb` = test probe (`view`, `session`, `items`).

## Traps already hit

- `renderSession` must check `phase === 'feedback'` before `queue.length`, or the last question
  jumps to the summary with no feedback.
- The trace canvas can sit below the fold at 390×844 — scroll it into view before replaying
  pointer events in tests.
- Test scripts must live inside the repo; a script under `C:/tmp` cannot resolve `playwright`.
- Screenshots taken < 220 ms after a view change catch the `rise` animation mid-flight and look
  washed out. Wait 320 ms.
- `node -e` / `python -c` are blocked in this unattended shell — write a script file and run it.

## Deploy

- **Live:** <https://jom-belajar.vercel.app> — Vercel project `jom-belajar`, team
  `syafiq-naims-projects`.
- **GitHub:** <https://github.com/suyyaf/jom-belajar> (public, `main`).
- Git-connected: push to `main` is the production deploy. First deploy was
  `npx vercel deploy --prod --yes` on 2026-12-22, which also created the project + GitHub link.
- Version is readable on the live site from `/sw.js` (`const CACHE = 'jom-belajar-v0.1.2'`);
  Vercel 404s `/package.json`.
- Verify a deploy: `node tests/e2e.mjs https://jom-belajar.vercel.app` (62 checks).

## Shared rules

- Never commit or push without explicit approval in the current session.
- Docs land in the same commit as the code they describe; no trailing "update docs" commit.
- Deploy is not a separate act from push for Vercel-connected repos. Treat push as release.
- Verify a claim before writing it down, and name the command that proves it.
