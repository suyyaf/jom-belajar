# Jom Belajar — Tahun 1

A learning app for a Malaysian 7-year-old starting Tahun 1 on 4 January 2027 — the first cohort
of **KP2027 (Kurikulum Persekolahan 2027)**. Reading, counting and getting to know the world,
in Bahasa Melayu, built from the official KPM curriculum documents.

Plain static site: no build step, no framework, no server, no accounts. Progress lives in
`localStorage` on the device. Installable as a PWA (Android, iPad, desktop) and works offline
after one online open — see *Pasang di tablet* below.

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
| **Question types** | `mcq` (pick an answer) · `listen` (hear it, then pick) · `type` (type the answer) · `trace` (finger-trace a letter or digit on canvas, guided stroke by stroke through a numbered stroke order) |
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

- The passage screen shows the text at 22px (24px on a desktop) with every curated *Perkataan
  baharu* highlighted inline (`<mark class="word-hl">` — the text still reads identically to the
  source), a `🔊 Baca` button that reads the whole passage with the same speech-synthesis voice
  handling as the questions (English passages get an English voice), the new-word list (each word
  row also reads itself aloud) and `Jawab soalan →`.
- On the list, unread passages carry a `›` chevron in place of a status pill; from 680px wide the
  list lays out in two columns so the English passages sit above the fold, and from 640px the
  `Baca` button is an audio-sized control (`align-self: flex-start`) instead of a full-width
  banner.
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

**Stroke order.** Every trace glyph has an ordered stroke plan in `js/strokes.js`: 1–5 strokes,
each a short list of waypoints in the glyph's own ink bounding box (0–1, top-left to
bottom-right) in the order a Tahun 1 child writes them — the stem of a `b` before its bowl, the
two bowls of a `B`, the three bars of an `E`, the dot of an `i` after its stem. 47 glyphs, 99
strokes. The plan is intent, not geometry: `strokePaths(mask, plan)` in `js/trace.js` snaps each
waypoint onto the *middle* of the ink of the same `fitGlyphFont` rasterisation the child is
scored against (an ink depth field, so a guide runs down the centre of a stroke and never along
its edge) and joins consecutive waypoints along the ink ridge — a walk that only visits ink
pixels, so it cannot leave the glyph or cut across the counter of an `o`; the walk is then
resampled to evenly spaced points, each pulled onto the nearest ink pixel. Audit numbers: over
all 47 glyphs every guide point is on the ink and no walk enters a counter — a straight segment
between two resampled points can clip a concave edge by about 1 px on one glyph (`ka`), which is
invisible under a 16 px track. One plan therefore works in whatever font the device renders, and
guide and scoring mask cannot drift apart.

*Provenance: this is letter-formation guidance generated from the glyph geometry and written
from how a Tahun 1 child is taught to form the letter. It is **not a KPM standard** — no KP2027
learning standard covers stroke order, so there is no printed source, and the app does not label
it "KPM". Treat it as guidance, not a ruling.*

**On screen.** The canvas draws the glyph outline and every stroke as a numbered route, and
highlights the stroke the child is up to: a green badge with its number, a translucent green
track down the middle of the stroke, a direction arrowhead and a comet dot that runs the track on
a loop. Strokes still to come are numbered dotted tracks; strokes already traced go faint. The
hint reads "Mulakan di nombor 1.",
then "Seterusnya: nombor 2." after each swipe, and "Bagus! Tekan Siap!" once every stroke has
been traced; `Padam` puts the guide back on stroke 1. Guidance only — the child may swipe
anywhere, in any number of strokes, and `Siap!` scores the whole glyph against the unchanged
coverage/spill thresholds. `prefers-reduced-motion` drops the comet and the animation and keeps
the static numbered routes. The hint itself is a green pill framing the copy, and from 720px
wide the canvas displays at 360px while `mountTrace` keeps its 320px internal coordinate buffer
and scoring unchanged.

The plans are checked twice. `tests/unit.mjs` asserts the table covers exactly the glyphs the
trace items use (a new trace item without a plan fails the gate) and pins the resolver on
synthetic glyphs: a bar, a ring (the loop must go round it, not across it) and a three-stroke
`H`-shaped mask. `tests/e2e.mjs` resolves all 47 real glyphs in Chromium and asserts, against
the scoring mask: no waypoint lands in white space; every point of every stroke is on the
glyph's ink; the strokes together cover the glyph (worst case 0.83); no stroke is redundant
(dropping any one lowers coverage); and no guide stroke jumps more than 12 mask px.
`scripts/stroke-check.mjs` prints that same report per glyph while authoring one — `--art` for
an ASCII view, `--dirs` for each stroke's start and end, `--density` for an ink-density grid.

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

### UI polish (v0.6.1)

Implemented from the UI/UX review at `docs/UI-REVIEW.md` (reviewed `v0.6.0`; the plan is the
record, this is what landed):

- **Listen questions** (`item.type === 'listen'`) show a centred `🔊 Dengar semula` button
  (`#listenAgain`) inside the question card; the top-bar `#sayBtn` stays for habitual use. Both
  call `sayItem`.
- **Question card**: `.q-art` is a centred warm stage at 54px (64px from 720px); from 720px wide
  `.session` stops stretching to the viewport and `.q` keeps `min-height: 360px`; typed answers
  show `placeholder="Taip jawapan…"`.
- **Trace**: `.trace-hint` is a green pill; from 720px the canvas displays at 360px with the
  internal 320px buffer and scoring untouched.
- **Baca**: new words are marked inline (`<mark class="word-hl">` via `highlightPassageText`);
  unread passage cards show a `›` chevron; 2-column list from 680px; `#readAloud` is not
  full-width from 640px.
- **Album**: `.album-bar` progress bar (`role="progressbar"`), die-cut `.sticker-art` shadow on
  owned stickers, numbered empty slots 1..30, and owned cells are `<button>`s that bounce
  (`.is-pop`) and toast `✨ Pelekat #n: …` on tap. The home done-state card is `.daily-sticker`
  (no inline style).
- **Welcome**: avatar legend reads `Pilih kawan`; the selected chip gets an orange border, raised
  lip and shadow.
- **Parent**: daily-size chips in a one-row `.size-chips` grid; accuracy pill is green
  (`.is-done`) at ≥ 80 %, amber (`.is-try`) below, neutral when `Tiada cubaan`; delete-profile is
  `.btn-danger` (armed state `.is-confirm`); `#revQuery` is sticky inside the review pane.
- Docs screenshots in `docs/screenshots/` were refreshed from a real v0.6.1 run.

### UI review follow-up (v0.6.2)

A second pass over the same plan (57 fresh screenshots at 390×844, 768×1024 and 1280×800; see
`docs/UI-REVIEW.md` Part 4) fixed five things the plan's acceptance checks had missed:

- **Welcome**: the 5-column avatar grid was 4px wider than the card's content box at 390px and the
  last column overhung the card (the chip kept the UA button padding/min-width, so the `1fr`
  tracks could not shrink). Chips are 54px and fit; `.avatar-grid` is capped at 460px so tablet
  and desktop chips no longer balloon to 126/148px tiles.
- **Typed answers**: at 390px the 26px placeholder was clipped to "Taip jawap"; only the
  placeholder shrinks below 440px, the typed answer stays 26px.
- **Album**: grid columns now divide 30 (3 / 5 / 6 / 10) so no viewport ends on a ragged last row.
- **Navigation**: a new screen starts at the top (`screenKey()` in `render()`), so opening *Semak
  kandungan* from the bottom of the parent page no longer lands mid-list.
- The done-card parent note wraps balanced instead of stranding "⚙️." on its own line.
- Docs screenshots in `docs/screenshots/` were refreshed from a real v0.6.2 `--shots` run.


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
npm run test:unit   # node --test tests/unit.mjs   (46 tests: scheduler, store, reading, progress, review, trace, PWA files, data integrity)
npm run test:e2e    # tests/e2e.mjs                (316 checks in a real browser, incl. PWA install + offline)
node tests/security.mjs [url]   # 45 checks: escaping, malformed storage, egress, headers
npm test            # check + unit + e2e
```

**The browser suites are silent.** Headless Chromium's `speechSynthesis` goes to the system voice
(SAPI on Windows) and `--mute-audio` does not silence it, so an e2e run used to read every
question out of the developer's speakers. `tests/fake-speech.mjs` replaces `speechSynthesis` and
`SpeechSynthesisUtterance` with a recording fake on every context before the first page loads:
the app's real TTS path still runs (`js/speech.js` → `spoken.push({ text, lang, voice, rate,
pitch })` in `window.__spoken`), and the suite asserts on that — the question auto-read in the BM
voice, the BM passage in the BM voice, the English passage in the English voice. Any new harness
that opens a browser context must call `await silenceSpeech(ctx)`.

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
quit and resume, a deterministic lowercase-`d` trace day that follows the numbered guide stroke
by stroke (the hint moves on to "nombor 2.", the guide advances to stroke 2 of 2, `Padam` puts it
back on 1, and two swipes along the guide score the glyph),
and a desktop layout pass. It also walks the **Baca** path: home → Baca list (18
passages) → a BM passage → read aloud → `Jawab soalan` → a wrong answer that comes back → the
summary → the stored first attempt, an English passage with a typed answer, a half-answered
passage resumed at the right bar position, and back to home. It also asserts the progress bar
never steps backwards, that a missed-then-corrected question is scored on its first attempt,
that the feedback sheet does not overlap the question or its options, that the parent progress
view is absent before the gate opens (and after a wrong gate answer), and that the trace guide
resolves every glyph's stroke plan onto the glyph's ink (all 47), paints its numbered strokes,
nudges the numbers apart, animates the current stroke while the canvas is empty, and stops
animating under `prefers-reduced-motion`.
It also walks the **content review** behind the gate: the `Perlu ulang` → `Semak soalan` jump
pre-filters to the standard's code, the filter is cleared to all 107 BM items, a card shows
code, standard wording, type, choices, answer and explanation, one BM and one Matematik item
are flagged and stored with today's date, the flagged tab lists only those two, both downloads
are read back and checked field by field (`.json` and `.txt`), the copy button's clipboard text
is read, the clipboard is then forced to fail and the visible fallback box is checked, the page
is reloaded and the gate re-answered wrong-then-right (no review entry before the gate; the
flags survive the reload), and both flags are removed until the export buttons disable.
It also checks the **PWA surface** in its own fresh browser context: the manifest and icons are
served with the right types and sizes, `index.html` carries the iOS metas and the 180×180
`apple-touch-icon`, and with `context.setOffline(true)` the app reloads from the service-worker
cache, plays a whole daily set to the summary, serves the banks offline, refuses uncached
files as network errors, falls back to the shell for an unknown path, keeps a fresh no-cache
fetch ahead of a poisoned cache entry, and replaces the old and a stale cache when a bumped
`CACHE` worker activates.
It also covers the v0.6.1 UI pass: the `Dengar semula` button on a seeded listen item speaks it
again through the recorded fake and the item still scores through the real options; new words are
marked inline on a BM passage and a desktop English passage while the passage text still matches
the source; unread passage cards show the chevron and the desktop list is 2 columns; the album
progress bar, 1..30 slot numbering, die-cut sticker filter, tap toast and pop class; the
`daily-sticker` home card with no inline style; the one-row size chips, neutral / amber / green
accuracy pills and the armed `btn-danger` delete; and a tablet context (768×1024) that checks the
360px trace canvas over its 320px buffer, the green pill hint, 64px question art and a question
card that no longer stretches to the viewport height.
It also covers the v0.6.2 follow-up: the avatar grid fits inside the card at 390px and the chips
stay ≤ 100px at 1280, the typed-answer placeholder fits its box at 390px (typed text still 26px),
the 30 album slots fill whole rows at phone / tablet / desktop, and a view opened from a 1400px
scrolled parent page starts at the top.
Add `--shots <dir>` to save screenshots.

`tests/security.mjs` is the privacy and injection probe (45 checks): it drives `<img onerror>` and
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
  name carries the app version — bump both together (`tests/unit.mjs` fails if `sw.js` and
  `package.json` drift). `install` precaches the shell, every module, every data file, the
  manifest and the icons; `activate` deletes every other cache. The question banks (and the
  reading/topic JSON) are fetched with `cache: 'no-cache'` and go network-first, so an edited
  bank is never served stale; the fresh response is written back to the cache before the page
  receives it. Offline, a navigation that misses the cache gets `index.html`; any other
  uncached request gets a network error, never `index.html` under a JSON/JS content type.
- **Installable:** `manifest.webmanifest` (`standalone`, `start_url: ./`, `id`, `lang: ms`,
  theme/background `#FFF8EC`, 192 + 512 `any` PNGs, a 512 `maskable` PNG and the SVG),
  `index.html`'s manifest link, a 180×180 `apple-touch-icon.png` and the
  `mobile-web-app-capable` / `apple-mobile-web-app-*` metas. The PNGs are generated from
  `icons/icon.svg` by `scripts/make-icons.mjs` (full-bleed for `maskable` and iOS).
- **Runtime dependencies: none.** `playwright` is a dev dependency pinned to an exact version
  (`1.64.0`) with a committed `package-lock.json`; `npm audit` reports 0 vulnerabilities.

## Pasang di tablet (install + offline)

The site is a PWA: a web manifest, PNG icons, iOS home-screen metas and a service worker
(`sw.js`) that precaches the shell, every module, every data file, the manifest and the icons
under one versioned cache (`jom-belajar-v0.6.2`). After one online open it runs from the
device.

**Android tablet (Chrome or Edge)**
1. Open <https://jom-belajar.vercel.app> in Chrome.
2. Menu `⋮` → **Add to Home screen** (newer Chrome: **Install app**) → **Install**.
3. Open **Jom Belajar** from the home screen once while online — that load fills the cache.
4. Turn on airplane mode and open it again: home, a daily set, Baca and the parent view all work.

**iPad (Safari)**
1. Open <https://jom-belajar.vercel.app> in Safari.
2. **Share → Add to Home Screen → Add**. Safari ignores manifest icons: it uses
   `icons/apple-touch-icon.png` (180×180) and the `apple-mobile-web-app-*` metas to launch the
   app without browser chrome.
3. Open the home-screen icon once while online, then try it in airplane mode.

**Desktop (Chrome / Edge)**
- Address-bar install icon → **Install**. A plain tab works offline too — same worker, same cache.

**What the automated gate proves** (real Chromium, `npm run test:e2e`)
- `manifest.webmanifest` is served as `application/manifest+json` with `name`, `short_name`,
  `display: standalone`, `start_url`, `lang`, `theme_color`, `background_color` and `id`; the
  192×192 and 512×512 `any` PNGs, the 512×512 `maskable` PNG and the 180×180 `apple-touch-icon`
  return HTTP 200 as `image/png` and their PNG headers carry those exact dimensions; the
  maskable and apple-touch icons are opaque at the corner while the `any` icon keeps
  transparent rounded corners; `index.html` carries the manifest link, the apple-touch-icon
  link and the `mobile-web-app-capable` / `apple-mobile-web-app-*` metas.
- With `context.setOffline(true)`: the worker activates and its cache holds all 29 precached
  assets; a reload opens the app from the cache; a whole 10-question daily set plays to the
  summary and mints a sticker offline; the day survives another reload; the banks are served
  from the cache on both the cache-first and the `no-cache` path; an uncached data file or
  script is a network error, not `index.html`; an unknown navigation path falls back to the
  cached shell.
- Online: a `cache: 'no-cache'` bank fetch goes to the network even when the cache is poisoned
  and replaces the cached copy. A worker installed with a bumped `CACHE` name fills the new
  cache and deletes the previous cache plus a stale leftover — the app still opens offline
  afterwards.

**What it cannot prove — do this by hand on the tablet**
- That Android shows the **Install app** prompt and puts the icon on the home screen.
- That iPadOS **Share → Add to Home Screen** produces the icon and opens a stand-alone window
  (Playwright drives Chromium only — it cannot reach Safari's install sheet).
- That the icon looks right through the tablet launcher's mask, and that the **installed** app
  (not just a browser tab) opens with airplane mode on.

**Caveats.** Progress and the cache live on the device: a tablet low on storage, or someone
clearing site data, can evict them (one online open restores the app; the progress is gone).
Progress does not sync between the tablet and the desktop.

## Layout

```
index.html              app shell
css/app.css             design tokens + all styles
js/app.js               views, routing, session state
js/store.js             localStorage profiles/progress (pure, unit-tested)
js/scheduler.js         daily set, spaced repetition, streak, stickers (pure, unit-tested)
js/quiz.js              answer checking + deterministic choice shuffle
js/trace.js             glyph mask + stroke scoring + stroke-plan resolver + canvas wiring
js/strokes.js           stroke-order guidance for every trace glyph (data; not a KPM standard)
js/speech.js            speech synthesis wrapper (BM voice, English voice for BI passages)
js/reading.js           reading passage logic: first attempt, resume, passage state (pure, unit-tested)
js/progress.js          parent progress aggregation over days + item records (pure, unit-tested)
js/review.js            parent content review: flags, browse filter, text + JSON export (pure, unit-tested)
data/curriculum/        KP2027 Tahun 1 topic maps
data/items/             question banks (572 items)
data/reading/           reading passages (10 BM + 8 English, 3 comprehension questions each)
icons/                  icon.svg + generated PNGs (192, 512, maskable 512, apple-touch 180)
manifest.webmanifest    PWA manifest (standalone, icons, colours)
sw.js                   service worker: versioned precache, network-first data, offline fallback
sources/kp2027/         extracted curriculum documents + manifest
scripts/                validators, content audit, static server, stroke-plan check (`stroke-check.mjs`),
                        icon renderer (`make-icons.mjs`)
tests/                  unit + e2e + security probe + `fake-speech.mjs` (silences the OS voice)
vercel.json             response security headers (CSP, nosniff, referrer, permissions)
docs/CONTENT-SCHEMA.md  the JSON schemas (topic map, question bank, reading passages)
docs/UI-REVIEW.md       UI/UX review of v0.6.0, the plan v0.6.1 followed, and the v0.6.2 follow-up
docs/screenshots/       README screenshots, refreshed from a real v0.6.2 run
```

## Known limits (v0.6.2)

- Tahun 1 only — Tahun 2/3 wait on KPM.
- **Install is verified in Chromium only.** The manifest, icons, metas and offline behaviour are
  tested in Playwright; the actual "Add to Home Screen" / "Install app" tap on an Android tablet
  and an iPad is manual (`Pasang di tablet` above lists the steps and what each check covers).
  Storage eviction by the OS (low space, cleared site data) loses the offline cache and the
  progress — nothing is synced or backed up.
- The Bahasa Melayu voice is whatever the device has; recorded audio is the upgrade path
  (`audio` field already in the schema). Reading passages use browser speech only.
- The stroke order is **guidance, not a KPM standard**: `js/strokes.js` was written from the
  glyph geometry and from how a Tahun 1 child is usually taught to form each letter or digit.
  No KP2027 learning standard covers stroke order, so there is no printed source to check it
  against. Two writers can disagree (whether a `7` is one stroke or two; whether a `5` starts with
  the top bar); the plan the app shows is one defensible order, not a ruling. The guide never
  gates the answer — a child may swipe the glyph any way that covers the ink — so a different
  school order still scores. Stroke *direction* is authored too and no test can prove it is the
  order a teacher would use.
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
