#!/usr/bin/env python3
"""Draws docs/assets/how-it-works.png, the picture in the README: from a song to code, and where each step runs.

    node docs/assets/how-it-works.mjs /tmp/king      # the piece in the picture: its notes, its code, its figure
    python3 docs/assets/how-it-works.py /tmp/king    # needs pycairo and Pillow

Every word of the picture stands in STEPS and BELOW.
"""
import json
import math
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONTS = Path(os.environ.get("FONTS", HERE.parents[1] / "app/frontend/node_modules/@fontsource"))
conf = Path(tempfile.mkdtemp()) / "fonts.conf"
conf.write_text(
    '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>'
    f"<dir>{FONTS}</dir><cachedir>{conf.parent}</cachedir></fontconfig>"
)
os.environ["FONTCONFIG_FILE"] = str(conf)

import cairo  # noqa: E402
from PIL import Image  # noqa: E402

STEPS = [
    ("1", "You mark up to ten seconds", "in the browser",
     "The song is sent once. After that, a new choice is only a start and an end."),
    ("2", "A model writes down the notes", "on a graphics card that runs only when needed",
     "YourMT3+, trained further on synthesizers: pitch, time, instrument, drums."),
    ("3", "The notes become code", "on the server",
     "A converter writes it, Claude makes it readable, and a sandbox runs it before you get it."),
    ("4", "The page plays and draws it", "in the browser",
     "Change the code by hand or in words. Every song has a picture of its own."),
]
BELOW = "Or find one of 3,848 free scores: its notes go straight to step 3, in the page itself."

W, H, SCALE = 1000, 914, 2
DESK, PAPER, SLIP = "#aab6a3", "#f3f1eb", "#e9eeea"
INK, LEAD, RED, BLUE = "#14203a", "#4b5059", "#b9261f", "#3f78ad"


def rgb(code, alpha=1.0):
    return (*(int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)), alpha)


class Sheet:
    def __init__(self):
        self.surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, W * SCALE, H * SCALE)
        self.c = cairo.Context(self.surface)
        self.c.scale(SCALE, SCALE)
        self.c.set_line_cap(cairo.LINE_CAP_ROUND)
        self.c.set_line_join(cairo.LINE_JOIN_ROUND)

    def color(self, code, alpha=1.0):
        self.c.set_source_rgba(*rgb(code, alpha))

    def text(self, words, x, y, size, color=INK, width=None, font="Gidole", spacing=1.24):
        """Writes from y downwards, breaks at `width`, returns the y below the last line."""
        self.c.select_font_face(font)
        self.c.set_font_size(size)
        self.color(color)
        lines = [""]
        for word in words.split(" ") if width else [words]:
            longer = f"{lines[-1]} {word}" if lines[-1] else word
            if width and lines[-1] and self.c.text_extents(longer).x_advance > width:
                lines.append(word)
            else:
                lines[-1] = longer
        for line in lines:
            self.c.move_to(x, y + size * 0.86)
            self.c.show_text(line)
            y += size * spacing
        return y

    def stroke(self, points, color=INK, width=2.0, alpha=1.0):
        """A line by hand: through the points, a little bent."""
        self.color(color, alpha)
        self.c.set_line_width(width)
        self.c.move_to(*points[0])
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            long = math.hypot(x1 - x0, y1 - y0) or 1
            bend = 0.9 * math.sin(x0 * 0.7 + y1 * 0.3)
            nx, ny = -(y1 - y0) / long * bend, (x1 - x0) / long * bend
            self.c.curve_to(x0 + (x1 - x0) / 3 + nx, y0 + (y1 - y0) / 3 + ny,
                            x0 + 2 * (x1 - x0) / 3 - nx, y0 + 2 * (y1 - y0) / 3 - ny, x1, y1)
        self.c.stroke()

    def box(self, x, y, w, h, color=INK, width=2.0, over=6):
        """Four lines that cross at the corners, as on the page."""
        self.stroke([(x - over, y + 0.8), (x + w + over, y - 0.6)], color, width)
        self.stroke([(x - over + 1, y + h), (x + w + over - 1, y + h + 0.8)], color, width)
        self.stroke([(x, y - over), (x + 0.7, y + h + over)], color, width)
        self.stroke([(x + w, y - over + 1), (x + w - 0.6, y + h + over)], color, width)

    def arrow(self, x0, y0, x1, y1, color=RED):
        self.stroke([(x0, y0), (x1, y1)], color, 2.4)
        turn = math.atan2(y1 - y0, x1 - x0)
        for side in (2.62, -2.62):
            self.stroke([(x1, y1), (x1 + 11 * math.cos(turn + side), y1 + 11 * math.sin(turn + side))], color, 2.4)

    def shadowed(self, x, y, w, h, fill, deep=5, turn=0.0):
        self.c.save()
        self.c.translate(x + w / 2, y + h / 2)
        self.c.rotate(turn)
        for i in range(deep, 0, -1):
            self.color(INK, 0.035)
            self.c.rectangle(-w / 2 - i / 2, -h / 2 + i / 2, w + i, h + i)
            self.c.fill()
        self.color(fill)
        self.c.rectangle(-w / 2, -h / 2, w, h)
        self.c.fill()
        self.c.restore()

    def tape(self, x, y, long, turn, high=24):
        self.c.save()
        self.c.translate(x, y)
        self.c.rotate(turn)
        self.color("#dfcf9b", 0.86)
        self.c.rectangle(-long / 2, -high / 2, long, high)
        self.c.fill()
        self.c.restore()


def waveform(s, x, y, w, h):
    n, left, right = 96, 37, 62
    step = w / n
    a, b = x + left * step, x + right * step
    s.color("#6fb0e3", 0.26)
    s.c.rectangle(a, y, b - a, h)
    s.c.fill()
    for i in range(n):
        # eight beats, each with an attack and an end, on a slow wave
        beat = (i % 12) / 12
        loud = (0.32 + 0.68 * math.exp(-2.1 * beat)) * (0.62 + 0.38 * math.sin(i * 0.131 + 0.5))
        loud *= 0.8 + 0.2 * math.sin(i * 2.399)
        half = max(1.2, loud * h * 0.44)
        cx = x + (i + 0.5) * step
        inside = left <= i < right
        s.color(BLUE if inside else LEAD, 1 if inside else 0.55)
        s.c.set_line_width(2.5)
        s.c.move_to(cx, y + h / 2 - half)
        s.c.line_to(cx, y + h / 2 + half)
        s.c.stroke()
    for edge in (a, b):
        s.stroke([(edge, y - 6), (edge, y + h + 6)], INK, 2.4)
        s.color(INK)
        s.c.arc(edge, y + h / 2, 6.5, 0, 2 * math.pi)
        s.c.fill()


def roll(s, piece, x, y, w, h, beats=16):
    """The notes as bars: right hand red, left hand blue."""
    notes = [(n[0] / 100, n[1] / 100, n[2], line) for n, line in zip(piece["notes"], piece["line"]) if n[0] / 100 < beats]
    low, high = min(n[2] for n in notes) - 1, max(n[2] for n in notes) + 1
    row = h / (high - low + 1)
    for beat in range(0, beats + 1, 4):
        s.stroke([(x + w * beat / beats, y - 4), (x + w * beat / beats, y + h + 4)], LEAD, 1.0, 0.45)
    for pitch in range(low, high + 1):
        if pitch % 12 in (0, 5):
            cy = y + (high - pitch + 1) * row
            s.stroke([(x, cy), (x + w, cy)], LEAD, 0.7, 0.28)
    for start, long, pitch, line in sorted(notes, key=lambda n: -n[3]):
        left, top = x + w * start / beats, y + (high - pitch) * row
        wide = max(5, w * long / beats - 2.4)
        s.color(BLUE if line else RED, 0.55 if line else 0.86)
        s.c.rectangle(left + 1, top + 0.6, wide, row - 1.2)
        s.c.fill_preserve()
        s.color(INK, 0.75)
        s.c.set_line_width(0.9)
        s.c.stroke()


def code(s, piece, x, y, w, h):
    rows = [r for r in piece["code"].split("\n") if r.strip()]
    first = next(i for i, r in enumerate(rows) if "note(`<" in r)
    rows = [r[2:] for r in rows[first:first + 5]] + ["  …", ">`).sound(\"piano\")"]
    s.shadowed(x, y, w, h, SLIP, turn=-0.006)
    s.tape(x + w / 2, y, 76, -0.03, 20)
    top = y + 22
    for r in rows:
        note = r.strip().startswith("[")
        s.text(r, x + 18, top, 17.5, INK if note else BLUE, font="Share Tech Mono")
        top += 21.4


def picture(s, folder, x, y, size):
    raw = (folder / "figure.raw").read_bytes()
    px = int(math.sqrt(len(raw) / 4))
    image = Image.frombytes("RGBA", (px, px), raw)
    r, g, b, a = image.split()
    # cairo wants the colours multiplied by the alpha, in the order B G R A
    flat = Image.merge("RGBA", [Image.composite(ch, Image.new("L", ch.size, 0), Image.new("L", ch.size, 255)) for ch in (r, g, b, a)])
    data = bytearray(flat.tobytes())
    for i in range(0, len(data), 4):
        alpha = data[i + 3] / 255
        data[i], data[i + 1], data[i + 2] = int(data[i + 2] * alpha), int(data[i + 1] * alpha), int(data[i] * alpha)
    source = cairo.ImageSurface.create_for_data(data, cairo.FORMAT_ARGB32, px, px)
    cx, cy = x + size / 2, y + size / 2
    # the rings that every beat leaves on the sheet
    for ring, (radius, waves, deep) in enumerate([(size * 0.60, 26, 4.5), (size * 0.72, 26, 6.0), (size * 0.86, 39, 5.0)]):
        for phase in (0, math.pi):
            s.c.new_path()
            for i in range(721):
                t = 2 * math.pi * i / 720
                rr = radius + deep * math.cos(waves * t + phase)
                point = (cx + rr * math.sin(t), cy - rr * math.cos(t))
                s.c.move_to(*point) if i == 0 else s.c.line_to(*point)
            s.color(["#7a5fae", BLUE, "#b04a78"][ring], [0.75, 0.6, 0.4][ring])
            s.c.set_line_width(1.3)
            s.c.stroke()
    s.c.save()
    s.c.translate(x, y)
    s.c.scale(size / px, size / px)
    s.c.set_source_surface(source, 0, 0)
    s.c.get_source().set_filter(cairo.FILTER_BEST)
    s.c.paint()
    s.c.restore()


def main(folder):
    piece = json.loads((folder / "piece.json").read_text())
    s = Sheet()
    s.color(DESK)
    s.c.paint()
    s.shadowed(18, 16, W - 36, H - 34, PAPER, deep=9)

    wide, high = 412, 196
    left, right, upper, lower = 58, W - 58 - wide, 60, 466
    places = [(left, upper), (right, upper), (right, lower), (left, lower)]
    for (x, y), (number, title, where, words) in zip(places, STEPS):
        if number == "4":
            s.c.save()
            s.c.rectangle(x, y, wide, high)
            s.c.clip()
            picture(s, folder, x + wide / 2 - 88, y + high / 2 - 88, 176)
            s.c.restore()
        s.box(x, y, wide, high)
        if number == "1":
            waveform(s, x + 20, y + 30, wide - 40, high - 60)
        if number == "2":
            roll(s, piece, x + 20, y + 20, wide - 40, high - 40)
        if number == "3":
            code(s, piece, x + 26, y + 9, wide - 52, high - 16)
        below = s.text(f"{number}  {title}", x, y + high + 18, 29)
        below = s.text(where, x, below + 3, 20.5, RED)
        s.text(words, x, below + 5, 20.5, LEAD, width=wide)

    mid = upper + high / 2
    s.arrow(left + wide + 14, mid, right - 14, mid)
    s.arrow(right + wide / 2, lower - 47, right + wide / 2, lower - 15)
    mid = lower + high / 2
    s.arrow(right - 14, mid, left + wide + 14, mid)

    y = H - 78
    s.stroke([(left, y - 18), (W - left, y - 19)], LEAD, 1.0, 0.5)
    s.color(INK)
    s.c.set_line_width(2.3)
    s.c.arc(left + 11, y + 11, 8.5, 0, 2 * math.pi)
    s.c.stroke()
    s.stroke([(left + 17.5, y + 17.5), (left + 25, y + 25)], INK, 2.6)
    s.text(BELOW, left + 40, y, 21.5, INK)

    for x, y, turn in [(20, 18, -0.785), (W - 20, 18, 0.785), (20, H - 20, 0.785), (W - 20, H - 20, -0.785)]:
        s.tape(x, y, 96, turn)
    raw = folder / "how-it-works-large.png"
    s.surface.write_to_png(str(raw))
    out = Path(os.environ.get("OUT", HERE / "how-it-works.png"))
    # 192 colours are enough for paper, ink and one figure, and a third of the size
    Image.open(raw).convert("RGB").quantize(192, dither=Image.Dither.NONE).save(out, optimize=True)
    print(out, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
