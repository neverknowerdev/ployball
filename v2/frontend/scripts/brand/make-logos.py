#!/usr/bin/env python3
"""Draws the PloyBall pixel logo and writes the brand images in public/.

Usage (from v2/frontend):  python3 scripts/brand/make-logos.py

Everything is drawn from the bitmaps below, so the output is crisp at any
size. The script is idempotent: icon.png and hero.png keep their illustration
and only the logo area at the top is repainted.
"""
from pathlib import Path

from PIL import Image, ImageDraw

PUBLIC = Path(__file__).resolve().parents[2] / "public"

GREEN = (24, 173, 79, 255)
GREEN_LINE = (3, 161, 53, 255)
WHITE = (255, 255, 255, 255)
INK = (17, 24, 39, 255)  # gray-900, for light backgrounds
ORANGE = (249, 166, 59, 255)  # accent on green backgrounds (icon, social card)
ORANGE_LINE = (226, 140, 36, 255)

# 7x7 pixel ball (G green, W white), same pattern as the old app logo.
BALL = [
    "..GGG..",
    ".GWGWG.",
    "GWGWGWG",
    "GGWGWGG",
    "GWGWGWG",
    ".GWGWG.",
    "..GGG..",
]

# Pixel glyphs on the grid of the original TactiBall wordmark (same as the
# landing page): cap height 15 rows, x-height from row 4, descender to row 17.
GLYPHS = {
    "P": [
        "########..",
        "#########.",
        "##########",
        "###...####",
        "###....###",
        "###....###",
        "###...####",
        "##########",
        "#########.",
        "########..",
        "###.......",
        "###.......",
        "###.......",
        "###.......",
        "###.......",
    ],
    "l": [
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
        "###",
    ],
    "o": [
        "..........",
        "..........",
        "..........",
        "..........",
        "..######..",
        ".########.",
        "##########",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "##########",
        ".########.",
        "..######..",
    ],
    "y": [
        "..........",
        "..........",
        "..........",
        "..........",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "###....###",
        "##########",
        ".#########",
        "..########",
        ".......###",
        ".#########",
        ".########.",
    ],
    "B": [
        "########..",
        "#########.",
        "##########",
        "###...####",
        "###....###",
        "###...####",
        "##########",
        "#########.",
        "##########",
        "###...####",
        "###....###",
        "###...####",
        "##########",
        "#########.",
        "########..",
    ],
    "a": [
        "..........",
        "..........",
        "..........",
        "..........",
        "..######..",
        ".########.",
        "##########",
        ".......###",
        "..########",
        ".#########",
        "###....###",
        "###....###",
        "##########",
        ".#########",
        "..####.###",
    ],
}
ROWS = 18  # including descender
GAP = 2  # columns between letters


def wordmark(unit, ploy_color, ball_color=GREEN):
    """'Ploy' in ploy_color, 'Ball' in ball_color, unit px per pixel."""
    parts = [("Ploy", ploy_color), ("Ball", ball_color)]
    cols = []
    for text, color in parts:
        for ch in text:
            g = GLYPHS[ch]
            w = max(len(r) for r in g)
            cols.append((g, w, color))
    total = sum(w for _, w, _ in cols) + GAP * (len(cols) - 1)
    img = Image.new("RGBA", (total * unit, ROWS * unit), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x = 0
    for g, w, color in cols:
        for r, row in enumerate(g):
            for c, px in enumerate(row):
                if px == "#":
                    d.rectangle([(x + c) * unit, r * unit, (x + c + 1) * unit - 1, (r + 1) * unit - 1], fill=color)
        x += w + GAP
    return img


def ball(cell, color=GREEN, line_color=GREEN_LINE):
    img = Image.new("RGBA", (7 * cell, 7 * cell), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    line = max(1, cell // 24)
    for r, row in enumerate(BALL):
        for c, px in enumerate(row):
            if px == ".":
                continue
            box = [c * cell, r * cell, (c + 1) * cell - 1, (r + 1) * cell - 1]
            d.rectangle(box, fill=line_color)
            inner = [box[0] + line, box[1] + line, box[2] - line, box[3] - line]
            d.rectangle(inner, fill=WHITE if px == "W" else color)
    return img


def stacked(width, ploy_color, accent=GREEN, accent_line=GREEN_LINE, ball_frac=0.36, gap_frac=0.06):
    """Ball above the wordmark, as wide as `width`. Returns a tight RGBA image."""
    wm_cols = wordmark(1, ploy_color).width
    unit = max(1, width // wm_cols)
    wm = wordmark(unit, ploy_color, accent)
    cell = max(1, int(wm.width * ball_frac) // 7)
    b = ball(cell, accent, accent_line)
    gap = int(wm.width * gap_frac)
    img = Image.new("RGBA", (wm.width, b.height + gap + wm.height), (0, 0, 0, 0))
    img.alpha_composite(b, ((wm.width - b.width) // 2, 0))
    img.alpha_composite(wm, (0, b.height + gap))
    return img


def centered(canvas_size, art, bg=(0, 0, 0, 0)):
    img = Image.new("RGBA", canvas_size, bg)
    img.alpha_composite(art, ((canvas_size[0] - art.width) // 2, (canvas_size[1] - art.height) // 2))
    return img


def repaint_header(path, cell_box, logo_width):
    """Covers the old logo (cell_box, inside the green header cell) and draws the new one."""
    img = Image.open(path).convert("RGBA")
    x0, y0, x1, y1 = cell_box
    ImageDraw.Draw(img).rectangle(cell_box, fill=GREEN)
    # Green would vanish on the green cell, so the accent is orange here.
    art = stacked(logo_width, WHITE, ORANGE, ORANGE_LINE, ball_frac=0.34)
    ax = x0 + (x1 - x0 + 1 - art.width) // 2
    ay = y0 + (y1 - y0 + 1 - art.height) // 2
    img.alpha_composite(art, (ax, ay))
    img.save(path, optimize=True)


def main():
    # In-app logo on the dark home page and rules page.
    big = stacked(480, WHITE)
    big.save(PUBLIC / "logo2.png", optimize=True)
    # Square logos (light and dark variants), also used as the splash image.
    dark = centered((200, 200), stacked(168, INK))
    dark.save(PUBLIC / "logo.png", optimize=True)
    dark.save(PUBLIC / "splash.png", optimize=True)
    centered((200, 200), stacked(168, WHITE)).save(PUBLIC / "logo-white.png", optimize=True)
    # Illustrated app icon and social card: repaint the header cell only.
    repaint_header(PUBLIC / "icon.png", (330, 16, 688, 264), 300)
    repaint_header(PUBLIC / "hero.png", (322, 0, 877, 262), 300)


if __name__ == "__main__":
    main()
