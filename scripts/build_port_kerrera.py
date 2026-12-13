#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_port_kerrera.py
Builds the large, organic Scottish/Celtic fishing village of Port de Kerrera
(Anstruther/Pittenweem/Plockton character):
  - Curved cobbled harbour quay street & wet-tidal granite seawall
  - Correctly downward-sloping boatyard slipway & working harbour fleet
  - Winding cobbled hillside lanes ("wynds"), stone terrace & garden walls
  - ~40 organically arranged fishermen's thatched cottages ("chaumières"),
    terraced terracotta pantile & Welsh slate townhouses, crow-stepped gables,
    recessed 6-pane sash windows & gables/courtyards detailed on all sides,
    tavern with arched doorway, outside stone forestair net-loft, and hilltop Stone Kirk
  - Merges static geometry per material before glTF export (~35 draw calls total)
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "assets" / "polyhaven_textures"
BARREL_GLB = ROOT / "assets" / "polyhaven_optimized" / "barrel_03.glb"
HARBOR_GROUND_JSON = ROOT / "assets" / "harbor_ground.json"
OUT_GLB = ROOT / "public" / "models" / "port_kerrera.glb"
PREVIEW_PNG = ROOT / "assets" / "preview_kerrera.png"
PREVIEW_OVERVIEW_PNG = ROOT / "assets" / "preview_kerrera_overview.png"

_IMAGE_CACHE: dict[tuple, bpy.types.Image] = {}


def load_hillside_sampler():
    if not HARBOR_GROUND_JSON.exists():
        return lambda _bx, _by: 2.85
    data = json.loads(HARBOR_GROUND_JSON.read_text())
    heights = data["heights"]
    xs = sorted(int(k) for k in heights.keys())
    step = float(data["sampleStep"])
    lz_min = float(data.get("lzMin", -85.0))

    def sample(bx: float, by: float) -> float:
        # Blender +Y = Three.js -Z (so worldZ - quayZ = -by)
        lz = -by
        lx = bx
        ci = max(0, min(len(xs) - 2, int((lx - xs[0]) // step)))
        x0, x1 = xs[ci], xs[ci + 1]
        tx = max(0.0, min(1.0, (lx - x0) / max(1.0, float(x1 - x0))))
        row0 = heights[str(x0)]
        row1 = heights[str(x1)]
        fz = max(0.0, min(len(row0) - 1.001, (lz - lz_min) / step))
        iz0 = int(fz)
        tz = fz - iz0
        h0 = row0[iz0] * (1 - tz) + row0[iz0 + 1] * tz
        h1 = row1[iz0] * (1 - tz) + row1[iz0 + 1] * tz
        return h0 * (1 - tx) + h1 * tx

    return sample


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _IMAGE_CACHE.clear()


def apply_box_uv(obj: bpy.types.Object, tile_meters: float = 3.0) -> None:
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    inv = 1.0 / max(0.25, tile_meters)
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * inv, co.y * inv
            elif ax >= ay and ax >= az:
                u, v = co.y * inv, co.z * inv
            else:
                u, v = co.x * inv, co.z * inv
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(me)
    bm.free()


def apply_wall_uv(obj: bpy.types.Object, tile_x: float = 3.2) -> None:
    """Maps building walls horizontally by world meters and vertically v in [0..1] for realistic base/eave weathering."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    zs = [v.co.z for v in bm.verts]
    z_min = min(zs) if zs else 0.0
    z_span = max(0.5, (max(zs) - z_min) if zs else 1.0)
    inv_x = 1.0 / max(0.5, tile_x)
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * inv_x, co.y * inv_x
            elif ax >= ay and ax >= az:
                u = co.y * inv_x
                v = max(0.01, min(0.99, (co.z - z_min) / z_span))
            else:
                u = co.x * inv_x
                v = max(0.01, min(0.99, (co.z - z_min) / z_span))
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(me)
    bm.free()


def load_resized_image(img_path: Path, colorspace: str, max_size: int = 512) -> bpy.types.Image:
    key = ("raw", str(img_path), colorspace, max_size)
    if key in _IMAGE_CACHE:
        return _IMAGE_CACHE[key]
    img = bpy.data.images.load(str(img_path), check_existing=False)
    img.colorspace_settings.name = colorspace
    w, h = img.size[0], img.size[1]
    if w > max_size or h > max_size:
        img.scale(min(max_size, w), min(max_size, h))
    img.pack()
    _IMAGE_CACHE[key] = img
    return img


def bake_tinted_diffuse(
    mat_name: str,
    diff_path: Path,
    tint: tuple[float, float, float] | None,
    normalize_base: bool = False,
    max_size: int = 512,
    weathered: bool = False,
    weather_seed: int = 11,
) -> bpy.types.Image:
    if tint is None and not weathered:
        return load_resized_image(diff_path, "sRGB", max_size=max_size)

    key = (
        "tint",
        str(diff_path),
        tuple(round(c, 3) for c in tint) if tint else None,
        normalize_base,
        max_size,
        weathered,
        weather_seed,
    )
    if key in _IMAGE_CACHE:
        return _IMAGE_CACHE[key]

    src = bpy.data.images.load(str(diff_path), check_existing=False)
    src.colorspace_settings.name = "sRGB"
    w, h = src.size[0], src.size[1]
    if w > max_size or h > max_size:
        w, h = min(max_size, w), min(max_size, h)
        src.scale(w, h)

    buf = np.empty(w * h * 4, dtype=np.float32)
    src.pixels.foreach_get(buf)
    bpy.data.images.remove(src)

    rgba = buf.reshape((h, w, 4))
    rgb = rgba[..., :3]
    tint_rgb = np.array(tint[:3], dtype=np.float32) if tint is not None else np.ones(3, dtype=np.float32)

    if normalize_base:
        mean_rgb = np.maximum(rgb.mean(axis=(0, 1)), 0.05)
        contrast = 1.48 if weathered else 0.72
        rel = 1.0 + contrast * ((rgb / mean_rgb) - 1.0)
        out_rgb = np.clip(rel * tint_rgb, 0.0, 1.0)
    else:
        if weathered:
            mean_rgb = np.maximum(rgb.mean(axis=(0, 1)), 0.05)
            rel = 1.0 + 1.18 * ((rgb / mean_rgb) - 1.0)
            out_rgb = np.clip(rel * mean_rgb * tint_rgb, 0.0, 1.0)
        else:
            out_rgb = np.clip(rgb * tint_rgb, 0.0, 1.0)

    if weathered:
        u = np.linspace(0.0, 1.0, w, endpoint=False)[None, :]
        v = np.linspace(0.0, 1.0, h, endpoint=False)[:, None]

        # Vertical damp plinth darkening near ground (v < 0.17) + under-eave AO shadow (v > 0.86)
        damp_t = np.clip((0.17 - v) / 0.17, 0.0, 1.0) ** 1.4
        eave_t = np.clip((v - 0.85) / 0.15, 0.0, 1.0) ** 1.3
        base_atten = 1.0 - 0.36 * damp_t - 0.25 * eave_t

        # Organic lime/salt plaster blotches & irregular subtle dampness (avoid regular stripes!)
        ph = weather_seed * 1.37
        mottle = (
            0.095 * np.sin(u * math.tau * 2.0 + ph) * np.cos(v * math.tau * 2.0 - ph * 0.6)
            + 0.065 * np.cos(u * math.tau * 5.0 - v * math.tau * 3.0 + ph * 1.9)
            + 0.045 * np.sin(u * math.tau * 9.0 + v * math.tau * 7.0 + ph * 0.4)
            + 0.030 * np.cos(u * math.tau * 17.0 + v * math.tau * 13.0 - ph * 2.3)
        )
        # Subtle irregular rainwater staining concentrated near sill/eaves rather than vertical pinstripes
        streaks = (
            0.035
            * np.clip(np.sin(u * math.tau * 3.0 + ph) * np.cos(u * math.tau * 7.0 - ph * 1.4), 0.0, 1.0)
            * np.clip(0.35 + 0.65 * v, 0.0, 1.0)
        )

        shade = np.clip(base_atten + mottle - streaks, 0.46, 1.08)[..., None]
        out_rgb = out_rgb * shade
        # Subtle olive-grey coastal dampness near plinth
        damp_col = np.array([0.24, 0.27, 0.23], dtype=np.float32)[None, None, :]
        out_rgb = np.clip(out_rgb * (1.0 - 0.28 * damp_t[..., None]) + damp_col * (0.28 * damp_t[..., None]), 0.0, 1.0)

    out_rgba = np.empty((h, w, 4), dtype=np.float32)
    out_rgba[..., :3] = out_rgb
    out_rgba[..., 3] = 1.0

    dst = bpy.data.images.new(f"{mat_name}_diff", width=w, height=h, alpha=False)
    dst.colorspace_settings.name = "sRGB"
    dst.pixels.foreach_set(out_rgba.ravel())
    dst.pack()
    _IMAGE_CACHE[key] = dst
    return dst


def make_pbr_material(
    name: str,
    tex_key: str,
    tint: tuple[float, float, float] | None = None,
    normalize_base: bool = False,
    normal_strength: float = 0.95,
    rough_mult: float = 1.0,
    metallic: float = 0.0,
    weathered: bool = False,
    weather_seed: int = 11,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    folder = TEX_DIR / tex_key
    diff_path = folder / f"{tex_key}_diff.jpg"
    nor_path = folder / f"{tex_key}_nor.jpg"
    arm_path = folder / f"{tex_key}_arm.jpg"

    diff_node = nt.nodes.new("ShaderNodeTexImage")
    diff_node.image = bake_tinted_diffuse(
        name,
        diff_path,
        tint,
        normalize_base=normalize_base,
        max_size=512,
        weathered=weathered,
        weather_seed=weather_seed,
    )
    nt.links.new(diff_node.outputs["Color"], bsdf.inputs["Base Color"])

    if nor_path.exists():
        nor_tex = nt.nodes.new("ShaderNodeTexImage")
        nor_tex.image = load_resized_image(nor_path, "Non-Color", max_size=512)
        nor_map = nt.nodes.new("ShaderNodeNormalMap")
        nor_map.inputs["Strength"].default_value = normal_strength
        nt.links.new(nor_tex.outputs["Color"], nor_map.inputs["Color"])
        nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    if arm_path.exists():
        arm_tex = nt.nodes.new("ShaderNodeTexImage")
        arm_tex.image = load_resized_image(arm_path, "Non-Color", max_size=512)
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(arm_tex.outputs["Color"], sep.inputs["Color"])
        if rough_mult != 1.0:
            mul = nt.nodes.new("ShaderNodeMath")
            mul.operation = "MULTIPLY"
            mul.use_clamp = True
            mul.inputs[1].default_value = rough_mult
            nt.links.new(sep.outputs["Green"], mul.inputs[0])
            nt.links.new(mul.outputs["Value"], bsdf.inputs["Roughness"])
        else:
            nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = min(1.0, 0.86 * rough_mult)

    return mat


def make_thatch_material(name: str = "ThatchRoof"):
    """Procedural seamless 512x512 fibrous Scottish/Irish reed thatch PBR material."""
    size = 512
    rng = np.random.default_rng(771)
    u = np.linspace(0.0, 1.0, size, endpoint=False)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False)[:, None]

    # Layered straw stalks running vertically along V with horizontal stepped reed tiers along U/V
    stalk = (
        0.55 * np.sin(u * math.tau * 76.0 + np.sin(v * math.tau * 6.0) * 1.8)
        + 0.35 * np.sin(u * math.tau * 148.0 + rng.uniform(0, 6.28, (1, size)))
        + 0.28 * rng.normal(0.0, 1.0, (size, size))
    )
    tier = (v * 7.0) % 1.0
    tier_shadow = np.where(tier < 0.08, 0.58, 0.88 + 0.14 * tier)
    moss = 0.16 * np.clip(np.sin(u * math.tau * 3.0 + np.cos(v * math.tau * 4.0) * 2.2), 0.0, 1.0)

    lum = np.clip((0.86 + 0.14 * stalk) * tier_shadow, 0.25, 1.15)
    r = np.clip((0.52 * (1.0 - moss) + 0.26 * moss) * lum, 0.08, 0.92)
    g = np.clip((0.42 * (1.0 - moss) + 0.34 * moss) * lum, 0.08, 0.85)
    b = np.clip((0.26 * (1.0 - moss) + 0.17 * moss) * lum, 0.05, 0.65)

    diff_rgba = np.ones((size, size, 4), dtype=np.float32)
    diff_rgba[..., 0] = r
    diff_rgba[..., 1] = g
    diff_rgba[..., 2] = b
    img_diff = bpy.data.images.new(f"{name}_diff", width=size, height=size, alpha=False)
    img_diff.colorspace_settings.name = "sRGB"
    img_diff.pixels.foreach_set(diff_rgba.ravel())
    img_diff.pack()

    # Normal map from height field
    hf = lum
    gx = np.roll(hf, -1, axis=1) - np.roll(hf, 1, axis=1)
    gy = np.roll(hf, -1, axis=0) - np.roll(hf, 1, axis=0)
    nz = np.full((size, size), 0.35, dtype=np.float32)
    nx = -gx * 1.4
    ny = -gy * 1.4
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nor_rgba = np.ones((size, size, 4), dtype=np.float32)
    nor_rgba[..., 0] = 0.5 + 0.5 * nx * inv_len
    nor_rgba[..., 1] = 0.5 + 0.5 * ny * inv_len
    nor_rgba[..., 2] = 0.5 + 0.5 * nz * inv_len
    img_nor = bpy.data.images.new(f"{name}_nor", width=size, height=size, alpha=False)
    img_nor.colorspace_settings.name = "Non-Color"
    img_nor.pixels.foreach_set(nor_rgba.ravel())
    img_nor.pack()

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.94
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_d = nt.nodes.new("ShaderNodeTexImage")
    tex_d.image = img_diff
    nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])

    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_nor
    nor_map = nt.nodes.new("ShaderNodeNormalMap")
    nor_map.inputs["Strength"].default_value = 1.15
    nt.links.new(tex_n.outputs["Color"], nor_map.inputs["Color"])
    nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_simple_mat(
    name: str,
    rgb: tuple[float, float, float],
    rough: float = 0.65,
    metal: float = 0.0,
    emit: tuple[float, float, float] | None = None,
    emit_strength: float = 0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit is not None and emit_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emit_strength
    return mat


def add_box(
    name: str,
    sx: float,
    sy: float,
    sz: float,
    loc: tuple[float, float, float],
    mat,
    tile: float = 3.2,
    rot_z: float = 0.0,
    rot_y: float = 0.0,
    rot_x: float = 0.0,
    parent=None,
    wall_uv: bool = False,
):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = (rot_x, rot_y, rot_z)
    obj.data.materials.append(mat)
    if wall_uv:
        apply_wall_uv(obj, tile)
    else:
        apply_box_uv(obj, tile)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_coastal_shrub(
    name: str,
    loc: tuple[float, float, float],
    radius: float,
    seed: int,
    mat_foliage,
    parent=None,
) -> None:
    """Sculpts an organic Scottish/Irish coastal hedgerow shrub / courtyard bush from clustered icospheres."""
    rng = random.Random(seed)
    bm = bmesh.new()
    lobes = 4
    for i in range(lobes):
        ox = rng.uniform(-radius * 0.45, radius * 0.45) if i > 0 else 0.0
        oy = rng.uniform(-radius * 0.45, radius * 0.45) if i > 0 else 0.0
        oz = rng.uniform(radius * 0.25, radius * 0.65)
        r = radius * (rng.uniform(0.55, 0.85) if i > 0 else 0.92)
        res = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
        for v in res["verts"]:
            v.co.x = v.co.x * 1.15 + ox
            v.co.y = v.co.y * 1.15 + oy
            v.co.z = v.co.z * 0.82 + oz
    for f in bm.faces:
        f.smooth = False
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = loc
    obj.data.materials.append(mat_foliage)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent


def add_cyl(
    name: str,
    r1: float,
    r2: float,
    h: float,
    segs: int,
    loc: tuple[float, float, float],
    mat,
    rot=(0.0, 0.0, 0.0),
    parent=None,
):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    apply_box_uv(obj, 2.2)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_gable_roof(
    name: str,
    w: float,
    d: float,
    peak_h: float,
    mat,
    tile: float = 2.6,
    overhang: float = 0.44,
    gable_faces_quay: bool = False,
):
    hw = w * 0.5 + (overhang * 0.24 if gable_faces_quay else overhang)
    hd = d * 0.5 + (overhang if gable_faces_quay else overhang * 0.24)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    v_bl = bm.verts.new((-hw, -hd, 0.0))
    v_br = bm.verts.new((hw, -hd, 0.0))
    v_fl = bm.verts.new((-hw, hd, 0.0))
    v_fr = bm.verts.new((hw, hd, 0.0))
    if gable_faces_quay:
        v_rw = bm.verts.new((-hw, 0.0, peak_h))
        v_re = bm.verts.new((hw, 0.0, peak_h))
        bm.faces.new((v_bl, v_br, v_re, v_rw))
        bm.faces.new((v_rw, v_re, v_fr, v_fl))
        bm.faces.new((v_fl, v_rw, v_bl))
        bm.faces.new((v_br, v_re, v_fr))
        bm.faces.new((v_bl, v_br, v_fr, v_fl))
    else:
        v_rb = bm.verts.new((0.0, -hd, peak_h))
        v_rf = bm.verts.new((0.0, hd, peak_h))
        bm.faces.new((v_bl, v_fl, v_rf, v_rb))
        bm.faces.new((v_rb, v_rf, v_fr, v_br))
        bm.faces.new((v_bl, v_rb, v_br))
        bm.faces.new((v_fr, v_rf, v_fl))
        bm.faces.new((v_bl, v_br, v_fr, v_fl))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    apply_box_uv(obj, tile)
    bpy.context.collection.objects.link(obj)
    return obj


def add_thatched_roof(
    name: str,
    w: float,
    d: float,
    peak_h: float,
    mat,
    gable_faces_quay: bool = False,
    parent=None,
):
    """Sculpted thick overhanging rounded-brow hipped reed thatch roof for chaumières."""
    hw = w * 0.5 + 0.56
    hd = d * 0.5 + 0.56
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    # Build 4 vertical contour rings shrinking upward cleanly into rounded half-hipped thatch cap
    rings_spec = [
        (1.00, 1.00, -0.22),
        (1.02, 1.02, 0.14),
        (0.84, 0.88, peak_h * 0.45),
        (0.56, 0.68, peak_h * 0.78),
    ]
    if gable_faces_quay:
        ridge_pts = ((-hw * 0.68, 0.0, peak_h), (hw * 0.68, 0.0, peak_h))
        r_order = [1, 3]  # scale x slowly, y faster
    else:
        ridge_pts = ((0.0, -hd * 0.68, peak_h), (0.0, hd * 0.68, peak_h))
        r_order = None

    rings = []
    for sx_f, sy_f, zz in rings_spec:
        if gable_faces_quay:
            rx = hw * max(sx_f, 0.72)
            ry = hd * sy_f
        else:
            rx = hw * sx_f
            ry = hd * max(sy_f, 0.72)
        c = 0.22
        pts = [
            (-rx, -ry * (1 - c), zz),
            (-rx * (1 - c), -ry, zz),
            (rx * (1 - c), -ry, zz),
            (rx, -ry * (1 - c), zz),
            (rx, ry * (1 - c), zz),
            (rx * (1 - c), ry, zz),
            (-rx * (1 - c), ry, zz),
            (-rx, ry * (1 - c), zz),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(8):
            kn = (k + 1) % 8
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))

    # Cap bottom eaves & round top over ridge spine
    bm.faces.new(list(reversed(rings[0])))
    top_r = rings[-1]
    v_ra = bm.verts.new(ridge_pts[0])
    v_rb = bm.verts.new(ridge_pts[1])
    if gable_faces_quay:
        bm.faces.new((top_r[1], top_r[2], v_rb, v_ra))
        bm.faces.new((top_r[5], top_r[6], v_ra, v_rb))
        bm.faces.new((top_r[0], top_r[1], v_ra))
        bm.faces.new((top_r[7], top_r[0], v_ra))
        bm.faces.new((top_r[6], top_r[7], v_ra))
        bm.faces.new((top_r[2], top_r[3], v_rb))
        bm.faces.new((top_r[3], top_r[4], v_rb))
        bm.faces.new((top_r[4], top_r[5], v_rb))
    else:
        bm.faces.new((top_r[7], top_r[0], v_ra))
        bm.faces.new((top_r[0], top_r[1], top_r[2], v_ra))
        bm.faces.new((top_r[2], top_r[3], v_rb, v_ra))
        bm.faces.new((top_r[3], top_r[4], top_r[5], v_rb))
        bm.faces.new((top_r[5], top_r[6], v_rb))
        bm.faces.new((top_r[6], top_r[7], v_ra, v_rb))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    apply_box_uv(obj, 2.2)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_gable_wall_fill(name: str, w: float, d: float, peak_h: float, mat, gable_faces_quay: bool, parent):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw, hd = w * 0.5, d * 0.5
    thick = 0.35
    if gable_faces_quay:
        for sx in (-hw + thick * 0.5, hw - thick * 0.5):
            v0 = bm.verts.new((sx - thick * 0.5, -hd, 0.0))
            v1 = bm.verts.new((sx - thick * 0.5, hd, 0.0))
            v2 = bm.verts.new((sx - thick * 0.5, 0.0, peak_h))
            v3 = bm.verts.new((sx + thick * 0.5, -hd, 0.0))
            v4 = bm.verts.new((sx + thick * 0.5, hd, 0.0))
            v5 = bm.verts.new((sx + thick * 0.5, 0.0, peak_h))
            bm.faces.new((v0, v1, v2))
            bm.faces.new((v5, v4, v3))
            bm.faces.new((v0, v2, v5, v3))
            bm.faces.new((v2, v1, v4, v5))
            bm.faces.new((v0, v3, v4, v1))
    else:
        for sy in (-hd + thick * 0.5, hd - thick * 0.5):
            v0 = bm.verts.new((-hw, sy - thick * 0.5, 0.0))
            v1 = bm.verts.new((hw, sy - thick * 0.5, 0.0))
            v2 = bm.verts.new((0.0, sy - thick * 0.5, peak_h))
            v3 = bm.verts.new((-hw, sy + thick * 0.5, 0.0))
            v4 = bm.verts.new((hw, sy + thick * 0.5, 0.0))
            v5 = bm.verts.new((0.0, sy + thick * 0.5, peak_h))
            bm.faces.new((v0, v1, v2))
            bm.faces.new((v5, v4, v3))
            bm.faces.new((v0, v2, v5, v3))
            bm.faces.new((v2, v1, v4, v5))
            bm.faces.new((v0, v3, v4, v1))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    apply_box_uv(obj, 3.0)
    obj.parent = parent
    bpy.context.collection.objects.link(obj)
    return obj


def create_curved_quay_apron(cobble_mat, stone_mat, wet_mat) -> None:
    steps = 22
    y_min, y_max = -96.0, 96.0
    bm_top = bmesh.new()
    bm_wall = bmesh.new()
    bm_wet = bmesh.new()

    prev_f_top = None
    prev_w = None
    prev_wet = None

    for i in range(steps + 1):
        t = i / steps
        y = y_min + t * (y_max - y_min)
        curve_x = -4.2 * math.sin(t * math.pi) + 2.5 * math.sin(t * math.pi * 2.2)
        if i == 0 or i == steps:
            curve_x += 3.5

        top_z = 2.95
        tide_z = 1.15
        bot_z = -9.5
        back_x = 21.0

        v_ft = bm_top.verts.new((curve_x, y, top_z))
        v_bt = bm_top.verts.new((back_x, y, top_z))
        v_fb = bm_top.verts.new((curve_x, y, top_z - 0.85))
        v_bb = bm_top.verts.new((back_x, y, top_z - 0.85))

        w_tf = bm_wall.verts.new((curve_x - 0.25, y, top_z + 0.12))
        w_tb = bm_wall.verts.new((curve_x + 4.2, y, top_z + 0.12))
        w_bf = bm_wall.verts.new((curve_x - 0.40, y, tide_z))
        w_bb = bm_wall.verts.new((curve_x + 4.2, y, tide_z))

        wt_tf = bm_wet.verts.new((curve_x - 0.42, y, tide_z + 0.08))
        wt_tb = bm_wet.verts.new((curve_x + 4.2, y, tide_z + 0.08))
        wt_bf = bm_wet.verts.new((curve_x - 0.72, y, bot_z))
        wt_bb = bm_wet.verts.new((curve_x + 4.2, y, bot_z))

        if prev_f_top is not None:
            pf, pb, pfb, pbb = prev_f_top
            bm_top.faces.new((pf, v_ft, v_bt, pb))
            bm_top.faces.new((pfb, pf, v_ft, v_fb))
            bm_top.faces.new((pb, v_bt, v_bb, pbb))

            wtf, wtb, wbf, wbb = prev_w
            bm_wall.faces.new((wbf, wtf, w_tf, w_bf))
            bm_wall.faces.new((wtf, wtb, w_tb, w_tf))
            bm_wall.faces.new((wtb, wbb, w_bb, w_tb))

            ptf, ptb, pbf, pbb2 = prev_wet
            bm_wet.faces.new((pbf, ptf, wt_tf, wt_bf))
            bm_wet.faces.new((ptf, ptb, wt_tb, wt_tf))
            bm_wet.faces.new((ptb, pbb2, wt_bb, wt_tb))

        prev_f_top = (v_ft, v_bt, v_fb, v_bb)
        prev_w = (w_tf, w_tb, w_bf, w_bb)
        prev_wet = (wt_tf, wt_tb, wt_bf, wt_bb)

    for bm, name, mat, tile in [
        (bm_top, "QuayApron", cobble_mat, 5.2),
        (bm_wall, "SeaWall", stone_mat, 4.2),
        (bm_wet, "SeaWallTidal", wet_mat, 3.8),
    ]:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        o = bpy.data.objects.new(name, me)
        o.data.materials.append(mat)
        apply_box_uv(o, tile)
        bpy.context.collection.objects.link(o)


def build_cobbled_lane(
    name: str,
    waypoints: list[tuple[float, float]],
    width: float,
    sample_hill_z,
    cobble_mat,
    kerb_mat,
    step_len: float = 3.2,
) -> None:
    """Terrain-conforming winding cobbled lane ("ruelle / wynd") with granite kerbstones."""
    dense_pts: list[tuple[float, float]] = []
    for i in range(len(waypoints) - 1):
        p0 = Vector((waypoints[i][0], waypoints[i][1]))
        p1 = Vector((waypoints[i + 1][0], waypoints[i + 1][1]))
        dist = (p1 - p0).length
        segs = max(2, int(math.ceil(dist / step_len)))
        for s in range(segs):
            p = p0.lerp(p1, s / segs)
            dense_pts.append((p.x, p.y))
    dense_pts.append(waypoints[-1])

    bm_road = bmesh.new()
    bm_kerb = bmesh.new()
    hw = width * 0.5
    kw = 0.34
    prev_r = None
    prev_k0 = None
    prev_k1 = None

    for i, (px, py) in enumerate(dense_pts):
        if i < len(dense_pts) - 1:
            t_vec = Vector((dense_pts[i + 1][0] - px, dense_pts[i + 1][1] - py))
        else:
            t_vec = Vector((px - dense_pts[i - 1][0], py - dense_pts[i - 1][1]))
        if t_vec.length < 1e-4:
            continue
        t_vec.normalize()
        n_vec = Vector((-t_vec.y, t_vec.x))

        # Lift slightly above max slope sample across width so lane never buries inside hillside triangles
        zc = sample_hill_z(px, py)
        z_l = sample_hill_z(px - n_vec.x * hw, py - n_vec.y * hw)
        z_r = sample_hill_z(px + n_vec.x * hw, py + n_vec.y * hw)
        zr = max(zc, 0.5 * (z_l + z_r)) + 0.16

        rl = bm_road.verts.new((px - n_vec.x * hw, py - n_vec.y * hw, zr))
        rr = bm_road.verts.new((px + n_vec.x * hw, py + n_vec.y * hw, zr))
        if prev_r is not None:
            bm_road.faces.new((prev_r[0], rl, rr, prev_r[1]))
        prev_r = (rl, rr)

        # Raised granite kerbstones along both lane edges
        k0_in = bm_kerb.verts.new((px - n_vec.x * hw, py - n_vec.y * hw, zr + 0.12))
        k0_out = bm_kerb.verts.new((px - n_vec.x * (hw + kw), py - n_vec.y * (hw + kw), zr + 0.12))
        k0_bot = bm_kerb.verts.new((px - n_vec.x * (hw + kw), py - n_vec.y * (hw + kw), zr - 0.65))
        if prev_k0 is not None:
            bm_kerb.faces.new((prev_k0[1], prev_k0[0], k0_in, k0_out))
            bm_kerb.faces.new((prev_k0[2], prev_k0[1], k0_out, k0_bot))
        prev_k0 = (k0_in, k0_out, k0_bot)

        k1_in = bm_kerb.verts.new((px + n_vec.x * hw, py + n_vec.y * hw, zr + 0.12))
        k1_out = bm_kerb.verts.new((px + n_vec.x * (hw + kw), py + n_vec.y * (hw + kw), zr + 0.12))
        k1_bot = bm_kerb.verts.new((px + n_vec.x * (hw + kw), py + n_vec.y * (hw + kw), zr - 0.65))
        if prev_k1 is not None:
            bm_kerb.faces.new((prev_k1[0], prev_k1[1], k1_out, k1_in))
            bm_kerb.faces.new((prev_k1[1], prev_k1[2], k1_bot, k1_out))
        prev_k1 = (k1_in, k1_out, k1_bot)

    for bm, suf, mat, tile in ((bm_road, "Surface", cobble_mat, 3.6), (bm_kerb, "Kerb", kerb_mat, 2.5)):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f"{name}_{suf}")
        bm.to_mesh(me)
        bm.free()
        o = bpy.data.objects.new(f"{name}_{suf}", me)
        o.data.materials.append(mat)
        apply_box_uv(o, tile)
        bpy.context.collection.objects.link(o)


def build_stone_wall_path(
    name: str,
    waypoints: list[tuple[float, float]],
    height: float,
    width: float,
    sample_hill_z,
    wall_mat,
    coping_mat,
) -> None:
    """Terrain-following dry-stone garden / retaining wall with flat granite coping."""
    dense_pts: list[tuple[float, float]] = []
    for i in range(len(waypoints) - 1):
        p0 = Vector((waypoints[i][0], waypoints[i][1]))
        p1 = Vector((waypoints[i + 1][0], waypoints[i + 1][1]))
        segs = max(2, int(math.ceil((p1 - p0).length / 4.0)))
        for s in range(segs):
            p = p0.lerp(p1, s / segs)
            dense_pts.append((p.x, p.y))
    dense_pts.append(waypoints[-1])

    bm_w = bmesh.new()
    bm_c = bmesh.new()
    hw = width * 0.5
    prev_w = None
    prev_c = None

    for i, (px, py) in enumerate(dense_pts):
        if i < len(dense_pts) - 1:
            tv = Vector((dense_pts[i + 1][0] - px, dense_pts[i + 1][1] - py))
        else:
            tv = Vector((px - dense_pts[i - 1][0], py - dense_pts[i - 1][1]))
        if tv.length < 1e-4:
            continue
        nv = Vector((-tv.y, tv.x)).normalized()
        gz = sample_hill_z(px, py)
        zb = gz - 1.1
        zt = gz + height
        w_ring = [
            bm_w.verts.new((px - nv.x * hw, py - nv.y * hw, zb)),
            bm_w.verts.new((px + nv.x * hw, py + nv.y * hw, zb)),
            bm_w.verts.new((px + nv.x * hw * 0.88, py + nv.y * hw * 0.88, zt)),
            bm_w.verts.new((px - nv.x * hw * 0.88, py - nv.y * hw * 0.88, zt)),
        ]
        chw = hw * 1.05
        c_ring = [
            bm_c.verts.new((px - nv.x * chw, py - nv.y * chw, zt)),
            bm_c.verts.new((px + nv.x * chw, py + nv.y * chw, zt)),
            bm_c.verts.new((px + nv.x * chw, py + nv.y * chw, zt + 0.16)),
            bm_c.verts.new((px - nv.x * chw, py - nv.y * chw, zt + 0.16)),
        ]
        if prev_w is not None:
            for k in range(4):
                kn = (k + 1) % 4
                bm_w.faces.new((prev_w[k], prev_w[kn], w_ring[kn], w_ring[k]))
                bm_c.faces.new((prev_c[k], prev_c[kn], c_ring[kn], c_ring[k]))
        else:
            bm_w.faces.new(list(reversed(w_ring)))
            bm_c.faces.new(list(reversed(c_ring)))
        prev_w = w_ring
        prev_c = c_ring

    if prev_w is not None:
        bm_w.faces.new(prev_w)
        bm_c.faces.new(prev_c)

    for bm, suf, mat in ((bm_w, "Body", wall_mat), (bm_c, "Coping", coping_mat)):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f"{name}_{suf}")
        bm.to_mesh(me)
        bm.free()
        o = bpy.data.objects.new(f"{name}_{suf}", me)
        o.data.materials.append(mat)
        apply_box_uv(o, 2.8)
        bpy.context.collection.objects.link(o)


def create_curved_hull_mesh(name: str, length: float, max_beam: float, mat) -> bpy.types.Mesh:
    bm = bmesh.new()
    stations = 12
    half_len = length * 0.5
    rings = []
    for i in range(stations):
        t = i / (stations - 1)
        y = -half_len + t * length
        if t < 0.72:
            w_fac = 0.66 + 0.34 * math.sin((t / 0.72) * math.pi * 0.85 + 0.2)
        else:
            w_fac = math.cos(((t - 0.72) / 0.28) * math.pi * 0.5) * 0.94
        beam = max(0.05, max_beam * w_fac)
        sheer_z = 0.92 + 0.42 * (t ** 2.2) + 0.12 * ((1 - t) ** 2)
        keel_z = -0.82 + 0.48 * (t ** 3.2)
        bilge_z = -0.35 + 0.32 * (t ** 2.5)
        bilge_x = beam * 0.78

        rings.append((
            bm.verts.new((0.0, y, keel_z)),
            bm.verts.new((-bilge_x, y, bilge_z)),
            bm.verts.new((-beam, y, sheer_z)),
            bm.verts.new((beam, y, sheer_z)),
            bm.verts.new((bilge_x, y, bilge_z)),
        ))

    for i in range(stations - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(5):
            k2 = (k + 1) % 5
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    s0 = rings[0]
    bm.faces.new((s0[0], s0[4], s0[3], s0[2], s0[1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return me


def create_working_boat(
    name: str,
    loc: tuple[float, float, float],
    yaw_deg: float,
    hull_mat,
    trim_mat,
    deck_mat,
    white_mat,
    dark_mat,
    buoy_mat,
    length: float = 10.5,
    has_gantry: bool = True,
) -> None:
    root = bpy.data.objects.new(name, None)
    root.location = loc
    root.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.context.collection.objects.link(root)

    max_beam = length * 0.175
    hull_me = create_curved_hull_mesh(f"{name}_Hull", length, max_beam, hull_mat)
    hull_obj = bpy.data.objects.new(f"{name}_Hull", hull_me)
    apply_box_uv(hull_obj, 2.5)
    hull_obj.parent = root
    bpy.context.collection.objects.link(hull_obj)

    add_box(f"{name}_Deck", max_beam * 1.4, length * 0.65, 0.14, (0.0, -length * 0.04, 0.94), deck_mat, tile=2.0, parent=root)
    add_box(f"{name}_Cabin", max_beam * 1.12, length * 0.27, 1.28, (0.0, length * 0.12, 1.56), white_mat, tile=2.0, parent=root)
    add_box(f"{name}_CabinRoof", max_beam * 1.22, length * 0.30, 0.14, (0.0, length * 0.12, 2.24), trim_mat, tile=2.0, parent=root)
    add_box(f"{name}_Windshield", max_beam * 0.98, 0.16, 0.56, (0.0, length * 0.26, 1.76), dark_mat, tile=1.0, parent=root)
    add_cyl(f"{name}_Mast", 0.06, 0.10, length * 0.72, 8, (0.0, length * 0.02, length * 0.36 + 0.9), deck_mat, parent=root)

    if has_gantry:
        add_cyl(f"{name}_GantryL", 0.06, 0.07, 2.2, 6, (-max_beam * 0.68, -length * 0.36, 1.9), dark_mat, parent=root)
        add_cyl(f"{name}_GantryR", 0.06, 0.07, 2.2, 6, (max_beam * 0.68, -length * 0.36, 1.9), dark_mat, parent=root)
        add_box(f"{name}_GantryBar", max_beam * 1.48, 0.14, 0.14, (0.0, -length * 0.36, 2.95), dark_mat, parent=root)

    for fy in (-length * 0.16, length * 0.14):
        bm_b = bmesh.new()
        bmesh.ops.create_uvsphere(bm_b, u_segments=10, v_segments=6, radius=0.22)
        b_me = bpy.data.meshes.new(f"{name}_Buoy")
        bm_b.to_mesh(b_me)
        bm_b.free()
        b_obj = bpy.data.objects.new(f"{name}_Buoy", b_me)
        b_obj.location = (max_beam * 0.98, fy, 0.78)
        b_obj.data.materials.append(buoy_mat)
        b_obj.parent = root
        bpy.context.collection.objects.link(b_obj)


def create_moored_yacht(
    name: str,
    loc: tuple[float, float, float],
    yaw_deg: float,
    white_mat,
    stripe_mat,
    sail_cover_mat,
    deck_mat,
    dark_mat,
    spar_mat,
    length: float = 11.8,
) -> None:
    root = bpy.data.objects.new(name, None)
    root.location = loc
    root.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.context.collection.objects.link(root)

    max_beam = length * 0.165
    hull_me = create_curved_hull_mesh(f"{name}_Hull", length, max_beam, white_mat)
    hull_obj = bpy.data.objects.new(f"{name}_Hull", hull_me)
    apply_box_uv(hull_obj, 2.2)
    hull_obj.parent = root
    bpy.context.collection.objects.link(hull_obj)

    add_box(f"{name}_Stripe", max_beam * 1.88, length * 0.86, 0.18, (0.0, -length * 0.02, 0.88), stripe_mat, parent=root)
    add_box(f"{name}_Deck", max_beam * 1.45, length * 0.72, 0.12, (0.0, -length * 0.04, 0.96), deck_mat, tile=2.0, parent=root)
    add_box(f"{name}_Coachroof", max_beam * 1.05, length * 0.34, 0.56, (0.0, length * 0.04, 1.24), white_mat, parent=root)
    add_box(f"{name}_CoachWin", max_beam * 1.08, length * 0.24, 0.22, (0.0, length * 0.04, 1.28), dark_mat, parent=root)
    add_cyl(f"{name}_Mast", 0.08, 0.05, length * 1.12, 8, (0.0, length * 0.08, length * 0.56 + 1.0), spar_mat, parent=root)
    add_box(f"{name}_BoomCover", 0.28, length * 0.42, 0.28, (0.0, -length * 0.12, 2.35), sail_cover_mat, parent=root)
    add_cyl(f"{name}_Sprayhood", max_beam * 0.52, max_beam * 0.46, 0.95, 8, (0.0, -length * 0.13, 1.56), sail_cover_mat, parent=root)


def merge_static_meshes_by_material() -> None:
    """Combines non-animated static scene meshes sharing the same material so runtime draw calls stay low."""
    animated_roots = {"Boat_CreelBlue", "Boat_TrawlerRed", "Boat_LifeboatOrange", "Boat_LuggerGreen"}

    def is_animated_descendant(obj) -> bool:
        cur = obj
        while cur is not None:
            if cur.name in animated_roots:
                return True
            cur = cur.parent
        return False

    groups: dict[str, list[bpy.types.Object]] = {}
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or is_animated_descendant(obj):
            continue
        if len(obj.data.materials) != 1:
            continue
        m = obj.data.materials[0]
        if m is None:
            continue
        groups.setdefault(m.name, []).append(obj)

    for mat_name, objs in groups.items():
        if len(objs) < 2:
            continue
        bm_all = bmesh.new()
        uv_dst = bm_all.loops.layers.uv.verify()
        mat = objs[0].data.materials[0]
        for o in objs:
            mw = o.matrix_world
            bm_src = bmesh.new()
            bm_src.from_mesh(o.data)
            uv_src = bm_src.loops.layers.uv.active
            v_map = {}
            for v in bm_src.verts:
                v_map[v.index] = bm_all.verts.new(mw @ v.co)
            for f in bm_src.faces:
                try:
                    nf = bm_all.faces.new([v_map[v.index] for v in f.verts])
                    nf.smooth = f.smooth
                    if uv_src is not None:
                        for ls, ld in zip(f.loops, nf.loops):
                            ld[uv_dst].uv = ls[uv_src].uv
                except ValueError:
                    pass
            bm_src.free()
            bpy.data.objects.remove(o, do_unlink=True)

        me = bpy.data.meshes.new(f"Merged_{mat_name}")
        bm_all.to_mesh(me)
        bm_all.free()
        merged_obj = bpy.data.objects.new(f"Merged_{mat_name}", me)
        merged_obj.data.materials.append(mat)
        bpy.context.collection.objects.link(merged_obj)


def render_preview_pair() -> None:
    try:
        scene = bpy.context.scene
        for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
            try:
                scene.render.engine = eng
                break
            except Exception:
                continue
        scene.render.resolution_x = 1024
        scene.render.resolution_y = 576

        world = bpy.data.worlds.new("PreviewWorld")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.58, 0.72, 0.88, 1.0)
            bg.inputs[1].default_value = 1.1

        sun_data = bpy.data.lights.new("PreviewSun", type="SUN")
        sun_data.energy = 3.2
        sun_obj = bpy.data.objects.new("PreviewSun", sun_data)
        sun_obj.rotation_euler = (math.radians(52.0), math.radians(-12.0), math.radians(-58.0))
        bpy.context.collection.objects.link(sun_obj)

        cam_data = bpy.data.cameras.new("PreviewCam")
        cam_data.lens = 30.0
        cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
        bpy.context.collection.objects.link(cam_obj)
        scene.camera = cam_obj

        # 1. Harbourfront quartering shot
        cam_obj.location = (-48.0, -34.0, 12.5)
        cam_obj.rotation_euler = (Vector((18.0, 10.0, 5.2)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(PREVIEW_PNG)
        bpy.ops.render.render(write_still=True)

        # 2. High drone overview matching Philippe's screenshot angle
        cam_data.lens = 26.0
        cam_obj.location = (-105.0, -4.0, 44.0)
        cam_obj.rotation_euler = (Vector((28.0, 0.0, 6.0)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(PREVIEW_OVERVIEW_PNG)
        bpy.ops.render.render(write_still=True)

        bpy.data.objects.remove(cam_obj, do_unlink=True)
        bpy.data.objects.remove(sun_obj, do_unlink=True)
        bpy.data.cameras.remove(cam_data)
        bpy.data.lights.remove(sun_data)
    except Exception as exc:
        print(f"[preview skipped: {exc}]")


def main() -> None:
    reset_scene()

    # Baked real Poly Haven PBR materials in salt-washed weathered Scottish/Celtic tones
    mat_mossy_stone = make_pbr_material("MossyStone", "mossy_stone_wall", tint=(0.66, 0.64, 0.57), normal_strength=1.18, weathered=True, weather_seed=3)
    mat_wet_stone = make_pbr_material("WetTidalStone", "mossy_stone_wall", tint=(0.28, 0.31, 0.25), normal_strength=1.05, rough_mult=0.55)
    mat_honey_stone = make_pbr_material("HoneySandstone", "rustic_stone_wall", tint=(0.94, 0.80, 0.62), normal_strength=1.18, weathered=True, weather_seed=7)
    mat_granite = make_pbr_material("GraniteAshlar", "old_stone_wall_02", tint=(0.68, 0.65, 0.59), normal_strength=1.20, weathered=True, weather_seed=13)
    mat_quay_stone = make_pbr_material("QuayStone", "old_stone_wall_02", tint=(0.50, 0.47, 0.42), normal_strength=1.05)
    mat_cobble = make_pbr_material("QuayCobbles", "cobblestone_02", tint=(0.74, 0.71, 0.66), normal_strength=0.95)
    mat_lane_cobble = make_pbr_material("LaneCobbles", "cobblestone_02", tint=(0.66, 0.64, 0.58), normal_strength=0.95)
    mat_planks = make_pbr_material("PontoonPlanks", "brown_planks_05", tint=(0.90, 0.78, 0.64), normal_strength=0.85)

    # Authentic muted limewash & harled plaster with vertical damp/eaves weathering & crisp stucco relief
    mat_whitewash = make_pbr_material("LimeWhitewash", "painted_plaster_wall", tint=(0.91, 0.89, 0.84), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=19)
    mat_cream = make_pbr_material("BleachedCream", "painted_plaster_wall", tint=(0.87, 0.80, 0.68), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=23)
    mat_ochre = make_pbr_material("MutedOchre", "painted_plaster_wall", tint=(0.74, 0.55, 0.37), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=29)
    mat_sage = make_pbr_material("CoastalSage", "painted_plaster_wall", tint=(0.54, 0.63, 0.54), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=31)
    mat_harbor_blue = make_pbr_material("FadedSlateBlue", "blue_plaster_weathered", tint=(0.68, 0.77, 0.83), normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=37)
    mat_dusty_rose = make_pbr_material("WeatheredTerracotta", "painted_plaster_wall", tint=(0.68, 0.44, 0.38), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=41)
    mat_olive_stone = make_pbr_material("OliveHarl", "painted_plaster_wall", tint=(0.63, 0.60, 0.51), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=43)

    # Traditional muted shop & tavern trims
    mat_shop_green = make_pbr_material("ShopGreen", "painted_plaster_wall", tint=(0.18, 0.38, 0.27), normalize_base=True, normal_strength=0.45)
    mat_shop_navy = make_pbr_material("ShopNavy", "painted_plaster_wall", tint=(0.16, 0.25, 0.38), normalize_base=True, normal_strength=0.45)
    mat_shop_burg = make_pbr_material("ShopBurgundy", "painted_plaster_wall", tint=(0.48, 0.18, 0.18), normalize_base=True, normal_strength=0.45)

    # Roofs: terracotta pantiles, Welsh slate, dark slate, boatyard iron, AND procedural reed thatch!
    mat_pantile = make_pbr_material("ClayPantile", "clay_roof_tiles_02", tint=(0.92, 0.62, 0.44), normal_strength=1.05)
    mat_slate = make_pbr_material("WelshSlate", "roof_slates_02", tint=(0.40, 0.43, 0.48), normal_strength=0.95)
    mat_charcoal_slate = make_pbr_material("CharcoalSlate", "roof_slates_02", tint=(0.25, 0.28, 0.33), normal_strength=0.95)
    mat_tin = make_pbr_material("BoatyardTin", "corrugated_iron", tint=(0.60, 0.62, 0.64), normal_strength=0.90, rough_mult=0.72, metallic=0.45)
    mat_thatch = make_thatch_material("ThatchRoof")

    mat_coping = make_simple_mat("GraniteCoping", (0.50, 0.50, 0.48), rough=0.86)
    mat_quoin = make_simple_mat("DressedQuoinStone", (0.56, 0.54, 0.49), rough=0.88)
    mat_shrub_green = make_simple_mat("CoastalShrub", (0.16, 0.27, 0.14), rough=0.92)
    mat_iron = make_simple_mat("CastIron", (0.12, 0.14, 0.16), rough=0.48, metal=0.72)
    mat_rust = make_simple_mat("RustedIron", (0.26, 0.16, 0.12), rough=0.78, metal=0.45)
    mat_dark_wood = make_simple_mat("DarkOak", (0.19, 0.13, 0.08), rough=0.85)
    mat_galv = make_simple_mat("GalvSteel", (0.58, 0.61, 0.64), rough=0.42, metal=0.68)
    mat_rope = make_simple_mat("HempRope", (0.64, 0.54, 0.35), rough=0.92)
    mat_rubber = make_simple_mat("RubberFender", (0.06, 0.07, 0.08), rough=0.85)
    mat_glass_lit = make_simple_mat("WarmGlass", (0.04, 0.03, 0.025), rough=0.20, metal=0.10, emit=(0.90, 0.50, 0.14), emit_strength=0.05)
    mat_glass_dark = make_simple_mat("WindowGlass", (0.03, 0.05, 0.08), rough=0.20, metal=0.10)
    mat_lantern_glow = make_simple_mat("LanternGlass", (0.96, 0.88, 0.66), rough=0.16, emit=(1.0, 0.82, 0.42), emit_strength=1.4)
    mat_sash_trim = make_simple_mat("SashTrim", (0.90, 0.89, 0.84), rough=0.60)
    mat_dark_trim = make_simple_mat("DarkSashTrim", (0.17, 0.18, 0.20), rough=0.65)
    mat_shutter_sage = make_simple_mat("ShutterSage", (0.30, 0.44, 0.38), rough=0.65)
    mat_chimney = make_simple_mat("ChimneyStone", (0.48, 0.43, 0.37), rough=0.88)
    mat_pot = make_simple_mat("ChimneyPot", (0.72, 0.36, 0.22), rough=0.80)
    mat_lh_white = make_simple_mat("LHWhite", (0.93, 0.92, 0.88), rough=0.65)
    mat_lh_red = make_simple_mat("LHRed", (0.70, 0.13, 0.11), rough=0.55)
    mat_green_mark = make_simple_mat("StarboardGreen", (0.11, 0.46, 0.24), rough=0.58)
    mat_green_glow = make_simple_mat("GreenLight", (0.35, 1.0, 0.62), rough=0.2, emit=(0.2, 0.95, 0.48), emit_strength=2.2)
    mat_creel_wood = make_simple_mat("CreelWood", (0.48, 0.34, 0.20), rough=0.9)
    mat_creel_net = make_simple_mat("CreelNet", (0.09, 0.36, 0.31), rough=0.95)
    mat_mast_alu = make_simple_mat("AluMast", (0.76, 0.78, 0.80), rough=0.35, metal=0.7)

    # 1. Curved Cobbled Quay Street & Wet-Tidal Seawall (flush on dry DEM!)
    create_curved_quay_apron(mat_cobble, mat_quay_stone, mat_wet_stone)
    sample_hill_z = load_hillside_sampler()

    add_box("QuayCoping", 1.25, 190.0, 0.32, (-2.6, 0.0, 3.06), mat_coping)
    for y in range(-84, 85, 12):
        t = (y + 96.0) / 192.0
        cx = -4.2 * math.sin(t * math.pi) + 2.5 * math.sin(t * math.pi * 2.2)
        add_cyl(f"FenderPile_{y}", 0.22, 0.22, 5.4, 8, (cx - 0.5, y, 0.45), mat_dark_wood)
        if abs(y + 62) > 9:
            add_cyl(f"Bollard_{y}", 0.24, 0.18, 0.66, 10, (cx + 1.1, y, 3.36), mat_iron)
            add_cyl(f"BollardCap_{y}", 0.28, 0.28, 0.14, 10, (cx + 1.1, y, 3.70), mat_iron)
            if abs(math.sin(y * 0.37)) > 0.35:
                bpy.ops.mesh.primitive_torus_add(
                    major_radius=0.40, minor_radius=0.11, location=(cx + 2.0, y + 0.4, 3.04)
                )
                rope = bpy.context.active_object
                rope.data.materials.append(mat_rope)

    # White harbour quay safety railings & red lifebuoy boxes (skip south boatyard slipway opening y in [-70..-56])
    for ry0, ry1 in [(-54.0, -4.0), (7.0, 76.0)]:
        seg_len = ry1 - ry0
        mid_y = (ry0 + ry1) * 0.5
        t = (mid_y + 96.0) / 192.0
        cx = -4.2 * math.sin(t * math.pi) + 2.5 * math.sin(t * math.pi * 2.2) + 0.2
        add_box(f"QuayRailTop_{int(ry0)}", 0.09, seg_len, 0.08, (cx, mid_y, 3.92), mat_lh_white)
        add_box(f"QuayRailMid_{int(ry0)}", 0.07, seg_len, 0.06, (cx, mid_y, 3.52), mat_lh_white)
        n_posts = max(2, int(seg_len // 3.5))
        for p in range(n_posts + 1):
            py = ry0 + (p / n_posts) * seg_len
            pt = (py + 96.0) / 192.0
            px = -4.2 * math.sin(pt * math.pi) + 2.5 * math.sin(pt * math.pi * 2.2) + 0.2
            add_cyl(f"QuayRailPost_{int(ry0)}_{p}", 0.04, 0.04, 0.96, 6, (px, py, 3.48), mat_lh_white)
    for lby in (-30.0, 14.0, 48.0):
        t = (lby + 96.0) / 192.0
        cx = -4.2 * math.sin(t * math.pi) + 2.5 * math.sin(t * math.pi * 2.2) + 0.35
        add_box(f"LifebuoyBox_{int(lby)}", 0.28, 0.85, 0.90, (cx, lby, 3.68), mat_lh_red)

    for ly in range(-72, 73, 28):
        if abs(ly) < 6 or abs(ly + 62) < 9:
            continue
        t = (ly + 96.0) / 192.0
        cx = -4.2 * math.sin(t * math.pi) + 2.5 * math.sin(t * math.pi * 2.2) - 0.55
        for s in (-0.25, 0.25):
            add_cyl(f"LadderRail_{ly}_{s}", 0.03, 0.03, 3.8, 6, (cx, ly + s, 1.35), mat_rust)
        for r in range(8):
            add_cyl(f"LadderRung_{ly}_{r}", 0.025, 0.025, 0.50, 6, (cx, ly, -0.1 + r * 0.42), mat_rust, rot=(math.pi * 0.5, 0.0, 0.0))

    for s in range(5):
        add_box(f"QuayStep_{s}", 0.95, 4.4, 0.34, (-3.6 - s * 0.55, 0.0, 2.82 - s * 0.34), mat_coping)

    # 2. Curved North-West Stone Breakwater + Pierhead Lighthouse + South Beacon
    add_box("NorthBreakwater", 156.0, 10.8, 12.0, (-70.0, 90.0, -2.55), mat_mossy_stone, tile=4.5)
    add_box("NorthParapet", 155.0, 1.1, 1.05, (-70.0, 94.8, 3.72), mat_coping)
    add_box("NorthHook", 50.0, 10.8, 12.0, (-159.0, 75.0, -2.55), mat_mossy_stone, tile=4.5, rot_z=0.91)
    add_cyl("PierheadBastion", 10.5, 8.8, 12.2, 20, (-171.0, 58.0, -2.55), mat_mossy_stone)
    add_cyl("PierheadLighthouseBase", 2.8, 2.3, 7.6, 16, (-171.0, 58.0, 7.0), mat_lh_white)
    add_cyl("PierheadLighthouseBand", 2.5, 2.38, 2.1, 16, (-171.0, 58.0, 8.1), mat_lh_red)
    add_cyl("PierheadLighthouseLantern", 1.5, 1.5, 1.5, 14, (-171.0, 58.0, 11.4), mat_lantern_glow)
    mesh_cone = bpy.data.meshes.new("PierheadLighthouseRoof")
    bm_c = bmesh.new()
    bmesh.ops.create_cone(bm_c, cap_ends=True, segments=14, radius1=1.95, radius2=0.0, depth=1.8)
    bm_c.to_mesh(mesh_cone)
    bm_c.free()
    lh_roof = bpy.data.objects.new("PierheadLighthouseRoof", mesh_cone)
    lh_roof.location = (-171.0, 58.0, 12.9)
    lh_roof.data.materials.append(mat_lh_red)
    bpy.context.collection.objects.link(lh_roof)

    add_cyl("SouthCorner", 7.4, 6.2, 11.8, 16, (-7.0, -90.0, -2.65), mat_mossy_stone)
    add_cyl("SouthBeaconPost", 0.62, 0.44, 4.4, 12, (-7.0, -90.0, 5.2), mat_green_mark)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.42, location=(-7.0, -90.0, 7.6))
    bpy.context.active_object.data.materials.append(mat_green_glow)

    # 3. 54m Timber Pontoon & Gangway (south berth y<0 stays 100% open for Tally Ho!)
    add_box("PontoonDeck", 54.0, 4.6, 0.38, (-27.0, 0.0, 0.87), mat_planks, tile=3.0)
    for side in (-1.0, 1.0):
        add_box(f"PontoonWale_{side}", 54.1, 0.22, 0.28, (-27.0, side * 2.22, 0.95), mat_dark_wood)
    for x in range(-50, -3, 6):
        add_box(f"PontoonFender_{x}", 1.15, 0.18, 0.24, (float(x), -2.35, 0.91), mat_rubber)
        for side in (-1.0, 1.0):
            add_box(f"PontoonCleat_{x}_{side}", 0.44, 0.14, 0.12, (float(x), side * 2.04, 1.12), mat_iron)
    for x in range(-52, -1, 10):
        for side in (-1.0, 1.0):
            py = side * 2.56
            add_cyl(f"PontoonPile_{x}_{side}", 0.26, 0.24, 10.5, 10, (float(x), py, -2.4), mat_dark_wood)
            add_cyl(f"PileCap_{x}_{side}", 0.26, 0.26, 0.16, 10, (float(x), py, 2.9), mat_lh_white)

    add_box("GangwayDeck", 9.6, 1.65, 0.18, (-5.6, 2.05, 2.06), mat_planks, tile=2.0, rot_y=0.21)
    for gside in (-0.82, 0.82):
        add_box(f"GangwayRailTop_{gside}", 9.6, 0.08, 0.09, (-5.6, 2.05 + gside, 2.96), mat_galv, rot_y=0.21)
        add_box(f"GangwayRailBot_{gside}", 9.6, 0.06, 0.14, (-5.6, 2.05 + gside, 2.48), mat_galv, rot_y=0.21)
    add_cyl("GangwayGateL", 0.18, 0.18, 1.5, 8, (-1.1, 1.2, 3.65), mat_galv)
    add_cyl("GangwayGateR", 0.18, 0.18, 1.5, 8, (-1.1, 2.9, 3.65), mat_galv)

    def add_lamp(lx: float, ly: float, lz: float, h: float = 3.4):
        add_cyl(f"LampPole_{lx:.1f}_{ly:.1f}", 0.10, 0.06, h, 8, (lx, ly, lz + h * 0.5), mat_iron)
        add_cyl(f"LampLantern_{lx:.1f}_{ly:.1f}", 0.15, 0.20, 0.36, 6, (lx, ly, lz + h + 0.18), mat_lantern_glow)

    add_lamp(-12.0, 1.75, 1.05, 2.7)
    add_lamp(-40.0, 1.75, 1.05, 2.7)
    for y in range(-76, 77, 26):
        add_lamp(3.2, float(y), 2.95, 4.0)

    # 4. Working Quay Props + Correctly Downward-Sloping Boatyard Slipway (fixed rot_y = -0.18!)
    add_box("BoatyardSlipway", 24.0, 9.6, 1.10, (-7.2, -63.0, 1.15), mat_cobble, tile=4.0, rot_y=-0.18)
    add_box("SlipwayKerbN", 24.0, 0.55, 0.45, (-7.2, -58.0, 1.55), mat_coping, rot_y=-0.18)
    add_box("SlipwayKerbS", 24.0, 0.55, 0.45, (-7.2, -68.0, 1.55), mat_coping, rot_y=-0.18)
    add_cyl("CranePost", 0.28, 0.22, 6.2, 10, (3.2, -55.0, 6.0), mat_iron)
    add_box("CraneJib", 4.8, 0.26, 0.26, (1.3, -55.0, 8.9), mat_iron, rot_y=0.25)

    # Upturned boatyard skiff resting cleanly on timber blocks on quay edge near slipway
    sk_me = create_curved_hull_mesh("DrydockSkiff", 5.2, 0.92, mat_harbor_blue)
    sk_obj = bpy.data.objects.new("DrydockSkiff", sk_me)
    sk_obj.location = (6.5, -56.0, 3.85)
    sk_obj.rotation_euler = (math.pi, 0.0, 0.35)
    apply_box_uv(sk_obj, 2.0)
    bpy.context.collection.objects.link(sk_obj)

    if BARREL_GLB.exists():
        bpy.ops.import_scene.gltf(filepath=str(BARREL_GLB))
        src_barrel = next((o for o in bpy.context.selected_objects if o.type == "MESH"), None)
        if src_barrel:
            src_barrel.location = (5.0, 14.2, 2.95)
            for bx, by, rz in [(5.9, 13.7, 0.6), (4.8, -19.5, 1.2), (5.8, -20.2, 2.1), (5.2, 48.0, 0.3), (5.6, -50.0, 1.8), (22.0, -5.0, 0.9)]:
                dup = src_barrel.copy()
                dup.data = src_barrel.data
                dup.location = (bx, by, sample_hill_z(bx, by) + 0.08 if bx > 18 else 2.95)
                dup.rotation_euler = (0.0, 0.0, rz)
                bpy.context.collection.objects.link(dup)

    for cx, cy, ry in [(4.4, 16.5, 0.15), (5.6, 19.2, -0.22), (4.4, -17.5, 0.08), (5.2, -32.0, -0.3), (5.8, 44.0, 0.25)]:
        for tier in (0, 1):
            for col in (0, 1):
                add_box(f"Creel_{cx}_{cy}_{tier}_{col}", 0.95, 1.35, 0.60, (cx + col * 1.05, cy, 3.26 + tier * 0.62), mat_creel_wood, tile=1.0, rot_z=ry)

    for ny in (14.8, -22.5, 58.0):
        bm_n = bmesh.new()
        bmesh.ops.create_icosphere(bm_n, subdivisions=1, radius=0.95)
        n_me = bpy.data.meshes.new(f"FishNet_{ny}")
        bm_n.to_mesh(n_me)
        bm_n.free()
        n_obj = bpy.data.objects.new(f"FishNet_{ny}", n_me)
        n_obj.location = (3.6, ny, 3.12)
        n_obj.scale = (1.35, 1.75, 0.52)
        n_obj.data.materials.append(mat_creel_net)
        bpy.context.collection.objects.link(n_obj)

    # 5. Winding Hillside Cobbled Lanes ("Wynds") & Retaining / Garden Walls
    lanes = [
        ("Wynd_South", [(10.0, -54.0), (24.0, -58.0), (42.0, -64.0), (62.0, -54.0), (78.0, -34.0)], 3.8),
        ("Wynd_Central", [(12.0, -4.0), (26.0, 2.0), (42.0, 10.0), (58.0, 24.0), (70.0, 32.0)], 4.2),
        ("Wynd_North", [(12.0, 56.0), (26.0, 62.0), (44.0, 68.0), (66.0, 64.0)], 3.8),
        ("Upper_ContourLane", [(60.0, -68.0), (62.0, -36.0), (60.0, -6.0), (63.0, 28.0), (66.0, 66.0)], 4.0),
    ]
    for l_name, wpts, lw in lanes:
        build_cobbled_lane(l_name, wpts, lw, sample_hill_z, mat_lane_cobble, mat_coping)
        for idx_p, (px, py) in enumerate(wpts):
            if idx_p > 0 and idx_p % 2 == 1:
                add_lamp(px + 2.0, py + 1.8, sample_hill_z(px, py) + 0.1, 3.6)

    wall_paths = [
        ("GardenWall_S1", [(21.0, -78.0), (26.0, -68.0), (38.0, -76.0)], 1.25, 0.65),
        ("GardenWall_MidS", [(28.0, -46.0), (30.0, -24.0), (34.0, -14.0)], 1.35, 0.72),
        ("GardenWall_MidN", [(28.0, 14.0), (31.0, 34.0), (30.0, 50.0)], 1.35, 0.72),
        ("GardenWall_UpS", [(52.0, -72.0), (54.0, -46.0), (55.0, -24.0)], 1.50, 0.78),
        ("GardenWall_Kirk", [(68.0, 18.0), (88.0, 18.0), (92.0, 44.0), (72.0, 46.0)], 1.30, 0.68),
        ("GardenWall_NorthBluff", [(24.0, 82.0), (46.0, 88.0), (62.0, 82.0)], 1.25, 0.65),
    ]
    for w_name, wpts, wh, ww in wall_paths:
        build_stone_wall_path(w_name, wpts, wh, ww, sample_hill_z, mat_honey_stone, mat_coping)

    # 6. Authentic Detailed Fishing Village Architecture (Thatch, Pantiles, Slate, Multi-Wall Windows, Porches!)
    def add_window_unit(parent, name: str, pos, yaw_rad: float, trim_mat, lit: bool, shutter: bool = False):
        """Zero-flicker 4-piece deep recessed sash window with zero coplanar geometry behind glass."""
        w_root = bpy.data.objects.new(name, None)
        w_root.location = pos
        w_root.rotation_euler = (0.0, 0.0, yaw_rad)
        w_root.parent = parent
        bpy.context.collection.objects.link(w_root)

        w_gl = mat_glass_lit if lit else mat_glass_dark
        win_w, win_h = 0.88, 1.12
        jamb_w = 0.13
        # Glass sits cleanly at [-0.025 .. -0.075] — no solid frame box behind it!
        add_box(f"{name}_Glass", 0.05, win_w, win_h, (-0.050, 0.0, 0.0), w_gl, parent=w_root)
        # Four separate perimeter frame jambs projecting outward to -0.19 -> 11.5 cm true shadow reveal!
        add_box(f"{name}_JambL", 0.21, jamb_w, win_h + 2 * jamb_w, (-0.085, -(win_w + jamb_w) * 0.5, 0.0), trim_mat, parent=w_root)
        add_box(f"{name}_JambR", 0.21, jamb_w, win_h + 2 * jamb_w, (-0.085, (win_w + jamb_w) * 0.5, 0.0), trim_mat, parent=w_root)
        add_box(f"{name}_Head", 0.21, win_w, jamb_w, (-0.085, 0.0, (win_h + jamb_w) * 0.5), trim_mat, parent=w_root)
        add_box(f"{name}_SillTrim", 0.21, win_w, jamb_w, (-0.085, 0.0, -(win_h + jamb_w) * 0.5), trim_mat, parent=w_root)
        # Thin muntin bars strictly proud of glass (-0.095 .. -0.125, 2 cm gap from glass -0.075)
        add_box(f"{name}_BarV", 0.03, 0.055, win_h - 0.02, (-0.110, 0.0, 0.0), trim_mat, parent=w_root)
        add_box(f"{name}_BarH", 0.03, win_w - 0.02, 0.055, (-0.110, 0.0, 0.14), trim_mat, parent=w_root)
        # Bevelled granite sill bottom + stone lintel top
        add_box(f"{name}_Sill", 0.34, win_w + 0.42, 0.14, (-0.15, 0.0, -(win_h * 0.5 + 0.18)), mat_coping, parent=w_root)
        add_box(f"{name}_Lintel", 0.26, win_w + 0.38, 0.16, (-0.11, 0.0, win_h * 0.5 + 0.18), mat_coping, parent=w_root)
        if shutter:
            sh_y = win_w * 0.5 + jamb_w + 0.24
            add_box(f"{name}_ShL", 0.06, 0.38, win_h + 0.16, (-0.08, -sh_y, 0.0), mat_shutter_sage, parent=w_root)
            add_box(f"{name}_ShR", 0.06, 0.38, win_h + 0.16, (-0.08, sh_y, 0.0), mat_shutter_sage, parent=w_root)

    def build_cottage(
        name: str,
        x: float,
        y: float,
        base_z: float | None,
        w: float,
        d: float,
        h: float,
        yaw_deg: float,
        wall_mat,
        roof_mat,
        cols: int = 3,
        rows: int = 2,
        lit_warm: bool = True,
        dormers: int = 0,
        crow_gables: bool = False,
        chimneys: int = 2,
        chimney_pots: int = 2,
        gable_faces_quay: bool = False,
        shopfront_mat=None,
        trim_mat=None,
        l_wing: bool = False,
        turret: bool = False,
        thatched: bool = False,
        porch: bool = False,
        shutters: bool = False,
        forestair: bool = False,
        inn_sign: bool = False,
    ) -> None:
        z = base_z if base_z is not None else max(2.86, sample_hill_z(x, y))
        t_mat = trim_mat if trim_mat is not None else mat_sash_trim
        root = bpy.data.objects.new(name, None)
        root.location = (x, y, z)
        root.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
        bpy.context.collection.objects.link(root)

        # Deep stone masonry cellar plinth grounded cleanly into sloped terrain without floating!
        add_box(f"{name}_Plinth", w + 0.50, d + 0.50, 4.2, (0.0, 0.0, -1.92), mat_quay_stone, tile=3.0, parent=root)
        add_box(f"{name}_WaterTable", w + 0.24, d + 0.24, 0.22, (0.0, 0.0, 0.22), mat_coping, tile=2.5, parent=root)
        add_box(f"{name}_Body", w, d, h, (0.0, 0.0, 0.15 + h * 0.5), wall_mat, tile=3.4, parent=root, wall_uv=True)

        # Alternating dressed corner quoins on multi-storey & stone-trimmed buildings (breaks flat boxes!)
        if rows >= 2 and not thatched:
            n_q = max(3, int(h // 0.95))
            q_step = (h - 0.55) / n_q
            for cx_s in (-1.0, 1.0):
                for cy_s in (-1.0, 1.0):
                    for qi in range(n_q):
                        long_x = (qi % 2) == 0
                        qx = 0.54 if long_x else 0.34
                        qy = 0.34 if long_x else 0.54
                        add_box(
                            f"{name}_Quoin_{int(cx_s)}_{int(cy_s)}_{qi}",
                            qx,
                            qy,
                            q_step * 0.72,
                            (cx_s * (w * 0.5 - 0.12), cy_s * (d * 0.5 - 0.12), 0.50 + (qi + 0.5) * q_step),
                            mat_quoin,
                            tile=2.0,
                            parent=root,
                        )

        span = d if gable_faces_quay else w
        peak_h = min(4.3, span * (0.48 if thatched else 0.44))
        if thatched:
            roof = add_thatched_roof(f"{name}_ThatchRoof", w, d, peak_h, roof_mat, gable_faces_quay=gable_faces_quay, parent=root)
            roof.location = (0.0, 0.0, 0.15 + h - 0.06)
        else:
            add_gable_wall_fill(f"{name}_GableWall", w, d, peak_h, wall_mat, gable_faces_quay, root)
            roof = add_gable_roof(f"{name}_Roof", w, d, peak_h, roof_mat, tile=2.4, gable_faces_quay=gable_faces_quay)
            roof.location = (0.0, 0.0, 0.15 + h - 0.04)
            roof.parent = root
            # Dark iron eaves gutter, downpipes & raised stone/slate ridge cap
            if not gable_faces_quay:
                add_box(f"{name}_RidgeCap", 0.28, d + 0.50, 0.20, (0.0, 0.0, 0.15 + h + peak_h), mat_dark_trim, parent=root)
                add_box(f"{name}_GutterF", 0.16, d + 0.45, 0.12, (-w * 0.5 - 0.42, 0.0, 0.15 + h - 0.02), mat_iron, parent=root)
                add_box(f"{name}_GutterB", 0.16, d + 0.45, 0.12, (w * 0.5 + 0.42, 0.0, 0.15 + h - 0.02), mat_iron, parent=root)
                for dy_s in (-1.0, 1.0):
                    add_cyl(f"{name}_Downpipe_{int(dy_s)}", 0.055, 0.055, h - 0.2, 6, (-w * 0.5 - 0.10, dy_s * (d * 0.46), 0.15 + h * 0.5), mat_iron, parent=root)
            else:
                add_box(f"{name}_RidgeCap", w + 0.50, 0.28, 0.20, (0.0, 0.0, 0.15 + h + peak_h), mat_dark_trim, parent=root)

        # Open-framed Shopfront or Inn ground floor on -X facade (zero coplanar overlay!)
        if shopfront_mat is not None:
            add_box(f"{name}_ShopStall", 0.18, d * 0.94, 0.60, (-w * 0.5 - 0.08, 0.0, 0.45), shopfront_mat, tile=2.0, parent=root)
            add_box(f"{name}_ShopSign", 0.20, d * 0.96, 0.56, (-w * 0.5 - 0.09, 0.0, 2.38), shopfront_mat, tile=2.0, parent=root)
            add_box(f"{name}_ShopCornice", 0.34, d * 0.99, 0.20, (-w * 0.5 - 0.12, 0.0, 2.74), mat_sash_trim, parent=root)
            for py_f in (-0.45, -0.10, 0.10, 0.45):
                add_box(f"{name}_ShopPil_{py_f:.2f}", 0.20, 0.24, 1.50, (-w * 0.5 - 0.09, d * py_f, 1.45), shopfront_mat, tile=2.0, parent=root)
            add_box(f"{name}_ShopGlassL", 0.05, d * 0.27, 1.28, (-w * 0.5 - 0.05, -d * 0.275, 1.40), mat_glass_lit if lit_warm else mat_glass_dark, parent=root)
            add_box(f"{name}_ShopGlassR", 0.05, d * 0.27, 1.28, (-w * 0.5 - 0.05, d * 0.275, 1.40), mat_glass_lit if lit_warm else mat_glass_dark, parent=root)
            add_box(f"{name}_ShopDoor", 0.10, 1.15, 2.02, (-w * 0.5 - 0.06, 0.0, 1.16), mat_dark_wood, parent=root)
            add_box(f"{name}_Awning", 1.15, d * 0.72, 0.10, (-w * 0.5 - 0.62, 0.0, 2.48), mat_shop_burg if inn_sign else shopfront_mat, rot_y=0.30, parent=root)

        if inn_sign:
            add_box(f"{name}_InnArm", 1.15, 0.08, 0.08, (-w * 0.5 - 0.55, 0.0, 3.35), mat_iron, parent=root)
            add_box(f"{name}_InnBoard", 0.65, 0.08, 0.52, (-w * 0.5 - 0.78, 0.0, 2.95), mat_ochre, parent=root)

        # Recessed multi-pane windows & doors on front (-X) facade
        step_y = d / max(1, cols)
        step_z = h / max(1, rows)
        for r in range(rows):
            if r == 0 and shopfront_mat is not None:
                continue
            for c in range(cols):
                wy = -d * 0.5 + (c + 0.5) * step_y
                wz = 0.15 + (r + 0.52) * step_z
                if r == 0 and c == cols // 2:
                    add_box(f"{name}_DoorStep", 0.55, 1.45, 0.22, (-w * 0.5 - 0.24, wy, 0.22), mat_coping, parent=root)
                    add_box(f"{name}_Door", 0.18, 1.18, 2.15, (-w * 0.5 - 0.02, wy, 1.24), t_mat, parent=root)
                    add_box(f"{name}_DoorLeaf", 0.22, 0.94, 1.98, (-w * 0.5 - 0.04, wy, 1.20), mat_dark_wood, parent=root)
                    if porch:
                        add_box(f"{name}_PorchBody", 1.25, 1.85, 2.35, (-w * 0.5 - 0.58, wy, 1.32), wall_mat, tile=3.0, parent=root, wall_uv=True)
                        pr = add_gable_roof(f"{name}_PorchRoof", 1.35, 1.95, 0.85, roof_mat, tile=2.0, gable_faces_quay=True)
                        pr.location = (-w * 0.5 - 0.58, wy, 2.48)
                        pr.parent = root
                        add_box(f"{name}_PorchDoor", 0.18, 0.98, 1.95, (-w * 0.5 - 1.20, wy, 1.22), mat_dark_wood, parent=root)
                else:
                    lit = lit_warm and ((r + c) % 2 == 0)
                    add_window_unit(root, f"{name}_WinF_{r}_{c}", (-w * 0.5, wy, wz), 0.0, t_mat, lit, shutter=shutters)

        # Back (+X) & gable (±Y) windows so alleyways ("ruelles") and hillside views are full of authentic detail!
        if rows >= 1:
            add_window_unit(root, f"{name}_WinBackL", (w * 0.5, -d * 0.24, 0.15 + 0.52 * step_z), math.pi, t_mat, lit_warm)
            add_window_unit(root, f"{name}_WinBackR", (w * 0.5, d * 0.24, 0.15 + 0.52 * step_z), math.pi, t_mat, False)
            add_window_unit(root, f"{name}_WinSideS", (0.0, -d * 0.5, 0.15 + 0.55 * step_z), math.pi * 0.5, t_mat, lit_warm)
            add_window_unit(root, f"{name}_WinSideN", (0.0, d * 0.5, 0.15 + 0.55 * step_z), -math.pi * 0.5, t_mat, False)

        # External Scottish stone forestair along southern gable wall (net-loft character)
        if forestair:
            for st_i in range(7):
                add_box(
                    f"{name}_Forestair_{st_i}",
                    0.55,
                    1.05,
                    0.35 + st_i * 0.34,
                    (-w * 0.38 + st_i * 0.45, -d * 0.5 - 0.55, 0.25 + st_i * 0.17),
                    mat_quay_stone,
                    parent=root,
                )

        if crow_gables and not thatched:
            for sgn in (-1.0, 1.0):
                for st in range(4):
                    frac = 0.88 - st * 0.22
                    if gable_faces_quay:
                        add_box(f"{name}_Crow_{int(sgn)}_{st}", 0.50, d * frac, 0.68, (sgn * (w * 0.5 - 0.15), 0.0, 0.15 + h + 0.25 + st * (peak_h * 0.24)), mat_coping, parent=root)
                    else:
                        add_box(f"{name}_Crow_{int(sgn)}_{st}", w * frac, 0.50, 0.68, (0.0, sgn * (d * 0.5 - 0.15), 0.15 + h + 0.25 + st * (peak_h * 0.24)), mat_coping, parent=root)

        if dormers > 0 and not gable_faces_quay and not thatched:
            for d_idx in range(dormers):
                dy = 0.0 if dormers == 1 else (d_idx - (dormers - 1) * 0.5) * (d * 0.46)
                dz = 0.15 + h + peak_h * 0.34
                dx = -w * 0.27
                add_box(f"{name}_DormerBox_{d_idx}", 1.95, 1.55, 1.40, (dx, dy, dz), wall_mat, parent=root, wall_uv=True)
                add_window_unit(root, f"{name}_DormerWin_{d_idx}", (dx - 0.97, dy, dz), 0.0, mat_sash_trim, lit_warm and d_idx % 2 == 0)
                d_roof = add_gable_roof(f"{name}_DormerRoof_{d_idx}", 2.1, 1.75, 0.78, roof_mat, tile=2.0, overhang=0.14)
                d_roof.location = (dx, dy, dz + 0.68)
                d_roof.parent = root

        for c_idx in range(chimneys):
            if gable_faces_quay:
                cx = -w * 0.42 if c_idx == 0 else w * 0.42
                cy = 0.0
            else:
                cx = 0.0
                cy = -d * 0.36 if (chimneys == 1 or c_idx == 0) else d * 0.36
            cz = 0.15 + h + peak_h * 0.76
            ch_sx = 0.90 if gable_faces_quay else 1.10
            ch_sy = 1.45 if (chimney_pots >= 2 and not gable_faces_quay) else (1.35 if gable_faces_quay else 1.00)
            add_box(f"{name}_Chimney_{c_idx}", ch_sx, ch_sy, 2.1, (cx, cy, cz), mat_chimney, parent=root)
            add_box(f"{name}_ChimCap_{c_idx}", ch_sx + 0.18, ch_sy + 0.18, 0.14, (cx, cy, cz + 1.05), mat_coping, parent=root)
            for p_i in range(chimney_pots):
                off = (p_i - (chimney_pots - 1) * 0.5) * 0.36
                px, py = (cx, cy + off) if not gable_faces_quay else (cx + off * 0.35, cy + off * 0.5)
                add_cyl(f"{name}_Pot_{c_idx}_{p_i}", 0.14, 0.11, 0.52, 8, (px, py, cz + 1.32), mat_pot, parent=root)

        if l_wing:
            lw, ld, lh = d * 0.68, w * 0.72, h * 0.86
            add_box(f"{name}_Wing", lw, ld, lh, (w * 0.46, -d * 0.18, 0.15 + lh * 0.5), wall_mat, tile=3.4, parent=root, wall_uv=True)
            if thatched:
                wr = add_thatched_roof(f"{name}_WingThatch", lw, ld, min(2.9, ld * 0.45), roof_mat, gable_faces_quay=True, parent=root)
                wr.location = (w * 0.46, -d * 0.18, 0.15 + lh - 0.06)
            else:
                w_roof = add_gable_roof(f"{name}_WingRoof", lw, ld, min(2.8, ld * 0.4), roof_mat, tile=2.4, gable_faces_quay=True)
                w_roof.location = (w * 0.46, -d * 0.18, 0.15 + lh - 0.04)
                w_roof.parent = root

        if turret:
            tx, ty = -w * 0.42, -d * 0.45
            add_cyl(f"{name}_TurretShaft", 1.35, 1.30, h + 1.8, 12, (tx, ty, 0.15 + (h + 1.8) * 0.5), wall_mat, parent=root)
            add_cyl(f"{name}_TurretSpire", 1.55, 0.06, 3.6, 12, (tx, ty, 0.15 + h + 3.5), mat_charcoal_slate, parent=root)

    # 7. Large, Organic ~38-Building Fishing Village Across 4 Contoured Tiers
    # Format: (name, x, y, baseZ, w, d, h, yaw, wall, roof, cols, rows, lit, dormers, crow, chim, pots, gquay, shop, trim, wing, turret, thatch, porch, shut, stair, inn)
    # Tier 1: Curved Harbourfront Quay (mixed setbacks & narrow wynd alleys between buildings)
    tier1 = [
        ("WF_BoatyardShed",     15.8, -68.0, 2.86, 12.2, 16.0, 5.4,   1.0, mat_honey_stone,  mat_tin,            3, 2, False, 0, False, 1, 1, True,  None,          mat_dark_trim, False, False, False, False, False, True,  False),
        ("WF_ThatchCotS",       12.2, -46.0, 2.86,  7.6, 11.4, 3.4,  -3.0, mat_whitewash,    mat_thatch,         3, 1, True,  0, False, 2, 2, False, None,          mat_dark_trim, False, False, True,  True,  True,  False, False),
        ("WF_NetLoft",          14.6, -34.0, 2.86,  9.2, 11.0, 6.2,   2.0, mat_mossy_stone,  mat_charcoal_slate, 3, 2, True,  0, True,  2, 2, False, None,          mat_sash_trim, False, False, False, False, False, True,  False),
        ("WF_BlueChandlery",    13.5, -21.5, 2.86,  8.8, 11.2, 6.4,  -1.5, mat_harbor_blue,  mat_pantile,        3, 2, True,  1, True,  2, 2, False, mat_shop_navy, mat_sash_trim, False, False, False, False, False, False, False),
        ("WF_AnchorInn",        12.8,  -9.0, 2.86,  9.8, 12.6, 7.1,   1.5, mat_cream,        mat_pantile,        4, 2, True,  2, True,  2, 3, False, mat_shop_burg, mat_dark_trim, True,  False, False, False, False, False, True),
        ("WF_SageCottage",      14.5,   4.5, 2.86,  8.4, 10.8, 5.8,  -2.5, mat_sage,         mat_slate,          3, 2, True,  1, False, 1, 2, False, None,          mat_sash_trim, False, False, False, True,  True,  False, False),
        ("WF_OchreHouse",       13.4,  17.0, 2.86,  9.4, 12.2, 6.9,   1.0, mat_ochre,        mat_charcoal_slate, 3, 2, True,  2, True,  2, 2, False, mat_shop_green,mat_sash_trim, False, False, False, False, False, False, False),
        ("WF_HoneyGable",       14.0,  29.5, 2.86, 11.0,  8.6, 6.4,  -3.5, mat_honey_stone,  mat_pantile,        2, 2, True,  0, True,  2, 2, True,  None,          mat_dark_trim, False, False, False, True,  False, False, False),
        ("WF_CrowSpire",        12.8,  41.0, 2.86, 11.4,  8.4, 6.8,   2.0, mat_whitewash,    mat_charcoal_slate, 2, 2, True,  0, True,  2, 2, True,  None,          mat_dark_trim, False, True,  False, False, False, False, False),
        ("WF_ThatchCotN",       13.2,  52.5, 2.86,  7.8, 10.6, 3.5,  -4.0, mat_cream,        mat_thatch,         3, 1, True,  0, False, 2, 2, False, None,          mat_dark_trim, True,  False, True,  True,  True,  False, False),
        ("WF_Smokehouse",       14.2,  66.5, 2.86, 11.8, 14.5, 5.8,   1.5, mat_granite,      mat_pantile,        3, 2, False, 0, True,  2, 1, False, None,          mat_dark_trim, True,  False, False, False, False, True,  False),
    ]

    # Tier 2: Mid-Slope Winding Lanes, Gardens & Courtyards (organically angled on hillside!)
    tier2 = [
        ("Mid_ThatchSouth1",    30.0, -78.0, None,  7.6, 11.2, 3.4,  22.0, mat_whitewash,    mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, True,  False, True,  True,  True,  False, False),
        ("Mid_GraniteS2",       35.0, -54.0, None,  8.8, 11.8, 5.6, -18.0, mat_granite,      mat_charcoal_slate, 3, 2, True,  1, True,  2, 2, False, None, mat_sash_trim, False, False, False, True,  False, False, False),
        ("Mid_TerracottaCot",   33.0, -37.0, None,  8.4, 11.0, 5.4,  12.0, mat_dusty_rose,   mat_pantile,        3, 2, True,  0, True,  2, 2, False, None, mat_sash_trim, False, False, False, False, True,  False, False),
        ("Mid_ThatchCroft",     36.0, -21.0, None,  7.8, 11.6, 3.5, -28.0, mat_cream,        mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, False, False, True,  True,  False, False, False),
        ("Mid_BlueHouse",       34.0,  -6.0, None,  9.0, 12.2, 6.0,  34.0, mat_harbor_blue,  mat_slate,          3, 2, True,  2, False, 2, 2, False, None, mat_sash_trim, True,  False, False, False, False, False, False),
        ("Mid_OliveBarn",       37.0,  14.0, None, 10.2,  8.2, 5.5, -14.0, mat_olive_stone,  mat_pantile,        2, 2, False, 0, True,  1, 2, True,  None, mat_dark_trim, False, False, False, True,  False, True,  False),
        ("Mid_WhiteDormer",     33.0,  28.0, None,  8.8, 12.0, 5.8,  18.0, mat_whitewash,    mat_charcoal_slate, 3, 2, True,  2, False, 2, 2, False, None, mat_sash_trim, False, False, False, False, True,  False, False),
        ("Mid_ThatchNorth1",    36.0,  43.0, None,  7.8, 11.4, 3.4, -22.0, mat_sage,         mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, True,  False, True,  True,  True,  False, False),
        ("Mid_HoneyManse",      35.0,  60.0, None,  9.4, 12.6, 6.2,  26.0, mat_honey_stone,  mat_pantile,        3, 2, True,  1, True,  2, 3, False, None, mat_sash_trim, False, False, False, True,  False, False, False),
        ("Mid_SlateCotN2",      32.0,  78.0, None,  8.2, 11.0, 5.2, -32.0, mat_cream,        mat_slate,          3, 2, True,  0, False, 1, 2, False, None, mat_sash_trim, False, False, False, False, True,  False, False),
    ]

    # Tier 3: Upper Hillside Terrace & Kerrera Stone Kirk
    tier3 = [
        ("Up_ThatchS1",         54.0, -70.0, None,  7.8, 11.0, 3.4,  15.0, mat_cream,        mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, False, False, True,  True,  False, False, False),
        ("Up_StoneSteading",    56.0, -48.0, None, 10.0,  8.4, 5.6, -24.0, mat_mossy_stone,  mat_pantile,        2, 2, True,  0, True,  2, 2, True,  None, mat_dark_trim, True,  False, False, False, False, False, False),
        ("Up_OchreFarm",        58.0, -24.0, None,  9.2, 12.4, 5.8,  32.0, mat_ochre,        mat_charcoal_slate, 3, 2, True,  2, False, 2, 2, False, None, mat_sash_trim, False, False, False, True,  False, False, False),
        ("Up_ThatchCentre",     56.0,  -2.0, None,  7.6, 11.4, 3.5, -12.0, mat_whitewash,    mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, True,  False, True,  True,  True,  False, False),
        ("Up_SageHouse",        58.0,  52.0, None,  8.6, 12.0, 5.7, -28.0, mat_sage,         mat_slate,          3, 2, True,  1, True,  2, 2, False, None, mat_sash_trim, False, False, False, False, True,  False, False),
        ("Up_ThatchN2",         55.0,  72.0, None,  7.8, 10.8, 3.4,  20.0, mat_harbor_blue,  mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, False, False, True,  True,  False, False, False),
        ("Crest_KerreraKirk",   78.0,  32.0, None, 15.0,  9.4, 7.6, -12.0, mat_granite,      mat_charcoal_slate, 3, 1, True,  0, True,  0, 0, True,  None, mat_sash_trim, False, False, False, False, False, False, False),
        ("Crest_Manse",         74.0,  60.0, None,  9.6, 13.4, 6.4,  24.0, mat_whitewash,    mat_slate,          3, 2, True,  2, False, 2, 2, False, None, mat_sash_trim, True,  False, False, True,  False, False, False),
        ("Crest_CroftS",        76.0, -14.0, None,  8.8, 12.2, 5.6,  18.0, mat_honey_stone,  mat_pantile,        3, 2, True,  0, True,  2, 2, False, None, mat_sash_trim, False, False, False, True,  True,  False, False),
        ("Crest_ThatchRidge",   78.0, -42.0, None,  7.8, 11.6, 3.5, -34.0, mat_whitewash,    mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, True,  False, True,  True,  True,  False, False),
    ]

    # Tier 4: Picturesque Headland Cottages flanking North & South Bay Bluffs
    tier4 = [
        ("Bluff_SouthThatch",   20.0, -94.0, None,  7.6, 10.8, 3.4, -36.0, mat_whitewash,    mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, False, False, True,  True,  True,  False, False),
        ("Bluff_SouthCroft",    44.0, -96.0, None,  8.4, 11.4, 5.0,  28.0, mat_mossy_stone,  mat_pantile,        3, 2, True,  0, True,  2, 2, False, None, mat_sash_trim, False, False, False, True,  False, False, False),
        ("Bluff_NorthThatch",   22.0,  94.0, None,  7.6, 11.0, 3.4,  34.0, mat_cream,        mat_thatch,         3, 1, True,  0, False, 2, 2, False, None, mat_dark_trim, False, False, True,  True,  True,  False, False),
        ("Bluff_NorthStore",    45.0,  96.0, None,  8.8, 11.8, 5.2, -24.0, mat_honey_stone,  mat_slate,          3, 2, True,  1, True,  2, 2, False, None, mat_sash_trim, False, False, False, False, False, False, False),
    ]

    for spec in tier1 + tier2 + tier3 + tier4:
        build_cottage(*spec)

    # Organic coastal courtyard shrubs & village garden bushes along wynds, stone walls & kirk yard
    shrub_spots = [
        (9.5, -52.5, 1.15), (9.8, -39.5, 1.05), (9.6, 1.0, 1.10), (10.2, 48.0, 1.25),
        (22.5, -75.0, 1.50), (26.5, -66.0, 1.35), (27.0, -44.0, 1.40), (31.0, -24.0, 1.25),
        (28.5, -13.0, 1.45), (27.5, 16.0, 1.35), (30.5, 34.0, 1.55), (29.0, 50.5, 1.40),
        (48.0, -68.0, 1.65), (53.0, -45.0, 1.50), (52.0, -23.0, 1.45), (52.5, 12.0, 1.60),
        (67.0, 19.5, 1.75), (69.5, 44.5, 1.65), (86.0, 20.0, 1.85), (84.0, 46.0, 1.70),
        (25.0, 81.5, 1.35), (45.0, 86.5, 1.50), (16.5, -86.0, 1.40), (41.0, -88.0, 1.55),
    ]
    for si, (sx, sy, sr) in enumerate(shrub_spots):
        gz = sample_hill_z(sx, sy)
        add_coastal_shrub(f"CoastalShrub_{si}", (sx, sy, gz - 0.15), sr, 900 + si * 17, mat_shrub_green)

    # Bell-cote atop Kerrera Stone Kirk's western gable
    kirk_z = sample_hill_z(78.0, 32.0)
    add_box("Crest_KirkBellcote", 0.9, 1.8, 2.2, (70.4, 32.0, kirk_z + 11.4), mat_granite, rot_z=math.radians(-12.0))
    add_cyl("Crest_KirkBell", 0.35, 0.25, 0.55, 8, (70.4, 32.0, kirk_z + 11.2), mat_pot)

    # 8. Working Harbour Fleet (Keep 4 animated names in src/world/harbor.ts; keep Boat_LifeboatOrange clear of slipway!)
    mat_boat_blue = make_simple_mat("BoatBlue", (0.14, 0.34, 0.58), rough=0.45)
    mat_boat_red = make_simple_mat("BoatRed", (0.68, 0.16, 0.14), rough=0.45)
    mat_boat_orange = make_simple_mat("BoatOrange", (0.86, 0.34, 0.10), rough=0.38)
    mat_boat_green = make_simple_mat("BoatGreen", (0.14, 0.34, 0.22), rough=0.52)
    mat_boat_deck = make_simple_mat("BoatDeckWood", (0.48, 0.33, 0.20), rough=0.8)
    mat_boat_buoy = make_simple_mat("BoatBuoyOrange", (0.92, 0.34, 0.08), rough=0.4)
    mat_boat_navy = make_simple_mat("BoatNavy", (0.08, 0.18, 0.38), rough=0.45)

    create_working_boat("Boat_CreelBlue", (-26.0, 5.8, 0.0), 90.0, mat_boat_blue, mat_boat_red, mat_boat_deck, mat_lh_white, mat_glass_dark, mat_boat_buoy, 10.6, True)
    create_working_boat("Boat_TrawlerRed", (-18.0, 66.0, 0.0), 86.0, mat_boat_red, mat_iron, mat_boat_deck, mat_lh_white, mat_glass_dark, mat_boat_buoy, 11.4, True)
    create_working_boat("Boat_LifeboatOrange", (-25.0, -52.0, 0.0), 102.0, mat_boat_orange, mat_boat_navy, mat_boat_deck, mat_lh_white, mat_glass_dark, mat_boat_buoy, 9.8, False)
    create_working_boat("Boat_LuggerGreen", (-92.0, 64.0, 0.0), 125.0, mat_boat_green, mat_cream, mat_boat_deck, mat_lh_white, mat_glass_dark, mat_boat_buoy, 8.8, True)

    create_moored_yacht("Boat_KerreraYacht", (-13.5, 29.0, 0.0), 5.0, mat_lh_white, mat_boat_red, mat_boat_blue, mat_boat_deck, mat_glass_dark, mat_mast_alu, 12.2)
    create_moored_yacht("Boat_NorthSloop", (-43.0, 4.4, 0.0), -90.0, mat_lh_white, mat_boat_navy, mat_boat_blue, mat_boat_deck, mat_glass_dark, mat_mast_alu, 9.4)
    create_working_boat("Boat_NorthSkiff", (-16.0, 4.6, 0.0), 90.0, mat_cream, mat_boat_navy, mat_boat_deck, mat_lh_white, mat_glass_dark, mat_boat_buoy, 6.4, False)

    # Merge static non-animated geometry by material to keep Three.js FPS fast (~35 draw calls)
    bpy.context.view_layer.update()
    merge_static_meshes_by_material()

    render_preview_pair()

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=82,
        export_materials="EXPORT",
    )
    print(f"Exported {OUT_GLB.relative_to(ROOT)} ({OUT_GLB.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
