import json
import os
import re
import pymupdf

BASE_DIR = r"i:\Mi unidad\zurbaran\Grupos\2BACH\libros2 BACH"
OUT_FILE = os.path.join(BASE_DIR, "hidden-word-christmas", "public", "data", "vocabulary.js")

SOURCES = [
    ("2BACH", "Unit 1", os.path.join(BASE_DIR, "Wordlist Unit 1.pdf")),
    ("2BACH", "Unit 2", os.path.join(BASE_DIR, "Wordlist Unit 2.pdf")),
    ("2BACH", "Unit 3", os.path.join(BASE_DIR, "Wordlist Unit 3.pdf")),
    ("1BACH", "Unit 1", os.path.join(BASE_DIR, "vocab_1Bach", "Unit1.pdf")),
    ("1BACH", "Unit 2", os.path.join(BASE_DIR, "vocab_1Bach", "Unit2.pdf")),
    ("1BACH", "Unit 3", os.path.join(BASE_DIR, "vocab_1Bach", "Unit3.pdf")),
    ("1BACH", "Unit 4", os.path.join(BASE_DIR, "vocab_1Bach", "Unit4.pdf")),
    ("1BACH", "Unit 5", os.path.join(BASE_DIR, "vocab_1Bach", "Unit5.pdf")),
    ("1BACH", "Unit 6", os.path.join(BASE_DIR, "vocab_1Bach", "Unit6.pdf")),
    ("1BACH", "Unit 7", os.path.join(BASE_DIR, "vocab_1Bach", "Unit7.pdf")),
    ("1BACH", "Unit 8", os.path.join(BASE_DIR, "vocab_1Bach", "Unit8.pdf")),
]


def clean_text(text: str) -> str:
    if not text:
        return ""
    s = text.replace("\u2019", "'").replace("\u2018", "'")
    s = s.replace("\u201c", '"').replace("\u201d", '"')
    s = s.replace("\u2013", "-").replace("\u2014", "-")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def extract() -> None:
    entries_by_key = {}
    ordered_keys = []
    raw_counts = {"2BACH": 0, "1BACH": 0}

    for level, unit, path in SOURCES:
        if not os.path.exists(path):
            raise FileNotFoundError(f"Missing PDF: {path}")
        doc = pymupdf.open(path)
        file_count = 0
        for page in doc:
            tabs = page.find_tables()
            for table in tabs:
                for row in table.extract():
                    if not row or len(row) < 2:
                        continue
                    word = clean_text(row[0] or "")
                    translation = clean_text(row[1] or "")
                    if not word or word.upper() == "WORDS":
                        continue
                    file_count += 1
                    raw_counts[level] += 1
                    key = word.lower()
                    unit_label = f"{'2º BACH' if level == '2BACH' else '1º BACH'} · {unit}"
                    if key in entries_by_key:
                        existing = entries_by_key[key]
                        if level not in existing["levels"]:
                            existing["levels"].append(level)
                        if unit_label not in existing["units"]:
                            existing["units"].append(unit_label)
                        if translation and translation.lower() not in existing["translation"].lower():
                            existing["translation"] = f"{existing['translation']} / {translation}"
                    else:
                        entries_by_key[key] = {
                            "word": word,
                            "translation": translation,
                            "levels": [level],
                            "units": [unit_label],
                        }
                        ordered_keys.append(key)
        doc.close()
        print(f"Extracted {file_count:3d} rows from {level} {unit} ({os.path.basename(path)})")

    final_list = []
    for idx, key in enumerate(ordered_keys, start=1):
        item = entries_by_key[key]
        levels = item["levels"]
        primary_level = "2BACH" if "2BACH" in levels else "1BACH"
        final_list.append({
            "id": f"v{idx:04d}",
            "word": item["word"],
            "translation": item["translation"],
            "level": primary_level,
            "levels": levels,
            "unit": " / ".join(item["units"]),
        })

    os.makedirs(os.path.dirname(OUT_FILE), exist_ok=True)
    js_content = (
        "// Auto-generated from 2º BACH (Units 1-3) & 1º BACH (Units 1-8) PDFs via scripts/extract_vocab.py\n"
        f"// Raw rows: 2BACH={raw_counts['2BACH']}, 1BACH={raw_counts['1BACH']} | Unique entries: {len(final_list)}\n"
        f"export const VOCABULARY = {json.dumps(final_list, ensure_ascii=False, indent=2)};\n"
    )
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        f.write(js_content)

    print(f"Summary -> Raw 2BACH: {raw_counts['2BACH']}, Raw 1BACH: {raw_counts['1BACH']}, Unique: {len(final_list)}")
    print(f"Wrote: {OUT_FILE}")


if __name__ == "__main__":
    extract()
