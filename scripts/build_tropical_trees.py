#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_tropical_trees.py
Builds three lightweight, organically sculpted 3D Caribbean tropical trees
with mipmap-safe alpha-tested foliage cards for Saint-Barthélemy & Saint-Martin:
  - public/models/coconut_palm.glb   (~11.5 m leaning Coconut Palm with coconuts & feathery fronds)
  - public/models/royal_palm.glb     (~15.0 m Caribbean Royal Palm with green crownshaft & plumed crown)
  - public/models/tropical_tree.glb  (~8.5 m Tropical Sea-Grape / Coastal Canopy Tree)
"""
from __future__ import annotations

import math
import random
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "models"


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def bleed_rgb_into_transparent(rgb: np.ndarray, alpha: np.ndarray, passes: int = 10) -> np.ndarray:
    """Propagates foreground RGB values outward into alpha==0 pixels so WebGL mipmaps never bleed black fringes."""
    out_rgb = rgb.copy()
    filled = alpha > 0.5
    for _ in range(passes):
        acc = np.zeros_like(out_rgb)
        cnt = np.zeros(alpha.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sy_dst = slice(max(0, dy), out_rgb.shape[0] + min(0, dy))
            sx_dst = slice(max(0, dx), out_rgb.shape[1] + min(0, dx))
            sy_src = slice(max(0, -dy), out_rgb.shape[0] + min(0, -dy))
            sx_src = slice(max(0, -dx), out_rgb.shape[1] + min(0, -dx))
            m = filled[sy_src, sx_src]
            acc[sy_dst, sx_dst] += np.where(m[:, :, None], out_rgb[sy_src, sx_src], 0.0)
            cnt[sy_dst, sx_dst] += m.astype(np.float32)
        upd = (~filled) & (cnt > 0.0)
        if not np.any(upd):
            break
        out_rgb[upd] = acc[upd] / cnt[upd, None]
        filled[upd] = True
    return out_rgb


def make_rgba_image(name: str, rgb: np.ndarray, alpha: np.ndarray) -> bpy.types.Image:
    clean_rgb = bleed_rgb_into_transparent(rgb, alpha, passes=12)
    rgba = np.dstack([clean_rgb, alpha])
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True, float_buffer=False)
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.pack()
    return img


def make_bark_image(name: str, base_col: tuple[float, float, float], ring_col: tuple[float, float, float], rings: float = 28.0) -> bpy.types.Image:
    h, w = 256, 256
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xs / w
    v = ys / h
    ring = 0.5 + 0.5 * np.sin(v * rings * math.tau + 0.35 * np.sin(u * math.tau * 2.0))
    grain = 0.5 + 0.5 * np.sin(u * 48.0 + v * 12.0) * np.cos(v * 32.0 - u * 16.0)
    t = np.clip(ring * 0.65 + grain * 0.35, 0.0, 1.0)
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        rgb[..., c] = base_col[c] * (1.0 - t) + ring_col[c] * t
    rgba = np.dstack([rgb, np.ones((h, w), dtype=np.float32)])
    img = bpy.data.images.new(name, width=w, height=h, alpha=False, float_buffer=False)
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).ravel())
    img.pack()
    return img


def make_palm_frond_rgba(size: int = 512, dense_royal: bool = False) -> bpy.types.Image:
    """Crisp feathered pinnate palm frond texture: central golden-green rachis + dense tapering leaflets."""
    rng = np.random.default_rng(77 if not dense_royal else 99)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    v = ys / (size - 1)  # 0 = stem base -> 1 = tip
    u = (xs / (size - 1)) - 0.5  # -0.5..+0.5

    # Silhouette envelope tapering smoothly toward stem base & pointy tip
    envelope = np.sin(np.clip((v - 0.04) / 0.94, 0.0, 1.0) * math.pi) ** 0.72 * 0.46
    envelope = np.where(v < 0.05, 0.015, envelope)

    # Central stem (rachis)
    rachis_w = 0.018 * (1.0 - 0.72 * v)
    in_rachis = (np.abs(u) <= rachis_w) & (v >= 0.0) & (v <= 0.98)

    # Feathered leaflets angling forward along V with individual leaflet taper
    n_pairs = 44 if not dense_royal else 56
    au = np.abs(u)
    # Curved leaflet trajectory: leaves stem outward & sweeps forward/downward
    v_at_stem = v - 0.24 * au - 0.14 * (au ** 1.6)
    coord = v_at_stem * n_pairs
    frac = coord - np.floor(coord)
    leaf_idx = np.floor(coord)

    # Slight jitter per leaflet so crown reads completely organic
    jit = 0.035 * np.sin(leaf_idx * 17.3 + (u > 0.0) * 5.1)
    reach = np.clip(envelope + jit, 0.02, 0.49)
    fill_duty = 0.56 if not dense_royal else 0.68
    in_leaflet = (
        (v_at_stem >= 0.06)
        & (v_at_stem <= 0.97)
        & (au >= rachis_w * 0.5)
        & (au <= reach)
        & (np.abs(frac - 0.5) <= fill_duty * (1.0 - 0.52 * (au / np.maximum(reach, 0.02)) ** 1.4) * 0.5)
    )

    mask = in_rachis | in_leaflet
    alpha[mask] = 1.0

    # Color variation: sunlit olive-yellow stem, warm emerald-lime inner leaflets, brighter sun-kissed tips
    tip_t = np.clip(au / np.maximum(envelope, 0.04), 0.0, 1.0)
    shade = 0.85 + 0.30 * (tip_t ** 0.8) + (rng.random((size, size)).astype(np.float32) - 0.5) * 0.08
    if dense_royal:
        leaf_col = np.stack([0.11 * shade, 0.31 * shade + 0.03 * tip_t, 0.07 * shade], axis=-1)
    else:
        leaf_col = np.stack([0.14 * shade + 0.04 * tip_t, 0.33 * shade + 0.04 * tip_t, 0.075 * shade], axis=-1)

    rachis_col = np.stack([0.34 - 0.12 * v, 0.38 - 0.08 * v, 0.13 - 0.04 * v], axis=-1)
    rgb = np.where(in_rachis[:, :, None], rachis_col, np.where(mask[:, :, None], leaf_col, 0.0)).astype(np.float32)
    return make_rgba_image("PalmFrond" + ("Royal" if dense_royal else "Coco"), rgb, alpha)


def make_broadleaf_rgba(size: int = 512) -> bpy.types.Image:
    """Lush Caribbean broadleaf foliage cluster (Sea-Grape / Tropical Canopy)."""
    rng = np.random.default_rng(4242)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    cx, cy = size * 0.5, size * 0.5

    # Paint ~55 overlapping broad rounded-oval tropical leaves in a botanical sprig
    for _ in range(58):
        ang = rng.uniform(0.0, math.tau)
        rad = rng.uniform(0.0, size * 0.36)
        lx = cx + math.cos(ang) * rad
        ly = cy + math.sin(ang) * rad
        rot = rng.uniform(0.0, math.tau)
        rx = rng.uniform(size * 0.065, size * 0.115)
        ry = rx * rng.uniform(0.75, 1.15)
        dx = xs - lx
        dy = ys - ly
        ca, sa = math.cos(rot), math.sin(rot)
        u = (dx * ca + dy * sa) / rx
        v = (-dx * sa + dy * ca) / ry
        d2 = u * u + v * v
        inside = d2 <= 1.0
        vein = np.exp(-abs(v) * 14.0) * 0.18
        bright = rng.uniform(0.76, 1.16)
        col = np.array([0.11 * bright, 0.30 * bright, 0.08 * bright], dtype=np.float32)
        c_var = col + vein[:, :, None] * np.array([0.08, 0.12, 0.03], dtype=np.float32)
        alpha = np.where(inside, 1.0, alpha)
        rgb = np.where(inside[:, :, None], c_var, rgb)

    return make_rgba_image("TropicalBroadleaf", rgb.astype(np.float32), alpha)


def make_flamboyant_rgba(size: int = 512) -> bpy.types.Image:
    """Lush Caribbean Flamboyant (Delonix regia) foliage card: dark feathery leaflets crowned with crimson-orange blossoms."""
    rng = np.random.default_rng(7171)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    cx, cy = size * 0.5, size * 0.5

    # Fine deep-green feathery bipinnate foliage bed
    for _ in range(72):
        ang = rng.uniform(0.0, math.tau)
        rad = rng.uniform(0.0, size * 0.37)
        lx = cx + math.cos(ang) * rad
        ly = cy + math.sin(ang) * rad
        rot = rng.uniform(0.0, math.tau)
        rx = rng.uniform(size * 0.045, size * 0.095)
        ry = rx * rng.uniform(0.45, 0.72)
        dx = xs - lx
        dy = ys - ly
        ca, sa = math.cos(rot), math.sin(rot)
        u = (dx * ca + dy * sa) / rx
        v = (-dx * sa + dy * ca) / ry
        inside = (u * u + v * v) <= 1.0
        bright = rng.uniform(0.70, 1.12)
        col = np.array([0.07 * bright, 0.24 * bright, 0.05 * bright], dtype=np.float32)
        alpha = np.where(inside, 1.0, alpha)
        rgb = np.where(inside[:, :, None], col, rgb)

    # Vivid vermilion-scarlet & tangerine blossom clusters sitting atop the green fronds
    for _ in range(95):
        ang = rng.uniform(0.0, math.tau)
        rad = rng.uniform(0.0, size * 0.36)
        lx = cx + math.cos(ang) * rad
        ly = cy + math.sin(ang) * rad
        r_fl = rng.uniform(size * 0.022, size * 0.046)
        dist2 = ((xs - lx) / r_fl) ** 2 + ((ys - ly) / (r_fl * rng.uniform(0.75, 1.25))) ** 2
        inside = dist2 <= 1.0
        warm = rng.random()
        if warm < 0.65:
            col = np.array([0.82 * rng.uniform(0.88, 1.10), 0.16 * rng.uniform(0.8, 1.25), 0.04], dtype=np.float32)
        else:
            col = np.array([0.92 * rng.uniform(0.90, 1.08), 0.34 * rng.uniform(0.85, 1.15), 0.05], dtype=np.float32)
        alpha = np.where(inside, 1.0, alpha)
        rgb = np.where(inside[:, :, None], col, rgb)

    return make_rgba_image("FlamboyantFoliage", rgb.astype(np.float32), alpha)


def make_textured_mat(name: str, img: bpy.types.Image, roughness: float = 0.85, is_alpha_card: bool = False) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["IOR"].default_value = 1.45
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.18

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if is_alpha_card:
        mat.blend_method = "CLIP"
        bsdf.inputs["Alpha"].default_value = 1.0
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def build_curved_trunk(bm: bmesh.types.BMesh, points: list[tuple[Vector, float]], segs: int = 8) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    rings = []
    n_pts = len(points)
    for idx, (pt, rad) in enumerate(points):
        if idx < n_pts - 1:
            tangent = (points[idx + 1][0] - pt).normalized()
        else:
            tangent = (pt - points[idx - 1][0]).normalized()
        ref = Vector((1.0, 0.0, 0.0)) if abs(tangent.x) < 0.8 else Vector((0.0, 1.0, 0.0))
        u_ax = tangent.cross(ref).normalized()
        v_ax = tangent.cross(u_ax).normalized()
        ring_v = []
        for s in range(segs):
            a = (s / segs) * math.tau
            p = pt + (u_ax * math.cos(a) + v_ax * math.sin(a)) * rad
            ring_v.append(bm.verts.new(p))
        rings.append((ring_v, idx / max(1, n_pts - 1)))

    for r_idx in range(len(rings) - 1):
        r0, v0 = rings[r_idx]
        r1, v1 = rings[r_idx + 1]
        for s in range(segs):
            ns = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[ns], r1[ns], r1[s]))
            u0, u1 = s / segs, (s + 1) / segs
            for loop, uv in zip(f.loops, ((u0, v0 * 3.0), (u1, v0 * 3.0), (u1, v1 * 3.0), (u0, v1 * 3.0))):
                loop[uv_layer].uv = uv


def add_arched_palm_frond(
    bm: bmesh.types.BMesh,
    uv_layer,
    origin: Vector,
    yaw: float,
    pitch: float,
    roll: float,
    length: float,
    width: float,
    arch_drop: float,
    v_fold: float = 0.22,
) -> None:
    """Adds a segmented arching 3D palm frond with central V-fold ridge so fronds droop organically."""
    steps_v = 6
    grid = []
    rot = Euler((pitch, roll, yaw), "XYZ").to_matrix()
    for iv in range(steps_v + 1):
        vf = iv / steps_v
        r_dist = vf * length
        z_arch = math.sin(vf * math.pi * 0.55) * (length * 0.14) - (vf ** 2.1) * arch_drop
        half_w = width * 0.5
        p_left = origin + rot @ Vector((-half_w, r_dist, z_arch - v_fold * half_w))
        p_mid = origin + rot @ Vector((0.0, r_dist, z_arch))
        p_right = origin + rot @ Vector((half_w, r_dist, z_arch - v_fold * half_w))
        grid.append((bm.verts.new(p_left), bm.verts.new(p_mid), bm.verts.new(p_right), vf))

    for iv in range(steps_v):
        l0, m0, r0, vf0 = grid[iv]
        l1, m1, r1, vf1 = grid[iv + 1]
        f_l = bm.faces.new((l0, m0, m1, l1))
        for loop, uv in zip(f_l.loops, ((0.0, vf0), (0.5, vf0), (0.5, vf1), (0.0, vf1))):
            loop[uv_layer].uv = uv
        f_r = bm.faces.new((m0, r0, r1, m1))
        for loop, uv in zip(f_r.loops, ((0.5, vf0), (1.0, vf0), (1.0, vf1), (0.5, vf1))):
            loop[uv_layer].uv = uv


def apply_canopy_normals(obj: bpy.types.Object, center: Vector) -> None:
    me = obj.data
    normals = []
    for v in me.vertices:
        d = v.co - center
        if d.length < 1e-4:
            d = Vector((0.0, 0.0, 1.0))
        else:
            d.z += 0.35
            d.normalize()
        normals.append(d)
    me.normals_split_custom_set_from_vertices(normals)


def export_glb(path: Path) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_yup=True,
    )
    print(f"Exported {path.name}: {path.stat().st_size / 1024:.1f} KB")


def build_coconut_palm() -> None:
    reset_scene()
    bark_img = make_bark_image("CocoBarkTex", (0.34, 0.29, 0.23), (0.20, 0.16, 0.12), rings=34.0)
    mat_bark = make_textured_mat("CoconutBark", bark_img, roughness=0.92, is_alpha_card=False)

    coco_img = make_bark_image("CoconutShellTex", (0.22, 0.34, 0.11), (0.36, 0.28, 0.12), rings=3.0)
    mat_coco = make_textured_mat("CoconutFruit", coco_img, roughness=0.62, is_alpha_card=False)

    frond_img = make_palm_frond_rgba(512, dense_royal=False)
    mat_frond = make_textured_mat("CoconutFrondCard", frond_img, roughness=0.72, is_alpha_card=True)

    # Leaning curved beachfront coconut trunk (~10.8 m to crown)
    pts = [
        (Vector((0.0, 0.0, 0.0)), 0.34),
        (Vector((0.28, 0.08, 1.8)), 0.24),
        (Vector((0.72, 0.16, 3.8)), 0.19),
        (Vector((1.22, 0.22, 6.0)), 0.16),
        (Vector((1.62, 0.26, 8.3)), 0.135),
        (Vector((1.78, 0.28, 10.6)), 0.115),
    ]
    bm_tr = bmesh.new()
    build_curved_trunk(bm_tr, pts, segs=8)
    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    me_tr = bpy.data.meshes.new("CoconutTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("CoconutTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    crown_pt = pts[-1][0]

    # Cluster of 8 tropical coconuts under the crown
    bm_co = bmesh.new()
    for i in range(8):
        ang = (i / 8.0) * math.tau + 0.2
        r_c = 0.22 + (i % 2) * 0.08
        z_c = -0.22 - (i % 3) * 0.10
        pos = crown_pt + Vector((math.cos(ang) * r_c, math.sin(ang) * r_c, z_c))
        bmesh.ops.create_icosphere(bm_co, subdivisions=1, radius=0.145, matrix=Matrix.Translation(pos) @ Matrix.Scale(1.2, 4, (0, 0, 1)))
    bmesh.ops.recalc_face_normals(bm_co, faces=bm_co.faces)
    me_co = bpy.data.meshes.new("Coconuts")
    bm_co.to_mesh(me_co)
    bm_co.free()
    obj_co = bpy.data.objects.new("Coconuts", me_co)
    obj_co.data.materials.append(mat_coco)
    bpy.context.collection.objects.link(obj_co)

    # 16 feathery arching coconut fronds across 2 tiers
    bm_fr = bmesh.new()
    uv_layer = bm_fr.loops.layers.uv.verify()
    rng = random.Random(101)
    for tier, count, p_base, l_base, drop_base in (
        (0, 7, 0.34, 3.55, 1.35),
        (1, 9, -0.04, 4.15, 2.05),
    ):
        for i in range(count):
            yaw = (i / count) * math.tau + tier * 0.35 + rng.uniform(-0.14, 0.14)
            pitch = p_base + rng.uniform(-0.10, 0.10)
            roll = rng.uniform(-0.18, 0.18)
            add_arched_palm_frond(
                bm_fr,
                uv_layer,
                crown_pt + Vector((0, 0, 0.08 - tier * 0.08)),
                yaw=yaw,
                pitch=pitch,
                roll=roll,
                length=l_base * rng.uniform(0.92, 1.08),
                width=1.45 * rng.uniform(0.9, 1.1),
                arch_drop=drop_base * rng.uniform(0.9, 1.15),
                v_fold=0.22,
            )

    bmesh.ops.recalc_face_normals(bm_fr, faces=bm_fr.faces)
    me_fr = bpy.data.meshes.new("CoconutFronds")
    bm_fr.to_mesh(me_fr)
    bm_fr.free()
    obj_fr = bpy.data.objects.new("CoconutFronds", me_fr)
    obj_fr.data.materials.append(mat_frond)
    bpy.context.collection.objects.link(obj_fr)
    apply_canopy_normals(obj_fr, crown_pt + Vector((0.0, 0.0, 0.4)))

    export_glb(OUT_DIR / "coconut_palm.glb")


def build_royal_palm() -> None:
    reset_scene()
    bark_img = make_bark_image("RoyalBarkTex", (0.58, 0.56, 0.53), (0.44, 0.42, 0.40), rings=26.0)
    mat_bark = make_textured_mat("RoyalPalmBark", bark_img, roughness=0.84, is_alpha_card=False)

    shaft_img = make_bark_image("RoyalShaftTex", (0.19, 0.42, 0.14), (0.14, 0.34, 0.10), rings=4.0)
    mat_shaft = make_textured_mat("RoyalCrownshaft", shaft_img, roughness=0.52, is_alpha_card=False)

    frond_img = make_palm_frond_rgba(512, dense_royal=True)
    mat_frond = make_textured_mat("RoyalPalmFrondCard", frond_img, roughness=0.68, is_alpha_card=True)

    # Stately upright trunk (0..12.2 m) with gentle bottle swell
    pts = [
        (Vector((0.0, 0.0, 0.0)), 0.36),
        (Vector((0.03, 0.01, 2.5)), 0.31),
        (Vector((0.06, -0.01, 5.5)), 0.34),
        (Vector((0.04, 0.02, 8.8)), 0.29),
        (Vector((0.0, 0.0, 12.2)), 0.23),
    ]
    bm_tr = bmesh.new()
    build_curved_trunk(bm_tr, pts, segs=8)
    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    me_tr = bpy.data.meshes.new("RoyalTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("RoyalTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    # Signature bright-green Royal Palm crownshaft (12.2..14.0 m)
    shaft_pts = [
        (Vector((0.0, 0.0, 12.1)), 0.25),
        (Vector((0.0, 0.0, 13.0)), 0.23),
        (Vector((0.0, 0.0, 14.0)), 0.17),
    ]
    bm_sh = bmesh.new()
    build_curved_trunk(bm_sh, shaft_pts, segs=8)
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces)
    me_sh = bpy.data.meshes.new("RoyalShaft")
    bm_sh.to_mesh(me_sh)
    bm_sh.free()
    obj_sh = bpy.data.objects.new("RoyalShaft", me_sh)
    obj_sh.data.materials.append(mat_shaft)
    bpy.context.collection.objects.link(obj_sh)

    crown_pt = Vector((0.0, 0.0, 14.0))
    bm_fr = bmesh.new()
    uv_layer = bm_fr.loops.layers.uv.verify()
    rng = random.Random(202)
    for tier, count, p_base, l_base, drop_base in (
        (0, 8, 0.36, 3.85, 1.35),
        (1, 9, -0.02, 4.35, 1.95),
    ):
        for i in range(count):
            yaw = (i / count) * math.tau + tier * 0.38 + rng.uniform(-0.12, 0.12)
            add_arched_palm_frond(
                bm_fr,
                uv_layer,
                crown_pt + Vector((0, 0, 0.06 - tier * 0.12)),
                yaw=yaw,
                pitch=p_base + rng.uniform(-0.08, 0.08),
                roll=rng.uniform(-0.15, 0.15),
                length=l_base * rng.uniform(0.94, 1.06),
                width=1.65 * rng.uniform(0.92, 1.08),
                arch_drop=drop_base * rng.uniform(0.92, 1.1),
                v_fold=0.18,
            )

    bmesh.ops.recalc_face_normals(bm_fr, faces=bm_fr.faces)
    me_fr = bpy.data.meshes.new("RoyalFronds")
    bm_fr.to_mesh(me_fr)
    bm_fr.free()
    obj_fr = bpy.data.objects.new("RoyalFronds", me_fr)
    obj_fr.data.materials.append(mat_frond)
    bpy.context.collection.objects.link(obj_fr)
    apply_canopy_normals(obj_fr, crown_pt + Vector((0.0, 0.0, 0.4)))

    export_glb(OUT_DIR / "royal_palm.glb")


def build_tropical_tree() -> None:
    """~8.5 m Tropical Sea-Grape / Caribbean Coastal Broadleaf Umbrella Tree."""
    reset_scene()
    bark_img = make_bark_image("TropBarkTex", (0.37, 0.33, 0.28), (0.26, 0.22, 0.18), rings=14.0)
    mat_bark = make_textured_mat("TropicalBark", bark_img, roughness=0.90, is_alpha_card=False)

    leaf_img = make_broadleaf_rgba(512)
    mat_leaf = make_textured_mat("TropicalLeavesCard", leaf_img, roughness=0.68, is_alpha_card=True)

    bm_tr = bmesh.new()
    trunk_pts = [
        (Vector((0.0, 0.0, 0.0)), 0.30),
        (Vector((0.12, -0.06, 1.6)), 0.22),
        (Vector((0.20, 0.08, 3.1)), 0.16),
    ]
    build_curved_trunk(bm_tr, trunk_pts, segs=7)

    boughs = [
        (trunk_pts[1][0], Vector((-2.1, 1.2, 4.9))),
        (trunk_pts[1][0], Vector((2.2, -1.0, 5.1))),
        (trunk_pts[2][0], Vector((-1.9, -1.7, 6.2))),
        (trunk_pts[2][0], Vector((1.7, 1.9, 6.4))),
        (trunk_pts[2][0], Vector((-0.2, 2.3, 6.6))),
        (trunk_pts[2][0], Vector((0.3, -2.2, 5.9))),
        (trunk_pts[2][0], Vector((0.1, 0.2, 7.2))),
    ]
    for s_pt, e_pt in boughs:
        mid = (s_pt + e_pt) * 0.5 + Vector((0, 0, 0.45))
        build_curved_trunk(bm_tr, [(s_pt, 0.12), (mid, 0.085), (e_pt, 0.045)], segs=5)

    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    me_tr = bpy.data.meshes.new("TropicalTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("TropicalTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()
    rng = random.Random(303)
    for _, tip in boughs:
        for sub in range(7):
            off = Vector((rng.uniform(-0.9, 0.9), rng.uniform(-0.9, 0.9), rng.uniform(-0.45, 0.75)))
            yaw = (sub / 7.0) * math.tau + rng.uniform(-0.35, 0.35)
            pitch = rng.uniform(-0.55, 0.25)
            roll = rng.uniform(-0.65, 0.65)
            add_arched_palm_frond(
                bm_fol,
                uv_layer,
                tip + off - Euler((0, 0, yaw), "XYZ").to_matrix() @ Vector((0, 1.0, 0)),
                yaw=yaw,
                pitch=pitch,
                roll=roll,
                length=2.45 * rng.uniform(0.85, 1.15),
                width=2.35 * rng.uniform(0.85, 1.15),
                arch_drop=0.35,
                v_fold=0.14,
            )

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    me_fol = bpy.data.meshes.new("TropicalFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("TropicalFoliage", me_fol)
    obj_fol.data.materials.append(mat_leaf)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.0, 0.0, 5.4)))

    export_glb(OUT_DIR / "tropical_tree.glb")


def build_tropical_grove() -> None:
    """Wide grounded Caribbean hillside thicket (~12m wide, ~5.5m tall) to blanket mornes and valleys."""
    reset_scene()
    bark_img = make_bark_image("GroveBarkTex", (0.31, 0.27, 0.21), (0.20, 0.17, 0.13), rings=12.0)
    mat_bark = make_textured_mat("TropicalGroveBark", bark_img, roughness=0.92, is_alpha_card=False)

    leaf_img = make_broadleaf_rgba(512)
    mat_leaf = make_textured_mat("TropicalGroveLeavesCard", leaf_img, roughness=0.74, is_alpha_card=True)

    # Multi-stem woody base extending down to z=-0.9m so hillside shrubs never float on slopes
    mound_centers = [
        Vector((0.0, 0.0, 3.0)),
        Vector((-3.0, 1.4, 2.3)),
        Vector((3.1, -1.2, 2.4)),
        Vector((-1.4, -2.9, 2.1)),
        Vector((1.8, 2.8, 2.2)),
    ]
    bm_tr = bmesh.new()
    for idx, mc in enumerate(mound_centers[:4]):
        bx = mc.x * 0.45
        by = mc.y * 0.45
        pts = [
            (Vector((bx, by, -0.9)), 0.20 if idx == 0 else 0.14),
            (Vector((mc.x * 0.72, mc.y * 0.72, 0.7)), 0.14),
            (Vector((mc.x, mc.y, mc.z * 0.78)), 0.07),
        ]
        build_curved_trunk(bm_tr, pts, segs=6)
    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    me_tr = bpy.data.meshes.new("GroveTrunks")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("GroveTrunks", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()
    rng = random.Random(505)
    for m_idx, mc in enumerate(mound_centers):
        cards = 14 if m_idx == 0 else 10
        for s in range(cards):
            ang = (s / cards) * math.tau + rng.uniform(-0.32, 0.32)
            rad = rng.uniform(0.35, 2.0)
            off = Vector((math.cos(ang) * rad, math.sin(ang) * rad, rng.uniform(-1.35, 1.45)))
            origin = mc + off - Euler((0, 0, ang), "XYZ").to_matrix() @ Vector((0, 0.9, 0))
            add_arched_palm_frond(
                bm_fol,
                uv_layer,
                origin,
                yaw=ang + rng.uniform(-0.4, 0.4),
                pitch=rng.uniform(-0.62, 0.32),
                roll=rng.uniform(-0.75, 0.75),
                length=2.85 * rng.uniform(0.85, 1.22),
                width=2.75 * rng.uniform(0.85, 1.22),
                arch_drop=0.45,
                v_fold=0.16,
            )

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    me_fol = bpy.data.meshes.new("GroveFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("GroveFoliage", me_fol)
    obj_fol.data.materials.append(mat_leaf)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.0, 0.0, 2.0)))

    export_glb(OUT_DIR / "tropical_grove.glb")


def build_flamboyant_tree() -> None:
    """~9m wide-crowned Caribbean Flamboyant (Delonix regia) in scarlet blossom."""
    reset_scene()
    bark_img = make_bark_image("FlambBarkTex", (0.40, 0.36, 0.30), (0.28, 0.24, 0.20), rings=14.0)
    mat_bark = make_textured_mat("FlamboyantBark", bark_img, roughness=0.88, is_alpha_card=False)

    leaf_img = make_flamboyant_rgba(512)
    mat_leaf = make_textured_mat("FlamboyantLeavesCard", leaf_img, roughness=0.70, is_alpha_card=True)

    bm_tr = bmesh.new()
    trunk_pts = [
        (Vector((0.0, 0.0, -0.35)), 0.34),
        (Vector((0.10, -0.06, 1.5)), 0.25),
        (Vector((0.16, 0.05, 3.0)), 0.18),
    ]
    build_curved_trunk(bm_tr, trunk_pts, segs=7)

    boughs = [
        (trunk_pts[1][0], Vector((-3.2, 1.6, 5.2))),
        (trunk_pts[1][0], Vector((3.3, -1.5, 5.3))),
        (trunk_pts[2][0], Vector((-2.8, -2.6, 6.1))),
        (trunk_pts[2][0], Vector((2.6, 2.7, 6.2))),
        (trunk_pts[2][0], Vector((-0.3, 3.5, 6.0))),
        (trunk_pts[2][0], Vector((0.4, -3.4, 5.8))),
        (trunk_pts[2][0], Vector((0.1, 0.1, 7.0))),
    ]
    for s_pt, e_pt in boughs:
        mid = (s_pt + e_pt) * 0.5 + Vector((0, 0, 0.5))
        build_curved_trunk(bm_tr, [(s_pt, 0.13), (mid, 0.09), (e_pt, 0.045)], segs=5)

    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    me_tr = bpy.data.meshes.new("FlamboyantTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("FlamboyantTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()
    rng = random.Random(606)
    for _, tip in boughs:
        for sub in range(7):
            off = Vector((rng.uniform(-1.05, 1.05), rng.uniform(-1.05, 1.05), rng.uniform(-0.35, 0.65)))
            yaw = (sub / 7.0) * math.tau + rng.uniform(-0.35, 0.35)
            add_arched_palm_frond(
                bm_fol,
                uv_layer,
                tip + off - Euler((0, 0, yaw), "XYZ").to_matrix() @ Vector((0, 1.1, 0)),
                yaw=yaw,
                pitch=rng.uniform(-0.42, 0.22),
                roll=rng.uniform(-0.52, 0.52),
                length=2.75 * rng.uniform(0.88, 1.15),
                width=2.65 * rng.uniform(0.88, 1.15),
                arch_drop=0.38,
                v_fold=0.12,
            )

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    me_fol = bpy.data.meshes.new("FlamboyantFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("FlamboyantFoliage", me_fol)
    obj_fol.data.materials.append(mat_leaf)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.0, 0.0, 5.4)))

    export_glb(OUT_DIR / "flamboyant_tree.glb")


def main() -> None:
    build_coconut_palm()
    build_royal_palm()
    build_tropical_tree()
    build_tropical_grove()
    build_flamboyant_tree()


if __name__ == "__main__":
    main()
