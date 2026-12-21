#!/usr/bin/env python3
"""Generate the 1200x630 Ownerz Open Graph card from original assets.

Only the original cosmic artwork and transparent logotype are composited;
the logo is never redrawn. Output: public/ownerz-og.jpg (the share card). Seed it into Workers KV
under the key in src/site-meta.ts (OG_IMAGE_KV_KEY); the Worker serves
/assets/ownerz-og.jpg from KV so the card stays out of the bundle.
Run from the repository root: python3 scripts/generate-og-image.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

# Decompression-bomb guard: source artwork is a few megapixels; a huge
# image is the wrong asset and PIL must refuse it, not allocate for it.
Image.MAX_IMAGE_PIXELS = 16_000_000

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT.parent / "ownerz-assets"
BACKGROUND = ASSETS / "ownerz_cosmic_background.png"
LOGOTYPE = ASSETS / "ownerz_logotype_cropped.png"
WIDTH, HEIGHT = 1200, 630

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REGULAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def cover_crop(image: Image.Image, focus_x: float = 0.62, focus_y: float = 0.34) -> Image.Image:
    """Crop to 1200x630 keeping the constellation butterfly in frame."""
    target = WIDTH / HEIGHT
    if image.width / image.height > target:
        crop_w = round(image.height * target)
        left = round((image.width - crop_w) * focus_x)
        box = (left, 0, left + crop_w, image.height)
    else:
        crop_h = round(image.width / target)
        top = round((image.height - crop_h) * focus_y)
        box = (0, top, image.width, top + crop_h)
    return image.crop(box).resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)


def left_shade(canvas: Image.Image) -> Image.Image:
    """Darken the left half so the logotype and copy stay legible."""
    shade = Image.new("L", (WIDTH, 1))
    for x in range(WIDTH):
        # Strong at the left edge, fully clear past ~72% of the width.
        t = max(0.0, 1.0 - x / (WIDTH * 0.72))
        shade.putpixel((x, 0), round(215 * t * t))
    shade = shade.resize((WIDTH, HEIGHT))
    # Bottom shade too: copy sits over the planet horizon glow.
    bottom = Image.new("L", (1, HEIGHT))
    for y in range(HEIGHT):
        t = max(0.0, (y - HEIGHT * 0.62) / (HEIGHT * 0.38))
        bottom.putpixel((0, y), round(150 * t * t))
    from PIL import ImageChops

    shade = ImageChops.lighter(shade, bottom.resize((WIDTH, HEIGHT)))
    dark = Image.new("RGBA", (WIDTH, HEIGHT), (3, 5, 20, 255))
    return Image.composite(dark, canvas, shade)


def tracked(draw: ImageDraw.ImageDraw, xy, text, font, fill, tracking=0):
    x, y = xy
    for char in text:
        draw.text((x, y), char, font=font, fill=fill)
        x += draw.textlength(char, font=font) + tracking
    return x


def main() -> None:
    background = Image.open(BACKGROUND).convert("RGBA")
    background = ImageEnhance.Contrast(background).enhance(1.05)
    canvas = left_shade(cover_crop(background))

    # Original logotype (butterfly + OWNERZ + Post Quantum Sovereign).
    logo = Image.open(LOGOTYPE).convert("RGBA")
    logo_w = 600
    logo_h = round(logo.height * logo_w / logo.width)
    logo = logo.resize((logo_w, logo_h), Image.Resampling.LANCZOS)
    # Soft shadow so the silver mark reads over the stars.
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    alpha = logo.split()[3].point(lambda a: round(a * 0.55))
    shadow.paste((0, 0, 0), (68, 54), alpha)
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(10)))
    canvas.alpha_composite(logo, (64, 48))

    draw = ImageDraw.Draw(canvas)
    eyebrow = ImageFont.truetype(FONT_MONO, 21)
    headline = ImageFont.truetype(FONT_BOLD, 58)
    sub = ImageFont.truetype(FONT_REGULAR, 27)
    domain = ImageFont.truetype(FONT_MONO, 22)

    y = 48 + logo_h + 34
    tracked(draw, (68, y), "// PQC-READY · AGENT-NATIVE", eyebrow, (94, 234, 212, 255), tracking=2)
    y += 42
    draw.text((64, y), "PRIVATE TOOLS", font=headline, fill=(248, 250, 255, 255))
    y += 66
    draw.text((64, y), "FOR AGENTS.", font=headline, fill=(248, 250, 255, 255))
    y += 82
    draw.text((68, y), "Private payments, encrypted channels,", font=sub, fill=(203, 213, 245, 255))
    y += 38
    draw.text((68, y), "signed receipts.", font=sub, fill=(203, 213, 245, 255))

    # Accent rule + domain, bottom-left, clear of the planet horizon.
    draw.rectangle((68, HEIGHT - 64, 132, HEIGHT - 60), fill=(94, 234, 212, 255))
    tracked(draw, (68, HEIGHT - 46), "ownerz.naiamstudio.com", domain, (226, 232, 255, 255), tracking=1)

    out = ROOT / "public" / "ownerz-og.jpg"
    canvas.convert("RGB").save(out, quality=72, optimize=True, progressive=True)

    print(f"Wrote {out} ({WIDTH}x{HEIGHT}, {out.stat().st_size} bytes); seed it into KV as ownerz-og-v0.32.1.jpg")


if __name__ == "__main__":
    main()
