"""«صوتك»: the printed sheet, read back from its PDF (30 Dec 2026 — docs/your-voice/SPEC.md §7, §11).

    node admin/tests/voice-ui-check.mjs --sheet <dir>       writes cards.pdf and codes.json (invented codes)
    python scripts/your-voice-sheet-check.py <dir>          pip: pypdfium2 zxing-cpp pillow

Every page is A4 portrait; ten cards at most; each branch starts a new sheet; every card is 85 × 55 mm; every QR on the page
is found and decodes to its own code — in black and white and at 150 dpi, about what an office printer and a phone make of
it; the code is printed in letters under its QR; the QR and the code stand in one half of the card, clear of the fold."""
import json
import math
import re
import sys

import pypdfium2 as pdfium
import zxingcpp

where = sys.argv[1]
codes = json.load(open(f"{where}/codes.json", encoding="utf8"))
pdf = pdfium.PdfDocument(f"{where}/cards.pdf")
MM = 72 / 25.4
fails, checks = [], 0


def check(ok, msg):
    global checks
    checks += 1
    if not ok:
        fails.append(msg)
        print("✗", msg)


want = [(b["branch"], b["codes"][i:i + 10]) for b in codes for i in range(0, len(b["codes"]), 10)]
check(len(pdf) == len(want) == sum(math.ceil(len(b["codes"]) / 10) for b in codes), f"pages: {len(pdf)} for {len(want)} sheets")
for n, (branch, sheet) in enumerate(want[:len(pdf)]):
    page = pdf[n]
    w, h = page.get_size()
    check(abs(w - 210 * MM) < 1 and abs(h - 297 * MM) < 1, f"page {n + 1}: {w / MM:.1f} × {h / MM:.1f} mm")
    text = page.get_textpage().get_text_range()
    printed = re.findall(r"[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}", text)
    shown = [f"{c[:4]}-{c[4:8]}-{c[8:]}" for c in sheet]
    check(sorted(printed) == sorted(shown), f"page {n + 1} ({branch}): the codes in letters are its sheet's {len(sheet)}")
    # Ahmed's English line (30 Dec 2026) on every card, in the half without the code, clear of the fold
    flat = re.sub(r"\s+", " ", text)
    lines = re.findall(r"Your Voice: take part on [A-Z][a-z]+, \d{1,2} [A-Z][a-z]+ \d{4} only", flat)
    check(len(lines) == len(sheet) and len(set(lines)) == 1, f"page {n + 1}: the English line on {len(lines)} cards of {len(sheet)} ({lines[:1]})")
    tp = page.get_textpage()
    seek = tp.search("Your Voice: take part")
    spots = []
    while (hit := seek.get_next()) is not None:
        boxes = [b for b in (tp.get_charbox(hit[0] + k) for k in range(hit[1])) if b[2] > b[0]]
        spots.append((min(b[0] for b in boxes) / MM, max(b[2] for b in boxes) / MM))
    halves = [(x0 - (105 if x0 > 105 else 20), x1 - (105 if x0 > 105 else 20)) for x0, x1 in spots]
    check(len(halves) == len(sheet) and all(a > 42.5 + 2.5 and b < 85 - 2 for a, b in halves), f"page {n + 1}: the English line in the text half ({halves[:2]})")
    for dpi in (150, 300):
        img = page.render(scale=dpi / 72).to_pil().convert("L").point(lambda v: 255 if v > 128 else 0)
        found = zxingcpp.read_barcodes(img)
        links = [r.text for r in found]
        check(sorted(links) == sorted(f"https://armadaresidence.com/your-voice/#{c}" for c in sheet), f"page {n + 1} at {dpi} dpi: {len(links)} QR codes of {len(sheet)}, each its own code")
    px = dpi / 25.4
    for r in found:
        code = r.text.split("#")[1]
        i = sheet.index(code) if code in sheet else -1
        p = r.position
        xs = [q.x / px for q in (p.top_left, p.top_right, p.bottom_left, p.bottom_right)]
        ys = [q.y / px for q in (p.top_left, p.top_right, p.bottom_left, p.bottom_right)]
        # Arabic: the first card of a row is the right one; in each card the code is the left half
        left, top = 20 + (0 if i % 2 else 85), 11 + 55 * (i // 2)
        inside = min(xs) > left + 4 and max(xs) < left + 42.5 - 4 and min(ys) > top + 3 and max(ys) < top + 55 - 3
        check(inside, f"page {n + 1}: the QR of card {i + 1} in its half, 4 mm clear of the fold and the edges (x {min(xs) - left:.1f}–{max(xs) - left:.1f}, y {min(ys) - top:.1f}–{max(ys) - top:.1f} mm)")
        check(25 < max(xs) - min(xs) < 28, f"page {n + 1}: a QR of {max(xs) - min(xs):.1f} mm")
    # the cutting lines: a hairline on every edge of the first card
    grey = page.render(scale=600 / 72).to_pil().convert("L")
    q = 600 / 25.4

    def line(x0, y0, x1, y1):
        steps = 40
        hits = 0
        for k in range(steps):
            x, y = x0 + (x1 - x0) * (k + 0.5) / steps, y0 + (y1 - y0) * (k + 0.5) / steps
            around = [grey.getpixel((int(x * q) + (d if x0 == x1 else 0), int(y * q) + (d if y0 == y1 else 0))) for d in range(-5, 6)]
            hits += min(around) < 200
        return hits / steps

    for name, seg in {"right edge": (190, 11, 190, 66), "middle": (105, 11, 105, 66), "top": (105, 11, 190, 11), "bottom": (105, 66, 190, 66)}.items():
        check(line(*seg) > 0.9, f"page {n + 1}: the cutting line of a card 85 × 55 mm — {name} ({line(*seg):.0%})")

print(f"\n✗ your-voice-sheet-check: {len(fails)} of {checks} failed" if fails else f"✓ your-voice-sheet-check: {checks} checks passed ({sum(len(s) for _, s in want)} cards on {len(want)} sheets)")
sys.exit(1 if fails else 0)
