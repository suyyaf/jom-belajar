# Jom Belajar — Tahun 1

A learning app for a Malaysian 7-year-old starting Tahun 1 on 4 January 2027 — the first cohort
of **KP2027 (Kurikulum Persekolahan 2027)**. Reading, counting and getting to know the world,
in Bahasa Melayu, built from the official KPM curriculum documents.

Plain static site: no build step, no framework, no server, no accounts. Progress lives in
`localStorage` on the device.

**Live:** <https://jom-belajar.vercel.app> · **Code:** <https://github.com/suyyaf/jom-belajar>
(public, `main`; the Vercel project is Git-connected, so a push to `main` deploys production).

## Run it

```bash
npm install        # playwright only (dev dependency, for the e2e suite)
npm start          # http://localhost:4173
```

## What is in it

| | |
|---|---|
| **Subjects** | Bahasa Melayu, Matematik, English, Alam dan Manusia |
| **Year** | Tahun 1 only (see *Curriculum* below) |
| **Question types** | `mcq` (pick an answer) · `listen` (hear it, then pick) · `type` (type the answer) · `trace` (finger-trace a letter or digit on canvas) |
| **Audio** | Browser speech synthesis (Bahasa Melayu voice when the device has one, else Indonesian; English passages use an English voice). A `speak` phrase (257 of 558 items) and an `audio` field for a recorded clip later (512 of 558, all `null`; the rest omit the field) are both optional per the schema — TTS text is never baked into the data. |
| **Profiles** | One per child: name, avatar, Tahun 1. Stored locally. |
| **Daily task** | 10 mixed-subject questions, deterministic per child per day, about 10 minutes. The day's set is fixed once generated and resumes where it stopped. |
| **Free practice** | Per subject, 8 questions, no sticker (stickers are only for finishing the day). |
| **Baca (reading)** | 18 short passages — 10 Bahasa Melayu, 8 English — each read aloud with a `Baca` button, 2–4 new words with child-sized meanings, and 3 comprehension questions with `explain` feedback. Its own screen, separate from the daily set. |
| **Rewards** | A sticker per finished day (30 in the album), a day streak. No timers, no failure states — a missed item just comes back. |
| **Parent gate** | ⚙️ asks a multiplication question, then opens progress, daily size (6/10/14), auto-read toggle, an extra-round unlock and profile deletion (two-step confirm). A soft gate, not a security boundary — see *Privacy & security*. |

### The daily set

`js/scheduler.js` is pure logic and has its own unit tests.

- A child's item record moves through boxes 0–4. Correct → up a box and the item is not asked
  again for 1, 2, 4 or 8 days (`INTERVALS`). Wrong → box 0, due today — it is due again the next
  day and keeps returning until answered right.
- The daily set takes up to 40 % of each subject's quota from **due** items (oldest first) —
  and at least one whenever a due item exists, so a small quota still reviews (English and
  Alam dan Manusia at size 10; every subject at size 6). Then fills from **never-seen** items,
  then from seen-but-not-due. Subject quotas:
  BM 3 · Matematik 3 · English 2 · Alam dan Manusia 2 (scaled to the configured size).
- Selection is seeded by `profileId + date`, so reloading gives the same set. Quitting mid-day
  keeps the day record and `Sambung` queues only the unanswered questions.
- A wrong answer inside a session is re-asked once at the end of that session. The score is the
  **first** attempt: a missed-then-corrected question shows as e.g. `9 daripada 10 betul` plus
  `1 soalan diulang`, never `Semua betul!`.
- Finishing the daily set bumps the streak and mints a sticker that the child does not own yet.
  Closing the tab on the final feedback and pressing `Sambung` does the same as finishing: it
  mints the same sticker, bumps the streak and shows the summary.

### Reading mode (Baca)

`data/reading/t1-bm.json` (10 passages) and `data/reading/t1-bi.json` (8 passages) hold original
short texts written for Tahun 1 — 33–74 words, sentence by sentence for a 7-year-old, every one
tied to a **reading** standard (`3.x`) of its subject. Each passage carries 2–4 "Perkataan baharu"
entries (the word printed verbatim in the text plus a child-sized meaning) and **3 comprehension
questions** (`mcq` or `type`, with `explain`).

- The passage screen shows the text at 22px (24px on a desktop), a `🔊 Baca` button that reads the
  whole passage with the same speech-synthesis voice handling as the questions (English passages
  get an English voice), the new-word list (each word row also reads itself aloud) and
  `Jawab soalan →`.
- While a question is open, the story stays above it so the child can look back; on the feedback
  sheet the story steps aside so the sticky sheet cannot cover the options.
- A miss says "Belum tepat" and the question comes back at the end of the sitting — no timers, no
  failure states, and the summary counts the **first** attempt (a retry never rewrites it).
- Progress lives in the existing `localStorage` schema under `data.reading[passageId]`
  (`{ answers: { questionId: bool }, done, lastRead }`). The key stays `jom-belajar:v1`, schema 1:
  the bucket is created on read, so a profile written before reading existed keeps its day,
  streak and stickers. Reopening a half-answered passage queues only the unanswered questions;
  a finished passage can be read and answered again without touching the stored first attempts.
- Reading questions never enter the daily pool — the daily set is still the same 10 mixed items —
  and reading awards no sticker (stickers stay the reward for finishing the day).
- English has no Language Arts standard codes in the BPK document (that component is uncoded,
  p.42), so English questions are coded to Reading Skill `3.x`; see `docs/CONTENT-SCHEMA.md`.

### Tracing

`js/trace.js` rasterises the glyph to a 200×200 mask, dilates it by a tolerance corridor and
scores the child's strokes: **coverage** of the glyph ink and **spill** outside the corridor.
Pass is `coverage ≥ 0.6` and `spill ≤ 0.35`. Measured over all 45 distinct glyphs in the
banks (digits, capitals, lowercase letters and BM suku kata): a real trace passes 45/45; a corner
scribble, a straight line or a circle fails — except that a vertical line passes `I` and `l`,
which *are* vertical lines. The e2e suite sweeps every trace glyph in the banks on every run.

## Curriculum

Topic maps are extracted from the official BPK/KPM documents, not from memory or from news
coverage, and every standard in them is a printed code with its page number:

| Subject | Document (KP2027, Tahun 1) | Standards |
|---|---|---|
| Bahasa Melayu (SK) | Dokumen Kurikulum Bahasa Melayu SK Tahun 1 | 26 |
| Matematik | Dokumen Kurikulum Matematik Tahun 1 | 30 |
| Bahasa Inggeris (SK) | Dokumen Kurikulum Bahasa Inggeris SK Tahun 1 | 27 |
| Alam dan Manusia | Dokumen Kurikulum Alam dan Manusia: Pembelajaran Bersepadu Tahun 1 | 83 |

- Documents: <https://bpk.moe.gov.my/kurikulum/kp2027/dokumen-kurikulum/sekolah-rendah/tahun-1>
- Extracted text lives in `sources/kp2027/tahun-1/`; `sources/kp2027/MANIFEST.json` records the
  exact URL and sha256 of each PDF.
- Topic maps: `data/curriculum/t1-<subject>.json`.

**Tahun 2 and Tahun 3 do not exist yet.** As of 2026-12-21 the BPK portal has only
`sekolah-rendah/tahun-1` (`tahun-2` and `tahun-3` return HTTP 404) and MOE says documents are
uploaded in stages. The app shows Tahun 2/3 as "akan datang" rather than inventing a syllabus.

**What the topic maps do not cover** (recorded in each file's `notes` field):

- Bahasa Inggeris has two uncoded components — **Language Arts** (5 learning-content points,
  p.42) and **Language Awareness** (grammar/vocabulary list, p.44). They carry no numbered
  standard pembelajaran code, so they are not in the map. Codes 2.3.1, 4.3.1 and 4.3.2 are
  printed "No Learning Standard." and kept verbatim.
- Bahasa Melayu has an uncoded **Aspek Seni Bahasa** section (p.47) and six suggested teaching
  themes; neither carries standard codes.

Cross-checked against the vault note `Research/KP2027 Tahun 1 topic map.md` (2026-12-21):
Matematik 7 themes / 12 subthemes, Alam dan Manusia 6 themes / 8 subthemes, both match.

**Question depth.** Every standard that carries a learning-standard text has **at least 3 items**
(authored 2026-12-22). 163 of the 166 standards are taught standards; the three English codes the
BPK document prints as "No Learning Standard." (2.3.1, 4.3.1, 4.3.2) carry no items — there is
nothing in the document to test, and inventing one would be invented curriculum.

| Subject | Standards | Taught | Items | Fewest items on any standard |
|---|---|---|---|---|
| Bahasa Melayu | 26 | 26 | 98 | 3 |
| Matematik | 30 | 30 | 116 | 3 |
| Bahasa Inggeris | 27 | 24 | 90 | 3 |
| Alam dan Manusia | 83 | 83 | 254 | 3 |
| **Total** | **166** | **163** | **558** | |

`tests/unit.mjs` fails if a taught standard drops below 3 items, so the rule survives future
edits. Item types: 247 `mcq`, 129 `type`, 108 `listen`, 74 `trace`.

When BPK publishes Tahun 2: drop its extracted text into `sources/kp2027/tahun-2/`, add
`data/curriculum/t2-<subject>.json`, `data/items/t2-<subject>.json` (same schemas), and teach
`js/app.js` to pick files by the profile's `year`.

## Tests

```bash
npm run check       # topic maps, item banks, reading passages, content audit
npm run test:unit   # node --test tests/unit.mjs   (31 tests: scheduler, store, reading, data integrity)
npm run test:e2e    # tests/e2e.mjs                (99 checks in a real browser)
node tests/security.mjs [url]   # 38 checks: escaping, malformed storage, egress, headers
npm test            # check + unit + e2e
```

`npm run check` runs `scripts/validate-topics.mjs`, `scripts/validate-items.mjs`,
`scripts/validate-reading.mjs` and `scripts/audit.mjs` (duplicate prompts, listen-item answer
leaks, answer-position spread after shuffling, arithmetic answer keys recomputed, per-code
coverage, reading word counts and reading-standard coverage).

`tests/e2e.mjs` starts the static server itself if it is not already running, then plays a
whole daily session in Chromium at 390×844 — answering mcq, typing, and **drawing a real
stroke on the trace canvas with the mouse** — through to the sticker, then the parent gate,
an extra round with a wrong answer that must come back, free practice, a mid-day quit and
resume, and a desktop layout pass. It also walks the **Baca** path: home → Baca list (18
passages) → a BM passage → read aloud → `Jawab soalan` → a wrong answer that comes back → the
summary → the stored first attempt, an English passage with a typed answer, a half-answered
passage resumed at the right bar position, and back to home. It also asserts the progress bar
never steps backwards, that a missed-then-corrected question is scored on its first attempt,
and that the feedback sheet does not overlap the question or its options. Add `--shots <dir>`
to save screenshots.

`tests/security.mjs` is the privacy and injection probe (38 checks): it drives `<img onerror>` and
`"><svg onload>` profile names through the form, the profile switcher, the parent gate, the
session, the summary and the album; feeds the app corrupt and tampered `localStorage` records;
records every request a full daily session makes; and checks the response security headers.
Run it against the live site after a deploy: `node tests/security.mjs https://jom-belajar.vercel.app`.

## Privacy & security

- **Nothing leaves the device.** No accounts, no backend, no analytics, no third-party fonts or
  scripts. A full daily session makes zero requests outside the site's own origin.
- **What is stored on the device** (`localStorage`, key `jom-belajar:v1`, schema 1): the child's
  first name and chosen avatar, each item's box and due date, each day's set and answers, the
  streak, the earned stickers, each passage's first-attempt answers, and the parent settings
  (daily size, auto-read). Nothing else. Clearing site data deletes all of it.
- **Headers** — `vercel.json` (mirrored by `scripts/serve.mjs`, which reads the same file, so the
  e2e suite runs under the real policy): a strict `Content-Security-Policy` (`default-src 'self'`,
  `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`;
  `style-src` allows `'unsafe-inline'` because the views use inline `style` attributes),
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a
  `Permissions-Policy` with camera, microphone, geolocation, payment, usb, bluetooth and serial
  off. HSTS is added by Vercel.
- **Escaping.** Every interpolation into `innerHTML` goes through `esc()`, or is a value from this
  repo's own `data/*.json`. A tampered `localStorage` record is repaired or dropped in
  `store.profileData` instead of throwing.
- **The parent gate is a soft gate**, not a security boundary: it is one multiplication question
  in the same page, and anyone with the browser devtools can bypass it. It keeps a 7-year-old out
  of the settings; nothing behind it is secret (it changes local settings and deletes a local
  profile).
- **Service worker** (`sw.js`): caches same-origin GETs only, never cross-origin, and the cache
  name carries the app version — bump both together. The question banks are fetched with
  `cache: 'no-cache'` and go network-first, so an edited bank is never served stale.
- **Runtime dependencies: none.** `playwright` is a dev dependency pinned to an exact version
  (`1.64.0`) with a committed `package-lock.json`; `npm audit` reports 0 vulnerabilities.

## Layout

```
index.html              app shell
css/app.css             design tokens + all styles
js/app.js               views, routing, session state
js/store.js             localStorage profiles/progress (pure, unit-tested)
js/scheduler.js         daily set, spaced repetition, streak, stickers (pure, unit-tested)
js/quiz.js              answer checking + deterministic choice shuffle
js/trace.js             glyph mask + stroke scoring + canvas wiring
js/speech.js            speech synthesis wrapper (BM voice, English voice for BI passages)
js/reading.js           reading passage logic: first attempt, resume, passage state (pure, unit-tested)
data/curriculum/        KP2027 Tahun 1 topic maps
data/items/             question banks (558 items)
data/reading/           reading passages (10 BM + 8 English, 3 comprehension questions each)
sources/kp2027/         extracted curriculum documents + manifest
scripts/                validators, content audit, static server
tests/                  unit + e2e + security probe
vercel.json             response security headers (CSP, nosniff, referrer, permissions)
docs/CONTENT-SCHEMA.md  the JSON schemas (topic map, question bank, reading passages)
```

## Known limits (v0.2)

- Tahun 1 only — Tahun 2/3 wait on KPM.
- The Bahasa Melayu voice is whatever the device has; recorded audio is the upgrade path
  (`audio` field already in the schema). Reading passages use browser speech only.
- No stroke-order arrows on the trace guide: the guide shows the letter shape and a start dot.
- Reading passages and their questions are authored, not teacher-reviewed. `npm run check`
  enforces the structure (reading-standard coverage, word counts, new words printed in the text,
  duplicate prompts, answer-position spread); it cannot judge whether a distractor is
  pedagogically good.
- Reading progress shows a passage as siap once its 3 questions have been answered once; there
  is no per-passage mastery model and reading does not feed the daily spaced-repetition boxes.
- The parent gate is a soft gate, not a security boundary (see *Privacy & security*).
- GitHub's Dependabot alerts and branch protection are repo settings, not code — see
  `docs/PROJECT-FACTS.md` for their state.
