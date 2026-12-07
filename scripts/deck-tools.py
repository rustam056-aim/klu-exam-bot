# Course decks -> page text and slide images (7 Dec 2026; pdftotext isn't installed on this Mac any more).
#
# One-time setup (a private Python environment, nothing installed system-wide):
#   python3 -m venv ~/.venvs/decks && ~/.venvs/decks/bin/pip install pymupdf pillow
#
# Page text, in the course_notes_2026.json format (lines joined with " / ", without the footer,
# page numbers and the "Das ist ein Test." placeholder). Prints JSON pages to stdout:
#   ~/.venvs/decks/bin/python -I scripts/deck-tools.py text "materials/new-decks/Session 5_....pdf" > /tmp/s5.json
# Then pick the content pages by hand (drop titles, agendas, coffee breaks, group-work steps, exact
# repeats) and add them to api/data/course_notes_2026.json as {code, title, pages}.
#
# Slide images, only for the pages the questions cite, 1200 px wide WebP into web/public/slides:
#   ~/.venvs/decks/bin/python -I scripts/deck-tools.py slides api/data/questions_s5_s9_2026.json \
#       "S5=materials/new-decks/Session 5_TechAssessment_SusLog2026_Final.pdf" "S7=..." "S9=..."
import io
import json
import os
import re
import sys

import fitz  # pymupdf
from PIL import Image

FOOTER = re.compile(
    r'^(Sustainable Logistics \(Fall\) 2026.*|SCO, \d+ \w+ 2026.*|\d{1,3}|Das ist ein Test\.?'
    r'|.*© PROF\. DR\. JOHANNES MEUER.*|KÜHNE|LOGISTICS|UNIVERSITY|KLU)$'
)


def text(pdf: str) -> None:
    pages = []
    for i, page in enumerate(fitz.open(pdf)):
        lines = [l.strip() for l in page.get_text('text').splitlines()]
        pages.append({'page': i + 1, 'text': ' / '.join(l for l in lines if l and not FOOTER.match(l))})
    json.dump(pages, sys.stdout, ensure_ascii=False, indent=1)


def slides(questions: str, decks: list[str], out: str = 'web/public/slides') -> None:
    files = dict(d.split('=', 1) for d in decks)
    cited = sorted({
        (q['source_pages'].split()[0], int(p))
        for q in json.load(open(questions))['questions']
        for p in re.findall(r'p(\d+)', q['source_pages'])
        if q['source_pages'].split()[0] in files
    })
    for code, n in cited:
        page = fitz.open(files[code])[n - 1]
        zoom = 1200 / page.rect.width
        png = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False).tobytes('png')
        image = Image.open(io.BytesIO(png)).convert('RGB')
        if image.width != 1200:
            image = image.resize((1200, round(image.height * 1200 / image.width)), Image.LANCZOS)
        image.save(os.path.join(out, f'{code}-{n}.webp'), 'WEBP', quality=80, method=6)
    print(f'{len(cited)} slide images written to {out}')


if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == 'text':
        text(sys.argv[2])
    elif len(sys.argv) >= 4 and sys.argv[1] == 'slides':
        slides(sys.argv[2], sys.argv[3:])
    else:
        sys.exit(__doc__ or 'usage: deck-tools.py text <pdf> | slides <questions.json> CODE=<pdf>...')
