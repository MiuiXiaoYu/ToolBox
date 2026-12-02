"""Generate the toolbox app icon (run from the project root)."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 256
SCALE = 4
ASSETS = Path(__file__).resolve().parent.parent / "assets"


def rounded(draw: ImageDraw.ImageDraw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(
        tuple(value * SCALE for value in box),
        radius=radius * SCALE,
        fill=fill,
        outline=outline,
        width=width * SCALE,
    )


def build() -> Image.Image:
    big = Image.new("RGBA", (SIZE * SCALE, SIZE * SCALE), (0, 0, 0, 0))
    canvas = ImageDraw.Draw(big)

    # Diagonal emerald gradient clipped to a rounded square.
    gradient = Image.new("RGB", (SIZE * SCALE, SIZE * SCALE))
    pixels = gradient.load()
    start = (24, 190, 132)
    end = (6, 112, 80)
    total = SIZE * SCALE * 2
    for y in range(SIZE * SCALE):
        for x in range(SIZE * SCALE):
            t = (x + y) / total
            pixels[x, y] = tuple(
                int(start[channel] * (1 - t) + end[channel] * t)
                for channel in range(3)
            )
    mask = Image.new("L", big.size, 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle(
        (4 * SCALE, 4 * SCALE, 252 * SCALE, 252 * SCALE),
        radius=58 * SCALE,
        fill=255,
    )
    big.paste(gradient, (0, 0), mask)
    canvas = ImageDraw.Draw(big)

    # Soft highlight in the upper-left.
    glow = Image.new("RGBA", big.size, (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.ellipse(
        (24 * SCALE, 12 * SCALE, 190 * SCALE, 160 * SCALE),
        fill=(255, 255, 255, 26),
    )
    big.alpha_composite(glow)

    # Toolbox handle (body overlaps the lower half).
    rounded(
        canvas,
        (91, 37, 165, 107),
        30,
        outline=(255, 255, 255, 255),
        width=15,
    )

    # Toolbox body.
    rounded(canvas, (38, 88, 218, 207), 22, fill=(255, 255, 255, 255))

    # Emerald latch band and latch.
    rounded(canvas, (38, 124, 218, 144), 3, fill=(10, 143, 101, 255))
    rounded(canvas, (110, 114, 146, 154), 8, fill=(6, 112, 80, 255))
    rounded(canvas, (121, 126, 135, 143), 4, fill=(255, 255, 255, 255))

    # Two subtle vents / grip lines so the silhouette reads as a toolbox.
    rounded(canvas, (61, 173, 101, 182), 4, fill=(201, 233, 222, 255))
    rounded(canvas, (155, 173, 195, 182), 4, fill=(201, 233, 222, 255))

    return big.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    image = build()
    image.save(ASSETS / "toolbox.png")
    image.save(
        ASSETS / "toolbox.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Wrote {ASSETS / 'toolbox.ico'}")


if __name__ == "__main__":
    main()
