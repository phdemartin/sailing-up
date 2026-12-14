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
    """Generates Duyfken's iconic upper bulwark painted Dutch red-white-blue frieze with timber frames."""
    w, h = 256, 128
    img = bpy.data.images.new(name="DuyfFriezeTex", width=w, height=h, alpha=True)
    px = [0.0] * (w * h * 4)
    for y in range(h):
        vf = y / h
        for x in range(w):
            # Subtle vertical oak frame ribs dividing the painted frieze
            in_rib = (x % 32) < 3
            if in_rib:
                r, g, b = (0.36, 0.22, 0.10)
            elif vf < 0.22:
                # Warm white lower band
                r, g, b = (0.86, 0.83, 0.76)
            elif vf < 0.58:
                # Dutch maritime blue center band
                r, g, b = (0.12, 0.24, 0.44)
            elif vf < 0.86:
                # Dutch vermilion red upper band
                r, g, b = (0.64, 0.14, 0.11)
            else:
                # Dark oak cap molding
                r, g, b = (0.28, 0.16, 0.08)
            grain = 0.03 * math.sin(x * 0.18 + y * 0.35)
            idx = (y * w + x) * 4
            px[idx] = max(0.0, min(1.0, r + grain))
            px[idx + 1] = max(0.0, min(1.0, g + grain))
            px[idx + 2] = max(0.0, min(1.0, b + grain))
            px[idx + 3] = 1.0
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


def make_duyfken_materials():
    # Warm golden-honey oiled Dutch oak matching real Duyfken replica photos!
    oak_img = make_plank_image(
        "DuyfOakPlanksTex", 512, 512,
        base_rgb=(0.54, 0.35, 0.175), seam_rgb=(0.14, 0.085, 0.042),
        n_planks=18, horizontal=True, seed=1606, treenails=True
    )
    deck_img = make_plank_image(
        "DuyfDeckPlanksTex", 512, 512,
        base_rgb=(0.56, 0.43, 0.27), seam_rgb=(0.12, 0.085, 0.052),
        n_planks=22, horizontal=False, seed=1607, treenails=True
    )
    frieze_img = make_dutch_frieze_image()
    spruce_img = make_plank_image(
        "DuyfSpruceTex", 256, 256,
        base_rgb=(0.52, 0.34, 0.16), seam_rgb=(0.34, 0.21, 0.095),
        n_planks=6, horizontal=False, seed=1609, treenails=False
    )
    compass_img = make_compass_image()

    mats = {}
    mats["oak_hull"] = th.make_mat("DuyfOakHull", (0.54, 0.35, 0.175, 1.0), roughness=0.62, image=oak_img)
    mats["oak_dark"] = th.make_mat("DuyfOakDark", (0.24, 0.145, 0.075, 1.0), roughness=0.68)
    mats["antifoul"] = th.make_mat("DuyfAntifoul", (0.22, 0.12, 0.075, 1.0), roughness=0.76)
    mats["tar_wale"] = th.make_mat("DuyfTarWale", (0.14, 0.088, 0.048, 1.0), roughness=0.66)
    mats["dutch_frieze"] = th.make_mat("DuyfDutchFrieze", (0.85, 0.85, 0.85, 1.0), roughness=0.56, image=frieze_img)
    mats["dutch_green"] = th.make_mat("DuyfDutchGreen", (0.14, 0.28, 0.18, 1.0), roughness=0.58)
    mats["dutch_ochre"] = th.make_mat("DuyfDutchOchre", (0.76, 0.56, 0.20, 1.0), roughness=0.42, metallic=0.22)
    mats["dutch_red"] = th.make_mat("DuyfDutchRed", (0.52, 0.095, 0.068, 1.0), roughness=0.56)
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
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    waist = 2.15
    aft_castle = 2.52 * (smoothstep(0.56, 0.0, t) ** 1.22)
    fwd_sheer = 0.96 * (smoothstep(0.62, 1.0, t) ** 1.45)
    return waist + aft_castle + fwd_sheer


def duyf_keel_z(t: float) -> float:
    if t < 0.12:
        return -2.10 + 1.30 * ((0.12 - t) / 0.12) ** 1.6
    if t > 0.82:
        return -2.10 + 2.55 * ((t - 0.82) / 0.18) ** 1.45
    return -2.10 - 0.12 * math.sin(((t - 0.12) / 0.70) * math.pi)


def duyf_hull_w(y: float, u: float) -> float:
    t = max(0.0, min(1.0, (y - Y_STERN) / (Y_BOW - Y_STERN)))
    hb = duyf_half_beam(y)
    if u < 0.08:
        return hb * (u / 0.08) * 0.30
    if u < 0.54:
        v = (u - 0.08) / 0.46
        return hb * (0.30 + 0.70 * (math.sin(v * math.pi * 0.5) ** 0.75))
    v = (u - 0.54) / 0.46
    tumble = 0.31 * (1.0 - 0.48 * smoothstep(0.35, 0.95, t))
    return hb * (1.0 - tumble * (v ** 1.26))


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
    # Material indices: 0 = oak_hull, 1 = antifoul, 2 = dutch_frieze (red-white-blue!), 3 = dutch_ochre, 4 = tar_wale
    for i in range(n_y):
        t0 = i / n_y
        t1 = (i + 1) / n_y
        for j in range(n_u):
            u0 = j / n_u
            u1 = (j + 1) / n_u
            f1 = bm.faces.new((stbd_grid[i][j], stbd_grid[i + 1][j], stbd_grid[i + 1][j + 1], stbd_grid[i][j + 1]))
            f2 = bm.faces.new((port_grid[i][j], port_grid[i][j + 1], port_grid[i + 1][j + 1], port_grid[i + 1][j]))
            u_mid = (j + 0.5) / n_u
            t_mid = (i + 0.5) / n_y
            if u_mid < 0.34:
                m_idx = 1
            elif u_mid >= 0.86 and t_mid < 0.56:
                m_idx = 2  # Iconic red-white-blue painted Dutch frieze on quarterdeck & poop!
            else:
                m_idx = 0  # Warm honey-gold weathered Dutch oak planking
            f1.material_index = m_idx
            f2.material_index = m_idx

            if m_idx == 2:
                # Map frieze cleanly vertically from 0..1 across the upper band (u in 0.86..1.0)
                fv0 = max(0.0, min(1.0, (u0 - 0.86) / 0.14))
                fv1 = max(0.0, min(1.0, (u1 - 0.86) / 0.14))
                uv_s = ((t0 * 4.5, fv0), (t1 * 4.5, fv0), (t1 * 4.5, fv1), (t0 * 4.5, fv1))
                uv_p = ((t0 * 4.5, fv0), (t0 * 4.5, fv1), (t1 * 4.5, fv1), (t1 * 4.5, fv0))
            else:
                uv_s = ((t0 * 2.8, u0 * 1.5), (t1 * 2.8, u0 * 1.5), (t1 * 2.8, u1 * 1.5), (t0 * 2.8, u1 * 1.5))
                uv_p = ((t0 * 2.8, u0 * 1.5), (t0 * 2.8, u1 * 1.5), (t1 * 2.8, u1 * 1.5), (t1 * 2.8, u0 * 1.5))
            for loop, uv in zip(f1.loops, uv_s):
                loop[uv_layer].uv = uv
            for loop, uv in zip(f2.loops, uv_p):
                loop[uv_layer].uv = uv

    # Close flat decorated Dutch stern transom at i = 0
    for j in range(n_u):
        u0, u1 = j / n_u, (j + 1) / n_u
        ft = bm.faces.new((port_grid[0][j], stbd_grid[0][j], stbd_grid[0][j + 1], port_grid[0][j + 1]))
        u_mid = (j + 0.5) / n_u
        ft.material_index = 4 if u_mid > 0.62 else 0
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

    # 3 crisp projecting dark oak rubbing wales + sheer rail + oak caprail
    add_curved_strake("LowerWale", 0.42, 0.085, 0.15, mats["tar_wale"])
    add_curved_strake("MidWale", 0.53, 0.080, 0.14, mats["tar_wale"])
    add_curved_strake("UpperWale", 0.65, 0.070, 0.12, mats["oak_dark"])
    add_curved_strake("FriezeBottomRail", 0.855, 0.065, 0.08, mats["oak_dark"], y_start=Y_STERN, y_end=0.8)
    add_curved_strake("BulwarkCaprail", 0.995, 0.085, 0.14, mats["oak_dark"])

    # External timber keel, stempost & sternpost
    make_smooth_spar("MainKeel", (0, -8.35, -2.20), (0, 6.20, -2.20), 0.24, 0.24, mats["antifoul"], segments=10)
    make_smooth_spar("StemPost", (0, 6.20, -2.05), (0, 8.55, 3.05), 0.22, 0.16, mats["oak_dark"], segments=10)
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

    # Quarterdeck & Poop bulkheads, balustrades & stairs
    add_box("QuarterdeckBulkhead", (0, -1.82, 2.02), (4.65, 0.16, 0.96), mats["dutch_red"])
    add_box("QuarterdeckDoor", (0, -1.73, 2.00), (0.78, 0.06, 0.88), mats["oak_dark"])
    add_box("QuarterdeckRail", (0, -1.82, 3.12), (4.35, 0.13, 0.11), mats["oak_dark"])
    for bx in (-1.85, -1.35, -0.85, -0.35, 0.35, 0.85, 1.35, 1.85):
        make_smooth_spar(f"QDRailPost_{bx:.2f}", (bx, -1.82, 2.48), (bx, -1.82, 3.10), 0.042, 0.036, mats["dutch_ochre"], segments=10)
    for side in (-1, 1):
        for step in range(4):
            add_box(f"QDStep_{side}_{step}", (side * 1.92, -1.25 - step * 0.16, 1.74 + step * 0.20), (0.52, 0.18, 0.05), mats["oak_dark"])

    add_box("PoopBulkhead", (0, -5.32, 2.94), (3.85, 0.16, 0.92), mats["oak_dark"])
    add_box("PoopDoor", (0, -5.23, 2.90), (0.72, 0.06, 0.84), mats["dutch_red"])
    add_box("PoopRail", (0, -5.32, 3.96), (3.55, 0.12, 0.10), mats["oak_dark"])
    for bx in (-1.4, -0.85, 0.85, 1.4):
        make_smooth_spar(f"PoopRailPost_{bx:.2f}", (bx, -5.32, 3.38), (bx, -5.32, 3.95), 0.04, 0.035, mats["dutch_ochre"], segments=10)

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

    # Authentic Duyfken Dutch stern transom (spiegel): clean arched oak & gold taffrail, painted Duyfken crest, 2 tiny mullioned cabin ports
    add_box("TransomCrown", (0, -8.83, 4.68), (2.18, 0.14, 0.24), mats["dutch_ochre"])
    add_box("TransomArchTop", (0, -8.83, 4.86), (1.36, 0.14, 0.20), mats["dutch_ochre"])
    # Iconic Duyfken white/gold painted shield escutcheon on stern transom (seen in real Duyfken Photo 2!)
    add_box("TransomEscutcheonBorder", (0, -8.84, 3.65), (0.68, 0.06, 0.78), mats["dutch_ochre"])
    add_box("TransomEscutcheonPlate", (0, -8.86, 3.65), (0.56, 0.04, 0.66), mats["compass_card"])
    # Two small authentic 17th-century mullioned stern cabin lights flanking the crest
    for wx in (-0.64, 0.64):
        add_box(f"SternPortFrame_{wx:.2f}", (wx, -8.84, 3.72), (0.34, 0.06, 0.36), mats["oak_dark"])
        add_box(f"SternPortGlass_{wx:.2f}", (wx, -8.86, 3.72), (0.26, 0.04, 0.28), mats["cabin_glass"])
        add_box(f"SternPortMullionV_{wx:.2f}", (wx, -8.875, 3.72), (0.03, 0.02, 0.28), mats["dutch_ochre"])
        add_box(f"SternPortMullionH_{wx:.2f}", (wx, -8.875, 3.72), (0.26, 0.02, 0.03), mats["dutch_ochre"])

    # Brass stern lantern solidly mounted on top of the taffrail crown
    make_smooth_spar("SternLanternPost", (0, -8.80, 4.92), (0, -9.02, 5.28), 0.042, 0.036, mats["iron"], segments=10)
    make_smooth_spar("SternLanternBase", (0, -9.02, 5.24), (0, -9.02, 5.38), 0.17, 0.21, mats["brass"], segments=12)
    make_smooth_spar("SternLanternGlass", (0, -9.02, 5.38), (0, -9.02, 5.80), 0.20, 0.24, mats["lantern_glow"], segments=12)
    make_smooth_spar("SternLanternCap", (0, -9.02, 5.80), (0, -9.02, 6.08), 0.25, 0.04, mats["brass"], segments=12)

    # Stern Ensign Staff mounted cleanly ON TOP of the taffrail (never piercing the transom!)
    make_smooth_spar("SternEnsignStaff", (0.26, -8.76, 4.76), (0.34, -10.55, 7.25), 0.044, 0.025, mats["spruce"], segments=10)

    # 4 Gunports + red lids + bronze cannons per side
    for side in (-1, 1):
        for idx, gy in enumerate((-1.4, 0.7, 2.8, 4.9)):
            t_g = max(0.0, min(1.0, (gy - Y_STERN) / (Y_BOW - Y_STERN)))
            sz_g = duyf_sheer_z(gy)
            kz_g = duyf_keel_z(t_g)
            gz = 1.72 + 0.06 * idx
            u_g = max(0.3, min(0.9, (gz - kz_g) / max(0.5, sz_g - kz_g)))
            hb_g = duyf_hull_w(gy, u_g)
            add_box(f"Gunport_{side}_{idx}", (side * (hb_g + 0.02), gy, gz), (0.14, 0.56, 0.48), mats["dutch_red"])
            add_box(
                f"GunportLid_{side}_{idx}",
                (side * (hb_g + 0.12), gy, gz + 0.34),
                (0.06, 0.58, 0.44),
                mats["dutch_red"],
                rot=(0, side * 0.48, 0),
            )
            make_smooth_spar(
                f"Cannon_{side}_{idx}",
                (side * (hb_g - 0.35), gy, gz - 0.03),
                (side * (hb_g + 0.48), gy, gz - 0.01),
                0.085, 0.056, mats["brass"], segments=12,
            )

    # Graceful curved Dutch Beakhead (Galion) with red/gold figurehead scroll
    make_smooth_spar("BeakheadKnee", (0, 8.15, 1.95), (0, 10.95, 3.45), 0.22, 0.085, mats["dutch_ochre"], segments=12)
    make_smooth_spar("BeakheadScroll", (0, 10.65, 3.30), (0, 11.25, 3.92), 0.12, 0.055, mats["dutch_red"], segments=10)
    make_smooth_spar("BeakheadRailL", (-0.75, 7.95, 2.85), (-0.14, 10.80, 3.55), 0.075, 0.048, mats["oak_dark"], segments=10)
    make_smooth_spar("BeakheadRailR", (0.75, 7.95, 2.85), (0.14, 10.80, 3.55), 0.075, 0.048, mats["oak_dark"], segments=10)

    # External chainwales (porte-haubans) for Fore, Main & Mizzen shrouds
    for side in (-1, 1):
        add_box(f"ForeChainwale_{side}", (side * 2.55, 4.45, 2.25), (0.48, 1.85, 0.12), mats["oak_dark"])
        add_box(f"MainChainwale_{side}", (side * 2.86, -0.35, 2.25), (0.52, 2.35, 0.12), mats["oak_dark"])
        add_box(f"MizzenChainwale_{side}", (side * 2.10, -5.95, 3.42), (0.42, 1.25, 0.11), mats["oak_dark"])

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
    add_box("CatheadPort", (-1.85, 7.35, 2.95), (0.85, 0.22, 0.22), mats["oak_dark"])
    add_box("CatheadStbd", (1.85, 7.35, 2.95), (0.85, 0.22, 0.22), mats["oak_dark"])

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

    add_shroud_bank("Fore", 4.68, 10.45, 16.35, [5.05, 4.65, 4.25, 3.85], 2.70, 2.30, 17, top_rad=0.84)
    add_shroud_bank("Main", -0.20, 12.18, 19.35, [0.45, 0.00, -0.45, -0.90, -1.35], 3.02, 2.30, 19, top_rad=1.00)
    add_shroud_bank("Mizzen", -5.92, 11.50, 11.50, [-5.55, -5.95, -6.35], 2.25, 3.46, 11)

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
