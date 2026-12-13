"""Generate crisp supersampled PWA & iOS nautical app icons for Tally Ho."""

from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "icons"

SIZE = 1024  # High-res master canvas before Lanczos downsample


def draw_vertical_gradient(
    width: int,
    height: int,
    top_rgb: tuple[int, int, int],
    bot_rgb: tuple[int, int, int],
) -> Image.Image:
    grad = Image.new("RGBA", (1, height))
    px = grad.load()
    for y in range(height):
        t = y / max(1, height - 1)
        t_smooth = t * t * (3.0 - 2.0 * t)
        r = round(top_rgb[0] + (bot_rgb[0] - top_rgb[0]) * t_smooth)
        g = round(top_rgb[1] + (bot_rgb[1] - top_rgb[1]) * t_smooth)
        b = round(top_rgb[2] + (bot_rgb[2] - top_rgb[2]) * t_smooth)
        px[0, y] = (r, g, b, 255)
    return grad.resize((width, height), Image.Resampling.BILINEAR)


def add_radial_glow(
    base: Image.Image,
    cx: float,
    cy: float,
    radius: float,
    color_rgba: tuple[int, int, int, int],
) -> Image.Image:
    glow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(glow)
    x0, y0 = cx - radius, cy - radius
    x1, y1 = cx + radius, cy + radius
    draw.ellipse([x0, y0, x1, y1], fill=color_rgba)
    glow = glow.filter(ImageFilter.GaussianBlur(radius * 0.42))
    return Image.alpha_composite(base, glow)


def render_master_icon(scale_artwork: float = 1.0, rounded_mask: bool = False) -> Image.Image:
    """Render 1024x1024 RGBA icon artwork centered at (512, 512)."""
    canvas = draw_vertical_gradient(SIZE, SIZE, (10, 22, 31), (22, 48, 68))
    canvas = add_radial_glow(canvas, SIZE * 0.5, SIZE * 0.44, SIZE * 0.34, (64, 130, 168, 70))
    canvas = add_radial_glow(canvas, SIZE * 0.5, SIZE * 0.56, SIZE * 0.24, (217, 181, 107, 26))

    art = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(art)

    cx = SIZE * 0.5
    cy = SIZE * 0.5

    def pt(nx: float, ny: float) -> tuple[float, float]:
        """Map normalized [-1, 1] art space into scaled canvas pixels."""
        half = SIZE * 0.5 * scale_artwork
        return (cx + nx * half, cy + ny * half)

    def poly(points: list[tuple[float, float]], fill: tuple[int, int, int, int]) -> None:
        draw.polygon([pt(x, y) for x, y in points], fill=fill)

    def line(
        p0: tuple[float, float],
        p1: tuple[float, float],
        fill: tuple[int, int, int, int],
        width_norm: float,
    ) -> None:
        w = max(2, round(SIZE * 0.5 * scale_artwork * width_norm))
        draw.line([pt(*p0), pt(*p1)], fill=fill, width=w)

    brass = (217, 181, 107, 255)
    brass_soft = (217, 181, 107, 155)
    brass_bright = (238, 209, 142, 255)
    cream = (247, 240, 226, 255)
    cream_shaded = (224, 214, 194, 240)
    sea_foam = (165, 212, 232, 210)
    sea_deep = (118, 178, 208, 160)

    # Outer & inner brass compass bezels
    r_outer = 0.80
    r_inner = 0.725
    ox0, oy0 = pt(-r_outer, -r_outer)
    ox1, oy1 = pt(r_outer, r_outer)
    draw.ellipse([ox0, oy0, ox1, oy1], outline=brass, width=max(3, round(10 * scale_artwork)))

    ix0, iy0 = pt(-r_inner, -r_inner)
    ix1, iy1 = pt(r_inner, r_inner)
    draw.ellipse([ix0, iy0, ix1, iy1], outline=brass_soft, width=max(2, round(4 * scale_artwork)))

    # 8 compass ticks (cardinal slightly longer + brighter)
    for i in range(8):
        angle = i * (math.pi / 4.0)
        is_cardinal = i % 2 == 0
        r_a = 0.725 if is_cardinal else 0.742
        r_b = 0.80
        ca = math.cos(angle)
        sa = math.sin(angle)
        line(
            (ca * r_a, sa * r_a),
            (ca * r_b, sa * r_b),
            brass_bright if is_cardinal else brass_soft,
            0.015 if is_cardinal else 0.009,
        )

    # North pointer diamond on top compass bezel
    poly([(0.0, -0.845), (-0.038, -0.755), (0.038, -0.755)], brass_bright)

    # Mast & gaff & boom spars
    line((-0.07, 0.31), (-0.07, -0.56), brass_bright, 0.018)  # Main mast
    line((-0.07, -0.34), (-0.43, -0.52), brass_bright, 0.014)  # Gaff spar angled aft
    line((-0.07, 0.21), (-0.49, 0.23), brass_bright, 0.015)    # Main boom
    line((-0.07, 0.29), (0.56, 0.25), brass_bright, 0.014)     # Bowsprit extending forward

    # Gaff Mainsail (classic 4-sided gaff rig silhouette)
    poly(
        [
            (-0.085, 0.19),
            (-0.085, -0.32),
            (-0.42, -0.49),
            (-0.47, 0.21),
        ],
        cream,
    )

    # Gaff Jackyard Topsail above the gaff
    poly(
        [
            (-0.085, -0.345),
            (-0.085, -0.55),
            (-0.39, -0.495),
        ],
        cream_shaded,
    )

    # Inner Staysail
    poly(
        [
            (-0.05, 0.24),
            (-0.05, -0.30),
            (0.28, 0.255),
        ],
        cream,
    )

    # Outer Flying Jib to bowsprit tip
    poly(
        [
            (0.08, -0.10),
            (-0.05, -0.50),
            (0.535, 0.24),
            (0.26, 0.245),
        ],
        cream_shaded,
    )

    # Classic Gaff Cutter Hull (straight stem, overhanging counter stern)
    poly(
        [
            (-0.46, 0.315),  # stern taffrail
            (0.37, 0.29),    # stem head
            (0.32, 0.425),   # forefoot
            (-0.36, 0.425),  # counter heel
        ],
        cream,
    )
    # Brass sheer stripe along hull topsides
    line((-0.44, 0.34), (0.355, 0.318), brass, 0.014)

    # Two stylized wave arcs underneath the hull
    wave_1 = [
        (-0.56, 0.445),
        (-0.36, 0.415),
        (-0.14, 0.455),
        (0.08, 0.415),
        (0.30, 0.455),
        (0.54, 0.420),
    ]
    for a, b in zip(wave_1, wave_1[1:]):
        line(a, b, sea_foam, 0.020)

    wave_2 = [
        (-0.44, 0.525),
        (-0.22, 0.495),
        (0.0, 0.535),
        (0.22, 0.495),
        (0.44, 0.528),
    ]
    for a, b in zip(wave_2, wave_2[1:]):
        line(a, b, sea_deep, 0.015)

    composed = Image.alpha_composite(canvas, art)

    if rounded_mask:
        mask = Image.new("L", (SIZE, SIZE), 0)
        mdraw = ImageDraw.Draw(mask)
        radius = round(SIZE * 0.215)
        mdraw.rounded_rectangle([0, 0, SIZE - 1, SIZE - 1], radius=radius, fill=255)
        out = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
        out.paste(composed, (0, 0), mask)
        return out

    return composed


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Standard icons ("any" purpose) with crisp rounded square frame
    master_std = render_master_icon(scale_artwork=1.0, rounded_mask=True)
    master_std.resize((192, 192), Image.Resampling.LANCZOS).save(
        OUT_DIR / "icon-192.png", format="PNG", optimize=True
    )
    master_std.resize((512, 512), Image.Resampling.LANCZOS).save(
        OUT_DIR / "icon-512.png", format="PNG", optimize=True
    )

    # Maskable Android icon: opaque full-bleed background, artwork tucked in inner ~74% safe circle
    master_maskable = render_master_icon(scale_artwork=0.74, rounded_mask=False).convert("RGB")
    master_maskable.resize((512, 512), Image.Resampling.LANCZOS).save(
        OUT_DIR / "icon-512-maskable.png", format="PNG", optimize=True
    )

    # iOS Apple Touch Icon: strictly opaque RGB (no alpha channel!)
    master_apple = render_master_icon(scale_artwork=0.92, rounded_mask=False).convert("RGB")
    master_apple.resize((180, 180), Image.Resampling.LANCZOS).save(
        OUT_DIR / "apple-touch-icon.png", format="PNG", optimize=True
    )

    for fname in ("icon-192.png", "icon-512.png", "icon-512-maskable.png", "apple-touch-icon.png"):
        path = OUT_DIR / fname
        with Image.open(path) as im:
            print(f"{fname}: {im.size[0]}x{im.size[1]} mode={im.mode} bytes={path.stat().st_size}")


if __name__ == "__main__":
    main()
