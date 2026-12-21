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
| **Audio** | Browser speech synthesis (Bahasa Melayu voice when the device has one, else Indonesian). A `speak` phrase (161 of 280 items) and an `audio` field for a recorded clip later (234 of 280, all `null`) are both optional per the schema — TTS text is never baked into the data. |
| **Profiles** | One per child: name, avatar, Tahun 1. Stored locally. |
| **Daily task** | 10 mixed-subject questions, deterministic per child per day, about 10 minutes. The day's set is fixed once generated and resumes where it stopped. |
| **Free practice** | Per subject, 8 questions, no sticker (stickers are only for finishing the day). |
| **Rewards** | A sticker per finished day (30 in the album), a day streak. No timers, no failure states — a missed item just comes back. |
| **Parent gate** | ⚙️ asks a multiplication question, then opens progress, daily size (6/10/14), auto-read toggle, an extra-round unlock and profile deletion (two-step confirm). |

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

### Tracing

`js/trace.js` rasterises the glyph to a 200×200 mask, dilates it by a tolerance corridor and
scores the child's strokes: **coverage** of the glyph ink and **spill** outside the corridor.
Pass is `coverage ≥ 0.6` and `spill ≤ 0.35`. Measured over all 41 distinct glyphs in the
banks: a real trace passes 41/41; a corner scribble, a straight line or a circle fails —
except that a vertical line passes `I` and `l`, which *are* vertical lines.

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

When BPK publishes Tahun 2: drop its extracted text into `sources/kp2027/tahun-2/`, add
`data/curriculum/t2-<subject>.json`, `data/items/t2-<subject>.json` (same schemas), and teach
`js/app.js` to pick files by the profile's `year`.

## Tests

```bash
npm run check       # topic maps, item banks, content audit
npm run test:unit   # node --test tests/unit.mjs   (24 tests: scheduler, store, data integrity)
npm run test:e2e    # tests/e2e.mjs                (62 checks in a real browser)
npm test            # all three
```

`npm run check` runs `scripts/validate-topics.mjs`, `scripts/validate-items.mjs` and
`scripts/audit.mjs` (duplicate prompts, listen-item answer leaks, answer-position spread after
shuffling, arithmetic answer keys recomputed, per-code coverage).

`tests/e2e.mjs` starts the static server itself if it is not already running, then plays a
whole daily session in Chromium at 390×844 — answering mcq, typing, and **drawing a real
stroke on the trace canvas with the mouse** — through to the sticker, then the parent gate,
an extra round with a wrong answer that must come back, free practice, a mid-day quit and
resume, and a desktop layout pass. It also asserts the progress bar never steps backwards and
that a missed-then-corrected question is scored on its first attempt. Add `--shots <dir>` to
save screenshots.

## Layout

```
index.html              app shell
css/app.css             design tokens + all styles
js/app.js               views, routing, session state
js/store.js             localStorage profiles/progress (pure, unit-tested)
js/scheduler.js         daily set, spaced repetition, streak, stickers (pure, unit-tested)
js/quiz.js              answer checking + deterministic choice shuffle
js/trace.js             glyph mask + stroke scoring + canvas wiring
js/speech.js            speech synthesis wrapper
data/curriculum/        KP2027 Tahun 1 topic maps
data/items/             question banks (280 items)
sources/kp2027/         extracted curriculum documents + manifest
scripts/                validators, content audit, static server
tests/                  unit + e2e
docs/CONTENT-SCHEMA.md  the two JSON schemas
```

## Known limits (v0.1)

- Tahun 1 only — Tahun 2/3 wait on KPM.
- The Bahasa Melayu voice is whatever the device has; recorded audio is the upgrade path
  (`audio` field already in the schema).
- No stroke-order arrows on the trace guide: the guide shows the letter shape and a start dot.
- Content is authored, not teacher-reviewed. `npm run check` catches structural faults; it
  cannot judge whether a distractor is pedagogically good.
