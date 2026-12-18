#!/usr/bin/env python3
"""Prepare ERC-8257 images from the original Ownerz assets.

The script only crops, resizes, and composites the downloaded cosmic artwork
and transparent logotype. It does not redraw or replace the logo. Outputs are
candidates for Ethan's visual approval, not approved public listing assets.
"""

from pathlib import Path

from PIL import Image, ImageEnhance


PUBLIC_DIR = Path(__file__).resolve().parent
ASSETS_DIR = PUBLIC_DIR.parents[1] / "ownerz-assets"
BACKGROUND = ASSETS_DIR / "ownerz_cosmic_background.png"
LOGOTYPE = ASSETS_DIR / "ownerz_logotype_cropped.png"


def cover_crop(image: Image.Image, width: int, height: int, focus_y: float = 0.5) -> Image.Image:
    """Crop to the target aspect ratio, then resize to the exact dimensions."""
    source_ratio = image.width / image.height
    target_ratio = width / height
    if source_ratio > target_ratio:
        crop_width = round(image.height * target_ratio)
        left = (image.width - crop_width) // 2
        box = (left, 0, left + crop_width, image.height)
    else:
        crop_height = round(image.width / target_ratio)
        top = round((image.height - crop_height) * focus_y)
        top = max(0, min(image.height - crop_height, top))
        box = (0, top, image.width, top + crop_height)
    return image.crop(box).resize((width, height), Image.Resampling.LANCZOS)


def composite_logo(canvas: Image.Image, logo: Image.Image, width: int, center_y: int) -> Image.Image:
    height = round(logo.height * width / logo.width)
    resized = logo.resize((width, height), Image.Resampling.LANCZOS)
    x = (canvas.width - width) // 2
    y = center_y - height // 2
    canvas.alpha_composite(resized, (x, y))
    return canvas


def main() -> None:
    background = Image.open(BACKGROUND).convert("RGBA")
    logo = Image.open(LOGOTYPE).convert("RGBA")

    # Slight contrast lift preserves the original artwork while keeping the
    # silver logotype readable at marketplace thumbnail sizes.
    background = ImageEnhance.Contrast(background).enhance(1.04)

    icon = cover_crop(background, 1024, 1024, focus_y=0.42)
    icon = composite_logo(icon, logo, width=820, center_y=842)
    icon.save(PUBLIC_DIR / "ownerz-erc-icon.png", optimize=True)

    featured = cover_crop(background, 1600, 900, focus_y=0.38)
    featured = composite_logo(featured, logo, width=680, center_y=742)
    featured.save(PUBLIC_DIR / "ownerz-erc-featured.png", optimize=True)

    print("Wrote ownerz-erc-icon.png (1024x1024)")
    print("Wrote ownerz-erc-featured.png (1600x900)")


if __name__ == "__main__":
    main()
