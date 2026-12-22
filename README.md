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
| **Question types** | `mcq` (pick an answer) · `listen` (hear it, then pick) · `type` (type the answer) · `trace` (finger-trace a letter or digit on canvas, with a numbered start point and a ghost first stroke) |
| **Audio** | Browser speech synthesis (Bahasa Melayu voice when the device has one, else Indonesian; English passages use an English voice). A `speak` phrase (257 of 572 items) and an `audio` field for a recorded clip later (526 of 572, all `null`; the rest omit the field) are both optional per the schema — TTS text is never baked into the data. |
| **Profiles** | One per child: name, avatar, Tahun 1. Stored locally. |
| **Daily task** | 10 mixed-subject questions, deterministic per child per day, about 10 minutes. The day's set is fixed once generated and resumes where it stopped. |
| **Free practice** | Per subject, 8 questions, no sticker (stickers are only for finishing the day). |
| **Baca (reading)** | 18 short passages — 10 Bahasa Melayu, 8 English — each read aloud with a `Baca` button, 2–4 new words with child-sized meanings, and 3 comprehension questions with `explain` feedback. Its own screen, separate from the daily set. |
| **Rewards** | A sticker per finished day (30 in the album), a day streak. No timers, no failure states — a missed item just comes back. |
| **Parent gate** | ⚙️ asks a multiplication question, then opens the **progress view** (per subject, per standard, weakest standards, last 7 days), a **content review** of all 572 items (flag "Perlu disemak", list the flagged ones, export them for a teacher), daily size (6/10/14), auto-read toggle, an extra-round unlock and profile deletion (two-step confirm). A soft gate, not a security boundary — see *Privacy & security*. |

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
Pass is `coverage ≥ 0.6` and `spill ≤ 0.35`. Measured over all **47** distinct glyphs in the
banks (digits, capitals, lowercase letters and BM suku kata): a real trace passes 47/47; a corner
scribble, a straight vertical line, a straight horizontal line and a circle each fail all 47.
The e2e suite re-runs that sweep (positive and all four negative patterns) on every run.

**Stroke guidance.** The trace screen shows "Mulakan di nombor 1." and the guide canvas draws a
numbered green start badge at the glyph's first ink pixel plus a ghost first stroke: a dashed
route down the *middle* of the stroke with a fixed arrowhead on its first step and a comet dot
that runs the route on a loop (`prefers-reduced-motion` drops the animation and shows a static
cue). The route comes from `firstStrokeLeg(mask)`: a walk that starts at the mask's own `start`
point, steps 18 mask px at a time, and at each step picks the ink pixel ahead that is deepest
inside a stroke (BFS distance field), so it follows the stroke's centre line instead of hugging
an edge or cutting across the counter. Guide and scoring mask are the same `fitGlyphFont`
rasterisation — nothing is rendered twice. The animation stops as soon as the child touches the
canvas and returns on `Padam`.

**Confusable pairs.** Where the Tahun 1 standards care about letter shape — Bahasa Melayu 4.1.2
(membentuk dan menekap abjad dengan betulnya) and 3.1.1 (mengenal, mengecam simbol dan abjad),
English 4.1.2 (form letters) and 3.1.1 (recognise letter shapes) — the banks contrast b/d, m/n
and p/q: new trace items for lowercase `b`, `d`, `p`, `q`, `m`, `n` (BM) and `q`, `n` (English),
each prompt naming the feature that tells the pair apart ("garis tingginya di sebelah kanan",
"The tail goes down on the right"), plus discrimination `mcq` items for the same pairs.

### Parent progress view

Behind the parent gate (⚙️ → multiplication question), computed on the device from data that is
already stored — no network, no accounts. `js/progress.js` is pure and unit-tested:

- **Last 7 days** (`today − 6 … today`): days completed, questions answered (first attempts in
  `days[date].answers`), stickers earned. Days outside the window are ignored.
- **Per subject**: items seen (item records present in `data.items`), first-attempt accuracy and
  attempts, and a per-standard list — printed code, the standard's wording from
  `data/curriculum/`, seen count, first-attempt `correct/attempts · %`, and last seen date.
  Accuracy is lifetime; `data.items` alone never counts as an attempt (practice and extra rounds
  write item records but not day answers, so they show as "seen" only).
- **Perlu ulang**: the weakest standards by first-attempt accuracy, requiring at least
  **3 first attempts** so one miss on one attempt never tops the list; sorted lowest first, max 6.
- A subject with no first attempts shows "Tiada cubaan" / "Belum ada cubaan pertama" rather
  than a misleading 0 %.

First attempts only: `days[date].answers` gets exactly one entry per item per day (a retry adds
nothing), so a retry is never counted twice. The view is rendered only in the `parent` view — the
child's screens never contain it; `tests/e2e.mjs` asserts it is absent before the gate opens
and after a wrong gate answer.

### Semak kandungan (parent content review)

The 572 items were authored by agents and have **not** been checked by a teacher. Behind the
parent gate, `parent` → **Semak kandungan** → `review` view (never reachable from the child's
screens) lets a parent or teacher go through them:

- **Browse by subject** — 4 subject chips (BM 107 · Matematik 116 · English 95 · Alam dan Manusia
  254), a search box (matches id, code, prompt, answer, explanation or the printed standard
  wording), and a card per item: id, printed standard code, the standard's wording from
  `data/curriculum/`, type in words, prompt, choices (mcq/listen), answer and explanation.
- **Flag** — one "Perlu disemak" toggle per card (`aria-pressed`). The flag is stored on the
  device as `review.flags[itemId] = 'YYYY-MM-DD'` (day it was marked). **Perlu ulang** rows in
  the progress view also carry a `Semak soalan →` link that opens the review pre-filtered to
  that standard's code — the quickest way to look at the items behind a weak standard. Nothing
  was added to the child's session or summary.
- **Flagged list + export** — the `Perlu disemak (n)` tab lists only the flagged items (each
  card names its subject — the list mixes all four) and
  offers three client-side exports: **Salin teks** (clipboard), **Muat turun .txt** (a plain
  message for WhatsApp/email) and **Muat turun .json** (`jom-belajar-semak-<date>.json`, one row
  per item with id, subject, code, standard wording, type, prompt, choices, answer, explain,
  flaggedOn). The downloads are Blob URLs from the page itself — no network request, and the
  e2e suite downloads both under the real CSP. If the clipboard is refused the same text is
  shown in a visible, pre-selected text box with a hint to copy it by hand.
- `js/review.js` is pure and unit-tested: `toggleFlag`, `reviewItems` (the browse filter),
  `flaggedEntries` (bank order, stale ids skipped, standard wording attached), `exportText`,
  `exportJson`. Flags live on the state next to `profiles`/`data`, **not** inside a profile's
  bucket: a flag is about the content, not the child — deleting a profile keeps the list. Still
  `jom-belajar:v1`, schema 1 (additive field, repaired on read in `store.reviewFlags` like
  `profileData`; an older record gains an empty bucket).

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
| Bahasa Melayu | 26 | 26 | 107 | 3 |
| Matematik | 30 | 30 | 116 | 3 |
| Bahasa Inggeris | 27 | 24 | 95 | 3 |
| Alam dan Manusia | 83 | 83 | 254 | 3 |
| **Total** | **166** | **163** | **572** | |

`tests/unit.mjs` fails if a taught standard drops below 3 items, so the rule survives future
edits. Item types: 253 `mcq`, 129 `type`, 108 `listen`, 82 `trace` (47 distinct glyphs).

When BPK publishes Tahun 2: drop its extracted text into `sources/kp2027/tahun-2/`, add
`data/curriculum/t2-<subject>.json`, `data/items/t2-<subject>.json` (same schemas), and teach
`js/app.js` to pick files by the profile's `year`.

## Tests

```bash
npm run check       # topic maps, item banks, reading passages, content audit
npm run test:unit   # node --test tests/unit.mjs   (42 tests: scheduler, store, reading, progress, review, trace, data integrity)
npm run test:e2e    # tests/e2e.mjs                (217 checks in a real browser)
node tests/security.mjs [url]   # 44 checks: escaping, malformed storage, egress, headers
npm test            # check + unit + e2e
```

`npm run check` runs `scripts/validate-topics.mjs`, `scripts/validate-items.mjs`,
`scripts/validate-reading.mjs` and `scripts/audit.mjs` (duplicate prompts, listen-item answer
leaks, answer-position spread after shuffling, arithmetic answer keys recomputed, per-code
coverage, reading word counts and reading-standard coverage).

`tests/e2e.mjs` starts the static server itself if it is not already running, then plays a
whole daily session in Chromium at 390×844 — answering mcq, typing, and **drawing a real
stroke on the trace canvas with the mouse** — through to the sticker, then the parent gate and
the **parent progress view** (the 7-day tiles against the day record, every subject block, the
standard rows matching the day's item codes, the empty Perlu ulang, and — on a profile with
two seeded earlier missed days — the weakest-standard list and the 7-day window excluding a day
ten days back), an extra round with a wrong answer that must come back, free practice, a mid-day
quit and resume, a deterministic lowercase-`d` trace day that checks the stroke guidance hint,
and a desktop layout pass. It also walks the **Baca** path: home → Baca list (18
passages) → a BM passage → read aloud → `Jawab soalan` → a wrong answer that comes back → the
summary → the stored first attempt, an English passage with a typed answer, a half-answered
passage resumed at the right bar position, and back to home. It also asserts the progress bar
never steps backwards, that a missed-then-corrected question is scored on its first attempt,
that the feedback sheet does not overlap the question or its options, that the parent progress
view is absent before the gate opens (and after a wrong gate answer), and that the trace guide
paints its numbered start point, draws its ghost first stroke on the mask's ink and animates.
It also walks the **content review** behind the gate: the `Perlu ulang` → `Semak soalan` jump
pre-filters to the standard's code, the filter is cleared to all 107 BM items, a card shows
code, standard wording, type, choices, answer and explanation, one BM and one Matematik item
are flagged and stored with today's date, the flagged tab lists only those two, both downloads
are read back and checked field by field (`.json` and `.txt`), the copy button's clipboard text
is read, the clipboard is then forced to fail and the visible fallback box is checked, the page
is reloaded and the gate re-answered wrong-then-right (no review entry before the gate; the
flags survive the reload), and both flags are removed until the export buttons disable.
Add `--shots <dir>` to save screenshots.

`tests/security.mjs` is the privacy and injection probe (44 checks): it drives `<img onerror>` and
`"><svg onload>` profile names through the form, the profile switcher, the parent gate, the
parent progress view, the content-review view, the session, the summary and the album; checks
that no review entry or flag control is in the DOM behind the gate and that tampered
`review.flags` are repaired, feeds the app corrupt and tampered `localStorage` records;
records every request a full daily session makes; and checks the response security headers.
Run it against the live site after a deploy: `node tests/security.mjs https://jom-belajar.vercel.app`.

## Privacy & security

- **Nothing leaves the device.** No accounts, no backend, no analytics, no third-party fonts or
  scripts. A full daily session makes zero requests outside the site's own origin.
- **What is stored on the device** (`localStorage`, key `jom-belajar:v1`, schema 1): the child's
  first name and chosen avatar, each item's box and due date, each day's set and answers, the
  streak, the earned stickers, each passage's first-attempt answers, the parent settings
  (daily size, auto-read), and the parent's content-review flags (item id → date marked).
  Nothing else. Clearing site data deletes all of it. The parent progress view stores nothing of
  its own: it is computed in the page from those same records, and the only extra fetch is the
  four topic maps it already ships (`data/curriculum/*.json`, same origin) for the wording of a
  standard. The review export is built and downloaded in the page (a Blob and a hidden anchor) —
  the app never uploads it; sending the file to a teacher is a manual step by the parent.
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
js/progress.js          parent progress aggregation over days + item records (pure, unit-tested)
js/review.js            parent content review: flags, browse filter, text + JSON export (pure, unit-tested)
data/curriculum/        KP2027 Tahun 1 topic maps
data/items/             question banks (572 items)
data/reading/           reading passages (10 BM + 8 English, 3 comprehension questions each)
sources/kp2027/         extracted curriculum documents + manifest
scripts/                validators, content audit, static server
tests/                  unit + e2e + security probe
vercel.json             response security headers (CSP, nosniff, referrer, permissions)
docs/CONTENT-SCHEMA.md  the JSON schemas (topic map, question bank, reading passages)
```

## Known limits (v0.4)

- Tahun 1 only — Tahun 2/3 wait on KPM.
- The Bahasa Melayu voice is whatever the device has; recorded audio is the upgrade path
  (`audio` field already in the schema). Reading passages use browser speech only.
- The trace guide shows a **first-stroke hint**, not a full stroke-order model: the route is
  derived from the rasterised glyph's ink depth, so it shows where to start and which way the
  first stroke goes; it does not know the conventional order of a multi-stroke letter (the bowl
  of a `b` is not animated after the stem).
- Reading passages and their questions are authored, not teacher-reviewed. `npm run check`
  enforces the structure (reading-standard coverage, word counts, new words printed in the text,
  duplicate prompts, answer-position spread); it cannot judge whether a distractor is
  pedagogically good.
- The 572 question-bank items are authored by agents too, not teacher-reviewed — which is what
  the **Semak kandungan** review is for. It lets a parent flag an item and hand a teacher a list,
  but the app cannot judge pedagogy itself, and the export is always a manual step (copy, or a
  downloaded file the parent sends): there is no upload, no email, no account.
- Review flags are per device, not per child: a flag belongs to the item (`review.flags`), so
  switching profile or deleting one keeps the list. A flag whose item id is no longer in the
  banks is ignored — skipped in the list, the counts and the export — and cannot be cleared from
  the UI once the item is gone.
- Reading progress shows a passage as siap once its 3 questions have been answered once; there
  is no per-passage mastery model and reading does not feed the daily spaced-repetition boxes.
- The parent progress view reads first attempts from the daily day records only: free practice,
  extra rounds and reading sittings count as "seen" but not as first attempts, so a child who
  only practises shows no accuracy for those items. Reading comprehension has its own counter
  (n/total passages read).
- The parent gate is a soft gate, not a security boundary (see *Privacy & security*).
- GitHub's Dependabot alerts and branch protection are repo settings, not code — see
  `docs/PROJECT-FACTS.md` for their state.
