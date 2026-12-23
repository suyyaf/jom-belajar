# Jom Belajar — UI/UX Design Review & Prioritised Implementation Plan

**Reviewed build:** `v0.6.0` (`4451603`)  
**Reviewer:** Cibu (`gemini-4-argon` escalated vision pass)  
**Target user:** 7-year-old Malaysian child starting Tahun 1 (KP2027), using the app independently on a tablet (768×1024), phone (390×844), or desktop (1280×800), plus a parent checking progress and reviewing machine-authored items behind the multiplication gate.  
**Screenshot evidence:** 57 settled captures (`waitForTimeout(350)` after `rise` animation) across `phone` (390×844), `tablet` (768×1024), and `desktop` (1280×800) in `C:/Users/syafi/AppData/Local/hermes/profiles/cibu/cache/scratch/review-shots/`.

---

## What Already Works Well (Do Not Break)

1. **Palette & Surface Comfort:** Warm paper background (`#FFF8EC` with subtle `#FF8A3D` polka dots), high-contrast charcoal ink (`#2B2540`), and tactile 3D button lips (`box-shadow: 0 4px 0 ...`) feel warm, approachable, and un-intimidating—like a Malaysian *buku aktiviti* brought to life.
2. **Emotional Safety:** No timers, no red error screens, and gentle `"💛 Belum tepat"` feedback sheets (`phone-04-q-mcq-wrong.png`).
3. **Above-the-Fold Discipline on Phone:** Even the busiest child screens—the `trace` screen (`phone-08-q-trace.png`) and the `Baca` comprehension question with its story reference card (`phone-15-baca-question.png`)—fit within 390×844 without vertical scrolling or sticky-sheet overlap.

---

## Part 1: Design Review — Defects & Improvements (Ordered by Value for the Child)

### P1. `listen` questions have no central "Listen / Replay" affordance inside the question card
- **Evidence:** `phone-05-q-listen.png`, `tablet-05-q-listen.png`
- **What is wrong:** When a `listen` item loads (e.g. *"Dengar dan pilih bunyi apa."*), the card has a single line of text floating in a huge white void and 3 option buttons at the bottom. The only way to replay the audio is the small 52×52 `🔊` icon button in the top-right navigation bar (`#sayBtn`), outside the card and symmetrical to the `✕` quit button. To a 7-year-old, that top-right icon looks like a global mute toggle, and on a tablet it sits far out of thumb reach. If the child misses the initial auto-speak, they do not know where to tap.
- **Why it matters:** Listening items are 108 of the 572 questions (19% of the bank). A child who misses the first spoken prompt is stuck guessing.
- **Fix:** Render a prominent, centered tactile pill button (`#listenAgain`, `.btn.btn-soft. listen-hero`) right inside `.q-head` on `item.type === 'listen'` (or whenever `item.type === 'listen'` is shown) with a large speaker icon and label `🔊 Dengar semula`. Keep `#sayBtn` in the topbar as well so existing tests and habits continue to work.

### P2. Question card (`.card.q`) vertical distribution and small emoji art create a floating void on Tablet & Desktop
- **Evidence:** `tablet-05-q-listen.png`, `tablet-08-q-trace.png`, `desktop-03-q-mcq.png`, `phone-07-q-type.png`
- **What is wrong:**
  1. `.session` sets `min-height: calc(100dvh - 56px)` and `.q` sets `flex: 1`, while `.q-head` uses `flex: 1; justify-content: center`. On a 1024px tall tablet (`tablet-08-q-trace.png`, `tablet-05-q-listen.png`) or 800px desktop (`desktop-03-q-mcq.png`), the question card stretches to 640–824px tall, creating 180–350px of empty white void above and below the prompt.
  2. `.q-art` is `44px` and left-aligned under the prompt (`phone-07-q-type.png` clock emoji `🕙`, `desktop-03-q-mcq.png` cake `🎂`). When a math question asks *"Taip pukul berapa jam ini menunjukkan"*, a 44px inline clock emoji is too small for a 7-year-old to read the hour hand clearly, and left-aligning a lone 44px emoji inside an 824px card looks visually stranded.
- **Why it matters:** Visual items (clocks, counting objects, shapes) need hero-sized art, and tablet/desktop layouts shouldn't stretch a single card into a cavernous white box.
- **Fix:**
  - Cap `.session` height on larger viewports or avoid stretching `.q` endlessly: keep `min-height: calc(100dvh - 56px)` on phone, but on `@media (min-width: 720px)` set `.session { min-height: auto; }` and `.q { flex: 0 1 auto; min-height: 360px; padding: 32px; }`.
  - Scale `.q-art` up to `56px` on phone and `68px` on `@media (min-width: 720px)`, center-aligned in a warm soft badge/stage (`background: #FFFDF8`, `border: 1px solid var(--line)`, `border-radius: var(--r-md)`, `padding: 14px 22px`, `align-self: center`) so counting emojis and clock faces are easy to inspect.
  - On `type` questions (`#typeInput`), add `placeholder="Taip di sini…"` so the empty input box clearly invites tapping.

### P3. Trace canvas is locked to 320px on Tablet & Desktop, and lacks a step counter pill
- **Evidence:** `tablet-08-q-trace.png`, `phone-08-q-trace.png`, `phone-09-q-trace-drawn.png`
- **What is wrong:** `css/app.css` sets `.trace-canvas { width: min(320px, 74vw); }` and `js/app.js` mounts `mountTrace(..., { size: 320 })`. On a 768×1024 tablet, the 320×320 canvas sits inside an 824px card with huge side margins. Worse, `.trace-hint` (`Mulakan di nombor 1.`) is plain green text with no badge framing, and doesn't tell the child how many total strokes the letter has (e.g. `Langkah 1 / 2 · Mulakan di nombor 1.`).
- **Why it matters:** Finger-tracing on a tablet benefits from a slightly larger target and a clear pill framing the green hint so it visually links to the green `1` badge on the canvas.
- **Fix:**
  - Style `.trace-hint` as a warm green pill (`background: var(--ok-bg); color: #1D6B33; padding: 6px 16px; border-radius: 999px; border: 1px solid #BFE6CB;`) so it matches the green badge `#2FA84F` on the canvas.
  - On `@media (min-width: 720px)`, expand `.trace-canvas` display width to `360px` and `.trace-actions { max-width: 360px; }` (note: keep `mountTrace` internal coordinate `size: 320` unchanged so all e2e badge distance checks `>= 32px` and coordinate math in `tests/e2e.mjs` remain 100% identical!).

### P4. Baca reading mode: new vocabulary words (`Perkataan baharu`) are not highlighted in the story text, and the passage list is a long 18-row single column
- **Evidence:** `phone-14-baca-passage.png`, `desktop-14-baca-passage.png`, `phone-13-baca-list.png`, `desktop-13-baca-list.png`
- **What is wrong:**
  1. In `renderPassage`, the passage has 2–4 curated `Perkataan baharu` below the story, and `scripts/validate-reading.mjs` guarantees every `w.word` appears verbatim in `p.text`. Yet in `#passageText`, those words are rendered in plain unstyled text (`phone-14-baca-passage.png`). A 7-year-old reading the story cannot see which words in the paragraph correspond to the glossary cards below.
  2. On `desktop-14-baca-passage.png` and `tablet-14-baca-passage.png`, `#readAloud` (`🔊 Baca`) stretches across the entire 764px width of the card as a giant banner button.
  3. On `phone-13-baca-list.png` and `desktop-13-baca-list.png`, all 18 passages stack in a single 1-column list (`1800px+` tall), pushing **English Reading** far below the fold, and unread cards have no right-side action affordance (`›` or `Baca →`).
- **Why it matters:** Connecting a word in context to its meaning is the core pedagogical goal of *Baca*. And discovering English stories shouldn't require scrolling past 10 Malay cards on a tablet or desktop.
- **Fix:**
  - **Highlight new words in `#passageText`:** Write a small pure helper in `js/app.js` that highlights matched `words` inside the escaped passage text with `<mark class="word-hl">...</mark>` (soft warm underline `background: #FFF3D1; border-bottom: 2px solid #FFB74D; border-radius: 6px; padding: 0 4px; color: inherit;`). Note: `e2e.mjs` reads `locator('#passageText').innerText()`, which is unaffected by inline `<mark>` tags!
  - **2-column passage grid on tablet/desktop:** In `css/app.css`, at `@media (min-width: 680px)`, set `.passage-list { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }`. This cuts list height in half and brings *English Reading* above the fold on tablet and desktop.
  - **Unread card affordance:** When a passage has neither `✓ Siap` nor `n/3` pill, render a subtle `<span class="p-go" aria-hidden="true">›</span>` on the right of `.passage-card`.
  - **Button sizing on wide screens:** Keep `#readAloud` full-width on phone, or `align-self: flex-start; width: auto; min-width: 200px;` on `@media (min-width: 640px)` so it looks like an audio control rather than a 760px banner.

### P5. Sticker Album (`Album Pelekat`) feels sterile at 1/30 and stickers lack die-cut tactile charm
- **Evidence:** `phone-12-album.png`, `tablet-12-album.png`
- **What is wrong:**
  1. When a child has 1 sticker, they see 29 identical flat beige boxes with a faint `?` (`phone-12-album.png`). There is no progress bar, no slot numbering, and no interactivity when tapping an earned sticker.
  2. Owned stickers (`🌈`) sit inside a flat `#FFF6DF` box without the white die-cut border and drop-shadow that make a physical sticker look like a *pelekat*.
  3. On `phone-11-home-done.png`, `.daily.is-done .sticker-card` uses an inline `style="display:flex;flex-direction:column;..."` attribute in `js/app.js` line 274 instead of a CSS class, stretching 100% width across the card.
- **Why it matters:** Stickers are the primary extrinsic reward for completing the daily set. Making earned stickers feel tactile and interactive (tap to bounce + speak/toast) directly increases daily motivation.
- **Fix:**
  - **Die-cut sticker styling:** In `.album-cell.owned`, wrap the emoji in `<span class="sticker-art">...</span>` with `filter: drop-shadow(0 2px 0 #fff) drop-shadow(0 -2px 0 #fff) drop-shadow(2px 0 0 #fff) drop-shadow(-2px 0 0 #fff) drop-shadow(0 4px 6px rgba(43,37,64,0.16));` and `font-size: 40px`.
  - **Numbered mystery slots:** Instead of 29 identical `?` cells, number unowned slots `1`..`30` (`<div class="album-cell empty" aria-label="belum ada">${i + 1}</div>`, `.album-cell.empty { font-size: 16px; font-weight: 800; color: #CFC7B4; border: 2px dashed rgba(43,37,64,0.09); }`) so it looks like a real numbered Panini/activity sticker book!
  - **Interactive owned stickers:** Make owned cells clickable/tappable (`role="button" tabindex="0"`) so tapping an earned sticker triggers a playful bounce animation (`.is-pop`) and shows a cheerful toast (e.g. `✨ Pelekat #${i + 1}: ${st}`).
  - **Album progress bar:** Add `.bar` under the album header (`owned.length / STICKERS.length`).
  - **Clean up inline style on Home Done:** Move the inline style on `js/app.js` line 274 into `.daily-sticker` in `css/app.css`, centered (`align-self: center; min-width: 180px; padding: 14px 28px;`).

### P6. Welcome / Onboarding: Small 5-column avatar chips on phone & adult-facing copy
- **Evidence:** `phone-01-welcome.png`
- **What is wrong:**
  1. `.avatar-grid` uses `grid-template-columns: repeat(5, 1fr); gap: 10px;` inside a padded card on a 390px phone (`phone-01-welcome.png`). Each avatar button is only ~54px wide with a `30px` emoji, and the selected state (`scale(1.04)`) is subtle.
  2. The label `"Pilih wakil"` ("Choose a representative") is formal bureaucratic Malay; a 7-year-old says `"Pilih kawan"` or `"Pilih gambar awak"`.
- **Why it matters:** First impression for the child creating their profile.
- **Fix:**
  - Increase `.avatar-chip` visual punch: selected state `border-width: 3px; border-color: var(--primary); background: #FFF1E4; box-shadow: 0 3px 0 #D96A20; transform: translateY(-2px);`.
  - On `@media (min-width: 560px)`, increase `.avatar-chip` font-size to `36px`.
  - Change `<legend>Pilih wakil</legend>` to `<legend>Pilih kawan</legend>` (check: no test asserts `"Pilih wakil"`, and `aria-label="Wakil ${a}"` can remain unchanged for accessibility/test stability).

### P7. Parent Progress & Settings (`Untuk ibu bapa`): Awkward chip wrapping, badge color collision, and friendly-looking destructive delete button
- **Evidence:** `phone-17-parent-progress.png`, `phone-18-review-browse.png`
- **What is wrong:**
  1. In **Tetapan → Bilangan soalan sehari** (`phone-17-parent-progress.png`), the three chips (`6 soalan`, `10 soalan`, `14 soalan`) wrap onto 2 rows (`2 + 1`) on a 390px phone because of padding and flex-wrap.
  2. In **Ikut mata pelajaran**, `Ketepatan 67%` (Bahasa Melayu) uses the default `.pill` (`background: #F1ECFA; color: var(--ink-2)`), which is the exact same lavender pill used for `Tiada cubaan` (English & Alam dan Manusia). Meanwhile `>= 80%` gets green `.pill.is-done`. Having "67% accuracy" look identical to "No attempts" confuses scanning.
  3. At the bottom of the Parent screen, **Profil → `Padam profil Aiman`** uses the default `.btn` (soft lavender 3D button), looking like a harmless primary action rather than a destructive profile deletion.
  4. In **Semak kandungan** (`phone-18-review-browse.png`), scrolling down through 107 items loses the search bar and subject chips immediately.
- **Why it matters:** The parent view should be denser, calmer, and scannable at a glance.
- **Fix:**
  - **Single-row daily size chips:** Give the daily-size container a class `.size-chips { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }` so `6 soalan`, `10 soalan`, `14 soalan` sit cleanly on one row at 390px.
  - **Distinct accuracy pill states:** When `s.accuracy !== null && s.accuracy < 0.8`, add class `is-try` to the accuracy `.pill` (`background: var(--warm); color: var(--warm-ink);`) so attempted-but-below-80% is warm amber, `>= 80%` is green (`is-done`), and `Tiada cubaan` stays quiet neutral grey/lavender.
  - **Destructive delete styling:** Add `.btn-danger` (`background: #FDEDE7; color: #8A2E14; box-shadow: 0 4px 0 rgba(138, 46, 20, 0.18);`) and `.btn-danger.is-confirm` (`background: #D9534F; color: #fff; box-shadow: 0 4px 0 #9E2A27;`) on `#deleteBtn`.
  - **Sticky search bar in Semak kandungan:** Make `#revQuery` sticky (`position: sticky; top: 10px; z-index: 10; box-shadow: var(--shadow-1);`) inside `.review-pane` so filtering while scrolling a 254-item bank is effortless.

### P8. Stale Screenshots in `docs/screenshots/`
- **Evidence:** `docs/screenshots/home-mobile.png` (dated 2026-12-21)
- **What is wrong:** The 4 screenshots committed in `docs/screenshots/` (`home-desktop.png`, `home-mobile.png`, `question-mobile.png`, `summary-mobile.png`) are from `v0.1.0`: they show `72 / 84 / 62 / 62 soalan` (280 total instead of 572) and **completely lack the `Baca` reading card** added in `v0.2.0`.
- **Fix:** Re-run `node tests/e2e.mjs --shots docs/screenshots` (or update the 4 canonical files in `docs/screenshots/` and remove any excess numbered shots) so the repo screenshots match `v0.6.0+`.

---

## Part 2: Step-by-Step Implementation Plan (For `deepseek-v4.1-flash` Implementer)

Execute these steps in order. Do not invent curriculum data, do not change scoring/scheduler math, and keep every `data-testid` and `id` intact.

### Step 1: Update `js/app.js` Markup & Helpers

1. **Add `highlightWords(text, words)` helper for Baca passages** (near `esc` at line 42 of `js/app.js`):
   ```js
   function highlightPassageText(text, words) {
     const safe = esc(text);
     const list = (Array.isArray(words) ? words : [])
       .map((w) => esc(String(w?.word || '').trim()))
       .filter(Boolean)
       .sort((a, b) => b.length - a.length);
     if (!list.length) return safe;
     const pat = list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
     const re = new RegExp(`\\b(${pat})\\b`, 'gi');
     return safe.replace(re, '<mark class="word-hl">$1</mark>');
   }
   ```
   *Security note:* `esc(text)` and `esc(w.word)` run **before** the regex replacement, and replacement only wraps matched escaped substrings in `<mark class="word-hl">$1</mark>`, so `innerHTML` stays 100% XSS-safe. `innerText` of `#passageText` remains identical to `p.text`.

2. **Welcome screen (`renderWelcome`, line ~208 of `js/app.js`):**
   - Change `<legend>Pilih wakil</legend>` to `<legend>Pilih kawan</legend>`. (Keep `aria-label="Wakil ${a}"` unchanged).

3. **Home Done state (`renderHome`, line ~274 of `js/app.js`):**
   - Replace the inline `style="display:flex;..."` on `.sticker-card` with class `sticker-card daily-sticker`:
     ```html
     <div class="sticker-card daily-sticker">
       <span class="daily-sticker-art">${esc(day.sticker || '🌟')}</span>
       <span class="tiny">Pelekat hari ini</span>
     </div>
     ```
   - Note: `tests/e2e.mjs` line 817 reads `.daily .sticker-card span` `.first().textContent()`, which still matches `<span class="daily-sticker-art">`.

4. **Baca passage list (`passageCard`, line ~454 of `js/app.js`):**
   - When `pill` is empty (`!st.done && st.answered === 0`), render a subtle right chevron:
     ```js
     const pill = st.done
       ? '<span class="pill is-done">✓ Siap</span>'
       : (st.answered > 0 ? `<span class="pill">${st.answered}/${st.total}</span>` : '<span class="p-go" aria-hidden="true">›</span>');
     ```

5. **Baca passage view (`renderPassage`, line ~521 of `js/app.js`):**
   - Replace `<p class="passage-text" id="passageText">${esc(p.text)}</p>` with:
     ```html
     <p class="passage-text" id="passageText">${highlightPassageText(p.text, words)}</p>
     ```

6. **Session question view (`renderSession`, lines ~694–743 of `js/app.js`):**
   - **Listen hero button:** Inside `.q-head` (right after `${item.emoji ? ... : ''}`), if `item.type === 'listen'`, render a big centered replay button:
     ```html
     ${item.type === 'listen' ? `<button class="btn btn-soft listen-btn" id="listenAgain" type="button" data-testid="listen-again"><span aria-hidden="true">🔊</span> Dengar semula</button>` : ''}
     ```
     And wire it right below `#sayBtn` listener (line ~757):
     ```js
     byId('#listenAgain', root)?.addEventListener('click', () => sayItem(item, document.getElementById('clip')));
     ```
   - **Type input placeholder:** On `#typeInput` (line ~704), add `placeholder="Taip jawapan…"`.

7. **Sticker Album (`renderAlbum`, lines ~895–913 of `js/app.js`):**
   - Add a progress bar inside the `.card` above `.album-grid`:
     ```html
     <div class="bar album-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round((owned.length / STICKERS.length) * 100)}" aria-label="Kemajuan pelekat"><i style="width:${Math.round((owned.length / STICKERS.length) * 100)}%"></i></div>
     ```
   - Update `.album-grid` cells so owned stickers have `.sticker-art` and tap feedback, and empty slots show their 1-based number `i + 1`:
     ```js
     ${STICKERS.map((st, i) => owned.includes(st)
       ? `<button type="button" class="album-cell owned" data-sticker="${esc(st)}" data-slot="${i + 1}" title="Pelekat #${i + 1}: ${esc(st)}"><span class="sticker-art">${esc(st)}</span></button>`
       : `<div class="album-cell empty" aria-label="belum ada">${i + 1}</div>`).join('')}
     ```
   - Wire `.album-cell.owned` click in `renderAlbum`:
     ```js
     byIdAll('.album-cell.owned', root).forEach((b) => b.addEventListener('click', () => {
       b.classList.remove('is-pop');
       void b.offsetWidth;
       b.classList.add('is-pop');
       toast(`Pelekat #${b.dataset.slot}: ${b.dataset.sticker}`);
     }));
     ```
   - *Test compatibility check:* `tests/e2e.mjs` checks `page.locator('.album-cell.owned').count() === 1`, which passes whether `.album-cell.owned` is a `div` or `button`. `tests/security.mjs` checks `probe(page)` (`imgs`, `svgs`, `handlers`, `bold`), which is unaffected.

8. **Parent view (`renderParent`, lines ~939, 1017, 1042 of `js/app.js`):**
   - **Accuracy pill:** On line 939, add `is-try` when accuracy is `< 0.8`:
     ```js
     const pillCls = s.accuracy === null ? '' : (s.accuracy >= 0.8 ? ' is-done' : ' is-try');
     // use: <span class="pill${pillCls}" data-testid="acc-${s.id}">${acc}</span>
     ```
   - **Daily size chips row:** On line 1017, add `size-chips` class: `<div class="years size-chips">`.
   - **Delete profile button:** On line 1042, use `.btn-danger`:
     ```html
     <button class="btn btn-danger ${state.confirmDelete === profile.id ? 'is-confirm' : ''}" id="deleteBtn">${state.confirmDelete === profile.id ? 'Tekan sekali lagi untuk padam' : `Padam profil ${esc(profile.name)}`}</button>
     ```

---

### Step 2: Update `css/app.css` Styles

1. **Avatar chip active state (`.avatar-chip`, lines ~160–169):**
   ```css
   .avatar-chip[aria-pressed="true"] {
     border-color: var(--primary);
     background: #FFF1E4;
     box-shadow: 0 3px 0 #D96A20;
     transform: translateY(-2px);
   }
   @media (min-width: 560px) { .avatar-chip { font-size: 36px; } }
   ```

2. **Home Done sticker card (`.daily-sticker`, after `.daily .btn` at line ~197):**
   ```css
   .daily-sticker {
     display: flex; flex-direction: column; align-items: center; gap: 4px;
     align-self: center; min-width: 180px; padding: 12px 28px;
     border-radius: var(--r-md); background: #FFF6DF; border: 2px solid #FFE1A3;
   }
   .daily-sticker-art { font-size: 46px; line-height: 1; }
   .daily-sticker .tiny { color: var(--warm-ink); font-weight: 700; }
   ```

3. **Session & Question Card proportions (`.session`, `.q`, `.q-art`, `.listen-btn`, lines ~236–253):**
   ```css
   @media (min-width: 720px) {
     .session { min-height: auto; }
     .q { flex: 0 1 auto; min-height: 360px; padding: 30px; }
   }
   .q-art {
     font-size: 54px; line-height: 1.15; letter-spacing: 4px; overflow-wrap: anywhere;
     align-self: center; text-align: center;
     background: #FFFDF8; border: 1px solid var(--line); border-radius: var(--r-md);
     padding: 12px 22px;
   }
   @media (min-width: 720px) { .q-art { font-size: 64px; padding: 16px 28px; } }
   .listen-btn { align-self: center; min-width: 210px; font-size: 20px; }
   ```

4. **Trace hint pill & tablet canvas sizing (`.trace-hint`, `.trace-canvas`, lines ~280–291):**
   ```css
   .trace-hint {
     font-size: 15px; font-weight: 700; color: #1D6B33; text-align: center;
     background: var(--ok-bg); border: 1px solid #BFE6CB;
     padding: 6px 16px; border-radius: 999px;
   }
   @media (min-width: 720px) {
     .trace-canvas { width: 360px; }
     .trace-actions { max-width: 360px; }
   }
   ```

5. **Album cells, die-cut sticker effect, and pop animation (`.album-grid`, `.album-cell`, lines ~328–339):**
   ```css
   .album-bar { margin-bottom: 14px; }
   .album-cell.owned {
     background: #FFF6DF; border-color: #FFE1A3; cursor: pointer;
     font-size: 38px; padding: 0;
     transition: transform 0.12s ease, box-shadow 0.12s ease;
   }
   .album-cell.owned:active { transform: scale(0.95); }
   .album-cell.owned.is-pop { animation: pop 0.28s ease; }
   @keyframes pop { 0% { transform: scale(1); } 45% { transform: scale(1.16) rotate(-4deg); } 100% { transform: scale(1); } }
   .sticker-art {
     filter: drop-shadow(0 2px 0 #fff) drop-shadow(0 -2px 0 #fff) drop-shadow(2px 0 0 #fff) drop-shadow(-2px 0 0 #fff) drop-shadow(0 3px 5px rgba(43, 37, 64, 0.15));
   }
   .album-cell.empty {
     color: #CFC7B4; font-size: 16px; font-weight: 800;
     border: 2px dashed rgba(43, 37, 64, 0.1); background: #F9F5EC;
   }
   ```
   And add `.album-cell.owned:focus-visible` to the `:focus-visible` selector list at line ~93.

6. **Baca 2-column grid on desktop/tablet, word highlight, and chevron (`.pill.is-try`, `.passage-list`, `.p-go`, `.word-hl`, `#readAloud`, lines ~342–390):**
   ```css
   .pill.is-try { background: var(--warm); color: var(--warm-ink); }
   @media (min-width: 680px) {
     .passage-list { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
   }
   .p-go { font-size: 24px; font-weight: 700; color: var(--ink-3); padding: 0 4px; flex: none; }
   .word-hl {
     background: #FFF1D0; color: inherit;
     padding: 0 5px; border-radius: 6px;
     box-shadow: inset 0 -2px 0 #F5B942;
   }
   @media (min-width: 640px) {
     #readAloud { align-self: flex-start; width: auto; min-width: 200px; }
   }
   ```

7. **Parent view controls (`.size-chips`, `.btn-danger`, `.rev-query` sticky, lines ~440–515):**
   ```css
   .size-chips { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
   .size-chips .chip { padding: 0 8px; text-align: center; }
   .btn-danger { background: #FDEDE7; color: #8A2E14; box-shadow: 0 4px 0 rgba(138, 46, 20, 0.16); }
   .btn-danger.is-confirm { background: #D9534F; color: #fff; box-shadow: 0 4px 0 #9E2A27; }
   .rev-query { font-size: 18px; min-height: 52px; position: sticky; top: 10px; z-index: 10; box-shadow: var(--shadow-1); }
   ```

---

### Step 3: Version Bump & Service Worker (`package.json`, `sw.js`)

- If bumping version to `v0.6.1` (or keeping `v0.6.0` if unreleased—check whether `package.json` + `sw.js` should stay `0.6.0` or bump to `0.6.1`; remember `tests/unit.mjs` asserts `CACHE` in `sw.js` matches `package.json` `version`).

---

### Step 4: Update Screenshots & Tests, Then Run All Gates

1. **Refresh repo screenshots (`docs/screenshots/`):**
   - Run `node tests/e2e.mjs --shots C:/Users/syafi/AppData/Local/hermes/profiles/cibu/cache/scratch/e2e-shots`
   - Copy the refreshed equivalents over the 4 tracked files in `docs/screenshots/` (`home-desktop.png`, `home-mobile.png`, `question-mobile.png`, `summary-mobile.png`) so no stale v0.1 screenshots remain in the repo.
2. **Add UI assertions in `tests/e2e.mjs`:**
   - Assert `#listenAgain` (`[data-testid=listen-again]`) is visible on a `listen` item and clicking it speaks the item via `window.__spoken`.
   - Assert `#passageText mark.word-hl` highlights at least 1 new word on `baca-bm-01` while `#passageText` `innerText` still matches.
   - Assert `.album-cell.empty` slots are numbered `1`..`30` and clicking `.album-cell.owned` shows a toast.
3. **Run the verification gates:**
   - `npm run check` → must be **0 flags**
   - `npm run test:unit` → must pass **46/46** (or more if unit tests added)
   - `npm run test:e2e` → must pass **268+/268+**
   - `node tests/security.mjs` → must pass **45/45** (start a fresh server on an unused port if `:4173` is stale)

---

## Part 3: What Was Deliberately Not Judged or Could Not Be Verified

1. **Real-Device TTS Voice Quality & Prosody:** Headless Chromium uses a silent fake recorder (`tests/fake-speech.mjs`). Whether Android/iPadOS selects a natural-sounding `ms-MY` / `id-ID` voice and reads at a comfortable pace (`rate: 0.92`) can only be judged by ear on the physical tablet.
2. **Real Finger/Stylus Ergonomics on the Trace Canvas:** We verified the 320px/360px canvas geometry, numbered badges, and `touch-action: none` in Playwright, but palm rejection and physical finger friction on an iPad/Android tablet screen require a human hand.
3. **Pedagogical Quality of the 572 Machine-Authored Items:** Structural invariants are verified by `npm run check`, and the parent *Semak kandungan* UI was reviewed, but reviewing the 572 questions for Tahun 1 pedagogical nuance belongs to the parent/teacher workflow.
4. **OS Launcher Icon Masking & Safari "Add to Home Screen" Sheet:** PNG dimensions and corner alpha were verified, but the live OS home-screen mask on iPadOS/Android must be checked on device after `git push`.

---

## Part 4: Follow-up pass on v0.6.1 (`v0.6.2`, deepseek-v4.1-flash)

The plan above was implemented as v0.6.1. A second pass re-shot all 19 views at phone (390×844),
tablet (768×1024) and desktop (1280×800) — 57 fresh screenshots — and checked every acceptance
item in Part 2 against what the browser actually rendered. P1–P8 all hold. Five layout/behaviour
defects the acceptance checks had missed (plus one cosmetic line-wrap), all fixed in v0.6.2:

1. **Welcome: the avatar grid overhung the card at 390px.** The P6 fix changed the chip's border
   and colours but left the UA button `padding` and `min-width`, so the 5 `1fr` tracks could not
   shrink below their min-content: the grid measured 336px inside a 313px content box
   (`card.scrollWidth` 356 > `clientWidth` 352) and the fifth column ran 23px past the card inset.
   Fix: `padding: 0; min-width: 0` on `.avatar-chip` → 54px chips, grid right edge = content edge.
   e2e asserts the overhang is ≤ 1px and the card has no inner overflow.
2. **Welcome: chips ballooned to 126px (tablet) / 148px (desktop) around a 36px emoji.**
   `aspect-ratio: 1` + `repeat(5, 1fr)` across an 822px card gave 148×120 tiles. Fix: `.avatar-grid
   { max-width: 460px }` → 84px chips from 560px up; e2e asserts ≤ 100px at 1280.
3. **Typed answer: the placeholder was clipped to "Taip jawap".** At 26px with 1px tracking the
   placeholder measures ~180px in a 134px inner width at 390px. Fix: only the `::placeholder`
   drops to 17px under 440px (`letter-spacing: 0`); the typed answer stays 26px. e2e measures the
   text against the box at 390px (117px of 134px).
4. **Album: the grid's last row was ragged on tablet and desktop.** `repeat(auto-fill,
   minmax(78px, 1fr))` resolved to 7 columns at 768 (last row 2 cells) and 9 at 1280 (last row 3).
   Fix: column counts that divide 30 — 3 (default) / 5 (≥560) / 6 (≥720) / 10 (≥1000). e2e asserts
   all 30 slots fill whole rows at all three viewports.
5. **A view opened from a scrolled page started mid-list.** `render()` replaces `#app` but the
   document scroll offset survived, so opening *Semak kandungan* from the bottom of the parent
   page landed half-way down the 107-item list. Fix: `screenKey()` (view, plus `read` / `summary`
   / `question` inside a session) — `render()` scrolls to the top only when the key changes, so a
   question turning into its feedback sheet does not move. e2e asserts `scrollY === 0` after the
   *Perlu ulang* → review jump from a 1400px scrolled parent page.
6. Small: `.daily .tiny { text-wrap: balance }` stops the done-card parent note stranding "⚙️."
   on its own line.

### Judged and deliberately left (v0.6.2)

- **Tablet/desktop session sits at the top of the viewport** (≈540px of dotted background below a
  360px card at 768×1024). This is the direct consequence of P2's `min-height: auto` decision, and
  the alternatives all cost more than they give: re-growing the card brings back the internal
  void P2 removed, and vertically centring it makes the card jump ~270px every time a feedback
  sheet appears (the sheet is `margin-top: auto`). Left top-anchored; centring is a design call
  for the owner.
- **The listen prompt is left-aligned while `Dengar semula` is centred** (same axis break at all
  three widths). P1 asked for a centred pill; centring every `.q-prompt` would be a global type
  change. Left as specified.
- **`Perkataan baharu` cards that wrap "3 soalan"** (light the 13px meta line under two long
  *Kebudayaan, Kesenian dan Estetika* titles at 390 and 768) — cosmetic, driven by the topic
  name in the data.
- **Desktop parent view** stretches one short-label button per card to the full 780px column and
  the review rail leaves ~230px gutters. A desktop-specific layout (two columns, compact
  buttons) is a bigger change than this pass warrants.
- **Trace badge crowding** for the 2-stroke glyph `d` (badges 1 and 2 sit a few px apart at the
  bowl/stem junction) lives in `js/strokes.js` geometry and scoring — untouched by design.
- **"Fake BM (ms-MY)"** in the parent *Suara & sumber* card is the `tests/fake-speech.mjs`
  recorder standing in for the OS voice during the screenshot run, not shipped copy.
- Still unverifiable here: Part 3 items 1–4 (real voice, real stylus, teacher review of the 572
  items, OS home-screen mask).
