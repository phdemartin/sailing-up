"""
Generates the historically faithful 1765 Royal Navy 104-gun First-Rate Ship of the Line
"HMS Victory" (1805 Trafalgar Nelson Chequer livery) at TRUE 1:1 HISTORICAL SCALE
(public/models/victory.glb) for the Sailing Up 3D Sailing Simulator.

Architectural fidelity (from Longridge Body Plan 5 & Portsmouth photos):
  - Length of gundeck / hull: 56.7 m (y in [-28.8 stern counter, +28.2 bluff bow])
  - Overall length (LOA incl. bowsprit & jibboom): 69.3 m
  - Extreme beam: 15.80 m (51 ft 10 in) at lower gundeck with bold 3-decker tumblehome!
  - Horizontal Nelson Chequer bands (3 yellow-ochre gun decks) running strictly parallel
    to the waterline / gentle sheer all the way into the bluff rounded bow (NO upward prow hook!).
  - Iconic sweeping curved Bow "Corbeille" (beakhead basket): 3 parallel curved ochre
    headrails, vertical beakhead timbers, bow netting, curved forecastle bulkhead & Royal Arms figurehead.
  - Iconic TRAPEZOIDAL, AFT-RAKED 3-tier gilded Stern Castle: wide at the 'VICTORY' counter
    (~11.0 m), tapering inward to an arched gilded taffrail (~7.4 m) with cambered gallery
    balconies, angled golden scroll side-boards, quarter galleries & 3 gilded stern lanterns!

Coordinate convention:
  Blender: +Y = bow, -Y = stern, +Z = up, X = port(-)/stbd(+)
  Three.js glTF export: three_x = bx, three_y = bz, three_z = -by
"""

import math
import os
import random
import sys
import bpy
import bmesh

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_GLB = os.path.join(PROJECT_ROOT, "public", "models", "victory.glb")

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
    seed: int = 1805,
):
    rng = random.Random(seed)
    img = bpy.data.images.new(name=name, width=width, height=height, alpha=True)
    px = [0.0] * (width * height * 4)
    plank_shades = [1.0 + rng.uniform(-0.10, 0.10) for _ in range(n_planks + 1)]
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
                0.04 * math.sin(across * 0.35 + math.sin(along * 0.04 + plank_i * 1.7) * 2.2)
                + 0.02 * math.sin(along * 0.025 + plank_i * 3.1)
            )
            shade = plank_shades[plank_i] + grain
            if is_seam:
                r, g, b = seam_rgb
            else:
                r = max(0.0, min(1.0, base_rgb[0] * shade))
                g = max(0.0, min(1.0, base_rgb[1] * shade))
                b = max(0.0, min(1.0, base_rgb[2] * shade))

            idx = (y * width + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0

    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_compass_image():
    size = 256
    img = bpy.data.images.new(name="VicCompassTex", width=size, height=size, alpha=True)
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
                r, g, b = (0.16, 0.12, 0.07)
            elif d > 0.90:
                r, g, b = (0.76, 0.58, 0.20)
            else:
                r, g, b = (0.94, 0.89, 0.76)
                if abs(math.sin(ang * 8.0)) < 0.08 and d > 0.20:
                    r, g, b = (0.18, 0.16, 0.14)
                if abs(math.sin(ang * 2.0)) < 0.10 and d > 0.12:
                    r, g, b = (0.74, 0.14, 0.12) if dy > 0 and abs(dx) < 0.18 else (0.12, 0.12, 0.15)
                if d < 0.12:
                    r, g, b = (0.82, 0.64, 0.22)
            idx = (y * size + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_victory_window_image():
    """Generates warm Georgian gilded-mullion stern gallery window (matching Portsmouth Photo 3!)."""
    w, h = 128, 160
    img = bpy.data.images.new(name="VicWinTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        for x in range(w):
            is_outer = x < 9 or x >= w - 9 or y < 9 or y >= h - 9
            is_vbar = any(abs(x - bx) < 4 for bx in (w // 3, (2 * w) // 3))
            is_hbar = any(abs(y - by) < 4 for by in (h // 4, h // 2, (3 * h) // 4))
            if is_outer:
                r, g, b = (0.88, 0.68, 0.22)
            elif is_vbar or is_hbar:
                r, g, b = (0.90, 0.80, 0.56)
            else:
                grad = 0.72 + 0.28 * (y / h)
                r, g, b = (0.16 * grad, 0.19 * grad, 0.22 * grad)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_victory_nameplate_image():
    """Generates crisp gilded gold-on-black 'VICTORY' stern nameplate."""
    w, h = 512, 96
    img = bpy.data.images.new(name="VicNameTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    glyphs = {
        "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
        "I": ["111", "010", "010", "010", "010", "010", "111"],
        "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
        "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
        "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
        "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
        "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    }
    text = "VICTORY"
    scale_x, scale_y = 9, 8
    mask = [[False] * w for _ in range(h)]
    total_w = sum((len(glyphs[ch][0]) + 2) * scale_x for ch in text) - 2 * scale_x
    cur_x = (w - total_w) // 2
    y0 = (h - 7 * scale_y) // 2
    for ch in text:
        g_rows = glyphs[ch]
        gw = len(g_rows[0])
        for ry, row in enumerate(g_rows):
            for rx, bit in enumerate(row):
                if bit == "1":
                    for dy in range(scale_y):
                        for dx in range(scale_x):
                            py = h - 1 - (y0 + ry * scale_y + dy)
                            px_i = cur_x + rx * scale_x + dx
                            if 0 <= py < h and 0 <= px_i < w:
                                mask[py][px_i] = True
        cur_x += (gw + 2) * scale_x

    for y in range(h):
        for x in range(w):
            in_border = y < 6 or y >= h - 6
            if in_border:
                r, g, b = (0.86, 0.65, 0.18)
            elif mask[y][x]:
                r, g, b = (0.94, 0.76, 0.24)
            else:
                r, g, b = (0.07, 0.07, 0.075)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_victory_materials():
    black_planks = make_plank_image(
        "VicBlackPlanksTex", 512, 512,
        base_rgb=(0.075, 0.072, 0.070), seam_rgb=(0.020, 0.019, 0.018),
        n_planks=18, horizontal=True, seed=1805,
    )
    ochre_planks = make_plank_image(
        "VicOchrePlanksTex", 512, 256,
        base_rgb=(0.95, 0.76, 0.38), seam_rgb=(0.56, 0.42, 0.18),
        n_planks=8, horizontal=True, seed=1806,
    )
    deck_planks = make_plank_image(
        "VicDeckPlanksTex", 512, 512,
        base_rgb=(0.60, 0.50, 0.36), seam_rgb=(0.12, 0.09, 0.06),
        n_planks=28, horizontal=False, seed=1807,
    )
    mast_ochre_img = make_plank_image(
        "VicMastOchreTex", 256, 256,
        base_rgb=(0.88, 0.68, 0.30), seam_rgb=(0.48, 0.34, 0.14),
        n_planks=6, horizontal=False, seed=1808,
    )
    compass_img = make_compass_image()
    win_img = make_victory_window_image()
    name_img = make_victory_nameplate_image()

    # Procedural Royal Coat-of-Arms Figurehead texture (red/blue quartered shield + gold crown!)
    fh_w, fh_h = 128, 160
    fh_img = bpy.data.images.new(name="VicFigureheadTex", width=fh_w, height=fh_h, alpha=True)
    fh_px = [0.0] * (fh_w * fh_h * 4)
    for y in range(fh_h):
        ny = (y / fh_h) * 2.0 - 1.0  # -1 bottom .. +1 top
        for x in range(fh_w):
            nx = (x / fh_w) * 2.0 - 1.0
            r, g, b = (0.86, 0.68, 0.24)  # Gilded scroll backing
            d_sh = math.hypot(nx * 1.45, (ny + 0.05) * 1.25)
            if d_sh < 0.72:
                # Quartered British Royal Arms (crimson & royal blue with gold charges)
                if (nx < 0 and ny > -0.05) or (nx >= 0 and ny <= -0.05):
                    r, g, b = (0.72, 0.12, 0.12)  # Royal crimson
                else:
                    r, g, b = (0.10, 0.22, 0.54)  # Royal blue
                if abs(nx) < 0.08 or abs(ny + 0.05) < 0.07:
                    r, g, b = (0.94, 0.78, 0.28)  # Gold cross divider
            elif d_sh < 0.86:
                r, g, b = (0.92, 0.76, 0.26)  # Gilded garter rim
            # Crimson & gold Royal Crown atop the shield
            if ny > 0.52 and abs(nx) < 0.44:
                r, g, b = (0.76, 0.12, 0.12) if ny < 0.74 else (0.94, 0.78, 0.26)
            idx = (y * fh_w + x) * 4
            fh_px[idx], fh_px[idx + 1], fh_px[idx + 2], fh_px[idx + 3] = r, g, b, 1.0
    fh_img.pixels.foreach_set(fh_px)
    fh_img.pack()

    mats = {}
    mats["hull_black"] = th.make_mat("VicHullBlack", (0.068, 0.066, 0.066, 1.0), roughness=0.58, image=black_planks)
    mats["ochre_band"] = th.make_mat("VicOchreBand", (0.95, 0.76, 0.38, 1.0), roughness=0.45, image=ochre_planks)
    mats["ochre_trim"] = th.make_mat("VicOchreTrim", (0.94, 0.75, 0.36, 1.0), roughness=0.44)
    mats["copper_bottom"] = th.make_mat("VicCopperBottom", (0.28, 0.22, 0.15, 1.0), roughness=0.54, metallic=0.35)
    mats["gold_leaf"] = th.make_mat("VicGoldLeaf", (0.92, 0.74, 0.24, 1.0), roughness=0.28, metallic=0.76)
    mats["figurehead_arms"] = th.make_mat("VicFigureheadArms", (0.95, 0.95, 0.95, 1.0), roughness=0.38, image=fh_img)
    # Procedural Georgian balustrade texture (turned buff-ochre balusters on dark shadow recesses!)
    bal_w, bal_h = 256, 64
    bal_img = bpy.data.images.new(name="VicBalustradeTex", width=bal_w, height=bal_h, alpha=True)
    bal_px = [0.0] * (bal_w * bal_h * 4)
    for y in range(bal_h):
        ny = y / bal_h
        for x in range(bal_w):
            # Top & bottom horizontal molded ochre rails + 18 turned vertical balusters
            is_rail = ny < 0.20 or ny > 0.80
            cell = (x / bal_w) * 18.0
            local_x = abs((cell - int(cell)) - 0.5) * 2.0  # 0 at baluster center .. 1 at gap
            # Turned baluster belly profile
            bal_half_w = 0.42 + 0.16 * math.sin((ny - 0.20) / 0.60 * math.pi)
            if is_rail:
                r, g, b = (0.92, 0.74, 0.36)
            elif local_x < bal_half_w:
                shade = 0.78 + 0.22 * (1.0 - local_x / max(0.05, bal_half_w))
                r, g, b = (0.92 * shade, 0.72 * shade, 0.34 * shade)
            else:
                r, g, b = (0.12, 0.09, 0.06)  # Deep shadow behind balusters
            idx = (y * bal_w + x) * 4
            bal_px[idx], bal_px[idx + 1], bal_px[idx + 2], bal_px[idx + 3] = r, g, b, 1.0
    bal_img.pixels.foreach_set(bal_px)
    bal_img.pack()
    mats["balustrade"] = th.make_mat("VicBalustrade", (0.95, 0.95, 0.95, 1.0), roughness=0.42, image=bal_img)
    mats["mullion_win"] = th.make_mat("VicMullionWin", (0.95, 0.95, 0.95, 1.0), roughness=0.26, image=win_img)
    mats["nameplate"] = th.make_mat("VicNameplate", (0.95, 0.95, 0.95, 1.0), roughness=0.38, image=name_img)
    mats["bulwark_red"] = th.make_mat("VicBulwarkRed", (0.56, 0.09, 0.065, 1.0), roughness=0.56)
    mats["royal_blue"] = th.make_mat("VicRoyalBlue", (0.22, 0.40, 0.66, 1.0), roughness=0.44)
    mats["oak_dark"] = th.make_mat("VicOakDark", (0.14, 0.09, 0.05, 1.0), roughness=0.68)
    mats["deck_plank"] = th.make_mat("VicDeckPlank", (0.60, 0.50, 0.36, 1.0), roughness=0.70, image=deck_planks)
    mats["mast_ochre"] = th.make_mat("VicMastOchre", (0.88, 0.68, 0.30, 1.0), roughness=0.42, image=mast_ochre_img)
    mats["spruce"] = th.make_mat("VicSpruce", (0.58, 0.40, 0.19, 1.0), roughness=0.46)
    mats["black_spar"] = th.make_mat("VicBlackSpar", (0.065, 0.065, 0.070, 1.0), roughness=0.52)
    mats["rigging"] = th.make_mat("VicRigging", (0.060, 0.056, 0.052, 1.0), roughness=0.80)
    mats["rope"] = th.make_mat("VicRope", (0.52, 0.42, 0.27, 1.0), roughness=0.88)
    mats["iron"] = th.make_mat("VicIron", (0.10, 0.11, 0.12, 1.0), roughness=0.40, metallic=0.86)
    mats["brass"] = th.make_mat("VicBrass", (0.84, 0.66, 0.24, 1.0), roughness=0.24, metallic=0.88)
    mats["lantern_glow"] = th.make_mat("VicLanternGlow", (1.0, 0.88, 0.52, 1.0), roughness=0.16, metallic=0.05)
    mats["boat_white"] = th.make_mat("VicBoatWhite", (0.90, 0.88, 0.82, 1.0), roughness=0.55)
    mats["compass_card"] = th.make_mat("VicCompassCard", (0.93, 0.88, 0.76, 1.0), roughness=0.30, image=compass_img)
    return mats


# =========================================================================
# TRUE 1:1 HMS VICTORY HULL ENVELOPE
# Gundeck length: 56.7 m -> y in [-28.4 (stern), +28.3 (bluff bow)] = 56.7 m!
# Extreme beam: 15.80 m -> MAX_HB = 7.90 m at waterline / lower gundeck!
# =========================================================================
Y_STERN = -28.4
Y_BOW = 28.3
MAX_HB = 7.90


def vic_half_beam(y: float) -> float:
    """
    Full, bluff 18th-century First-Rate beam envelope (15.80 m extreme beam):
    - Wide counter aft (half-beam ~5.55 m at lower gallery)
    - Long, powerful parallel midships
    - Bluff, rounded bow (full cheeks entering the corbeille beakhead!)
    """
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    if t < 0.50:
        u = t / 0.50
        return 5.55 + (MAX_HB - 5.55) * (math.sin(u * math.pi * 0.5) ** 0.68)
    u = (t - 0.50) / 0.50
    return MAX_HB * max(0.0, (1.0 - u ** 2.65) ** 0.48)


def vic_deck_sheer(y: float) -> float:
    """
    Very subtle, authentic Royal Navy gun-deck sheer:
    Almost dead horizontal across waist & bow (+0.35 m gentle rise at bow, +0.95 m aft)!
    Used so all 3 Nelson Chequer gun-deck stripes stay HORIZONTAL right into the bow!
    """
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    aft_sheer = 0.95 * ((max(0.0, 0.55 - t) / 0.55) ** 1.8)
    fwd_sheer = 0.32 * ((max(0.0, t - 0.60) / 0.40) ** 1.8)
    return aft_sheer + fwd_sheer


def vic_sheer_z(y: float) -> float:
    """
    Upper bulwark silhouette (Photo 1 Blueprint):
    - Flat, level waist (~8.35 m) & forecastle (~8.85 m, NO steep swoop up at the prow!)
    - Stepped/swept rise aft over the Quarterdeck & Poop Deck up to ~11.85 m at the taffrail!
    """
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    poop_rise = 2.55 * smoothstep(0.32, 0.0, t)
    qd_rise = 0.95 * smoothstep(0.54, 0.24, t)
    fc_rise = 0.52 * smoothstep(0.72, 0.92, t)
    return 8.35 + poop_rise + qd_rise + fc_rise


def vic_keel_z(t: float) -> float:
    """Deep 7.6 m First-Rate draught with rounded forefoot rising smoothly to the stem."""
    if t < 0.06:
        return -7.30 + 1.40 * ((0.06 - t) / 0.06) ** 1.5
    if t > 0.84:
        return -7.30 + 8.10 * ((t - 0.84) / 0.16) ** 1.65
    return -7.30 - 0.18 * math.sin(((t - 0.06) / 0.78) * math.pi)


def vic_stern_rake_y(z: float) -> float:
    """
    Authentic dramatic aft-raked First-Rate stern (Portsmouth Stern Photos!):
    Below the counter (z < 4.5 m), the lower counter curves forward down to the rudder.
    Above the counter (z = 4.5 .. 13.0 m), the 3-tier stern castle rakes boldly AFT
    by ~3.5 m (from y = -28.4 to y = -31.9 at the arched taffrail crown)!
    """
    if z <= 4.3:
        return Y_STERN + (4.3 - max(-2.0, z)) * 0.24
    frac = max(0.0, min(1.3, (z - 4.3) / 7.8))
    return Y_STERN - 3.35 * frac


def vic_hull_w_at_z(y: float, z: float) -> float:
    """
    Width of hull at longitudinal y and ABSOLUTE height z (Longridge Body Plan 5):
    - Wide rounded bilges reaching full beam (15.80 m) at waterline/lower gundeck (z ~ 1.0..2.2 m)
    - Dramatic 18th-century First-Rate TRAPEZOIDAL TUMBLEHOME narrowing smoothly upward!
      At the stern (t=0): wide counter (~5.55 m half-beam = 11.1 m full) tapering to
      ~3.65 m half-beam (~7.3 m full) at the poop taffrail!
    """
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    kz = vic_keel_z(t)
    sz = vic_sheer_z(y)
    hb = vic_half_beam(y)
    if z <= kz + 0.05:
        return 0.0
    # Below waterline / lower gundeck (z <= 1.6): rounded bilge swelling to full beam
    z_max_beam = 1.4 + vic_deck_sheer(y) * 0.4
    if z < z_max_beam:
        v = max(0.0, min(1.0, (z - kz) / max(0.5, z_max_beam - kz)))
        return hb * (0.18 + 0.82 * (math.sin(v * math.pi * 0.5) ** 0.66))
    # Above z_max_beam: authentic trapezoidal tumblehome!
    v = max(0.0, min(1.2, (z - z_max_beam) / max(1.0, sz - z_max_beam)))
    # Stronger trapezoidal taper at the stern (0.35 -> 11.1m down to 7.2m!), fuller at the bluff bow (0.16)
    tumble = 0.35 - 0.19 * smoothstep(0.08, 0.88, t)
    return max(0.65, hb * (1.0 - tumble * (v ** 1.15)))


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


def vic_stern_curve_y(x: float) -> float:
    """Graceful horizontal convex circular-arc bulge across the stern (center bows ~0.90 m further aft!)."""
    return -0.90 * max(0.0, 1.0 - (x / 5.2) ** 2)


def add_raked_stern_quad(name, x0, x1, z_bot, z_top, y_off, mat, arch_z=0.36):
    """Creates a UV-mapped quad following the stern's aft rake, horizontal circular arc & vertical arch camber."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    def arch(xx):
        return arch_z * max(0.0, 1.0 - (xx / 5.2) ** 2)

    zb0, zb1 = z_bot + arch(x0), z_bot + arch(x1)
    zt0, zt1 = z_top + arch(x0), z_top + arch(x1)
    yb0 = vic_stern_rake_y(zb0) + vic_stern_curve_y(x0) + y_off
    yb1 = vic_stern_rake_y(zb1) + vic_stern_curve_y(x1) + y_off
    yt0 = vic_stern_rake_y(zt0) + vic_stern_curve_y(x0) + y_off
    yt1 = vic_stern_rake_y(zt1) + vic_stern_curve_y(x1) + y_off

    v0 = bm.verts.new((x0, yb0, zb0))
    v1 = bm.verts.new((x1, yb1, zb1))
    v2 = bm.verts.new((x1, yt1, zt1))
    v3 = bm.verts.new((x0, yt0, zt0))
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


def add_curved_stern_strip(name, half_w_b, half_w_t, z_bot, z_top, y_off, mat, arch_z=0.36, segs=16, uv_u_rep=1.0):
    """Creates a smooth horizontally-curved circular-arc UV-mapped band across the trapezoidal stern."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    v_bot, v_top = [], []
    for i in range(segs + 1):
        frac = i / segs
        f = -1.0 + 2.0 * frac
        xb = f * half_w_b
        xt = f * half_w_t
        zb = z_bot + arch_z * max(0.0, 1.0 - (xb / 5.2) ** 2)
        zt = z_top + arch_z * max(0.0, 1.0 - (xt / 5.2) ** 2)
        yb = vic_stern_rake_y(zb) + vic_stern_curve_y(xb) + y_off
        yt = vic_stern_rake_y(zt) + vic_stern_curve_y(xt) + y_off
        v_bot.append(bm.verts.new((xb, yb, zb)))
        v_top.append(bm.verts.new((xt, yt, zt)))
    for i in range(segs):
        u0 = (i / segs) * uv_u_rep
        u1 = ((i + 1) / segs) * uv_u_rep
        face = bm.faces.new((v_bot[i], v_bot[i + 1], v_top[i + 1], v_top[i]))
        for loop, uv in zip(face.loops, ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))):
            loop[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return smooth_obj(obj)


def add_arched_stern_molding(name, z_base, half_w, thickness_y, height_z, mat, y_off=-0.16, arch_z=0.38, segs=18):
    """Creates an arched, aft-raked, circular-arc horizontal gilded molding bar across the trapezoidal stern."""
    bm = bmesh.new()
    rings = []
    for i in range(segs + 1):
        f = -1.0 + 2.0 * (i / segs)
        x = f * half_w
        z = z_base + arch_z * max(0.0, 1.0 - (x / 5.4) ** 2)
        y = vic_stern_rake_y(z) + vic_stern_curve_y(x) + y_off
        hy = thickness_y * 0.5
        hz = height_z * 0.5
        rings.append([
            bm.verts.new((x, y - hy, z - hz)),
            bm.verts.new((x, y + hy, z - hz)),
            bm.verts.new((x, y + hy, z + hz)),
            bm.verts.new((x, y - hy, z + hz)),
        ])
    for i in range(segs):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def add_horizontal_strake(name, z_rel_deck, thickness_x, height_z, mat, y_start=Y_STERN, y_end=Y_BOW - 0.4, steps=42):
    """Adds a projecting horizontal wale/molding strake at constant height above the gentle deck sheer."""
    for side_idx, side in enumerate((-1, 1)):
        bm = bmesh.new()
        rings = []
        for i in range(steps + 1):
            frac = i / steps
            y = y_start + (y_end - y_start) * frac
            z = z_rel_deck + vic_deck_sheer(y)
            # Clamp inside hull vertical range
            sz = vic_sheer_z(y)
            z = min(sz - 0.05, z)
            w = vic_hull_w_at_z(y, z)
            # Follow stern rake at very aft end
            y_eff = y if frac > 0.04 else (y + (vic_stern_rake_y(z) - Y_STERN) * (1.0 - frac / 0.04))
            x_in = side * max(0.0, w - 0.10)
            x_out = side * (w + thickness_x)
            hz = height_z * 0.5
            rings.append([
                bm.verts.new((x_in, y_eff, z - hz)),
                bm.verts.new((x_out, y_eff, z - hz)),
                bm.verts.new((x_out, y_eff, z + hz)),
                bm.verts.new((x_in, y_eff, z + hz)),
            ])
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


def add_sheer_caprail(name, thickness_x, height_z, mat, steps=44):
    """Adds oak caprail along the exact top sheer edge of the hull."""
    for side_idx, side in enumerate((-1, 1)):
        bm = bmesh.new()
        rings = []
        for i in range(steps + 1):
            frac = i / steps
            y = Y_STERN + (Y_BOW - 0.3 - Y_STERN) * frac
            z = vic_sheer_z(y)
            w = vic_hull_w_at_z(y, z)
            y_eff = y if frac > 0.05 else (y + (vic_stern_rake_y(z) - Y_STERN) * (1.0 - frac / 0.05))
            x_in = side * max(0.0, w - 0.12)
            x_out = side * (w + thickness_x)
            hz = height_z * 0.5
            rings.append([
                bm.verts.new((x_in, y_eff, z - hz)),
                bm.verts.new((x_out, y_eff, z - hz)),
                bm.verts.new((x_out, y_eff, z + hz)),
                bm.verts.new((x_in, y_eff, z + hz)),
            ])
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


def build_victory_hull(mats):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_y = 52
    # Fixed horizontal z-levels (relative to gentle deck sheer) so the 3 Nelson Chequer
    # ochre stripes are RAZOR-SHARP HORIZONTAL BANDS all the way into the bluff bow!
    # Above z_water = 0.0, the 3 gun decks sit at:
    #   Lower gundeck ochre band:  z_rel in [1.70, 3.05]
    #   Middle gundeck ochre band: z_rel in [4.00, 5.30]
    #   Upper gundeck ochre band:  z_rel in [6.25, 7.50]
    z_band_levels = [
        -7.4, -5.8, -4.0, -2.0, -0.4,  # Copper underwater hull
        0.55, 1.70,                     # Black main wale
        2.38, 3.05,                     # Lower gun-deck OCHRE band
        4.00,                           # Black middle wale
        4.65, 5.30,                     # Middle gun-deck OCHRE band
        6.25,                           # Black upper wale
        6.88, 7.50,                     # Upper gun-deck OCHRE band
        8.35, 9.40, 10.60, 11.85,       # Black upper bulwarks / quarterdeck / poop!
    ]
    n_z = len(z_band_levels) - 1

    ys = [Y_STERN + (Y_BOW - Y_STERN) * (i / n_y) for i in range(n_y + 1)]
    port_grid, stbd_grid = [], []

    for i, y in enumerate(ys):
        t = i / n_y
        sz = vic_sheer_z(y)
        kz = vic_keel_z(t)
        dsh = vic_deck_sheer(y)
        p_row, s_row = [], []
        for j, z_base in enumerate(z_band_levels):
            # Apply gentle horizontal sheer only above waterline so copper waterline stays flat
            z_raw = z_base + (dsh if z_base > 0.2 else 0.0)
            z = max(kz, min(sz, z_raw))
            # Aft-raked stern transom for i == 0 (blending smoothly into the hull over first 2 stations)
            if i == 0:
                y_eff = vic_stern_rake_y(z)
            elif i == 1:
                y_eff = y + (vic_stern_rake_y(z) - Y_STERN) * 0.45
            else:
                y_eff = y
            w = 0.0 if i == n_y else vic_hull_w_at_z(y, z)
            p_row.append(bm.verts.new((-w, y_eff, z)))
            s_row.append(bm.verts.new((w, y_eff, z)))
        port_grid.append(p_row)
        stbd_grid.append(s_row)

    bm.verts.ensure_lookup_table()
    # Material indices: 0 = hull_black, 1 = copper_bottom, 2 = ochre_band, 3 = gold_leaf
    for i in range(n_y):
        t0, t1 = i / n_y, (i + 1) / n_y
        for j in range(n_z):
            u0, u1 = j / n_z, (j + 1) / n_z
            z_mid = 0.5 * (z_band_levels[j] + z_band_levels[j + 1])
            if z_mid < 0.05:
                m_idx = 1  # Copper-sheathed underwater hull
            elif (1.70 <= z_mid <= 3.05) or (4.00 <= z_mid <= 5.30) or (6.25 <= z_mid <= 7.50):
                m_idx = 2  # Iconic HORIZONTAL 3-deck Nelson Chequer yellow-ochre bands!
            else:
                m_idx = 0  # Pitch-black tarred oak wales & bulwarks

            f1 = bm.faces.new((stbd_grid[i][j], stbd_grid[i + 1][j], stbd_grid[i + 1][j + 1], stbd_grid[i][j + 1]))
            f2 = bm.faces.new((port_grid[i][j], port_grid[i][j + 1], port_grid[i + 1][j + 1], port_grid[i + 1][j]))
            f1.material_index = m_idx
            f2.material_index = m_idx

            uv_s = ((t0 * 5.2, u0 * 2.2), (t1 * 5.2, u0 * 2.2), (t1 * 5.2, u1 * 2.2), (t0 * 5.2, u1 * 2.2))
            uv_p = ((t0 * 5.2, u0 * 2.2), (t0 * 5.2, u1 * 2.2), (t1 * 5.2, u1 * 2.2), (t1 * 5.2, u0 * 2.2))
            for loop, uv in zip(f1.loops, uv_s):
                loop[uv_layer].uv = uv
            for loop, uv in zip(f2.loops, uv_p):
                loop[uv_layer].uv = uv

    # Close aft-raked, trapezoidal black & copper stern transom at i = 0
    for j in range(n_z):
        u0, u1 = j / n_z, (j + 1) / n_z
        z_mid = 0.5 * (z_band_levels[j] + z_band_levels[j + 1])
        ft = bm.faces.new((port_grid[0][j], stbd_grid[0][j], stbd_grid[0][j + 1], port_grid[0][j + 1]))
        ft.material_index = 1 if z_mid < 0.05 else 0
        for loop, uv in zip(ft.loops, ((0.0, u0), (1.0, u0), (1.0, u1), (0.0, u1))):
            loop[uv_layer].uv = uv

    for i in range(n_y):
        fb = bm.faces.new((port_grid[i][0], port_grid[i + 1][0], stbd_grid[i + 1][0], stbd_grid[i][0]))
        fb.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("VictoryHullMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("VictoryHull", mesh)
    for m_key in ("hull_black", "copper_bottom", "ochre_band", "gold_leaf"):
        obj.data.materials.append(mats[m_key])
    bpy.context.collection.objects.link(obj)
    smooth_obj(obj)

    # Inner Royal Navy crimson-red bulwark lining
    bm_in = bmesh.new()
    for side in (-1, 1):
        in_grid = []
        for i, y in enumerate(ys):
            sz = vic_sheer_z(y)
            dsh = vic_deck_sheer(y)
            row = []
            for j in range(13, len(z_band_levels)):
                z = min(sz, z_band_levels[j] + dsh)
                y_eff = vic_stern_rake_y(z) if i == 0 else y
                w = 0.0 if i == n_y else max(0.0, vic_hull_w_at_z(y, z) - 0.40)
                row.append(bm_in.verts.new((side * w, y_eff, z)))
            in_grid.append(row)
        for i in range(n_y):
            for k in range(len(in_grid[i]) - 1):
                if side > 0:
                    bm_in.faces.new((in_grid[i][k], in_grid[i][k + 1], in_grid[i + 1][k + 1], in_grid[i + 1][k]))
                else:
                    bm_in.faces.new((in_grid[i][k], in_grid[i + 1][k], in_grid[i + 1][k + 1], in_grid[i][k + 1]))
    bmesh.ops.recalc_face_normals(bm_in, faces=bm_in.faces)
    in_mesh = bpy.data.meshes.new("VictoryInnerBulwarkMesh")
    bm_in.to_mesh(in_mesh)
    bm_in.free()
    in_obj = bpy.data.objects.new("VictoryInnerBulwark", in_mesh)
    in_obj.data.materials.append(mats["bulwark_red"])
    bpy.context.collection.objects.link(in_obj)

    # Projecting horizontal black wales & gilded sheer moldings
    add_horizontal_strake("MainWale", 1.10, 0.24, 0.72, mats["hull_black"])
    add_horizontal_strake("MidWale", 3.52, 0.16, 0.34, mats["hull_black"])
    add_horizontal_strake("UpperWale", 5.78, 0.14, 0.30, mats["hull_black"])
    add_horizontal_strake("GoldSheerRail", 7.62, 0.10, 0.14, mats["gold_leaf"])
    add_sheer_caprail("BulwarkCaprail", 0.18, 0.26, mats["oak_dark"])

    # External keel, stempost & sternpost (sternpost stops cleanly below stern gallery!)
    make_smooth_spar("MainKeel", (0, -27.5, -7.50), (0, 23.0, -7.50), 0.48, 0.48, mats["copper_bottom"], segments=10)
    make_smooth_spar("StemPost", (0, 23.0, -7.30), (0, 28.4, 8.60), 0.42, 0.30, mats["hull_black"], segments=10)
    make_smooth_spar("SternPost", (0, -27.5, -7.40), (0, -28.2, 4.10), 0.44, 0.34, mats["hull_black"], segments=10)

    # Solid UV-mapped caulked wooden weather decks
    def build_solid_deck(name, y0, y1, z_base, slope=0.0):
        bm_d = bmesh.new()
        uv_d = bm_d.loops.layers.uv.new("UVMap")
        steps = 22
        row_l, row_r = [], []
        ws, yvals = [], []
        for s in range(steps + 1):
            yy = y0 + (y1 - y0) * (s / steps)
            z = z_base + slope * (yy - y0)
            y_eff = vic_stern_rake_y(z) if (s == 0 and y0 <= Y_STERN + 0.5) else yy
            w = max(0.08, vic_hull_w_at_z(yy, z) - 0.10)
            ws.append(w)
            yvals.append(y_eff)
            row_l.append(bm_d.verts.new((-w, y_eff, z)))
            row_r.append(bm_d.verts.new((w, y_eff, z)))
        for s in range(steps):
            f = bm_d.faces.new((row_l[s], row_r[s], row_r[s + 1], row_l[s + 1]))
            uv_coords = (
                (-ws[s] * 0.35, yvals[s] * 0.18),
                (ws[s] * 0.35, yvals[s] * 0.18),
                (ws[s + 1] * 0.35, yvals[s + 1] * 0.18),
                (-ws[s + 1] * 0.35, yvals[s + 1] * 0.18),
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

    build_solid_deck("MainWeatherDeck", -28.4, 28.0, 7.15, slope=0.010)
    build_solid_deck("QuarterDeck", -28.4, -5.5, 8.25, slope=-0.022)
    build_solid_deck("PoopDeck", -28.4, -16.8, 10.15, slope=-0.025)
    build_solid_deck("ForecastleDeck", 13.5, 28.0, 8.05, slope=0.012)

    # Quarterdeck & Poop break bulkheads + gilded rails
    qd_w = vic_hull_w_at_z(-5.5, 8.25) * 2.0 - 0.90
    add_box("QuarterdeckBulkhead", (0, -5.55, 7.72), (qd_w, 0.24, 1.12), mats["bulwark_red"])
    add_box("QuarterdeckRail", (0, -5.55, 9.15), (qd_w - 0.16, 0.18, 0.16), mats["oak_dark"])
    poop_w = vic_hull_w_at_z(-16.8, 10.15) * 2.0 - 0.85
    add_box("PoopBulkhead", (0, -16.85, 9.25), (poop_w, 0.24, 1.85), mats["bulwark_red"])
    add_box("PoopRail", (0, -16.85, 11.15), (poop_w - 0.16, 0.18, 0.16), mats["gold_leaf"])

    # Waist gratings, capstan & twin stowed Royal Navy ship's boats
    add_box("MainHatchCoaming", (0, 4.2, 7.45), (3.80, 5.20, 0.48), mats["oak_dark"])
    for gx in (-1.5, -1.0, -0.5, 0.0, 0.5, 1.0, 1.5):
        add_box(f"HatchBar_{gx:.1f}", (gx, 4.2, 7.72), (0.09, 4.85, 0.07), mats["spruce"])
    for sx, bname in ((-1.15, "LaunchPort"), (1.15, "PinnaceStbd")):
        add_box(f"{bname}Hull", (sx, 4.6, 8.25), (1.95, 7.20, 0.92), mats["boat_white"])
        add_box(f"{bname}Rim", (sx, 4.6, 8.74), (2.04, 7.30, 0.12), mats["oak_dark"])
    make_smooth_spar("Capstan", (0, -3.2, 7.20), (0, -3.2, 8.65), 0.48, 0.38, mats["oak_dark"], segments=16)

    # =========================================================================
    # HMS VICTORY QUARTERDECK HELM STATION (Brass Binnacle + DOUBLE Wheel!)
    # =========================================================================
    add_box("BinnacleCabinet", (0.0, -11.40, 8.95), (1.05, 0.68, 1.25), mats["oak_dark"])
    add_box("BinnacleCap", (0.0, -11.40, 9.62), (1.16, 0.74, 0.10), mats["gold_leaf"])
    make_smooth_spar("CompassBowl", (0.0, -11.42, 9.65), (0.0, -11.42, 9.85), 0.30, 0.30, mats["brass"], segments=16)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.26, depth=0.02, location=(0.0, -11.42, 9.86))
    comp_card = bpy.context.active_object
    comp_card.name = "CompassRoseDial"
    comp_card.data.materials.append(mats["compass_card"])
    add_box("BinnacleHood", (0.0, -11.15, 9.98), (0.62, 0.09, 0.32), mats["brass"])

    add_box("WheelStandFwd", (0.0, -12.45, 9.00), (0.30, 0.20, 1.38), mats["oak_dark"])
    add_box("WheelStandAft", (0.0, -13.45, 9.00), (0.30, 0.20, 1.38), mats["oak_dark"])
    make_smooth_spar("WheelDrum", (0.0, -12.45, 9.52), (0.0, -13.45, 9.52), 0.20, 0.20, mats["rope"], segments=16)

    wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
    wheel_piv.location = (0.0, -13.55, 9.52)
    bpy.context.collection.objects.link(wheel_piv)

    for w_off, tag in ((0.0, "Aft"), (1.15, "Fwd")):
        hub = make_smooth_spar(f"WheelHub_{tag}", (0.0, w_off - 0.11, 0.0), (0.0, w_off + 0.11, 0.0), 0.16, 0.16, mats["brass"], segments=16)
        hub.parent = wheel_piv
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.78, minor_radius=0.056, major_segments=24, minor_segments=10,
            location=(0.0, w_off, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
        )
        rim = bpy.context.active_object
        rim.name = f"WheelRim_{tag}"
        rim.data.materials.append(mats["oak_dark"])
        smooth_obj(rim)
        rim.parent = wheel_piv
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.70, minor_radius=0.022, major_segments=24, minor_segments=8,
            location=(0.0, w_off, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
        )
        ring = bpy.context.active_object
        ring.name = f"WheelRing_{tag}"
        ring.data.materials.append(mats["brass"])
        smooth_obj(ring)
        ring.parent = wheel_piv
        for s_idx in range(10):
            ang = s_idx * (math.pi * 2.0 / 10.0)
            sx, sz = math.sin(ang), math.cos(ang)
            spoke = make_smooth_spar(
                f"WheelSpoke_{tag}_{s_idx}",
                (sx * 0.14, w_off, sz * 0.14), (sx * 0.98, w_off, sz * 0.98),
                0.030, 0.024, mats["spruce"], segments=10,
            )
            spoke.parent = wheel_piv
            if s_idx == 0:
                king = make_smooth_spar(
                    f"WheelKing_{tag}", (0.0, w_off, 0.82), (0.0, w_off, 1.02),
                    0.038, 0.030, mats["brass"], segments=12,
                )
                king.parent = wheel_piv

    # =========================================================================
    # ICONIC TRAPEZOIDAL, AFT-RAKED 3-TIER GILDED STERN CASTLE & WRAPPING QUARTER GALLERIES
    # (Exact match to Portsmouth stern photos!):
    #   - Curved arched black taffrail pediment above the 3rd window tier
    #   - 3 arched, gently rounded tiers of golden-mullioned windows
    #   - Continuous aft-raked, inward-tapered Quarter Galleries with REAL glass windows
    #     wrapping seamlessly onto port & starboard flanks (NO rectangular boxes!)
    #   - Crisp gold-on-black 'VICTORY' arched nameplate & 3 gilded stern lanterns!
    # =========================================================================
    # Curved black arched taffrail pediment & rounded circular-arc stern backing (Portsmouth Photos!)
    bm_ped = bmesh.new()
    ped_segs = 18
    p_bot, p_top = [], []
    for i in range(ped_segs + 1):
        f = -1.0 + 2.0 * (i / ped_segs)
        px = f * 3.55
        arch_low = 0.44 * max(0.0, 1.0 - (px / 4.8) ** 2)
        arch_hi = 1.42 * max(0.0, 1.0 - (px / 3.9) ** 2)
        zb = 10.85 + arch_low
        zt = 11.45 + arch_hi
        yb = vic_stern_rake_y(zb) + vic_stern_curve_y(px) - 0.14
        yt = vic_stern_rake_y(zt) + vic_stern_curve_y(px) - 0.14
        p_bot.append((bm_ped.verts.new((px, yb, zb)), bm_ped.verts.new((px, yb + 0.95, zb))))
        p_top.append((bm_ped.verts.new((px, yt, zt)), bm_ped.verts.new((px, yt + 0.95, zt))))
    for i in range(ped_segs):
        bm_ped.faces.new((p_bot[i][0], p_bot[i + 1][0], p_top[i + 1][0], p_top[i][0]))
        bm_ped.faces.new((p_bot[i][1], p_top[i][1], p_top[i + 1][1], p_bot[i + 1][1]))
        bm_ped.faces.new((p_top[i][0], p_top[i + 1][0], p_top[i + 1][1], p_top[i][1]))
    bmesh.ops.recalc_face_normals(bm_ped, faces=bm_ped.faces)
    ped_msh = bpy.data.meshes.new("SternPedimentMesh")
    bm_ped.to_mesh(ped_msh)
    bm_ped.free()
    ped_obj = bpy.data.objects.new("SternPediment", ped_msh)
    ped_obj.data.materials.append(mats["hull_black"])
    bpy.context.collection.objects.link(ped_obj)
    smooth_obj(ped_obj)

    # Rounded circular-arc black backing behind the curved stern galleries & VICTORY counter
    add_curved_stern_strip("SternCurvedBack", 4.76, 3.52, 4.55, 11.20, -0.08, mats["hull_black"], arch_z=0.36, segs=18)

    # High arched gilded taffrail rim & curved balcony moldings
    add_arched_stern_molding("SternTaffrailCrown", 11.50, 3.60, 0.30, 0.24, mats["gold_leaf"], y_off=-0.22, arch_z=1.42)
    add_arched_stern_molding("SternMoldTop", 10.85, 3.74, 0.30, 0.20, mats["gold_leaf"], y_off=-0.24, arch_z=0.46)
    add_arched_stern_molding("SternMoldLow", 5.66, 5.05, 0.36, 0.22, mats["gold_leaf"], y_off=-0.24, arch_z=0.32)
    add_arched_stern_molding("SternMoldBase", 4.56, 4.82, 0.28, 0.20, mats["gold_leaf"], y_off=-0.16, arch_z=0.22)

    # Two wide sculpted Georgian BALUSTRADE bands ("barrières") between Low<->Mid and Mid<->Top windows!
    add_curved_stern_strip("SternBalustradeMid1", 4.66, 4.50, 7.08, 7.66, -0.26, mats["balustrade"], arch_z=0.38, segs=18, uv_u_rep=2.0)
    add_curved_stern_strip("SternBalustradeMid2", 4.22, 4.06, 8.86, 9.42, -0.26, mats["balustrade"], arch_z=0.42, segs=18, uv_u_rep=2.0)

    # Crisp circular-arc gold-on-black 'VICTORY' nameplate right below the lowest gallery
    add_curved_stern_strip("SternNamePlaque", 3.10, 3.05, 4.68, 5.56, -0.26, mats["nameplate"], arch_z=0.26, segs=14, uv_u_rep=1.0)

    # 3 Trapezoidal Circular-Arc Tiers of Arched, Raked Golden-Mullioned Stern Cabin Windows!
    tiers = [
        ("Top", 9.44, 10.74, 9, 3.58, 3.34),
        ("Mid", 7.68, 8.84, 9, 4.04, 3.80),
        ("Low", 5.82, 7.06, 9, 4.48, 4.24),
    ]
    for t_name, zb, zt, n_win, hw_b, hw_t in tiers:
        for iw in range(n_win):
            f0 = -1.0 + 2.0 * (iw / n_win)
            f1 = -1.0 + 2.0 * ((iw + 1) / n_win)
            fm0 = f0 + 0.015
            fm1 = f1 - 0.015
            x_avg0 = 0.5 * (hw_b + hw_t) * fm0
            x_avg1 = 0.5 * (hw_b + hw_t) * fm1
            add_raked_stern_quad(f"SternWin_{t_name}_{iw}", x_avg0, x_avg1, zb, zt, -0.22, mats["mullion_win"], arch_z=0.38)
            if iw < n_win - 1:
                px_b = hw_b * f1
                px_t = hw_t * f1
                make_smooth_spar(
                    f"SternPil_{t_name}_{iw}",
                    (px_b, vic_stern_rake_y(zb) + vic_stern_curve_y(px_b) - 0.22, zb + 0.36 * max(0.0, 1.0 - (px_b / 5.2) ** 2)),
                    (px_t, vic_stern_rake_y(zt) + vic_stern_curve_y(px_t) - 0.22, zt + 0.36 * max(0.0, 1.0 - (px_t / 5.2) ** 2)),
                    0.068, 0.064, mats["gold_leaf"], segments=6,
                )

    # Sleek tapered gilded corner scroll-boards & CONTINUOUS AFT-RAKED 3-TIER QUARTER GALLERIES (Portsmouth Photos!)
    # Every tier stands cleanly PROUD outside the hull side: dark base -> Low windows -> balustrade -> Mid windows -> balustrade -> Top windows!
    for side in (-1, 1):
        make_smooth_spar(
            f"SternScrollBoard_{side}",
            (side * 4.92, vic_stern_rake_y(5.65) + vic_stern_curve_y(4.92) - 0.22, 5.75),
            (side * 3.60, vic_stern_rake_y(11.45) + vic_stern_curve_y(3.60) - 0.22, 11.55),
            0.22, 0.16, mats["gold_leaf"], segments=8,
        )
        # Helper computing the exact proud outer X of the side quarter gallery at (y, z)
        def qg_outer_x(yy, zz):
            return vic_hull_w_at_z(yy, zz) + 0.52

        def qg_aft_fwd_x(zz, y_len):
            y_aft = vic_stern_rake_y(zz) + vic_stern_curve_y(4.5) - 0.06
            y_fwd = y_aft + y_len
            return y_aft, y_fwd, qg_outer_x(y_aft + 0.6, zz), qg_outer_x(y_fwd, zz)

        # Continuous sculpted aft-raked Quarter Gallery housing (dark lower base + side walls)
        bm_qg = bmesh.new()
        qg_zs = [4.55, 5.75, 7.35, 9.10, 10.82, 11.45]
        qg_lens = [4.4, 5.2, 4.8, 4.3, 3.7, 2.9]
        qg_rings = []
        for kz, klen in zip(qg_zs, qg_lens):
            y_aft, y_fwd, w_out_aft, w_out_fwd = qg_aft_fwd_x(kz, klen)
            w_in = max(1.0, vic_hull_w_at_z(y_fwd, kz) - 0.25)
            qg_rings.append([
                bm_qg.verts.new((side * w_in, y_fwd, kz)),
                bm_qg.verts.new((side * w_out_fwd, y_fwd, kz)),
                bm_qg.verts.new((side * w_out_aft, y_aft, kz)),
                bm_qg.verts.new((side * w_in, y_aft, kz)),
            ])
        for r_i in range(len(qg_rings) - 1):
            r0, r1 = qg_rings[r_i], qg_rings[r_i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                if side > 0:
                    bm_qg.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                else:
                    bm_qg.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
        bm_qg.faces.new((qg_rings[-1][0], qg_rings[-1][1], qg_rings[-1][2], qg_rings[-1][3]) if side > 0 else (qg_rings[-1][0], qg_rings[-1][3], qg_rings[-1][2], qg_rings[-1][1]))
        bm_qg.faces.new((qg_rings[0][0], qg_rings[0][3], qg_rings[0][2], qg_rings[0][1]) if side > 0 else (qg_rings[0][0], qg_rings[0][1], qg_rings[0][2], qg_rings[0][3]))
        bmesh.ops.recalc_face_normals(bm_qg, faces=bm_qg.faces)
        qg_msh = bpy.data.meshes.new(f"QuarterGalleryBody_{side}_Mesh")
        bm_qg.to_mesh(qg_msh)
        bm_qg.free()
        qg_obj = bpy.data.objects.new(f"QuarterGalleryBody_{side}", qg_msh)
        qg_obj.data.materials.append(mats["hull_black"])
        bpy.context.collection.objects.link(qg_obj)

        # Helper to place a sloped UV-mapped side strip cleanly PROUD (+x_pad) of the Quarter Gallery wall!
        def add_qg_side_quad(qname, zb, zt, y_len_b, y_len_t, f0, f1, qmat, x_pad=0.14):
            yb_aft, _, x_ba, x_bf = qg_aft_fwd_x(zb, y_len_b)
            yt_aft, _, x_ta, x_tf = qg_aft_fwd_x(zt, y_len_t)
            yb0, yb1 = yb_aft + y_len_b * f0, yb_aft + y_len_b * f1
            yt0, yt1 = yt_aft + y_len_t * f0, yt_aft + y_len_t * f1
            xb0 = x_ba * (1.0 - f0) + x_bf * f0 + x_pad
            xb1 = x_ba * (1.0 - f1) + x_bf * f1 + x_pad
            xt0 = x_ta * (1.0 - f0) + x_tf * f0 + x_pad
            xt1 = x_ta * (1.0 - f1) + x_tf * f1 + x_pad
            bm_qw = bmesh.new()
            uv_qw = bm_qw.loops.layers.uv.new("UVMap")
            v0 = bm_qw.verts.new((side * xb0, yb0, zb))
            v1 = bm_qw.verts.new((side * xb1, yb1, zb))
            v2 = bm_qw.verts.new((side * xt1, yt1, zt))
            v3 = bm_qw.verts.new((side * xt0, yt0, zt))
            fq = bm_qw.faces.new((v0, v1, v2, v3) if side > 0 else (v0, v3, v2, v1))
            uv_quad = ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)) if side > 0 else ((0.0, 0.0), (0.0, 1.0), (1.0, 1.0), (1.0, 0.0))
            for loop, uv in zip(fq.loops, uv_quad):
                loop[uv_qw].uv = uv
            bmesh.ops.recalc_face_normals(bm_qw, faces=bm_qw.faces)
            qw_msh = bpy.data.meshes.new(qname + "_Mesh")
            bm_qw.to_mesh(qw_msh)
            bm_qw.free()
            qw_obj = bpy.data.objects.new(qname, qw_msh)
            qw_obj.data.materials.append(qmat)
            bpy.context.collection.objects.link(qw_obj)

        # ALL 3 PROUD SIDE WINDOW TIERS (Low, Mid, Top) + TWO SIDE BALUSTRADES ("barrières") between them!
        qg_win_tiers = [
            ("Low", 5.82, 7.06, 5.1, 4.9),
            ("Mid", 7.68, 8.84, 4.7, 4.4),
            ("Top", 9.44, 10.74, 4.2, 3.7),
        ]
        for wt_name, zb, zt, lb, lt in qg_win_tiers:
            for iw in range(3):
                f0 = 0.05 + 0.88 * (iw / 3.0)
                f1 = 0.05 + 0.88 * ((iw + 1) / 3.0) - 0.025
                add_qg_side_quad(f"QGWin_{wt_name}_{side}_{iw}", zb, zt, lb, lt, f0, f1, mats["mullion_win"], x_pad=0.14)

        # Two wrapping side BALUSTRADES ("barrières") matching the rear stern balustrades!
        add_qg_side_quad(f"QGBal1_{side}", 7.08, 7.66, 4.9, 4.7, 0.02, 0.96, mats["balustrade"], x_pad=0.18)
        add_qg_side_quad(f"QGBal2_{side}", 8.86, 9.42, 4.4, 4.2, 0.02, 0.96, mats["balustrade"], x_pad=0.18)
        # Lower molded ochre base cornice under Low windows (right above the dark counter!)
        add_qg_side_quad(f"QGBaseMold_{side}", 5.58, 5.82, 5.2, 5.1, 0.01, 0.96, mats["gold_leaf"], x_pad=0.17)

    # THREE Proud Gilded Stern Lanterns crowning the high circular-arc taffrail pediment!
    for lx, l_scale, l_tag in ((-2.55, 0.84, "Port"), (0.0, 1.08, "Center"), (2.55, 0.84, "Stbd")):
        lz_base = 11.55 + 1.42 * max(0.0, 1.0 - (lx / 3.9) ** 2)
        ly_base = vic_stern_rake_y(lz_base) + vic_stern_curve_y(lx) - 0.16
        make_smooth_spar(f"SternLantPost_{l_tag}", (lx, ly_base, lz_base), (lx, ly_base - 0.36, lz_base + 0.62 * l_scale), 0.08, 0.06, mats["gold_leaf"], segments=10)
        make_smooth_spar(f"SternLantGlass_{l_tag}", (lx, ly_base - 0.36, lz_base + 0.62 * l_scale), (lx, ly_base - 0.36, lz_base + 1.65 * l_scale), 0.36 * l_scale, 0.44 * l_scale, mats["lantern_glow"], segments=12)
        make_smooth_spar(f"SternLantCap_{l_tag}", (lx, ly_base - 0.36, lz_base + 1.65 * l_scale), (lx, ly_base - 0.36, lz_base + 2.25 * l_scale), 0.48 * l_scale, 0.08, mats["gold_leaf"], segments=12)

    # Stern Ensign Staff mounted cleanly atop the raked arched poop taffrail
    make_smooth_spar("SternEnsignStaff", (0.65, -32.65, 12.60), (0.75, -37.05, 18.00), 0.08, 0.045, mats["spruce"], segments=10)

    # =========================================================================
    # 104 GUNS ACROSS 3 STRICTLY HORIZONTAL NELSON CHEQUER GUN DECKS!
    # =========================================================================
    deck_z_levels = [
        ("Low", 2.38, 15, -21.2, 2.98),
        ("Mid", 4.65, 15, -21.5, 3.00),
        ("Upp", 6.88, 15, -21.8, 3.02),
    ]
    for side in (-1, 1):
        for d_name, z_rel, n_ports, y_start_g, y_step_g in deck_z_levels:
            for idx in range(n_ports):
                gy = y_start_g + idx * y_step_g
                gz = z_rel + vic_deck_sheer(gy)
                hb_g = vic_hull_w_at_z(gy, gz)
                add_box(f"GP_{d_name}_{side}_{idx}", (side * (hb_g + 0.04), gy, gz), (0.18, 0.98, 0.86), mats["hull_black"])
                add_box(f"GPLid_{d_name}_{side}_{idx}", (side * (hb_g + 0.36), gy, gz + 0.52), (0.62, 0.96, 0.10), mats["bulwark_red"])
                make_smooth_spar(
                    f"Gun_{d_name}_{side}_{idx}",
                    (side * (hb_g - 0.65), gy, gz - 0.04),
                    (side * (hb_g + 1.05), gy, gz - 0.02),
                    0.15, 0.10, mats["iron"], segments=8,
                )

    # =========================================================================
    # ICONIC HMS VICTORY BOW "CORBEILLE" (BEAKHEAD BASKET — Portsmouth Photo!):
    # 1. Solid sculpted curved Black Cutwater / Knee of the Head starting LOW at waterline!
    # 2. Continuous smooth Buff-Ochre swept Headrails & Lower Cheek-Knees (true bmesh beams!)
    # 3. Arched Blue & Ochre Forecastle Beakhead Bulkhead panels!
    # 4. Sculpted Red/Blue/Gold Royal Coat-of-Arms Figurehead (NO plain cylinder!)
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

    # 1. Solid Sculpted Rounded Crescent Black Cutwater / Knee of the Head (Portsmouth Close-up!)
    # Follows a graceful rounded sickle J-curve from the waterline up to the figurehead!
    bm_cw = bmesh.new()
    cw_steps = 16
    cw_l, cw_r = [], []
    for k in range(cw_steps + 1):
        f = k / cw_steps
        # Inner edge hugs the stempost; outer leading edge curves smoothly forward then UP (sickle arc!)
        z_in = -0.4 + 9.4 * f
        y_in = 26.0 + 2.2 * (f ** 0.65)
        ang = f * (math.pi * 0.48)  # 0 -> ~86 deg quarter-circle sickle curve!
        y_out = 26.8 + 8.0 * math.sin(ang)
        z_out = 0.0 + 9.6 * (1.0 - math.cos(ang))
        w_in = 0.46 * (1.0 - 0.30 * f)
        w_out = 0.28 * (1.0 - 0.32 * f)
        cw_l.append((bm_cw.verts.new((-w_in, y_in, z_in)), bm_cw.verts.new((-w_out, y_out, z_out))))
        cw_r.append((bm_cw.verts.new((w_in, y_in, z_in)), bm_cw.verts.new((w_out, y_out, z_out))))
    for k in range(cw_steps):
        bm_cw.faces.new((cw_l[k][0], cw_l[k][1], cw_l[k + 1][1], cw_l[k + 1][0]))
        bm_cw.faces.new((cw_r[k][0], cw_r[k + 1][0], cw_r[k + 1][1], cw_r[k][1]))
        bm_cw.faces.new((cw_l[k][1], cw_r[k][1], cw_r[k + 1][1], cw_l[k + 1][1]))
    bm_cw.faces.new((cw_l[-1][0], cw_l[-1][1], cw_r[-1][1], cw_r[-1][0]))
    bmesh.ops.recalc_face_normals(bm_cw, faces=bm_cw.faces)
    cw_msh = bpy.data.meshes.new("CutwaterKneeMesh")
    bm_cw.to_mesh(cw_msh)
    bm_cw.free()
    cw_obj = bpy.data.objects.new("CutwaterKnee", cw_msh)
    cw_obj.data.materials.append(mats["hull_black"])
    bpy.context.collection.objects.link(cw_obj)
    smooth_obj(cw_obj)

    # 2. Curved Forecastle Beakhead Bulkhead with iconic Blue & Ochre arched panels (Portsmouth Photo!)
    for side in (-1, 1):
        add_box(f"BeakBulkhead_{side}", (side * 2.15, 25.6, 8.35), (3.80, 0.36, 1.55), mats["ochre_trim"], rot=(0.0, 0.0, -side * 0.26))
        for p_idx, p_off in enumerate((-1.05, 0.0, 1.05)):
            px_b = side * (2.15 + p_off * 0.92)
            py_b = 25.82 - p_off * 0.24
            add_box(f"BeakBluePanel_{side}_{p_idx}", (px_b, py_b, 8.40), (0.76, 0.10, 0.96), mats["royal_blue"], rot=(0.0, 0.0, -side * 0.26))
        add_box(f"BeakTopRail_{side}", (side * 2.15, 25.80, 9.14), (3.85, 0.22, 0.18), mats["hull_black"], rot=(0.0, 0.0, -side * 0.26))

    # 3. Sweeping Continuous Bright Buff-Ochre "CORBEILLE" Headrails + SOLID BLACK WOOD LOWER CHEEK FILL!
    # Matches Portsmouth close-up:
    #   - Horizontal out of the hull cheeks, then sweeping SHARPLY UPWARD in a rounded J-arc onto the cutwater!
    #   - Space between LowerCheek and UpperCheek is SOLID BLACK WOOD (not open!)
    #   - Space between UpperCheek and UpperHeadrail (top 4 rails) is open basket with ochre-and-blue ribs!
    n_cb = 16
    for side in (-1, 1):
        rail_specs = [
            # (name, y_start, y_end, z_start, z_end, x_start, x_end, hw, hh, mat)
            ("UpperHeadrail", 24.4, 34.4, 8.30, 10.15, 4.35, 0.34, 0.13, 0.14, mats["ochre_trim"]),
            ("MidHeadrail",   24.5, 34.1, 7.15,  9.35, 4.70, 0.32, 0.12, 0.12, mats["ochre_trim"]),
            ("LowHeadrail",   24.6, 33.8, 6.00,  8.50, 5.05, 0.30, 0.12, 0.12, mats["ochre_trim"]),
            ("UpperCheek",    23.8, 33.6, 4.45,  7.85, 5.45, 0.29, 0.14, 0.15, mats["ochre_trim"]),
            ("LowerCheek",    23.2, 34.2, 2.05,  7.45, 5.80, 0.29, 0.15, 0.16, mats["ochre_trim"]),
        ]
        rail_pts = {}
        for r_name, y0, y1, z0, z1, x0, x1, hw, hh, r_mat in rail_specs:
            pts = []
            for k in range(n_cb + 1):
                f = k / n_cb
                ang = f * (math.pi * 0.48)
                # Horizontal run aft, curving smoothly UPWARD into the rounded sickle cutwater!
                py = y0 + (y1 - y0) * math.sin(ang)
                px = side * (x0 * ((1.0 - f) ** 1.18) + x1 * (f ** 0.85))
                pz = z0 + (z1 - z0) * (1.0 - math.cos(ang))
                pts.append((px, py, pz))
            rail_pts[r_name] = pts
            add_swept_beam(f"Corbeille_{r_name}_{side}", pts, hw, hh, r_mat)

        # SOLID BLACK WOOD FILL PANEL between LowerCheek and UpperCheek (Portsmouth Close-up!)
        bm_fill = bmesh.new()
        p_low = rail_pts["LowerCheek"]
        p_upp = rail_pts["UpperCheek"]
        v_lo_out, v_up_out, v_lo_in, v_up_in = [], [], [], []
        for k in range(n_cb + 1):
            lx, ly, lz = p_low[k]
            ux, uy, uz = p_upp[k]
            # Slightly inset from outer ochre rails so the bright ochre rails stand proud in relief!
            v_lo_out.append(bm_fill.verts.new((lx * 0.96, ly, lz)))
            v_up_out.append(bm_fill.verts.new((ux * 0.96, uy, uz)))
            v_lo_in.append(bm_fill.verts.new((side * 0.05, ly - 0.15, lz)))
            v_up_in.append(bm_fill.verts.new((side * 0.05, uy - 0.15, uz)))
        for k in range(n_cb):
            if side > 0:
                bm_fill.faces.new((v_lo_out[k], v_lo_out[k + 1], v_up_out[k + 1], v_up_out[k]))
                bm_fill.faces.new((v_lo_in[k], v_up_in[k], v_up_in[k + 1], v_lo_in[k + 1]))
                bm_fill.faces.new((v_up_out[k], v_up_out[k + 1], v_up_in[k + 1], v_up_in[k]))
                bm_fill.faces.new((v_lo_in[k], v_lo_in[k + 1], v_lo_out[k + 1], v_lo_out[k]))
            else:
                bm_fill.faces.new((v_lo_out[k], v_up_out[k], v_up_out[k + 1], v_lo_out[k + 1]))
                bm_fill.faces.new((v_lo_in[k], v_lo_in[k + 1], v_up_in[k + 1], v_up_in[k]))
                bm_fill.faces.new((v_up_in[k], v_up_in[k + 1], v_up_out[k + 1], v_up_out[k]))
                bm_fill.faces.new((v_lo_out[k], v_lo_out[k + 1], v_lo_in[k + 1], v_lo_in[k]))
        bmesh.ops.recalc_face_normals(bm_fill, faces=bm_fill.faces)
        fill_msh = bpy.data.meshes.new(f"CorbeilleSolidCheek_{side}_Mesh")
        bm_fill.to_mesh(fill_msh)
        bm_fill.free()
        fill_obj = bpy.data.objects.new(f"CorbeilleSolidCheek_{side}", fill_msh)
        fill_obj.data.materials.append(mats["hull_black"])
        bpy.context.collection.objects.link(fill_obj)
        smooth_obj(fill_obj)

        # Curved vertical basket timbers (ochre-edged with royal-blue center stripe!) spanning TOP 4 curved rails!
        for k in (3, 6, 9, 12):
            p0 = rail_pts["UpperCheek"][k]
            p1 = rail_pts["LowHeadrail"][k]
            p2 = rail_pts["MidHeadrail"][k]
            p3 = rail_pts["UpperHeadrail"][k]
            make_smooth_spar(f"CorbeilleRibA_{side}_{k}", p0, p1, 0.095, 0.095, mats["ochre_trim"], segments=6)
            make_smooth_spar(f"CorbeilleRibB_{side}_{k}", p1, p2, 0.095, 0.095, mats["ochre_trim"], segments=6)
            make_smooth_spar(f"CorbeilleRibC_{side}_{k}", p2, p3, 0.095, 0.095, mats["ochre_trim"], segments=6)
            # Royal blue center accent strip on each curved vertical timber (Portsmouth Close-up!)
            make_smooth_spar(
                f"CorbeilleRibBlue_{side}_{k}",
                (p0[0] * 1.015, p0[1], p0[2]),
                (p3[0] * 1.015, p3[1], p3[2]),
                0.055, 0.055, mats["royal_blue"], segments=6,
            )

    # 4. Authentic Royal Coat-of-Arms Figurehead (Red/Blue/Gold Heraldic Shield + Gilded Crown & Scrolls!)
    # Slanted forward on the cutwater head, clearly recognizable from both port & starboard!
    bm_fh = bmesh.new()
    uv_fh = bm_fh.loops.layers.uv.new("UVMap")
    # Twin angled shield faces (port & stbd) + front shield face so the Royal Arms shine from every angle!
    for side in (-1, 1):
        v0 = bm_fh.verts.new((side * 0.34, 34.10, 8.35))
        v1 = bm_fh.verts.new((side * 0.20, 35.45, 8.75))
        v2 = bm_fh.verts.new((side * 0.16, 35.95, 10.65))
        v3 = bm_fh.verts.new((side * 0.30, 34.45, 10.30))
        f_sh = bm_fh.faces.new((v0, v1, v2, v3) if side > 0 else (v0, v3, v2, v1))
        for loop, uv in zip(f_sh.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
            loop[uv_fh].uv = uv
    # Front-facing crest shield
    vf0 = bm_fh.verts.new((-0.34, 35.40, 8.75))
    vf1 = bm_fh.verts.new((0.34, 35.40, 8.75))
    vf2 = bm_fh.verts.new((0.30, 35.95, 10.65))
    vf3 = bm_fh.verts.new((-0.30, 35.95, 10.65))
    f_fr = bm_fh.faces.new((vf0, vf1, vf2, vf3))
    for loop, uv in zip(f_fr.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        loop[uv_fh].uv = uv
    bmesh.ops.recalc_face_normals(bm_fh, faces=bm_fh.faces)
    fh_msh = bpy.data.meshes.new("RoyalArmsFigureheadMesh")
    bm_fh.to_mesh(fh_msh)
    bm_fh.free()
    fh_obj = bpy.data.objects.new("RoyalArmsFigurehead", fh_msh)
    fh_obj.data.materials.append(mats["figurehead_arms"])
    bpy.context.collection.objects.link(fh_obj)
    # Gilded Royal Crown & scroll finial crowning the Coat-of-Arms
    make_smooth_spar("FigureheadScrollBack", (0, 34.20, 8.30), (0, 35.50, 10.75), 0.32, 0.26, mats["gold_leaf"], segments=10)
    add_box("FigureheadCrownBase", (0, 35.55, 10.82), (0.72, 0.62, 0.34), mats["gold_leaf"], rot=(0.24, 0.0, 0.0))

    # Twin heavy Royal Navy bower anchors & massive catheads (Photo 2!)
    for side in (-1, 1):
        make_smooth_spar(f"AnchorShank_{side}", (side * 5.45, 24.4, 8.75), (side * 5.65, 22.8, 5.25), 0.12, 0.10, mats["iron"], segments=8)
        make_smooth_spar(f"AnchorStock_{side}", (side * 4.55, 24.4, 8.45), (side * 6.35, 24.4, 8.45), 0.14, 0.12, mats["oak_dark"], segments=8)
        make_smooth_spar(f"AnchorFluke_{side}", (side * 5.65, 23.7, 5.80), (side * 5.65, 21.7, 5.80), 0.11, 0.10, mats["iron"], segments=8)
        add_box(f"Cathead_{side}", (side * 4.65, 24.4, 8.95), (2.35, 0.44, 0.44), mats["oak_dark"])

    # Massive black external chainwales (channels) under Fore, Main & Mizzen shroud banks
    for name, cy, clen, cz_rel in (("Fore", 14.5, 8.4, 5.95), ("Main", -5.2, 9.6, 5.95), ("Mizzen", -19.2, 6.6, 6.45)):
        cz = cz_rel + vic_deck_sheer(cy)
        cx = vic_hull_w_at_z(cy, cz) + 0.42
        for side in (-1, 1):
            add_box(f"{name}Chainwale_{side}", (side * cx, cy, cz), (1.05, clen, 0.24), mats["hull_black"])

    # External First-Rate Oak RudderPivot with iron pintle straps
    rud_piv = bpy.data.objects.new("RudderPivot", None)
    rud_piv.location = (0.0, -27.85, 0.0)
    bpy.context.collection.objects.link(rud_piv)
    rud_blade = add_box("RudderBlade", (0.0, -1.05, -1.55), (0.38, 2.15, 11.10), mats["oak_dark"])
    rud_blade.parent = rud_piv
    for rz in (-5.6, -3.4, -1.2, 1.0, 3.0):
        strap = add_box(f"RudderStrap_{rz:.1f}", (0.0, -0.90, rz), (0.46, 1.85, 0.16), mats["iron"])
        strap.parent = rud_piv


def build_victory_rigging(mats):
    """
    Builds HMS Victory's 1:1 Royal Navy 3-masted full-rigged ship masting (Mainmast 62.5 m!),
    ochre masts with black iron hoops, massive fighting tops, dense ratlines & 12 articulated pivots.
    """
    # Steeply steeved Ochre Bowsprit + Jibboom + Dolphin Striker (LOA ~ 69.3 m!)
    make_smooth_spar("Bowsprit", (0, 23.5, 6.80), (0, 36.2, 13.80), 0.56, 0.36, mats["mast_ochre"], segments=16)
    make_smooth_spar("JibBoom", (0, 34.0, 12.60), (0, 44.8, 18.60), 0.30, 0.14, mats["mast_ochre"], segments=14)
    make_smooth_spar("DolphinStriker", (0, 35.9, 13.60), (0, 35.6, 9.20), 0.12, 0.08, mats["black_spar"], segments=10)
    th.make_spar("MartingaleStay", (0, 44.2, 18.30), (0, 35.6, 9.25), 0.028, 0.024, mats["rigging"], segments=5)
    th.make_spar("Bobstay1", (0, 29.2, 3.20), (0, 34.6, 12.75), 0.044, 0.040, mats["rigging"], segments=6)
    th.make_spar("Bobstay2", (0, 30.2, 4.40), (0, 35.8, 13.45), 0.040, 0.036, mats["rigging"], segments=6)

    def build_fighting_top(prefix, y_pos, z_pos, width_x, depth_y):
        add_box(f"{prefix}TopFloor", (0, y_pos, z_pos), (width_x, depth_y, 0.22), mats["black_spar"])
        add_box(f"{prefix}TopRimAft", (0, y_pos - depth_y * 0.48, z_pos + 0.22), (width_x, 0.18, 0.28), mats["black_spar"])
        add_box(f"{prefix}TopRimL", (-width_x * 0.48, y_pos, z_pos + 0.18), (0.18, depth_y, 0.22), mats["black_spar"])
        add_box(f"{prefix}TopRimR", (width_x * 0.48, y_pos, z_pos + 0.18), (0.18, depth_y, 0.22), mats["black_spar"])

    def build_crosstrees(prefix, y_pos, z_pos, span_x):
        add_box(f"{prefix}XTree1", (0, y_pos - 0.28, z_pos), (span_x, 0.16, 0.14), mats["black_spar"])
        add_box(f"{prefix}XTree2", (0, y_pos + 0.28, z_pos), (span_x, 0.16, 0.14), mats["black_spar"])

    def add_mast_hoops(prefix, y_pos, z0, z1, r_base, r_top, n_hoops):
        for k in range(n_hoops):
            fr = (k + 0.5) / n_hoops
            zh = z0 + (z1 - z0) * fr
            rh = r_base * (1.0 - fr) + r_top * fr + 0.035
            make_smooth_spar(f"{prefix}Hoop_{k}", (0, y_pos, zh - 0.09), (0, y_pos, zh + 0.09), rh, rh, mats["black_spar"], segments=14)

    # 1. Foremast (y = +16.2 m, height = 55.0 m above waterline!)
    make_smooth_spar("ForeLowerMast", (0, 16.2, 7.1), (0, 16.2, 26.8), 0.60, 0.42, mats["mast_ochre"], segments=18)
    add_mast_hoops("Fore", 16.2, 9.5, 24.0, 0.58, 0.44, 7)
    build_fighting_top("Fore", 16.2, 25.0, 5.20, 3.60)
    make_smooth_spar("ForeTopMast", (0, 16.38, 24.5), (0, 16.38, 42.2), 0.36, 0.21, mats["mast_ochre"], segments=14)
    build_crosstrees("ForeTG", 16.38, 40.5, 3.20)
    make_smooth_spar("ForeTopgallantMast", (0, 16.44, 40.2), (0, 16.44, 55.0), 0.19, 0.075, mats["mast_ochre"], segments=12)

    # 2. Mainmast (y = -3.8 m, height = 62.5 m above waterline — exact 205 ft!)
    make_smooth_spar("MainLowerMast", (0, -3.8, 7.1), (0, -4.0, 30.2), 0.68, 0.48, mats["mast_ochre"], segments=18)
    add_mast_hoops("Main", -3.9, 9.5, 27.0, 0.66, 0.50, 8)
    build_fighting_top("Main", -4.0, 28.2, 6.00, 4.10)
    make_smooth_spar("MainTopMast", (0, -3.82, 27.6), (0, -4.0, 48.0), 0.40, 0.24, mats["mast_ochre"], segments=14)
    build_crosstrees("MainTG", -4.0, 46.2, 3.65)
    make_smooth_spar("MainTopgallantMast", (0, -3.94, 45.8), (0, -4.06, 62.5), 0.21, 0.085, mats["mast_ochre"], segments=12)

    # 3. Mizzenmast (y = -18.2 m, height = 46.5 m above waterline!)
    make_smooth_spar("MizzenLowerMast", (0, -18.2, 8.2), (0, -18.5, 24.6), 0.46, 0.31, mats["mast_ochre"], segments=16)
    add_mast_hoops("Miz", -18.35, 11.5, 22.0, 0.43, 0.33, 5)
    build_fighting_top("Miz", -18.5, 22.8, 4.10, 2.95)
    make_smooth_spar("MizzenTopMast", (0, -18.35, 22.3), (0, -18.5, 36.8), 0.27, 0.16, mats["mast_ochre"], segments=14)
    build_crosstrees("MizTG", -18.5, 35.4, 2.55)
    make_smooth_spar("MizzenTopgallantMast", (0, -18.46, 35.0), (0, -18.56, 46.5), 0.145, 0.060, mats["mast_ochre"], segments=12)

    # Dense Standing Rigging anchored squarely to the horizontal chainwales
    def add_shroud_bank(prefix, mast_y, hounds_z, top_z, tg_z, chain_ys, cw_y, cz_rel, n_rat, top_w):
        chain_z = cz_rel + vic_deck_sheer(cw_y) + 0.08
        chain_x = vic_hull_w_at_z(cw_y, chain_z) + 0.68
        hull_anchor_z = chain_z - 2.20
        for side in (-1, 1):
            for idx, cy in enumerate(chain_ys):
                th.make_spar(
                    f"{prefix}Shroud_{side}_{idx}",
                    (side * chain_x, cy, chain_z),
                    (side * 0.40, mast_y - idx * 0.10, hounds_z),
                    0.036, 0.032, mats["rigging"], segments=5,
                )
                hx_low = vic_hull_w_at_z(cy, hull_anchor_z) - 0.02
                th.make_spar(
                    f"{prefix}Chainplate_{side}_{idx}",
                    (side * hx_low, cy, hull_anchor_z),
                    (side * chain_x, cy, chain_z + 0.08),
                    0.038, 0.038, mats["iron"], segments=4,
                )
            for r in range(n_rat):
                fr = 0.05 + 0.88 * (r / max(1, n_rat - 1))
                p0 = (
                    side * (chain_x * (1 - fr) + 0.40 * fr),
                    chain_ys[0] * (1 - fr) + mast_y * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                p1 = (
                    side * (chain_x * (1 - fr) + 0.40 * fr),
                    chain_ys[-1] * (1 - fr) + (mast_y - (len(chain_ys) - 1) * 0.10) * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                th.make_spar(f"{prefix}Rat_{side}_{r}", p0, p1, 0.016, 0.016, mats["rope"], segments=4)

            top_ys = (mast_y + 0.35, mast_y - 0.45, mast_y - 1.25)
            for tidx, ty in enumerate(top_ys):
                th.make_spar(
                    f"{prefix}TopShroud_{side}_{tidx}",
                    (side * top_w, ty, hounds_z + 0.28),
                    (side * 0.20, mast_y - tidx * 0.06, top_z),
                    0.024, 0.021, mats["rigging"], segments=5,
                )
            for r in range(11):
                fr = 0.07 + 0.84 * (r / 10.0)
                q0 = (
                    side * (top_w * (1 - fr) + 0.20 * fr),
                    top_ys[0] * (1 - fr) + mast_y * fr,
                    (hounds_z + 0.28) * (1 - fr) + top_z * fr,
                )
                q1 = (
                    side * (top_w * (1 - fr) + 0.20 * fr),
                    top_ys[-1] * (1 - fr) + (mast_y - 0.12) * fr,
                    (hounds_z + 0.28) * (1 - fr) + top_z * fr,
                )
                th.make_spar(f"{prefix}TopRat_{side}_{r}", q0, q1, 0.013, 0.013, mats["rope"], segments=4)

            bs1_y = chain_ys[-1] - 1.0
            bs2_y = chain_ys[-1] - 2.0
            th.make_spar(f"{prefix}Backstay1_{side}", (side * chain_x, bs1_y, chain_z), (side * 0.20, mast_y, top_z), 0.026, 0.022, mats["rigging"], segments=5)
            th.make_spar(f"{prefix}Backstay2_{side}", (side * chain_x, bs2_y, chain_z), (side * 0.14, mast_y, tg_z), 0.020, 0.018, mats["rigging"], segments=5)

    add_shroud_bank("Fore", 16.2, 25.0, 40.5, 52.5, [17.6, 16.4, 15.2, 14.0, 12.8, 11.6], 14.5, 5.95, 20, 2.45)
    add_shroud_bank("Main", -3.95, 28.2, 46.2, 59.5, [-1.8, -3.2, -4.6, -6.0, -7.4, -8.8], -5.2, 5.95, 22, 2.85)
    add_shroud_bank("Miz", -18.45, 22.8, 35.4, 44.5, [-16.8, -18.0, -19.2, -20.4], -19.2, 6.45, 16, 1.95)

    # Heavy First-Rate forestays, jib stays & mainstays
    th.make_spar("ForeStay", (0, 32.8, 11.90), (0, 16.2, 25.2), 0.060, 0.054, mats["rigging"], segments=6)
    th.make_spar("InnerJibStay", (0, 38.2, 14.95), (0, 16.38, 40.6), 0.038, 0.034, mats["rigging"], segments=5)
    th.make_spar("OuterJibStay", (0, 44.2, 18.30), (0, 16.44, 52.5), 0.030, 0.026, mats["rigging"], segments=5)
    th.make_spar("MainStay", (0, 16.2, 9.6), (0, -4.0, 28.4), 0.068, 0.060, mats["rigging"], segments=6)
    th.make_spar("MainTopStay", (0, 16.2, 25.2), (0, -4.0, 46.4), 0.040, 0.036, mats["rigging"], segments=5)
    th.make_spar("MainTGStay", (0, 16.38, 40.8), (0, -4.06, 59.5), 0.028, 0.024, mats["rigging"], segments=5)
    th.make_spar("MizzenStay", (0, -3.8, 10.0), (0, -18.5, 23.0), 0.044, 0.040, mats["rigging"], segments=5)
    th.make_spar("MizzenTopStay", (0, -4.0, 28.6), (0, -18.5, 35.6), 0.028, 0.024, mats["rigging"], segments=5)

    # 9 Articulated Black Square Yard Pivots + Spanker Boom/Gaff + Spritsail Yard
    def make_yard_pivot(name, loc, half_span, r_mid, r_tip):
        piv = bpy.data.objects.new(name, None)
        piv.location = loc
        bpy.context.collection.objects.link(piv)
        y_l = make_smooth_spar(f"{name}_L", (0.0, 0.0, 0.0), (-half_span, 0.0, 0.0), r_mid, r_tip, mats["black_spar"], segments=12)
        y_r = make_smooth_spar(f"{name}_R", (0.0, 0.0, 0.0), (half_span, 0.0, 0.0), r_mid, r_tip, mats["black_spar"], segments=12)
        y_l.parent = piv
        y_r.parent = piv
        return piv

    make_yard_pivot("HermForeLowerYardPivot", (0.0, 16.85, 23.80), 13.40, 0.28, 0.14)
    make_yard_pivot("HermForeTopYardPivot", (0.0, 16.95, 27.20), 9.90, 0.21, 0.11)
    make_yard_pivot("HermForeTgallYardPivot", (0.0, 17.00, 41.80), 6.60, 0.14, 0.07)

    make_yard_pivot("HermMainLowerYardPivot", (0.0, -3.35, 26.80), 15.55, 0.32, 0.16)
    make_yard_pivot("HermMainTopYardPivot", (0.0, -3.30, 30.60), 11.40, 0.24, 0.12)
    make_yard_pivot("HermMainTgallYardPivot", (0.0, -3.35, 47.60), 7.60, 0.16, 0.08)

    make_yard_pivot("HermMizLowerYardPivot", (0.0, -17.90, 21.80), 10.20, 0.22, 0.11)
    make_yard_pivot("HermMizTopYardPivot", (0.0, -17.95, 24.80), 7.60, 0.17, 0.085)
    make_yard_pivot("HermMizTgallYardPivot", (0.0, -18.00, 36.80), 5.10, 0.12, 0.060)

    sp_piv = bpy.data.objects.new("HermSpankerBoomPivot", None)
    sp_piv.location = (0.0, -18.85, 11.80)
    bpy.context.collection.objects.link(sp_piv)
    sp_boom = make_smooth_spar("HermSpankerBoom", (0.0, 0.0, 0.0), (0.0, -15.20, 0.70), 0.18, 0.11, mats["spruce"], segments=12)
    sp_boom.parent = sp_piv

    sp_gaff_piv = bpy.data.objects.new("HermSpankerGaffPivot", None)
    sp_gaff_piv.location = (0.0, -18.85, 21.20)
    bpy.context.collection.objects.link(sp_gaff_piv)
    sp_gaff = make_smooth_spar("HermSpankerGaff", (0.0, 0.0, 0.0), (0.0, -11.60, 6.20), 0.15, 0.085, mats["spruce"], segments=12)
    sp_gaff.parent = sp_gaff_piv

    sprit_piv = bpy.data.objects.new("HermSpritYardPivot", None)
    sprit_piv.location = (0.0, 34.40, 12.20)
    bpy.context.collection.objects.link(sprit_piv)
    sprit_yard = make_smooth_spar("HermSpritYard", (-8.80, 0.0, 0.0), (8.80, 0.0, 0.0), 0.16, 0.095, mats["black_spar"], segments=12)
    sprit_yard.parent = sprit_piv


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_victory_materials()
    build_victory_hull(mats)
    build_victory_rigging(mats)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported HMS Victory v2 (horizontal bands, bow corbeille, trapezoidal raked stern) to {OUT_GLB} ({os.path.getsize(OUT_GLB)} bytes)")


if __name__ == "__main__":
    main()
