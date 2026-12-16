"""
Generates the historically faithful 1779 French 32-gun Concorde-class frigate "L'Hermione"
(public/models/hermione.glb) for the Sailing Up / Tally Ho 3D Sailing Simulator.

Scale: ~36m hull (y in [-18.2, +17.8]), ~49m LOA with bowsprit & jib-boom — commanding frigate
presence while remaining navigable in Gustavia, Baltimore, Solent, and Kerrera!

Coordinate convention:
  Blender: +Y = bow, -Y = stern, +Z = up, X = port(-)/stbd(+)
  Three.js glTF export: three_x = bx, three_y = bz, three_z = -by

Articulated local-space pivots exported for real-time 12-sail animation:
  - HermForeLowerYardPivot   (fore course yard)
  - HermForeTopYardPivot     (fore topsail yard)
  - HermForeTgallYardPivot   (fore topgallant yard)
  - HermMainLowerYardPivot   (main course yard)
  - HermMainTopYardPivot     (main topsail yard)
  - HermMainTgallYardPivot   (main topgallant yard)
  - HermMizLowerYardPivot    (crossjack / vergue sèche)
  - HermMizTopYardPivot      (mizzen topsail / perroquet de fougue)
  - HermMizTgallYardPivot    (mizzen topgallant / perruche)
  - HermSpankerBoomPivot     (spanker / brigantine boom)
  - RudderPivot              (external frigate rudder with iron pintles)
  - HelmWheelPivot           (double spoked oak & brass frigate wheel on quarterdeck)
"""

import math
import os
import random
import sys
import bpy
import bmesh

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_GLB = os.path.join(PROJECT_ROOT, "public", "models", "hermione.glb")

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
    seed: int = 1779,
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
    img = bpy.data.images.new(name="HermCompassTex", width=size, height=size, alpha=True)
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
                r, g, b = (0.72, 0.56, 0.22)
            else:
                r, g, b = (0.93, 0.88, 0.76)
                star = abs(math.cos(ang * 4.0))
                if d < 0.78 and star > 0.78 - d * 0.25:
                    r, g, b = (0.70, 0.12, 0.10) if (dy > 0.05 and abs(dx) < 0.18) else (0.12, 0.12, 0.14)
                if d < 0.10:
                    r, g, b = (0.78, 0.60, 0.22)
            idx = (y * size + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_mullioned_window_image():
    """Generates Photo 4 crisp white-mullioned 3x3 frigate stern cabin window panes."""
    w, h = 64, 64
    img = bpy.data.images.new(name="HermWindowTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        for x in range(w):
            in_mullion = (
                x < 4 or x >= w - 4 or y < 4 or y >= h - 4
                or abs(x - w // 3) <= 2 or abs(x - (2 * w) // 3) <= 2
                or abs(y - h // 3) <= 2 or abs(y - (2 * h) // 3) <= 2
            )
            if in_mullion:
                r, g, b = (0.94, 0.93, 0.89)  # Crisp white wooden window mullions (Photo 4!)
            else:
                r, g, b = (0.07, 0.11, 0.16)  # Dark interior glass
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_royal_crest_image():
    """Generates Photo 4 crowned Royal French Coat of Arms (3 golden fleurs-de-lis on royal blue + laurel wreath)."""
    w, h = 128, 128
    img = bpy.data.images.new(name="HermCrestTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        ny = (y / h) * 2.0 - 1.0  # -1 bottom .. +1 top
        for x in range(w):
            nx = (x / w) * 2.0 - 1.0
            d_shield = math.hypot(nx * 1.45, (ny + 0.08) * 1.25)
            r, g, b = (0.10, 0.25, 0.58)  # royal blue backing
            # Green laurel wreath flanking shield
            if 0.65 < d_shield < 0.95 and ny < 0.45:
                r, g, b = (0.14, 0.48, 0.28)
            # Gold shield rim
            if 0.55 <= d_shield <= 0.65:
                r, g, b = (0.88, 0.68, 0.18)
            # Royal blue shield interior with 3 golden fleurs-de-lis dots
            elif d_shield < 0.55:
                r, g, b = (0.08, 0.24, 0.62)
                for fx, fy in ((-0.16, 0.12), (0.16, 0.12), (0.0, -0.22)):
                    if math.hypot((nx - fx) * 1.4, (ny - fy) * 1.2) < 0.12:
                        r, g, b = (0.94, 0.76, 0.22)
            # Red & gold Royal Crown perched atop the shield
            if ny > 0.45 and abs(nx) < 0.36:
                r, g, b = (0.76, 0.14, 0.12) if ny < 0.72 else (0.92, 0.72, 0.20)
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_hermione_nameplate_image():
    """Generates Photo 4 crisp gold-on-royal-blue 'L'HERMIONE' stern nameplate."""
    w, h = 512, 96
    img = bpy.data.images.new(name="HermNameTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    # 5x7 bitmap font for "L'HERMIONE"
    glyphs = {
        "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
        "'": ["010", "010", "000", "000", "000", "000", "000"],
        "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
        "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
        "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
        "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
        "I": ["111", "010", "010", "010", "010", "010", "111"],
        "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
        "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    }
    text = "L'HERMIONE"
    scale_x, scale_y = 7, 8
    # Build pixel mask
    mask = [[False] * w for _ in range(h)]
    total_w = sum((len(glyphs[ch][0]) + 1) * scale_x for ch in text) - scale_x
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
        cur_x += (gw + 1) * scale_x

    for y in range(h):
        for x in range(w):
            in_border = x < 10 or x >= w - 10 or y < 8 or y >= h - 8
            if in_border:
                r, g, b = (0.90, 0.70, 0.18)  # Bright gold frame
            elif mask[y][x]:
                r, g, b = (0.94, 0.76, 0.22)  # Crisp gold lettering
            else:
                r, g, b = (0.09, 0.24, 0.58)  # Royal blue plaque
            idx = (y * w + x) * 4
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def make_hermione_materials():
    black_planks = make_plank_image(
        "HermBlackPlanksTex", 512, 512,
        base_rgb=(0.085, 0.082, 0.080), seam_rgb=(0.025, 0.024, 0.022),
        n_planks=16, horizontal=True, seed=1779,
    )
    ochre_planks = make_plank_image(
        "HermOchrePlanksTex", 512, 256,
        base_rgb=(0.76, 0.53, 0.18), seam_rgb=(0.24, 0.15, 0.05),
        n_planks=8, horizontal=True, seed=1780,
    )
    deck_planks = make_plank_image(
        "HermDeckPlanksTex", 512, 512,
        base_rgb=(0.56, 0.45, 0.30), seam_rgb=(0.11, 0.085, 0.055),
        n_planks=26, horizontal=False, seed=1781,
    )
    spruce_img = make_plank_image(
        "HermSpruceTex", 256, 256,
        base_rgb=(0.58, 0.39, 0.18), seam_rgb=(0.38, 0.24, 0.10),
        n_planks=6, horizontal=False, seed=1782,
    )
    compass_img = make_compass_image()
    win_img = make_mullioned_window_image()
    crest_img = make_royal_crest_image()
    name_img = make_hermione_nameplate_image()

    mats = {}
    mats["hull_black"] = th.make_mat("HermHullBlack", (0.085, 0.082, 0.080, 1.0), roughness=0.58, image=black_planks)
    mats["ochre_band"] = th.make_mat("HermOchreBand", (0.82, 0.58, 0.22, 1.0), roughness=0.50, image=ochre_planks)
    mats["copper_bottom"] = th.make_mat("HermCopperBottom", (0.28, 0.20, 0.14, 1.0), roughness=0.58, metallic=0.30)
    mats["royal_blue"] = th.make_mat("HermRoyalBlue", (0.10, 0.26, 0.62, 1.0), roughness=0.44)
    mats["gold_leaf"] = th.make_mat("HermGoldLeaf", (0.90, 0.70, 0.20, 1.0), roughness=0.28, metallic=0.80)
    mats["mullion_win"] = th.make_mat("HermMullionWin", (0.95, 0.95, 0.95, 1.0), roughness=0.28, image=win_img)
    mats["royal_crest"] = th.make_mat("HermRoyalCrest", (0.95, 0.95, 0.95, 1.0), roughness=0.42, image=crest_img)
    mats["nameplate"] = th.make_mat("HermNameplate", (0.95, 0.95, 0.95, 1.0), roughness=0.40, image=name_img)
    mats["bulwark_red"] = th.make_mat("HermBulwarkRed", (0.50, 0.085, 0.065, 1.0), roughness=0.58)
    mats["oak_dark"] = th.make_mat("HermOakDark", (0.16, 0.10, 0.055, 1.0), roughness=0.68)
    mats["deck_plank"] = th.make_mat("HermDeckPlank", (0.56, 0.45, 0.30, 1.0), roughness=0.70, image=deck_planks)
    mats["spruce"] = th.make_mat("HermSpruce", (0.58, 0.39, 0.18, 1.0), roughness=0.46, image=spruce_img)
    mats["black_spar"] = th.make_mat("HermBlackSpar", (0.07, 0.07, 0.075, 1.0), roughness=0.55)
    mats["rigging"] = th.make_mat("HermRigging", (0.065, 0.06, 0.055, 1.0), roughness=0.80)
    mats["rope"] = th.make_mat("HermRope", (0.52, 0.42, 0.27, 1.0), roughness=0.88)
    mats["iron"] = th.make_mat("HermIron", (0.11, 0.12, 0.13, 1.0), roughness=0.42, metallic=0.85)
    mats["brass"] = th.make_mat("HermBrass", (0.82, 0.64, 0.24, 1.0), roughness=0.26, metallic=0.88)
    mats["lantern_glow"] = th.make_mat("HermLanternGlow", (1.0, 0.87, 0.50, 1.0), roughness=0.18, metallic=0.05)
    mats["cabin_glass"] = th.make_mat("HermCabinGlass", (0.09, 0.17, 0.24, 1.0), roughness=0.10, metallic=0.65)
    mats["boat_white"] = th.make_mat("HermBoatWhite", (0.90, 0.88, 0.82, 1.0), roughness=0.55)
    mats["compass_card"] = th.make_mat("HermCompassCard", (0.93, 0.88, 0.76, 1.0), roughness=0.30, image=compass_img)
    return mats


# Hull longitudinal envelope: y in [-18.0 (stern), +17.6 (bow)] -> ~35.6m hull!
Y_STERN = -18.0
Y_BOW = 17.6
MAX_HB = 4.65


def herm_half_beam(y: float) -> float:
    """Sleek 1779 French Concorde-class frigate lines: fast entry, long parallel midships, graceful stern."""
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    if t < 0.54:
        u = t / 0.54
        return 2.65 + (MAX_HB - 2.65) * (math.sin(u * math.pi * 0.5) ** 0.78)
    u = (t - 0.54) / 0.46
    return MAX_HB * max(0.0, (1.0 - u ** 1.92) ** 0.56)


def herm_sheer_z(y: float) -> float:
    """Smooth continuous sweeping 18th-century French frigate sheer (ZERO kinks!)."""
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    aft_rise = 1.65 * ((max(0.0, 0.60 - t) / 0.60) ** 1.75)
    fwd_rise = 0.92 * ((max(0.0, t - 0.55) / 0.45) ** 1.75)
    return 3.45 + aft_rise + fwd_rise


def herm_keel_z(t: float) -> float:
    if t < 0.10:
        return -3.40 + 2.10 * ((0.10 - t) / 0.10) ** 1.6
    if t > 0.84:
        return -3.40 + 3.85 * ((t - 0.84) / 0.16) ** 1.45
    return -3.40 - 0.15 * math.sin(((t - 0.10) / 0.74) * math.pi)


def herm_hull_w(y: float, u: float) -> float:
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    hb = herm_half_beam(y)
    if u < 0.10:
        return hb * (u / 0.10) * 0.28
    if u < 0.54:
        v = (u - 0.10) / 0.44
        return hb * (0.28 + 0.72 * (math.sin(v * math.pi * 0.5) ** 0.76))
    # Subtle, elegant 18th-century frigate tumblehome
    v = (u - 0.54) / 0.46
    tumble = 0.22 * (1.0 - 0.55 * smoothstep(0.25, 0.90, t))
    return max(0.50, hb * (1.0 - tumble * (v ** 1.25)))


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


def add_stern_plaque(name, x_center, y_pos, z_center, width, height, mat):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    v0 = bm.verts.new((x_center - hw, y_pos, z_center - hh))
    v1 = bm.verts.new((x_center + hw, y_pos, z_center - hh))
    v2 = bm.verts.new((x_center + hw, y_pos, z_center + hh))
    v3 = bm.verts.new((x_center - hw, y_pos, z_center + hh))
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


def add_curved_strake(name, u_val, thickness_x, height_z, mat, y_start=Y_STERN, y_end=Y_BOW, steps=34):
    for side_idx, side in enumerate((-1, 1)):
        bm = bmesh.new()
        rings = []
        for i in range(steps + 1):
            frac = i / steps
            y = y_start + (y_end - y_start) * frac
            t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
            kz = herm_keel_z(t)
            sz = herm_sheer_z(y)
            z = kz + (sz - kz) * u_val
            w = herm_hull_w(y, u_val)
            x_in = side * max(0.0, w - 0.05)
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


def build_hermione_hull(mats):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_y = 44
    n_u = 18

    ys = [Y_STERN + (Y_BOW - Y_STERN) * (i / n_y) for i in range(n_y + 1)]
    port_grid, stbd_grid = [], []

    for i, y in enumerate(ys):
        t = i / n_y
        sz = herm_sheer_z(y)
        kz = herm_keel_z(t)
        p_row, s_row = [], []
        for j in range(n_u + 1):
            u = j / n_u
            z = kz + (sz - kz) * u
            w = 0.0 if i == n_y else herm_hull_w(y, u)
            p_row.append(bm.verts.new((-w, y, z)))
            s_row.append(bm.verts.new((w, y, z)))
        port_grid.append(p_row)
        stbd_grid.append(s_row)

    bm.verts.ensure_lookup_table()
    # Material indices: 0 = hull_black, 1 = copper_bottom, 2 = ochre_band, 3 = royal_blue, 4 = gold_leaf
    for i in range(n_y):
        t0, t1 = i / n_y, (i + 1) / n_y
        for j in range(n_u):
            u0, u1 = j / n_u, (j + 1) / n_u
            f1 = bm.faces.new((stbd_grid[i][j], stbd_grid[i + 1][j], stbd_grid[i + 1][j + 1], stbd_grid[i][j + 1]))
            f2 = bm.faces.new((port_grid[i][j], port_grid[i][j + 1], port_grid[i + 1][j + 1], port_grid[i + 1][j]))
            u_mid = (j + 0.5) / n_u
            t_mid = (i + 0.5) / n_y
            if u_mid < 0.36:
                m_idx = 1  # Copper-sheathed lower hull below waterline
            elif 0.62 <= u_mid <= 0.84:
                m_idx = 2  # Iconic French 1779 broad yellow-ochre gunport band!
            elif u_mid > 0.84:
                m_idx = 3  # Full-length Royal Blue upper bulwark rail (Photos 1, 2, 3 & 5!)
            else:
                m_idx = 0  # Pitch-black tarred frigate planking
            f1.material_index = m_idx
            f2.material_index = m_idx

            uv_s = ((t0 * 4.2, u0 * 1.6), (t1 * 4.2, u0 * 1.6), (t1 * 4.2, u1 * 1.6), (t0 * 4.2, u1 * 1.6))
            uv_p = ((t0 * 4.2, u0 * 1.6), (t0 * 4.2, u1 * 1.6), (t1 * 4.2, u1 * 1.6), (t1 * 4.2, u0 * 1.6))
            for loop, uv in zip(f1.loops, uv_s):
                loop[uv_layer].uv = uv
            for loop, uv in zip(f2.loops, uv_p):
                loop[uv_layer].uv = uv

    # Close royal-blue & black stern transom at i = 0
    for j in range(n_u):
        u0, u1 = j / n_u, (j + 1) / n_u
        ft = bm.faces.new((port_grid[0][j], stbd_grid[0][j], stbd_grid[0][j + 1], port_grid[0][j + 1]))
        u_mid = (j + 0.5) / n_u
        ft.material_index = 3 if u_mid > 0.56 else (1 if u_mid < 0.36 else 0)
        for loop, uv in zip(ft.loops, ((0.0, u0), (1.0, u0), (1.0, u1), (0.0, u1))):
            loop[uv_layer].uv = uv

    for i in range(n_y):
        fb = bm.faces.new((port_grid[i][0], port_grid[i + 1][0], stbd_grid[i + 1][0], stbd_grid[i][0]))
        fb.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HermioneHullMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HermioneHull", mesh)
    for m_key in ("hull_black", "copper_bottom", "ochre_band", "royal_blue", "gold_leaf"):
        obj.data.materials.append(mats[m_key])
    bpy.context.collection.objects.link(obj)
    smooth_obj(obj)

    # Inner red bulwark lining
    bm_in = bmesh.new()
    for side in (-1, 1):
        in_grid = []
        for i, y in enumerate(ys):
            t = i / n_y
            sz = herm_sheer_z(y)
            kz = herm_keel_z(t)
            row = []
            for j in range(12, n_u + 1):
                u = j / n_u
                z = kz + (sz - kz) * u
                w = 0.0 if i == n_y else max(0.0, herm_hull_w(y, u) - 0.24)
                row.append(bm_in.verts.new((side * w, y, z)))
            in_grid.append(row)
        for i in range(n_y):
            for k in range(len(in_grid[i]) - 1):
                if side > 0:
                    bm_in.faces.new((in_grid[i][k], in_grid[i][k + 1], in_grid[i + 1][k + 1], in_grid[i + 1][k]))
                else:
                    bm_in.faces.new((in_grid[i][k], in_grid[i + 1][k], in_grid[i + 1][k + 1], in_grid[i][k + 1]))
    bmesh.ops.recalc_face_normals(bm_in, faces=bm_in.faces)
    in_mesh = bpy.data.meshes.new("HermioneInnerBulwarkMesh")
    bm_in.to_mesh(in_mesh)
    bm_in.free()
    in_obj = bpy.data.objects.new("HermioneInnerBulwark", in_mesh)
    in_obj.data.materials.append(mats["bulwark_red"])
    bpy.context.collection.objects.link(in_obj)

    # Projecting black wales, gold molding rails & oak caprail along smooth sheer!
    add_curved_strake("MainWale", 0.56, 0.14, 0.34, mats["hull_black"])
    add_curved_strake("GoldSheerLower", 0.81, 0.08, 0.10, mats["gold_leaf"])
    add_curved_strake("GoldSheerUpper", 0.90, 0.08, 0.09, mats["gold_leaf"])
    add_curved_strake("BulwarkCaprail", 0.995, 0.12, 0.18, mats["oak_dark"])

    # External keel, stempost & sternpost
    make_smooth_spar("MainKeel", (0, -17.3, -3.55), (0, 14.5, -3.55), 0.34, 0.34, mats["copper_bottom"], segments=10)
    make_smooth_spar("StemPost", (0, 14.5, -3.40), (0, 17.85, 4.35), 0.30, 0.22, mats["hull_black"], segments=10)
    make_smooth_spar("SternPost", (0, -17.3, -3.45), (0, -18.05, 3.10), 0.30, 0.24, mats["hull_black"], segments=10)

    # Solid UV-mapped caulked wooden weather decks (Upper Deck + raised Quarterdeck + Forecastle)
    def build_solid_deck(name, y0, y1, z_base, slope=0.0):
        bm_d = bmesh.new()
        uv_d = bm_d.loops.layers.uv.new("UVMap")
        steps = 20
        row_l, row_r = [], []
        ws, yvals = [], []
        for s in range(steps + 1):
            yy = y0 + (y1 - y0) * (s / steps)
            t = max(0.0, min(1.0, (yy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz = herm_sheer_z(yy)
            kz = herm_keel_z(t)
            z = z_base + slope * (yy - y0)
            u_est = max(0.2, min(0.95, (z - kz) / max(0.5, sz - kz)))
            w = max(0.05, herm_hull_w(yy, u_est) - 0.06)
            ws.append(w)
            yvals.append(yy)
            row_l.append(bm_d.verts.new((-w, yy, z)))
            row_r.append(bm_d.verts.new((w, yy, z)))
        for s in range(steps):
            f = bm_d.faces.new((row_l[s], row_r[s], row_r[s + 1], row_l[s + 1]))
            uv_coords = (
                (-ws[s] * 0.38, yvals[s] * 0.20),
                (ws[s] * 0.38, yvals[s] * 0.20),
                (ws[s + 1] * 0.38, yvals[s + 1] * 0.20),
                (-ws[s + 1] * 0.38, yvals[s + 1] * 0.20),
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

    build_solid_deck("MainWeatherDeck", -17.9, 17.4, 2.75, slope=0.025)
    build_solid_deck("QuarterDeck", -17.9, -4.8, 3.65, slope=-0.03)
    build_solid_deck("ForecastleDeck", 9.8, 17.4, 3.55, slope=0.04)

    # Quarterdeck & Forecastle rails (sized strictly inside hull!)
    qd_w = herm_hull_w(-4.8, 0.88) * 2.0 - 0.55
    add_box("QuarterdeckBulkhead", (0, -4.85, 3.22), (qd_w, 0.18, 0.92), mats["bulwark_red"])
    add_box("QuarterdeckRail", (0, -4.85, 4.35), (qd_w - 0.12, 0.14, 0.12), mats["oak_dark"])
    for bx in (-3.2, -2.4, -1.6, -0.8, 0.8, 1.6, 2.4, 3.2):
        if abs(bx) < qd_w * 0.46:
            make_smooth_spar(f"QDRailPost_{bx:.1f}", (bx, -4.85, 3.65), (bx, -4.85, 4.33), 0.045, 0.038, mats["gold_leaf"], segments=8)

    # Main waist ship's longboat (chaloupe) stowed on skids + grating hatches + capstan!
    add_box("MainHatchCoaming", (0, 2.8, 3.00), (2.40, 3.20, 0.34), mats["oak_dark"])
    for gx in (-0.9, -0.6, -0.3, 0.0, 0.3, 0.6, 0.9):
        add_box(f"HatchBar_{gx:.1f}", (gx, 2.8, 3.19), (0.07, 2.95, 0.05), mats["spruce"])
    # Stowed white ship's boat in waist
    add_box("LaunchHull", (0, 3.4, 3.55), (1.75, 5.20, 0.72), mats["boat_white"])
    add_box("LaunchRim", (0, 3.4, 3.92), (1.82, 5.30, 0.10), mats["oak_dark"])
    make_smooth_spar("Capstan", (0, -2.4, 2.80), (0, -2.4, 3.85), 0.34, 0.28, mats["oak_dark"], segments=16)

    # =========================================================================
    # FRIGATE HELM STATION ON QUARTERDECK: Compass Binnacle + DOUBLE Ship's Wheel!
    # =========================================================================
    add_box("BinnacleCabinet", (0.0, -7.25, 4.22), (0.78, 0.52, 1.05), mats["oak_dark"])
    add_box("BinnacleCap", (0.0, -7.25, 4.78), (0.86, 0.58, 0.09), mats["gold_leaf"])
    make_smooth_spar("CompassBowl", (0.0, -7.28, 4.80), (0.0, -7.28, 4.96), 0.25, 0.25, mats["brass"], segments=16)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.22, depth=0.02, location=(0.0, -7.28, 4.97))
    comp_card = bpy.context.active_object
    comp_card.name = "CompassRoseDial"
    comp_card.data.materials.append(mats["compass_card"])
    add_box("BinnacleHood", (0.0, -7.06, 5.06), (0.50, 0.07, 0.26), mats["brass"])

    add_box("WheelStandFwd", (0.0, -8.05, 4.24), (0.24, 0.16, 1.12), mats["oak_dark"])
    add_box("WheelStandAft", (0.0, -8.85, 4.24), (0.24, 0.16, 1.12), mats["oak_dark"])
    make_smooth_spar("WheelDrum", (0.0, -8.05, 4.65), (0.0, -8.85, 4.65), 0.16, 0.16, mats["rope"], segments=16)

    # Articulated DOUBLE Frigate Ship's Wheel (HelmWheelPivot)!
    wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
    wheel_piv.location = (0.0, -8.92, 4.65)
    bpy.context.collection.objects.link(wheel_piv)

    for w_off, tag in ((0.0, "Aft"), (0.94, "Fwd")):
        hub = make_smooth_spar(f"WheelHub_{tag}", (0.0, w_off - 0.09, 0.0), (0.0, w_off + 0.09, 0.0), 0.13, 0.13, mats["brass"], segments=16)
        hub.parent = wheel_piv
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.62, minor_radius=0.048, major_segments=24, minor_segments=10,
            location=(0.0, w_off, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
        )
        rim = bpy.context.active_object
        rim.name = f"WheelRim_{tag}"
        rim.data.materials.append(mats["oak_dark"])
        smooth_obj(rim)
        rim.parent = wheel_piv
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.56, minor_radius=0.018, major_segments=24, minor_segments=8,
            location=(0.0, w_off, 0.0), rotation=(math.radians(90.0), 0.0, 0.0),
        )
        ring = bpy.context.active_object
        ring.name = f"WheelRing_{tag}"
        ring.data.materials.append(mats["brass"])
        smooth_obj(ring)
        ring.parent = wheel_piv
        for s_idx in range(8):
            ang = s_idx * (math.pi * 2.0 / 8.0)
            sx, sz = math.sin(ang), math.cos(ang)
            spoke = make_smooth_spar(
                f"WheelSpoke_{tag}_{s_idx}",
                (sx * 0.11, w_off, sz * 0.11), (sx * 0.80, w_off, sz * 0.80),
                0.026, 0.020, mats["spruce"], segments=10,
            )
            spoke.parent = wheel_piv
            if s_idx == 0:
                king = make_smooth_spar(
                    f"WheelKing_{tag}", (0.0, w_off, 0.66), (0.0, w_off, 0.82),
                    0.032, 0.026, mats["brass"], segments=12,
                )
                king.parent = wheel_piv

    # =========================================================================
    # PHOTO 4 ROYAL-BLUE & GOLD STERN GALLERY:
    # 8 white-mullioned windows, 'L'HERMIONE' gold nameplate, crowned Royal Arms & central lantern!
    # =========================================================================
    add_box("SternCrownArch", (0, -18.08, 5.18), (4.65, 0.20, 0.24), mats["gold_leaf"])
    add_box("SternUpperMold", (0, -18.10, 4.78), (4.85, 0.18, 0.16), mats["gold_leaf"])
    add_box("SternLowerMold", (0, -18.10, 3.72), (5.05, 0.22, 0.18), mats["gold_leaf"])
    add_box("SternBottomMold", (0, -18.10, 2.90), (4.80, 0.18, 0.16), mats["gold_leaf"])
    # Crisp gold-on-royal-blue 'L'HERMIONE' nameplate below the 8 windows (Photo 4!)
    add_stern_plaque("SternNamePlaque", 0.0, -18.14, 3.30, 3.10, 0.56, mats["nameplate"])
    # Crowned Royal French Coat of Arms (3 fleurs-de-lis) above the 8 windows (Photo 4!)
    add_stern_plaque("SternRoyalCrest", 0.0, -18.15, 4.96, 0.92, 0.92, mats["royal_crest"])
    # 8 white-mullioned stern cabin windows separated by gold pilasters (Photo 4!)
    for idx_w, wx in enumerate((-2.02, -1.45, -0.87, -0.29, 0.29, 0.87, 1.45, 2.02)):
        add_stern_plaque(f"SternWin_{idx_w}", wx, -18.13, 4.24, 0.48, 0.82, mats["mullion_win"])
        add_box(f"SternPilaster_{idx_w}", (wx + 0.29, -18.09, 4.24), (0.08, 0.12, 0.92), mats["gold_leaf"])
    # Twin gilded royal-blue quarter-galleries (bouteilles)
    for side in (-1, 1):
        add_box(f"QuarterGallery_{side}", (side * 2.52, -16.65, 4.25), (0.40, 2.45, 1.15), mats["royal_blue"])
        add_box(f"QuarterGalleryTrimTop_{side}", (side * 2.58, -16.65, 4.86), (0.46, 2.55, 0.15), mats["gold_leaf"])
        add_box(f"QuarterGalleryTrimBot_{side}", (side * 2.58, -16.65, 3.64), (0.46, 2.55, 0.15), mats["gold_leaf"])
    # Single proud gilded frigate stern lantern centered atop the arched taffrail (Photo 4!)
    make_smooth_spar("SternLantPost", (0.0, -18.05, 5.26), (0.0, -18.28, 5.72), 0.055, 0.045, mats["gold_leaf"], segments=10)
    make_smooth_spar("SternLantGlass", (0.0, -18.28, 5.72), (0.0, -18.28, 6.42), 0.26, 0.30, mats["lantern_glow"], segments=12)
    make_smooth_spar("SternLantCap", (0.0, -18.28, 6.42), (0.0, -18.28, 6.84), 0.33, 0.06, mats["gold_leaf"], segments=12)

    # Stern Ensign Staff cleanly mounted atop the taffrail!
    make_smooth_spar("SternEnsignStaff", (0.42, -17.95, 5.28), (0.50, -21.20, 9.10), 0.06, 0.032, mats["spruce"], segments=10)

    # 13 Dark-framed Gunports + 12-pounder black iron cannons per side in the yellow-ochre band (Photo 1 & 5!)
    for side in (-1, 1):
        for idx in range(13):
            gy = -12.6 + idx * 2.15
            t_g = max(0.0, min(1.0, (gy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz_g = herm_sheer_z(gy)
            kz_g = herm_keel_z(t_g)
            gz = kz_g + (sz_g - kz_g) * 0.72
            hb_g = herm_hull_w(gy, 0.72)
            add_box(f"Gunport_{side}_{idx}", (side * (hb_g + 0.02), gy, gz), (0.14, 0.76, 0.66), mats["hull_black"])
            make_smooth_spar(
                f"Cannon_{side}_{idx}",
                (side * (hb_g - 0.55), gy, gz - 0.04),
                (side * (hb_g + 0.75), gy, gz - 0.02),
                0.11, 0.072, mats["iron"], segments=10,
            )

    # Twin stowed black iron bower anchors at the catheads (Photo 2 & 5!)
    for side in (-1, 1):
        make_smooth_spar(f"AnchorShank_{side}", (side * 3.15, 15.6, 4.25), (side * 3.25, 14.6, 2.35), 0.07, 0.06, mats["iron"], segments=8)
        make_smooth_spar(f"AnchorStock_{side}", (side * 2.65, 15.6, 4.05), (side * 3.65, 15.6, 4.05), 0.08, 0.07, mats["oak_dark"], segments=8)
        make_smooth_spar(f"AnchorFluke_{side}", (side * 3.25, 15.2, 2.70), (side * 3.25, 14.0, 2.70), 0.06, 0.06, mats["iron"], segments=8)

    # Curved French Beakhead (Guibre) & Golden Lion Figurehead (Lion d'or!)
    make_smooth_spar("BeakheadKnee", (0, 17.1, 2.35), (0, 21.6, 4.45), 0.34, 0.14, mats["hull_black"], segments=12)
    make_smooth_spar("BeakheadGoldRailL", (-1.15, 16.9, 3.85), (-0.18, 21.3, 4.65), 0.10, 0.06, mats["gold_leaf"], segments=10)
    make_smooth_spar("BeakheadGoldRailR", (1.15, 16.9, 3.85), (0.18, 21.3, 4.65), 0.10, 0.06, mats["gold_leaf"], segments=10)
    # Sculpted Golden Lion Figurehead perched proudly on the stem!
    make_smooth_spar("LionBody", (0, 20.6, 4.15), (0, 22.1, 5.05), 0.32, 0.24, mats["gold_leaf"], segments=12)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.34, location=(0, 22.25, 5.20))
    lion_head = bpy.context.active_object
    lion_head.name = "GoldenLionHead"
    lion_head.data.materials.append(mats["gold_leaf"])
    smooth_obj(lion_head)
    add_box("CatheadPort", (-2.65, 15.6, 4.35), (1.35, 0.28, 0.28), mats["oak_dark"])
    add_box("CatheadStbd", (2.65, 15.6, 4.35), (1.35, 0.28, 0.28), mats["oak_dark"])

    # External chainwales (porte-haubans) flush on hull under each shroud + backstay bank (wide Fore-to-Main spacing!)
    for name, cy, clen, uz in (("Fore", 10.2, 5.2, 0.82), ("Main", -4.0, 6.0, 0.82), ("Mizzen", -12.8, 4.4, 0.82)):
        t_c = max(0.0, min(1.0, (cy - Y_STERN) / (Y_BOW - Y_STERN)))
        cz = herm_keel_z(t_c) + (herm_sheer_z(cy) - herm_keel_z(t_c)) * uz
        cx = herm_hull_w(cy, uz) + 0.24
        for side in (-1, 1):
            add_box(f"{name}Chainwale_{side}", (side * cx, cy, cz), (0.68, clen, 0.16), mats["hull_black"])

    # RudderPivot (local-space blade with iron pintle straps)
    rud_piv = bpy.data.objects.new("RudderPivot", None)
    rud_piv.location = (0.0, -17.55, 0.0)
    bpy.context.collection.objects.link(rud_piv)
    rud_blade = add_box("RudderBlade", (0.0, -0.68, -0.65), (0.24, 1.38, 5.40), mats["oak_dark"])
    rud_blade.parent = rud_piv
    for rz in (-2.5, -1.2, 0.1, 1.4):
        strap = add_box(f"RudderStrap_{rz:.1f}", (0.0, -0.58, rz), (0.30, 1.15, 0.11), mats["iron"])
        strap.parent = rud_piv


def build_hermione_rigging(mats):
    """Builds 1779 French 3-masted full-rigged frigate masting, fighting tops, ratlines & 10 articulated local-space pivots."""
    # Long Bowsprit + Jib-boom + Dolphin Striker (martingale)
    make_smooth_spar("Bowsprit", (0, 14.8, 3.55), (0, 24.5, 8.65), 0.32, 0.20, mats["spruce"], segments=16)
    make_smooth_spar("JibBoom", (0, 22.8, 7.75), (0, 31.2, 12.10), 0.18, 0.09, mats["spruce"], segments=14)
    make_smooth_spar("DolphinStriker", (0, 24.3, 8.55), (0, 24.1, 5.65), 0.08, 0.05, mats["black_spar"], segments=10)
    th.make_spar("MartingaleStay", (0, 30.8, 11.90), (0, 24.1, 5.70), 0.018, 0.016, mats["rigging"], segments=5)
    th.make_spar("Bobstay", (0, 17.6, 1.25), (0, 24.1, 8.35), 0.028, 0.025, mats["rigging"], segments=6)

    def build_frigate_top(prefix, y_pos, z_pos, width_x, depth_y):
        add_box(f"{prefix}TopFloor", (0, y_pos, z_pos), (width_x, depth_y, 0.14), mats["black_spar"])
        add_box(f"{prefix}TopRimAft", (0, y_pos - depth_y * 0.48, z_pos + 0.14), (width_x, 0.12, 0.18), mats["black_spar"])
        add_box(f"{prefix}TopRimL", (-width_x * 0.48, y_pos, z_pos + 0.12), (0.12, depth_y, 0.14), mats["black_spar"])
        add_box(f"{prefix}TopRimR", (width_x * 0.48, y_pos, z_pos + 0.12), (0.12, depth_y, 0.14), mats["black_spar"])

    def build_crosstrees(prefix, y_pos, z_pos, span_x):
        add_box(f"{prefix}XTree1", (0, y_pos - 0.18, z_pos), (span_x, 0.10, 0.09), mats["black_spar"])
        add_box(f"{prefix}XTree2", (0, y_pos + 0.18, z_pos), (span_x, 0.10, 0.09), mats["black_spar"])

    # 1. Foremast (y = +11.4) — positioned forward for authentic wide Fore-to-Main staysail bay!
    make_smooth_spar("ForeLowerMast", (0, 11.4, 2.7), (0, 11.4, 18.8), 0.36, 0.24, mats["spruce"], segments=18)
    build_frigate_top("Fore", 11.4, 17.5, 3.10, 2.15)
    make_smooth_spar("ForeTopMast", (0, 11.52, 17.2), (0, 11.52, 28.8), 0.21, 0.12, mats["spruce"], segments=14)
    build_crosstrees("ForeTG", 11.52, 27.6, 1.95)
    make_smooth_spar("ForeTopgallantMast", (0, 11.56, 27.4), (0, 11.56, 36.2), 0.11, 0.045, mats["spruce"], segments=12)

    # 2. Mainmast (y = -2.8) — authentically aft of midships (matching Photo 1!)
    make_smooth_spar("MainLowerMast", (0, -2.8, 2.7), (0, -2.95, 21.4), 0.42, 0.28, mats["spruce"], segments=18)
    build_frigate_top("Main", -2.95, 19.9, 3.60, 2.45)
    make_smooth_spar("MainTopMast", (0, -2.82, 19.6), (0, -2.95, 33.2), 0.24, 0.135, mats["spruce"], segments=14)
    build_crosstrees("MainTG", -2.95, 31.8, 2.25)
    make_smooth_spar("MainTopgallantMast", (0, -2.90, 31.6), (0, -2.98, 41.5), 0.12, 0.050, mats["spruce"], segments=12)

    # 3. Mizzenmast (y = -11.8)
    make_smooth_spar("MizzenLowerMast", (0, -11.8, 3.5), (0, -12.0, 17.4), 0.28, 0.18, mats["spruce"], segments=16)
    build_frigate_top("Miz", -12.0, 16.2, 2.45, 1.75)
    make_smooth_spar("MizzenTopMast", (0, -11.9, 15.9), (0, -12.0, 25.4), 0.16, 0.095, mats["spruce"], segments=14)
    build_crosstrees("MizTG", -12.0, 24.4, 1.55)
    make_smooth_spar("MizzenTopgallantMast", (0, -11.98, 24.2), (0, -12.04, 31.2), 0.085, 0.038, mats["spruce"], segments=12)

    # Standing rigging: dense lower shrouds + ratlines, topmast shrouds + ratlines, backstays + iron chainplates!
    def add_shroud_bank(prefix, mast_y, hounds_z, top_z, tg_z, chain_ys, cw_y, n_rat, top_w):
        uz = 0.82
        t_c = max(0.0, min(1.0, (cw_y - Y_STERN) / (Y_BOW - Y_STERN)))
        chain_z = herm_keel_z(t_c) + (herm_sheer_z(cw_y) - herm_keel_z(t_c)) * uz + 0.04
        chain_x = herm_hull_w(cw_y, uz) + 0.36
        hull_anchor_z = chain_z - 1.25
        for side in (-1, 1):
            for idx, cy in enumerate(chain_ys):
                th.make_spar(
                    f"{prefix}Shroud_{side}_{idx}",
                    (side * chain_x, cy, chain_z),
                    (side * 0.24, mast_y - idx * 0.06, hounds_z),
                    0.022, 0.019, mats["rigging"], segments=5,
                )
                # Deadeye (cap-de-mouton) & iron chainplate (cadène) bolting each shroud down into the hull
                hx_low = herm_hull_w(cy, 0.64) - 0.02
                th.make_spar(
                    f"{prefix}Chainplate_{side}_{idx}",
                    (side * hx_low, cy, hull_anchor_z),
                    (side * chain_x, cy, chain_z + 0.06),
                    0.024, 0.024, mats["iron"], segments=4,
                )
            for r in range(n_rat):
                fr = 0.05 + 0.88 * (r / max(1, n_rat - 1))
                p0 = (
                    side * (chain_x * (1 - fr) + 0.24 * fr),
                    chain_ys[0] * (1 - fr) + mast_y * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                p1 = (
                    side * (chain_x * (1 - fr) + 0.24 * fr),
                    chain_ys[-1] * (1 - fr) + (mast_y - (len(chain_ys) - 1) * 0.06) * fr,
                    chain_z * (1 - fr) + hounds_z * fr,
                )
                th.make_spar(f"{prefix}Rat_{side}_{r}", p0, p1, 0.010, 0.010, mats["rope"], segments=4)

            # Topmast shrouds & ratlines
            top_ys = (mast_y + 0.22, mast_y - 0.30, mast_y - 0.82)
            for tidx, ty in enumerate(top_ys):
                th.make_spar(
                    f"{prefix}TopShroud_{side}_{tidx}",
                    (side * top_w, ty, hounds_z + 0.18),
                    (side * 0.12, mast_y - tidx * 0.04, top_z),
                    0.015, 0.013, mats["rigging"], segments=5,
                )
            for r in range(11):
                fr = 0.07 + 0.84 * (r / 10.0)
                q0 = (
                    side * (top_w * (1 - fr) + 0.12 * fr),
                    top_ys[0] * (1 - fr) + mast_y * fr,
                    (hounds_z + 0.18) * (1 - fr) + top_z * fr,
                )
                q1 = (
                    side * (top_w * (1 - fr) + 0.12 * fr),
                    top_ys[-1] * (1 - fr) + (mast_y - 0.08) * fr,
                    (hounds_z + 0.18) * (1 - fr) + top_z * fr,
                )
                th.make_spar(f"{prefix}TopRat_{side}_{r}", q0, q1, 0.008, 0.008, mats["rope"], segments=4)
            # Topmast & Topgallant Backstays anchored squarely on the aft end of the chainwale + chainplates
            bs1_y = chain_ys[-1] - 0.6
            bs2_y = chain_ys[-1] - 1.2
            th.make_spar(f"{prefix}Backstay1_{side}", (side * chain_x, bs1_y, chain_z), (side * 0.12, mast_y, top_z), 0.016, 0.014, mats["rigging"], segments=5)
            th.make_spar(f"{prefix}Backstay2_{side}", (side * chain_x, bs2_y, chain_z), (side * 0.08, mast_y, tg_z), 0.012, 0.011, mats["rigging"], segments=5)
            for bidx, by_bs in enumerate((bs1_y, bs2_y)):
                hx_bs = herm_hull_w(by_bs, 0.64) - 0.02
                th.make_spar(
                    f"{prefix}BsChainplate_{side}_{bidx}",
                    (side * hx_bs, by_bs, hull_anchor_z),
                    (side * chain_x, by_bs, chain_z + 0.05),
                    0.020, 0.020, mats["iron"], segments=4,
                )

    add_shroud_bank("Fore", 11.4, 17.5, 27.6, 34.8, [12.4, 11.6, 10.8, 10.0, 9.2], 10.2, 20, 1.48)
    add_shroud_bank("Main", -2.90, 19.9, 31.8, 39.8, [-1.4, -2.4, -3.4, -4.4, -5.4], -4.0, 22, 1.72)
    add_shroud_bank("Miz", -11.95, 16.2, 24.4, 30.2, [-11.0, -11.8, -12.6, -13.4], -12.8, 16, 1.18)

    # Heavy frigate forestays, jib stays & mainstays (supporting the 2 between-mast staysails!)
    th.make_spar("ForeStay", (0, 21.8, 7.20), (0, 11.4, 17.6), 0.036, 0.032, mats["rigging"], segments=6)
    th.make_spar("InnerJibStay", (0, 26.8, 9.85), (0, 11.52, 27.7), 0.022, 0.020, mats["rigging"], segments=5)
    th.make_spar("OuterJibStay", (0, 30.8, 11.90), (0, 11.56, 34.8), 0.018, 0.016, mats["rigging"], segments=5)
    th.make_spar("MainStay", (0, 11.4, 4.4), (0, -2.95, 20.0), 0.042, 0.036, mats["rigging"], segments=6)
    th.make_spar("MainTopStay", (0, 11.4, 17.7), (0, -2.95, 31.9), 0.024, 0.022, mats["rigging"], segments=5)
    th.make_spar("MainTGStay", (0, 11.52, 27.8), (0, -2.98, 39.8), 0.016, 0.015, mats["rigging"], segments=5)
    th.make_spar("MizzenStay", (0, -2.8, 5.0), (0, -12.0, 16.3), 0.026, 0.024, mats["rigging"], segments=5)
    th.make_spar("MizzenTopStay", (0, -2.95, 20.1), (0, -12.0, 24.5), 0.016, 0.015, mats["rigging"], segments=5)

    # 9 Articulated Square Yard Pivots + Spanker Boom Pivot
    def make_yard_pivot(name, loc, half_span, r_mid, r_tip):
        piv = bpy.data.objects.new(name, None)
        piv.location = loc
        bpy.context.collection.objects.link(piv)
        y_l = make_smooth_spar(f"{name}_L", (0.0, 0.0, 0.0), (-half_span, 0.0, 0.0), r_mid, r_tip, mats["black_spar"], segments=12)
        y_r = make_smooth_spar(f"{name}_R", (0.0, 0.0, 0.0), (half_span, 0.0, 0.0), r_mid, r_tip, mats["black_spar"], segments=12)
        y_l.parent = piv
        y_r.parent = piv
        return piv

    # Fore yards (y = +11.75)
    make_yard_pivot("HermForeLowerYardPivot", (0.0, 11.75, 16.25), 7.65, 0.16, 0.08)
    make_yard_pivot("HermForeTopYardPivot", (0.0, 11.82, 18.40), 5.65, 0.125, 0.062)
    make_yard_pivot("HermForeTgallYardPivot", (0.0, 11.84, 28.40), 3.75, 0.085, 0.042)

    # Main yards (y = -2.45, authentically aft of midships!)
    make_yard_pivot("HermMainLowerYardPivot", (0.0, -2.45, 18.45), 8.95, 0.19, 0.095)
    make_yard_pivot("HermMainTopYardPivot", (0.0, -2.42, 20.85), 6.55, 0.145, 0.072)
    make_yard_pivot("HermMainTgallYardPivot", (0.0, -2.44, 32.65), 4.35, 0.095, 0.048)

    # Mizzen yards (y = -11.65)
    make_yard_pivot("HermMizLowerYardPivot", (0.0, -11.65, 15.10), 6.10, 0.13, 0.065)
    make_yard_pivot("HermMizTopYardPivot", (0.0, -11.68, 17.00), 4.45, 0.10, 0.050)
    make_yard_pivot("HermMizTgallYardPivot", (0.0, -11.70, 25.10), 2.95, 0.072, 0.036)

    # Spanker (brigantine) boom & gaff on SEPARATE pivots so the wooden gaff twists cleanly with the sail!
    sp_piv = bpy.data.objects.new("HermSpankerBoomPivot", None)
    sp_piv.location = (0.0, -12.15, 6.20)
    bpy.context.collection.objects.link(sp_piv)
    sp_boom = make_smooth_spar("HermSpankerBoom", (0.0, 0.0, 0.0), (0.0, -9.20, 0.45), 0.11, 0.065, mats["spruce"], segments=12)
    sp_boom.parent = sp_piv

    sp_gaff_piv = bpy.data.objects.new("HermSpankerGaffPivot", None)
    sp_gaff_piv.location = (0.0, -12.15, 13.80)
    bpy.context.collection.objects.link(sp_gaff_piv)
    sp_gaff = make_smooth_spar("HermSpankerGaff", (0.0, 0.0, 0.0), (0.0, -7.20, 3.80), 0.095, 0.052, mats["spruce"], segments=12)
    sp_gaff.parent = sp_gaff_piv

    # Spritsail yard ("Vergue de civadière") slung right under the bowsprit cap
    sprit_piv = bpy.data.objects.new("HermSpritYardPivot", None)
    sprit_piv.location = (0.0, 23.60, 7.88)
    bpy.context.collection.objects.link(sprit_piv)
    sprit_yard = make_smooth_spar("HermSpritYard", (-5.40, 0.0, 0.0), (5.40, 0.0, 0.0), 0.095, 0.060, mats["black_spar"], segments=12)
    sprit_yard.parent = sprit_piv


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_hermione_materials()
    build_hermione_hull(mats)
    build_hermione_rigging(mats)

    # Apply true 1:1 Rochefort historical scale (35.6m * 1.242 = 44.2m hull, 11.24m beam, ~65m LOA, ~50m masthead!)
    REAL_SCALE = 1.242
    bpy.context.view_layer.update()
    # Scale every root object (objects with no parent) uniformly around origin, keeping local pivot axes intact
    for obj in list(bpy.data.objects):
        if obj.parent is None:
            obj.location = (obj.location.x * REAL_SCALE, obj.location.y * REAL_SCALE, obj.location.z * REAL_SCALE)
            obj.scale = (obj.scale.x * REAL_SCALE, obj.scale.y * REAL_SCALE, obj.scale.z * REAL_SCALE)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported L'Hermione 1779 (1:1 scale, 44.2m hull) to {OUT_GLB} ({os.path.getsize(OUT_GLB)} bytes)")


if __name__ == "__main__":
    main()
