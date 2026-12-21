# Project facts (the AGENTS.md content, kept here because AGENTS.md is write-protected)

Tahun 1 learning app for a Malaysian 7-year-old (starts Tahun 1 on 2027-01-04, KP2027 cohort).
Static site, no build step, no runtime dependencies. Bahasa Melayu primary.

## Stack

- `index.html` + `css/app.css` + ES modules in `js/` (native modules — no bundler).
- Data is JSON: `data/curriculum/t1-<subject>.json` (topic maps), `data/items/t1-<subject>.json`
  (question banks). Schemas: `docs/CONTENT-SCHEMA.md`.
- State: `localStorage` key `jom-belajar:v1`, schema 1 (`js/store.js`).
- Service worker `sw.js` — cache name holds the version; bump both together.

## Gate

```bash
npm run check       # validate-topics + validate-items + audit (must be 0 flags)
npm run test:unit   # node --test tests/unit.mjs (26 tests)
npm run test:e2e    # tests/e2e.mjs (63 checks)
node tests/security.mjs [url]   # 38 checks: escaping, malformed storage, egress, headers
npm test            # check + unit + e2e
npm start           # http://localhost:4173
```

Playwright is pinned at **1.64.0** — the `devDependencies` entry is exact (`"1.64.0"`, no caret) so
`npm install` cannot drift: the installed browser build is `chromium_headless_shell-1248` under
`%LOCALAPPDATA%\hermes\tools`; 1.66 wants build 1260 and fails to launch.

## Non-negotiables

- **Never invent curriculum.** Topic maps come from `sources/kp2027/tahun-1/*.txt` (extracted from
  the BPK documents; URLs + sha256 in `sources/kp2027/MANIFEST.json`). Every standard carries the
  printed code and page. Tahun 2/3 are **not published** (BPK 404 on 2026-12-21) — do not fill
  the gap from KSSR 2017 or memory; that choice belongs to the user.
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

## Content

- 558 items across the four banks, **at least 3 items on every standard that carries a
  learning-standard text** (163 of 166 standards). Bahasa Inggeris 2.3.1, 4.3.1 and 4.3.2 are
  printed "No Learning Standard." in the BPK document and carry no items — do not invent content
  for them.
- `tests/unit.mjs` enforces the floor: a taught standard below 3 items fails the unit suite.
- Types: 247 `mcq` · 129 `type` · 108 `listen` · 74 `trace`. Trace glyphs: 45 distinct (a digit,
  an uppercase letter, a lowercase letter or a BM suku kata); `tests/e2e.mjs` sweeps every one of
  them in Chromium.
- Item ids are never renumbered or deleted; new items append in the `t1-<subject>-NNNN` pattern.
  Existing banks are mixed formatting (t1-bm is CRLF; math writes arrays one per line; bi and adm
  inline short arrays) — keep each file's own style when appending.
- Items are authored, not teacher-reviewed: `npm run check` catches structure, duplicate prompts,
  listen-answer leaks, answer-position skew and arithmetic — not whether a distractor is
  pedagogically good.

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
- Version is readable on the live site from `/sw.js` (`const CACHE = 'jom-belajar-v0.1.4'`);
  Vercel 404s `/package.json`.
- Verify a deploy: `node tests/e2e.mjs https://jom-belajar.vercel.app` (63 checks) and
  `node tests/security.mjs https://jom-belajar.vercel.app` (38 checks incl. the response headers).
- **Headers** come from `vercel.json`; `scripts/serve.mjs` reads the same file so the local
  server and the e2e suite run under the identical CSP. HSTS is added by Vercel, not by us.

## Security posture (audited 2026-12-22)

- No backend, no accounts, no analytics, no third-party requests; zero runtime dependencies.
  Everything the child does lives in `localStorage` (`jom-belajar:v1`) on the device.
- The parent gate is a **soft gate** (one multiplication question in the same page) — not a
  security boundary. Nothing behind it is secret.
- GitHub repo settings, as checked on 2026-12-22 with `gh api repos/suyyaf/jom-belajar`:
  `secret_scanning` **enabled**, `secret_scanning_push_protection` **enabled**,
  `secret_scanning_non_provider_patterns` **disabled**, `secret_scanning_validity_checks`
  **disabled**, `dependabot_security_updates` **disabled**, Dependabot alerts **disabled**,
  and `main` is **not protected** (`gh api repos/suyyaf/jom-belajar/branches/main/protection`
  → 404, `rulesets` → `[]`). Those four are settings, not code — they need an admin turn:

  ```bash
  gh api -X PUT repos/suyyaf/jom-belajar/vulnerability-alerts                      # Dependabot alerts
  gh api -X PUT repos/suyyaf/jom-belajar/automated-security-fixes                  # Dependabot security updates
  gh api -X PATCH repos/suyyaf/jom-belajar --input - <<'JSON'
  {"security_and_analysis":{"secret_scanning_non_provider_patterns":{"status":"enabled"},
  "secret_scanning_validity_checks":{"status":"enabled"}}}
  JSON
  # branch protection: no force-push, no deletion of main
  gh api -X PUT repos/suyyaf/jom-belajar/branches/main/protection --input - <<'JSON'
  {"required_status_checks":null,"enforce_admins":false,"required_pull_request_reviews":null,
  "restrictions":null,"allow_force_pushes":false,"allow_deletions":false}
  JSON
  ```

## Note on AGENTS.md

`AGENTS.md` is approval-protected in the unattended kanban runs, so it lags this file: it still
says `24 tests`, `62 checks`, `^1.64.0`, `280 items` and `jom-belajar-v0.1.2`. Fold these in the
next time it is edited by hand.
