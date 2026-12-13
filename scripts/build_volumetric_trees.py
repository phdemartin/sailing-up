#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_volumetric_trees.py
Builds three lightweight, organically sculpted 3D trees with mipmap-safe
high-density alpha-tested botanical foliage cards & spherical canopy normals:
  - public/models/spruce_volumetric.glb     (~12.5m Scottish Sitka Spruce)
  - public/models/scots_pine_volumetric.glb (~13.5m Highland Scots Pine)
  - public/models/birch_volumetric.glb      (~10.5m Coastal Silver Birch)
"""
import math
import random
from pathlib import Path
import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "assets" / "raw_polyhaven" / "fir_tree_01" / "textures"
OUT_DIR = ROOT / "public" / "models"


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def bleed_rgb_into_transparent(rgb: np.ndarray, alpha: np.ndarray, passes: int = 8) -> np.ndarray:
    """Propagates foreground RGB values outward into alpha==0 pixels so WebGL mipmaps never bleed black fringes."""
    out_rgb = rgb.copy()
    filled = alpha > 0.5
    for _ in range(passes):
        # 4-neighbor dilation via slice shifts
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
    """Packs dilated RGB + crisp Alpha mask into a Blender image."""
    clean_rgb = bleed_rgb_into_transparent(rgb, alpha, passes=10)
    rgba = np.dstack([clean_rgb, alpha])
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True, float_buffer=False)
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.pack()
    return img


def draw_thick_segments(
    alpha: np.ndarray,
    rgb: np.ndarray,
    p0: np.ndarray,
    p1: np.ndarray,
    r: float,
    col0: np.ndarray,
    col1: np.ndarray,
) -> None:
    """Vectorized batch rasterization of tapered segments into RGB+Alpha buffers."""
    h, w = alpha.shape
    steps = max(14, int(np.max(np.linalg.norm(p1 - p0, axis=-1)) * 1.4) + 2)
    t = np.linspace(0.0, 1.0, steps)[None, :, None]
    pts = p0[:, None, :] * (1.0 - t) + p1[:, None, :] * t
    cols = col0[:, None, :] * (1.0 - t) + col1[:, None, :] * t

    pts_flat = pts.reshape(-1, 2)
    cols_flat = cols.reshape(-1, 3)

    ix = np.rint(pts_flat[:, 0]).astype(np.int32)
    iy = np.rint(pts_flat[:, 1]).astype(np.int32)
    ir = int(math.ceil(r))
    for dy in range(-ir, ir + 1):
        for dx in range(-ir, ir + 1):
            if dx * dx + dy * dy > (r + 0.35) ** 2:
                continue
            px = ix + dx
            py = iy + dy
            valid = (px >= 0) & (px < w) & (py >= 0) & (py < h)
            px = px[valid]
            py = py[valid]
            alpha[py, px] = 1.0
            rgb[py, px] = cols_flat[valid]


def generate_spruce_frond_rgba(size: int = 512) -> bpy.types.Image:
    """Lush ~68% fill Sitka Spruce bough pad: shaded inner needle bed + dense layered feathered shoots."""
    rng = np.random.default_rng(101)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    # Central woody shoot + 12 overlapping lateral branchlets spanning wide frond silhouette
    shoots_p0 = [np.array([size * 0.5, size * 0.03])]
    shoots_p1 = [np.array([size * 0.5, size * 0.96])]
    for side in (-1.0, 1.0):
        for frac, span, reach_y in (
            (0.10, 0.34, 0.24),
            (0.24, 0.42, 0.27),
            (0.38, 0.44, 0.26),
            (0.52, 0.38, 0.24),
            (0.66, 0.30, 0.20),
            (0.80, 0.20, 0.14),
        ):
            y0 = size * frac
            shoots_p0.append(np.array([size * 0.5, y0]))
            shoots_p1.append(np.array([size * (0.5 + side * span), min(size * 0.97, y0 + size * reach_y)]))

    shoots_p0 = np.array(shoots_p0, dtype=np.float32)
    shoots_p1 = np.array(shoots_p1, dtype=np.float32)

    # Pass 1: Dense dark shaded interior needle bed along shoots (prevents mipmap holes!)
    n_core = 2400
    s_idx = rng.integers(0, len(shoots_p0), size=n_core)
    s_t = rng.uniform(0.03, 0.96, size=n_core).astype(np.float32)
    origins = shoots_p0[s_idx] * (1.0 - s_t[:, None]) + shoots_p1[s_idx] * s_t[:, None]
    shoot_dir = shoots_p1[s_idx] - shoots_p0[s_idx]
    shoot_ang = np.arctan2(shoot_dir[:, 1], shoot_dir[:, 0])
    side_sgn = np.where(rng.random(n_core) > 0.5, 1.0, -1.0)
    ang = shoot_ang + side_sgn * rng.uniform(0.22, 1.15, size=n_core) + rng.normal(0.0, 0.14, size=n_core)
    n_len = size * rng.uniform(0.06, 0.125, size=n_core) * (1.0 - 0.25 * s_t)
    tips = origins + np.stack([np.cos(ang), np.sin(ang)], axis=-1) * n_len[:, None]

    shade_c = rng.uniform(0.68, 0.95, size=n_core)[:, None].astype(np.float32)
    draw_thick_segments(
        alpha,
        rgb,
        origins,
        tips,
        2.7,
        np.array([0.07, 0.15, 0.06], dtype=np.float32) * shade_c,
        np.array([0.13, 0.25, 0.10], dtype=np.float32) * shade_c,
    )

    # Woody stem midribs slightly visible at base
    draw_thick_segments(
        alpha,
        rgb,
        shoots_p0,
        shoots_p1,
        2.4,
        np.tile([0.22, 0.14, 0.09], (len(shoots_p0), 1)),
        np.tile([0.17, 0.21, 0.09], (len(shoots_p0), 1)),
    )

    # Pass 2: Brighter sunlit outer feathery Sitka needles
    n_top = 3400
    s_idx2 = rng.integers(0, len(shoots_p0), size=n_top)
    s_t2 = rng.uniform(0.06, 1.0, size=n_top).astype(np.float32)
    origins2 = shoots_p0[s_idx2] * (1.0 - s_t2[:, None]) + shoots_p1[s_idx2] * s_t2[:, None]
    shoot_dir2 = shoots_p1[s_idx2] - shoots_p0[s_idx2]
    shoot_ang2 = np.arctan2(shoot_dir2[:, 1], shoot_dir2[:, 0])
    side_sgn2 = np.where(rng.random(n_top) > 0.5, 1.0, -1.0)
    ang2 = shoot_ang2 + side_sgn2 * rng.uniform(0.28, 1.05, size=n_top) + rng.normal(0.0, 0.12, size=n_top)
    n_len2 = size * rng.uniform(0.052, 0.115, size=n_top) * (1.0 - 0.22 * s_t2)
    tips2 = origins2 + np.stack([np.cos(ang2), np.sin(ang2)], axis=-1) * n_len2[:, None]

    shade_t = (0.78 + 0.34 * s_t2 + rng.uniform(-0.10, 0.12, size=n_top))[:, None].astype(np.float32)
    draw_thick_segments(
        alpha,
        rgb,
        origins2,
        tips2,
        2.1,
        np.array([0.13, 0.25, 0.11], dtype=np.float32) * shade_t,
        np.array([0.27, 0.45, 0.18], dtype=np.float32) * shade_t,
    )

    return make_rgba_image("SpruceFrondRGBA", rgb, alpha)


def generate_pine_frond_rgba(size: int = 512) -> bpy.types.Image:
    """Lush ~68% fill Scots Pine needle cloud pad: rich dark heart + feathered tufted pine needles."""
    rng = np.random.default_rng(202)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    centers = []
    for _ in range(28):
        ang = rng.uniform(0.0, math.tau)
        rad = size * (0.04 + 0.31 * (rng.random() ** 0.65))
        centers.append([size * 0.5 + math.cos(ang) * rad, size * 0.49 + math.sin(ang) * rad])
    centers = np.array(centers, dtype=np.float32)

    # Pass 1: Inner shaded pine-needle tufts (keeps distant mipmaps > 0.60 alpha)
    n_in = 2200
    c_idx = rng.integers(0, len(centers), size=n_in)
    orig1 = centers[c_idx] + rng.normal(0.0, size * 0.032, size=(n_in, 2)).astype(np.float32)
    ang1 = rng.uniform(0.0, math.tau, size=n_in).astype(np.float32)
    len1 = size * rng.uniform(0.08, 0.15, size=n_in).astype(np.float32)
    tips1 = orig1 + np.stack([np.cos(ang1), np.sin(ang1)], axis=-1) * len1[:, None]
    s1 = rng.uniform(0.70, 0.98, size=n_in)[:, None].astype(np.float32)
    draw_thick_segments(
        alpha,
        rgb,
        orig1,
        tips1,
        2.8,
        np.array([0.09, 0.18, 0.08], dtype=np.float32) * s1,
        np.array([0.17, 0.30, 0.13], dtype=np.float32) * s1,
    )

    # Branching woody pine twigs inside cluster
    trunk_p0 = np.tile(np.array([size * 0.5, size * 0.12], dtype=np.float32), (len(centers), 1))
    draw_thick_segments(
        alpha,
        rgb,
        trunk_p0,
        centers,
        2.0,
        np.tile([0.34, 0.20, 0.12], (len(centers), 1)),
        np.tile([0.26, 0.19, 0.11], (len(centers), 1)),
    )

    # Pass 2: Brighter sunlit outer Scots pine needle sprays
    n_out = 2600
    c_idx2 = rng.integers(0, len(centers), size=n_out)
    orig2 = centers[c_idx2] + rng.normal(0.0, size * 0.028, size=(n_out, 2)).astype(np.float32)
    ang2 = rng.uniform(0.0, math.tau, size=n_out).astype(np.float32)
    len2 = size * rng.uniform(0.08, 0.15, size=n_out).astype(np.float32)
    tips2 = orig2 + np.stack([np.cos(ang2), np.sin(ang2)], axis=-1) * len2[:, None]
    s2 = rng.uniform(0.80, 1.18, size=n_out)[:, None].astype(np.float32)
    draw_thick_segments(
        alpha,
        rgb,
        orig2,
        tips2,
        2.0,
        np.array([0.16, 0.28, 0.12], dtype=np.float32) * s2,
        np.array([0.33, 0.49, 0.21], dtype=np.float32) * s2,
    )

    return make_rgba_image("PineFrondRGBA", rgb, alpha)


def generate_birch_leaf_rgba(size: int = 512) -> bpy.types.Image:
    """Lush ~68% fill Coastal Birch leaf spray: dense layered green foliage with crisp feathery edges."""
    rng = np.random.default_rng(303)
    alpha = np.zeros((size, size), dtype=np.float32)
    rgb = np.zeros((size, size, 3), dtype=np.float32)

    twigs_p0 = [np.array([size * 0.5, size * 0.04])]
    twigs_p1 = [np.array([size * 0.5, size * 0.92])]
    for side in (-1.0, 1.0):
        for frac, span, up in ((0.16, 0.34, 0.30), (0.36, 0.40, 0.28), (0.56, 0.32, 0.26), (0.72, 0.22, 0.18)):
            p0 = np.array([size * 0.5, size * frac])
            p1 = np.array([size * (0.5 + side * span), min(size * 0.95, size * (frac + up))])
            twigs_p0.append(p0)
            twigs_p1.append(p1)
    twigs_p0 = np.array(twigs_p0, dtype=np.float32)
    twigs_p1 = np.array(twigs_p1, dtype=np.float32)
    draw_thick_segments(
        alpha,
        rgb,
        twigs_p0,
        twigs_p1,
        1.8,
        np.tile([0.28, 0.22, 0.17], (len(twigs_p0), 1)),
        np.tile([0.24, 0.20, 0.15], (len(twigs_p0), 1)),
    )

    n_leaves = 1050
    t_idx = rng.integers(0, len(twigs_p0), size=n_leaves)
    t_u = rng.uniform(0.06, 1.0, size=n_leaves)
    c_xy = twigs_p0[t_idx] * (1.0 - t_u[:, None]) + twigs_p1[t_idx] * t_u[:, None]
    c_xy += rng.normal(0.0, size * 0.085, size=(n_leaves, 2))

    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    for k in range(n_leaves):
        cx, cy = float(c_xy[k, 0]), float(c_xy[k, 1])
        rx = float(rng.uniform(size * 0.032, size * 0.050))
        ry = rx * float(rng.uniform(1.22, 1.48))
        x0 = max(0, int(cx - ry - 2))
        x1 = min(size, int(cx + ry + 3))
        y0 = max(0, int(cy - ry - 2))
        y1 = min(size, int(cy + ry + 3))
        if x0 >= x1 or y0 >= y1:
            continue
        ang = float(rng.uniform(0.0, math.tau))
        ca, sa = math.cos(ang), math.sin(ang)
        dx = xx[y0:y1, x0:x1] - cx
        dy = yy[y0:y1, x0:x1] - cy
        lx = (dx * ca + dy * sa) / rx
        ly = (-dx * sa + dy * ca) / ry
        taper = np.where(ly > 0, 1.0 - 0.36 * np.clip(ly, 0.0, 1.0), 1.0)
        mask = ((lx / np.maximum(taper, 0.25)) ** 2 + ly * ly) <= 1.0
        # First 45% form darker inner canopy shadow, remaining 55% sunlit top leaves
        is_inner = k < (n_leaves * 0.45)
        shade = float(rng.uniform(0.58, 0.84) if is_inner else rng.uniform(0.88, 1.22))
        l_col = np.array([0.27, 0.46, 0.17], dtype=np.float32) * shade
        grad = 0.88 + 0.20 * np.clip(ly, -0.5, 1.0)
        rgb[y0:y1, x0:x1][mask] = np.clip(l_col[None, :] * grad[mask, None], 0.0, 1.0)
        alpha[y0:y1, x0:x1][mask] = 1.0

    return make_rgba_image("BirchLeafRGBA", rgb, alpha)


def make_tree_bark_mat(name: str, prefix: str, tint: tuple[float, float, float], normal_str: float = 0.85):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    diff_path = TEX_DIR / f"fir_tree_01_{prefix}_diff_1k.jpg"
    nor_path = TEX_DIR / f"fir_tree_01_{prefix}_nor_gl_1k.jpg"
    arm_path = TEX_DIR / f"fir_tree_01_{prefix}_arm_1k.jpg"

    tex_diff = nt.nodes.new("ShaderNodeTexImage")
    img_diff = bpy.data.images.load(str(diff_path), check_existing=True)
    img_diff.colorspace_settings.name = "sRGB"
    tex_diff.image = img_diff

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs[7].default_value = (*tint, 1.0)
    nt.links.new(tex_diff.outputs["Color"], mix.inputs[6])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    if nor_path.exists():
        tex_nor = nt.nodes.new("ShaderNodeTexImage")
        img_nor = bpy.data.images.load(str(nor_path), check_existing=True)
        img_nor.colorspace_settings.name = "Non-Color"
        tex_nor.image = img_nor
        nor_map = nt.nodes.new("ShaderNodeNormalMap")
        nor_map.inputs["Strength"].default_value = normal_str
        nt.links.new(tex_nor.outputs["Color"], nor_map.inputs["Color"])
        nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    if arm_path.exists():
        tex_arm = nt.nodes.new("ShaderNodeTexImage")
        img_arm = bpy.data.images.load(str(arm_path), check_existing=True)
        img_arm.colorspace_settings.name = "Non-Color"
        tex_arm.image = img_arm
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex_arm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.88

    return mat


def make_alpha_foliage_mat(name: str, rgba_img: bpy.types.Image, roughness: float = 0.78):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = roughness
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex = nt.nodes.new("ShaderNodeTexImage")
    rgba_img.colorspace_settings.name = "sRGB"
    tex.image = rgba_img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    if hasattr(mat, "blend_method"):
        mat.blend_method = "CLIP"
    mat.alpha_threshold = 0.32
    return mat


def apply_spherical_box_uv(bm: bmesh.BMesh, tile: float = 1.4) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    inv = 1.0 / tile
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * inv, co.y * inv)
            elif ax >= ay and ax >= az:
                loop[uv_layer].uv = (co.y * inv, co.z * inv)
            else:
                loop[uv_layer].uv = (co.x * inv, co.z * inv)


def build_branch_limb(
    bm: bmesh.BMesh,
    start: Vector,
    end: Vector,
    r0: float,
    r1: float,
    segs: int = 5,
) -> None:
    vec = end - start
    length = vec.length
    if length < 0.01:
        return
    quat = vec.normalized().to_track_quat("Z", "Y")
    mat = Matrix.Translation((start + end) * 0.5) @ quat.to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
        matrix=mat,
    )


def add_curved_frond_card(
    bm: bmesh.BMesh,
    uv_layer,
    origin: Vector,
    width: float,
    length: float,
    yaw: float,
    pitch: float,
    roll: float,
    arch_height: float,
    droop: float,
) -> None:
    """Adds a 3x2 arched & drooping UV-mapped foliage frond card."""
    nx, ny = 2, 3
    rot_m = Euler((pitch, roll, yaw), "XYZ").to_matrix().to_4x4()
    grid = []
    for iy in range(ny + 1):
        v = iy / ny
        row = []
        for ix in range(nx + 1):
            u = ix / nx
            lx = (u - 0.5) * width
            ly = v * length
            lz = arch_height * (1.0 - (2.0 * u - 1.0) ** 2) * (1.0 - 0.3 * v) - droop * (v ** 1.45)
            wp = (rot_m @ Vector((lx, ly, lz))) + origin
            row.append((bm.verts.new(wp), u, v))
        grid.append(row)

    for iy in range(ny):
        for ix in range(nx):
            v00, u00, w00 = grid[iy][ix]
            v10, u10, w10 = grid[iy][ix + 1]
            v11, u11, w11 = grid[iy + 1][ix + 1]
            v01, u01, w01 = grid[iy + 1][ix]
            f = bm.faces.new((v00, v10, v11, v01))
            f.smooth = True
            uvs = ((u00, w00), (u10, w10), (u11, w11), (u01, w01))
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv


def apply_canopy_normals(mesh_obj: bpy.types.Object, canopy_center: Vector) -> None:
    """Smooth spherical normals wrapping sunlight naturally across alpha foliage cards."""
    me = mesh_obj.data
    normals = []
    for v in me.vertices:
        d = v.co - canopy_center
        if d.length > 1e-4:
            d.normalize()
        else:
            d = Vector((0.0, 0.0, 1.0))
        blended = (d * 0.68 + Vector((0.0, 0.0, 0.48))).normalized()
        normals.append(blended)
    me.normals_split_custom_set_from_vertices(normals)


def patch_glb_alpha_mask(glb_path: Path, cutoff: float = 0.32) -> None:
    """Rewrites alphaMode 'BLEND' -> 'MASK' with explicit alphaCutoff in the exported GLB JSON."""
    import json
    import struct

    raw = glb_path.read_bytes()
    magic, version, total_len = struct.unpack("<III", raw[:12])
    json_len, json_type = struct.unpack("<II", raw[12:20])
    gltf = json.loads(raw[20 : 20 + json_len].decode("utf-8"))
    for mat in gltf.get("materials", []):
        if mat.get("alphaMode") == "BLEND":
            mat["alphaMode"] = "MASK"
            mat["alphaCutoff"] = cutoff
    new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad = (-len(new_json)) % 4
    if pad:
        new_json += b" " * pad
    bin_part = raw[20 + json_len :]
    new_total = 12 + 8 + len(new_json) + len(bin_part)
    out = struct.pack("<III", magic, version, new_total) + struct.pack("<II", len(new_json), json_type) + new_json + bin_part
    glb_path.write_bytes(out)


def export_tree_glb(out_path: Path) -> None:
    for img in bpy.data.images:
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(min(512, img.size[0]), min(512, img.size[1]))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_apply=True,
        export_image_format="AUTO",
        export_jpeg_quality=82,
        export_materials="EXPORT",
    )
    patch_glb_alpha_mask(out_path, cutoff=0.32)
    print(f"Exported {out_path.relative_to(ROOT)} ({out_path.stat().st_size // 1024} KB)")


def build_spruce() -> None:
    """12.5m Sitka Spruce: 9 lush tiered bough whorls with sloped + cross-rib fronds visible from all angles."""
    reset_scene()
    mat_bark = make_tree_bark_mat("SpruceBark", "bark", tint=(0.82, 0.75, 0.68), normal_str=0.9)
    frond_img = generate_spruce_frond_rgba(512)
    mat_foliage = make_alpha_foliage_mat("SpruceNeedlesCard", frond_img, roughness=0.78)

    bm_tr = bmesh.new()
    pts = [
        (Vector((0.0, 0.0, 0.0)), 0.32),
        (Vector((0.04, 0.02, 2.5)), 0.24),
        (Vector((-0.03, 0.04, 5.6)), 0.16),
        (Vector((0.02, -0.02, 8.8)), 0.09),
        (Vector((0.0, 0.0, 12.1)), 0.025),
    ]
    for i in range(len(pts) - 1):
        build_branch_limb(bm_tr, pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], segs=6)

    rng = random.Random(101)
    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()

    # Negative X pitch tilts local +Y tip DOWNWARD cleanly when local +Y points outward!
    # Wait: pitch = -0.35 pitches outer tip downward toward water & shows face cleanly from sea level!
    tiers = [
        (1.65, 6, 3.35, 2.35, -0.22, 0.75),
        (2.85, 6, 3.20, 2.25, -0.24, 0.72),
        (4.10, 6, 2.95, 2.10, -0.24, 0.65),
        (5.35, 6, 2.65, 1.90, -0.22, 0.58),
        (6.60, 5, 2.32, 1.70, -0.20, 0.48),
        (7.85, 5, 1.95, 1.48, -0.18, 0.38),
        (9.05, 5, 1.58, 1.25, -0.16, 0.28),
        (10.20, 4, 1.20, 0.98, -0.14, 0.20),
        (11.30, 3, 0.85, 0.75, -0.10, 0.12),
    ]
    for z, count, flen, fwid, pitch, droop in tiers:
        phase = z * 0.92
        for k in range(count):
            ang = phase + (k / count) * math.tau + (rng.random() - 0.5) * 0.24
            yaw = ang - math.pi * 0.5
            origin = Vector((math.cos(ang) * 0.08, math.sin(ang) * 0.08, z + (rng.random() - 0.5) * 0.20))
            if z < 4.5:
                tip = origin + Vector((math.cos(ang) * flen * 0.48, math.sin(ang) * flen * 0.48, -0.30))
                build_branch_limb(bm_tr, origin, tip, 0.050, 0.018, segs=4)
            add_curved_frond_card(bm_fol, uv_layer, origin, fwid, flen, yaw, pitch, (rng.random() - 0.5) * 0.20, 0.28, droop)
            add_curved_frond_card(bm_fol, uv_layer, origin, fwid * 0.88, flen * 0.95, yaw + 0.05, pitch - 0.06, 0.82 if k % 2 == 0 else -0.82, 0.16, droop * 0.9)

    for sp_a in (0.0, 2.1, 4.2):
        add_curved_frond_card(bm_fol, uv_layer, Vector((0, 0, 11.4)), 0.90, 1.45, sp_a, -1.15, 0.0, 0.12, 0.05)

    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    apply_spherical_box_uv(bm_tr, 1.5)
    me_tr = bpy.data.meshes.new("SpruceTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("SpruceTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    me_fol = bpy.data.meshes.new("SpruceFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("SpruceFoliage", me_fol)
    obj_fol.data.materials.append(mat_foliage)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.0, 0.0, 6.2)))

    export_tree_glb(OUT_DIR / "spruce_volumetric.glb")


def build_scots_pine() -> None:
    """13.5m Highland Scots Pine: sinuous reddish trunk, gnarled limbs & dense umbrella foliage clouds."""
    reset_scene()
    mat_bark = make_tree_bark_mat("PineBark", "trunk_a", tint=(1.08, 0.76, 0.54), normal_str=0.9)
    frond_img = generate_pine_frond_rgba(512)
    mat_foliage = make_alpha_foliage_mat("PineNeedlesCard", frond_img, roughness=0.78)

    bm_tr = bmesh.new()
    pts = [
        (Vector((0.0, 0.0, 0.0)), 0.34),
        (Vector((0.18, -0.06, 3.2)), 0.27),
        (Vector((0.36, 0.08, 6.4)), 0.21),
        (Vector((0.16, 0.20, 9.2)), 0.15),
        (Vector((-0.05, 0.10, 11.4)), 0.09),
    ]
    for i in range(len(pts) - 1):
        build_branch_limb(bm_tr, pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], segs=6)

    canopy_centers = [
        Vector((2.15, 1.15, 10.1)),
        Vector((-2.10, 1.45, 10.5)),
        Vector((0.85, -2.25, 9.8)),
        Vector((-1.55, -1.75, 10.9)),
        Vector((0.15, 0.35, 12.1)),
    ]
    fork_origin = pts[2][0]
    for idx, tip in enumerate(canopy_centers):
        root_pt = pts[3][0] if idx > 1 else fork_origin
        build_branch_limb(bm_tr, root_pt, tip, 0.14, 0.055, segs=5)

    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    apply_spherical_box_uv(bm_tr, 1.5)
    me_tr = bpy.data.meshes.new("PineTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("PineTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()
    rng = random.Random(505)
    for tip in canopy_centers:
        for sub in range(9):
            off = Vector(((rng.random() - 0.5) * 1.8, (rng.random() - 0.5) * 1.8, (rng.random() - 0.25) * 1.1))
            yaw = (sub / 9.0) * math.tau + rng.random() * 0.4
            # Mix broad horizontal crown cushions + steeper skirt cards facing sea-level viewer
            pitch = -0.35 - 0.55 * (sub % 3) * 0.5 if sub >= 4 else (rng.random() - 0.5) * 0.45
            roll = (rng.random() - 0.5) * 0.95
            card_off = Euler((0, 0, yaw), "XYZ").to_matrix() @ Vector((0, 0.85, 0))
            add_curved_frond_card(bm_fol, uv_layer, tip + off - card_off, 2.3 + rng.random() * 0.7, 2.2 + rng.random() * 0.7, yaw, pitch, roll, 0.35, 0.26)

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    me_fol = bpy.data.meshes.new("PineFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("PineFoliage", me_fol)
    obj_fol.data.materials.append(mat_foliage)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.1, 0.1, 10.6)))

    export_tree_glb(OUT_DIR / "scots_pine_volumetric.glb")


def build_birch() -> None:
    """10.5m Coastal Silver Birch: forked pale trunk + full multi-angle lush leaf crown."""
    reset_scene()
    mat_bark = make_tree_bark_mat("BirchBark", "trunk_b", tint=(1.32, 1.28, 1.22), normal_str=0.8)
    leaf_img = generate_birch_leaf_rgba(512)
    mat_foliage = make_alpha_foliage_mat("BirchLeavesCard", leaf_img, roughness=0.72)

    bm_tr = bmesh.new()
    main_pts = [
        (Vector((0.0, 0.0, 0.0)), 0.22),
        (Vector((0.08, -0.05, 2.3)), 0.16),
        (Vector((0.16, 0.08, 4.8)), 0.11),
        (Vector((0.05, 0.16, 7.6)), 0.06),
    ]
    for i in range(len(main_pts) - 1):
        build_branch_limb(bm_tr, main_pts[i][0], main_pts[i + 1][0], main_pts[i][1], main_pts[i + 1][1], segs=6)

    boughs = [
        (main_pts[1][0], Vector((-1.45, 0.85, 5.2))),
        (main_pts[1][0], Vector((1.35, -0.95, 5.4))),
        (main_pts[2][0], Vector((-1.50, -1.10, 7.5))),
        (main_pts[2][0], Vector((1.40, 1.15, 7.8))),
        (main_pts[3][0], Vector((-0.65, 0.85, 9.3))),
        (main_pts[3][0], Vector((0.75, -0.55, 9.5))),
    ]
    for s_pt, e_pt in boughs:
        build_branch_limb(bm_tr, s_pt, e_pt, 0.09, 0.032, segs=5)

    bmesh.ops.recalc_face_normals(bm_tr, faces=bm_tr.faces)
    apply_spherical_box_uv(bm_tr, 1.3)
    me_tr = bpy.data.meshes.new("BirchTrunk")
    bm_tr.to_mesh(me_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("BirchTrunk", me_tr)
    obj_tr.data.materials.append(mat_bark)
    bpy.context.collection.objects.link(obj_tr)

    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.verify()
    rng = random.Random(808)
    for _, tip in boughs:
        for sub in range(7):
            off = Vector(((rng.random() - 0.5) * 1.5, (rng.random() - 0.5) * 1.5, (rng.random() - 0.35) * 1.4))
            yaw = (sub / 7.0) * math.tau + rng.random() * 0.45
            pitch = -0.75 + (sub % 3) * 0.55 + (rng.random() - 0.5) * 0.35
            roll = (rng.random() - 0.5) * 1.25
            card_off = Euler((0, 0, yaw), "XYZ").to_matrix() @ Vector((0, 0.9, 0))
            add_curved_frond_card(bm_fol, uv_layer, tip + off - card_off, 2.2 + rng.random() * 0.5, 2.3 + rng.random() * 0.6, yaw, pitch, roll, 0.25, 0.28)
    # Dense center crown across horizontal & near-vertical planes so zero hollow gaps remain
    for sub in range(10):
        yaw = (sub / 10.0) * math.tau + 0.2
        pitch = -0.95 if sub % 2 == 0 else (rng.random() - 0.5) * 0.5
        roll = (rng.random() - 0.5) * 0.9
        center_p = Vector(((rng.random() - 0.5) * 1.1, (rng.random() - 0.5) * 1.1, 6.4 + rng.random() * 2.5))
        card_off = Euler((0, 0, yaw), "XYZ").to_matrix() @ Vector((0, 0.95, 0))
        add_curved_frond_card(bm_fol, uv_layer, center_p - card_off, 2.3, 2.4, yaw, pitch, roll, 0.26, 0.24)

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    me_fol = bpy.data.meshes.new("BirchFoliage")
    bm_fol.to_mesh(me_fol)
    bm_fol.free()
    obj_fol = bpy.data.objects.new("BirchFoliage", me_fol)
    obj_fol.data.materials.append(mat_foliage)
    bpy.context.collection.objects.link(obj_fol)
    apply_canopy_normals(obj_fol, Vector((0.0, 0.0, 6.8)))

    export_tree_glb(OUT_DIR / "birch_volumetric.glb")


def main() -> None:
    old_fir = OUT_DIR / "fir_tree_01.glb"
    if old_fir.exists():
        old_fir.unlink()
        print(f"Removed obsolete {old_fir.relative_to(ROOT)}")
    build_spruce()
    build_scots_pine()
    build_birch()


if __name__ == "__main__":
    main()
