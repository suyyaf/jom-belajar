# Content schema

Three files, three shapes. All are validated (`npm run check`).

## 1. Topic map — `data/curriculum/t1-<subject>.json`

One file per subject for Tahun 1, derived from the official KP2027 document
whose text sits in `sources/kp2027/tahun-1/`.

```json
{
  "year": 1,
  "subject": "math",
  "title": "Matematik",
  "source": {
    "document": "Dokumen Kurikulum Matematik Tahun 1 (KP2027)",
    "text": "sources/kp2027/tahun-1/matematik-tahun-1.txt",
    "url": "https://bpk.moe.gov.my/...",
    "sha256_text": "0ea8b4f9..."
  },
  "themes": [
    {
      "code": "1.0",
      "title": "Nombor Bulat hingga 100",
      "subthemes": [
        {
          "code": "1.1",
          "title": "Nilai Nombor",
          "standards": [
            { "code": "1.1.1", "text": "Menamakan nombor hingga 100.", "page": 22 }
          ]
        }
      ]
    }
  ]
}
```

Rules:

- `code` is the printed code, verbatim (`1.0`, `1.1`, `1.1.1`).
- `text` is the standard pembelajaran line, trimmed of the running page header
  and of the `Nota` column. Keep it short — no fat notes column text.
- `page` is the printed page number on that page (the footer number), not the
  PDF page index.
- Nothing that is not in the document. No invented codes, no invented topics.

## 2. Question bank — `data/items/t1-<subject>.json`

```json
{
  "year": 1,
  "subject": "math",
  "items": [
    {
      "id": "t1-math-0001",
      "type": "mcq",
      "code": "1.1.1",
      "prompt": "Berapa banyak epal?",
      "speak": "Berapa banyak epal?",
      "audio": null,
      "emoji": "🍎🍎🍎",
      "choices": ["2", "3", "4"],
      "answer": "3",
      "explain": "Ada 3 epal.",
      "level": 1
    }
  ]
}
```

Field rules:

| field | required | notes |
|---|---|---|
| `id` | yes | `t1-<subject>-NNNN`, unique across the file |
| `type` | yes | `mcq` \| `listen` \| `type` \| `trace` |
| `code` | yes | a standard pembelajaran code that exists in the subject's topic map |
| `prompt` | yes | Bahasa Melayu, short, the text the child reads |
| `speak` | no | TTS text if it differs from `prompt` (e.g. English word, number spoken as words) |
| `audio` | no | `null` now; future path to a recorded clip. Never put a TTS phrase here |
| `emoji` | no | picture line, max 12 emoji |
| `choices` | mcq/listen | 2–4 entries, no duplicates |
| `answer` | yes | mcq/listen: exactly one string from `choices`. type: the expected typed string. trace: the single glyph (letter, digit or short syllable) |
| `accept` | no | type only: other accepted spellings (any case, no punctuation) |
| `explain` | no | one short sentence shown after answering |
| `level` | no | 1 = warm-up, 2 = on level, 3 = stretch |

Type semantics:

- **mcq** — the child picks one of the choices. `emoji` optional as the picture.
- **listen** — TTS reads `speak` aloud, the child picks the matching choice.
  The written prompt must not give the answer away (e.g. prompt = "Dengar dan pilih").
- **type** — the child types `answer` (keyboard). Case-insensitive; `accept`
  covers variants.
- **trace** — the child finger-traces `answer` on a canvas. `answer` is a single
  glyph: an uppercase letter, a digit, or a Bahasa Melayu suku kata (e.g. `ba`).

## 3. Reading passages — `data/reading/t1-<subject>.json`

One file per reading subject (`bm`, `bi`). A passage is a short original text written for
this app, its new words, and three comprehension questions. Validated by
`scripts/validate-reading.mjs` (part of `npm run check`).

```json
{
  "year": 1,
  "subject": "bm",
  "title": "Bacaan Bahasa Melayu",
  "passages": [
    {
      "id": "baca-bm-01",
      "title": "Keluarga Saya",
      "theme": "Kekeluargaan",
      "level": 1,
      "emoji": "👨‍👩‍👧‍👦",
      "text": "Saya ada sebuah keluarga yang kecil. ...",
      "words": [
        { "word": "keluarga", "meaning": "Orang yang tinggal bersama kita." }
      ],
      "questions": [
        {
          "id": "baca-bm-01-q1",
          "code": "3.2.2",
          "type": "mcq",
          "prompt": "Berapa orang ada dalam keluarga Siti?",
          "choices": ["3 orang", "4 orang", "5 orang"],
          "answer": "4 orang",
          "explain": "Siti, ibu, bapa dan adiknya — 4 orang."
        },
        {
          "id": "baca-bm-01-q2",
          "code": "3.2.3",
          "type": "type",
          "prompt": "Apa yang Siti ucapkan kepada ibunya?",
          "answer": "terima kasih",
          "accept": ["terima kasih banyak"],
          "explain": "Siti mengucapkan terima kasih."
        }
      ]
    }
  ]
}
```

Field rules:

| field | required | notes |
|---|---|---|
| `year` | yes | `1` |
| `subject` | yes | `bm` or `bi`, matching the file name |
| `title` | yes | file heading shown on the Baca list |
| `passages[].id` | yes | `baca-<subject>-NN` (two digits), unique in the file |
| `passages[].title` | yes | 2–40 chars, unique in the file |
| `passages[].theme` | yes | **bm:** one of the six printed themes, exact wording — `Kekeluargaan`, `Kemasyarakatan`, `Kesihatan dan Kebersihan`, `Keselamatan`, `Perpaduan`, `Kebudayaan, Kesenian dan Estetika`. **bi:** a short English topic tag (e.g. `Family`, `School`). |
| `passages[].level` | yes | `1` (earliest reader) · `2` · `3` (hardest). Every level must appear in the file. |
| `passages[].text` | yes | one paragraph, no newlines. 25 words minimum; level 1 ≤ 60, level 2 ≤ 75, level 3 ≤ 85 (hard cap 85). Original prose written for this app — nothing copied. |
| `passages[].emoji` | no | picture line, max 12 emoji |
| `passages[].words` | yes | 2–4 "Perkataan baharu" entries: `word` (2–24 chars, **must occur verbatim in `text`**) + child-sized `meaning` (5–90 chars) |
| `passages[].questions` | yes | exactly 3 |
| `questions[].id` | yes | `<passage id>-q1` … `-q3`, in order |
| `questions[].code` | yes | a **reading** standard (`3.x`) that exists in the subject's topic map |
| `questions[].type` | yes | `mcq` or `type` (the same answer semantics as question-bank items) |
| `questions[].prompt` | yes | 5–170 chars, the question the child reads |
| `questions[].choices` | mcq | 2–4 entries, no duplicates (case-insensitive) |
| `questions[].answer` | yes | mcq: one of `choices`. type: 1–40 chars, checked case/punctuation-insensitively |
| `questions[].accept` | no | type only: other accepted spellings |
| `questions[].explain` | yes | 5–200 chars — the feedback sentence shown after answering |

Coverage rules (enforced by `scripts/validate-reading.mjs`):

- every reading standard (`3.x`) in the subject's topic map appears in at least one question;
- at least 2 `type` questions per file;
- no two passages share a text or a title;
- no passage, question or explain may use the name `Adam` or `Aina`;
- `bm` needs ≥ 10 passages, `bi` needs ≥ 8.

**Language Arts (Bahasa Inggeris).** The BPK English document has a Language Arts component
(p.42, five learning-content points) and a Language Awareness component (p.44), but neither
carries a numbered standard code — only the four skills do. So English reading questions are
coded to Reading Skill `3.x` only; the shape of the passages (short illustrated narratives,
expressing like/dislike, simple action rhymes) follows the Language Arts points without
inventing codes for them.

## 4. Content depth rules

- Every standard pembelajaran that has a learning-standard **text** carries **at least 3 items**
  (enforced by `tests/unit.mjs`). Standards the BPK document prints as "No Learning Standard."
  (Bahasa Inggeris 2.3.1, 4.3.1, 4.3.2) carry none — there is nothing in the document to test.
- A new item appends a fresh id in the `t1-<subject>-NNNN` pattern; existing ids and item text are
  never renumbered, rewritten or deleted.
- A `trace` glyph must render ink and be traceable — `tests/e2e.mjs` sweeps every distinct glyph in
  the banks through `buildGlyphMask` + `scorePoints` (real trace passes; scribble, straight line and
  circle fail). It must also have a **stroke plan** in `js/strokes.js` (`STROKE_PLANS`, 1–5 ordered
  strokes of waypoints in the glyph's own ink box, 0–1) — `tests/unit.mjs` fails if the plan table
  and the banks' trace glyphs differ, and the e2e sweep resolves every plan against the glyph's
  own mask (every guide point on the ink, the strokes together cover the glyph, no stroke
  redundant). The plan is letter-formation guidance, not a KPM standard.
- Confusable letter pairs belong under the standard that asks for letter formation or letter
  recognition: a `trace` item that contrasts `b/d`, `m/n` or `p/q` is coded to `4.1.2`
  (membentuk dan menekap abjad / form letters) and a letter-discrimination `mcq` to `3.1.1`
  (mengenal, mengecam simbol dan abjad / recognise letter shapes). Say in the prompt what tells the
  pair apart ("garis tingginya di sebelah kanan") — a bare "trace b" with no contrast teaches nothing.
- Do not put `Adam` or `Aina` in new items (the child's name may be Adam); use other names.
