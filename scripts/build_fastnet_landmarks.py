#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_fastnet_landmarks.py
Sculpts and exports textured PBR glTF models for the Fastnet & SW Ireland 1:1 map
with baked sRGB weathered coastal diffuse maps & zero-flicker 4-piece recessed windows:
  1. public/models/fastnet_rock.glb    — Fastnet Rock pinnacle, Little Fastnet, derrick pier & 54 m granite lighthouse
  2. public/models/fastnet_harbors.glb — Cape Clear North Harbour,
                                         Baltimore Sound Entrance:
                                           * East Headland: Baltimore Beacon ("Lot's Wife") + Devonian sandstone cliffs
                                           * West Headland (Sherkin Island): Barrack Point Lighthouse + Keeper's Cottage,
                                             Sherkin Abbey (15th-c. O'Driscoll Franciscan Friary ruins & belfry tower) & Ferry Pier
                                         Baltimore Harbour & Village:
                                           * North Pier ("New Pier"), ferry slipway, trawlers & ferries
                                           * Old Pier & yacht pontoon
                                           * Baltimore RNLI Lifeboat Boathouse, launch slipway & all-weather lifeboat
                                           * Baltimore Sailing Club, The Square coastal terrace (Bushe's Bar, Waterfront Hotel,
                                             Algiers/harbour townhouses), west boatyard & twin-gabled boathouses
                                           * Dún na Séad Castle (Baltimore Castle) on its sandstone crag:
                                             bawn curtain wall & arched gate, O'Driscoll tower hall-house, SW corner bartizan,
                                             battlemented wall-walk, dressed quoins, mullioned Great Hall windows & steep slate roof
                                           * St. Matthew's Stone Church, cobbled village lanes, garden shrubs & thatched cottages
                                         Crookhaven pier/lighthouse & Mizen Head Signal Station + arched footbridge.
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
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "assets" / "polyhaven_textures"
DEM_PNG = ROOT / "public" / "textures" / "fastnet_dem.png"
ANCHORS_JSON = ROOT / "assets" / "fastnet_anchors.json"
BARREL_GLB = ROOT / "assets" / "polyhaven_optimized" / "barrel_03.glb"
OUT_ROCK = ROOT / "public" / "models" / "fastnet_rock.glb"
OUT_HARBORS = ROOT / "public" / "models" / "fastnet_harbors.glb"
PREVIEW_BEACON = ROOT / "assets" / "preview_baltimore_beacon.png"
PREVIEW_HARBOUR = ROOT / "assets" / "preview_baltimore_harbour.png"
PREVIEW_CASTLE = ROOT / "assets" / "preview_baltimore_castle.png"

_IMAGE_CACHE: dict[tuple, bpy.types.Image] = {}


def load_dem_sampler():
    anchors = json.loads(ANCHORS_JSON.read_text())
    proj = anchors["projection"]
    world_half = float(proj["world_half"])
    min_h = float(proj["min_h"])
    max_h = float(proj["max_h"])
    res = int(proj["res"])

    dem_rgba = np.asarray(Image.open(DEM_PNG).convert("RGBA"), dtype=np.uint8)
    raw16 = (dem_rgba[..., 0].astype(np.uint16) << 8) | dem_rgba[..., 1].astype(np.uint16)
    heights = min_h + (raw16.astype(np.float32) / 65535.0) * (max_h - min_h)

    def sample_xz(wx: float, wz: float) -> float:
        fx = max(0.0, min(res - 1.001, ((wx + world_half) / (2.0 * world_half)) * (res - 1)))
        fz = max(0.0, min(res - 1.001, ((wz + world_half) / (2.0 * world_half)) * (res - 1)))
        ix, iz = int(fx), int(fz)
        tx, tz = fx - ix, fz - iz
        return float(
            heights[iz, ix] * (1.0 - tx) * (1.0 - tz)
            + heights[iz, ix + 1] * tx * (1.0 - tz)
            + heights[iz + 1, ix] * (1.0 - tx) * tz
            + heights[iz + 1, ix + 1] * tx * tz
        )

    return anchors, sample_xz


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
    """Bakes tint + coastal vertical weathering directly into a packed sRGB image."""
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

        damp_t = np.clip((0.17 - v) / 0.17, 0.0, 1.0) ** 1.4
        eave_t = np.clip((v - 0.85) / 0.15, 0.0, 1.0) ** 1.3
        base_atten = 1.0 - 0.36 * damp_t - 0.25 * eave_t

        ph = weather_seed * 1.37
        mottle = (
            0.095 * np.sin(u * math.tau * 2.0 + ph) * np.cos(v * math.tau * 2.0 - ph * 0.6)
            + 0.065 * np.cos(u * math.tau * 5.0 - v * math.tau * 3.0 + ph * 1.9)
            + 0.045 * np.sin(u * math.tau * 9.0 + v * math.tau * 7.0 + ph * 0.4)
            + 0.030 * np.cos(u * math.tau * 17.0 + v * math.tau * 13.0 - ph * 2.3)
        )
        streaks = (
            0.035
            * np.clip(np.sin(u * math.tau * 3.0 + ph) * np.cos(u * math.tau * 7.0 - ph * 1.4), 0.0, 1.0)
            * np.clip(0.35 + 0.65 * v, 0.0, 1.0)
        )

        shade = np.clip(base_atten + mottle - streaks, 0.46, 1.08)[..., None]
        out_rgb = out_rgb * shade
        damp_col = np.array([0.23, 0.26, 0.22], dtype=np.float32)[None, None, :]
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


def make_pbr_mat(
    name: str,
    tex_key: str,
    tint: tuple[float, float, float] | None = None,
    normalize_base: bool = False,
    normal_strength: float = 0.90,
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


def make_thatch_material(name: str = "IrishThatchRoof"):
    """Procedural seamless 512x512 fibrous West Cork reed thatch PBR material."""
    size = 512
    rng = np.random.default_rng(913)
    u = np.linspace(0.0, 1.0, size, endpoint=False)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False)[:, None]

    stalk = (
        0.55 * np.sin(u * math.tau * 76.0 + np.sin(v * math.tau * 6.0) * 1.8)
        + 0.35 * np.sin(u * math.tau * 148.0 + rng.uniform(0, 6.28, (1, size)))
        + 0.28 * rng.normal(0.0, 1.0, (size, size))
    )
    tier = (v * 7.0) % 1.0
    tier_shadow = np.where(tier < 0.08, 0.58, 0.88 + 0.14 * tier)
    moss = 0.16 * np.clip(np.sin(u * math.tau * 3.0 + np.cos(v * math.tau * 4.0) * 2.2), 0.0, 1.0)

    lum = np.clip((0.86 + 0.14 * stalk) * tier_shadow, 0.25, 1.15)
    r = np.clip((0.50 * (1.0 - moss) + 0.25 * moss) * lum, 0.08, 0.90)
    g = np.clip((0.40 * (1.0 - moss) + 0.33 * moss) * lum, 0.08, 0.84)
    b = np.clip((0.25 * (1.0 - moss) + 0.16 * moss) * lum, 0.05, 0.62)

    diff_rgba = np.ones((size, size, 4), dtype=np.float32)
    diff_rgba[..., 0] = r
    diff_rgba[..., 1] = g
    diff_rgba[..., 2] = b
    img_diff = bpy.data.images.new(f"{name}_diff", width=size, height=size, alpha=False)
    img_diff.colorspace_settings.name = "sRGB"
    img_diff.pixels.foreach_set(diff_rgba.ravel())
    img_diff.pack()

    hf = lum
    gx = np.roll(hf, -1, axis=1) - np.roll(hf, 1, axis=1)
    gy = np.roll(hf, -1, axis=0) - np.roll(hf, 1, axis=0)
    nz = np.full((size, size), 0.35, dtype=np.float32)
    nx, ny = -gx * 1.4, -gy * 1.4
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


def add_cyl(
    name: str,
    r1: float,
    r2: float,
    depth: float,
    segs: int,
    loc: tuple[float, float, float],
    mat,
    tile: float = 3.0,
    rot=(0.0, 0.0, 0.0),
    parent=None,
):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    apply_box_uv(obj, tile)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_coastal_shrub(name: str, loc: tuple[float, float, float], radius: float, seed: int, mat_foliage, parent=None) -> None:
    rng = random.Random(seed)
    bm = bmesh.new()
    for i in range(4):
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


def add_rock_mass(
    name: str,
    rx: float,
    ry: float,
    rz_top: float,
    rz_bot: float,
    loc: tuple[float, float, float],
    rot_z: float,
    seed: int,
    mat_crag,
    mat_wet,
    subdiv: int = 3,
):
    rng = random.Random(seed)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    bmesh.ops.scale(bm, vec=(rx, ry, 1.0), verts=bm.verts)

    for v in bm.verts:
        nx, ny, nz = v.co.x / max(1e-3, rx), v.co.y / max(1e-3, ry), v.co.z
        strata = 0.09 * math.sin(v.co.x * 0.23 + v.co.y * 0.14 + seed) + 0.06 * math.cos(v.co.y * 0.34 - seed * 0.5)
        jagged = 1.0 + strata + rng.uniform(-0.08, 0.10)
        v.co.x *= jagged
        v.co.y *= jagged
        if nz >= 0.0:
            ridge = 0.85 + 0.25 * math.sin(nx * 3.1 + seed) * math.cos(ny * 2.7)
            v.co.z = (nz ** 0.78) * rz_top * ridge + rng.uniform(-0.35, 0.45)
        else:
            v.co.z = nz * abs(rz_bot)

    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        cz = f.calc_center_median().z + loc[2]
        f.material_index = 1 if cz < 4.2 else 0
        f.smooth = False

    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = (0.0, 0.0, rot_z)
    obj.data.materials.append(mat_crag)
    obj.data.materials.append(mat_wet)
    bpy.context.collection.objects.link(obj)
    apply_box_uv(obj, 4.5)
    return obj


def add_stratified_cliff_cluster(
    name: str,
    loc: tuple[float, float, float],
    rx: float,
    ry: float,
    top_z: float,
    bot_z: float,
    rot_z: float,
    seed: int,
    mat_rock,
    mat_wet,
    mat_turf=None,
    tiers: int = 4,
):
    rng = random.Random(seed)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    span = max(3.5, top_z - bot_z)
    segs = 18
    rib_jags = [0.76 + 0.36 * abs(math.sin((s / segs) * math.pi * 3.5 + seed)) + rng.uniform(-0.14, 0.14) for s in range(segs)]
    for t_idx in range(tiers):
        f0 = t_idx / tiers
        f1 = (t_idx + 1.0) / tiers
        z0 = bot_z + f0 * span - (0.8 if t_idx > 0 else 0.0)
        z1 = bot_z + f1 * span + rng.uniform(-0.30, 0.55)
        shrink = 1.0 - (f0 ** 1.15) * 0.32
        off_x = rng.uniform(-0.12, 0.12) * rx
        off_y = rng.uniform(-0.12, 0.12) * ry
        bot_ring = []
        top_ring = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0 + rng.uniform(-0.05, 0.05)
            crag = rib_jags[s] * (0.90 + rng.uniform(-0.09, 0.11))
            px = off_x + math.cos(ang) * rx * shrink * crag
            py = off_y + math.sin(ang) * ry * shrink * crag
            top_in = 0.91 + rng.uniform(-0.07, 0.05)
            dip = px * 0.07 - py * 0.05
            bot_ring.append(bm.verts.new((px, py, z0 + dip * 0.4)))
            top_ring.append(bm.verts.new((off_x + (px - off_x) * top_in, off_y + (py - off_y) * top_in, z1 + dip + rng.uniform(-0.45, 0.45))))

        for s in range(segs):
            s2 = (s + 1) % segs
            bm.faces.new((bot_ring[s], bot_ring[s2], top_ring[s2], top_ring[s]))
        bm.faces.new(top_ring)
        bm.faces.new(list(reversed(bot_ring)))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        f.smooth = False
        cz = f.calc_center_median().z
        if cz < 3.4:
            f.material_index = 1
        elif mat_turf is not None and f.normal.z > 0.72 and cz > top_z - 2.4:
            f.material_index = 2
        else:
            f.material_index = 0

    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = (loc[0], loc[1], 0.0)
    obj.rotation_euler = (0.0, 0.0, rot_z)
    obj.data.materials.append(mat_rock)
    obj.data.materials.append(mat_wet)
    if mat_turf is not None:
        obj.data.materials.append(mat_turf)
    bpy.context.collection.objects.link(obj)
    apply_box_uv(obj, 9.5)
    return obj


def add_gable_roof_mesh(name: str, w: float, l: float, peak_h: float, mat, overhang: float = 0.44, gable_faces_front: bool = False):
    hw = w * 0.5 + (overhang * 0.25 if gable_faces_front else overhang)
    hl = l * 0.5 + (overhang if gable_faces_front else overhang * 0.25)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    v0 = bm.verts.new((-hw, -hl, 0.0))
    v1 = bm.verts.new((hw, -hl, 0.0))
    v2 = bm.verts.new((-hw, hl, 0.0))
    v3 = bm.verts.new((hw, hl, 0.0))
    if gable_faces_front:
        rw = bm.verts.new((-hw, 0.0, peak_h))
        re = bm.verts.new((hw, 0.0, peak_h))
        bm.faces.new([v0, v1, re, rw])
        bm.faces.new([rw, re, v3, v2])
        bm.faces.new([v2, rw, v0])
        bm.faces.new([v1, re, v3])
        bm.faces.new([v0, v1, v3, v2])
    else:
        rs = bm.verts.new((0.0, -hl, peak_h))
        rn = bm.verts.new((0.0, hl, peak_h))
        bm.faces.new([v0, v2, rn, rs])
        bm.faces.new([rs, rn, v3, v1])
        bm.faces.new([v0, rs, v1])
        bm.faces.new([v3, rn, v2])
        bm.faces.new([v0, v1, v3, v2])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    apply_box_uv(obj, 2.2)
    bpy.context.collection.objects.link(obj)
    return obj


def add_thatched_roof(name: str, w: float, l: float, peak_h: float, mat, parent=None):
    hw, hl = w * 0.5 + 0.55, l * 0.5 + 0.55
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings_spec = [(1.0, 1.0, -0.22), (1.02, 1.02, 0.14), (0.84, 0.88, peak_h * 0.45), (0.56, 0.68, peak_h * 0.78)]
    rings = []
    for sx_f, sy_f, zz in rings_spec:
        rx, ry = hw * sx_f, hl * max(sy_f, 0.72)
        c = 0.22
        pts = [
            (-rx, -ry * (1 - c), zz), (-rx * (1 - c), -ry, zz),
            (rx * (1 - c), -ry, zz), (rx, -ry * (1 - c), zz),
            (rx, ry * (1 - c), zz), (rx * (1 - c), ry, zz),
            (-rx * (1 - c), ry, zz), (-rx, ry * (1 - c), zz),
        ]
        rings.append([bm.verts.new(p) for p in pts])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(8):
            kn = (k + 1) % 8
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    bm.faces.new(list(reversed(rings[0])))
    top_r = rings[-1]
    v_ra = bm.verts.new((0.0, -hl * 0.68, peak_h))
    v_rb = bm.verts.new((0.0, hl * 0.68, peak_h))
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


def add_gable_wall_fill(name: str, w: float, l: float, peak_h: float, mat, gable_faces_front: bool, parent):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw, hl = w * 0.5, l * 0.5
    thick = 0.35
    if gable_faces_front:
        for sx in (-hw + thick * 0.5, hw - thick * 0.5):
            v0 = bm.verts.new((sx - thick * 0.5, -hl, 0.0))
            v1 = bm.verts.new((sx - thick * 0.5, hl, 0.0))
            v2 = bm.verts.new((sx - thick * 0.5, 0.0, peak_h))
            v3 = bm.verts.new((sx + thick * 0.5, -hl, 0.0))
            v4 = bm.verts.new((sx + thick * 0.5, hl, 0.0))
            v5 = bm.verts.new((sx + thick * 0.5, 0.0, peak_h))
            bm.faces.new((v0, v1, v2))
            bm.faces.new((v5, v4, v3))
            bm.faces.new((v0, v2, v5, v3))
            bm.faces.new((v2, v1, v4, v5))
            bm.faces.new((v0, v3, v4, v1))
    else:
        for sy in (-hl + thick * 0.5, hl - thick * 0.5):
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


def add_recessed_window(
    parent,
    name: str,
    pos: tuple[float, float, float],
    yaw_rad: float,
    trim_mat,
    sill_mat,
    glass_mat,
    win_w: float = 0.86,
    win_h: float = 1.12,
    shutter_mat=None,
) -> None:
    """Zero-flicker 4-piece deep recessed sash window with zero coplanar geometry behind glass."""
    w_root = bpy.data.objects.new(name, None)
    w_root.location = pos
    w_root.rotation_euler = (0.0, 0.0, yaw_rad)
    w_root.parent = parent
    bpy.context.collection.objects.link(w_root)

    jamb = 0.12
    # Single dark/lit glass pane flush off wall [-0.025 .. -0.075], NO backing solid frame box!
    add_box(f"{name}_Glass", 0.05, win_w, win_h, (-0.050, 0.0, 0.0), glass_mat, parent=w_root)
    # 4 perimeter frame jambs protruding out to -0.19 -> 11.5 cm true shadow reveal
    add_box(f"{name}_JambL", 0.21, jamb, win_h + 2 * jamb, (-0.085, -(win_w + jamb) * 0.5, 0.0), trim_mat, parent=w_root)
    add_box(f"{name}_JambR", 0.21, jamb, win_h + 2 * jamb, (-0.085, (win_w + jamb) * 0.5, 0.0), trim_mat, parent=w_root)
    add_box(f"{name}_Head", 0.21, win_w, jamb, (-0.085, 0.0, (win_h + jamb) * 0.5), trim_mat, parent=w_root)
    add_box(f"{name}_SillTrim", 0.21, win_w, jamb, (-0.085, 0.0, -(win_h + jamb) * 0.5), trim_mat, parent=w_root)
    # Thin muntin bars strictly proud of glass [-0.095 .. -0.125]
    add_box(f"{name}_BarV", 0.03, 0.05, win_h - 0.02, (-0.110, 0.0, 0.0), trim_mat, parent=w_root)
    add_box(f"{name}_BarH", 0.03, win_w - 0.02, 0.05, (-0.110, 0.0, 0.14), trim_mat, parent=w_root)
    # Stone sill & lintel
    add_box(f"{name}_Sill", 0.34, win_w + 0.40, 0.14, (-0.15, 0.0, -(win_h * 0.5 + 0.17)), sill_mat, parent=w_root)
    add_box(f"{name}_Lintel", 0.26, win_w + 0.36, 0.15, (-0.11, 0.0, win_h * 0.5 + 0.17), sill_mat, parent=w_root)
    if shutter_mat is not None:
        sh_y = win_w * 0.5 + jamb + 0.22
        add_box(f"{name}_ShL", 0.06, 0.34, win_h + 0.12, (-0.08, -sh_y, 0.0), shutter_mat, parent=w_root)
        add_box(f"{name}_ShR", 0.06, 0.34, win_h + 0.12, (-0.08, sh_y, 0.0), shutter_mat, parent=w_root)


def build_baltimore_beacon_tower(name: str, loc: tuple[float, float, float], mat_white, mat_stone, mat_iron, mat_slit):
    """
    Iconic slender ogival-conical whitewashed tower of Baltimore Beacon ("Lot's Wife", 1848):
    15.2 m tall above clifftop plinth, graceful parabolic taper from r=2.45 m to 0.55 m apex dome + finial mast & sphere.
    """
    bx, by, bz = loc
    add_cyl(f"{name}_BasePlinth", 3.10, 2.65, 3.8, 24, (bx, by, bz - 1.0), mat_stone, tile=2.4)
    # Recessed dark entrance archway & stone surround on harbour-facing west side
    add_box(f"{name}_DoorRecess", 0.20, 1.05, 1.85, (bx - 2.62, by, bz + 0.55), mat_slit)
    add_box(f"{name}_DoorLintel", 0.32, 1.45, 0.28, (bx - 2.68, by, bz + 1.56), mat_stone)

    mesh = bpy.data.meshes.new(f"{name}_Shaft")
    bm = bmesh.new()
    segs = 28
    rings_spec = []
    height = 14.8
    for i in range(15):
        t = i / 14.0
        z = t * height
        r = 2.45 * (1.0 - 0.775 * (t ** 1.32))
        rings_spec.append((z, r))
    r_tip = rings_spec[-1][1]
    rings_spec.append((height + 0.30, r_tip * 0.78))
    rings_spec.append((height + 0.52, r_tip * 0.42))

    rings = []
    for z, r in rings_spec:
        ring = [bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)) for a in [(k / segs) * math.pi * 2.0 for k in range(segs)]]
        rings.append(ring)

    v_top = bm.verts.new((0.0, 0.0, height + 0.64))
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    for k in range(segs):
        k2 = (k + 1) % segs
        bm.faces.new((rings[-1][k], rings[-1][k2], v_top))
    bm.faces.new(list(reversed(rings[0])))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()

    shaft = bpy.data.objects.new(f"{name}_Shaft", mesh)
    shaft.location = (bx, by, bz + 0.7)
    shaft.data.materials.append(mat_white)
    bpy.context.collection.objects.link(shaft)
    apply_wall_uv(shaft, 3.0)

    add_cyl(f"{name}_Mast", 0.085, 0.06, 2.2, 10, (bx, by, bz + height + 1.9), mat_iron, tile=1.0)
    bm_sp = bmesh.new()
    bmesh.ops.create_uvsphere(bm_sp, u_segments=12, v_segments=8, radius=0.25)
    sp_me = bpy.data.meshes.new(f"{name}_FinialBall")
    bm_sp.to_mesh(sp_me)
    bm_sp.free()
    sp = bpy.data.objects.new(f"{name}_FinialBall", sp_me)
    sp.location = (bx, by, bz + height + 2.55)
    sp.data.materials.append(mat_iron)
    bpy.context.collection.objects.link(sp)


def build_cottage(
    prefix: str,
    bx: float,
    by: float,
    bz: float,
    w: float,
    l: float,
    h: float,
    rot_deg: float,
    mat_wall,
    mat_roof,
    mat_win,
    mat_win_lit,
    mat_stone,
    mat_coping,
    mat_quoin,
    mat_trim=None,
    mat_shop=None,
    mat_awning=None,
    mat_door=None,
    mat_iron=None,
    mat_shutter=None,
    dormers: int = 0,
    chimneys: int = 1,
    gable_faces_front: bool = False,
    thatched: bool = False,
    quoins: bool = True,
    pub_sign: bool = False,
    porch: bool = False,
):
    """West Cork coastal cottage / weathered Irish townhouse with zero-flicker recessed windows & masonry quoins."""
    t_mat = mat_trim if mat_trim is not None else make_simple_mat("FallbackTrim", (0.92, 0.91, 0.87))
    root = bpy.data.objects.new(prefix, None)
    root.location = (bx, by, bz)
    root.rotation_euler = (0.0, 0.0, math.radians(rot_deg))
    bpy.context.collection.objects.link(root)

    # Deep stone masonry cellar plinth grounded 4.5 m into sloped coastal terrain so downhill edges never float!
    add_box(f"{prefix}_Plinth", w + 0.45, l + 0.45, 4.6, (0.0, 0.0, -2.15), mat_stone, tile=2.8, parent=root)
    add_box(f"{prefix}_WaterTable", w + 0.22, l + 0.22, 0.22, (0.0, 0.0, 0.18), mat_coping, tile=2.4, parent=root)
    add_box(f"{prefix}_Body", w, l, h, (0.0, 0.0, 0.12 + h * 0.5), mat_wall, tile=3.2, parent=root, wall_uv=True)

    rows = 2 if h >= 5.2 else 1
    if quoins and not thatched and rows >= 2:
        n_q = max(3, int(h // 1.0))
        q_step = (h - 0.45) / n_q
        for cx_s in (-1.0, 1.0):
            for cy_s in (-1.0, 1.0):
                for qi in range(n_q):
                    long_x = (qi % 2) == 0
                    add_box(
                        f"{prefix}_Quoin_{int(cx_s)}_{int(cy_s)}_{qi}",
                        0.50 if long_x else 0.32,
                        0.32 if long_x else 0.50,
                        q_step * 0.72,
                        (cx_s * (w * 0.5 - 0.11), cy_s * (l * 0.5 - 0.11), 0.42 + (qi + 0.5) * q_step),
                        mat_quoin,
                        tile=1.8,
                        parent=root,
                    )

    span = l if gable_faces_front else w
    ridge_h = span * (0.46 if thatched else 0.38)
    if thatched:
        roof = add_thatched_roof(f"{prefix}_ThatchRoof", w, l, ridge_h, mat_roof, parent=root)
        roof.location = (0.0, 0.0, 0.12 + h - 0.06)
    else:
        add_gable_wall_fill(f"{prefix}_GableFill", w, l, ridge_h, mat_wall, gable_faces_front, root)
        roof = add_gable_roof_mesh(f"{prefix}_Roof", w, l, ridge_h, mat_roof, gable_faces_front=gable_faces_front)
        roof.location = (0.0, 0.0, 0.12 + h - 0.04)
        roof.parent = root
        if mat_iron is not None and not gable_faces_front:
            add_box(f"{prefix}_GutterF", 0.15, l + 0.42, 0.12, (-w * 0.5 - 0.40, 0.0, 0.12 + h - 0.02), mat_iron, parent=root)
            add_cyl(f"{prefix}_Downpipe", 0.055, 0.055, h - 0.2, 6, (-w * 0.5 - 0.10, l * 0.46, 0.12 + h * 0.5), mat_iron, parent=root)

    # Chimneys
    if chimneys > 0:
        c_ys = [-l * 0.42] if (chimneys == 1 and not gable_faces_front) else ([-l * 0.42, l * 0.42] if not gable_faces_front else [0.0])
        c_xs = [0.0] if not gable_faces_front else ([-w * 0.42] if chimneys == 1 else [-w * 0.42, w * 0.42])
        for cx_l in c_xs:
            for cy_l in c_ys:
                add_box(f"{prefix}_Chim_{cx_l:.1f}_{cy_l:.1f}", 0.92, 1.12, 1.9, (cx_l, cy_l, 0.12 + h + ridge_h * 0.78), mat_stone, tile=1.8, parent=root)
                add_box(f"{prefix}_ChimCap_{cx_l:.1f}_{cy_l:.1f}", 1.08, 1.28, 0.14, (cx_l, cy_l, 0.12 + h + ridge_h * 0.78 + 0.98), mat_coping, parent=root)

    # Open-framed Irish pub / shopfront on -X facade (zero coplanar overlap!)
    if mat_shop is not None:
        add_box(f"{prefix}_ShopStall", 0.18, l * 0.92, 0.56, (-w * 0.5 - 0.08, 0.0, 0.40), mat_shop, tile=1.8, parent=root)
        add_box(f"{prefix}_ShopFascia", 0.20, l * 0.94, 0.56, (-w * 0.5 - 0.09, 0.0, 2.34), mat_shop, tile=1.8, parent=root)
        add_box(f"{prefix}_ShopCornice", 0.34, l * 0.97, 0.20, (-w * 0.5 - 0.12, 0.0, 2.68), t_mat, tile=1.5, parent=root)
        for py_f in (-0.44, -0.10, 0.10, 0.44):
            add_box(f"{prefix}_ShopPil_{py_f:.2f}", 0.20, 0.22, 1.44, (-w * 0.5 - 0.09, l * py_f, 1.38), mat_shop, tile=1.8, parent=root)
        add_box(f"{prefix}_ShopGlassL", 0.05, l * 0.26, 1.24, (-w * 0.5 - 0.05, -l * 0.27, 1.34), mat_win_lit, parent=root)
        add_box(f"{prefix}_ShopGlassR", 0.05, l * 0.26, 1.24, (-w * 0.5 - 0.05, l * 0.27, 1.34), mat_win_lit, parent=root)
        door_mat = mat_door if mat_door is not None else mat_shop
        add_box(f"{prefix}_ShopDoor", 0.10, 1.10, 1.98, (-w * 0.5 - 0.06, 0.0, 1.12), door_mat, parent=root)
        if mat_awning is not None:
            add_box(f"{prefix}_Awning", 1.15, l * 0.68, 0.10, (-w * 0.5 - 0.60, 0.0, 2.42), mat_awning, rot_y=0.30, parent=root)

    if pub_sign and mat_iron is not None:
        add_box(f"{prefix}_SignArm", 1.10, 0.08, 0.08, (-w * 0.5 - 0.52, -l * 0.18, 3.20), mat_iron, parent=root)
        add_box(f"{prefix}_SignBoard", 0.60, 0.08, 0.46, (-w * 0.5 - 0.72, -l * 0.18, 2.82), mat_quoin, parent=root)

    cols = 3 if l >= 11.2 else 2
    step_y = l / max(1, cols)
    step_z = h / max(1, rows)
    for r in range(rows):
        if r == 0 and mat_shop is not None:
            continue
        z_off = 0.12 + (r + 0.54) * step_z
        for c in range(cols):
            wy = -l * 0.5 + (c + 0.5) * step_y
            if r == 0 and c == cols // 2:
                add_box(f"{prefix}_DoorStep", 0.52, 1.35, 0.22, (-w * 0.5 - 0.22, wy, 0.20), mat_coping, parent=root)
                add_box(f"{prefix}_Door", 0.14, 1.05, 2.02, (-w * 0.5 - 0.05, wy, 1.14), mat_door if mat_door is not None else t_mat, parent=root)
                if porch:
                    add_box(f"{prefix}_Porch", 1.15, 1.75, 2.25, (-w * 0.5 - 0.54, wy, 1.24), mat_wall, tile=2.8, parent=root, wall_uv=True)
                    pr = add_gable_roof_mesh(f"{prefix}_PorchRoof", 1.25, 1.85, 0.80, mat_roof, overhang=0.14, gable_faces_front=True)
                    pr.location = (-w * 0.5 - 0.54, wy, 2.36)
                    pr.parent = root
            else:
                gl = mat_win_lit if (r + c) % 3 == 0 else mat_win
                add_recessed_window(root, f"{prefix}_WinF_{r}_{c}", (-w * 0.5, wy, z_off), 0.0, t_mat, mat_coping, gl, shutter_mat=mat_shutter if rows == 1 else None)
            if r == rows - 1:
                add_recessed_window(root, f"{prefix}_WinB_{r}_{c}", (w * 0.5, wy, z_off), math.pi, t_mat, mat_coping, mat_win)

    for di in range(dormers):
        dy_l = 0.0 if dormers == 1 else (di - (dormers - 1) * 0.5) * (l * 0.45)
        dx_l = -w * 0.27
        dz = 0.12 + h + ridge_h * 0.36
        add_box(f"{prefix}_Dormer_{di}", 1.85, 1.48, 1.32, (dx_l, dy_l, dz), mat_wall, tile=2.0, parent=root, wall_uv=True)
        add_recessed_window(root, f"{prefix}_DormerWin_{di}", (dx_l - 0.92, dy_l, dz), 0.0, t_mat, mat_coping, mat_win, win_w=0.72, win_h=0.82)
        dr = add_gable_roof_mesh(f"{prefix}_DormerRoof_{di}", 2.0, 1.65, 0.72, mat_roof, overhang=0.12)
        dr.location = (dx_l, dy_l, dz + 0.65)
        dr.parent = root


def build_fishing_boat(
    name: str,
    loc: tuple[float, float, float],
    rot_deg: float,
    length: float,
    mat_hull,
    mat_trim,
    mat_deck,
    mat_cabin,
    has_gantry: bool = False,
):
    rot = math.radians(rot_deg)
    ca, sa = math.cos(rot), math.sin(rot)
    beam = length * 0.30
    mesh = bpy.data.meshes.new(f"{name}_Hull")
    bm = bmesh.new()
    segs = 8
    rings = []
    for i in range(segs + 1):
        t = i / segs
        y = (t - 0.5) * length
        half_b = beam * 0.5 * math.sin(max(0.08, t) ** 0.72 * math.pi)
        if t < 0.08:
            half_b = max(beam * 0.24, half_b)
        sheer_z = 0.82 + (t - 0.5) ** 2 * 0.65
        keel_z = -0.95 if t < 0.85 else -0.35
        rings.append([
            bm.verts.new((-half_b, y, sheer_z)),
            bm.verts.new((-half_b * 0.48, y, keel_z * 0.55)),
            bm.verts.new((0.0, y, keel_z)),
            bm.verts.new((half_b * 0.48, y, keel_z * 0.55)),
            bm.verts.new((half_b, y, sheer_z)),
        ])
    for i in range(segs):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            bm.faces.new([r0[k], r0[k + 1], r1[k + 1], r1[k]])
        bm.faces.new([r0[4], r0[0], r1[0], r1[4]])
    bm.faces.new([rings[0][0], rings[0][4], rings[0][3], rings[0][2], rings[0][1]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    hull = bpy.data.objects.new(f"{name}_Hull", mesh)
    hull.location = loc
    hull.rotation_euler = (0.0, 0.0, rot)
    hull.data.materials.append(mat_hull)
    bpy.context.collection.objects.link(hull)
    apply_box_uv(hull, 2.0)

    wy = -length * 0.14
    add_box(f"{name}_Cab", beam * 0.62, length * 0.24, 1.45, (loc[0] - sa * wy, loc[1] + ca * wy, 1.35), mat_cabin, tile=1.5, rot_z=rot)
    add_cyl(f"{name}_Mast", 0.09, 0.06, length * 0.72, 7, (loc[0] + sa * (length * 0.08), loc[1] - ca * (length * 0.08), 1.0 + length * 0.36), mat_deck, tile=1.5)
    add_box(f"{name}_DeckStrip", beam * 0.68, length * 0.45, 0.2, (loc[0] + sa * (length * 0.14), loc[1] - ca * (length * 0.14), 0.90), mat_trim, tile=1.5, rot_z=rot)
    if has_gantry:
        gy = -length * 0.34
        add_box(f"{name}_Gantry", beam * 0.72, 0.22, 1.85, (loc[0] - sa * gy, loc[1] + ca * gy, 1.85), mat_cabin, tile=1.2, rot_z=rot)


def merge_static_meshes_by_material() -> None:
    """Combines non-animated static harbour meshes sharing the same material to keep runtime draw calls low."""
    groups: dict[str, list[bpy.types.Object]] = {}
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        if (obj.name.startswith("CC_Boat_") or obj.name.startswith("Balt_Boat_")) and obj.name.endswith("_Hull"):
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


def export_glb(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=80,
        export_materials="EXPORT",
    )
    print(f"Exported {path.relative_to(ROOT)} ({path.stat().st_size // 1024} KB)")


def render_preview(out_png: Path, cam_loc: tuple[float, float, float], target_loc: tuple[float, float, float], lens: float = 32.0) -> None:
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
        scene.render.filepath = str(out_png)

        world = bpy.data.worlds.new("PreviewWorld")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.55, 0.71, 0.88, 1.0)
            bg.inputs[1].default_value = 1.12

        sun_data = bpy.data.lights.new("PreviewSun", type="SUN")
        sun_data.energy = 3.2
        sun_obj = bpy.data.objects.new("PreviewSun", sun_data)
        sun_obj.rotation_euler = (math.radians(48.0), math.radians(-16.0), math.radians(-42.0))
        bpy.context.collection.objects.link(sun_obj)

        cam_data = bpy.data.cameras.new("PreviewCam")
        cam_data.lens = lens
        cam_data.clip_end = 4000.0
        cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
        cam_obj.location = cam_loc
        direction = Vector(target_loc) - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(cam_obj)
        scene.camera = cam_obj

        bpy.ops.render.render(write_still=True)

        bpy.data.objects.remove(cam_obj, do_unlink=True)
        bpy.data.objects.remove(sun_obj, do_unlink=True)
        bpy.data.cameras.remove(cam_data)
        bpy.data.lights.remove(sun_data)
    except Exception as exc:
        print(f"[preview skipped: {exc}]")


def build_fastnet_rock() -> None:
    reset_scene()

    mat_crag = make_pbr_mat("FastnetSlateCrag", "rustic_stone_wall", tint=(0.44, 0.45, 0.47), normal_strength=0.95, rough_mult=1.05)
    mat_wet = make_pbr_mat("FastnetWetSkirt", "mossy_stone_wall", tint=(0.24, 0.27, 0.28), normal_strength=0.90, rough_mult=0.58)
    mat_granite = make_pbr_mat("FastnetGranite", "old_stone_wall_02", tint=(0.76, 0.74, 0.70), normal_strength=0.80, rough_mult=0.95)
    mat_granite_band = make_pbr_mat("FastnetGraniteDarkBand", "old_stone_wall_02", tint=(0.30, 0.31, 0.34), normal_strength=0.80, rough_mult=0.95)
    mat_whitewash = make_pbr_mat("FastnetWhite", "painted_plaster_wall", tint=(0.94, 0.94, 0.92), normalize_base=True, normal_strength=0.55, rough_mult=0.82)
    mat_iron = make_simple_mat("FastnetIron", (0.12, 0.14, 0.16), rough=0.45, metal=0.65)
    mat_copper = make_simple_mat("FastnetCopper", (0.24, 0.40, 0.36), rough=0.48, metal=0.45)
    mat_lantern = make_simple_mat("FastnetLanternGlass", (0.98, 0.96, 0.88), rough=0.15, metal=0.1, emit=(1.0, 0.95, 0.80), emit_strength=4.5)
    mat_concrete = make_pbr_mat("FastnetConcrete", "cobblestone_02", tint=(0.66, 0.65, 0.62), normal_strength=0.70, rough_mult=0.95)

    add_rock_mass("Fastnet_MainRock", 42.0, 22.0, 23.5, -13.5, (0.0, 0.0, 0.0), math.radians(24.0), 101, mat_crag, mat_wet, subdiv=4)
    add_rock_mass("Fastnet_EastShoulder", 24.0, 15.0, 14.5, -11.0, (24.0, 9.0, 0.0), math.radians(15.0), 202, mat_crag, mat_wet, subdiv=3)
    add_rock_mass("Fastnet_WestSpur", 19.0, 13.0, 12.0, -11.0, (-27.0, -7.0, 0.0), math.radians(-18.0), 303, mat_crag, mat_wet, subdiv=3)
    add_rock_mass("Fastnet_LittleFastnet", 14.5, 9.5, 8.8, -12.0, (-41.0, -24.0, 0.0), math.radians(32.0), 404, mat_crag, mat_wet, subdiv=3)
    add_rock_mass("Fastnet_TidalReef_S", 11.0, 7.0, 3.8, -10.0, (14.0, -24.0, 0.0), math.radians(-10.0), 505, mat_crag, mat_wet, subdiv=2)

    add_box("Fastnet_LandingPlatform", 13.0, 9.5, 7.5, (19.5, 13.5, 3.2), mat_concrete, tile=2.5, rot_z=math.radians(22.0))
    add_box("Fastnet_LowerSteps", 6.0, 4.5, 3.8, (27.0, 15.5, 1.2), mat_concrete, tile=2.0, rot_z=math.radians(22.0))
    add_box("Fastnet_Helipad", 11.0, 11.0, 1.2, (-14.0, 7.5, 11.2), mat_concrete, tile=3.0, rot_z=math.radians(12.0))
    add_box("Fastnet_Helipad_H1", 0.9, 5.2, 0.14, (-16.2, 7.5, 11.86), mat_whitewash, tile=2.0, rot_z=math.radians(12.0))
    add_box("Fastnet_Helipad_H2", 0.9, 5.2, 0.14, (-11.8, 7.5, 11.86), mat_whitewash, tile=2.0, rot_z=math.radians(12.0))
    add_box("Fastnet_Helipad_H3", 4.6, 0.9, 0.14, (-14.0, 7.5, 11.86), mat_whitewash, tile=2.0, rot_z=math.radians(12.0))
    add_cyl("Fastnet_CraneMast", 0.25, 0.20, 6.5, 8, (18.5, 11.5, 9.2), mat_iron, tile=1.0)
    add_box("Fastnet_CraneBoom", 6.8, 0.28, 0.28, (21.5, 13.2, 11.8), mat_iron, tile=1.0, rot_z=math.radians(28.0))

    add_cyl("Fastnet_PlinthLower", 7.4, 6.6, 8.0, 24, (0.0, 0.0, 12.0), mat_granite_band, tile=3.2)
    add_cyl("Fastnet_PlinthUpper", 6.6, 5.7, 5.0, 24, (0.0, 0.0, 18.5), mat_granite, tile=3.2)
    add_cyl("Fastnet_TowerLower", 5.65, 4.65, 10.5, 24, (0.0, 0.0, 26.25), mat_granite, tile=3.0)
    add_cyl("Fastnet_TowerBand", 4.65, 4.35, 3.2, 24, (0.0, 0.0, 33.1), mat_granite_band, tile=2.8)
    add_cyl("Fastnet_TowerUpper", 4.35, 3.55, 9.5, 24, (0.0, 0.0, 39.45), mat_granite, tile=2.8)
    add_box("Fastnet_KeepersAnnex", 7.6, 5.8, 5.2, (7.6, -4.5, 14.5), mat_granite, tile=2.8, rot_z=math.radians(24.0))
    add_cyl("Fastnet_GalleryCorbel", 3.55, 4.45, 1.5, 24, (0.0, 0.0, 44.95), mat_granite, tile=2.2)
    add_cyl("Fastnet_GalleryRail", 4.38, 4.38, 1.25, 24, (0.0, 0.0, 46.3), mat_iron, tile=2.0)
    add_cyl("Fastnet_Watchroom", 3.25, 3.25, 2.0, 20, (0.0, 0.0, 46.7), mat_whitewash, tile=2.0)
    add_cyl("Fastnet_LanternBase", 2.85, 2.85, 0.6, 20, (0.0, 0.0, 47.9), mat_iron, tile=1.5)
    add_cyl("Fastnet_LanternOptic", 2.45, 2.45, 2.3, 18, (0.0, 0.0, 49.25), mat_lantern, tile=1.5)
    for k in range(6):
        ang = (k / 6.0) * math.pi * 2.0
        add_box(f"Fastnet_Astragal_{k}", 0.14, 0.14, 2.5, (math.cos(ang) * 2.52, math.sin(ang) * 2.52, 49.25), mat_iron, tile=1.0, rot_z=ang)
    add_cyl("Fastnet_Cupola", 2.75, 0.75, 2.2, 20, (0.0, 0.0, 51.5), mat_copper, tile=2.0)
    add_cyl("Fastnet_VentBall", 0.52, 0.52, 0.9, 12, (0.0, 0.0, 53.0), mat_copper, tile=1.0)
    add_cyl("Fastnet_Finial", 0.10, 0.03, 1.4, 8, (0.0, 0.0, 54.0), mat_iron, tile=1.0)

    export_glb(OUT_ROCK)


def build_fastnet_harbors() -> None:
    reset_scene()
    anchors, sample_xz = load_dem_sampler()

    def w_to_bl(wx: float, wz: float, wy: float) -> tuple[float, float, float]:
        return (wx, -wz, wy)

    # Baked weathered West Cork PBR stone, cliff strata, timber, painted Irish renders & roofs
    mat_stone_quay = make_pbr_mat("WestCorkQuayStone", "old_stone_wall_02", tint=(0.54, 0.52, 0.48), normal_strength=1.10, rough_mult=0.98)
    mat_stone_wet = make_pbr_mat("WestCorkWetQuay", "mossy_stone_wall", tint=(0.25, 0.28, 0.23), normal_strength=1.05, rough_mult=0.52)
    mat_castle_stone = make_pbr_mat("DunNaSeadStone", "old_stone_wall_02", tint=(0.60, 0.57, 0.51), normal_strength=1.22, rough_mult=0.98, weathered=True, weather_seed=5)
    mat_abbey_stone = make_pbr_mat("SherkinAbbeyStone", "mossy_stone_wall", tint=(0.66, 0.64, 0.58), normal_strength=1.18, rough_mult=1.0, weathered=True, weather_seed=9)
    mat_sandstone = make_pbr_mat("WestCorkSandstone", "rustic_stone_wall", tint=(0.86, 0.76, 0.62), normal_strength=1.15, rough_mult=0.96, weathered=True, weather_seed=14)
    mat_cliff_strata = make_pbr_mat("CorkCliffStrata", "old_stone_wall_02", tint=(0.52, 0.46, 0.37), normal_strength=1.05, rough_mult=1.04)
    mat_cliff_wet = make_pbr_mat("CorkCliffWet", "mossy_stone_wall", tint=(0.20, 0.22, 0.19), normal_strength=0.95, rough_mult=0.54)
    mat_cliff_turf = make_pbr_mat("CorkCliffTurf", "painted_plaster_wall", tint=(0.17, 0.28, 0.14), normalize_base=True, normal_strength=0.75, rough_mult=0.96)
    mat_granite_coping = make_pbr_mat("WestCorkCoping", "cobblestone_02", tint=(0.68, 0.67, 0.63), normal_strength=0.85, rough_mult=0.92)
    mat_plaza_stone = make_pbr_mat("WestCorkPlaza", "cobblestone_02", tint=(0.58, 0.56, 0.52), normal_strength=0.88, rough_mult=0.94)
    mat_timber = make_pbr_mat("WestCorkPontoon", "brown_planks_05", tint=(0.86, 0.76, 0.64), normal_strength=0.85, rough_mult=0.92)

    # Authentic weathered West Cork coastal render palette (normalized roughcast + vertical damp/eave weathering!)
    mat_white_wall = make_pbr_mat("WestCorkWhiteWall", "painted_plaster_wall", tint=(0.91, 0.89, 0.85), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=17)
    mat_cream_wall = make_pbr_mat("WestCorkCreamWall", "painted_plaster_wall", tint=(0.88, 0.80, 0.67), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=21)
    mat_ochre_wall = make_pbr_mat("BaltOchreHouse", "painted_plaster_wall", tint=(0.76, 0.57, 0.36), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=25)
    mat_crimson_wall = make_pbr_mat("BaltCrimsonPub", "painted_plaster_wall", tint=(0.66, 0.20, 0.22), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=29)
    mat_rose_wall = make_pbr_mat("BaltRoseHouse", "painted_plaster_wall", tint=(0.76, 0.42, 0.48), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=33)
    mat_navy_wall = make_pbr_mat("BaltNavyHouse", "painted_plaster_wall", tint=(0.18, 0.30, 0.45), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=37)
    mat_peach_wall = make_pbr_mat("BaltPeachHouse", "painted_plaster_wall", tint=(0.84, 0.64, 0.52), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=41)
    mat_sage_wall = make_pbr_mat("BaltSageHouse", "painted_plaster_wall", tint=(0.56, 0.68, 0.59), normalize_base=True, normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=45)
    mat_blue_wall = make_pbr_mat("WestCorkBlueWall", "blue_plaster_weathered", tint=(0.58, 0.72, 0.80), normal_strength=1.15, rough_mult=0.92, weathered=True, weather_seed=49)

    mat_shop_burg = make_pbr_mat("BaltShopBurgundy", "painted_plaster_wall", tint=(0.48, 0.14, 0.16), normalize_base=True, normal_strength=0.45)
    mat_shop_navy = make_pbr_mat("BaltShopNavy", "painted_plaster_wall", tint=(0.14, 0.24, 0.38), normalize_base=True, normal_strength=0.45)
    mat_shop_teal = make_pbr_mat("BaltShopTeal", "painted_plaster_wall", tint=(0.12, 0.46, 0.46), normalize_base=True, normal_strength=0.45)
    mat_shop_green = make_pbr_mat("BaltShopGreen", "painted_plaster_wall", tint=(0.16, 0.36, 0.24), normalize_base=True, normal_strength=0.45)

    mat_slate = make_pbr_mat("WestCorkSlateRoof", "roof_slates_02", tint=(0.29, 0.32, 0.37), normal_strength=0.95, rough_mult=0.88)
    mat_charcoal = make_pbr_mat("BaltCharcoalSlate", "roof_slates_02", tint=(0.22, 0.24, 0.29), normal_strength=0.95, rough_mult=0.88)
    mat_terracotta = make_pbr_mat("WestCorkTileRoof", "clay_roof_tiles_02", tint=(0.88, 0.56, 0.40), normal_strength=0.95, rough_mult=0.90)
    mat_thatch = make_thatch_material("IrishThatchRoof")

    # Deep non-flickering window glass (dark exterior reflection + very subtle pub warm glow at night)
    mat_win = make_simple_mat("WestCorkWindow", (0.03, 0.05, 0.08), rough=0.20, metal=0.10)
    mat_win_lit = make_simple_mat("WestCorkWarmWindow", (0.04, 0.03, 0.025), rough=0.20, metal=0.10, emit=(0.90, 0.50, 0.14), emit_strength=0.05)
    mat_slit_win = make_simple_mat("BaltArrowSlit", (0.03, 0.04, 0.05), rough=0.35)
    mat_trim_white = make_simple_mat("BaltTrimWhite", (0.91, 0.90, 0.86), rough=0.58)
    mat_trim_dark = make_simple_mat("BaltTrimDark", (0.16, 0.17, 0.19), rough=0.62)
    mat_door_wood = make_simple_mat("BaltDarkOak", (0.18, 0.12, 0.08), rough=0.82)
    mat_quoin = make_simple_mat("BaltDressedQuoin", (0.56, 0.53, 0.47), rough=0.86)
    mat_coping = make_simple_mat("BaltCopingStone", (0.52, 0.51, 0.48), rough=0.85)
    mat_shutter_green = make_simple_mat("BaltShutterGreen", (0.24, 0.38, 0.28), rough=0.68)
    mat_shrub = make_simple_mat("WestCorkFoliage", (0.15, 0.26, 0.13), rough=0.92)
    mat_black_band = make_simple_mat("LightBlackBand", (0.10, 0.11, 0.13), rough=0.45, metal=0.55)
    mat_hull_navy = make_simple_mat("BoatNavy", (0.10, 0.20, 0.38), rough=0.45)
    mat_hull_red = make_simple_mat("BoatRed", (0.68, 0.13, 0.12), rough=0.45)
    mat_hull_blue = make_simple_mat("BoatCobalt", (0.14, 0.36, 0.68), rough=0.45)
    mat_hull_white = make_simple_mat("BoatWhite", (0.92, 0.92, 0.90), rough=0.42)
    mat_hull_green = make_simple_mat("BoatGreen", (0.14, 0.36, 0.24), rough=0.48)
    mat_rnli_orange = make_simple_mat("RNLIOrange", (0.88, 0.32, 0.08), rough=0.38)
    mat_iron = make_simple_mat("WestCorkIron", (0.13, 0.15, 0.17), rough=0.45, metal=0.65)
    mat_lamp_glow = make_simple_mat("BaltLampGlow", (0.96, 0.88, 0.66), rough=0.18, emit=(1.0, 0.82, 0.42), emit_strength=1.35)
    mat_flag_green = make_simple_mat("IrishFlagGreen", (0.12, 0.56, 0.26), rough=0.70)

    def b_cot(name, wx, wz, bz, w, l, h, rdeg, mw, mr, **kwargs):
        bx, by, gz = w_to_bl(wx, wz, bz)
        build_cottage(
            name, bx, by, gz, w, l, h, rdeg,
            mw, mr, mat_win, mat_win_lit, mat_stone_quay, mat_coping, mat_quoin,
            mat_door=mat_door_wood, mat_iron=mat_iron, mat_shutter=mat_shutter_green, **kwargs
        )

    # =========================================================================
    # 1. CAPE CLEAR — NORTH HARBOUR (berth at wx=7060.0, wz=-610.0)
    # =========================================================================
    cc_quay_x, cc_quay_z = 7148.0, -610.0
    add_box("CC_NorthQuay", 22.0, 82.0, 12.5, w_to_bl(cc_quay_x, cc_quay_z, -3.5), mat_stone_quay, tile=3.4)
    add_box("CC_NorthQuayCap", 23.0, 83.0, 0.65, w_to_bl(cc_quay_x, cc_quay_z, 2.75), mat_granite_coping, tile=2.8)
    add_box("CC_NorthSlipway", 14.0, 18.0, 4.0, w_to_bl(7134.0, -562.0, 0.3), mat_stone_quay, tile=3.0)
    add_box("CC_NorthPontoon", 52.0, 4.0, 0.72, w_to_bl(7114.0, -606.0, 0.75), mat_timber, tile=2.5)
    for px in (7090.0, 7102.0, 7114.0, 7126.0, 7138.0):
        for pz in (-608.1, -603.9):
            add_cyl(f"CC_Pile_{int(px)}_{int(pz)}", 0.24, 0.24, 9.5, 8, w_to_bl(px, pz, -2.1), mat_timber, tile=1.5)
    add_box("CC_WestSpur", 32.0, 12.0, 11.0, w_to_bl(6986.0, -618.0, -3.2), mat_stone_quay, tile=3.2, rot_z=math.radians(18.0))
    add_box("CC_WestSpurCap", 32.8, 12.6, 0.6, w_to_bl(6986.0, -618.0, 2.3), mat_granite_coping, tile=2.8, rot_z=math.radians(18.0))
    add_cyl("CC_PierLightPost", 0.22, 0.16, 4.2, 8, w_to_bl(7139.0, -648.0, 5.0), mat_iron, tile=1.0)

    build_fishing_boat("CC_Boat_1", w_to_bl(7118.0, -600.8, 0.0), 90.0, 11.2, mat_hull_navy, mat_timber, mat_timber, mat_white_wall, True)
    build_fishing_boat("CC_Boat_2", w_to_bl(7098.0, -600.5, 0.0), 270.0, 9.8, mat_hull_red, mat_timber, mat_timber, mat_cream_wall, False)
    build_fishing_boat("CC_Boat_3", w_to_bl(7042.0, -662.0, 0.0), 15.0, 10.6, mat_hull_white, mat_hull_green, mat_timber, mat_white_wall, False)

    cc_cottages = [
        ("CC_Cottage_1", 7174.0, -606.0, 8.2, 12.5, 5.4, 8.0, mat_white_wall, mat_slate),
        ("CC_Cottage_2", 7180.0, -636.0, 8.4, 13.0, 5.6, -5.0, mat_cream_wall, mat_slate),
        ("CC_Cottage_3", 7182.0, -672.0, 7.8, 11.5, 5.2, 12.0, mat_blue_wall, mat_slate),
        ("CC_Cottage_4", 7152.0, -528.0, 9.2, 14.0, 6.0, -18.0, mat_white_wall, mat_terracotta),
        ("CC_Cottage_5", 7092.0, -502.0, 8.6, 12.8, 5.5, 78.0, mat_cream_wall, mat_slate),
        ("CC_Cottage_6", 6952.0, -604.0, 8.2, 12.2, 5.4, 12.0, mat_white_wall, mat_slate),
        ("CC_Cottage_7", 6945.0, -650.0, 8.0, 11.8, 5.3, -8.0, mat_white_wall, mat_terracotta),
    ]
    for name, wx, wz, w, l, h, rdeg, mw, mr in cc_cottages:
        gh = max(3.0, sample_xz(wx, wz))
        b_cot(name, wx, wz, gh, w, l, h, rdeg, mw, mr, mat_trim=mat_trim_white)

    # =========================================================================
    # 2. BALTIMORE SOUND ENTRANCE — BEACON POINT ("LOT'S WIFE") & SHERKIN ISLAND
    # =========================================================================
    bb = anchors["landmarks"]["baltimore_beacon"]
    bb_x, bb_z, bb_h = float(bb["x"]), float(bb["z"]), max(16.0, float(bb["h"]))
    # Stratified rock crag podium directly beneath the Beacon so its plinth seats into Devonian sandstone!
    bb_bx, bb_by, _ = w_to_bl(bb_x, bb_z, 0.0)
    add_stratified_cliff_cluster("Beacon_CragPodium", (bb_bx, bb_by, 0.0), 12.5, 11.5, bb_h + 0.3, bb_h - 9.0, math.radians(12.0), 609, mat_cliff_strata, mat_cliff_wet, mat_cliff_turf, tiers=2)
    build_baltimore_beacon_tower("Balt_Beacon", w_to_bl(bb_x, bb_z, bb_h), mat_white_wall, mat_stone_quay, mat_iron, mat_slit_win)

    beacon_cliffs = [
        ("BeaconCliff_NW",   14772.0, -3898.0, 24.0, 20.0, 16.5, -12.0, 22.0, 611),
        ("BeaconCliff_W1",   14746.0, -3852.0, 21.0, 24.0, 17.8, -12.0, 14.0, 612),
        ("BeaconCliff_W2",   14742.0, -3808.0, 21.0, 23.0, 18.0, -12.0, -8.0, 613),
        ("BeaconCliff_SW",   14756.0, -3762.0, 22.0, 21.0, 15.8, -12.0, 28.0, 614),
        ("BeaconCliff_S",    14796.0, -3726.0, 24.0, 18.0, 13.5, -12.0, 5.0,  615),
        ("BeaconCliff_E",    14888.0, -3735.0, 22.0, 20.0, 12.2, -12.0, -24.0, 616),
    ]
    for cname, cx, cz, rx, ry, top_z, bot_z, rdeg, seed in beacon_cliffs:
        bx, by, _ = w_to_bl(cx, cz, 0.0)
        add_stratified_cliff_cluster(cname, (bx, by, 0.0), rx, ry, top_z, bot_z, math.radians(rdeg), seed, mat_cliff_strata, mat_cliff_wet, mat_cliff_turf, tiers=3)

    beacon_stacks = [
        ("BeaconStack_1", 14704.0, -3838.0,  9.5, 11.5, 6.4, -12.0,  18.0, 621),
        ("BeaconStack_2", 14712.0, -3784.0,  8.0,  9.2, 5.4, -12.0, -22.0, 622),
        ("BeaconStack_3", 14736.0, -3724.0,  9.2,  7.5, 4.9, -12.0,  40.0, 623),
        ("BeaconStack_4", 14772.0, -3692.0, 11.5,  8.0, 6.2, -12.0, -15.0, 624),
        ("BeaconStack_5", 14924.0, -3698.0,  9.0,  8.5, 5.6, -12.0,  32.0, 625),
    ]
    for sname, sx, sz, rx, ry, top_z, bot_z, rdeg, seed in beacon_stacks:
        bx, by, _ = w_to_bl(sx, sz, 0.0)
        add_stratified_cliff_cluster(sname, (bx, by, 0.0), rx, ry, top_z, bot_z, math.radians(rdeg), seed, mat_cliff_strata, mat_cliff_wet, tiers=2)

    # Opposite Sherkin Island: Barrack Point Lighthouse + Keeper's Cottage + Sherkin Abbey ruins + Ferry Pier!
    sherkin_cliffs = [
        ("SherkinCliff_N",   14394.0, -3650.0, 12.0, 14.5, 5.8, -12.0, -16.0, 631),
        ("SherkinCliff_Mid", 14404.0, -3592.0, 11.0, 13.5, 5.2, -12.0,  12.0, 632),
        ("SherkinCliff_S",   14402.0, -3532.0, 10.5, 13.0, 4.4, -12.0, -28.0, 633),
        ("SherkinCliff_Tip", 14392.0, -3468.0, 10.0, 11.5, 3.6, -12.0,  22.0, 634),
        ("SherkinStack_1",   14430.0, -3588.0,  7.5,  8.5, 3.8, -12.0,  35.0, 635),
        ("SherkinStack_2",   14434.0, -3510.0,  6.8,  7.5, 3.2, -12.0, -18.0, 636),
    ]
    for cname, cx, cz, rx, ry, top_z, bot_z, rdeg, seed in sherkin_cliffs:
        bx, by, _ = w_to_bl(cx, cz, 0.0)
        add_stratified_cliff_cluster(cname, (bx, by, 0.0), rx, ry, top_z, bot_z, math.radians(rdeg), seed, mat_cliff_strata, mat_cliff_wet, None, tiers=2)

    # 2B. Barrack Point Lighthouse (Sherkin Island Light, 1885) overlooking west channel entrance
    bp_x, bp_z = 14295.0, -3650.0
    bp_h = max(9.5, sample_xz(bp_x, bp_z))
    bp_bx, bp_by, _ = w_to_bl(bp_x, bp_z, 0.0)
    add_cyl("Barrack_Plinth", 3.6, 3.2, 4.0, 18, (bp_bx, bp_by, bp_h - 1.2), mat_stone_quay, tile=2.4)
    add_cyl("Barrack_LowerShaft", 2.45, 2.05, 5.0, 18, (bp_bx, bp_by, bp_h + 3.2), mat_white_wall, tile=2.2)
    add_cyl("Barrack_BlackBand", 2.08, 1.98, 1.4, 18, (bp_bx, bp_by, bp_h + 6.3), mat_black_band)
    add_cyl("Barrack_UpperShaft", 1.95, 1.75, 1.8, 18, (bp_bx, bp_by, bp_h + 7.9), mat_white_wall, tile=2.0)
    add_cyl("Barrack_Gallery", 2.45, 2.45, 0.45, 18, (bp_bx, bp_by, bp_h + 8.95), mat_iron)
    add_cyl("Barrack_Lantern", 1.35, 1.35, 1.45, 16, (bp_bx, bp_by, bp_h + 9.85), mat_lamp_glow)
    add_cyl("Barrack_Cupola", 1.65, 0.25, 1.45, 16, (bp_bx, bp_by, bp_h + 11.2), mat_black_band)
    # Former Lighthouse Keeper's single-storey whitewashed cottage & compound stone wall
    b_cot("Barrack_KeepersCot", bp_x - 14.0, bp_z - 4.0, max(9.5, sample_xz(bp_x - 14.0, bp_z - 4.0)), 7.2, 11.5, 4.2, -12.0, mat_white_wall, mat_slate, mat_trim=mat_trim_dark, chimneys=2, quoins=True)
    add_box("Barrack_WallS", 22.0, 0.7, 1.6, w_to_bl(bp_x - 8.0, bp_z + 8.0, bp_h + 0.5), mat_stone_quay, tile=2.8, rot_z=math.radians(8.0))
    add_coastal_shrub("Barrack_Shrub1", w_to_bl(bp_x - 10.0, bp_z + 5.0, bp_h), 1.4, 701, mat_shrub)

    # 2C. Sherkin Abbey (15th-c. O'Driscoll Franciscan Friary ruins) & Sherkin Pier across from Baltimore
    ab_x, ab_z = 14192.0, -3955.0
    ab_h = max(7.5, sample_xz(ab_x, ab_z))
    ab_bx, ab_by, ab_bz = w_to_bl(ab_x, ab_z, ab_h)
    # Tall weathered stone belfry tower + roofless medieval nave ruins with dark lancet arches
    add_box("SherkinAbbey_Belfry", 4.6, 4.6, 17.5, (ab_bx, ab_by, ab_bz + 7.2), mat_abbey_stone, tile=2.8, rot_z=math.radians(-14.0), wall_uv=True)
    add_box("SherkinAbbey_BelfryCap", 5.0, 5.0, 0.85, (ab_bx, ab_by, ab_bz + 16.0), mat_coping, rot_z=math.radians(-14.0))
    add_box("SherkinAbbey_WallS", 18.0, 1.15, 7.2, (ab_bx - 8.0, ab_by - 4.2, ab_bz + 2.8), mat_abbey_stone, tile=2.8, rot_z=math.radians(-14.0), wall_uv=True)
    add_box("SherkinAbbey_WallN", 18.0, 1.15, 6.8, (ab_bx - 6.0, ab_by + 4.2, ab_bz + 2.6), mat_abbey_stone, tile=2.8, rot_z=math.radians(-14.0), wall_uv=True)
    add_box("SherkinAbbey_WestGable", 1.25, 9.6, 10.5, (ab_bx - 16.2, ab_by + 2.0, ab_bz + 4.2), mat_abbey_stone, tile=2.8, rot_z=math.radians(-14.0), wall_uv=True)
    add_box("SherkinAbbey_ChoirWall", 11.0, 1.05, 5.4, (ab_bx + 7.5, ab_by + 3.2, ab_bz + 1.8), mat_abbey_stone, tile=2.8, rot_z=math.radians(-14.0), wall_uv=True)
    for k in range(3):
        add_box(f"SherkinAbbey_Lancet_{k}", 0.25, 0.75, 2.8, (ab_bx - 12.0 + k * 4.5, ab_by - 3.6, ab_bz + 3.8), mat_slit_win, rot_z=math.radians(-14.0))
    add_coastal_shrub("SherkinAbbey_Tree1", (ab_bx - 21.0, ab_by - 2.0, ab_bz), 2.1, 709, mat_shrub)
    add_coastal_shrub("SherkinAbbey_Tree2", (ab_bx + 12.0, ab_by - 4.0, ab_bz), 1.8, 710, mat_shrub)

    # Sherkin Ferry Pier & 3 whitewashed Abbey Strand cottages
    add_box("Sherkin_FerryPier", 32.0, 8.5, 9.0, w_to_bl(14328.0, -3960.0, -2.6), mat_stone_quay, tile=3.0, rot_z=math.radians(12.0))
    add_box("Sherkin_FerryPierCap", 32.6, 9.1, 0.5, w_to_bl(14328.0, -3960.0, 2.0), mat_granite_coping, tile=2.6, rot_z=math.radians(12.0))
    for i, (sx, sz, sdg, mr) in enumerate([
        (14268.0, -3978.0, 18.0, mat_slate),
        (14245.0, -4008.0, 6.0, mat_thatch),
        (14215.0, -4022.0, -14.0, mat_slate),
    ]):
        b_cot(f"Sherkin_Cot_{i}", sx, sz, max(3.5, sample_xz(sx, sz)), 7.8, 11.4, 4.4 if mr == mat_thatch else 5.2, sdg, mat_white_wall, mr, mat_trim=mat_trim_dark, thatched=(mr == mat_thatch))

    # =========================================================================
    # 3. BALTIMORE HARBOUR — PIERS, RNLI STATION, THE SQUARE & DÚN NA SÉAD CASTLE
    # =========================================================================
    # A. North Pier ("New Pier" — capsule 15644,-4799 -> 15683,-4778, rot_z=-28°) + Ferry Slipway + Trawlers
    add_box("Balt_NewPierWet", 62.6, 15.6, 5.5, w_to_bl(15654.0, -4793.0, -2.4), mat_stone_wet, tile=3.2, rot_z=math.radians(-28.0))
    add_box("Balt_NewPier", 62.0, 15.0, 3.2, w_to_bl(15654.0, -4793.0, 1.3), mat_stone_quay, tile=3.4, rot_z=math.radians(-28.0))
    add_box("Balt_NewPierCap", 63.0, 15.8, 0.55, w_to_bl(15654.0, -4793.0, 2.85), mat_granite_coping, tile=3.0, rot_z=math.radians(-28.0))
    add_box("Balt_NewPierParapet", 58.0, 1.05, 1.05, w_to_bl(15657.0, -4787.0, 3.52), mat_granite_coping, tile=2.5, rot_z=math.radians(-28.0))
    #rot_y=+0.18 tilts +X (seaward) DOWN into water!
    add_box("Balt_FerrySlip", 20.0, 8.5, 1.1, w_to_bl(15622.0, -4812.0, 0.9), mat_granite_coping, tile=3.0, rot_y=0.18, rot_z=math.radians(-28.0))
    for lx, lz in [(15680.0, -4781.0), (15652.0, -4796.0), (15628.0, -4810.0)]:
        lp = w_to_bl(lx, lz, 4.9)
        add_cyl(f"Balt_PierLamp_{int(lx)}", 0.14, 0.09, 3.8, 8, lp, mat_iron, tile=1.0)
        add_cyl(f"Balt_PierGlow_{int(lx)}", 0.18, 0.22, 0.38, 8, (lp[0], lp[1], 6.95), mat_lamp_glow)
        add_cyl(f"Balt_Bollard_{int(lx)}", 0.22, 0.18, 0.65, 8, (lp[0] + 1.2, lp[1] + 2.5, 3.35), mat_iron)

    # B. Old Pier projecting westward into bay from East cliff (wx 15728 -> 15700, deep water!) + Yacht Pontoon
    add_box("Balt_OldPierWet", 32.5, 9.8, 5.5, w_to_bl(15716.0, -4748.0, -2.4), mat_stone_wet, tile=3.0, rot_z=math.radians(18.0))
    add_box("Balt_OldPier", 32.0, 9.2, 3.0, w_to_bl(15716.0, -4748.0, 1.1), mat_stone_quay, tile=3.0, rot_z=math.radians(18.0))
    add_box("Balt_OldPierCap", 32.8, 9.9, 0.50, w_to_bl(15716.0, -4748.0, 2.55), mat_granite_coping, tile=2.8, rot_z=math.radians(18.0))
    add_box("Balt_YachtPontoon", 26.0, 3.4, 0.65, w_to_bl(15698.0, -4762.0, 0.72), mat_timber, tile=2.4, rot_z=math.radians(-30.0))

    # C. Baltimore RNLI Lifeboat Boathouse & Launch Slipway on west harbour cove (wx=15562, wz=-4842)
    rnli_h = max(3.6, sample_xz(15562.0, -4845.0))
    b_cot("Balt_RNLIBoathouse", 15562.0, -4845.0, rnli_h, 11.5, 16.5, 5.8, -32.0, mat_white_wall, mat_charcoal, mat_shop=mat_shop_navy, mat_trim=mat_trim_white, dormers=1, chimneys=1, gable_faces_front=True)
    # Slipway runs SE from boathouse into deep cove water (+X seaward -> rot_y=+0.20 slopes down!)
    add_box("Balt_RNLISlipway", 24.0, 7.5, 1.1, w_to_bl(15578.0, -4828.0, 1.2), mat_granite_coping, tile=2.8, rot_y=0.20, rot_z=math.radians(-38.0))

    # D. Curving Seawall, DEM-Contoured Promenade Apron & The Square Plaza + Baltimore Sailing Club
    # Follow real West-to-East DEM slope so pub doors open flush onto the Square promenade!
    for idx_sw, (sx, sz, sw_l, rdg, sea_h) in enumerate([
        (15618.0, -4834.0, 42.0, -24.0, 2.5),
        (15660.0, -4848.0, 46.0, -10.0, 3.2),
        (15704.0, -4852.0, 46.0,  -4.0, 5.2),
        (15746.0, -4846.0, 42.0,  16.0, 8.2),
    ]):
        prom_h = max(sea_h + 0.5, sample_xz(sx, sz - 22.0) - 0.15)
        add_box(f"Balt_SeawallWet_{idx_sw}", sw_l, 12.0, 6.5, w_to_bl(sx, sz, sea_h - 3.6), mat_stone_wet, tile=3.0, rot_z=math.radians(rdg))
        add_box(f"Balt_Seawall_{idx_sw}", sw_l, 11.4, 4.2, w_to_bl(sx, sz, sea_h - 0.8), mat_stone_quay, tile=3.2, rot_z=math.radians(rdg))
        add_box(f"Balt_SquareCap_{idx_sw}", sw_l + 0.8, 12.0, 0.55, w_to_bl(sx, sz, sea_h + 1.3), mat_granite_coping, tile=2.8, rot_z=math.radians(rdg))
        add_box(f"Balt_SquareWalk_{idx_sw}", sw_l + 5.0, 24.0, 4.8, w_to_bl(sx, sz - 14.0, prom_h - 2.35), mat_plaza_stone, tile=3.8, rot_z=math.radians(rdg))
        add_box(f"Balt_SqRail_{idx_sw}", sw_l * 0.88, 0.12, 0.88, w_to_bl(sx, sz + 5.1, sea_h + 1.85), mat_trim_white, rot_z=math.radians(rdg))

    # Two-storey Baltimore Sailing Club overlooking New Pier & harbour entrance
    b_cot("Balt_SailingClub", 15654.0, -4846.0, max(4.2, sample_xz(15654.0, -4846.0)), 8.8, 16.5, 5.2, 82.0, mat_white_wall, mat_charcoal, mat_trim=mat_trim_white, dormers=1, chimneys=1)
    add_box("Balt_SailingDeck", 3.2, 14.5, 0.25, w_to_bl(15654.0, -4840.0, max(4.2, sample_xz(15654.0, -4846.0)) + 2.8), mat_timber, tile=2.2, rot_z=math.radians(82.0))

    # E. Moored Working Trawlers, Island Ferries, Yachts & RNLI Lifeboat
    build_fishing_boat("Balt_Boat_TrawlerRed1", w_to_bl(15679.0, -4768.0, 0.0), 118.0, 14.2, mat_hull_red, mat_white_wall, mat_timber, mat_white_wall, True)
    build_fishing_boat("Balt_Boat_TrawlerRed2", w_to_bl(15688.0, -4774.0, 0.0), 124.0, 12.6, mat_hull_red, mat_navy_wall, mat_timber, mat_white_wall, True)
    build_fishing_boat("Balt_Boat_CapeClearFerry", w_to_bl(15636.0, -4816.0, 0.0), -62.0, 13.4, mat_hull_blue, mat_white_wall, mat_timber, mat_white_wall, True)
    build_fishing_boat("Balt_Boat_RNLI", w_to_bl(15602.0, -4812.0, 0.0), -38.0, 14.5, mat_rnli_orange, mat_hull_navy, mat_timber, mat_white_wall, False)
    build_fishing_boat("Balt_Boat_Workboat", w_to_bl(15656.0, -4805.0, 0.0), -58.0, 9.6, mat_hull_navy, mat_cream_wall, mat_timber, mat_white_wall, False)
    build_fishing_boat("Balt_Boat_Yacht1", w_to_bl(15706.0, -4755.0, 0.0), 32.0, 10.6, mat_hull_white, mat_hull_blue, mat_timber, mat_white_wall, False)
    build_fishing_boat("Balt_Boat_Yacht2", w_to_bl(15696.0, -4768.0, 0.0), 32.0, 9.6, mat_hull_white, mat_hull_red, mat_timber, mat_white_wall, False)

    # F. DÚN NA SÉAD CASTLE (O'Driscoll 13th-17th c. Fortified House & Bawn on its Sandstone Crag!)
    cas_x, cas_z = 15702.0, -4914.0
    cas_h = max(7.2, sample_xz(cas_x, cas_z))
    cx_b, cy_b, _ = w_to_bl(cas_x, cas_z, 0.0)
    # Jagged stratified West Cork sandstone crag towering cleanly behind The Square
    add_stratified_cliff_cluster("Balt_CastleCrag", (cx_b, cy_b, 0.0), 21.0, 15.5, cas_h + 5.2, cas_h - 4.0, math.radians(12.0), 651, mat_sandstone, mat_cliff_wet, mat_cliff_turf, tiers=3)
    cas_base = cas_h + 4.8
    cas_rot = math.radians(80.0)  # Local -X faces harbour SSE; long axis runs roughly W-E/WSW-ENE along the rock ridge
    cca, csa = math.cos(cas_rot), math.sin(cas_rot)

    # Rectangular enclosed Bawn Courtyard Curtain Wall (26 m x 16 m) seated on the crag edge
    bawn_w, bawn_l, bawn_h = 16.0, 26.0, 5.2
    add_box("DunNaSead_BawnFloor", bawn_w - 0.8, bawn_l - 0.8, 2.2, (cx_b, cy_b, cas_base - 0.8), mat_plaza_stone, tile=3.0, rot_z=cas_rot)
    add_box("DunNaSead_BawnWallFront", 1.1, bawn_l, bawn_h, (cx_b - cca * (bawn_w * 0.5), cy_b - csa * (bawn_w * 0.5), cas_base + bawn_h * 0.35), mat_castle_stone, tile=2.8, rot_z=cas_rot, wall_uv=True)
    add_box("DunNaSead_BawnWallBack", 1.1, bawn_l, bawn_h, (cx_b + cca * (bawn_w * 0.5), cy_b + csa * (bawn_w * 0.5), cas_base + bawn_h * 0.35), mat_castle_stone, tile=2.8, rot_z=cas_rot, wall_uv=True)
    add_box("DunNaSead_BawnWallW", bawn_w, 1.1, bawn_h, (cx_b + csa * (bawn_l * 0.5), cy_b - cca * (bawn_l * 0.5), cas_base + bawn_h * 0.35), mat_castle_stone, tile=2.8, rot_z=cas_rot, wall_uv=True)
    add_box("DunNaSead_BawnWallE", bawn_w, 1.1, bawn_h, (cx_b - csa * (bawn_l * 0.5), cy_b + cca * (bawn_l * 0.5), cas_base + bawn_h * 0.35), mat_castle_stone, tile=2.8, rot_z=cas_rot, wall_uv=True)
    # Bawn arched gateway facing the Square steps
    add_box("DunNaSead_BawnGate", 1.25, 2.2, 3.2, (cx_b - cca * (bawn_w * 0.5), cy_b - csa * (bawn_w * 0.5), cas_base + 1.4), mat_slit_win, rot_z=cas_rot)
    add_box("DunNaSead_BawnGateArch", 1.40, 2.8, 0.55, (cx_b - cca * (bawn_w * 0.5), cy_b - csa * (bawn_w * 0.5), cas_base + 3.1), mat_quoin, rot_z=cas_rot)
    for bm_i in range(-11, 12, 3):
        add_box(f"DunNaSead_BawnMerlon_{bm_i}", 0.55, 1.35, 0.95, (cx_b - cca * (bawn_w * 0.5) - csa * float(bm_i), cy_b - csa * (bawn_w * 0.5) + cca * float(bm_i), cas_base + bawn_h * 0.85 + 0.45), mat_castle_stone, tile=1.5, rot_z=cas_rot)

    # Fortified Hall-House Keep tucked into SW corner of Bawn (18.5 m long x 10.2 m wide, 12.2 m tall to battlements + steep slate roof)
    keep_x = cx_b - cca * 1.4 + csa * 2.2
    keep_y = cy_b - csa * 1.4 - cca * 2.2
    keep_w, keep_l, keep_h = 10.2, 18.2, 11.6
    keep_root = bpy.data.objects.new("DunNaSead_KeepRoot", None)
    keep_root.location = (keep_x, keep_y, cas_base)
    keep_root.rotation_euler = (0.0, 0.0, cas_rot)
    bpy.context.collection.objects.link(keep_root)

    add_box("DunNaSead_KeepPlinth", keep_w + 0.7, keep_l + 0.7, 3.8, (0.0, 0.0, -1.6), mat_castle_stone, tile=2.8, parent=keep_root)
    add_box("DunNaSead_KeepBody", keep_w, keep_l, keep_h, (0.0, 0.0, keep_h * 0.5), mat_castle_stone, tile=3.0, parent=keep_root, wall_uv=True)
    add_gable_wall_fill("DunNaSead_KeepGable", keep_w - 0.6, keep_l - 0.4, 4.2, mat_castle_stone, False, keep_root)
    k_roof = add_gable_roof_mesh("DunNaSead_KeepRoof", keep_w - 0.8, keep_l - 0.6, 4.2, mat_charcoal, overhang=0.15)
    k_roof.location = (0.0, 0.0, keep_h - 0.15)
    k_roof.parent = keep_root

    # Corner dressed sandstone quoins on Dún na Séad keep
    for cx_s in (-1.0, 1.0):
        for cy_s in (-1.0, 1.0):
            for qi in range(10):
                long_x = (qi % 2) == 0
                add_box(
                    f"DunNaSead_Quoin_{int(cx_s)}_{int(cy_s)}_{qi}",
                    0.68 if long_x else 0.42,
                    0.42 if long_x else 0.68,
                    0.82,
                    (cx_s * (keep_w * 0.5 - 0.12), cy_s * (keep_l * 0.5 - 0.12), 0.75 + qi * 1.05),
                    mat_quoin,
                    tile=1.8,
                    parent=keep_root,
                )

    # Tall gabled end chimney stacks
    for cy_s in (-keep_l * 0.43, keep_l * 0.43):
        add_box(f"DunNaSead_Chim_{cy_s:.1f}", 1.35, 1.55, 5.8, (0.0, cy_s, keep_h + 2.4), mat_castle_stone, tile=2.0, parent=keep_root)
        add_box(f"DunNaSead_ChimCap_{cy_s:.1f}", 1.55, 1.75, 0.22, (0.0, cy_s, keep_h + 5.35), mat_coping, parent=keep_root)

    # Battlemented wall-walk merlons crowning front/back harbour parapets
    for side in (-keep_w * 0.47, keep_w * 0.47):
        add_box(f"DunNaSead_ParapetBase_{int(side)}", 0.65, keep_l, 0.85, (side, 0.0, keep_h + 0.35), mat_castle_stone, tile=2.0, parent=keep_root)
        for m in range(-8, 9, 3):
            add_box(f"DunNaSead_Merlon_{int(side)}_{m}", 0.55, 1.35, 1.15, (side, float(m), keep_h + 1.25), mat_castle_stone, tile=1.5, parent=keep_root)

    # Iconic corbelled SW Corner Bartizan turret at eaves level
    bart_x, bart_y = -keep_w * 0.48, -keep_l * 0.48
    add_cyl("DunNaSead_BartizanCorbel", 0.55, 1.45, 1.6, 12, (bart_x, bart_y, keep_h - 1.2), mat_quoin, parent=keep_root)
    add_cyl("DunNaSead_BartizanDrum", 1.42, 1.42, 2.8, 12, (bart_x, bart_y, keep_h + 0.9), mat_castle_stone, tile=2.2, parent=keep_root)
    add_cyl("DunNaSead_BartizanSpire", 1.62, 0.08, 2.4, 12, (bart_x, bart_y, keep_h + 3.4), mat_charcoal, parent=keep_root)

    # Austere ground-floor arrow slits + tall Great Hall mullioned ogee windows on 1st/2nd storeys
    for wy in (-5.8, -1.9, 1.9, 5.8):
        add_box(f"DunNaSead_SlitF_{wy:.1f}", 0.14, 0.32, 1.25, (-keep_w * 0.5 - 0.04, wy, 2.2), mat_slit_win, parent=keep_root)
        add_box(f"DunNaSead_SlitSur_{wy:.1f}", 0.18, 0.52, 0.22, (-keep_w * 0.5 - 0.06, wy, 2.9), mat_quoin, parent=keep_root)
        add_recessed_window(keep_root, f"DunNaSead_HallWin1_{wy:.1f}", (-keep_w * 0.5, wy, 5.9), 0.0, mat_quoin, mat_coping, mat_win_lit, win_w=1.08, win_h=1.75)
        add_recessed_window(keep_root, f"DunNaSead_HallWin2_{wy:.1f}", (-keep_w * 0.5, wy, 9.3), 0.0, mat_quoin, mat_coping, mat_win, win_w=0.95, win_h=1.42)
    add_recessed_window(keep_root, "DunNaSead_GableWinS", (0.0, -keep_l * 0.5, 6.2), math.pi * 0.5, mat_quoin, mat_coping, mat_win, win_w=1.12, win_h=1.80)
    add_recessed_window(keep_root, "DunNaSead_GableWinN", (0.0, keep_l * 0.5, 6.2), -math.pi * 0.5, mat_quoin, mat_coping, mat_win, win_w=1.12, win_h=1.80)

    # Castle Flagpole & Emerald Flag flying above keep
    add_cyl("Balt_CastleFlagpole", 0.06, 0.04, 4.6, 6, (0.0, keep_l * 0.25, keep_h + 5.8), mat_iron, parent=keep_root)
    add_box("Balt_CastleFlag", 0.08, 2.1, 1.15, (0.0, keep_l * 0.25 - 1.1, keep_h + 7.4), mat_flag_green, parent=keep_root)

    # G. The Square Waterfront Terrace (Bushe's Bar, Algiers, Waterfront Hotel & Jacob's Bar, West Cork townhouses!)
    balt_terrace = [
        ("Balt_SailingShop",   15640.0, -4879.0, 8.2, 11.8, 6.2, 92.0, mat_white_wall,   mat_slate,    mat_shop_teal,  mat_shop_teal,  1, 1, False),
        ("Balt_BushesBar",     15653.0, -4876.0, 8.6, 12.6, 6.4, 89.0, mat_cream_wall,   mat_slate,    mat_shop_burg,  mat_shop_burg,  1, 2, True),
        ("Balt_AlgiersInn",    15666.0, -4874.0, 8.2, 11.8, 6.5, 88.0, mat_ochre_wall,   mat_charcoal, mat_shop_navy,  mat_shop_navy,  2, 1, True),
        ("Balt_HarbourHouse",  15679.0, -4872.0, 8.2, 12.0, 6.3, 87.0, mat_peach_wall,   mat_slate,    mat_shop_green, mat_shop_green, 0, 2, False),
        ("Balt_WaterfrontHtl", 15693.0, -4870.0, 9.2, 14.2, 7.6, 86.0, mat_rose_wall,    mat_charcoal, mat_shop_navy,  mat_shop_burg,  2, 2, True),
        ("Balt_JacobsBar",     15708.0, -4868.0, 8.6, 12.8, 7.0, 85.0, mat_navy_wall,    mat_slate,    mat_shop_navy,  None,           2, 1, True),
        ("Balt_SageShop",      15722.0, -4865.0, 8.2, 12.2, 6.3, 83.0, mat_sage_wall,    mat_slate,    mat_shop_green, None,           0, 2, False),
        ("Balt_CrimsonEast",   15736.0, -4862.0, 8.4, 11.8, 6.1, 79.0, mat_crimson_wall, mat_slate,    None,           None,           1, 1, False),
    ]
    for name, wx, wz, w, l, h, rdeg, mw, mr, mshop, mawn, dorm, chim, psign in balt_terrace:
        gh = max(3.6, sample_xz(wx, wz))
        b_cot(name, wx, wz, gh, w, l, h, rdeg, mw, mr, mat_trim=mat_trim_white, mat_shop=mshop, mat_awning=mawn, dormers=dorm, chimneys=chim, pub_sign=psign)

    # H. West Boatyard & 4 Twin-Gabled Slate Pier Boathouses
    for idx in range(4):
        gx = 15574.0 + idx * 11.2
        gz = -4864.0 - idx * 1.4
        gh = max(3.8, sample_xz(gx, gz))
        b_cot(f"Balt_GableRow_{idx}", gx, gz, gh, 9.6, 11.5, 5.6, 12.0, mat_navy_wall if idx % 2 == 0 else mat_white_wall, mat_slate, mat_trim=mat_trim_white, porch=(idx % 2 == 1))

    gh_wh = max(3.8, sample_xz(15624.0, -4852.0))
    b_cot("Balt_BoatyardBarn", 15624.0, -4852.0, gh_wh, 11.5, 16.0, 5.8, -18.0, mat_sandstone, mat_terracotta, mat_trim=mat_trim_dark)

    # Upturned boatyard skiff + creels & barrels beside the Square & West Boatyard
    sk_me = bpy.data.meshes.new("Balt_SkiffMesh")
    bm_sk = bmesh.new()
    bmesh.ops.create_icosphere(bm_sk, subdivisions=2, radius=1.0)
    bmesh.ops.scale(bm_sk, vec=(0.95, 2.5, 0.65), verts=bm_sk.verts)
    bm_sk.to_mesh(sk_me)
    bm_sk.free()
    sk_obj = bpy.data.objects.new("Balt_DrySkiff", sk_me)
    sk_obj.location = w_to_bl(15616.0, -4836.0, 3.2)
    sk_obj.rotation_euler = (0.0, 0.0, math.radians(-22.0))
    sk_obj.data.materials.append(mat_blue_wall)
    bpy.context.collection.objects.link(sk_obj)

    if BARREL_GLB.exists():
        bpy.ops.import_scene.gltf(filepath=str(BARREL_GLB))
        src_b = next((o for o in bpy.context.selected_objects if o.type == "MESH"), None)
        if src_b:
            src_b.location = w_to_bl(15654.0, -4792.0, 3.15)
            for bx, bz in [(15656.0, -4791.0), (15678.0, -4782.0), (15636.0, -4850.0), (15688.0, -4854.0)]:
                dup = src_b.copy()
                dup.data = src_b.data
                dup.location = w_to_bl(bx, bz, max(3.15, sample_xz(bx, bz)))
                bpy.context.collection.objects.link(dup)

    # I. Hillside Cottages (with traditional West Cork reed thatch + slate cottages) & St. Matthew's Stone Church
    balt_hill = [
        ("Balt_Hill_1",   15568.0, -4920.0, 8.4, 12.2, 4.2,  22.0, mat_white_wall, mat_thatch,     True),
        ("Balt_Hill_2",   15596.0, -4942.0, 8.6, 12.8, 5.6,  86.0, mat_cream_wall, mat_slate,      False),
        ("Balt_Hill_3",   15626.0, -4956.0, 8.2, 12.0, 5.8,  72.0, mat_blue_wall,  mat_slate,      False),
        ("Balt_Hill_4",   15658.0, -4972.0, 8.6, 13.0, 4.4,  94.0, mat_white_wall, mat_thatch,     True),
        ("Balt_Hill_5",   15704.0, -4966.0, 8.4, 12.6, 5.9,  82.0, mat_peach_wall, mat_slate,      False),
        ("Balt_Hill_6",   15738.0, -4954.0, 8.6, 13.0, 6.1,  68.0, mat_white_wall, mat_slate,      False),
        ("Balt_Hill_7",   15772.0, -4942.0, 8.2, 12.0, 5.8, 108.0, mat_cream_wall, mat_terracotta, False),
        ("Balt_Hill_8",   15814.0, -4962.0, 8.6, 12.8, 5.7,  15.0, mat_sandstone,  mat_slate,      False),
        ("Balt_Hill_9",   15640.0, -5004.0, 8.6, 12.4, 4.3, -12.0, mat_cream_wall, mat_thatch,     True),
        ("Balt_Hill_10",  15718.0, -5002.0, 9.0, 13.4, 6.0,  78.0, mat_blue_wall,  mat_slate,      False),
        ("Balt_Hill_11",  15760.0, -4900.0, 8.4, 12.2, 5.9,  64.0, mat_sage_wall,  mat_slate,      False),
        ("Balt_Hill_12",  15586.0, -4896.0, 7.8, 11.6, 4.2,  42.0, mat_white_wall, mat_thatch,     True),
    ]
    for name, wx, wz, w, l, h, rdeg, mw, mr, is_th in balt_hill:
        gh = max(3.5, sample_xz(wx, wz))
        b_cot(name, wx, wz, gh, w, l, h, rdeg, mw, mr, mat_trim=mat_trim_white, thatched=is_th, porch=is_th, chimneys=2)

    # Village garden stone walls & coastal bushes around Castle lane & hillside
    for si, (sx, sz, sr) in enumerate([
        (15682.0, -4900.0, 1.65), (15718.0, -4896.0, 1.55), (15660.0, -4892.0, 1.45),
        (15642.0, -4858.0, 1.25), (15734.0, -4848.0, 1.35), (15580.0, -4920.0, 1.60),
        (15615.0, -4942.0, 1.75), (15750.0, -4930.0, 1.80), (15788.0, -4890.0, 1.85),
        (15818.0, -4905.0, 1.65), (15602.0, -4876.0, 1.45), (15548.0, -4858.0, 1.70),
    ]):
        gh = max(2.8, sample_xz(sx, sz))
        add_coastal_shrub(f"Balt_Shrub_{si}", w_to_bl(sx, sz, gh - 0.15), sr, 810 + si * 19, mat_shrub)

    # St. Matthew's Grey-Stone Church with buttressed nave & crenellated bell tower on East Hill
    ch_x, ch_z = 15808.0, -4886.0
    ch_h = max(10.0, sample_xz(ch_x, ch_z))
    ch_rot = math.radians(75.0)
    ch_ca, ch_sa = math.cos(ch_rot), math.sin(ch_rot)
    ch_bx, ch_by, ch_bz = w_to_bl(ch_x, ch_z, ch_h)
    b_cot("Balt_ChurchNave", ch_x, ch_z, ch_h, 9.2, 18.2, 6.8, 75.0, mat_castle_stone, mat_charcoal, mat_trim=mat_quoin, chimneys=0)
    tw_x = ch_bx - ch_sa * (-9.4)
    tw_y = ch_by + ch_ca * (-9.4)
    add_box("Balt_ChurchTower", 5.4, 5.4, 17.0, (tw_x, tw_y, ch_bz + 7.4), mat_castle_stone, tile=2.4, rot_z=ch_rot, wall_uv=True)
    add_box("Balt_ChurchTowerCap", 5.8, 5.8, 0.9, (tw_x, tw_y, ch_bz + 16.0), mat_charcoal, tile=2.0, rot_z=ch_rot)
    for px in (-2.1, 2.1):
        for py in (-2.1, 2.1):
            add_box(f"Balt_ChurchPin_{int(px)}_{int(py)}", 0.78, 0.78, 1.6, (tw_x + ch_ca * px - ch_sa * py, tw_y + ch_sa * px + ch_ca * py, ch_bz + 16.9), mat_castle_stone, tile=1.5, rot_z=ch_rot)

    # =========================================================================
    # 4. CROOKHAVEN HARBOUR PIER, ROCK ISLAND LIGHTHOUSE & COTTAGES
    # =========================================================================
    crk = anchors["landmarks"]["crookhaven_pier"]
    crk_x, crk_z = float(crk["x"]), float(crk["z"])
    add_box("Crook_Quay", 48.0, 14.0, 11.5, w_to_bl(crk_x - 10.0, crk_z - 120.0, -3.2), mat_stone_quay, tile=3.2, rot_z=math.radians(8.0))
    # Authentic Rock Island Lighthouse grounded solidly on the dry north entrance headland (wx=-7620, wz=-3495, h=+6.3m)
    lh_x, lh_z = -7620.0, -3495.0
    lh_h = max(5.5, sample_xz(lh_x, lh_z))
    add_cyl("Crook_LightPlinth", 3.8, 3.1, 6.5, 18, w_to_bl(lh_x, lh_z, lh_h - 1.5), mat_stone_quay, tile=2.6)
    add_cyl("Crook_LightTower", 2.8, 2.0, 10.2, 18, w_to_bl(lh_x, lh_z, lh_h + 6.4), mat_white_wall, tile=2.5)
    add_cyl("Crook_LightGallery", 2.45, 2.45, 0.45, 18, w_to_bl(lh_x, lh_z, lh_h + 11.6), mat_iron, tile=1.5)
    add_cyl("Crook_LightLantern", 1.45, 1.45, 1.45, 16, w_to_bl(lh_x, lh_z, lh_h + 12.5), mat_lamp_glow, tile=1.5)
    add_cyl("Crook_LightCupola", 1.85, 0.25, 1.8, 16, w_to_bl(lh_x, lh_z, lh_h + 14.0), mat_iron, tile=1.5)
    lh_cot_h = max(4.5, sample_xz(lh_x - 16.0, lh_z - 9.0))
    b_cot("Crook_LightCot", lh_x - 16.0, lh_z - 9.0, lh_cot_h, 7.6, 11.4, 4.4, -18.0, mat_white_wall, mat_slate, mat_trim=mat_trim_white)
    for i, (dx, dz, rot_d) in enumerate([(-60.0, -165.0, 82.0), (-20.0, -170.0, 88.0), (24.0, -162.0, 75.0), (65.0, -155.0, 84.0)]):
        gh = max(3.0, sample_xz(crk_x + dx, crk_z + dz))
        b_cot(f"Crook_Cot_{i}", crk_x + dx, crk_z + dz, gh, 8.6, 12.4, 5.6, rot_d, mat_white_wall if i % 2 == 0 else mat_cream_wall, mat_slate, mat_trim=mat_trim_white)

    # =========================================================================
    # 5. MIZEN HEAD SIGNAL STATION & ARCHED CLIFF FOOTBRIDGE
    # =========================================================================
    miz = anchors["landmarks"]["mizen_head"]
    miz_x, miz_z = float(miz["x"]), float(miz["z"])
    m_h = max(35.0, sample_xz(miz_x, miz_z))
    add_box("Mizen_SignalWall", 14.0, 18.0, 6.2, w_to_bl(miz_x, miz_z, m_h + 2.2), mat_white_wall, tile=3.0, rot_z=math.radians(24.0), wall_uv=True)
    b_cot("Mizen_StationCot", miz_x - 16.0, miz_z + 10.0, max(28.0, sample_xz(miz_x - 16.0, miz_z + 10.0)), 9.5, 14.0, 6.2, 24.0, mat_white_wall, mat_slate, mat_trim=mat_trim_white)
    br_x, br_z = miz_x - 85.0, miz_z + 48.0
    br_h = max(26.0, sample_xz(br_x, br_z) + 12.0)
    add_box("Mizen_BridgeSpan", 46.0, 2.8, 1.4, w_to_bl(br_x, br_z, br_h), mat_white_wall, tile=2.5, rot_z=math.radians(-26.0))

    # Merge static geometry per material to keep Fastnet draw calls & GLB size super lean!
    bpy.context.view_layer.update()
    merge_static_meshes_by_material()

    # Render close-up previews of Beacon Point, Harbourfront + Piers, and Dún na Séad Castle
    render_preview(
        PREVIEW_BEACON,
        w_to_bl(bb_x - 155.0, bb_z + 115.0, 24.0),
        w_to_bl(bb_x, bb_z, 22.0),
        lens=32.0,
    )
    render_preview(
        PREVIEW_HARBOUR,
        w_to_bl(15585.0, -4640.0, 52.0),
        w_to_bl(15685.0, -4870.0, 10.0),
        lens=30.0,
    )
    render_preview(
        PREVIEW_CASTLE,
        w_to_bl(15648.0, -4795.0, 26.0),
        w_to_bl(15698.0, -4896.0, 14.0),
        lens=34.0,
    )

    export_glb(OUT_HARBORS)


if __name__ == "__main__":
    build_fastnet_rock()
    build_fastnet_harbors()
