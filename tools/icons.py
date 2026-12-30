"""Draws the icon of the program in every size that Windows, macOS, Linux and the Microsoft Store want.

python tools/icons.py        needs Pillow
"""
from pathlib import Path

from PIL import Image, ImageDraw

SHELL = Path(__file__).parent.parent / "apps" / "desktop" / "src-tauri"
GROUND, RING, LIVE = (20, 35, 42, 255), (200, 208, 212, 255), (47, 216, 111, 255)
FINE = 4


def icon(size: int, share: float = 1.0, ground: bool = True, wide: int = 0) -> Image.Image:
    """`share`: how much of the picture the square takes. `wide`: another width, with the mark in the middle."""
    w, h = (wide or size) * FINE, size * FINE
    page = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    pen = ImageDraw.Draw(page)
    box = h * share
    left, top = (w - box) / 2, (h - box) / 2
    if ground:
        pen.rounded_rectangle((left, top, left + box - 1, top + box - 1), box * 0.22, GROUND)

    def dot(radius: float, colour: tuple[int, ...]) -> None:
        r = box * radius
        pen.ellipse((w / 2 - r, h / 2 - r, w / 2 + r, h / 2 + r), colour)

    big = 1.0 if ground else 1.7
    dot(0.275 * big, RING)
    if ground:
        dot(0.175 * big, GROUND)
    else:
        r = box * 0.175 * big
        pen.ellipse((w / 2 - r, h / 2 - r, w / 2 + r, h / 2 + r), (0, 0, 0, 0))
    dot(0.108 * big, LIVE)
    return page.resize((wide or size, size), Image.Resampling.LANCZOS)


icons = SHELL / "icons"
icons.mkdir(exist_ok=True)
for name, size in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
    icon(size).save(icons / f"{name}.png", optimize=True)
sizes = (16, 24, 32, 48, 64, 128, 256)
icon(256).save(icons / "icon.ico", sizes=[(s, s) for s in sizes], append_images=[icon(s) for s in sizes[:-1]])
# A Mac leaves some room around its icons.
icon(1024, 0.82).save(icons / "icon.icns")

store = SHELL / "store" / "images"
store.mkdir(parents=True, exist_ok=True)
for name, size in (("Square44x44Logo", 44), ("Square150x150Logo", 150), ("StoreLogo", 50)):
    icon(size).save(store / f"{name}.png", optimize=True)
    icon(size * 2).save(store / f"{name}.scale-200.png", optimize=True)
for size in (16, 24, 32, 48, 256):
    icon(size).save(store / f"Square44x44Logo.targetsize-{size}_altform-unplated.png", optimize=True)
icon(150, 0.62, wide=310).save(store / "Wide310x150Logo.png", optimize=True)
icon(300, 0.62, wide=620).save(store / "Wide310x150Logo.scale-200.png", optimize=True)
