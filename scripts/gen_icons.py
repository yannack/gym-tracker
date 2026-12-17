#!/usr/bin/env python3
"""
Deterministic zero-dependency PNG & SVG icon generator for Gym Tracker PWA.
Generates crisp dark-slate (#0f172a / #1e293b) + cyan (#38bdf8) + orange (#fb923c) dumbbell icons.
"""

import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(ROOT, "src", "icons")


def write_png(path: str, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)  # Filter type 0 (None)
        raw_rows.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def in_rounded_rect(x: float, y: float, x0: float, y0: float, x1: float, y1: float, r: float) -> bool:
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def render_dumbbell_icon(size: int, maskable: bool = False) -> bytes:
    buf = bytearray(size * size * 4)
    bg_outer = (15, 23, 42, 255)      # #0f172a
    bg_card = (30, 41, 59, 255)       # #1e293b
    cyan = (56, 189, 248, 255)        # #38bdf8
    orange = (251, 146, 60, 255)      # #fb923c
    slate = (148, 163, 184, 255)      # #94a3b8

    scale = 0.76 if maskable else 0.90
    half = size / 2.0

    for py in range(size):
        ny = (py - half) / (half * scale)
        for px in range(size):
            nx = (px - half) / (half * scale)
            idx = (py * size + px) * 4

            if not maskable and not in_rounded_rect(px, py, 0, 0, size - 1, size - 1, size * 0.22):
                buf[idx : idx + 4] = bytes((0, 0, 0, 0))
                continue

            color = bg_outer
            if in_rounded_rect(nx, ny, -0.88, -0.88, 0.88, 0.88, 0.24):
                color = bg_card

            # Center bar
            if in_rounded_rect(nx, ny, -0.34, -0.075, 0.34, 0.075, 0.04):
                color = slate
            # Inner heavy plates (cyan)
            if in_rounded_rect(nx, ny, -0.52, -0.44, -0.33, 0.44, 0.07) or in_rounded_rect(
                nx, ny, 0.33, -0.44, 0.52, 0.44, 0.07
            ):
                color = cyan
            # Outer plates (orange accent)
            if in_rounded_rect(nx, ny, -0.70, -0.31, -0.55, 0.31, 0.06) or in_rounded_rect(
                nx, ny, 0.55, -0.31, 0.70, 0.31, 0.06
            ):
                color = orange

            buf[idx : idx + 4] = bytes(color)

    return bytes(buf)


def main() -> None:
    os.makedirs(ICONS_DIR, exist_ok=True)
    write_png(os.path.join(ICONS_DIR, "icon-192.png"), 192, 192, render_dumbbell_icon(192, False))
    write_png(os.path.join(ICONS_DIR, "icon-512.png"), 512, 512, render_dumbbell_icon(512, False))
    write_png(
        os.path.join(ICONS_DIR, "icon-maskable-512.png"),
        512,
        512,
        render_dumbbell_icon(512, True),
    )

    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#1e293b"/>
  <rect x="42" y="59" width="44" height="10" rx="4" fill="#94a3b8"/>
  <rect x="28" y="34" width="13" height="60" rx="5" fill="#38bdf8"/>
  <rect x="87" y="34" width="13" height="60" rx="5" fill="#38bdf8"/>
  <rect x="16" y="43" width="10" height="42" rx="4" fill="#fb923c"/>
  <rect x="102" y="43" width="10" height="42" rx="4" fill="#fb923c"/>
</svg>
"""
    with open(os.path.join(ICONS_DIR, "favicon.svg"), "w", encoding="utf-8") as f:
        f.write(svg)
    print("Generated PWA icons in", ICONS_DIR)


if __name__ == "__main__":
    main()
