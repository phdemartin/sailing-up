"""
Generates the historically faithful 1606 Dutch VOC 3-masted jacht "Duyfken" (public/models/duyfken.glb)
based on reference photographs of the Western Australia Duyfken replica.

Coordinate convention:
  Blender: +Y = bow, -Y = stern, +Z = up, X = port(-)/stbd(+)
  Three.js glTF export: three_x = bx, three_y = bz, three_z = -by

Articulated pivots exported for real-time 6-sail square-rigger + lateen + wheel animation:
  - DuyfForeLowerYardPivot  (fore course yard)
  - DuyfForeUpperYardPivot  (fore trapezoidal topsail yard)
  - DuyfMainLowerYardPivot  (main course yard)
  - DuyfMainUpperYardPivot  (main trapezoidal topsail yard)
  - DuyfSpritYardPivot      (spritsail yard under steep bowsprit)
  - DuyfMizzenYardPivot     (tilted lateen antenna yard on mizzenmast)
  - RudderPivot             (sternpost rudder with iron pintle straps)
  - HelmWheelPivot          (spoked oak & brass ship's wheel on quarterdeck)
"""

import math
import os
import random
import sys
import bpy
import bmesh
import mathutils
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_GLB = os.path.join(PROJECT_ROOT, "public", "models", "duyfken.glb")

if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_tally_ho as th


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def make_plank_image(
    name: str,
    width: int,
    height: int,
    base_rgb: tuple,
    seam_rgb: tuple,
    n_planks: int,
    horizontal: bool = True,
    seed: int = 42,
    treenails: bool = True,
):
    rng = random.Random(seed)
    img = bpy.data.images.new(name=name, width=width, height=height, alpha=True)
    px = [0.0] * (width * height * 4)

    plank_shades = [1.0 + rng.uniform(-0.12, 0.12) for _ in range(n_planks + 1)]
    plank_butts = [
        [int(rng.uniform(0.14, 0.86) * (width if horizontal else height)) for _ in range(2)]
        for _ in range(n_planks + 1)
    ]
    seam_w = max(1, (height if horizontal else width) // (n_planks * 14))

    for y in range(height):
        for x in range(width):
            along = x if horizontal else y
            across = y if horizontal else x
            across_max = height if horizontal else width

            plank_f = (across / across_max) * n_planks
            plank_i = int(plank_f) % n_planks
            local_across = (plank_f - int(plank_f)) * (across_max / n_planks)

            is_seam = local_across < seam_w or local_across > (across_max / n_planks - seam_w * 0.7)
            for bpos in plank_butts[plank_i]:
                if abs(along - bpos) < seam_w:
                    is_seam = True

            grain = (
                0.048 * math.sin(across * 0.35 + math.sin(along * 0.04 + plank_i * 1.7) * 2.2)
                + 0.025 * math.sin(along * 0.025 + plank_i * 3.1)
                + 0.015 * math.cos((across + along * 0.08) * 0.65)
            )
            shade = plank_shades[plank_i] + grain

            is_nail = False
            if treenails and not is_seam:
                for bpos in plank_butts[plank_i]:
                    if abs(along - (bpos + 6)) <= 1 or abs(along - (bpos - 6)) <= 1:
                        mid_p = (across_max / n_planks) * 0.5
                        if abs(local_across - mid_p * 0.55) <= 1.2 or abs(local_across - mid_p * 1.45) <= 1.2:
                            is_nail = True

            if is_seam:
                r, g, b = seam_rgb
            elif is_nail:
                r, g, b = (seam_rgb[0] * 1.25, seam_rgb[1] * 1.25, seam_rgb[2] * 1.25)
            else:
                r = max(0.0, min(1.0, base_rgb[0] * shade))
                g = max(0.0, min(1.0, base_rgb[1] * shade))
                b = max(0.0, min(1.0, base_rgb[2] * shade))

            idx = (y * width + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0

    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_dutch_frieze_image():
    """Exact 3-band Duyfken frieze:
    - Top white band with CLOSELY spaced dark-blue/red blocks
    - Pure solid WHITE middle band (zero squares!)
    - Bottom white band with WIDER-spaced dark-blue/red blocks
    Separated by thin crimson horizontal moldings."""
    w, h = 512, 128
    img = bpy.data.images.new(name="DuyfFriezeTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        vf = y / h  # 0 = bottom, 1 = top
        for x in range(w):
            # Top band: closely spaced blocks (period 28 px)
            p_top = x % 28
            top_dark = p_top < 7
            top_red = 7 <= p_top < 12

            # Bottom band: wider-spaced blocks (period 76 px)
            p_bot = x % 76
            bot_dark = p_bot < 9
            bot_red = 9 <= p_bot < 16

            if vf < 0.08 or (0.31 <= vf < 0.37) or (0.58 <= vf < 0.64):
                # Thin crisp crimson-red horizontal framing moldings
                r, g, b = (0.68, 0.13, 0.10)
            elif vf >= 0.92:
                # Warm oak/ochre top caprail edge
                r, g, b = (0.34, 0.21, 0.10)
            elif vf >= 0.64:
                # UPPER BAND: white with closely spaced dark-navy & crimson squares
                if top_dark:
                    r, g, b = (0.07, 0.14, 0.28)
                elif top_red:
                    r, g, b = (0.66, 0.13, 0.10)
                else:
                    r, g, b = (0.94, 0.92, 0.87)
            elif vf >= 0.37:
                # MIDDLE BAND: pure clean solid WHITE stripe with ZERO squares!
                r, g, b = (0.95, 0.93, 0.88)
            else:
                # LOWER BAND: white with wider-spaced dark-navy & crimson squares
                if bot_dark:
                    r, g, b = (0.07, 0.14, 0.28)
                elif bot_red:
                    r, g, b = (0.66, 0.13, 0.10)
                else:
                    r, g, b = (0.94, 0.92, 0.87)

            grain = 0.018 * math.sin(x * 0.24 + y * 0.40)
            idx = (y * w + x) * 4
            px[idx] = max(0.0, min(1.0, r + grain))
            px[idx + 1] = max(0.0, min(1.0, g + grain))
            px[idx + 2] = max(0.0, min(1.0, b + grain))
            px[idx + 3] = 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_escutcheon_image():
    """Generates Duyfken's painted Dutch heraldic stern shield escutcheon (Photo 1 & 4)."""
    w, h = 128, 128
    img = bpy.data.images.new(name="DuyfEscutcheonTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        ny = (y / h) * 2.0 - 1.0
        for x in range(w):
            nx = (x / w) * 2.0 - 1.0
            # Shield silhouette
            in_border = abs(nx) > 0.78 or ny > 0.82 or ny < -0.82
            if in_border:
                r, g, b = (0.76, 0.56, 0.18)  # gilded scrollwork frame
            elif ny > 0.15:
                # Upper blue sky with white dove / crest
                r, g, b = (0.16, 0.34, 0.56)
                if math.hypot(nx * 1.4, (ny - 0.48) * 2.2) < 0.34:
                    r, g, b = (0.92, 0.90, 0.86)
            else:
                # Lower heraldic shield quarters (silver-grey & crimson with black lion/fleur)
                r, g, b = (0.78, 0.78, 0.74) if (nx * ny) >= 0 else (0.62, 0.14, 0.11)
                if math.hypot(nx * 1.6, (ny + 0.32) * 1.4) < 0.26:
                    r, g, b = (0.20, 0.16, 0.12)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_dove_arch_image():
    """Generates the painted blue-sky & white Little Dove ('Duyfken') medallion at the very peak of the stern arch (Photo 1)."""
    w, h = 128, 64
    img = bpy.data.images.new(name="DuyfDoveArchTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        ny = (y / h) * 2.0 - 1.0
        for x in range(w):
            nx = (x / w) * 2.0 - 1.0
            # Sky blue background with golden rim and white flying dove
            if abs(nx) > 0.88 or abs(ny) > 0.84:
                r, g, b = (0.80, 0.60, 0.18)
            else:
                r, g, b = (0.14, 0.36, 0.62)
                # Stylized white dove body + wings
                if math.hypot((nx - 0.05) * 1.4, (ny + 0.05) * 2.2) < 0.34 or (
                    abs(nx + 0.18) < 0.28 and abs(ny - 0.18) < 0.22
                ):
                    r, g, b = (0.95, 0.94, 0.90)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_compass_image():
    size = 256
    img = bpy.data.images.new(name="DuyfCompassTex", width=size, height=size, alpha=True)
    px = [0.0] * (size * size * 4)
    cx = cy = size * 0.5
    rad = size * 0.46
    for y in range(size):
        for x in range(size):
            dx = (x - cx) / rad
            dy = (y - cy) / rad
            d = math.hypot(dx, dy)
            ang = math.atan2(dy, dx)
            if d > 1.0:
                r, g, b = (0.18, 0.14, 0.08)
            elif d > 0.90:
                r, g, b = (0.65, 0.50, 0.20)
            else:
                r, g, b = (0.92, 0.86, 0.72)
                star = abs(math.cos(ang * 4.0))
                if d < 0.78 and star > 0.78 - d * 0.25:
                    if dy > 0.05 and abs(dx) < 0.18:
                        r, g, b = (0.68, 0.12, 0.09)
                    else:
                        r, g, b = (0.14, 0.12, 0.10)
                if d < 0.10:
                    r, g, b = (0.76, 0.58, 0.22)
            idx = (y * size + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_beak_scroll_image():
    """Generates Duyfken's iconic 1606 Dutch crimson-framed royal-blue & golden baroque scrollwork cheek panel!"""
    w, h = 512, 96
    img = bpy.data.images.new(name="DuyfBeakScrollTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        vf = y / h  # 0 bottom .. 1 top
        for x in range(w):
            uf = x / w
            # Crisp crimson-red top & bottom molding borders
            if vf < 0.16 or vf > 0.84:
                r, g, b = (0.76, 0.11, 0.09)
            elif vf < 0.21 or vf > 0.79:
                r, g, b = (0.94, 0.78, 0.20)  # Thin golden-yellow inner pinstripe
            else:
                # Vivid Dutch royal-blue background
                r, g, b = (0.12, 0.30, 0.66)
                # Flowing golden baroque acanthus scrollwork wave + curling volutes
                ny = (vf - 0.50) / 0.29  # -1..+1 inside blue panel
                wave1 = 0.55 * math.sin(uf * math.pi * 14.0)
                wave2 = 0.45 * math.cos(uf * math.pi * 28.0 + 0.6)
                d_scroll = min(abs(ny - wave1), abs(ny + wave2 * 0.85))
                if d_scroll < 0.18:
                    r, g, b = (0.95, 0.78, 0.18)  # Bright gold-leaf scroll vines
                # Crimson & gold baroque medallions spaced along the board
                for mx in (0.18, 0.46, 0.74):
                    dm = math.hypot((uf - mx) * 14.0, ny * 1.15)
                    if dm < 0.52:
                        r, g, b = (0.68, 0.10, 0.08)
                    elif dm < 0.70:
                        r, g, b = (0.95, 0.78, 0.18)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_duyfken_materials():
    # Warm sunlit golden-honey oiled Dutch oak matching real Duyfken Photo 2!
    oak_img = make_plank_image(
        "DuyfOakPlanksTex", 512, 512,
        base_rgb=(0.62, 0.42, 0.21), seam_rgb=(0.16, 0.10, 0.05),
        n_planks=18, horizontal=True, seed=1606, treenails=True
    )
    deck_img = make_plank_image(
        "DuyfDeckPlanksTex", 512, 512,
        base_rgb=(0.56, 0.43, 0.27), seam_rgb=(0.12, 0.085, 0.052),
        n_planks=22, horizontal=False, seed=1607, treenails=True
    )
    frieze_img = make_dutch_frieze_image()
    escutcheon_img = make_escutcheon_image()
    dove_img = make_dove_arch_image()
    beak_scroll_img = make_beak_scroll_image()
    spruce_img = make_plank_image(
        "DuyfSpruceTex", 256, 256,
        base_rgb=(0.56, 0.37, 0.18), seam_rgb=(0.36, 0.22, 0.10),
        n_planks=6, horizontal=False, seed=1609, treenails=False
    )
    compass_img = make_compass_image()

    mats = {}
    mats["oak_hull"] = th.make_mat("DuyfOakHull", (0.62, 0.42, 0.21, 1.0), roughness=0.60, image=oak_img)
    mats["oak_dark"] = th.make_mat("DuyfOakDark", (0.24, 0.145, 0.075, 1.0), roughness=0.68)
    # Rich dark tarred bronze-brown underwater hull below waterline (natural maritime contrast against deep blue sea!)
    mats["antifoul"] = th.make_mat("DuyfAntifoul", (0.22, 0.145, 0.095, 1.0), roughness=0.64)
    mats["tar_wale"] = th.make_mat("DuyfTarWale", (0.14, 0.088, 0.048, 1.0), roughness=0.66)
    mats["dutch_frieze"] = th.make_mat("DuyfDutchFrieze", (0.95, 0.95, 0.95, 1.0), roughness=0.52, image=frieze_img)
    mats["escutcheon"] = th.make_mat("DuyfEscutcheon", (0.95, 0.95, 0.95, 1.0), roughness=0.48, image=escutcheon_img)
    mats["dove_arch"] = th.make_mat("DuyfDoveArch", (0.95, 0.95, 0.95, 1.0), roughness=0.48, image=dove_img)
    mats["dutch_green"] = th.make_mat("DuyfDutchGreen", (0.14, 0.28, 0.18, 1.0), roughness=0.58)
    mats["dutch_ochre"] = th.make_mat("DuyfDutchOchre", (0.76, 0.56, 0.20, 1.0), roughness=0.42, metallic=0.22)
    mats["dutch_red"] = th.make_mat("DuyfDutchRed", (0.52, 0.095, 0.068, 1.0), roughness=0.56)
    mats["beak_red"] = th.make_mat("DuyfBeakRed", (0.74, 0.11, 0.09, 1.0), roughness=0.42)
    mats["beak_gold"] = th.make_mat("DuyfBeakGold", (0.95, 0.78, 0.18, 1.0), roughness=0.34, metallic=0.35)
    mats["beak_scroll"] = th.make_mat("DuyfBeakScroll", (0.95, 0.95, 0.95, 1.0), roughness=0.42, image=beak_scroll_img)
    mats["lion_red"] = th.make_mat("DuyfLionRed", (0.64, 0.10, 0.08, 1.0), roughness=0.48)
    mats["ivory_white"] = th.make_mat("DuyfIvoryWhite", (0.95, 0.93, 0.88, 1.0), roughness=0.40)
    mats["deck_plank"] = th.make_mat("DuyfDeckPlank", (0.56, 0.43, 0.27, 1.0), roughness=0.70, image=deck_img)
    mats["spruce"] = th.make_mat("DuyfSpruce", (0.52, 0.34, 0.16, 1.0), roughness=0.48, image=spruce_img)
    mats["rigging"] = th.make_mat("DuyfRigging", (0.08, 0.07, 0.058, 1.0), roughness=0.80)
    mats["rope"] = th.make_mat("DuyfRope", (0.52, 0.42, 0.27, 1.0), roughness=0.88)
    mats["iron"] = th.make_mat("DuyfIron", (0.12, 0.13, 0.14, 1.0), roughness=0.44, metallic=0.84)
    mats["brass"] = th.make_mat("DuyfBrass", (0.80, 0.62, 0.24, 1.0), roughness=0.26, metallic=0.88)
    mats["lantern_glow"] = th.make_mat("DuyfLanternGlow", (0.94, 0.80, 0.52, 1.0), roughness=0.28, metallic=0.04)
    mats["bronze_verdigris"] = th.make_mat("DuyfBronzeVerdigris", (0.28, 0.58, 0.49, 1.0), roughness=0.42, metallic=0.38)
    mats["cannon_iron"] = th.make_mat("DuyfCannonIron", (0.075, 0.080, 0.086, 1.0), roughness=0.64, metallic=0.42)
    mats["copper_patina"] = th.make_mat("DuyfCopperPatina", (0.44, 0.35, 0.31, 1.0), roughness=0.48, metallic=0.55)
    mats["cabin_glass"] = th.make_mat("DuyfCabinGlass", (0.08, 0.15, 0.19, 1.0), roughness=0.12, metallic=0.62)
    mats["compass_card"] = th.make_mat("DuyfCompassCard", (0.92, 0.86, 0.72, 1.0), roughness=0.30, image=compass_img)
    return mats


# Hull longitudinal envelope: y in [-8.80 (stern), +8.40 (bow)]
Y_STERN = -8.80
Y_BOW = 8.40
MAX_HB = 2.86


def duyf_half_beam(y: float) -> float:
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    if t < 0.56:
        u = t / 0.56
        # Full, genuinely CONVEX Dutch aft-quarter planform tapering smoothly to the pointed stern!
        return 1.18 + (MAX_HB - 1.18) * (math.sin(u * math.pi * 0.5) ** 0.52)
    u = (t - 0.56) / 0.44
    return MAX_HB * max(0.0, (1.0 - u ** 1.85) ** 0.58)


def duyf_sheer_z(y: float) -> float:
    """ONE completely smooth, continuous sweeping sheer curve for the main oak hull & wales (ZERO kinks!)."""
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    # Smooth parabolic Dutch sheer: ~3.90m at stern (t=0), dipping smoothly to ~2.12m in waist (t=0.58), rising to ~2.92m at bow (t=1)
    aft_rise = 1.78 * ((max(0.0, 0.62 - t) / 0.62) ** 1.65)
    fwd_rise = 0.80 * ((max(0.0, t - 0.58) / 0.42) ** 1.70)
    return 2.12 + aft_rise + fwd_rise


def duyf_castle_top_z(y: float) -> float:
    """Clean STRAIGHT rising top line of the quarterdeck/poop white-frieze superstructure (y in [-8.80..-1.65])."""
    t = max(0.0, min(1.0, (y - Y_STERN) / (-1.65 - Y_STERN)))
    # Straight line from 4.96m at stern (t=0) down to 3.04m at the crisp quarterdeck step (t=1, y=-1.65)
    return 4.96 * (1.0 - t) + 3.04 * t


def duyf_keel_z(t: float) -> float:
    if t < 0.12:
        return -2.10 + 1.30 * ((0.12 - t) / 0.12) ** 1.6
    if t > 0.82:
        return -2.10 + 2.55 * ((t - 0.82) / 0.18) ** 1.45
    return -2.10 - 0.12 * math.sin(((t - 0.12) / 0.70) * math.pi)


def duyf_hull_w(y: float, u: float) -> float:
    """Half-width for the smooth main hull (u in 0..1) and stern castle extension (u > 1)."""
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    hb = duyf_half_beam(y)
    if u < 0.08:
        return hb * (u / 0.08) * 0.30
    if u < 0.52:
        v = (u - 0.08) / 0.44
        return hb * (0.30 + 0.70 * (math.sin(v * math.pi * 0.5) ** 0.75))
    # Smooth, continuous Dutch tumblehome (100% fair convex side profile — zero localized pinch kink!)
    v = (u - 0.52) / 0.48
    tumble = 0.48 * (1.0 - 0.56 * smoothstep(0.08, 0.85, t))
    return max(0.36, hb * (1.0 - tumble * (v ** 1.15)))


def duyf_stern_rake_dy(z: float) -> float:
    """Authentic 1606 Dutch concave counter stern rake: dramatic ~2.6m sweep from waterline (z=0) to pointed taffrail (z=5.36m)."""
    if z <= 0.0:
        return 0.0
    f = z / 5.0
    return -(0.62 * f + 1.78 * (f ** 1.72))


def duyf_stern_rake_tilt_x(z: float) -> float:
    """Local aft-rake pitch angle (radians around X) of the concave transom at height z."""
    dz = 0.05
    slope = -(duyf_stern_rake_dy(z + dz) - duyf_stern_rake_dy(max(0.0, z - dz))) / (2.0 * dz)
    return math.atan2(slope, 1.0)


def duyf_y_with_rake(y: float, z: float) -> float:
    """Linearly blends the counter-stern aft rake from y=-1.65 to Y_STERN (linear blend preserves 100% convex planform!)."""
    if y >= -1.65 or z <= 0.0:
        return y
    w = max(0.0, min(1.0, (-1.65 - y) / (-1.65 - Y_STERN)))
    return y + w * duyf_stern_rake_dy(z)


def smooth_obj(obj):
    if obj and obj.type == "MESH":
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def make_smooth_spar(name, p0, p1, r0, r1, mat, segments=16):
    obj = th.make_spar(name, p0, p1, r0, r1, mat, segments=segments)
    return smooth_obj(obj)


def add_box(name, loc, size, mat, rot=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def add_stern_plaque(name, y_pos, z_center, width, height, mat, follow_rake=True):
    """Creates a clean planar plaque facing -Y (aft) with exact upright 0..1 UVs, optionally matching the concave stern rake."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    z_bot, z_top = z_center - hh, z_center + hh
    y_bot = (y_pos + duyf_stern_rake_dy(z_bot)) if follow_rake else y_pos
    y_top = (y_pos + duyf_stern_rake_dy(z_top)) if follow_rake else y_pos
    v0 = bm.verts.new((-hw, y_bot, z_bot))
    v1 = bm.verts.new((hw, y_bot, z_bot))
    v2 = bm.verts.new((hw, y_top, z_top))
    v3 = bm.verts.new((-hw, y_top, z_top))
    f = bm.faces.new((v0, v1, v2, v3))
    for loop, uv in zip(f.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        loop[uv_layer].uv = uv
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def add_curved_strake(name, u_val, thickness_x, height_z, mat, y_start=Y_STERN, y_end=Y_BOW, steps=30):
    for side_idx, side in enumerate((-1, 1)):
        bm = bmesh.new()
        rings = []
        for i in range(steps + 1):
            frac = i / steps
            y = y_start + (y_end - y_start) * frac
            t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
            kz = duyf_keel_z(t)
            sz = duyf_sheer_z(y)
            z = kz + (sz - kz) * u_val
            w = duyf_hull_w(y, u_val)
            x_in = side * max(0.0, w - 0.04)
            x_out = side * (w + thickness_x)
            hz = height_z * 0.5
            yr_lo = duyf_y_with_rake(y, z - hz)
            yr_hi = duyf_y_with_rake(y, z + hz)
            r = [
                bm.verts.new((x_in, yr_lo, z - hz)),
                bm.verts.new((x_out, yr_lo, z - hz)),
                bm.verts.new((x_out, yr_hi, z + hz)),
                bm.verts.new((x_in, yr_hi, z + hz)),
            ]
            rings.append(r)
        for i in range(steps):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                if side > 0:
                    bm.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
                else:
                    bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"{name}_{side_idx}_Mesh")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"{name}_{side_idx}", mesh)
        obj.data.materials.append(mat)
        bpy.context.collection.objects.link(obj)


def build_duyfken_hull(mats):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_y = 38
    n_u = 16

    ys = [Y_STERN + (Y_BOW - Y_STERN) * (i / n_y) for i in range(n_y + 1)]
    port_grid = []
    stbd_grid = []

    for i, y in enumerate(ys):
        t = i / n_y
        sz = duyf_sheer_z(y)
        kz = duyf_keel_z(t)
        p_row = []
        s_row = []
        for j in range(n_u + 1):
            u = j / n_u
            z = kz + (sz - kz) * u
            w = 0.0 if i == n_y else duyf_hull_w(y, u)
            yr = duyf_y_with_rake(y, z)
            p_row.append(bm.verts.new((-w, yr, z)))
            s_row.append(bm.verts.new((w, yr, z)))
        port_grid.append(p_row)
        stbd_grid.append(s_row)

    bm.verts.ensure_lookup_table()
    # Material indices: 0 = oak_hull, 1 = antifoul, 2 = dutch_frieze, 3 = dutch_ochre, 4 = tar_wale
    # Main hull is 100% SMOOTH continuous oak planking + white tallow bottom (ZERO kinks!)
    for i in range(n_y):
        t0 = i / n_y
        t1 = (i + 1) / n_y
        for j in range(n_u):
            u0 = j / n_u
            u1 = (j + 1) / n_u
            f1 = bm.faces.new((stbd_grid[i][j], stbd_grid[i + 1][j], stbd_grid[i + 1][j + 1], stbd_grid[i][j + 1]))
            f2 = bm.faces.new((port_grid[i][j], port_grid[i][j + 1], port_grid[i + 1][j + 1], port_grid[i + 1][j]))
            u_mid = (j + 0.5) / n_u
            m_idx = 1 if u_mid < 0.34 else 0
            f1.material_index = m_idx
            f2.material_index = m_idx

            uv_s = ((t0 * 2.8, u0 * 1.5), (t1 * 2.8, u0 * 1.5), (t1 * 2.8, u1 * 1.5), (t0 * 2.8, u1 * 1.5))
            uv_p = ((t0 * 2.8, u0 * 1.5), (t0 * 2.8, u1 * 1.5), (t1 * 2.8, u1 * 1.5), (t1 * 2.8, u0 * 1.5))
            for loop, uv in zip(f1.loops, uv_s):
                loop[uv_layer].uv = uv
            for loop, uv in zip(f2.loops, uv_p):
                loop[uv_layer].uv = uv

    # Close lower oak stern transom at i = 0
    for j in range(n_u):
        u0, u1 = j / n_u, (j + 1) / n_u
        ft = bm.faces.new((port_grid[0][j], stbd_grid[0][j], stbd_grid[0][j + 1], port_grid[0][j + 1]))
        u_mid = (j + 0.5) / n_u
        ft.material_index = 4 if u_mid > 0.72 else 0
        for loop, uv in zip(ft.loops, ((0.0, u0 * 1.3), (0.85, u0 * 1.3), (0.85, u1 * 1.3), (0.0, u1 * 1.3))):
            loop[uv_layer].uv = uv

    # Close keel bottom seam
    for i in range(n_y):
        fb = bm.faces.new((port_grid[i][0], port_grid[i + 1][0], stbd_grid[i + 1][0], stbd_grid[i][0]))
        fb.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("DuyfkenHullMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("DuyfkenHull", mesh)
    for m_key in ("oak_hull", "antifoul", "dutch_frieze", "dutch_ochre", "tar_wale"):
        obj.data.materials.append(mats[m_key])
    bpy.context.collection.objects.link(obj)
    smooth_obj(obj)

    # =========================================================================
    # SEPARATE STERN CASTLE / QUARTERDECK WHITE-FRIEZE SUPERSTRUCTURE!
    # Sits cleanly ON TOP of the smooth oak hull from y=-8.80 to y=-1.65 with a
    # RAZOR-SHARP 90-degree step and 100% straight top rail (ZERO twisted planks!)
    # =========================================================================
    bm_sc = bmesh.new()
    uv_sc = bm_sc.loops.layers.uv.new("UVMap")
    sc_steps = 18
    sc_ys = [Y_STERN + (-1.65 - Y_STERN) * (i / sc_steps) for i in range(sc_steps + 1)]
    sc_p_bot, sc_p_top = [], []
    sc_s_bot, sc_s_top = [], []
    sc_pin_bot, sc_pin_top = [], []
    sc_sin_bot, sc_sin_top = [], []
    for i, yy in enumerate(sc_ys):
        z_bot = duyf_sheer_z(yy) - 0.04
        z_top = duyf_castle_top_z(yy)
        t_h = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
        kz_h = duyf_keel_z(t_h)
        u_top = 1.0 + (z_top - z_bot) / max(1.0, z_bot - kz_h)
        w_bot = duyf_hull_w(yy, 1.0)
        w_top = duyf_hull_w(yy, u_top)
        yr_bot = duyf_y_with_rake(yy, z_bot)
        yr_top = duyf_y_with_rake(yy, z_top)
        sc_p_bot.append(bm_sc.verts.new((-w_bot, yr_bot, z_bot)))
        sc_p_top.append(bm_sc.verts.new((-w_top, yr_top, z_top)))
        sc_s_bot.append(bm_sc.verts.new((w_bot, yr_bot, z_bot)))
        sc_s_top.append(bm_sc.verts.new((w_top, yr_top, z_top)))
        # Inner red lining of the stern castle bulwark
        sc_pin_bot.append(bm_sc.verts.new((-(w_bot - 0.14), yr_bot, z_bot)))
        sc_pin_top.append(bm_sc.verts.new((-(w_top - 0.14), yr_top, z_top)))
        sc_sin_bot.append(bm_sc.verts.new(((w_bot - 0.14), yr_bot, z_bot)))
        sc_sin_top.append(bm_sc.verts.new(((w_top - 0.14), yr_top, z_top)))

    # Material indices on SternCastle: 0 = dutch_frieze, 1 = dutch_red (inner), 2 = oak_dark (cap/transom)
    for i in range(sc_steps):
        u0 = (i / sc_steps) * 2.2
        u1 = ((i + 1) / sc_steps) * 2.2
        # Outer frieze panels (stbd & port)
        fs = bm_sc.faces.new((sc_s_bot[i], sc_s_bot[i + 1], sc_s_top[i + 1], sc_s_top[i]))
        fp = bm_sc.faces.new((sc_p_bot[i], sc_p_top[i], sc_p_top[i + 1], sc_p_bot[i + 1]))
        fs.material_index = 0
        fp.material_index = 0
        for loop, uv in zip(fs.loops, ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))):
            loop[uv_sc].uv = uv
        for loop, uv in zip(fp.loops, ((u0, 0.0), (u0, 1.0), (u1, 1.0), (u1, 0.0))):
            loop[uv_sc].uv = uv
        # Inner red bulwark lining
        fi_s = bm_sc.faces.new((sc_sin_bot[i], sc_sin_top[i], sc_sin_top[i + 1], sc_sin_bot[i + 1]))
        fi_p = bm_sc.faces.new((sc_pin_bot[i], sc_pin_bot[i + 1], sc_pin_top[i + 1], sc_pin_top[i]))
        fi_s.material_index = 1
        fi_p.material_index = 1
        # Top cap edge
        ft_s = bm_sc.faces.new((sc_s_top[i], sc_s_top[i + 1], sc_sin_top[i + 1], sc_sin_top[i]))
        ft_p = bm_sc.faces.new((sc_p_top[i], sc_pin_top[i], sc_pin_top[i + 1], sc_p_top[i + 1]))
        ft_s.material_index = 2
        ft_p.material_index = 2

    # Crisp 90-degree vertical forward step caps at y = -1.65 (i = sc_steps)
    fc_s = bm_sc.faces.new((sc_s_bot[-1], sc_sin_bot[-1], sc_sin_top[-1], sc_s_top[-1]))
    fc_p = bm_sc.faces.new((sc_p_bot[-1], sc_p_top[-1], sc_pin_top[-1], sc_pin_bot[-1]))
    fc_s.material_index = 2
    fc_p.material_index = 2
    # Upper stern transom wall closing the pointed castle at y = -8.80 (i = 0)
    f_tr = bm_sc.faces.new((sc_p_bot[0], sc_s_bot[0], sc_s_top[0], sc_p_top[0]))
    f_tr.material_index = 2

    bmesh.ops.recalc_face_normals(bm_sc, faces=bm_sc.faces)
    sc_mesh = bpy.data.meshes.new("DuyfkenSternCastleMesh")
    bm_sc.to_mesh(sc_mesh)
    bm_sc.free()
    sc_obj = bpy.data.objects.new("DuyfkenSternCastle", sc_mesh)
    sc_obj.data.materials.append(mats["dutch_frieze"])
    sc_obj.data.materials.append(mats["dutch_red"])
    sc_obj.data.materials.append(mats["tar_wale"])
    bpy.context.collection.objects.link(sc_obj)

    # =========================================================================
    # SEPARATE FORECASTLE (CHÂTEAU AVANT) WITH MATCHING WHITE FRIEZE (Photos 1-3!)
    # Sits cleanly ON TOP of the smooth oak hull from y=+3.35 to y=+7.45!
    # =========================================================================
    bm_fc = bmesh.new()
    uv_fc = bm_fc.loops.layers.uv.new("UVMap")
    fc_steps = 10
    fc_ys = [3.35 + (7.45 - 3.35) * (i / fc_steps) for i in range(fc_steps + 1)]
    fc_p_bot, fc_p_top = [], []
    fc_s_bot, fc_s_top = [], []
    fc_pin_bot, fc_pin_top = [], []
    fc_sin_bot, fc_sin_top = [], []
    for i, yy in enumerate(fc_ys):
        frac = i / fc_steps
        z_bot = duyf_sheer_z(yy) - 0.04
        z_top = z_bot + 0.68 + 0.14 * frac
        t_h = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
        kz_h = duyf_keel_z(t_h)
        u_top = 1.0 + (z_top - z_bot) / max(1.0, z_bot - kz_h)
        w_bot = duyf_hull_w(yy, 1.0)
        w_top = duyf_hull_w(yy, u_top)
        fc_p_bot.append(bm_fc.verts.new((-w_bot, yy, z_bot)))
        fc_p_top.append(bm_fc.verts.new((-w_top, yy, z_top)))
        fc_s_bot.append(bm_fc.verts.new((w_bot, yy, z_bot)))
        fc_s_top.append(bm_fc.verts.new((w_top, yy, z_top)))
        fc_pin_bot.append(bm_fc.verts.new((-(w_bot - 0.14), yy, z_bot)))
        fc_pin_top.append(bm_fc.verts.new((-(w_top - 0.14), yy, z_top)))
        fc_sin_bot.append(bm_fc.verts.new(((w_bot - 0.14), yy, z_bot)))
        fc_sin_top.append(bm_fc.verts.new(((w_top - 0.14), yy, z_top)))

    for i in range(fc_steps):
        u0 = (i / fc_steps) * 1.15
        u1 = ((i + 1) / fc_steps) * 1.15
        fs = bm_fc.faces.new((fc_s_bot[i], fc_s_bot[i + 1], fc_s_top[i + 1], fc_s_top[i]))
        fp = bm_fc.faces.new((fc_p_bot[i], fc_p_top[i], fc_p_top[i + 1], fc_p_bot[i + 1]))
        fs.material_index = 0
        fp.material_index = 0
        for loop, uv in zip(fs.loops, ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))):
            loop[uv_fc].uv = uv
        for loop, uv in zip(fp.loops, ((u0, 0.0), (u0, 1.0), (u1, 1.0), (u1, 0.0))):
            loop[uv_fc].uv = uv
        fi_s = bm_fc.faces.new((fc_sin_bot[i], fc_sin_top[i], fc_sin_top[i + 1], fc_sin_bot[i + 1]))
        fi_p = bm_fc.faces.new((fc_pin_bot[i], fc_pin_bot[i + 1], fc_pin_top[i + 1], fc_pin_top[i]))
        fi_s.material_index = 1
        fi_p.material_index = 1
        ft_s = bm_fc.faces.new((fc_s_top[i], fc_s_top[i + 1], fc_sin_top[i + 1], fc_sin_top[i]))
        ft_p = bm_fc.faces.new((fc_p_top[i], fc_pin_top[i], fc_pin_top[i + 1], fc_p_top[i + 1]))
        ft_s.material_index = 2
        ft_p.material_index = 2

    # Crisp 90-degree aft step caps at y = +3.35 (i = 0) & forward beakhead bulkhead at y = +7.45 (i = fc_steps)
    bm_fc.faces.new((fc_s_bot[0], fc_s_top[0], fc_sin_top[0], fc_sin_bot[0])).material_index = 2
    bm_fc.faces.new((fc_p_bot[0], fc_pin_bot[0], fc_pin_top[0], fc_p_top[0])).material_index = 2
    bm_fc.faces.new((fc_p_bot[-1], fc_s_bot[-1], fc_s_top[-1], fc_p_top[-1])).material_index = 2

    bmesh.ops.recalc_face_normals(bm_fc, faces=bm_fc.faces)
    fc_mesh = bpy.data.meshes.new("DuyfkenForeCastleMesh")
    bm_fc.to_mesh(fc_mesh)
    bm_fc.free()
    fc_obj = bpy.data.objects.new("DuyfkenForeCastle", fc_mesh)
    fc_obj.data.materials.append(mats["dutch_frieze"])
    fc_obj.data.materials.append(mats["dutch_red"])
    fc_obj.data.materials.append(mats["tar_wale"])
    bpy.context.collection.objects.link(fc_obj)

    # Projecting oak caprail ("main courante") along the top of the Forecastle bulwark (y in [3.35..7.45])
    # so the sweeping crimson-and-gold beakhead upper rail lands SOLIDLY underneath it!
    for side_idx, side in enumerate((-1, 1)):
        cap_pts = []
        for i, yy in enumerate(fc_ys):
            frac = i / fc_steps
            z_bot = duyf_sheer_z(yy) - 0.04
            z_top = z_bot + 0.68 + 0.14 * frac
            t_h = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
            kz_h = duyf_keel_z(t_h)
            u_top = 1.0 + (z_top - z_bot) / max(1.0, z_bot - kz_h)
            w_top = duyf_hull_w(yy, u_top)
            cap_pts.append((side * (w_top + 0.01), yy, z_top + 0.02))
        bm_cap = bmesh.new()
        rings_c = []
        for px, py, pz in cap_pts:
            rings_c.append([
                bm_cap.verts.new((px - 0.10, py, pz - 0.055)),
                bm_cap.verts.new((px + 0.10, py, pz - 0.055)),
                bm_cap.verts.new((px + 0.10, py, pz + 0.055)),
                bm_cap.verts.new((px - 0.10, py, pz + 0.055)),
            ])
        for i in range(len(rings_c) - 1):
            r0, r1 = rings_c[i], rings_c[i + 1]
            for m in range(4):
                mn = (m + 1) % 4
                bm_cap.faces.new((r0[m], r1[m], r1[mn], r0[mn]))
        bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
        cm = bpy.data.meshes.new(f"ForeCastleCaprail_{side_idx}_Mesh")
        bm_cap.to_mesh(cm)
        bm_cap.free()
        co = bpy.data.objects.new(f"ForeCastleCaprail_{side_idx}", cm)
        co.data.materials.append(mats["oak_dark"])
        bpy.context.collection.objects.link(co)

    # Inner bulwark lining (deep Dutch red)
    bm_in = bmesh.new()
    for side in (-1, 1):
        in_grid = []
        for i, y in enumerate(ys):
            t = i / n_y
            sz = duyf_sheer_z(y)
            kz = duyf_keel_z(t)
            row = []
            for j in range(10, n_u + 1):
                u = j / n_u
                z = kz + (sz - kz) * u
                w = 0.0 if i == n_y else max(0.0, duyf_hull_w(y, u) - 0.16)
                row.append(bm_in.verts.new((side * w, duyf_y_with_rake(y, z), z)))
            in_grid.append(row)
        for i in range(n_y):
            for k in range(len(in_grid[i]) - 1):
                if side > 0:
                    bm_in.faces.new((in_grid[i][k], in_grid[i][k + 1], in_grid[i + 1][k + 1], in_grid[i + 1][k]))
                else:
                    bm_in.faces.new((in_grid[i][k], in_grid[i + 1][k], in_grid[i + 1][k + 1], in_grid[i][k + 1]))
    bmesh.ops.recalc_face_normals(bm_in, faces=bm_in.faces)
    in_mesh = bpy.data.meshes.new("DuyfkenInnerBulwarkMesh")
    bm_in.to_mesh(in_mesh)
    bm_in.free()
    in_obj = bpy.data.objects.new("DuyfkenInnerBulwark", in_mesh)
    in_obj.data.materials.append(mats["dutch_red"])
    bpy.context.collection.objects.link(in_obj)

    # 3 crisp projecting dark oak rubbing wales following the 100% SMOOTH continuous sheer!
    add_curved_strake("LowerWale", 0.45, 0.085, 0.14, mats["tar_wale"])
    add_curved_strake("MidWale", 0.58, 0.080, 0.13, mats["tar_wale"])
    add_curved_strake("UpperWale", 0.72, 0.070, 0.11, mats["oak_dark"])
    add_curved_strake("MainSheerRail", 0.99, 0.085, 0.13, mats["oak_dark"])

    # Continuous sculpted external timber keel -> curved forefoot -> stempost (supporting bowsprit) + sternpost!
    # Built as ONE seamless bmesh timber following duyf_keel_z(t) so there is ZERO notch or detached cylinder!
    keel_pts = []
    # Sternpost rising from aft keel heel up to lower counter (underneath the overhanging concave transom!)
    keel_pts.append((0.0, -8.80 + duyf_stern_rake_dy(2.15), 2.15))
    keel_pts.append((0.0, -8.65, 0.20))
    keel_pts.append((0.0, -8.35, -1.95))
    # Main keel & smoothly curved forefoot following duyf_keel_z(t)
    for k in range(25):
        t_k = 0.04 + 0.96 * (k / 24.0)
        yk = Y_STERN + (Y_BOW - Y_STERN) * t_k
        zk = duyf_keel_z(t_k) - 0.14 * (1.0 - max(0.0, (t_k - 0.82) / 0.18))
        keel_pts.append((0.0, yk, zk))
    # Stempost continuing seamlessly up from bow waterline to cradle the underside of the bowsprit
    keel_pts.append((0.0, 8.58, 1.85))
    keel_pts.append((0.0, 8.80, 3.68))

    bm_k = bmesh.new()
    k_rings = []
    for idx_k, (kx, ky, kz) in enumerate(keel_pts):
        # Tangent along keel spine to orient cross-section cleanly around the curved forefoot
        p_prev = keel_pts[max(0, idx_k - 1)]
        p_next = keel_pts[min(len(keel_pts) - 1, idx_k + 1)]
        dy = p_next[1] - p_prev[1]
        dz = p_next[2] - p_prev[2]
        dlen = math.hypot(dy, dz) or 1.0
        # Inward/outward normal in YZ plane
        ny, nz = -dz / dlen, dy / dlen
        hw = 0.17 if idx_k < len(keel_pts) - 3 else 0.14
        hd = 0.18
        k_rings.append([
            bm_k.verts.new((-hw, ky - ny * hd, kz - nz * hd)),
            bm_k.verts.new((hw, ky - ny * hd, kz - nz * hd)),
            bm_k.verts.new((hw, ky + ny * hd, kz + nz * hd)),
            bm_k.verts.new((-hw, ky + ny * hd, kz + nz * hd)),
        ])
    for idx_k in range(len(k_rings) - 1):
        r0, r1 = k_rings[idx_k], k_rings[idx_k + 1]
        for m in range(4):
            mn = (m + 1) % 4
            bm_k.faces.new((r0[m], r1[m], r1[mn], r0[mn]))
    bm_k.faces.new((k_rings[0][0], k_rings[0][3], k_rings[0][2], k_rings[0][1]))
    bm_k.faces.new((k_rings[-1][0], k_rings[-1][1], k_rings[-1][2], k_rings[-1][3]))
    bmesh.ops.recalc_face_normals(bm_k, faces=bm_k.faces)
    km = bpy.data.meshes.new("DuyfContinuousKeelMesh")
    bm_k.to_mesh(km)
    bm_k.free()
    ko = bpy.data.objects.new("DuyfContinuousKeel", km)
    ko.data.materials.append(mats["antifoul"])
    bpy.context.collection.objects.link(ko)
    smooth_obj(ko)

    # 3 SOLID UV-Mapped Planked Wooden Decks (with optional sheer-curve following & rectangular cutout for open whipstaff well!)
    def build_solid_deck(name, y0, y1, z_base, sheer_slope=0.0, cutout=None, follow_sheer_offset=None):
        bm_d = bmesh.new()
        uv_d = bm_d.loops.layers.uv.new("UVMap")
        if cutout is None:
            steps = 20
            ys_deck = [y0 + (y1 - y0) * (s / steps) for s in range(steps + 1)]
        else:
            cx_hw, cy0, cy1 = cutout
            ys_deck = sorted(set(
                [y0 + (y1 - y0) * (s / 18) for s in range(19)] + [cy0, cy1]
            ))
        for s in range(len(ys_deck) - 1):
            ya, yb = ys_deck[s], ys_deck[s + 1]
            if yb - ya < 1e-4:
                continue
            ym = 0.5 * (ya + yb)
            def deck_w_z(yy):
                t = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
                sz = duyf_sheer_z(yy)
                kz = duyf_keel_z(t)
                zz = (sz + follow_sheer_offset) if follow_sheer_offset is not None else (z_base + sheer_slope * (yy - y0))
                u_est = max(0.2, min(1.25, (zz - kz) / max(0.5, sz - kz)))
                ww = max(0.05, duyf_hull_w(yy, u_est) - 0.10)
                return ww, zz
            wa, za = deck_w_z(ya)
            wb, zb = deck_w_z(yb)
            ya_r = duyf_y_with_rake(ya, za)
            yb_r = duyf_y_with_rake(yb, zb)
            if cutout is not None and cy0 < ym < cy1:
                # Split into port & starboard deck strips leaving a REAL open hole in the center!
                for (xa0, xa1, xb0, xb1) in (
                    (-wa, -min(wa - 0.02, cx_hw), -wb, -min(wb - 0.02, cx_hw)),
                    (min(wa - 0.02, cx_hw), wa, min(wb - 0.02, cx_hw), wb),
                ):
                    if xa1 - xa0 < 0.02 or xb1 - xb0 < 0.02:
                        continue
                    f = bm_d.faces.new((
                        bm_d.verts.new((xa0, ya_r, za)),
                        bm_d.verts.new((xa1, ya_r, za)),
                        bm_d.verts.new((xb1, yb_r, zb)),
                        bm_d.verts.new((xb0, yb_r, zb)),
                    ))
                    for loop, uv in zip(f.loops, ((xa0 * 0.42, ya_r * 0.25), (xa1 * 0.42, ya_r * 0.25), (xb1 * 0.42, yb_r * 0.25), (xb0 * 0.42, yb_r * 0.25))):
                        loop[uv_d].uv = uv
            else:
                f = bm_d.faces.new((
                    bm_d.verts.new((-wa, ya_r, za)),
                    bm_d.verts.new((wa, ya_r, za)),
                    bm_d.verts.new((wb, yb_r, zb)),
                    bm_d.verts.new((-wb, yb_r, zb)),
                ))
                for loop, uv in zip(f.loops, ((-wa * 0.42, ya_r * 0.25), (wa * 0.42, ya_r * 0.25), (wb * 0.42, yb_r * 0.25), (-wb * 0.42, yb_r * 0.25))):
                    loop[uv_d].uv = uv
        bmesh.ops.remove_doubles(bm_d, verts=bm_d.verts, dist=0.002)
        bmesh.ops.recalc_face_normals(bm_d, faces=bm_d.faces)
        dm = bpy.data.meshes.new(name + "Mesh")
        bm_d.to_mesh(dm)
        bm_d.free()
        do = bpy.data.objects.new(name, dm)
        do.data.materials.append(mats["deck_plank"])
        bpy.context.collection.objects.link(do)

    # MainDeck follows the exact smooth sheer curve 0.88m below the sheer rail so EVERY gunport sits cleanly below the caprail!
    build_solid_deck("MainDeck", -8.60, 8.25, 1.24, follow_sheer_offset=-0.88)
    build_solid_deck("ForeCastleDeck", 3.35, 7.45, 2.48, sheer_slope=0.122)
    # ONE continuous rising Quarterdeck/Poop Deck with a REAL open rectangular cutout strictly INSIDE WhipstaffHood!
    # Check against raked Y so the opening never leaks aft past WhipstaffHood (y=-5.42..-4.42) near MizzenMast!
    build_solid_deck("QuarterDeck", -8.78, -1.80, 4.10, sheer_slope=-0.212, cutout=(0.82, -5.05, -4.45))

    # Forecastle aft bulkhead closing the step from curved MainDeck up to ForeCastleDeck at y = +3.36
    fc_in_w = max(1.2, duyf_hull_w(3.36, 0.85) * 2.0 - 0.36)
    fc_deck_z = duyf_sheer_z(3.38) - 0.88
    fc_bh_h = 2.48 - fc_deck_z
    add_box("ForeCastleAftBulkhead", (0, 3.38, fc_deck_z + fc_bh_h * 0.5), (fc_in_w, 0.14, fc_bh_h), mats["dutch_red"])
    add_box("ForeCastleAftCapBeam", (0, 3.36, 2.51), (fc_in_w + 0.04, 0.18, 0.08), mats["oak_dark"])
    add_box("ForeCastleDoor", (0, 3.30, fc_deck_z + fc_bh_h * 0.44), (0.72, 0.05, fc_bh_h * 0.84), mats["oak_dark"])

    # Authentic open dark-oak Quarterdeck archway bulkhead + central wooden ladder into the under-deck helmsman's steering room!
    qd_in_w = max(1.2, duyf_hull_w(-1.82, 0.96) * 2.0 - 0.44)
    qd_deck_z = duyf_sheer_z(-1.82) - 0.88
    qd_bh_h = 2.60 - qd_deck_z
    # Dark shadowed under-deck steering room cavity behind the open archways (narrowed slightly so aft gunports see through cleanly!)
    add_box("SteeringRoomInterior", (0, -3.45, qd_deck_z + qd_bh_h * 0.52), (qd_in_w - 0.72, 2.15, qd_bh_h), mats["rigging"])
    # Heavy dark-oak header beam across the quarterdeck step (strictly inside the inner bulwark!)
    add_box("QuarterdeckHeaderBeam", (0, -1.82, 2.58), (qd_in_w, 0.16, 0.14), mats["oak_dark"])
    # Twin side pilasters + central ladder framing posts creating open port & starboard archways into the helmsman's room
    for px in (-qd_in_w * 0.46, -0.42, 0.42, qd_in_w * 0.46):
        add_box(f"QDBulkheadPost_{px:.2f}", (px, -1.82, qd_deck_z + qd_bh_h * 0.5), (0.12, 0.14, qd_bh_h), mats["oak_dark"])
    # Central wooden companionway ladder climbing cleanly from curved MainDeck up to QuarterDeck behind MainMast
    for lx in (-0.32, 0.32):
        make_smooth_spar(f"QDLadderRail_{lx:.2f}", (lx, -1.30, duyf_sheer_z(-1.30) - 0.88), (lx, -1.82, 2.64), 0.036, 0.036, mats["oak_dark"], segments=8)
    for step in range(5):
        fr = (step + 0.5) / 5.0
        z_lad_bot = duyf_sheer_z(-1.30) - 0.88
        add_box(f"QDLadderStep_{step}", (0.0, -1.34 - fr * 0.46, z_lad_bot + fr * (2.60 - z_lad_bot)), (0.62, 0.14, 0.045), mats["oak_dark"])

    # Deck furniture: 3D Grating Cargo Hatch & Capstan seated cleanly on the curved MainDeck
    hatch_z = duyf_sheer_z(2.15) - 0.88
    add_box("MainHatchCoaming", (0, 2.15, hatch_z + 0.14), (1.76, 2.10, 0.28), mats["oak_dark"])
    for gx in (-0.68, -0.45, -0.22, 0.0, 0.22, 0.45, 0.68):
        add_box(f"HatchBarL_{gx:.2f}", (gx, 2.15, hatch_z + 0.29), (0.055, 1.92, 0.045), mats["spruce"])
    for gy in (1.35, 1.62, 1.89, 2.15, 2.41, 2.68, 2.95):
        add_box(f"HatchBarT_{gy:.2f}", (0.0, gy, hatch_z + 0.27), (1.56, 0.055, 0.045), mats["oak_dark"])

    cap_z = duyf_sheer_z(0.55) - 0.88
    make_smooth_spar("CapstanDrum", (0, 0.55, cap_z), (0, 0.55, cap_z + 0.82), 0.25, 0.20, mats["oak_dark"], segments=16)
    make_smooth_spar("CapstanHead", (0, 0.55, cap_z + 0.82), (0, 0.55, cap_z + 1.00), 0.29, 0.27, mats["oak_hull"], segments=16)
    # Twin carved oak knightheads (bitts) on the Forecastle Deck flanking the bowsprit
    for side in (-1, 1):
        add_box(f"BowKnighthead_{side}", (side * 0.44, 6.45, 3.12), (0.14, 0.14, 0.56), mats["oak_dark"])

    # Helper to build a refined 1606 Dutch 5-arched wooden hood:
    # - Gentle parabolic planked deck-wood roof tapering smoothly into the deck
    # - ONE seamless 3D extruded wooden front fascia with 5 real smooth semicircular arches (small -> medium -> large -> medium -> small)
    # - Curved dark interior shell strictly tucked beneath the roof (zero poking corners!)
    def build_five_arch_hood(prefix, y_face, y_back, z_face_base, z_back_base, hw, hh, add_whipstaff=False):
        face_dir = 1.0 if y_face > y_back else -1.0  # +1 facing forward (+Y), -1 facing aft (-Y)
        roof_thick = 0.055
        fascia_thick = 0.075
        sill_h = 0.075

        def roof_h_at(x):
            u = max(-1.0, min(1.0, x / hw))
            # Authentic gentle Dutch camber (photo: ~30% wall height at edges, smooth arch to center)
            return hh * (1.0 - 0.72 * (u * u))

        # 1. Curved UV-mapped planked wooden roof (same deck wood as the rest of the ship!)
        bm_hd = bmesh.new()
        uv_hd = bm_hd.loops.layers.uv.new("UVMap")
        h_segs = 24
        y_f_eave = y_face + face_dir * 0.06  # subtle eaves overhang over the arches
        r_face, r_back = [], []
        xs_roof = []
        for k in range(h_segs + 1):
            f = -1.0 + 2.0 * (k / h_segs)
            hx = f * (hw + 0.05)
            ah = roof_h_at(max(-hw, min(hw, hx)))
            zf = z_face_base + ah
            zb = z_back_base + ah * 0.72  # gently slopes back into the rising deck
            xs_roof.append(hx)
            r_face.append((bm_hd.verts.new((hx, y_f_eave, zf)), bm_hd.verts.new((hx, y_f_eave, zf + roof_thick))))
            r_back.append((bm_hd.verts.new((hx, y_back, zb)), bm_hd.verts.new((hx, y_back, zb + roof_thick))))
        for k in range(h_segs):
            f_top = bm_hd.faces.new((r_face[k][1], r_face[k + 1][1], r_back[k + 1][1], r_back[k][1]))
            for loop, uv in zip(f_top.loops, ((xs_roof[k] * 0.55, 0.0), (xs_roof[k + 1] * 0.55, 0.0), (xs_roof[k + 1] * 0.55, 0.45), (xs_roof[k] * 0.55, 0.45))):
                loop[uv_hd].uv = uv
            bm_hd.faces.new((r_face[k][0], r_back[k][0], r_back[k + 1][0], r_face[k + 1][0]))
            bm_hd.faces.new((r_face[k][0], r_face[k + 1][0], r_face[k + 1][1], r_face[k][1]))
            bm_hd.faces.new((r_back[k][1], r_back[k + 1][1], r_back[k + 1][0], r_back[k][0]))
        bmesh.ops.recalc_face_normals(bm_hd, faces=bm_hd.faces)
        hd_msh = bpy.data.meshes.new(f"{prefix}RoofMesh")
        bm_hd.to_mesh(hd_msh)
        bm_hd.free()
        hd_obj = bpy.data.objects.new(f"{prefix}Roof", hd_msh)
        hd_obj.data.materials.append(mats["deck_plank"])
        bpy.context.collection.objects.link(hd_obj)
        smooth_obj(hd_obj)

        # 2. OPEN hollow hood: ONLY a curved dark-oak back bulkhead behind the helmsman (y = y_back), ZERO blocking interior box or floor!
        # That way all 5 arches are 100% OPEN ("ajourées") from outside AND the helmsman camera inside looks cleanly forward through the center arch!
        bm_bk = bmesh.new()
        uv_bk = bm_bk.loops.layers.uv.new("UVMap")
        y_bk_o = y_back
        y_bk_i = y_back + face_dir * 0.06
        bk_ob, bk_ot, bk_ib, bk_it = [], [], [], []
        for k in range(h_segs + 1):
            f = -1.0 + 2.0 * (k / h_segs)
            hx = f * hw
            ah = max(0.04, roof_h_at(hx) * 0.72)
            bk_ob.append(bm_bk.verts.new((hx, y_bk_o, z_back_base)))
            bk_ot.append(bm_bk.verts.new((hx, y_bk_o, z_back_base + ah)))
            bk_ib.append(bm_bk.verts.new((hx, y_bk_i, z_back_base)))
            bk_it.append(bm_bk.verts.new((hx, y_bk_i, z_back_base + ah)))
        for k in range(h_segs):
            bm_bk.faces.new((bk_ob[k], bk_ob[k + 1], bk_ot[k + 1], bk_ot[k]))
            bm_bk.faces.new((bk_ib[k], bk_it[k], bk_it[k + 1], bk_ib[k + 1]))
        for f in bm_bk.faces:
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_bk].uv = (co.x * 0.45, co.z * 0.45)
        bmesh.ops.recalc_face_normals(bm_bk, faces=bm_bk.faces)
        bk_msh = bpy.data.meshes.new(f"{prefix}BackWallMesh")
        bm_bk.to_mesh(bk_msh)
        bm_bk.free()
        bk_obj = bpy.data.objects.new(f"{prefix}BackWall", bk_msh)
        bk_obj.data.materials.append(mats["deck_plank"])
        bpy.context.collection.objects.link(bk_obj)

        # Solid oak side cheeks enclosing the outer left/right flanks of the hood
        for s_idx, side in enumerate((-1, 1)):
            bm_ck = bmesh.new()
            uv_ck = bm_ck.loops.layers.uv.new("UVMap")
            x_out = side * hw
            x_in = side * (hw - 0.06)
            zh_f = z_face_base + roof_h_at(x_out)
            zh_b = z_back_base + roof_h_at(x_out) * 0.72
            pts_o = [
                bm_ck.verts.new((x_out, y_face, z_face_base)),
                bm_ck.verts.new((x_out, y_back, z_back_base)),
                bm_ck.verts.new((x_out, y_back, zh_b)),
                bm_ck.verts.new((x_out, y_face, zh_f)),
            ]
            pts_i = [
                bm_ck.verts.new((x_in, y_face, z_face_base)),
                bm_ck.verts.new((x_in, y_back, z_back_base)),
                bm_ck.verts.new((x_in, y_back, zh_b)),
                bm_ck.verts.new((x_in, y_face, zh_f)),
            ]
            bm_ck.faces.new(pts_o)
            bm_ck.faces.new(list(reversed(pts_i)))
            for m in range(4):
                mn = (m + 1) % 4
                bm_ck.faces.new((pts_o[m], pts_i[m], pts_i[mn], pts_o[mn]))
            for f in bm_ck.faces:
                for loop in f.loops:
                    co = loop.vert.co
                    loop[uv_ck].uv = (co.y * 0.45, co.z * 0.45)
            bmesh.ops.recalc_face_normals(bm_ck, faces=bm_ck.faces)
            ck_msh = bpy.data.meshes.new(f"{prefix}Cheek_{s_idx}_Mesh")
            bm_ck.to_mesh(ck_msh)
            bm_ck.free()
            ck_obj = bpy.data.objects.new(f"{prefix}Cheek_{s_idx}", ck_msh)
            ck_obj.data.materials.append(mats["deck_plank"])
            bpy.context.collection.objects.link(ck_obj)

        # 3. ONE precision extruded wooden front fascia with 5 real OPEN ("ajourées") semicircular arches!
        # Generous central arch (-0.21..+0.21) so the helmsman camera inside sees clearly forward through the center arch!
        arch_specs = [
            (-0.91, -0.68),  # outer port (smallest)
            (-0.60, -0.29),  # inner port (medium)
            (-0.21,  0.21),  # center (largest — helmsman's forward viewport!)
            ( 0.29,  0.60),  # inner stbd (medium)
            ( 0.68,  0.91),  # outer stbd (smallest)
        ]
        bm_fa = bmesh.new()
        y0 = y_face
        y1 = y_face - face_dir * fascia_thick

        def add_quad_extruded(x_a, z_a_bot, z_a_top, x_b, z_b_bot, z_b_top):
            if z_a_top <= z_a_bot + 1e-4 and z_b_top <= z_b_bot + 1e-4:
                return
            vf = [
                bm_fa.verts.new((x_a, y0, z_a_bot)),
                bm_fa.verts.new((x_b, y0, z_b_bot)),
                bm_fa.verts.new((x_b, y0, max(z_b_bot + 1e-3, z_b_top))),
                bm_fa.verts.new((x_a, y0, max(z_a_bot + 1e-3, z_a_top))),
            ]
            vb = [
                bm_fa.verts.new((x_a, y1, z_a_bot)),
                bm_fa.verts.new((x_b, y1, z_b_bot)),
                bm_fa.verts.new((x_b, y1, max(z_b_bot + 1e-3, z_b_top))),
                bm_fa.verts.new((x_a, y1, max(z_a_bot + 1e-3, z_a_top))),
            ]
            bm_fa.faces.new(vf)
            bm_fa.faces.new(list(reversed(vb)))
            for m in range(4):
                mn = (m + 1) % 4
                bm_fa.faces.new((vf[m], vb[m], vb[mn], vf[mn]))

        # Continuous bottom sill across full width
        add_quad_extruded(-hw, z_face_base, z_face_base + sill_h, hw, z_face_base, z_face_base + sill_h)

        # Solid wooden jambs/mullions between the arches + smooth semicircular spandrel headers above each arch!
        z_sill = z_face_base + sill_h
        prev_x = -hw
        for (u0, u1) in arch_specs:
            ax0, ax1 = u0 * hw, u1 * hw
            # Solid mullion/jamb from prev_x to ax0
            add_quad_extruded(prev_x, z_sill, z_face_base + roof_h_at(prev_x), ax0, z_sill, z_face_base + roof_h_at(ax0))
            # Smooth semicircular arch opening from ax0 to ax1 (spandrel fills between arch curve and roof curve!)
            xm = 0.5 * (ax0 + ax1)
            rad = 0.5 * (ax1 - ax0)
            z_crown = z_face_base + roof_h_at(xm) - 0.055
            z_spring = max(z_sill + 0.01, z_crown - rad * 0.92)
            a_segs = 10
            for s in range(a_segs):
                th0 = math.pi * (1.0 - s / a_segs)
                th1 = math.pi * (1.0 - (s + 1) / a_segs)
                px0 = xm + rad * math.cos(th0)
                px1 = xm + rad * math.cos(th1)
                pz0 = z_spring + (z_crown - z_spring) * math.sin(th0)
                pz1 = z_spring + (z_crown - z_spring) * math.sin(th1)
                add_quad_extruded(px0, pz0, z_face_base + roof_h_at(px0), px1, pz1, z_face_base + roof_h_at(px1))
            prev_x = ax1
        # Final solid outer jamb on starboard side
        add_quad_extruded(prev_x, z_sill, z_face_base + roof_h_at(prev_x), hw, z_sill, z_face_base + roof_h_at(hw))

        bmesh.ops.remove_doubles(bm_fa, verts=bm_fa.verts, dist=0.002)
        uv_fa = bm_fa.loops.layers.uv.new("UVMap")
        for f in bm_fa.faces:
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_fa].uv = (co.x * 0.45, co.z * 0.45)
        bmesh.ops.recalc_face_normals(bm_fa, faces=bm_fa.faces)
        fa_msh = bpy.data.meshes.new(f"{prefix}FasciaMesh")
        bm_fa.to_mesh(fa_msh)
        bm_fa.free()
        fa_obj = bpy.data.objects.new(f"{prefix}Fascia", fa_msh)
        fa_obj.data.materials.append(mats["deck_plank"])
        bpy.context.collection.objects.link(fa_obj)

        if add_whipstaff:
            # Animated wooden whipstaff ("kolderstok") pivoted at its below-deck fulcrum so it swings left/right when steering!
            ws_piv = bpy.data.objects.new("WhipstaffPivot", None)
            ws_piv.location = (0.0, y_face - face_dir * 0.20, z_face_base - 0.62)
            bpy.context.collection.objects.link(ws_piv)
            ws_shaft = make_smooth_spar("WhipstaffHandle", (0.0, 0.0, 0.0), (0.0, 0.04, 0.80), 0.030, 0.021, mats["spruce"], segments=12)
            ws_shaft.parent = ws_piv
            ws_knob = make_smooth_spar("WhipstaffKnob", (0.0, 0.04, 0.78), (0.0, 0.04, 0.86), 0.028, 0.022, mats["oak_dark"], segments=12)
            ws_knob.parent = ws_piv

    # Historic 5-Arched Whipstaff Hood ("kolderstok-kap") directly FORWARD of MizzenMast (y=-5.75), facing forward (+Y)!
    # 100% OPEN arches with a real deck cutout below — helmsman camera sits inside looking straight forward through the central arch!
    build_five_arch_hood("WhipstaffHood", y_face=-4.42, y_back=-5.42, z_face_base=3.18, z_back_base=3.39, hw=0.92, hh=0.50, add_whipstaff=True)

    # Ship's Bell Belfry mounted cleanly on the Forecastle aft cap beam (y=+3.36, leaving the Quarterdeck & Whipstaff Hood 100% authentic!)
    add_box("BelfryPostL", (-0.36, 3.36, 2.86), (0.08, 0.08, 0.68), mats["oak_dark"])
    add_box("BelfryPostR", (0.36, 3.36, 2.86), (0.08, 0.08, 0.68), mats["oak_dark"])
    add_box("BelfryRoof", (0, 3.36, 3.24), (0.88, 0.36, 0.11), mats["dutch_red"])
    make_smooth_spar("ShipsBell", (0, 3.36, 2.94), (0, 3.36, 3.16), 0.10, 0.042, mats["brass"], segments=12)

    # Exact Photo 1 pointed & narrow Dutch concave-raked stern transom (spiegel) projecting ~2.7m aft of waterline!
    add_box("TransomCrown", (0, -8.83 + duyf_stern_rake_dy(4.94), 4.94), (0.98, 0.14, 0.17), mats["dutch_ochre"], rot=(duyf_stern_rake_tilt_x(4.94), 0.0, 0.0))
    add_box("TransomArchBacking", (0, -8.83 + duyf_stern_rake_dy(5.16), 5.16), (0.68, 0.10, 0.40), mats["dutch_ochre"], rot=(duyf_stern_rake_tilt_x(5.16), 0.0, 0.0))
    add_stern_plaque("TransomDovePlaque", -8.89, 5.16, 0.62, 0.34, mats["dove_arch"])
    add_box("TransomPeakRim", (0, -8.83 + duyf_stern_rake_dy(5.40), 5.40), (0.44, 0.14, 0.10), mats["dutch_ochre"], rot=(duyf_stern_rake_tilt_x(5.40), 0.0, 0.0))

    # ONLY TWO recessed vertical stern cabin windows tilted flush with the narrow concave raked transom!
    win_rake = duyf_stern_rake_tilt_x(4.46)
    win_dy = duyf_stern_rake_dy(4.46)
    for wx in (-0.20, 0.20):
        add_box(f"SternPortFrame_{wx:.2f}", (wx, -8.84 + win_dy, 4.46), (0.28, 0.06, 0.52), mats["oak_dark"], rot=(win_rake, 0.0, 0.0))
        add_box(f"SternPortGlass_{wx:.2f}", (wx, -8.86 + win_dy, 4.46), (0.21, 0.04, 0.42), mats["cabin_glass"], rot=(win_rake, 0.0, 0.0))

    # Upright painted heraldic shield escutcheon directly below the two windows, flush with the concave transom!
    add_box("TransomEscutcheonBack", (0, -8.84 + duyf_stern_rake_dy(3.68), 3.68), (0.58, 0.05, 0.68), mats["dutch_ochre"], rot=(duyf_stern_rake_tilt_x(3.68), 0.0, 0.0))
    add_stern_plaque("TransomEscutcheonPlate", -8.88, 3.68, 0.54, 0.64, mats["escutcheon"])

    # Iconic 1606 Duyfken Red Hexagonal Horn-Pane Stern Lantern mounted on top of the overhanging pointed taffrail crown!
    peak_dy = duyf_stern_rake_dy(5.40)
    lx, ly, lz = 0.0, -9.02 + peak_dy, 5.78
    make_smooth_spar("SternLanternPost", (0, -8.80 + peak_dy, 5.40), (lx, ly, lz - 0.04), 0.042, 0.036, mats["iron"], segments=10)
    # Rounded vermilion-red cup base + lower hexagonal red cornice flange
    make_smooth_spar("SternLanternCup", (lx, ly, lz - 0.06), (lx, ly, lz + 0.06), 0.11, 0.18, mats["beak_red"], segments=12)
    make_smooth_spar("SternLanternBaseFlange", (lx, ly, lz + 0.05), (lx, ly, lz + 0.11), 0.23, 0.25, mats["beak_red"], segments=6)
    # Warm translucent horn-pane hexagonal lantern glass (exact name SternLanternGlass for automatic dusk/night glow!)
    make_smooth_spar("SternLanternGlass", (lx, ly, lz + 0.11), (lx, ly, lz + 0.56), 0.19, 0.24, mats["lantern_glow"], segments=6)
    # 6 red corner posts + 6 red center vertical muntins framing the horn panes!
    for k in range(6):
        ang = k * (math.pi / 3.0)
        make_smooth_spar(
            f"SternLanternPost_{k}",
            (lx + math.cos(ang) * 0.21, ly + math.sin(ang) * 0.21, lz + 0.10),
            (lx + math.cos(ang) * 0.26, ly + math.sin(ang) * 0.26, lz + 0.57),
            0.022, 0.024, mats["beak_red"], segments=6,
        )
        ang_m = ang + math.pi / 6.0
        make_smooth_spar(
            f"SternLanternMuntin_{k}",
            (lx + math.cos(ang_m) * 0.185, ly + math.sin(ang_m) * 0.185, lz + 0.10),
            (lx + math.cos(ang_m) * 0.232, ly + math.sin(ang_m) * 0.232, lz + 0.57),
            0.012, 0.013, mats["beak_red"], segments=5,
        )
    # Upper red hexagonal cornice + patinated copper brim & domed cupola with 6 verdigris ribs!
    make_smooth_spar("SternLanternTopCornice", (lx, ly, lz + 0.55), (lx, ly, lz + 0.62), 0.26, 0.29, mats["beak_red"], segments=6)
    make_smooth_spar("SternLanternCopperBrim", (lx, ly, lz + 0.62), (lx, ly, lz + 0.66), 0.31, 0.30, mats["copper_patina"], segments=6)
    make_smooth_spar("SternLanternDomeLow", (lx, ly, lz + 0.66), (lx, ly, lz + 0.84), 0.26, 0.16, mats["copper_patina"], segments=12)
    make_smooth_spar("SternLanternDomeTop", (lx, ly, lz + 0.84), (lx, ly, lz + 0.96), 0.16, 0.035, mats["copper_patina"], segments=12)
    make_smooth_spar("SternLanternFinial", (lx, ly, lz + 0.95), (lx, ly, lz + 1.01), 0.042, 0.025, mats["bronze_verdigris"], segments=10)
    for k in range(6):
        ang = k * (math.pi / 3.0)
        make_smooth_spar(
            f"SternLanternRib_{k}",
            (lx + math.cos(ang) * 0.265, ly + math.sin(ang) * 0.265, lz + 0.66),
            (lx + math.cos(ang) * 0.035, ly + math.sin(ang) * 0.035, lz + 0.96),
            0.015, 0.010, mats["bronze_verdigris"], segments=5,
        )

    # Stern Ensign Staff mounted cleanly ON TOP of the overhanging pointed taffrail (flies the yellow Dutch Lion flag!)
    staff_dy = duyf_stern_rake_dy(5.15)
    make_smooth_spar("SternEnsignStaff", (0.22, -8.76 + staff_dy, 5.15), (0.32, -10.65 + staff_dy, 7.65), 0.044, 0.025, mats["spruce"], segments=10)

    # 8 REAL SEE-THROUGH GUNPORTS (4 per side) cut directly through DuyfkenHull + DuyfkenInnerBulwark + UpperWale!
    # Plus compact, authentic 1606 blackened cast-iron 3-pounder cannons on red stepped carriages with 4 wooden wheels!
    gun_ys = (-2.45, -0.75, 0.95, 2.65)
    port_w_y = 0.38
    port_h_z = 0.34

    # 1. Build 8 LOCAL through-wall cutter boxes (strictly 0.36m thick across each hull wall — NEVER spanning across the deck!)
    bm_cut = bmesh.new()
    for side in (-1, 1):
        for gy in gun_ys:
            t_g = max(0.0, min(1.0, (gy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz_g = duyf_sheer_z(gy)
            kz_g = duyf_keel_z(t_g)
            gz = sz_g - 0.54  # strictly BELOW MainSheerRail (0.37m of oak planking above every port!)
            u_g = max(0.3, min(0.92, (gz - kz_g) / max(0.5, sz_g - kz_g)))
            hb_g = duyf_hull_w(gy, u_g)
            bmesh.ops.create_cube(
                bm_cut,
                size=1.0,
                matrix=mathutils.Matrix.Translation((side * (hb_g - 0.06), gy, gz)) @ mathutils.Matrix.Diagonal((0.36, port_w_y, port_h_z, 1.0)),
            )
    cut_mesh = bpy.data.meshes.new("DuyfGunportCutterMesh")
    bm_cut.to_mesh(cut_mesh)
    bm_cut.free()
    cut_obj = bpy.data.objects.new("DuyfGunportCutter", cut_mesh)
    bpy.context.collection.objects.link(cut_obj)

    # Apply real Boolean DIFFERENCE to hull, inner bulwark, and any wale crossing the ports so you literally SEE THROUGH the open ports!
    for target_name in ("DuyfkenHull", "DuyfkenInnerBulwark", "UpperWale_0", "UpperWale_1", "MidWale_0", "MidWale_1"):
        tgt = bpy.data.objects.get(target_name)
        if tgt is None:
            continue
        mod = tgt.modifiers.new(name="CutGunports", type="BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.object = cut_obj
        try:
            mod.solver = "FLOAT"
        except Exception:
            try:
                mod.solver = "FAST"
            except Exception:
                pass
        bpy.context.view_layer.objects.active = tgt
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Remove any interior Boolean tunnel cap faces left on open sheet DuyfkenInnerBulwark/DuyfkenHull (keep ONLY true wall & port faces!)
    for target_name in ("DuyfkenHull", "DuyfkenInnerBulwark"):
        tgt = bpy.data.objects.get(target_name)
        if tgt is None:
            continue
        bm_clean = bmesh.new()
        bm_clean.from_mesh(tgt.data)
        to_del = []
        for f in bm_clean.faces:
            fc = f.calc_center_median()
            # Only inspect faces near our 4 gunport Y stations
            for gy in gun_ys:
                if abs(fc.y - gy) < port_w_y * 0.55:
                    sz_g = duyf_sheer_z(gy)
                    gz = sz_g - 0.54
                    if abs(fc.z - gz) < port_h_z * 0.55:
                        # Any face facing purely along +-X inside the port opening is an unwanted Boolean cap!
                        if abs(f.normal.x) > 0.85 and abs(fc.y - gy) < port_w_y * 0.48 and abs(fc.z - gz) < port_h_z * 0.48:
                            to_del.append(f)
                        break
        if to_del:
            bmesh.ops.delete(bm_clean, geom=to_del, context="FACES")
            bm_clean.to_mesh(tgt.data)
        bm_clean.free()

    # Remove temporary Boolean cutter
    bpy.data.objects.remove(cut_obj, do_unlink=True)
    bpy.data.meshes.remove(cut_mesh, do_unlink=True)

    # 2. Frame each real open port with slim oak linings + hinged gunport lid + compact dark-iron cannon on red wheeled carriage!
    for side in (-1, 1):
        for idx, gy in enumerate(gun_ys):
            t_g = max(0.0, min(1.0, (gy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz_g = duyf_sheer_z(gy)
            kz_g = duyf_keel_z(t_g)
            deck_z_here = sz_g - 0.88
            gz = sz_g - 0.54
            u_g = max(0.3, min(0.92, (gz - kz_g) / max(0.5, sz_g - kz_g)))
            hb_g = duyf_hull_w(gy, u_g)

            # Open 4-sided timber port lining (lintel, sill, 2 jambs — 100% OPEN in the middle!)
            add_box(f"DuyfGunportLintel_{side}_{idx}", (side * (hb_g - 0.05), gy, gz + port_h_z * 0.5 + 0.015), (0.22, port_w_y + 0.06, 0.035), mats["oak_dark"])
            add_box(f"DuyfGunportSill_{side}_{idx}", (side * (hb_g - 0.05), gy, gz - port_h_z * 0.5 - 0.015), (0.22, port_w_y + 0.06, 0.035), mats["oak_dark"])
            add_box(f"DuyfGunportJambA_{side}_{idx}", (side * (hb_g - 0.05), gy - port_w_y * 0.5 - 0.015, gz), (0.22, 0.035, port_h_z + 0.04), mats["oak_dark"])
            add_box(f"DuyfGunportJambB_{side}_{idx}", (side * (hb_g - 0.05), gy + port_w_y * 0.5 + 0.015, gz), (0.22, 0.035, port_h_z + 0.04), mats["oak_dark"])

            # Top-hinged Gunport Lid (compact 0.40 x 0.36m, pivot at TOP hinge edge -> rotates cleanly 0 deg closed to 95 deg open!)
            lid_piv = bpy.data.objects.new(f"DuyfGPLid_{side}_{idx}", None)
            lid_piv.location = (side * (hb_g + 0.05), gy, gz + port_h_z * 0.5 + 0.01)
            bpy.context.collection.objects.link(lid_piv)
            lid_oak = add_box(f"DuyfGPLidOak_{side}_{idx}", (side * 0.018, 0.0, -(port_h_z * 0.5 + 0.01)), (0.036, port_w_y + 0.04, port_h_z + 0.03), mats["oak_hull"])
            lid_oak.parent = lid_piv
            lid_red = add_box(f"DuyfGPLidRed_{side}_{idx}", (-side * 0.006, 0.0, -(port_h_z * 0.5 + 0.01)), (0.020, port_w_y, port_h_z), mats["beak_red"])
            lid_red.parent = lid_piv

            # Compact 1606 Blackened Cast-Iron 3-Pounder Cannon + Red Stepped Wooden Carriage + 4 Oak Wheels!
            gun_piv = bpy.data.objects.new(f"DuyfGun_{side}_{idx}", None)
            gun_piv.location = (side * (hb_g - 0.40), gy, deck_z_here)
            bpy.context.collection.objects.link(gun_piv)

            # 4 Compact Wooden Truck Wheels resting directly on curved MainDeck!
            for wx_off in (-0.22, 0.18):
                for wy_off in (-0.17, 0.17):
                    wheel = make_smooth_spar(
                        f"DuyfGunWheel_{side}_{idx}_{wx_off:.2f}_{wy_off:.2f}",
                        (side * wx_off, wy_off - 0.035, 0.10),
                        (side * wx_off, wy_off + 0.035, 0.10),
                        0.10, 0.10, mats["oak_dark"], segments=12,
                    )
                    wheel.parent = gun_piv
            # Twin stepped crimson-red carriage cheeks + bed
            for wy_off in (-0.12, 0.12):
                ck_low = add_box(f"DuyfGunCheekLow_{side}_{idx}_{wy_off:.2f}", (side * -0.03, wy_off, 0.18), (0.60, 0.052, 0.14), mats["beak_red"])
                ck_low.parent = gun_piv
                ck_hi = add_box(f"DuyfGunCheekHi_{side}_{idx}_{wy_off:.2f}", (side * 0.10, wy_off, 0.27), (0.34, 0.052, 0.10), mats["beak_red"])
                ck_hi.parent = gun_piv
            bed = add_box(f"DuyfGunBed_{side}_{idx}", (side * -0.02, 0.0, 0.17), (0.54, 0.20, 0.07), mats["beak_red"])
            bed.parent = gun_piv

            # Matte Dark Cast-Iron Cannon Barrel (compact & realistic 2-3 lb Dutch falconet!)
            barrel = make_smooth_spar(
                f"DuyfGunBarrel_{side}_{idx}",
                (side * -0.26, 0.0, 0.32),
                (side * 0.68, 0.0, 0.32),
                0.078, 0.050, mats["cannon_iron"], segments=14,
            )
            barrel.parent = gun_piv
            # Muzzle swell ring + breech cascabel knob + dark bore recess!
            muzzle = make_smooth_spar(
                f"DuyfGunMuzzle_{side}_{idx}",
                (side * 0.63, 0.0, 0.32),
                (side * 0.70, 0.0, 0.32),
                0.064, 0.054, mats["cannon_iron"], segments=12,
            )
            muzzle.parent = gun_piv
            cascabel = make_smooth_spar(
                f"DuyfGunBreech_{side}_{idx}",
                (side * -0.26, 0.0, 0.32),
                (side * -0.37, 0.0, 0.32),
                0.064, 0.024, mats["cannon_iron"], segments=10,
            )
            cascabel.parent = gun_piv
            for dy_h in (-0.034, 0.034):
                dolph = add_box(f"DuyfGunDolphin_{side}_{idx}_{dy_h:.2f}", (side * 0.10, dy_h, 0.40), (0.11, 0.018, 0.035), mats["cannon_iron"])
                dolph.parent = gun_piv

    # =========================================================================
    # ICONIC 1606 DUTCH BEAKHEAD ("GALJOEN") & RED LION FIGUREHEAD ("RODE LEEUW")
    # Faithful to Western Australia Duyfken replica photos:
    #   1. Solid sculpted curved dark-oak cutwater / knee of the head starting low at waterline
    #   2. Twin curved crimson-framed Royal-Blue & Gold Baroque Scrollwork cheek boards
    #   3. Twin sweeping S-curved crimson-red upper headrails with bright gold center pinstripe
    #   4. Curved dark-oak vertical head-timbers (ribs) & slatted beakhead grating platform
    #   5. Sculpted 3D Crimson-Red Dutch Lion Figurehead mounted on a bright Golden Scroll backing!
    # =========================================================================
    def add_swept_beam(name, pts, half_w_x, half_h_z, mat):
        bm_b = bmesh.new()
        rings = []
        for px, py, pz in pts:
            rings.append([
                bm_b.verts.new((px - half_w_x, py, pz - half_h_z)),
                bm_b.verts.new((px + half_w_x, py, pz - half_h_z)),
                bm_b.verts.new((px + half_w_x, py, pz + half_h_z)),
                bm_b.verts.new((px - half_w_x, py, pz + half_h_z)),
            ])
        for k in range(len(rings) - 1):
            r0, r1 = rings[k], rings[k + 1]
            for m in range(4):
                mn = (m + 1) % 4
                bm_b.faces.new((r0[m], r1[m], r1[mn], r0[mn]))
        bm_b.faces.new((rings[0][0], rings[0][3], rings[0][2], rings[0][1]))
        bm_b.faces.new((rings[-1][0], rings[-1][1], rings[-1][2], rings[-1][3]))
        bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
        msh = bpy.data.meshes.new(name + "Mesh")
        bm_b.to_mesh(msh)
        bm_b.free()
        ob = bpy.data.objects.new(name, msh)
        ob.data.materials.append(mat)
        bpy.context.collection.objects.link(ob)
        return smooth_obj(ob)

    # 1. SLIM, GRACEFUL Curved Dark-Oak Cutwater / Knee of the Head (tightly hugging the underside of the scroll board!)
    # Matches Duyfken replica photo: slender curved dark-oak timber beneath the red/blue/gold board,
    # leaving the space between the lower scroll board and upper crimson headrail 100% OPEN!
    n_bk = 16
    cw_top_pts = []
    cw_bot_pts = []
    for k in range(n_bk + 1):
        f = k / n_bk
        # Smooth upward concave sweep from stem (y=7.55, z=1.78) to figurehead foot (y=11.15, z=3.68)
        py = 7.55 + 3.60 * f
        pz_top = 1.78 + 1.90 * (f ** 1.38)
        # Slim underside: ~0.78m deep where it meets the oak stempost, tapering gracefully to 0.14m at the tip!
        depth_here = 0.82 * ((1.0 - f) ** 1.65) + 0.12
        pz_bot = pz_top - depth_here
        cw_top_pts.append((py, pz_top))
        cw_bot_pts.append((py, pz_bot))

    bm_cw = bmesh.new()
    cw_l, cw_r = [], []
    for k in range(n_bk + 1):
        f = k / n_bk
        py, z_t = cw_top_pts[k]
        _, z_b = cw_bot_pts[k]
        # Narrow, sleek timber width (wider at stempost, slim at prow tip)
        w_t = 0.24 * ((1.0 - f) ** 0.7) + 0.08
        w_b = 0.16 * ((1.0 - f) ** 0.7) + 0.05
        cw_l.append((bm_cw.verts.new((-w_t, py, z_t)), bm_cw.verts.new((-w_b, py, z_b))))
        cw_r.append((bm_cw.verts.new((w_t, py, z_t)), bm_cw.verts.new((w_b, py, z_b))))
    for k in range(n_bk):
        bm_cw.faces.new((cw_l[k][0], cw_l[k + 1][0], cw_l[k + 1][1], cw_l[k][1]))
        bm_cw.faces.new((cw_r[k][0], cw_r[k][1], cw_r[k + 1][1], cw_r[k + 1][0]))
        bm_cw.faces.new((cw_l[k][1], cw_l[k + 1][1], cw_r[k + 1][1], cw_r[k][1]))
        bm_cw.faces.new((cw_l[k][0], cw_r[k][0], cw_r[k + 1][0], cw_l[k + 1][0]))
    bm_cw.faces.new((cw_l[-1][0], cw_l[-1][1], cw_r[-1][1], cw_r[-1][0]))
    bmesh.ops.recalc_face_normals(bm_cw, faces=bm_cw.faces)
    cw_msh = bpy.data.meshes.new("DuyfCutwaterKneeMesh")
    bm_cw.to_mesh(cw_msh)
    bm_cw.free()
    cw_obj = bpy.data.objects.new("DuyfCutwaterKnee", cw_msh)
    cw_obj.data.materials.append(mats["oak_dark"])
    bpy.context.collection.objects.link(cw_obj)
    smooth_obj(cw_obj)

    # Small curved timber bobstay cleat beneath the knee (visible right under the middle of the scroll board in Photo 2!)
    add_box("BeakBobstayCleat", (0.0, 9.45, 2.02), (0.14, 0.42, 0.24), mats["oak_dark"], rot=(0.55, 0.0, 0.0))

    # 2. Twin Curved Crimson-Framed Royal-Blue & Gold Scrollwork Cheek Boards + Sinusoidal Crimson/Gold Upper Headrails!
    # Compute exact Forecastle caprail (w, z) at y_fc_join = 6.55 so the upper headrail seats SOLIDLY under the caprail!
    y_fc_join = 6.55
    frac_fc = (y_fc_join - 3.35) / (7.45 - 3.35)
    z_fc_bot = duyf_sheer_z(y_fc_join) - 0.04
    z_fc_top = z_fc_bot + 0.68 + 0.14 * frac_fc
    t_fc = (y_fc_join - Y_STERN) / (Y_BOW - Y_STERN)
    u_fc_top = 1.0 + (z_fc_top - z_fc_bot) / max(1.0, z_fc_bot - duyf_keel_z(t_fc))
    w_fc_top = duyf_hull_w(y_fc_join, u_fc_top)

    # Compute exact hull cheek width at y_lo_join = 7.25 so the lower scroll board embeds solidly into the oak hull!
    y_lo_join = 7.25
    t_lo = (y_lo_join - Y_STERN) / (Y_BOW - Y_STERN)
    u_lo = (1.96 - duyf_keel_z(t_lo)) / max(1.0, duyf_sheer_z(y_lo_join) - duyf_keel_z(t_lo))
    w_lo_join = duyf_hull_w(y_lo_join, u_lo) - 0.04

    for side in (-1, 1):
        low_bot, low_top = [], []
        upp_rail, upp_gold = [], []
        for k in range(n_bk + 1):
            f = k / n_bk
            # Lower blue-and-gold scrollwork board embeds cleanly into the oak bow cheek at y=7.25!
            py_l = y_lo_join + (11.17 - y_lo_join) * f
            px_l = side * (w_lo_join * ((1.0 - f) ** 1.35) + 0.13)
            pz_l = 1.96 + 1.88 * (f ** 1.38)
            board_h = 0.30 * (1.0 - 0.34 * f)
            low_bot.append((px_l, py_l, pz_l - board_h * 0.5))
            low_top.append((px_l, py_l, pz_l + board_h * 0.5))

            # Iconic SINUSOIDAL S-curved Crimson Upper Headrail with bright Gold stripe:
            # Embeds SOLIDLY directly underneath the ForeCastleCaprail (z_fc_top - 0.08, x = w_fc_top - 0.05)!
            py_u = y_fc_join + (11.18 - y_fc_join) * f
            px_u = side * ((w_fc_top - 0.04) * ((1.0 - f) ** 1.25) + 0.14)
            z_fc_join = z_fc_top - 0.08
            if f < 0.34:
                u_s = f / 0.34
                s_blend = u_s * u_s * (3.0 - 2.0 * u_s)
                pz_u = z_fc_join * (1.0 - s_blend) + 2.66 * s_blend
            else:
                u_r = (f - 0.34) / 0.66
                pz_u = 2.66 + 1.48 * (u_r ** 1.55)
            upp_rail.append((px_u, py_u, pz_u))
            upp_gold.append((px_u + side * 0.032, py_u, pz_u))

        # UV-mapped curved Royal-Blue & Gold Baroque Scrollwork Board (100% proud & visible end-to-end!)
        bm_sb = bmesh.new()
        uv_sb = bm_sb.loops.layers.uv.new("UVMap")
        vb_list, vt_list = [], []
        for k in range(n_bk + 1):
            vb_list.append(bm_sb.verts.new(low_bot[k]))
            vt_list.append(bm_sb.verts.new(low_top[k]))
        for k in range(n_bk):
            u0, u1 = k / n_bk, (k + 1) / n_bk
            if side > 0:
                f_sb = bm_sb.faces.new((vb_list[k], vb_list[k + 1], vt_list[k + 1], vt_list[k]))
                uvs = ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))
            else:
                f_sb = bm_sb.faces.new((vb_list[k], vt_list[k], vt_list[k + 1], vb_list[k + 1]))
                uvs = ((u0, 0.0), (u0, 1.0), (u1, 1.0), (u1, 0.0))
            for loop, uv in zip(f_sb.loops, uvs):
                loop[uv_sb].uv = uv
        bmesh.ops.recalc_face_normals(bm_sb, faces=bm_sb.faces)
        sb_msh = bpy.data.meshes.new(f"DuyfBeakScrollBoard_{side}_Mesh")
        bm_sb.to_mesh(sb_msh)
        bm_sb.free()
        sb_obj = bpy.data.objects.new(f"DuyfBeakScrollBoard_{side}", sb_msh)
        sb_obj.data.materials.append(mats["beak_scroll"])
        bpy.context.collection.objects.link(sb_obj)
        smooth_obj(sb_obj)

        # Projecting crimson-red top & bottom frame rails along the scrollwork board
        add_swept_beam(f"DuyfBeakLowerRedBot_{side}", low_bot, 0.048, 0.042, mats["beak_red"])
        add_swept_beam(f"DuyfBeakLowerRedTop_{side}", low_top, 0.048, 0.042, mats["beak_red"])

        # Sweeping Sinusoidal Crimson-Red Upper Headrail + Bright Gold Center Pinstripe!
        add_swept_beam(f"DuyfUpperHeadrailRed_{side}", upp_rail, 0.056, 0.074, mats["beak_red"])
        add_swept_beam(f"DuyfUpperHeadrailGold_{side}", upp_gold, 0.036, 0.024, mats["beak_gold"])

        # 6 Crisp Slightly Forward-Raked Dark-Oak Vertical Head-Timbers (ribs) in the OPEN bay between scroll board & upper rail!
        for k in (3, 5, 7, 9, 11, 13):
            p_lo = low_top[k]
            p_hi = upp_rail[min(n_bk, k + 1)]
            make_smooth_spar(
                f"DuyfBeakRib_{side}_{k}",
                (p_lo[0] * 0.96, p_lo[1], p_lo[2]),
                (p_hi[0] * 0.96, p_hi[1], p_hi[2]),
                0.042, 0.036, mats["oak_dark"], segments=6,
            )

    # Slatted dark-oak beakhead grating deck inside the galjoen + rope gammoning lashings around bowsprit
    for g_idx in range(6):
        gf = 0.14 + 0.68 * (g_idx / 5.0)
        gy = 7.75 + 2.75 * gf
        gz = 2.30 + 0.95 * (gf ** 1.3)
        gw = 1.48 * (1.0 - 0.74 * gf)
        add_box(f"BeakGratingBar_{g_idx}", (0.0, gy, gz), (gw, 0.11, 0.045), mats["oak_dark"])
    for gam_i in range(4):
        gy_g = 9.00 + gam_i * 0.12
        gz_g = 2.68 + gam_i * 0.08
        make_smooth_spar(f"GammonLash_{gam_i}", (0.0, gy_g, gz_g - 0.25), (0.0, gy_g - 0.18, gz_g + 0.95), 0.028, 0.028, mats["rigging"], segments=6)

    # 3. COMPACT, PROUD SCULPTED 3D DUTCH RED LION FIGUREHEAD ("RODE LEEUW") FLUSH ON THE PROW TIP (Photos 2 & 3!)
    # Slender carved golden-yellow scroll backing directly joining the tips of the upper & lower rails (ZERO gap!)
    scroll_pts = [
        (0.0, 11.02, 3.60),
        (0.0, 11.20, 3.68),
        (0.0, 11.30, 3.92),
        (0.0, 11.26, 4.18),
        (0.0, 11.14, 4.34),
    ]
    add_swept_beam("LionGoldenScrollBack", scroll_pts, 0.11, 0.08, mats["beak_gold"])
    # Slender upper & lower golden volute curls (realistic proportions, NOT giant barrels!)
    for v_name, v_loc, v_rad in (("TopVolute", (0.0, 11.14, 4.36), 0.105), ("BotVolute", (0.0, 11.18, 3.62), 0.095)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=v_rad, depth=0.22, location=v_loc, rotation=(0.0, math.radians(90.0), 0.0))
        vol = bpy.context.active_object
        vol.name = f"LionGold{v_name}"
        vol.data.materials.append(mats["beak_gold"])
        smooth_obj(vol)

    # Sculpted Crimson-Red Rampant Dutch Lion tightly hugging the golden scroll at the prow!
    def add_lion_ellipsoid(lname, loc, scale, mat, rot=(0.0, 0.0, 0.0)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=1.0, location=loc, rotation=rot)
        ob = bpy.context.active_object
        ob.name = lname
        ob.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        ob.data.materials.append(mat)
        return smooth_obj(ob)

    add_lion_ellipsoid("LionTorso", (0.0, 11.34, 3.94), (0.14, 0.16, 0.25), mats["lion_red"], rot=(0.24, 0.0, 0.0))
    add_lion_ellipsoid("LionMane", (0.0, 11.36, 4.18), (0.19, 0.18, 0.20), mats["lion_red"], rot=(0.18, 0.0, 0.0))
    add_lion_ellipsoid("LionHead", (0.0, 11.49, 4.22), (0.14, 0.15, 0.13), mats["lion_red"])
    add_lion_ellipsoid("LionSnout", (0.0, 11.61, 4.19), (0.085, 0.08, 0.065), mats["lion_red"])
    add_box("LionMouthDark", (0.0, 11.65, 4.15), (0.085, 0.04, 0.04), mats["oak_dark"])
    for fx in (-0.025, 0.025):
        add_box(f"LionFang_{fx:.3f}", (fx, 11.67, 4.16), (0.016, 0.018, 0.028), mats["ivory_white"])
    for side in (-1, 1):
        make_smooth_spar(f"LionForeArm_{side}", (side * 0.11, 11.35, 4.12), (side * 0.14, 11.54, 4.02), 0.060, 0.048, mats["lion_red"], segments=10)
        add_lion_ellipsoid(f"LionForePaw_{side}", (side * 0.13, 11.57, 3.99), (0.052, 0.060, 0.045), mats["lion_red"])
        make_smooth_spar(f"LionHindLeg_{side}", (side * 0.10, 11.30, 3.78), (side * 0.10, 11.34, 3.60), 0.068, 0.046, mats["lion_red"], segments=10)
        add_lion_ellipsoid(f"LionHindPaw_{side}", (side * 0.10, 11.37, 3.59), (0.050, 0.062, 0.040), mats["lion_red"])

    # External chainwales (porte-haubans) seated FLUSH on the hull directly underneath each shroud bank!
    fore_cw_x = duyf_hull_w(4.45, 0.78) + 0.16
    main_cw_x = duyf_hull_w(-0.45, 0.78) + 0.18
    miz_cw_x = duyf_hull_w(-5.95, 0.74) + 0.16
    for side in (-1, 1):
        add_box(f"ForeChainwale_{side}", (side * fore_cw_x, 4.45, 2.22), (0.44, 1.75, 0.11), mats["oak_dark"])
        add_box(f"MainChainwale_{side}", (side * main_cw_x, -0.45, 2.22), (0.48, 2.30, 0.11), mats["oak_dark"])
        add_box(f"MizzenChainwale_{side}", (side * miz_cw_x, -5.95, 3.10), (0.42, 1.25, 0.10), mats["oak_dark"])

    # RudderPivot with iron pintle straps clearly visible on the external Dutch rudder!
    rud_piv = bpy.data.objects.new("RudderPivot", None)
    rud_piv.location = (0.0, -8.45, 0.0)
    bpy.context.collection.objects.link(rud_piv)
    rud_blade = add_box("RudderBlade", (0.0, -0.44, -0.40), (0.18, 0.92, 3.55), mats["oak_dark"])
    rud_blade.parent = rud_piv
    for rz in (-1.55, -0.65, 0.25, 1.05):
        strap = add_box(f"RudderStrap_{rz:.2f}", (0.0, -0.38, rz), (0.22, 0.78, 0.08), mats["iron"])
        strap.parent = rud_piv


def build_duyfken_rigging(mats):
    """Builds authentic 1606 Duyfken masting: slender Dutch fighting tops, bowsprit jackstaff, dense ratlines & 6 articulated yards."""
    # Steep bowsprit + signature 17th-century vertical Bowsprit Jackstaff at its tip!
    make_smooth_spar("Bowsprit", (0, 6.80, 2.55), (0, 14.35, 7.05), 0.19, 0.095, mats["spruce"], segments=16)
    make_smooth_spar("BowspritJackstaff", (0, 14.15, 6.85), (0, 14.20, 9.65), 0.045, 0.025, mats["spruce"], segments=10)
    # Catheads seated SOLIDLY inside the forecastle bulwark and projecting cleanly outward!
    cat_y = 6.35
    cat_w = duyf_hull_w(cat_y, 0.96)
    add_box("CatheadPort", (-(cat_w + 0.08), cat_y, 2.86), (0.95, 0.20, 0.20), mats["oak_dark"], rot=(0.0, 0.0, -0.18))
    add_box("CatheadStbd", ((cat_w + 0.08), cat_y, 2.86), (0.95, 0.20, 0.20), mats["oak_dark"], rot=(0.0, 0.0, 0.18))

    # Helper for authentic open-rimmed 17th-century Dutch fighting top (trestletrees + slender crow's-nest rim)
    def build_dutch_top(prefix, y_pos, z_pos, radius):
        # Cross-trees
        add_box(f"{prefix}CrossTreeA", (0, y_pos - 0.18, z_pos - 0.08), (radius * 1.85, 0.12, 0.10), mats["oak_dark"])
        add_box(f"{prefix}CrossTreeB", (0, y_pos + 0.18, z_pos - 0.08), (radius * 1.85, 0.12, 0.10), mats["oak_dark"])
        # Slender round top platform + thin rim
        make_smooth_spar(f"{prefix}TopFloor", (0, y_pos, z_pos), (0, y_pos, z_pos + 0.08), radius * 0.92, radius * 0.95, mats["oak_dark"], segments=18)
        bpy.ops.mesh.primitive_torus_add(
            major_radius=radius * 0.98, minor_radius=0.055, major_segments=20, minor_segments=8,
            location=(0, y_pos, z_pos + 0.22),
        )
        rim = bpy.context.active_object
        rim.name = f"{prefix}TopRim"
        rim.data.materials.append(mats["oak_dark"])
        smooth_obj(rim)

    # 1. Foremast (y = +4.65)
    make_smooth_spar("ForeLowerMast", (0, 4.65, 1.55), (0, 4.70, 11.15), 0.22, 0.145, mats["spruce"], segments=16)
    build_dutch_top("Fore", 4.70, 10.45, 0.86)
    make_smooth_spar("ForeTopMast", (0, 4.76, 10.35), (0, 4.76, 16.90), 0.125, 0.062, mats["spruce"], segments=14)
    make_smooth_spar("ForeMastFlagstaff", (0, 4.76, 16.90), (0, 4.76, 18.45), 0.042, 0.024, mats["spruce"], segments=10)

    # 2. Mainmast (y = -0.15)
    make_smooth_spar("MainLowerMast", (0, -0.15, 1.55), (0, -0.22, 13.00), 0.26, 0.17, mats["spruce"], segments=18)
    build_dutch_top("Main", -0.22, 12.18, 1.04)
    make_smooth_spar("MainTopMast", (0, -0.16, 12.08), (0, -0.22, 20.00), 0.145, 0.072, mats["spruce"], segments=14)
    make_smooth_spar("MainMastFlagstaff", (0, -0.22, 20.00), (0, -0.22, 21.85), 0.048, 0.026, mats["spruce"], segments=10)

    # 3. Mizzenmast (y = -5.75, stepped on quarterdeck/poop)
    make_smooth_spar("MizzenMast", (0, -5.75, 2.45), (0, -6.00, 14.30), 0.16, 0.070, mats["spruce"], segments=14)

    # Standing rigging: dense lower shrouds + ratlines AND topmast shrouds + ratlines + backstays!
    def add_shroud_bank(prefix, mast_y, hounds_z, top_z, chain_ys, chain_x, chain_z, n_rat, top_rad=0.92):
        for side in (-1, 1):
            for idx, cy in enumerate(chain_ys):
                th.make_spar(
                    f"{prefix}Shroud_{side}_{idx}",
                    (side * chain_x, cy, chain_z),
                    (side * 0.16, mast_y - idx * 0.05, hounds_z),
                    0.015, 0.013, mats["rigging"], segments=5,
                )
            for r in range(n_rat):
                fr = 0.06 + 0.86 * (r / max(1, n_rat - 1))
                p0 = (
                    side * (chain_x * (1 - fr) + 0.16 * fr),
                    chain_ys[0] * (1 - fr) + mast_y * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                p1 = (
                    side * (chain_x * (1 - fr) + 0.16 * fr),
                    chain_ys[-1] * (1 - fr) + (mast_y - (len(chain_ys) - 1) * 0.05) * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                th.make_spar(f"{prefix}Rat_{side}_{r}", p0, p1, 0.008, 0.008, mats["rope"], segments=4)

            if top_z > hounds_z + 1.0:
                # Twin topmast shrouds + topmast ratlines (distinctive in Photos 2 & 3!)
                top_ys = (mast_y + 0.15, mast_y - 0.25, mast_y - 0.65)
                for tidx, ty in enumerate(top_ys):
                    th.make_spar(
                        f"{prefix}TopShroud_{side}_{tidx}",
                        (side * top_rad, ty, hounds_z + 0.20),
                        (side * 0.08, mast_y - tidx * 0.04, top_z),
                        0.011, 0.010, mats["rigging"], segments=5,
                    )
                for r in range(10):
                    fr = 0.08 + 0.82 * (r / 9.0)
                    q0 = (
                        side * (top_rad * (1 - fr) + 0.08 * fr),
                        top_ys[0] * (1 - fr) + mast_y * fr,
                        (hounds_z + 0.20) * (1 - fr) + top_z * fr,
                    )
                    q1 = (
                        side * (top_rad * (1 - fr) + 0.08 * fr),
                        top_ys[-1] * (1 - fr) + (mast_y - 0.08) * fr,
                        (hounds_z + 0.20) * (1 - fr) + top_z * fr,
                    )
                    th.make_spar(f"{prefix}TopRat_{side}_{r}", q0, q1, 0.006, 0.006, mats["rope"], segments=4)
                # Backstay running from topmast head aft to chainwale
                th.make_spar(
                    f"{prefix}Backstay_{side}",
                    (side * chain_x, chain_ys[-1] - 0.35, chain_z),
                    (side * 0.09, mast_y, top_z),
                    0.012, 0.011, mats["rigging"], segments=5,
                )

    fore_sx = duyf_hull_w(4.45, 0.78) + 0.30
    main_sx = duyf_hull_w(-0.45, 0.78) + 0.34
    miz_sx = duyf_hull_w(-5.95, 0.74) + 0.28
    add_shroud_bank("Fore", 4.68, 10.45, 16.35, [5.05, 4.65, 4.25, 3.85], fore_sx, 2.26, 17, top_rad=0.84)
    add_shroud_bank("Main", -0.20, 12.18, 19.35, [0.45, 0.00, -0.45, -0.90, -1.35], main_sx, 2.26, 19, top_rad=1.00)
    add_shroud_bank("Mizzen", -5.92, 11.50, 11.50, [-5.55, -5.95, -6.35], miz_sx, 3.14, 11)

    # Heavy forestays, mainstays, topstays & mizzen stay
    th.make_spar("ForeStay", (0, 10.95, 5.00), (0, 4.70, 10.55), 0.026, 0.023, mats["rigging"], segments=6)
    th.make_spar("ForeTopStay", (0, 14.05, 6.90), (0, 4.76, 16.45), 0.016, 0.014, mats["rigging"], segments=5)
    th.make_spar("MainStay", (0, 4.65, 3.12), (0, -0.22, 12.28), 0.030, 0.026, mats["rigging"], segments=6)
    th.make_spar("MainTopStay", (0, 4.70, 10.65), (0, -0.22, 19.40), 0.016, 0.015, mats["rigging"], segments=5)
    th.make_spar("MizzenStay", (0, -0.15, 2.85), (0, -5.92, 11.60), 0.016, 0.015, mats["rigging"], segments=5)

    # 6 Articulated Smooth Yard Pivots — proportioned for true 17th-century trapezoidal topsails & wide courses!
    def make_yard_pivot(name, loc, half_span, r_mid, r_tip, tilt_x=0.0):
        piv = bpy.data.objects.new(name, None)
        piv.location = loc
        bpy.context.collection.objects.link(piv)
        if abs(tilt_x) < 1e-4:
            y_l = make_smooth_spar(f"{name}_SparL", (0.0, 0.0, 0.0), (-half_span, 0.0, 0.0), r_mid, r_tip, mats["spruce"], segments=12)
            y_r = make_smooth_spar(f"{name}_SparR", (0.0, 0.0, 0.0), (half_span, 0.0, 0.0), r_mid, r_tip, mats["spruce"], segments=12)
            y_l.parent = piv
            y_r.parent = piv
        else:
            dy_fwd = math.cos(tilt_x) * (half_span * 0.72)
            dz_fwd = -math.sin(tilt_x) * (half_span * 0.72)
            dy_aft = -math.cos(tilt_x) * (half_span * 1.28)
            dz_aft = math.sin(tilt_x) * (half_span * 1.28)
            ant = make_smooth_spar(f"{name}_Antenna", (0.0, dy_fwd, dz_fwd), (0.0, dy_aft, dz_aft), r_mid, r_tip, mats["spruce"], segments=12)
            ant.parent = piv
        return piv

    # Wide lower yards slung RIGHT under the tops (matching real Duyfken photos!), narrower upper yards for trapezoidal topsails!
    make_yard_pivot("DuyfForeLowerYardPivot", (0.0, 4.92, 9.65), 4.45, 0.11, 0.055)
    make_yard_pivot("DuyfForeUpperYardPivot", (0.0, 4.95, 11.25), 2.45, 0.082, 0.042)
    make_yard_pivot("DuyfMainLowerYardPivot", (0.0, 0.15, 11.35), 5.35, 0.13, 0.065)
    make_yard_pivot("DuyfMainUpperYardPivot", (0.0, 0.12, 12.95), 2.95, 0.092, 0.048)
    make_yard_pivot("DuyfSpritYardPivot", (0.0, 12.15, 5.15), 3.05, 0.082, 0.042)
    make_yard_pivot("DuyfMizzenYardPivot", (0.0, -5.92, 9.65), 4.55, 0.09, 0.042, tilt_x=math.radians(46.0))


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_duyfken_materials()
    build_duyfken_hull(mats)
    build_duyfken_rigging(mats)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported Duyfken 1606 to {OUT_GLB} ({os.path.getsize(OUT_GLB)} bytes)")


if __name__ == "__main__":
    main()
