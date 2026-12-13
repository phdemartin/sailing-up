#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_stbarth_landmarks.py
Sculpts and exports textured PBR glTF models for Saint-Barthélemy & Saint-Martin (1:1 scale):
  1. public/models/twin_otter.glb      — DHC-6 Twin Otter commuter aircraft (animated landing/takeoff at TFFJ)
  2. public/models/stbarth_island.glb  — Gustavia (quays, pontoon, Phare & Fort Gustav, Fort Karl, Swedish/Caribbean
                                         town, Wall House, Clocher Suédois, Shell Beach), Gustaf III Airport (TFFJ)
                                         646m sloped runway from Col de la Tourmente to St-Jean Beach + Eden Rock,
                                         Corossol, Colombier, Flamands, Lorient, Grand Cul-de-Sac, Île Fourchue boats.
  3. public/models/stmartin_island.glb — Marigot + Fort Louis + Marina, Grand-Case lolos & pier + TFFG runway,
                                         Anse Marcel, Orient Bay, Îlet Pinel pier & paillotes, Oyster Pond marina,
                                         Philipsburg boardwalk + Fort Amsterdam + Pointe Blanche Cruise Pier + ship,
                                         Maho Beach + Princess Juliana (TNCM) 2.1km runway & tower, Tintamarre boats.
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "assets" / "polyhaven_textures"
DEM_PNG = ROOT / "public" / "textures" / "stbarth_dem.png"
ANCHORS_JSON = ROOT / "assets" / "stbarth_anchors.json"

OUT_OTTER = ROOT / "public" / "models" / "twin_otter.glb"
OUT_STBARTH = ROOT / "public" / "models" / "stbarth_island.glb"
OUT_STMARTIN = ROOT / "public" / "models" / "stmartin_island.glb"

PREVIEW_GUSTAVIA = ROOT / "assets" / "preview_gustavia.png"
PREVIEW_TFFJ = ROOT / "assets" / "preview_tffj_stjean.png"
PREVIEW_STMARTIN = ROOT / "assets" / "preview_philipsburg_marigot.png"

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


def w_to_bl(wx: float, wz: float, wy: float) -> tuple[float, float, float]:
    return (wx, -wz, wy)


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
                u, v = co.y * inv_x, (co.z - z_min) / z_span
            else:
                u, v = co.x * inv_x, (co.z - z_min) / z_span
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(me)
    bm.free()


def load_resized_image(path: Path, colorspace: str, max_size: int = 512) -> bpy.types.Image:
    key = ("raw", str(path), colorspace, max_size)
    if key in _IMAGE_CACHE:
        return _IMAGE_CACHE[key]
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = colorspace
    if img.size[0] > max_size or img.size[1] > max_size:
        img.scale(min(max_size, img.size[0]), min(max_size, img.size[1]))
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
        contrast = 1.15 if weathered else 0.72
        rel = 1.0 + contrast * ((rgb / mean_rgb) - 1.0)
        out_rgb = np.clip(rel * tint_rgb, 0.0, 1.0)
    else:
        if weathered:
            mean_rgb = np.maximum(rgb.mean(axis=(0, 1)), 0.05)
            rel = 1.0 + 1.08 * ((rgb / mean_rgb) - 1.0)
            out_rgb = np.clip(rel * mean_rgb * tint_rgb, 0.0, 1.0)
        else:
            out_rgb = np.clip(rgb * tint_rgb, 0.0, 1.0)

    if weathered:
        u = np.linspace(0.0, 1.0, w, endpoint=False)[None, :]
        v = np.linspace(0.0, 1.0, h, endpoint=False)[:, None]
        damp_t = np.clip((0.14 - v) / 0.14, 0.0, 1.0) ** 1.4
        eave_t = np.clip((v - 0.87) / 0.13, 0.0, 1.0) ** 1.3
        base_atten = 1.0 - 0.24 * damp_t - 0.18 * eave_t
        ph = weather_seed * 1.37
        mottle = (
            0.065 * np.sin(u * math.tau * 2.0 + ph) * np.cos(v * math.tau * 2.0 - ph * 0.6)
            + 0.045 * np.cos(u * math.tau * 5.0 - v * math.tau * 3.0 + ph * 1.9)
            + 0.030 * np.sin(u * math.tau * 9.0 + v * math.tau * 7.0 + ph * 0.4)
        )
        shade = np.clip(base_atten + mottle, 0.62, 1.06)[..., None]
        out_rgb = np.clip(out_rgb * shade, 0.0, 1.0)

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
    normal_strength: float = 0.85,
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
        name, diff_path, tint, normalize_base=normalize_base, max_size=512, weathered=weathered, weather_seed=weather_seed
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
        bsdf.inputs["Roughness"].default_value = min(1.0, 0.84 * rough_mult)

    return mat


def make_corrugated_tin_mat(name: str, rgb: tuple[float, float, float]) -> bpy.types.Material:
    """Procedural ribbed corrugated iron Caribbean roof PBR (crimson red / slate blue / green)."""
    size = 256
    u = np.linspace(0.0, 1.0, size, endpoint=False)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False)[:, None]
    rib = 0.5 + 0.5 * np.sin(u * math.tau * 22.0)
    seam = np.where((v * 4.0) % 1.0 < 0.05, 0.72, 1.0)
    lum = (0.82 + 0.22 * rib) * seam
    rgba = np.ones((size, size, 4), dtype=np.float32)
    rgba[..., 0] = np.clip(rgb[0] * lum, 0.04, 0.96)
    rgba[..., 1] = np.clip(rgb[1] * lum, 0.04, 0.96)
    rgba[..., 2] = np.clip(rgb[2] * lum, 0.04, 0.96)
    img_d = bpy.data.images.new(f"{name}_diff", width=size, height=size, alpha=False)
    img_d.colorspace_settings.name = "sRGB"
    img_d.pixels.foreach_set(rgba.ravel())
    img_d.pack()

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.48
    bsdf.inputs["Metallic"].default_value = 0.22
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img_d
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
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
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit is not None and "Emission Color" in bsdf.inputs:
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
    tile: float = 3.0,
    rot_z: float = 0.0,
    rot_x: float = 0.0,
    rot_y: float = 0.0,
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
    if parent is not None:
        obj.parent = parent
    bpy.context.collection.objects.link(obj)
    if wall_uv:
        apply_wall_uv(obj, tile)
    else:
        apply_box_uv(obj, tile)
    return obj


def add_cyl(
    name: str,
    r1: float,
    r2: float,
    h: float,
    segs: int,
    loc: tuple[float, float, float],
    mat,
    tile: float = 2.5,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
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
    if parent is not None:
        obj.parent = parent
    bpy.context.collection.objects.link(obj)
    apply_box_uv(obj, tile)
    return obj


def add_hip_or_gable_roof(name: str, w: float, l: float, peak_h: float, mat, hip: bool = True, overhang: float = 0.45):
    hw = w * 0.5 + overhang
    hl = l * 0.5 + overhang
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    v0 = bm.verts.new((-hw, -hl, 0.0))
    v1 = bm.verts.new((hw, -hl, 0.0))
    v2 = bm.verts.new((hw, hl, 0.0))
    v3 = bm.verts.new((-hw, hl, 0.0))
    if hip:
        inset = min(hw * 0.8, hl * 0.65)
        r0 = bm.verts.new((0.0, -hl + inset, peak_h))
        r1 = bm.verts.new((0.0, hl - inset, peak_h))
        bm.faces.new([v0, v1, r0])
        bm.faces.new([v1, v2, r1, r0])
        bm.faces.new([v2, v3, r1])
        bm.faces.new([v3, v0, r0, r1])
        bm.faces.new([v3, v2, v1, v0])
    else:
        r0 = bm.verts.new((0.0, -hl, peak_h))
        r1 = bm.verts.new((0.0, hl, peak_h))
        bm.faces.new([v0, v1, r0])
        bm.faces.new([v1, v2, r1, r0])
        bm.faces.new([v2, v3, r1])
        bm.faces.new([v3, v0, r0, r1])
        bm.faces.new([v3, v2, v1, v0])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    apply_box_uv(obj, 2.2)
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
    win_w: float = 0.88,
    win_h: float = 1.15,
    shutter_mat=None,
) -> None:
    """Zero-flicker 4-piece deep recessed sash window with optional tropical louvered shutters."""
    w_root = bpy.data.objects.new(name, None)
    w_root.location = pos
    w_root.rotation_euler = (0.0, 0.0, yaw_rad)
    w_root.parent = parent
    bpy.context.collection.objects.link(w_root)

    jamb = 0.11
    add_box(f"{name}_Glass", 0.05, win_w, win_h, (-0.048, 0.0, 0.0), glass_mat, parent=w_root)
    add_box(f"{name}_JambL", 0.19, jamb, win_h + 2 * jamb, (-0.08, -(win_w + jamb) * 0.5, 0.0), trim_mat, parent=w_root)
    add_box(f"{name}_JambR", 0.19, jamb, win_h + 2 * jamb, (-0.08, (win_w + jamb) * 0.5, 0.0), trim_mat, parent=w_root)
    add_box(f"{name}_Head", 0.19, win_w, jamb, (-0.08, 0.0, (win_h + jamb) * 0.5), trim_mat, parent=w_root)
    add_box(f"{name}_SillT", 0.19, win_w, jamb, (-0.08, 0.0, -(win_h + jamb) * 0.5), trim_mat, parent=w_root)
    add_box(f"{name}_Sill", 0.30, win_w + 0.32, 0.12, (-0.13, 0.0, -(win_h * 0.5 + 0.16)), sill_mat, parent=w_root)
    if shutter_mat is not None:
        sh_y = win_w * 0.5 + jamb + 0.21
        add_box(f"{name}_ShL", 0.06, 0.34, win_h + 0.10, (-0.075, -sh_y, 0.0), shutter_mat, parent=w_root)
        add_box(f"{name}_ShR", 0.06, 0.34, win_h + 0.10, (-0.075, sh_y, 0.0), shutter_mat, parent=w_root)


def build_caribbean_building(
    prefix: str,
    wx: float,
    wz: float,
    gh: float,
    w: float,
    l: float,
    h: float,
    rot_deg: float,
    mat_wall,
    mat_roof,
    mat_trim,
    mat_win,
    mat_win_lit,
    mat_stone,
    mat_shutter=None,
    mat_awning=None,
    hip_roof: bool = True,
    veranda: bool = True,
    thatch_mat=None,
) -> None:
    """Swedish-Caribbean / Creole building with deep stone plinth, red tin or hip roof, veranda & shuttered windows."""
    bx, by, bz = w_to_bl(wx, wz, gh)
    root = bpy.data.objects.new(prefix, None)
    root.location = (bx, by, bz)
    root.rotation_euler = (0.0, 0.0, math.radians(rot_deg))
    bpy.context.collection.objects.link(root)

    # Plinth grounded 4.6 m down into slope so hillside buildings never float
    add_box(f"{prefix}_Plinth", w + 0.42, l + 0.42, 4.6, (0.0, 0.0, -2.15), mat_stone, tile=2.6, parent=root)
    add_box(f"{prefix}_Body", w, l, h, (0.0, 0.0, 0.12 + h * 0.5), mat_wall, tile=3.2, parent=root, wall_uv=True)

    ridge_h = min(w, l) * (0.44 if thatch_mat is None else 0.52)
    r_mat = thatch_mat if thatch_mat is not None else mat_roof
    roof = add_hip_or_gable_roof(f"{prefix}_Roof", w, l, ridge_h, r_mat, hip=hip_roof, overhang=0.55)
    roof.location = (0.0, 0.0, 0.12 + h - 0.04)
    roof.parent = root

    if veranda:
        v_d = 1.85
        add_box(f"{prefix}_Deck", v_d, l + 0.3, 0.25, (-w * 0.5 - v_d * 0.5, 0.0, 0.22), mat_stone, tile=2.0, parent=root)
        add_box(f"{prefix}_VerandaRoof", v_d + 0.35, l + 0.4, 0.12, (-w * 0.5 - v_d * 0.5, 0.0, 2.85), r_mat, tile=2.0, rot_y=0.22, parent=root)
        for py in np.linspace(-l * 0.44, l * 0.44, 3):
            add_cyl(f"{prefix}_Post_{py:.1f}", 0.075, 0.075, 2.6, 6, (-w * 0.5 - v_d + 0.15, float(py), 1.45), mat_trim, parent=root)

    if mat_awning is not None:
        add_box(f"{prefix}_Awning", 1.25, l * 0.72, 0.10, (-w * 0.5 - 0.62, 0.0, 2.45), mat_awning, rot_y=0.28, parent=root)

    rows = 2 if h >= 5.2 else 1
    cols = 3 if l >= 11.5 else 2
    step_y = l / max(1, cols)
    step_z = h / max(1, rows)
    for r in range(rows):
        z_off = 0.12 + (r + 0.52) * step_z
        for c in range(cols):
            wy = -l * 0.5 + (c + 0.5) * step_y
            gl = mat_win_lit if (r + c) % 3 == 0 else mat_win
            add_recessed_window(root, f"{prefix}_WinF_{r}_{c}", (-w * 0.5, wy, z_off), 0.0, mat_trim, mat_stone, gl, shutter_mat=mat_shutter)
            if r == rows - 1:
                add_recessed_window(root, f"{prefix}_WinB_{r}_{c}", (w * 0.5, wy, z_off), math.pi, mat_trim, mat_stone, mat_win)


def build_joined_bobbing_yacht(
    name: str,
    wx: float,
    wz: float,
    rot_deg: float,
    length: float,
    is_catamaran: bool,
    mat_hull,
    mat_deck,
    mat_cabin,
    mat_trim,
) -> None:
    """Builds a single multi-material moored yacht or Caribbean catamaran named BobbingBoat_*."""
    rot = math.radians(rot_deg)
    bm = bmesh.new()
    mats = [mat_hull, mat_deck, mat_cabin, mat_trim]

    def add_sub_box(sx, sy, sz, loc, m_idx):
        res = bmesh.ops.create_cube(bm, size=1.0)
        verts = res["verts"]
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=verts)
        bmesh.ops.translate(bm, vec=loc, verts=verts)
        for v in verts:
            for f in v.link_faces:
                f.material_index = m_idx

    def add_sub_cyl(r1, r2, h, segs, loc, m_idx):
        res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h)
        verts = res["verts"]
        bmesh.ops.translate(bm, vec=loc, verts=verts)
        for v in verts:
            for f in v.link_faces:
                f.material_index = m_idx

    if is_catamaran:
        beam = length * 0.52
        for sx in (-beam * 0.40, beam * 0.40):
            add_sub_box(beam * 0.20, length, 1.35, (sx, 0.0, 0.15), 0)
            add_sub_box(beam * 0.18, length * 1.02, 0.14, (sx, 0.0, 0.85), 1)
        add_sub_box(beam * 0.92, length * 0.58, 0.25, (0.0, -length * 0.05, 0.92), 1)
        add_sub_box(beam * 0.72, length * 0.42, 1.45, (0.0, -length * 0.06, 1.70), 2)
        add_sub_box(beam * 0.76, length * 0.46, 0.14, (0.0, -length * 0.06, 2.48), 3)
        add_sub_cyl(0.11, 0.08, length * 1.12, 8, (0.0, length * 0.04, 1.0 + length * 0.56), 3)
    else:
        beam = length * 0.26
        segs = 8
        rings = []
        for i in range(segs + 1):
            t = i / segs
            y = (t - 0.5) * length
            hb = beam * 0.5 * math.sin(max(0.08, t) ** 0.72 * math.pi)
            if t < 0.08:
                hb = max(beam * 0.26, hb)
            sz = 0.88 + (t - 0.5) ** 2 * 0.55
            kz = -0.85 if t < 0.85 else -0.25
            rings.append([
                bm.verts.new((-hb, y, sz)),
                bm.verts.new((-hb * 0.48, y, kz * 0.55)),
                bm.verts.new((0.0, y, kz)),
                bm.verts.new((hb * 0.48, y, kz * 0.55)),
                bm.verts.new((hb, y, sz)),
            ])
        hull_faces = []
        for i in range(segs):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(4):
                hull_faces.append(bm.faces.new([r0[k], r0[k + 1], r1[k + 1], r1[k]]))
            hull_faces.append(bm.faces.new([r0[4], r0[0], r1[0], r1[4]]))
        hull_faces.append(bm.faces.new([rings[0][0], rings[0][4], rings[0][3], rings[0][2], rings[0][1]]))
        for f in hull_faces:
            f.material_index = 0
        add_sub_box(beam * 0.78, length * 0.78, 0.16, (0.0, 0.0, 0.90), 1)
        add_sub_box(beam * 0.56, length * 0.36, 1.15, (0.0, -length * 0.08, 1.45), 2)
        add_sub_cyl(0.11, 0.075, length * 1.15, 8, (0.0, length * 0.05, 0.95 + length * 0.57), 3)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = w_to_bl(wx, wz, 0.0)
    obj.rotation_euler = (0.0, 0.0, rot)
    for m in mats:
        obj.data.materials.append(m)
    bpy.context.collection.objects.link(obj)
    apply_box_uv(obj, 2.0)


def build_airport_runway(
    prefix: str,
    wx0: float,
    wz0: float,
    h0: float,
    wx1: float,
    wz1: float,
    h1: float,
    width: float,
    mat_asphalt,
    mat_white,
    mat_red,
    add_blast_fence: bool = False,
) -> tuple[float, float, float, float]:
    """Builds a crisp sloped concrete/asphalt runway from (wx0,wz0,h0) to (wx1,wz1,h1) in Blender world space."""
    p0 = Vector(w_to_bl(wx0, wz0, h0))
    p1 = Vector(w_to_bl(wx1, wz1, h1))
    delta = p1 - p0
    horiz_len = math.hypot(delta.x, delta.y)
    yaw = math.atan2(delta.y, delta.x)
    slope_pitch = -math.atan2(delta.z, horiz_len)
    full_len = delta.length
    mid = (p0 + p1) * 0.5

    root = bpy.data.objects.new(f"{prefix}_RunwayRoot", None)
    root.location = (mid.x, mid.y, mid.z)
    root.rotation_euler = Euler((0.0, slope_pitch, yaw), "ZYX")
    bpy.context.collection.objects.link(root)

    # Raised graded concrete runway deck (+1.8 m deep plinth underneath)
    add_box(f"{prefix}_Tarmac", full_len + 12.0, width, 1.9, (0.0, 0.0, -0.78), mat_asphalt, tile=6.0, parent=root)

    # Centerline dashes
    dash_count = max(8, int(full_len / 34.0))
    for di in range(dash_count):
        lx = -full_len * 0.44 + (di / max(1, dash_count - 1)) * (full_len * 0.88)
        add_box(f"{prefix}_Center_{di}", 14.0, 0.55, 0.08, (lx, 0.0, 0.19), mat_white, tile=2.0, parent=root)

    # Threshold piano keys on both ends
    for end_sign in (-1.0, 1.0):
        tx = end_sign * (full_len * 0.5 - 12.0)
        add_box(f"{prefix}_ThreshBar_{int(end_sign)}", 1.2, width * 0.88, 0.08, (tx - end_sign * 9.0, 0.0, 0.19), mat_white, tile=2.0, parent=root)
        for k in (-3, -2, -1, 1, 2, 3):
            ky = k * (width * 0.12)
            add_box(f"{prefix}_Piano_{int(end_sign)}_{k}", 11.0, 0.85, 0.08, (tx, ky, 0.19), mat_white, tile=2.0, parent=root)
        # Edge runway threshold red/white marker cones
        for sy in (-width * 0.52, width * 0.52):
            add_cyl(f"{prefix}_Marker_{int(end_sign)}_{int(sy)}", 0.35, 0.15, 0.65, 8, (end_sign * (full_len * 0.5 + 3.0), sy, 0.45), mat_red, parent=root)

    if add_blast_fence:
        add_box(f"{prefix}_BlastFence", 0.45, width * 1.15, 2.2, (full_len * 0.5 + 14.0, 0.0, 1.1), mat_red, tile=2.0, parent=root)

    return mid.x, mid.y, mid.z, yaw


def build_static_or_export_twin_otter(standalone_export: bool, loc=(0.0, 0.0, 0.0), rot_z: float = 0.0, scale: float = 1.0, suffix: str = ""):
    if standalone_export:
        reset_scene()
    mat_body = make_simple_mat("TwinOtterWhite", (0.94, 0.95, 0.97), rough=0.32, metal=0.15)
    mat_red = make_simple_mat("TwinOtterRed", (0.76, 0.11, 0.12), rough=0.35, metal=0.18)
    mat_navy = make_simple_mat("TwinOtterNavy", (0.09, 0.18, 0.36), rough=0.35, metal=0.20)
    mat_glass = make_simple_mat("TwinOtterGlass", (0.08, 0.14, 0.22), rough=0.12, metal=0.65)
    mat_dark = make_simple_mat("TwinOtterDark", (0.12, 0.13, 0.14), rough=0.65, metal=0.35)

    root = bpy.data.objects.new(f"TwinOtter{suffix}", None)
    root.location = loc
    root.rotation_euler = (0.0, 0.0, rot_z)
    root.scale = (scale, scale, scale)
    bpy.context.collection.objects.link(root)

    # Fuselage (~15.7 m long along +X nose forward)
    add_box(f"TO_Fuse{suffix}", 9.2, 1.85, 1.95, (0.2, 0.0, 1.75), mat_body, parent=root)
    add_cyl(f"TO_Nose{suffix}", 0.92, 0.28, 3.2, 12, (6.2, 0.0, 1.48), mat_body, rot=(0.0, math.pi * 0.52, 0.0), parent=root)
    add_cyl(f"TO_TailCone{suffix}", 0.92, 0.25, 4.4, 10, (-6.4, 0.0, 1.92), mat_body, rot=(0.0, -math.pi * 0.47, 0.0), parent=root)
    add_box(f"TO_StripeR{suffix}", 10.6, 1.89, 0.24, (0.0, 0.0, 1.55), mat_red, parent=root)
    add_box(f"TO_StripeB{suffix}", 10.6, 1.89, 0.18, (0.0, 0.0, 1.32), mat_navy, parent=root)
    add_box(f"TO_Windshield{suffix}", 1.15, 1.58, 0.65, (4.35, 0.0, 2.35), mat_glass, rot_y=0.38, parent=root)
    add_box(f"TO_CabinWins{suffix}", 6.4, 1.90, 0.45, (0.3, 0.0, 2.02), mat_glass, parent=root)

    # High Twin-Otter Wing (19.8 m span along Y) + struts
    add_box(f"TO_Wing{suffix}", 2.25, 19.8, 0.26, (0.7, 0.0, 2.86), mat_body, parent=root)
    add_box(f"TO_WingTipL{suffix}", 1.95, 1.1, 0.24, (0.7, 10.2, 2.88), mat_red, parent=root)
    add_box(f"TO_WingTipR{suffix}", 1.95, 1.1, 0.24, (0.7, -10.2, 2.88), mat_red, parent=root)
    for sy in (-1.0, 1.0):
        add_box(f"TO_Strut_{int(sy)}{suffix}", 0.16, 3.6, 0.10, (0.8, sy * 2.55, 1.85), mat_navy, rot_x=sy * -0.52, parent=root)
        # Engine nacelle & propeller
        ny = sy * 3.15
        add_cyl(f"TO_Nacelle_{int(sy)}{suffix}", 0.42, 0.24, 2.8, 10, (1.85, ny, 2.75), mat_body, rot=(0.0, math.pi * 0.5, 0.0), parent=root)
        prop_name = ("Prop_L" if sy > 0 else "Prop_R") + suffix
        prop_obj = add_box(prop_name, 0.08, 2.45, 0.22, (3.32, ny, 2.75), mat_dark, parent=root)
        if not standalone_export:
            prop_obj.rotation_euler = (0.4 if sy > 0 else -0.5, 0.0, 0.0)

    # Vertical fin + horizontal stabilizer
    add_box(f"TO_VFin{suffix}", 2.1, 0.24, 2.95, (-7.5, 0.0, 3.55), mat_red, rot_y=-0.28, parent=root)
    add_box(f"TO_HStab{suffix}", 1.45, 6.4, 0.18, (-7.9, 0.0, 2.85), mat_body, parent=root)

    # Fixed tricycle landing gear
    add_cyl(f"TO_GearN{suffix}", 0.24, 0.24, 0.22, 10, (4.8, 0.0, 0.25), mat_dark, rot=(math.pi * 0.5, 0.0, 0.0), parent=root)
    for sy in (-1.0, 1.0):
        add_cyl(f"TO_GearM_{int(sy)}{suffix}", 0.32, 0.32, 0.28, 10, (-0.1, sy * 1.85, 0.32), mat_dark, rot=(math.pi * 0.5, 0.0, 0.0), parent=root)

    if standalone_export:
        export_glb(OUT_OTTER)


def merge_static_meshes_by_material() -> None:
    """Combines non-animated static meshes sharing a single material to keep WebGL draw calls ultra-lean."""
    groups: dict[str, list[bpy.types.Object]] = {}
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        if obj.name.startswith("BobbingBoat_") or obj.name.startswith("BeaconRoot"):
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
        export_jpeg_quality=82,
        export_materials="EXPORT",
    )
    print(f"Exported {path.relative_to(ROOT)} ({path.stat().st_size // 1024} KB)")


def render_preview(out_png: Path, cam_loc: tuple[float, float, float], target_loc: tuple[float, float, float], lens: float = 28.0) -> None:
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
            bg.inputs[0].default_value = (0.45, 0.72, 0.94, 1.0)
            bg.inputs[1].default_value = 1.2

        sun_data = bpy.data.lights.new("PreviewSun", type="SUN")
        sun_data.energy = 3.6
        sun_obj = bpy.data.objects.new("PreviewSun", sun_data)
        sun_obj.rotation_euler = (math.radians(42.0), math.radians(-18.0), math.radians(-38.0))
        bpy.context.collection.objects.link(sun_obj)

        cam_data = bpy.data.cameras.new("PreviewCam")
        cam_data.lens = lens
        cam_data.clip_end = 6000.0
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


def make_palette():
    return {
        "stone_quay": make_pbr_mat("CaribQuayStone", "old_stone_wall_02", tint=(0.68, 0.64, 0.56), normal_strength=0.95),
        "stone_fort": make_pbr_mat("CaribFortStone", "rustic_stone_wall", tint=(0.76, 0.70, 0.58), normal_strength=1.05, weathered=True, weather_seed=7),
        "timber": make_pbr_mat("CaribPontoonTimber", "brown_planks_05", tint=(0.82, 0.72, 0.60), normal_strength=0.85),
        "asphalt": make_pbr_mat("CaribRunwayAsphalt", "cobblestone_02", tint=(0.24, 0.25, 0.27), normal_strength=0.55),
        "white_wall": make_pbr_mat("CaribWhiteStucco", "painted_plaster_wall", tint=(0.95, 0.94, 0.90), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=12),
        "cream_wall": make_pbr_mat("CaribCreamStucco", "painted_plaster_wall", tint=(0.94, 0.87, 0.72), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=19),
        "ochre_wall": make_pbr_mat("CaribOchreHouse", "painted_plaster_wall", tint=(0.88, 0.68, 0.36), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=24),
        "coral_wall": make_pbr_mat("CaribCoralHouse", "painted_plaster_wall", tint=(0.88, 0.50, 0.44), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=31),
        "turq_wall": make_pbr_mat("CaribTurqHouse", "painted_plaster_wall", tint=(0.38, 0.74, 0.75), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=37),
        "mint_wall": make_pbr_mat("CaribMintHouse", "painted_plaster_wall", tint=(0.56, 0.80, 0.64), normalize_base=True, normal_strength=0.85, weathered=True, weather_seed=41),
        "blue_wall": make_pbr_mat("CaribBlueHouse", "blue_plaster_weathered", tint=(0.56, 0.76, 0.88), normal_strength=0.85, weathered=True, weather_seed=46),
        "red_roof": make_corrugated_tin_mat("GustaviaRedTin", (0.68, 0.16, 0.14)),
        "teal_roof": make_corrugated_tin_mat("CaribTealTin", (0.14, 0.42, 0.46)),
        "blue_roof": make_corrugated_tin_mat("CaribBlueTin", (0.16, 0.30, 0.48)),
        "green_roof": make_corrugated_tin_mat("CaribGreenTin", (0.16, 0.40, 0.24)),
        "thatch": make_simple_mat("CaribThatch", (0.58, 0.47, 0.28), rough=0.92),
        "trim_white": make_simple_mat("CaribTrimWhite", (0.95, 0.94, 0.91), rough=0.58),
        "shutter_blue": make_simple_mat("CaribShutterBlue", (0.16, 0.36, 0.54), rough=0.62),
        "shutter_red": make_simple_mat("CaribShutterRed", (0.58, 0.18, 0.16), rough=0.62),
        "shutter_green": make_simple_mat("CaribShutterGreen", (0.16, 0.42, 0.26), rough=0.62),
        "awning_stripe": make_simple_mat("CaribAwning", (0.85, 0.42, 0.22), rough=0.78),
        "win_dark": make_simple_mat("CaribWinDark", (0.04, 0.08, 0.12), rough=0.14, metal=0.45),
        "win_lit": make_simple_mat("CaribWinLit", (0.98, 0.84, 0.56), rough=0.18, emit=(1.0, 0.82, 0.48), emit_strength=1.4),
        "iron": make_simple_mat("CaribIron", (0.14, 0.16, 0.18), rough=0.42, metal=0.65),
        "red_beacon": make_simple_mat("CaribRedBeacon", (0.82, 0.12, 0.12), rough=0.38, metal=0.15),
        "white_paint": make_simple_mat("CaribWhitePaint", (0.95, 0.95, 0.94), rough=0.48),
        "lamp_glow": make_simple_mat("CaribLampGlow", (1.0, 0.94, 0.78), rough=0.15, emit=(1.0, 0.90, 0.68), emit_strength=4.0),
        "boat_white": make_simple_mat("CaribBoatWhite", (0.94, 0.95, 0.96), rough=0.28, metal=0.05),
        "boat_navy": make_simple_mat("CaribBoatNavy", (0.09, 0.18, 0.34), rough=0.32, metal=0.08),
        "boat_teal": make_simple_mat("CaribBoatTeal", (0.10, 0.42, 0.46), rough=0.32, metal=0.08),
        "boat_red": make_simple_mat("CaribBoatRed", (0.68, 0.14, 0.14), rough=0.34, metal=0.05),
        "boat_teak": make_simple_mat("CaribBoatTeak", (0.56, 0.40, 0.24), rough=0.62),
        "boat_mast": make_simple_mat("CaribBoatMast", (0.82, 0.84, 0.87), rough=0.32, metal=0.55),
    }


def build_stbarth_island() -> None:
    reset_scene()
    anchors, sample_xz = load_dem_sampler()
    p = make_palette()

    def house(name, wx, wz, w, l, h, rdeg, mw=None, mr=None, shutter=None, veranda=True, hip=True, min_gh=2.0, thatch_mat=None):
        gh = max(min_gh, sample_xz(wx, wz))
        build_caribbean_building(
            name, wx, wz, gh, w, l, h, rdeg,
            mw or p["white_wall"], mr or p["red_roof"], p["trim_white"],
            p["win_dark"], p["win_lit"], p["stone_fort"],
            mat_shutter=shutter, hip_roof=hip, veranda=veranda, thatch_mat=thatch_mat,
        )

    # =========================================================================
    # 1. PORT DE GUSTAVIA & TOWN (U-shaped harbour opening NW past Les Gros Îlets)
    # =========================================================================
    # Stone quays framing the harbour basin (around x=12460..12620, z=10750..11050)
    # Quai du Général de Gaulle (East side of harbour)
    add_box("Gust_QuaiDeGaulle", 22.0, 265.0, 5.2, w_to_bl(12595.0, 10890.0, -1.2), p["stone_quay"], tile=3.0, rot_z=math.radians(12.0))
    # Quai de la République (South end of harbour)
    add_box("Gust_QuaiRepublique", 170.0, 22.0, 5.2, w_to_bl(12510.0, 11020.0, -1.2), p["stone_quay"], tile=3.0, rot_z=math.radians(8.0))
    # Quai de l'Yacht Club (West headland breakwater Quay)
    add_box("Gust_QuaiYachtClub", 18.0, 195.0, 5.2, w_to_bl(12432.0, 10835.0, -1.2), p["stone_quay"], tile=3.0, rot_z=math.radians(24.0))

    # Gustavia Main Timber/Stone Pontoon projecting neatly west from Quai du Général de Gaulle
    # beside starts["gustavia-harbor"] (12520.8, 10930.1) so boat moors cleanly along its N/S edge!
    g_berth = anchors["starts"]["gustavia-harbor"]
    gx_b, gz_b = float(g_berth["x"]), float(g_berth["z"])
    add_box("Gust_MainPontoon", 68.0, 4.8, 1.8, w_to_bl(gx_b + 34.0, gz_b + 5.8, 0.35), p["timber"], tile=2.0, rot_z=math.radians(4.0))
    add_box("Gust_FingerPontoon", 4.2, 34.0, 1.8, w_to_bl(gx_b + 12.0, gz_b - 11.0, 0.35), p["timber"], tile=2.0, rot_z=math.radians(4.0))

    # Bollards & Promenade Harbour Lights along Quai de Gaulle
    for bi in range(10):
        bz_w = 10775.0 + bi * 24.0
        bx_w = 12586.0
        add_cyl(f"Gust_Bollard_{bi}", 0.24, 0.28, 0.72, 8, w_to_bl(bx_w, bz_w, 1.65), p["iron"])
        if bi % 2 == 0:
            add_cyl(f"Gust_LampPost_{bi}", 0.08, 0.06, 4.2, 6, w_to_bl(bx_w + 5.5, bz_w, 3.3), p["iron"])
            add_cyl(f"Gust_LampBulb_{bi}", 0.22, 0.22, 0.35, 8, w_to_bl(bx_w + 5.5, bz_w, 5.45), p["lamp_glow"])

    # Phare de Gustavia & Fort Gustav on Northern Bluff
    lh = anchors["landmarks"]["fort_gustav_lighthouse"]
    lh_x, lh_z, lh_h = float(lh["x"]), float(lh["z"]), max(38.0, float(lh["h"]))
    # Fort Gustav stone bastions & cannons
    add_box("FortGustav_BastionMain", 24.0, 20.0, 5.4, w_to_bl(lh_x + 4.0, lh_z + 10.0, lh_h - 1.5), p["stone_fort"], tile=2.8, rot_z=math.radians(28.0))
    add_box("FortGustav_Guardhouse", 7.2, 10.5, 4.2, w_to_bl(lh_x - 8.0, lh_z + 12.0, lh_h + 1.8), p["white_wall"], tile=2.8, rot_z=math.radians(28.0))
    # Authentic Phare de Gustavia: white tapered conical tower + RED top band + gallery + RED dome lantern
    add_cyl("PhareGustavia_Plinth", 2.9, 2.5, 3.2, 18, w_to_bl(lh_x, lh_z, lh_h - 0.8), p["stone_fort"])
    add_cyl("PhareGustavia_ShaftWhite", 2.2, 1.65, 6.2, 18, w_to_bl(lh_x, lh_z, lh_h + 3.8), p["white_paint"])
    add_cyl("PhareGustavia_BandRed", 1.65, 1.52, 2.2, 18, w_to_bl(lh_x, lh_z, lh_h + 8.0), p["red_beacon"])
    add_cyl("PhareGustavia_Gallery", 2.05, 2.05, 0.35, 18, w_to_bl(lh_x, lh_z, lh_h + 9.25), p["white_paint"])
    add_cyl("PhareGustavia_Optic", 1.15, 1.15, 1.25, 14, w_to_bl(lh_x, lh_z, lh_h + 10.05), p["lamp_glow"])
    add_cyl("PhareGustavia_DomeRed", 1.38, 0.15, 1.35, 14, w_to_bl(lh_x, lh_z, lh_h + 11.25), p["red_beacon"])

    # Fort Karl overlooking Shell Beach
    fk = anchors["landmarks"]["fort_karl"]
    fk_x, fk_z, fk_h = float(fk["x"]), float(fk["z"]), max(32.0, float(fk["h"]))
    add_box("FortKarl_Bastion", 18.0, 14.0, 4.2, w_to_bl(fk_x, fk_z, fk_h - 1.2), p["stone_fort"], tile=2.8, rot_z=math.radians(-35.0))
    add_box("FortKarl_Platform", 12.0, 8.0, 1.2, w_to_bl(fk_x - 3.0, fk_z + 4.0, fk_h + 0.4), p["stone_quay"], tile=2.5, rot_z=math.radians(-35.0))

    # Shell Beach colourful parasols & wooden beach bar
    sh_b = anchors["pois"]["shell_beach"]
    sh_x, sh_z = float(sh_b["x"]), float(sh_b["z"])
    house("ShellBeach_Club", sh_x + 12.0, sh_z + 6.0, 8.5, 14.0, 3.8, -40.0, mw=p["white_wall"], mr=p["thatch"], shutter=p["shutter_blue"], min_gh=1.8)
    for ui, u_ang in enumerate(range(-30, 40, 14)):
        ux = sh_x - 8.0 + ui * 7.5
        uz = sh_z + 10.0 - ui * 3.0
        uh = max(0.9, sample_xz(ux, uz))
        add_cyl(f"ShellBeach_Pole_{ui}", 0.05, 0.05, 2.3, 6, w_to_bl(ux, uz, uh + 1.1), p["timber"])
        add_cyl(f"ShellBeach_Umbr_{ui}", 1.45, 0.12, 0.55, 8, w_to_bl(ux, uz, uh + 2.3), p["red_beacon"] if ui % 2 == 0 else p["turq_wall"])

    # Dense Gustavia Town Waterfront & Hillside Red-Roofed Swedish-Caribbean Houses
    gust_buildings = [
        # Waterfront row facing harbour basin along Quai du Général de Gaulle
        ("Gust_WF_1", 12618.0, 10778.0, 10.2, 16.0, 6.4, 12.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_WF_2", 12615.0, 10802.0, 9.8, 15.0, 6.6, 12.0, p["cream_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_WF_3", 12612.0, 10828.0, 10.6, 18.0, 7.2, 12.0, p["white_wall"], p["red_roof"], p["shutter_green"]),
        ("Gust_WF_4", 12609.0, 10856.0, 9.6, 15.5, 6.2, 12.0, p["ochre_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_WF_5", 12607.0, 10884.0, 10.4, 16.5, 6.8, 12.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_WF_6", 12605.0, 10912.0, 9.8, 15.0, 6.4, 12.0, p["coral_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_WF_7", 12603.0, 10942.0, 10.2, 16.0, 7.0, 12.0, p["cream_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_WF_8", 12601.0, 10972.0, 10.0, 15.5, 6.2, 12.0, p["white_wall"], p["red_roof"], p["shutter_green"]),
        # South Quai de la République frontage
        ("Gust_Rep_1", 12572.0, 11042.0, 9.6, 14.5, 6.2, 96.0, p["white_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Rep_2", 12542.0, 11045.0, 10.2, 16.0, 6.6, 98.0, p["cream_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Rep_3", 12512.0, 11048.0, 9.8, 15.0, 6.2, 98.0, p["ochre_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Rep_4", 12480.0, 11045.0, 9.5, 14.0, 6.0, 102.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        # West Point (La Pointe / Wall House Museum & yacht club shore)
        ("Gust_WallHouse", 12412.0, 10888.0, 11.2, 18.5, 6.8, -162.0, p["stone_fort"], p["red_roof"], p["shutter_red"]),
        ("Gust_Pt_1", 12405.0, 10845.0, 9.4, 14.0, 5.8, -158.0, p["white_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Pt_2", 12398.0, 10802.0, 9.8, 15.0, 6.2, -156.0, p["cream_wall"], p["red_roof"], p["shutter_red"]),
        # Inner hillside tiers above Rue du Roi Oscar II & Clocher Suédois
        ("Gust_Hill_1", 12655.0, 10790.0, 9.2, 13.5, 5.6, 14.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Hill_2", 12652.0, 10825.0, 9.5, 14.0, 5.8, 10.0, p["cream_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Hill_3", 12648.0, 10862.0, 9.2, 13.5, 5.4, 15.0, p["ochre_wall"], p["red_roof"], p["shutter_green"]),
        ("Gust_Hill_4", 12645.0, 10900.0, 9.4, 14.0, 5.6, 12.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Hill_5", 12642.0, 10940.0, 9.0, 13.2, 5.5, 8.0, p["coral_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Hill_6", 12640.0, 10980.0, 9.4, 14.2, 5.8, 14.0, p["white_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Hill_7", 12692.0, 10845.0, 9.0, 13.0, 5.2, 18.0, p["white_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Hill_8", 12688.0, 10895.0, 9.4, 13.8, 5.4, 14.0, p["cream_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Hill_9", 12685.0, 10945.0, 9.2, 13.5, 5.2, 10.0, p["blue_wall"], p["red_roof"], p["shutter_red"]),
        ("Gust_Hill_10", 12615.0, 11085.0, 9.2, 14.0, 5.4, 92.0, p["white_wall"], p["red_roof"], p["shutter_blue"]),
        ("Gust_Hill_11", 12565.0, 11092.0, 9.4, 14.2, 5.6, 88.0, p["cream_wall"], p["red_roof"], p["shutter_red"]),
    ]
    for name, wx, wz, w, l, h, rdeg, mw, mr, msh in gust_buildings:
        house(name, wx, wz, w, l, h, rdeg, mw=mw, mr=mr, shutter=msh, min_gh=1.8)

    # Swedish Bell Tower (Clocher Suédois) & Catholic Church above Gustavia
    cl_x, cl_z = 12658.0, 10922.0
    cl_h = max(8.0, sample_xz(cl_x, cl_z))
    add_box("Gust_ClocherBase", 4.8, 4.8, 7.5, w_to_bl(cl_x, cl_z, cl_h + 3.2), p["stone_fort"], tile=2.5)
    add_box("Gust_ClocherBelfry", 3.6, 3.6, 4.8, w_to_bl(cl_x, cl_z, cl_h + 9.2), p["white_wall"], tile=2.0)
    add_cyl("Gust_ClocherSpire", 2.1, 0.25, 3.2, 4, w_to_bl(cl_x, cl_z, cl_h + 13.2), p["red_roof"], rot=(0.0, 0.0, math.pi * 0.25))

    # Moored Superyachts, Classic Schooners & Catamarans in Gustavia Harbour
    gust_boats = [
        ("BobbingBoat_Gust_Super_1", 12542.0, 10845.0, 102.0, 26.0, False, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
        ("BobbingBoat_Gust_Super_2", 12546.0, 10886.0, 102.0, 22.0, False, p["boat_navy"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
        ("BobbingBoat_Gust_Cat_1", 12536.0, 10975.0, 18.0, 14.5, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
        ("BobbingBoat_Gust_Sail_1", 12465.0, 10810.0, -52.0, 15.0, False, p["boat_teal"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
        ("BobbingBoat_Gust_Cat_2", 12445.0, 10720.0, -36.0, 15.5, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
        ("BobbingBoat_Gust_Sail_2", 12360.0, 10680.0, -44.0, 16.5, False, p["boat_navy"], p["boat_teak"], p["boat_white"], p["boat_mast"]),
    ]
    for bargs in gust_boats:
        build_joined_bobbing_yacht(*bargs)

    # =========================================================================
    # 2. AÉROPORT GUSTAF III (TFFJ), COL DE LA TOURMENTE & BAIE DE SAINT-JEAN
    # =========================================================================
    rw_tffj = anchors["runways"]["tffj"]
    tw = rw_tffj["w"]
    te = rw_tffj["e"]
    rw_mx, rw_my, rw_mz, rw_yaw = build_airport_runway(
        "TFFJ",
        float(tw["x"]), float(tw["z"]), float(tw["h"]),
        float(te["x"]), float(te["z"]), float(te["h"]),
        width=22.0,
        mat_asphalt=p["asphalt"],
        mat_white=p["white_paint"],
        mat_red=p["red_beacon"],
        add_blast_fence=True,
    )

    # TFFJ Airport Terminal, Apron & Red-and-White Control Tower beside middle/west half of runway
    term_x, term_z = 13125.0, 10074.0
    term_h = max(4.5, sample_xz(term_x, term_z))
    add_box("TFFJ_Apron", 96.0, 38.0, 2.6, w_to_bl(13125.0, 10052.0, term_h - 1.1), p["asphalt"], tile=6.0, rot_z=rw_yaw)
    house("TFFJ_Terminal", term_x, term_z + 10.0, 16.0, 44.0, 5.2, 95.0, mw=p["white_wall"], mr=p["red_roof"], shutter=p["shutter_blue"], veranda=True, min_gh=4.5)
    # Control Tower overlooking Runway 10/28
    ctr_x, ctr_z = 13065.0, 10076.0
    ctr_h = max(5.5, sample_xz(ctr_x, ctr_z))
    add_box("TFFJ_TowerShaft", 5.8, 5.8, 12.2, w_to_bl(ctr_x, ctr_z, ctr_h + 5.0), p["white_wall"], tile=2.8, rot_z=rw_yaw, wall_uv=True)
    add_box("TFFJ_TowerCab", 7.2, 7.2, 2.8, w_to_bl(ctr_x, ctr_z, ctr_h + 12.2), p["win_dark"], tile=2.0, rot_z=rw_yaw)
    add_hip_or_gable_roof("TFFJ_TowerRoof", 7.4, 7.4, 2.4, p["red_roof"], hip=True, overhang=0.5).location = w_to_bl(ctr_x, ctr_z, ctr_h + 13.6)

    # Windsock pole on TFFJ coastal shoulder
    ws_x, ws_z = 13260.0, 9985.0
    ws_h = max(3.5, sample_xz(ws_x, ws_z))
    add_cyl("TFFJ_WindsockPole", 0.08, 0.06, 6.2, 6, w_to_bl(ws_x, ws_z, ws_h + 3.0), p["white_paint"])
    add_cyl("TFFJ_Windsock", 0.32, 0.14, 1.8, 8, w_to_bl(ws_x + 1.0, ws_z, ws_h + 5.8), p["red_beacon"], rot=(0.0, math.pi * 0.48, 0.25))

    # Col de la Tourmente hilltop road & famous roundabout directly west of Threshold 10!
    col_x, col_z = 12775.0, 10064.0
    col_h = max(14.5, sample_xz(col_x, col_z))
    add_cyl("TFFJ_ColRoundabout", 14.0, 14.0, 2.4, 18, w_to_bl(col_x, col_z, col_h - 0.8), p["asphalt"])
    add_cyl("TFFJ_ColIsland", 5.5, 5.5, 2.7, 14, w_to_bl(col_x, col_z, col_h - 0.7), p["stone_fort"])

    # 2 Parked Winair / St-Barth Commuter Twin Otters on the TFFJ Apron!
    build_static_or_export_twin_otter(False, loc=w_to_bl(13095.0, 10052.0, term_h + 0.25), rot_z=math.radians(52.0), scale=0.82, suffix="_Park1")
    build_static_or_export_twin_otter(False, loc=w_to_bl(13152.0, 10048.0, term_h + 0.25), rot_z=math.radians(72.0), scale=0.82, suffix="_Park2")

    # Iconic Eden Rock Cliffside Resort & Saint-Jean Bay Buildings
    er = anchors["landmarks"]["eden_rock"]
    er_x, er_z, er_h = float(er["x"]), float(er["z"]), max(8.0, float(er["h"]))
    add_box("EdenRock_VillaMain", 11.0, 18.0, 6.2, w_to_bl(er_x, er_z, er_h + 2.4), p["white_wall"], tile=3.0, rot_z=math.radians(24.0), wall_uv=True)
    er_roof = add_hip_or_gable_roof("EdenRock_RoofMain", 11.0, 18.0, 4.0, p["red_roof"], hip=True, overhang=0.6)
    er_roof.location = w_to_bl(er_x, er_z, er_h + 5.5)
    er_roof.rotation_euler = (0.0, 0.0, math.radians(24.0))
    house("EdenRock_CliffAnnex", er_x - 16.0, er_z + 12.0, 8.5, 13.0, 4.8, 12.0, mw=p["white_wall"], mr=p["red_roof"], shutter=p["shutter_red"], min_gh=5.5)
    house("StJean_NikkiBeach", 13640.0, 10050.0, 9.0, 16.0, 4.2, 84.0, mw=p["white_wall"], mr=p["thatch"], shutter=p["shutter_blue"], min_gh=1.8)
    house("StJean_VillaW1", 13525.0, 10070.0, 9.5, 14.5, 5.2, 78.0, mw=p["cream_wall"], mr=p["red_roof"], shutter=p["shutter_red"], min_gh=2.0)
    house("StJean_VillaE1", 14120.0, 10185.0, 9.5, 14.5, 5.0, 82.0, mw=p["white_wall"], mr=p["red_roof"], shutter=p["shutter_green"], min_gh=2.2)
    house("StJean_VillaE2", 14180.0, 10190.0, 9.2, 13.8, 4.8, 76.0, mw=p["ochre_wall"], mr=p["red_roof"], shutter=p["shutter_blue"], min_gh=2.2)

    # Bobbing Yachts in Baie de Saint-Jean
    build_joined_bobbing_yacht("BobbingBoat_StJean_Cat1", 13580.0, 9835.0, 22.0, 14.5, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"])
    build_joined_bobbing_yacht("BobbingBoat_StJean_Sail1", 13780.0, 9720.0, -30.0, 15.0, False, p["boat_teal"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    # =========================================================================
    # 3. COROSSOL, FLAMANDS, COLOMBIER, LORIENT, GRAND CUL-DE-SAC & ÎLE FOURCHUE
    # =========================================================================
    cor = anchors["pois"]["corossol"]
    cx_c, cz_c = float(cor["x"]), float(cor["z"])
    for ci, (dx, dz, rot_d, mw) in enumerate([
        (22.0, -18.0, 24.0, p["white_wall"]),
        (28.0, 14.0, 18.0, p["cream_wall"]),
        (45.0, -6.0, 28.0, p["coral_wall"]),
        (52.0, 24.0, 12.0, p["white_wall"]),
        (36.0, 42.0, 32.0, p["blue_wall"]),
        (64.0, 10.0, 22.0, p["white_wall"]),
    ]):
        house(f"Corossol_Cot_{ci}", cx_c + dx, cz_c + dz, 8.2, 12.0, 4.8, rot_d, mw=mw, mr=p["red_roof"], shutter=p["shutter_blue"], min_gh=2.2)
    add_box("Corossol_Jetty", 26.0, 4.2, 2.0, w_to_bl(cx_c - 6.0, cz_c + 4.0, 0.2), p["timber"], tile=2.0, rot_z=math.radians(18.0))
    build_joined_bobbing_yacht("BobbingBoat_Corossol_1", cx_c - 45.0, cz_c + 20.0, -45.0, 12.5, False, p["boat_red"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    # Flamands Beach villas & Cheval Blanc style cottages
    fl = anchors["pois"]["flamands"]
    fx_f, fz_f = float(fl["x"]), float(fl["z"])
    for fi, (dx, dz, mw) in enumerate([(-25.0, 18.0, p["white_wall"]), (5.0, 22.0, p["cream_wall"]), (35.0, 26.0, p["white_wall"]), (62.0, 32.0, p["ochre_wall"])]):
        house(f"Flamands_Vil_{fi}", fx_f + dx, fz_f + dz, 9.2, 14.2, 5.2, 65.0, mw=mw, mr=p["red_roof"], shutter=p["shutter_blue"], min_gh=2.0)

    # Colombier cliffside villa overlooking the bay + anchored boats
    col_p = anchors["pois"]["colombier"]
    house("Colombier_PointVilla", float(col_p["x"]) + 20.0, float(col_p["z"]) + 28.0, 10.5, 16.5, 5.2, -35.0, mw=p["white_wall"], mr=p["red_roof"], min_gh=6.0)
    col_s = anchors["starts"]["colombier"]
    build_joined_bobbing_yacht("BobbingBoat_Colombier_1", float(col_s["x"]) + 42.0, float(col_s["z"]) + 38.0, -52.0, 16.0, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"])
    build_joined_bobbing_yacht("BobbingBoat_Colombier_2", float(col_s["x"]) - 48.0, float(col_s["z"]) - 35.0, -38.0, 14.5, False, p["boat_navy"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    # Lorient village & bell-tower church + Grand Cul-de-Sac lagoon bungalows
    lor = anchors["pois"]["lorient"]
    lx_l, lz_l = float(lor["x"]), float(lor["z"])
    for li, (dx, dz, mw) in enumerate([(-28.0, 24.0, p["white_wall"]), (0.0, 20.0, p["cream_wall"]), (28.0, 18.0, p["coral_wall"]), (56.0, 22.0, p["white_wall"])]):
        house(f"Lorient_Vil_{li}", lx_l + dx, lz_l + dz, 8.8, 13.0, 5.0, 86.0, mw=mw, mr=p["red_roof"], shutter=p["shutter_green"], min_gh=2.2)
    lh_ch = max(4.0, sample_xz(lx_l - 8.0, lz_l + 44.0))
    add_box("Lorient_ChurchTower", 4.4, 4.4, 11.0, w_to_bl(lx_l - 8.0, lz_l + 44.0, lh_ch + 4.8), p["white_wall"], tile=2.5)
    add_cyl("Lorient_ChurchSpire", 2.0, 0.2, 2.8, 4, w_to_bl(lx_l - 8.0, lz_l + 44.0, lh_ch + 11.4), p["red_roof"], rot=(0.0, 0.0, math.pi * 0.25))

    gcds = anchors["pois"]["grand_cul_de_sac"]
    gx_g, gz_g = float(gcds["x"]), float(gcds["z"])
    for gi, (dx, dz) in enumerate([(-40.0, -15.0), (-12.0, -18.0), (18.0, -14.0), (45.0, -8.0)]):
        house(f"GCDS_Resort_{gi}", gx_g + dx, gz_g + dz, 8.5, 13.2, 4.4, 92.0, mw=p["white_wall"], mr=p["thatch"], shutter=p["shutter_blue"], min_gh=2.0)

    # Île Fourchue Anchored Boats
    fourch_s = anchors["starts"]["ile-fourchue"]
    build_joined_bobbing_yacht("BobbingBoat_Fourchue_1", float(fourch_s["x"]) + 55.0, float(fourch_s["z"]) - 35.0, -40.0, 15.0, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"])
    build_joined_bobbing_yacht("BobbingBoat_Fourchue_2", float(fourch_s["x"]) - 42.0, float(fourch_s["z"]) - 50.0, -55.0, 13.5, False, p["boat_teal"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    bpy.context.view_layer.update()
    merge_static_meshes_by_material()

    # Render close-up previews of Gustavia & TFFJ / Saint-Jean for visual QA
    render_preview(
        PREVIEW_GUSTAVIA,
        w_to_bl(12240.0, 10690.0, 145.0),
        w_to_bl(12560.0, 10910.0, 12.0),
        lens=32.0,
    )
    render_preview(
        PREVIEW_TFFJ,
        w_to_bl(12640.0, 9910.0, 95.0),
        w_to_bl(13160.0, 10030.0, 8.0),
        lens=30.0,
    )

    export_glb(OUT_STBARTH)


def build_stmartin_island() -> None:
    reset_scene()
    anchors, sample_xz = load_dem_sampler()
    p = make_palette()

    def house(name, wx, wz, w, l, h, rdeg, mw=None, mr=None, shutter=None, veranda=True, hip=True, min_gh=2.0, thatch_mat=None):
        gh = max(min_gh, sample_xz(wx, wz))
        build_caribbean_building(
            name, wx, wz, gh, w, l, h, rdeg,
            mw or p["white_wall"], mr or p["red_roof"], p["trim_white"],
            p["win_dark"], p["win_lit"], p["stone_fort"],
            mat_shutter=shutter, hip_roof=hip, veranda=veranda, thatch_mat=thatch_mat,
        )

    # =========================================================================
    # 1. MARIGOT, FORT LOUIS & MARINA FORT LOUIS
    # =========================================================================
    fl = anchors["landmarks"]["fort_louis"]
    fl_x, fl_z, fl_h = float(fl["x"]), float(fl["z"]), max(28.0, float(fl["h"]))
    add_box("FortLouis_Bastion", 26.0, 20.0, 5.2, w_to_bl(fl_x, fl_z, fl_h - 1.2), p["stone_fort"], tile=2.8, rot_z=math.radians(32.0))
    add_box("FortLouis_Battery", 18.0, 12.0, 2.8, w_to_bl(fl_x - 10.0, fl_z + 6.0, fl_h + 1.4), p["stone_quay"], tile=2.5, rot_z=math.radians(32.0))
    add_box("FortLouis_Magazine", 6.5, 9.0, 3.8, w_to_bl(fl_x + 4.0, fl_z - 2.0, fl_h + 1.8), p["white_wall"], tile=2.5, rot_z=math.radians(32.0))

    # Marina Fort Louis breakwater & Marigot waterfront colonial terrace
    mar = anchors["pois"]["marigot"]
    mx, mz = float(mar["x"]), float(mar["z"])
    add_box("Marigot_Breakwater", 18.0, 145.0, 5.2, w_to_bl(mx - 280.0, mz - 35.0, -1.2), p["stone_quay"], tile=3.2, rot_z=math.radians(38.0))
    add_box("Marigot_MarinaQuay", 20.0, 170.0, 4.8, w_to_bl(mx - 125.0, mz - 25.0, -1.1), p["stone_quay"], tile=3.2, rot_z=math.radians(-18.0))
    add_box("Marigot_FerryPier", 58.0, 8.5, 2.8, w_to_bl(mx - 185.0, mz + 35.0, -0.3), p["timber"], tile=2.2, rot_z=math.radians(-15.0))
    mar_palette = [
        (p["ochre_wall"], p["red_roof"], p["shutter_blue"]),
        (p["white_wall"], p["teal_roof"], p["shutter_red"]),
        (p["coral_wall"], p["red_roof"], p["shutter_green"]),
        (p["turq_wall"], p["blue_roof"], p["shutter_red"]),
        (p["cream_wall"], p["red_roof"], p["shutter_blue"]),
        (p["mint_wall"], p["teal_roof"], p["shutter_blue"]),
    ]
    for i in range(12):
        mw, mr, msh = mar_palette[i % len(mar_palette)]
        row = i // 6
        col = i % 6
        wx = mx - 60.0 + col * 24.0 + row * 28.0
        wz = mz - 95.0 + col * 28.0 + row * 18.0
        house(f"Marigot_Town_{i}", wx, wz, 9.8, 15.2, 6.4 if row == 0 else 5.4, 24.0, mw=mw, mr=mr, shutter=msh, min_gh=2.0)

    build_joined_bobbing_yacht("BobbingBoat_Marigot_Cat1", mx - 235.0, mz + 10.0, -48.0, 15.5, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"])
    build_joined_bobbing_yacht("BobbingBoat_Marigot_Sail1", mx - 275.0, mz - 75.0, -25.0, 17.5, False, p["boat_navy"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    # =========================================================================
    # 2. GRAND-CASE CREOLE LOLOS, PIER, TFFG AIRPORT & ANSE MARCEL
    # =========================================================================
    gc = anchors["pois"]["grand_case"]
    gcx, gcz = float(gc["x"]), float(gc["z"])
    add_box("GrandCase_Pier", 68.0, 5.2, 2.2, w_to_bl(gcx + 115.0, gcz + 45.0, 0.2), p["timber"], tile=2.0, rot_z=math.radians(52.0))
    for gi in range(10):
        mw, mr, msh = mar_palette[gi % len(mar_palette)]
        wx = gcx + 60.0 + gi * 36.0
        wz = gcz + 95.0 - gi * 18.0
        house(f"GrandCase_Lolo_{gi}", wx, wz, 8.2, 12.2, 4.4, 62.0, mw=mw, mr=mr, shutter=msh, min_gh=1.8)

    # Grand-Case Espérance Airport (TFFG)
    tffg = anchors["runways"]["tffg"]
    build_airport_runway(
        "TFFG",
        float(tffg["w"]["x"]), float(tffg["w"]["z"]), float(tffg["w"]["h"]),
        float(tffg["e"]["x"]), float(tffg["e"]["z"]), float(tffg["e"]["h"]),
        width=28.0, mat_asphalt=p["asphalt"], mat_white=p["white_paint"], mat_red=p["red_beacon"]
    )
    house("TFFG_Terminal", -8420.0, -11625.0, 12.0, 26.0, 5.2, 110.0, mw=p["white_wall"], mr=p["teal_roof"], min_gh=3.0)

    # Anse Marcel Cove Breakwater & Resort Cottages
    am = anchors["pois"]["anse_marcel"]
    amx, amz = float(am["x"]), float(am["z"])
    add_box("AnseMarcel_Jetty", 48.0, 8.0, 4.2, w_to_bl(amx - 35.0, amz - 45.0, -0.8), p["stone_quay"], tile=2.8, rot_z=math.radians(42.0))
    for ai in range(4):
        house(f"AnseMarcel_Res_{ai}", amx + 18.0 + ai * 28.0, amz + 20.0 + (ai % 2) * 18.0, 9.5, 14.5, 5.2, 38.0, mw=p["cream_wall"], mr=p["red_roof"], min_gh=2.0)

    # =========================================================================
    # 3. ÎLET PINEL, BAIE ORIENTALE & OYSTER POND
    # =========================================================================
    pn = anchors["pois"]["ilet_pinel"]
    px_p, pz_p = float(pn["x"]), float(pn["z"])
    add_box("Pinel_LandingPier", 42.0, 4.0, 1.8, w_to_bl(px_p - 68.0, pz_p + 18.0, 0.25), p["timber"], tile=2.0, rot_z=math.radians(15.0))
    house("Pinel_Paillote_1", px_p - 45.0, pz_p + 25.0, 7.2, 11.5, 3.6, 12.0, mw=p["white_wall"], mr=p["red_roof"], thatch_mat=p["thatch"], min_gh=1.8)
    house("Pinel_Paillote_2", px_p - 42.0, pz_p - 10.0, 6.8, 10.5, 3.6, -8.0, mw=p["ochre_wall"], mr=p["red_roof"], thatch_mat=p["thatch"], min_gh=1.8)

    # Orient Bay colorful beach cabanas
    ob = anchors["pois"]["orient_bay"]
    ox, oz = float(ob["x"]), float(ob["z"])
    for oi in range(8):
        mw, mr, msh = mar_palette[oi % len(mar_palette)]
        house(f"OrientBay_Club_{oi}", ox + 20.0 - oi * 14.0, oz - 160.0 + oi * 48.0, 8.6, 13.0, 4.4, -78.0, mw=mw, mr=mr, shutter=msh, thatch_mat=p["thatch"] if oi % 2 == 0 else None, min_gh=2.0)

    # Oyster Pond border marina jetties & red-roofed harbour buildings
    oy = anchors["pois"]["oyster_pond"]
    oyx, oyz = float(oy["x"]), float(oy["z"])
    add_box("OysterPond_NorthJetty", 46.0, 4.4, 2.2, w_to_bl(oyx - 35.0, oyz - 35.0, 0.25), p["timber"], tile=2.0, rot_z=math.radians(-18.0))
    add_box("OysterPond_SouthJetty", 46.0, 4.4, 2.2, w_to_bl(oyx - 35.0, oyz + 15.0, 0.25), p["timber"], tile=2.0, rot_z=math.radians(-18.0))
    house("OysterPond_Marina_1", oyx - 75.0, oyz - 38.0, 10.0, 16.0, 5.4, -22.0, mw=p["white_wall"], mr=p["red_roof"], min_gh=2.0)
    house("OysterPond_Marina_2", oyx - 78.0, oyz + 18.0, 9.6, 14.5, 5.0, -14.0, mw=p["cream_wall"], mr=p["red_roof"], min_gh=2.0)

    # =========================================================================
    # 4. PHILIPSBURG (GREAT BAY), FORT AMSTERDAM & POINTE BLANCHE CRUISE PIER
    # =========================================================================
    fa = anchors["landmarks"]["fort_amsterdam"]
    fax, faz, fah = float(fa["x"]), float(fa["z"]), max(20.0, float(fa["h"]))
    add_box("FortAmsterdam_Bastion", 24.0, 18.0, 5.0, w_to_bl(fax, faz, fah - 1.2), p["stone_fort"], tile=2.8, rot_z=math.radians(42.0))
    add_cyl("FortAmsterdam_Beacon", 1.8, 1.4, 5.8, 12, w_to_bl(fax - 4.0, faz + 6.0, fah + 2.8), p["white_paint"])
    add_cyl("FortAmsterdam_Lantern", 0.9, 0.9, 1.0, 10, w_to_bl(fax - 4.0, faz + 6.0, fah + 6.2), p["lamp_glow"])

    # Philipsburg Front Street & Boardwalk pastel Dutch townhouses + Captain Hodge Pier
    ph = anchors["pois"]["philipsburg"]
    phx, phz = float(ph["x"]), float(ph["z"])
    add_box("Philipsburg_HodgePier", 10.0, 76.0, 3.0, w_to_bl(phx - 22.0, phz + 175.0, -0.2), p["timber"], tile=2.4, rot_z=math.radians(8.0))
    for pi in range(12):
        mw, mr, msh = mar_palette[(pi + 2) % len(mar_palette)]
        house(f"Philipsburg_Front_{pi}", phx - 165.0 + pi * 32.0, phz + 110.0, 9.6, 15.0, 6.2 if pi % 2 == 0 else 5.2, 88.0, mw=mw, mr=mr, shutter=msh, min_gh=2.0)

    # Courthouse white bell-tower landmark
    ch_h = max(3.5, sample_xz(phx, phz + 92.0))
    add_box("Philipsburg_CourtTower", 4.6, 4.6, 11.0, w_to_bl(phx, phz + 92.0, ch_h + 5.0), p["white_wall"], tile=2.5)
    add_cyl("Philipsburg_CourtDome", 2.2, 0.25, 3.4, 8, w_to_bl(phx, phz + 92.0, ch_h + 12.2), p["teal_roof"])

    # Pointe Blanche Cruise Pier + Docked White Cruise Liner!
    pb = anchors["pois"]["pointe_blanche"]
    pbx, pbz = float(pb["x"]), float(pb["z"])
    pier_x, pier_z = pbx - 160.0, pbz - 140.0
    add_box("PointeBlanche_CruisePier", 240.0, 22.0, 5.4, w_to_bl(pier_x, pier_z, -0.8), p["stone_quay"], tile=4.0, rot_z=math.radians(-26.0))
    # Unmistakable Cruise Liner docked alongside the cruise pier (~195 m long!)
    ship_x, ship_z = pier_x - 30.0, pier_z - 36.0
    ship_rot = math.radians(-26.0)
    add_box("CruiseShip_Hull", 195.0, 26.0, 12.0, w_to_bl(ship_x, ship_z, 3.2), p["boat_white"], tile=8.0, rot_z=ship_rot)
    add_cyl("CruiseShip_Bow", 13.0, 2.0, 28.0, 10, w_to_bl(ship_x - 96.0, ship_z + 46.0, 4.2), p["boat_white"], rot=(0.0, math.pi * 0.48, ship_rot))
    add_box("CruiseShip_Decks1", 168.0, 24.0, 9.5, w_to_bl(ship_x, ship_z, 13.2), p["boat_white"], tile=6.0, rot_z=ship_rot)
    add_box("CruiseShip_Windows", 162.0, 24.4, 6.2, w_to_bl(ship_x, ship_z, 13.8), p["win_dark"], tile=4.0, rot_z=ship_rot)
    add_box("CruiseShip_Decks2", 138.0, 20.5, 6.5, w_to_bl(ship_x + 8.0, ship_z - 4.0, 21.0), p["boat_white"], tile=6.0, rot_z=ship_rot)
    add_cyl("CruiseShip_Funnel", 4.5, 3.4, 11.5, 10, w_to_bl(ship_x + 42.0, ship_z - 20.0, 28.5), p["boat_navy"], rot=(0.0, -0.2, ship_rot))

    # =========================================================================
    # 5. MAHO BEACH, PRINCESS JULIANA AIRPORT (TNCM) & TINTAMARRE ANCHORAGE
    # =========================================================================
    tncm = anchors["runways"]["tncm"]
    build_airport_runway(
        "TNCM",
        float(tncm["w"]["x"]), float(tncm["w"]["z"]), float(tncm["w"]["h"]),
        float(tncm["e"]["x"]), float(tncm["e"]["z"]), float(tncm["e"]["h"]),
        width=45.0, mat_asphalt=p["asphalt"], mat_white=p["white_paint"], mat_red=p["red_beacon"]
    )
    add_box("TNCM_TerminalMain", 165.0, 46.0, 12.0, w_to_bl(-14780.0, -5230.0, 9.0), p["white_wall"], tile=6.0, rot_z=math.radians(8.5), wall_uv=True)
    add_box("TNCM_TerminalGlass", 160.0, 46.4, 5.2, w_to_bl(-14780.0, -5230.0, 9.8), p["win_dark"], tile=4.0, rot_z=math.radians(8.5))
    add_box("TNCM_TerminalRoof", 172.0, 52.0, 1.6, w_to_bl(-14780.0, -5230.0, 15.8), p["teal_roof"], tile=6.0, rot_z=math.radians(8.5))
    add_cyl("TNCM_TowerShaft", 4.8, 4.2, 26.0, 12, w_to_bl(-14560.0, -5255.0, 16.0), p["white_paint"])
    add_cyl("TNCM_TowerCab", 6.2, 5.2, 4.2, 12, w_to_bl(-14560.0, -5255.0, 30.2), p["win_dark"])
    add_cyl("TNCM_TowerRoof", 6.8, 0.8, 2.2, 12, w_to_bl(-14560.0, -5255.0, 33.2), p["teal_roof"])

    # Bobbing Yachts anchored off Tintamarre Baie Blanche
    tm = anchors["pois"]["tintamarre"]
    build_joined_bobbing_yacht("BobbingBoat_Tintamarre_1", float(tm["x"]) - 420.0, float(tm["z"]) + 80.0, -45.0, 15.5, True, p["boat_white"], p["boat_teak"], p["boat_white"], p["boat_mast"])
    build_joined_bobbing_yacht("BobbingBoat_Tintamarre_2", float(tm["x"]) - 360.0, float(tm["z"]) - 60.0, -32.0, 14.0, False, p["boat_navy"], p["boat_teak"], p["boat_white"], p["boat_mast"])

    bpy.context.view_layer.update()
    merge_static_meshes_by_material()

    # Render Marigot / Philipsburg preview
    render_preview(
        PREVIEW_STMARTIN,
        w_to_bl(phx - 240.0, phz + 520.0, 150.0),
        w_to_bl(phx + 40.0, phz - 120.0, 15.0),
        lens=28.0,
    )

    export_glb(OUT_STMARTIN)


if __name__ == "__main__":
    build_static_or_export_twin_otter(True)
    build_stbarth_island()
    build_stmartin_island()
