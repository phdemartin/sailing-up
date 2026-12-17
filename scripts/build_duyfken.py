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
    mats["lantern_glow"] = th.make_mat("DuyfLanternGlow", (1.0, 0.86, 0.48, 1.0), roughness=0.18, metallic=0.05)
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
        return 1.46 + (MAX_HB - 1.46) * (math.sin(u * math.pi * 0.5) ** 0.85)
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
    # Smooth, continuous Dutch tumblehome (no sudden kink!)
    v = (u - 0.52) / 0.48
    tumble = 0.44 * (1.0 - 0.58 * smoothstep(0.18, 0.85, t))
    return max(0.45, hb * (1.0 - tumble * (v ** 1.18)))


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


def add_stern_plaque(name, y_pos, z_center, width, height, mat):
    """Creates a clean upright planar plaque facing -Y (aft) with exact upright 0..1 UVs."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    v0 = bm.verts.new((-hw, y_pos, z_center - hh))
    v1 = bm.verts.new((hw, y_pos, z_center - hh))
    v2 = bm.verts.new((hw, y_pos, z_center + hh))
    v3 = bm.verts.new((-hw, y_pos, z_center + hh))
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
            r = [
                bm.verts.new((x_in, y, z - hz)),
                bm.verts.new((x_out, y, z - hz)),
                bm.verts.new((x_out, y, z + hz)),
                bm.verts.new((x_in, y, z + hz)),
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
            p_row.append(bm.verts.new((-w, y, z)))
            s_row.append(bm.verts.new((w, y, z)))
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
        sc_p_bot.append(bm_sc.verts.new((-w_bot, yy, z_bot)))
        sc_p_top.append(bm_sc.verts.new((-w_top, yy, z_top)))
        sc_s_bot.append(bm_sc.verts.new((w_bot, yy, z_bot)))
        sc_s_top.append(bm_sc.verts.new((w_top, yy, z_top)))
        # Inner red lining of the stern castle bulwark
        sc_pin_bot.append(bm_sc.verts.new((-(w_bot - 0.14), yy, z_bot)))
        sc_pin_top.append(bm_sc.verts.new((-(w_top - 0.14), yy, z_top)))
        sc_sin_bot.append(bm_sc.verts.new(((w_bot - 0.14), yy, z_bot)))
        sc_sin_top.append(bm_sc.verts.new(((w_top - 0.14), yy, z_top)))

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
                row.append(bm_in.verts.new((side * w, y, z)))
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

    # External timber keel, stempost & sternpost
    make_smooth_spar("MainKeel", (0, -8.35, -2.20), (0, 6.20, -2.20), 0.24, 0.24, mats["antifoul"], segments=10)
    make_smooth_spar("StemPost", (0, 6.20, -2.05), (0, 8.80, 3.68), 0.22, 0.16, mats["oak_dark"], segments=10)
    make_smooth_spar("SternPost", (0, -8.35, -2.10), (0, -8.82, 2.35), 0.22, 0.18, mats["oak_dark"], segments=10)

    # 3 SOLID UV-Mapped Planked Wooden Decks
    def build_solid_deck(name, y0, y1, z_base, sheer_slope=0.0):
        bm_d = bmesh.new()
        uv_d = bm_d.loops.layers.uv.new("UVMap")
        steps = 16
        row_l, row_r = [], []
        ws, yvals = [], []
        for s in range(steps + 1):
            yy = y0 + (y1 - y0) * (s / steps)
            t = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz = duyf_sheer_z(yy)
            kz = duyf_keel_z(t)
            z = z_base + sheer_slope * (yy - y0)
            u_est = max(0.2, min(0.95, (z - kz) / max(0.5, sz - kz)))
            w = max(0.05, duyf_hull_w(yy, u_est) - 0.04)
            ws.append(w)
            yvals.append(yy)
            row_l.append(bm_d.verts.new((-w, yy, z)))
            row_r.append(bm_d.verts.new((w, yy, z)))
        for s in range(steps):
            f = bm_d.faces.new((row_l[s], row_r[s], row_r[s + 1], row_l[s + 1]))
            uv_coords = (
                (-ws[s] * 0.42, yvals[s] * 0.25),
                (ws[s] * 0.42, yvals[s] * 0.25),
                (ws[s + 1] * 0.42, yvals[s + 1] * 0.25),
                (-ws[s + 1] * 0.42, yvals[s + 1] * 0.25),
            )
            for loop, uv in zip(f.loops, uv_coords):
                loop[uv_d].uv = uv
        bmesh.ops.recalc_face_normals(bm_d, faces=bm_d.faces)
        dm = bpy.data.meshes.new(name + "Mesh")
        bm_d.to_mesh(dm)
        bm_d.free()
        do = bpy.data.objects.new(name, dm)
        do.data.materials.append(mats["deck_plank"])
        bpy.context.collection.objects.link(do)

    build_solid_deck("MainDeck", -2.2, 8.25, 1.56, sheer_slope=0.045)
    build_solid_deck("QuarterDeck", -5.6, -1.8, 2.48, sheer_slope=-0.02)
    build_solid_deck("PoopDeck", -8.78, -5.3, 3.38, sheer_slope=-0.04)

    # Quarterdeck & Poop bulkheads sized STRICTLY INSIDE the tumbled-in hull width (zero poking through planking!)
    qd_in_w = max(1.2, duyf_hull_w(-1.82, 0.85) * 2.0 - 0.36)
    add_box("QuarterdeckBulkhead", (0, -1.82, 2.02), (qd_in_w, 0.14, 0.96), mats["dutch_red"])
    add_box("QuarterdeckDoor", (0, -1.74, 2.00), (0.76, 0.05, 0.88), mats["oak_dark"])
    add_box("QuarterdeckRail", (0, -1.82, 3.06), (qd_in_w - 0.12, 0.12, 0.10), mats["oak_dark"])
    for bx in (-1.55, -1.05, -0.55, 0.55, 1.05, 1.55):
        if abs(bx) < qd_in_w * 0.46:
            make_smooth_spar(f"QDRailPost_{bx:.2f}", (bx, -1.82, 2.48), (bx, -1.82, 3.05), 0.040, 0.034, mats["dutch_ochre"], segments=10)
    for side in (-1, 1):
        for step in range(4):
            add_box(f"QDStep_{side}_{step}", (side * (qd_in_w * 0.40), -1.25 - step * 0.16, 1.74 + step * 0.20), (0.48, 0.18, 0.05), mats["oak_dark"])

    poop_in_w = max(1.0, duyf_hull_w(-5.32, 0.85) * 2.0 - 0.40)
    add_box("PoopBulkhead", (0, -5.32, 2.94), (poop_in_w, 0.14, 0.92), mats["oak_dark"])
    add_box("PoopDoor", (0, -5.24, 2.90), (0.68, 0.05, 0.84), mats["dutch_red"])
    add_box("PoopRail", (0, -5.32, 3.92), (poop_in_w - 0.14, 0.11, 0.09), mats["oak_dark"])
    for bx in (-1.05, -0.55, 0.55, 1.05):
        if abs(bx) < poop_in_w * 0.45:
            make_smooth_spar(f"PoopRailPost_{bx:.2f}", (bx, -5.32, 3.38), (bx, -5.32, 3.91), 0.038, 0.032, mats["dutch_ochre"], segments=10)

    # Deck furniture: 3D Grating Cargo Hatch, Capstan, Fore Hatch, Bell Belfry
    add_box("MainHatchCoaming", (0, 2.25, 1.82), (1.88, 2.35, 0.30), mats["oak_dark"])
    for gx in (-0.72, -0.48, -0.24, 0.0, 0.24, 0.48, 0.72):
        add_box(f"HatchBarL_{gx:.2f}", (gx, 2.25, 1.98), (0.06, 2.15, 0.05), mats["spruce"])
    for gy in (1.35, 1.65, 1.95, 2.25, 2.55, 2.85, 3.15):
        add_box(f"HatchBarT_{gy:.2f}", (0.0, gy, 1.96), (1.68, 0.06, 0.05), mats["oak_dark"])

    make_smooth_spar("CapstanDrum", (0, 0.65, 1.66), (0, 0.65, 2.48), 0.26, 0.21, mats["oak_dark"], segments=16)
    make_smooth_spar("CapstanHead", (0, 0.65, 2.48), (0, 0.65, 2.66), 0.30, 0.28, mats["oak_hull"], segments=16)
    add_box("ForeHatch", (0, 5.95, 2.02), (1.10, 1.10, 0.24), mats["oak_dark"])
    add_box("BelfryPostL", (-0.42, 4.05, 2.28), (0.10, 0.10, 1.10), mats["oak_dark"])
    add_box("BelfryPostR", (0.42, 4.05, 2.28), (0.10, 0.10, 1.10), mats["oak_dark"])
    add_box("BelfryRoof", (0, 4.05, 2.88), (1.05, 0.45, 0.14), mats["dutch_red"])
    make_smooth_spar("ShipsBell", (0, 4.05, 2.56), (0, 4.05, 2.78), 0.12, 0.05, mats["brass"], segments=12)

    # HELM STATION ON QUARTERDECK: Compass Binnacle + Spoked Ship's Wheel!
    add_box("BinnacleCabinet", (0.0, -3.15, 2.98), (0.62, 0.44, 0.96), mats["oak_dark"])
    add_box("BinnacleCap", (0.0, -3.15, 3.48), (0.70, 0.50, 0.08), mats["dutch_ochre"])
    make_smooth_spar("CompassBowl", (0.0, -3.18, 3.50), (0.0, -3.18, 3.64), 0.22, 0.22, mats["brass"], segments=16)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.19, depth=0.02, location=(0.0, -3.18, 3.65))
    comp_card = bpy.context.active_object
    comp_card.name = "CompassRoseDial"
    comp_card.data.materials.append(mats["compass_card"])
    add_box("BinnacleHoodArch", (0.0, -2.98, 3.74), (0.44, 0.06, 0.24), mats["brass"])

    add_box("WheelStandFwd", (0.0, -3.72, 2.98), (0.20, 0.14, 1.00), mats["oak_dark"])
    add_box("WheelStandAft", (0.0, -4.18, 2.98), (0.20, 0.14, 1.00), mats["oak_dark"])
    make_smooth_spar("WheelRopeDrum", (0.0, -3.72, 3.36), (0.0, -4.18, 3.36), 0.13, 0.13, mats["rope"], segments=16)

    wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
    wheel_piv.location = (0.0, -4.24, 3.36)
    bpy.context.collection.objects.link(wheel_piv)

    hub = make_smooth_spar("WheelHub", (0.0, -0.08, 0.0), (0.0, 0.08, 0.0), 0.11, 0.11, mats["brass"], segments=16)
    hub.parent = wheel_piv

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.52, minor_radius=0.042, major_segments=24, minor_segments=10,
        location=(0.0, 0.0, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
    )
    wheel_rim = bpy.context.active_object
    wheel_rim.name = "WheelRim"
    wheel_rim.data.materials.append(mats["oak_dark"])
    smooth_obj(wheel_rim)
    wheel_rim.parent = wheel_piv

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.47, minor_radius=0.016, major_segments=24, minor_segments=8,
        location=(0.0, 0.0, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
    )
    wheel_brass_ring = bpy.context.active_object
    wheel_brass_ring.name = "WheelBrassRing"
    wheel_brass_ring.data.materials.append(mats["brass"])
    smooth_obj(wheel_brass_ring)
    wheel_brass_ring.parent = wheel_piv

    for s_idx in range(8):
        ang = s_idx * (math.pi * 2.0 / 8.0)
        sx, sz = math.sin(ang), math.cos(ang)
        spoke = make_smooth_spar(
            f"WheelSpoke_{s_idx}",
            (sx * 0.09, 0.0, sz * 0.09), (sx * 0.68, 0.0, sz * 0.68),
            0.024, 0.019, mats["spruce"], segments=10,
        )
        spoke.parent = wheel_piv
        if s_idx == 0:
            king = make_smooth_spar(
                "WheelKingSpokeCap", (0.0, 0.0, 0.56), (0.0, 0.0, 0.70),
                0.028, 0.024, mats["brass"], segments=12,
            )
            king.parent = wheel_piv

    # Exact Photo 1 pointed Dutch stern transom (spiegel) with upright planar plaques!
    add_box("TransomCrown", (0, -8.83, 4.94), (1.36, 0.14, 0.18), mats["dutch_ochre"])
    add_box("TransomArchBacking", (0, -8.83, 5.14), (0.90, 0.10, 0.36), mats["dutch_ochre"])
    add_stern_plaque("TransomDovePlaque", -8.89, 5.14, 0.84, 0.32, mats["dove_arch"])
    add_box("TransomPeakRim", (0, -8.83, 5.36), (0.66, 0.14, 0.10), mats["dutch_ochre"])

    # ONLY TWO recessed vertical stern cabin windows (Photo 1!)
    for wx in (-0.23, 0.23):
        add_box(f"SternPortFrame_{wx:.2f}", (wx, -8.84, 4.46), (0.32, 0.06, 0.54), mats["oak_dark"])
        add_box(f"SternPortGlass_{wx:.2f}", (wx, -8.86, 4.46), (0.24, 0.04, 0.44), mats["cabin_glass"])

    # Upright painted heraldic shield escutcheon directly below the two windows (Photo 1 & 4!)
    add_box("TransomEscutcheonBack", (0, -8.84, 3.68), (0.64, 0.05, 0.72), mats["dutch_ochre"])
    add_stern_plaque("TransomEscutcheonPlate", -8.88, 3.68, 0.60, 0.68, mats["escutcheon"])

    # Brass stern lantern solidly mounted on top of the pointed taffrail crown
    make_smooth_spar("SternLanternPost", (0, -8.80, 5.38), (0, -9.02, 5.72), 0.042, 0.036, mats["iron"], segments=10)
    make_smooth_spar("SternLanternBase", (0, -9.02, 5.68), (0, -9.02, 5.82), 0.16, 0.20, mats["brass"], segments=12)
    make_smooth_spar("SternLanternGlass", (0, -9.02, 5.82), (0, -9.02, 6.24), 0.19, 0.23, mats["lantern_glow"], segments=12)
    make_smooth_spar("SternLanternCap", (0, -9.02, 6.24), (0, -9.02, 6.52), 0.24, 0.04, mats["brass"], segments=12)

    # Stern Ensign Staff mounted cleanly ON TOP of the pointed taffrail (flies the yellow Dutch Lion flag!)
    make_smooth_spar("SternEnsignStaff", (0.22, -8.76, 5.15), (0.32, -10.65, 7.65), 0.044, 0.025, mats["spruce"], segments=10)

    # Only 2 small bronze cannons per side down in the low waist oak planking (ZERO cannons in the white aft frieze — Photo 1 & 4!)
    for side in (-1, 1):
        for idx, gy in enumerate((1.5, 3.9)):
            t_g = max(0.0, min(1.0, (gy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz_g = duyf_sheer_z(gy)
            kz_g = duyf_keel_z(t_g)
            gz = 1.66 + 0.06 * idx
            u_g = max(0.3, min(0.9, (gz - kz_g) / max(0.5, sz_g - kz_g)))
            hb_g = duyf_hull_w(gy, u_g)
            add_box(f"Gunport_{side}_{idx}", (side * (hb_g + 0.02), gy, gz), (0.14, 0.52, 0.44), mats["dutch_red"])
            add_box(
                f"GunportLid_{side}_{idx}",
                (side * (hb_g + 0.11), gy, gz + 0.30),
                (0.06, 0.54, 0.40),
                mats["dutch_red"],
                rot=(0, side * 0.48, 0),
            )
            make_smooth_spar(
                f"Cannon_{side}_{idx}",
                (side * (hb_g - 0.32), gy, gz - 0.03),
                (side * (hb_g + 0.44), gy, gz - 0.01),
                0.080, 0.052, mats["brass"], segments=12,
            )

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
    th.make_spar("MainStay", (0, 4.65, 2.45), (0, -0.22, 12.28), 0.030, 0.026, mats["rigging"], segments=6)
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
