# Content schema

Two files, two shapes. Both are validated (`npm run check`).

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

## 3. Content depth rules

- Every standard pembelajaran that has a learning-standard **text** carries **at least 3 items**
  (enforced by `tests/unit.mjs`). Standards the BPK document prints as "No Learning Standard."
  (Bahasa Inggeris 2.3.1, 4.3.1, 4.3.2) carry none — there is nothing in the document to test.
- A new item appends a fresh id in the `t1-<subject>-NNNN` pattern; existing ids and item text are
  never renumbered, rewritten or deleted.
- A `trace` glyph must render ink and be traceable — `tests/e2e.mjs` sweeps every distinct glyph in
  the banks through `buildGlyphMask` + `scorePoints`.
- Do not put `Adam` or `Aina` in new items (the child's name may be Adam); use other names.
