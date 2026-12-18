#!/usr/bin/env python3
"""Generate the Android launcher icons (legacy PNG + adaptive icon foreground).

Design: rounded blue gradient square with a bold white "成" glyph and a short
white accent bar underneath.  Run with a Python that has Pillow installed:

    python android/tools/make_icons.py

The generated PNGs are committed under android/res/mipmap-* so a normal build
does not need Pillow.
"""
from __future__ import annotations

import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
except Exception as exc:  # pragma: no cover - developer convenience only
    print(f"Pillow is required to regenerate icons: {exc}", file=sys.stderr)
    sys.exit(1)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "res")

DENSITIES = {
    "mdpi": 1.0,
    "hdpi": 1.5,
    "xhdpi": 2.0,
    "xxhdpi": 3.0,
    "xxxhdpi": 4.0,
}

# Legacy launcher icon: 48dp base.
LEGACY_DP = 48
# Adaptive icon layers: 108dp canvas, safe zone is the centre 66dp.
ADAPTIVE_DP = 108

BLUE_TOP = (59, 130, 246)      # #3B82F6
BLUE_BOTTOM = (29, 78, 216)    # #1D4ED8
WHITE = (255, 255, 255)

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]


def find_font() -> str:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return path
    raise SystemExit("No suitable CJK font found; install one or edit FONT_CANDIDATES.")


def vertical_gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (size, size), top)
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        r = round(top[0] + (bottom[0] - top[0]) * t)
        g = round(top[1] + (bottom[1] - top[1]) * t)
        b = round(top[2] + (bottom[2] - top[2]) * t)
        for x in range(size):
            px[x, y] = (r, g, b)
    return img


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return mask


def draw_glyph(size: int, font_path: str, glyph_ratio: float, shade: bool = True) -> Image.Image:
    """Return a transparent RGBA layer with the white glyph + accent bar centred."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    font_px = max(8, round(size * glyph_ratio))
    font = ImageFont.truetype(font_path, font_px)
    draw = ImageDraw.Draw(layer)
    text = "成"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    # Optical centre: lift the glyph slightly so the accent bar balances it.
    bar_h = max(2, round(size * 0.045))
    bar_w = max(4, round(size * 0.26))
    bar_gap = max(2, round(size * 0.045))
    block_h = th + bar_gap + bar_h
    top = (size - block_h) / 2.0 - size * 0.02
    x = (size - tw) / 2.0 - bbox[0]
    y = top - bbox[1]

    if shade:
        shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        sd = ImageDraw.Draw(shadow)
        off = max(1, round(size * 0.012))
        sd.text((x + off, y + off), text, font=font, fill=(15, 23, 42, 90))
        shadow = shadow.filter(ImageFilter.GaussianBlur(max(1, size * 0.012)))
        layer = Image.alpha_composite(layer, shadow)
        draw = ImageDraw.Draw(layer)

    draw.text((x, y), text, font=font, fill=WHITE + (255,))
    bar_top = top + th + bar_gap
    bar_left = (size - bar_w) / 2.0
    draw.rounded_rectangle(
        (bar_left, bar_top, bar_left + bar_w, bar_top + bar_h),
        radius=bar_h / 2.0,
        fill=(255, 255, 255, 235),
    )
    return layer


def make_legacy(size: int, font_path: str, round_icon: bool = False) -> Image.Image:
    gradient = vertical_gradient(size, BLUE_TOP, BLUE_BOTTOM)
    glyph = draw_glyph(size, font_path, 0.50)
    icon = Image.alpha_composite(gradient.convert("RGBA"), glyph)
    if round_icon:
        mask = circle_mask(size)
    else:
        mask = rounded_mask(size, round(size * 0.23))
    icon.putalpha(mask)
    return icon


def make_adaptive_foreground(size: int, font_path: str) -> Image.Image:
    # Content must stay inside the centre 66/108 safe zone (~61%).
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    glyph = draw_glyph(size, font_path, 0.42)
    layer = Image.alpha_composite(layer, glyph)
    return layer


def main() -> None:
    font_path = find_font()
    print(f"font: {font_path}")
    for name, scale in DENSITIES.items():
        out_dir = os.path.join(RES, f"mipmap-{name}")
        os.makedirs(out_dir, exist_ok=True)

        legacy_px = round(LEGACY_DP * scale)
        # Render at 4x then downscale for crisp anti-aliasing.
        big = legacy_px * 4
        legacy = make_legacy(big, font_path, round_icon=False).resize((legacy_px, legacy_px), Image.LANCZOS)
        legacy.save(os.path.join(out_dir, "ic_launcher.png"), optimize=True)

        legacy_round = make_legacy(big, font_path, round_icon=True).resize((legacy_px, legacy_px), Image.LANCZOS)
        legacy_round.save(os.path.join(out_dir, "ic_launcher_round.png"), optimize=True)

        adaptive_px = round(ADAPTIVE_DP * scale)
        fg_big = adaptive_px * 3
        fg = make_adaptive_foreground(fg_big, font_path).resize((adaptive_px, adaptive_px), Image.LANCZOS)
        fg.save(os.path.join(out_dir, "ic_launcher_foreground.png"), optimize=True)

        print(f"  mipmap-{name}: ic_launcher.png {legacy_px}px, ic_launcher_round.png {legacy_px}px, foreground {adaptive_px}px")

    # A large preview for README / visual review.
    preview = make_legacy(512, font_path, round_icon=False)
    preview.save(os.path.join(ROOT, "icon-preview.png"), optimize=True)
    print("done.")


if __name__ == "__main__":
    main()
