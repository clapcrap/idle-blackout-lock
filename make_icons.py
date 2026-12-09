#!/usr/bin/env python3
"""Generate the extension icons (icons/icon16.png ... icon128.png).

Requires Pillow:  pip install Pillow
Usage:            python3 make_icons.py
"""
import os

from PIL import Image, ImageDraw

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icons")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (16, 32, 48, 128):
        im = Image.new("RGB", (size, size), "black")
        d = ImageDraw.Draw(im)
        # Lock body
        d.rectangle([size * 0.25, size * 0.45, size * 0.75, size * 0.78], fill="white")
        # Shackle
        d.arc(
            [size * 0.32, size * 0.18, size * 0.68, size * 0.55],
            start=180,
            end=360,
            fill="white",
            width=max(2, size // 12),
        )
        im.save(os.path.join(OUT_DIR, f"icon{size}.png"))
        print(f"icons/icon{size}.png")


if __name__ == "__main__":
    main()
