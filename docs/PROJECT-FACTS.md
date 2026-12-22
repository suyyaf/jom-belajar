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
npm run check       # validate-topics + validate-items + validate-reading + audit (must be 0 flags)
npm run test:unit   # node --test tests/unit.mjs (45 tests)
npm run test:e2e    # tests/e2e.mjs (237 checks)
node tests/security.mjs [url]   # 45 checks: escaping, malformed storage, egress, headers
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
  `sampleMaskPoints` (farthest-point + nearest-neighbour walk), `inkDepth` (BFS distance field),
  `inkBBox`, `strokePaths(mask, plan)`, `mountTrace`. Guide glyph and scoring mask come from the
  same `fitGlyphFont` — do not fork them.
  **Stroke order** lives in `js/strokes.js` (`STROKE_PLANS`, exactly the 47 glyphs the trace
  items use — `tests/unit.mjs` fails if the two sets differ). Each plan is 1–5 ordered strokes of
  waypoints in the glyph's own ink bbox (0–1), authored as letter-formation guidance from the
  glyph geometry — **not a KPM standard** (no KP2027 standard covers stroke order; never label it
  "KPM"). `strokePaths` maps each waypoint into the mask, snaps it onto the ink *ridge*
  (`snapToRidge`: depth − 0.7·distance inside a radius of 0.2 × the smaller bbox side) and joins
  consecutive waypoints with a Dijkstra walk over ink pixels whose cost is `step × (1 + 8·(1 −
  depth/maxDepth))`, so the guide stays inside the ink and goes round a counter instead of
  across it; the path is resampled every `0.035 × size` and pulled onto the nearest ink pixel.
  `strokePaths` returns `{ paths, misses, bbox }` — `misses` counts waypoints that found no ink.
  Rendering: every stroke a numbered route (current: green badge, translucent green track,
  arrowhead placed clear of the badge, rAF comet; upcoming: grey dotted track; traced: faint),
  badges nudged along their own route so two numbers never overlap (`sep = 0.13 × size`),
  `prefers-reduced-motion` → no comet, no rAF, static numbered tracks. `mountTrace` returns
  `{ glyph, total, paths, badges, guideNumber, guide, empty, clear, score, destroy }` and calls
  `opts.onGuide(current, total)` (current = total + 1 when every stroke is traced) — the app maps
  that to `traceHint()` in `js/app.js`. Scoring still uses the whole glyph, never per-stroke.
- `scripts/stroke-check.mjs` — dev tool for authoring a plan: per-glyph report (`--art` ASCII
  view, `--dirs` first points, `--density` ink grid, `--fail-only`, `--glyphs a,b`). Needs the dev
  server + Playwright, like the e2e suite.
- `js/progress.js` — pure parent-view aggregation. `buildProgress({ items, data, today })` reads
  `data.days[date].answers` (one entry per item per day = first attempts only) for attempts,
  accuracy and standard `lastSeen`; `data.items[itemId]` presence for "seen"; a 7-day window
  `today − 6 … today` for days completed / questions / stickers. `MIN_ATTEMPTS = 3` before a
  standard may appear in Perlu ulang, `REPEAT_LIMIT = 6`, `shortDate` formats BM months,
  `compareCode` sorts dotted codes numerically. The standard **wording** comes from
  `state.standardText`, a `subject:code` → text map built at boot from
  `data/curriculum/t1-<subject>.json` (codes repeat across subjects — `1.1.1` is different in BM
  and Matematik). The topic-map fetch is `Promise.allSettled` and never blocks boot.
- `js/quiz.js` — `isCorrect`, `orderedChoices` (deterministic shuffle per item id).
- `js/review.js` — pure parent content-review logic: `toggleFlag` (returns a new flags object
  `{ itemId: 'YYYY-MM-DD' }`, throws on a bad date/id, input never mutated), `reviewItems`
  (browse filter: subject + case-insensitive substring over id/code/prompt/answer/explain/standard
  wording), `flaggedEntries` (flagged items in bank order — subject order then bank order — with
  standard wording from `state.standardText`, stale ids skipped), `exportText` / `exportJson`
  (`jom-belajar-semak-<date>.txt|.json`, JSON `kind: 'review-flags'`, version 1). `SUBJECT_LABELS`
  is the single home of the subject display names — `js/app.js` builds its `SUBJECTS` from it.
- `js/app.js` — views welcome/home/session/summary/album/baca/parent/**review** + gate modal.
  `review` is the parent content-review view (`renderReview`): subject chips, search, one card
  per item (id, code, wording, type, prompt, choices, answer, explain, `Perlu disemak` toggle),
  and the `Perlu disemak (n)` tab with the flagged list + Salin teks / .txt / .json export.
  Reached only from the parent view (`#reviewOpen` or a `Semak soalan →` button on a Perlu ulang
  row, which opens it pre-filtered to that code); back returns to `parent`, never home. Its
  session state is `state.review = { subject, tab, query }`; the flags themselves are
  `state.db.review.flags` (store). Downloads are a Blob URL + hidden anchor (verified under the
  real CSP by e2e); clipboard refusal shows `#copyFallback`, a visible pre-selected textarea.
  Back to the session engine — it keeps
  `currentId`; the queue only shifts in `nextQuestion()`, and a miss sets `requeueNext`.
  `firstAnswers` freezes the first attempt per item (a retry never overwrites it); `startDaily`
  passes only the unanswered ids so `Sambung` resumes where the child stopped. Progress is
  `first attempts / total` (day record for daily, session for practice/extra) and never decreases.
  `day.answers` is written once per item; the summary reads it, not `correctCount`. A finished
  day pays out in one place — `completeDaily` (done flag, sticker minted once + pushed to album,
  streak) — called by `finishSession` and by `startDaily`'s empty-queue branch (all items
  answered, tab closed on the final feedback → summary instead of a flagged-but-unrewarded day).
- `js/reading.js` — pure reading logic: `recordReading` (first attempt per question kept, `done`
  at 3/3), `sittingQueue` (resume at the first unanswered question; a finished passage restarts),
  `passageState`, `readingCounts`, `voiceLang` (`bi` → English voice, `bm` → BM voice).
- **Reading mode (Baca)**: `data/reading/t1-bm.json` (10 passages) + `data/reading/t1-bi.json`
  (8 passages), 3 comprehension questions each (54 total: 39 `mcq`, 15 `type`), 33–74 words per
  passage, every question coded to a reading standard (`3.x`) and all 6 BM / 9 BI reading codes
  used. Passages sit in `state.reading` and their questions in `state.reading.qById` — they are
  **never** in `state.items`, so `pickSet` cannot pick them for the daily set. The reading session
  reuses the session engine with `mode: 'baca'` and phases `read → ask/feedback → summary`:
  `renderPassage` (big text, `#readAloud`, word rows, `#startQuestions`), then `renderSession`
  shows `passageRef` above the question only while `!fb` (on the feedback sheet the page would be
  taller than a 390×844 phone and the sticky `.sheet` would cover the options — an e2e geometry
  check guards this). Progress: `data.reading[passageId] = { answers, done, lastRead }` in
  `profileData` — additive, **no schema/key bump** (still `jom-belajar:v1`, schema 1); an older
  profile gets the bucket on read. Reading awards no sticker and does not touch `data.items`.
- `js/speech.js` — `pickVoice(lang)`: `ms` → ms then id voice, `en` → an English voice;
  `speak(text, { lang })`; `sayItem` uses `item.lang` (`'en'` for BI reading questions/passages).
- `window.__jb` = test probe (`view`, `session`, `items`, `passages`). `items` stays the daily pool
  (572); reading questions are not counted in it.

## Content

- 572 items across the four banks (bm 107, math 116, bi 95, adm 254), **at least 3 items on every
  standard that carries a learning-standard text** (163 of 166 standards). Bahasa Inggeris 2.3.1,
  4.3.1 and 4.3.2 are printed "No Learning Standard." in the BPK document and carry no items — do
  not invent content for them. `window.__jb.items` (the daily pool) is therefore 572.
- Reading: 10 BM passages + 8 English passages in `data/reading/` (original text authored for
  this app). BM themes are the six printed BPK themes (all six used); `bi` theme is a free topic
  tag. Language Arts in the BPK English document is uncoded (p.42) so BI questions carry only
  Reading Skill `3.x` codes — do not invent a Language Arts code.
- `tests/unit.mjs` enforces the floor: a taught standard below 3 items fails the unit suite.
- Types: 253 `mcq` · 129 `type` · 108 `listen` · 82 `trace`. Trace glyphs: 47 distinct (a digit,
  an uppercase letter, a lowercase letter or a BM suku kata); `tests/e2e.mjs` sweeps every one of
  them in Chromium — every real trace passes and a corner scribble, a vertical line, a horizontal
  line and a circle each fail all 47. The same sweep resolves every glyph's stroke plan against
  its own mask: 99 strokes over 47 glyphs, no waypoint lands in white space, every guide point is
  on the ink, the strokes cover the glyph (worst 0.83 coverage) and every stroke carries ink the
  others do not (dropping any one lowers coverage).
- Confusable-pair items (added 2026-12-22): BM trace `b d p q m n` (4.1.2) and BI trace `q n`
  (4.1.2) with prompts naming the distinguishing feature, plus `mcq` letter-discrimination items
  under 3.1.1 in both subjects. Standards used: BM 4.1.2 / 3.1.1, BI 4.1.2 / 3.1.1 — both are
  printed standards in the topic maps; nothing was invented.
- Item ids are never renumbered or deleted; new items append in the `t1-<subject>-NNNN` pattern.
  Existing banks are mixed formatting (t1-bm is CRLF; math writes arrays one per line; bi and adm
  inline short arrays) — keep each file's own style when appending.
- Items are authored, not teacher-reviewed: `npm run check` catches structure, duplicate prompts,
  listen-answer leaks, answer-position skew and arithmetic — not whether a distractor is
  pedagogically good. That is the gap the parent **Semak kandungan** view exists to let a human
  flag and export (`review.flags` on the store state: `{ itemId: 'YYYY-MM-DD' }`, top level, not
  per profile — a flag is about the content; additive, still `jom-belajar:v1` schema 1, repaired
  on read by `store.reviewFlags`).

## Traps already hit

- `renderSession` must check `phase === 'feedback'` before `queue.length`, or the last question
  jumps to the summary with no feedback.
- The trace canvas can sit below the fold at 390×844 — scroll it into view before replaying
  pointer events in tests.
- Test scripts must live inside the repo; a script under `C:/tmp` cannot resolve `playwright`.
- Screenshots taken < 220 ms after a view change catch the `rise` animation mid-flight and look
  washed out. Wait 320 ms.
- `node -e` / `python -c` are blocked in this unattended shell — write a script file and run it.
- The feedback `.sheet` is `position: sticky; bottom` — any view whose content is taller than
  the phone viewport (the reading question with `passageRef` above it) makes the sheet ride up
  over the options. The passage ref is hidden on feedback for that reason; `tests/e2e.mjs`
  asserts the sheet's rect does not intersect the question card or the options.
- A leftover dev server from an earlier commit on `:4173` serves stale headers (no CSP), so
  `tests/security.mjs` fails its 5 header checks there. Start a fresh server on another port
  (`node scripts/serve.mjs 4180`) and pass that URL.
- A Playwright CSS attribute selector whose value contains dots (`[data-testid=std-bm-4.1.2]`)
  is a syntax error — quote the value (`[data-testid="std-bm-4.1.2"]`).
- Standard codes repeat across subjects (BM `1.1.1` ≠ Matematik `1.1.1`), so anything keyed by
  code alone — the parent view's wording map — must be keyed `subject:code`.
- The parent progress view's "first attempts" come only from `days[date].answers`; `data.items`
  presence is "seen". Practice / extra / reading never write a day answer, and lifetime accuracy
  includes days outside the 7-day window (the window only bounds the three tiles).
- The e2e context needs `permissions: ['clipboard-read', 'clipboard-write']` to read back the
  copy button; the refusal path is then tested by redefining `navigator.clipboard.writeText` to
  reject. Anchor-download of a Blob URL **does** work under the current CSP — `page.waitForEvent
  ('download')` + `download.path()` reads the real file; no CSP directive covers downloads, so
  no policy change was needed.
- `renderReview` re-renders the whole view when a subject chip or the flag toggle is clicked, but
  the search box filters `#revList.innerHTML` **in place** (typing must not lose input focus).
  Flag buttons are re-wired after every in-place refresh (`wireFlagButtons`).
- The review view is a separate `view` (`review`), not a section of `parent`: `window.__jb.view`
  reports it, and `render()` guards it behind an active profile like every other view. Nothing
  of it is in the DOM before the gate opens — security.mjs asserts `[data-testid=review-open]`
  and `[data-testid=review-view]` are absent there.
- Stroke plans are authored in the glyph's **own ink bbox** (0–1) and resolved against the
  render, so a plan must never carry pixel coordinates — they drift with the font. A waypoint in
  white space does not throw: `strokePaths` counts it in `misses` and the e2e sweep fails on it.
  `scripts/stroke-check.mjs --art` shows where a plan actually lands.
- A guide stroke's first point is where its badge goes, and two strokes of one glyph often start
  on the same pixel (the two legs of an A, the stem and bowl of a b, all the m arches). The badge
  is nudged along its own route until it is `0.13 × size` from every earlier badge — without that
  stroke 2's number hides completely under stroke 1's. Where the route is too short to get that
  far it takes the last point it can: `tu` ends up with its two numbers 32 px apart (0.10 × size,
  3.2 px of clearance), which is the tightest pair in the 47. The arrowhead is placed on the first
  point clear of the badge (`0.085 × size`), or it is invisible under it.
- `mountTrace` drops a stroke that `strokePaths` could not resolve (a null entry) from both
  `total` and `paths`, so `h.paths.length === h.total` always; the e2e sweep reads the raw
  `strokePaths(mask, plan)` instead and fails on any null, so a broken plan cannot go quiet.
- The comet animation check in e2e samples 5 frames 250 ms apart and requires ≥ 3 distinct; a
  single A/B `toDataURL()` comparison 600 ms apart flaked once (identical frames, no error) in
  headless Chromium. Reduced motion is asserted the other way: 5 samples, exactly 1 frame.
- **The browser suites must stay silent.** Headless Chromium's `speechSynthesis` hits the OS voice
  (SAPI on Windows) and `chromium --mute-audio` does not silence SAPI, so an e2e/security run
  read every question aloud out of the developer's speakers. Every context in
  `tests/e2e.mjs` / `tests/security.mjs` calls `await silenceSpeech(ctx)` from
  `tests/fake-speech.mjs` BEFORE the first page loads: it replaces `speechSynthesis` /
  `SpeechSynthesisUtterance` with a recorder (`window.__spoken`, `window.__fakeSpeech`) and the
  suites assert on that instead of the OS voice (BM voice for BM items, English voice for English
  passages). Any new harness that opens a console or browser context does the same — do not drop
  the TTS assertions to get quiet, and do not rely on `--mute-audio`.

## Deploy

- **Live:** <https://jom-belajar.vercel.app> — Vercel project `jom-belajar`, team
  `syafiq-naims-projects`.
- **GitHub:** <https://github.com/suyyaf/jom-belajar> (public, `main`).
- Git-connected: push to `main` is the production deploy. First deploy was
  `npx vercel deploy --prod --yes` on 2026-12-22, which also created the project + GitHub link.
- Version is readable on the live site from `/sw.js` (`const CACHE = 'jom-belajar-v0.5.0'`);
  Vercel 404s `/package.json`.
- Verify a deploy: `node tests/e2e.mjs https://jom-belajar.vercel.app` (237 checks) and
  `node tests/security.mjs https://jom-belajar.vercel.app` (45 checks incl. the response headers).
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
next time it is edited by hand (current numbers are in the Gate and Deploy sections above; the
reading mode is in `docs/CONTENT-SCHEMA.md` §3 and README; the content review is in README
*Semak kandungan*).
