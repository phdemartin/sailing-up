"""
Generates two distinct 1927 Fastnet Race classic yachts in public/models/:
  1. jolie_brise.glb — 1913 Le Havre Pilot Cutter (gloss black hull, buff inner bulwarks,
     dark tarred-oak rails, heavy straight working tiller + tall brass binnacle column,
     narrow cream pilot companionway, steep brass-barred pilot skylight, copper Charley Noble
     galley chimney, canvas-lashed forehatch, heavy black horizontal pilot windlass & tanbark sails)
  2. la_goleta.glb   — 1925 John Alden 2-masted Gaff Schooner (midnight navy hull, pale Alden teak deck,
     two-wire stanchion lifelines, long white-sided trunk coachroof with oval bronze ports,
     pedestal ship's wheel + brass binnacle, upturned dinghy tender on chocks between masts,
     white swan-neck dorades, horizontal anchor windlass & twin-masted schooner rig)

Note: Tally Ho (public/models/tally_ho.glb) is left untouched.
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_tally_ho as th

ROOT_DIR = th.ROOT_DIR
OUT_DIR = os.path.join(ROOT_DIR, "public", "models")

# 5x7 crisp bitmap font covering A-Z, space
GLYPHS = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def make_transom_nameplate(text: str, tex_name: str, bg_rgb=(0.38, 0.14, 0.06)) -> bpy.types.Image:
    nw, nh = 512, 256
    nu = np.linspace(0, 1, nw)[None, :]
    nv = np.linspace(0, 1, nh)[:, None]
    ngrain = 0.040 * np.sin(nu * 32.0 + 2.5 * np.sin(nv * 20.0))
    name_rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    name_rgb[:, :, 0] = np.clip(bg_rgb[0] + ngrain, 0.02, 0.70)
    name_rgb[:, :, 1] = np.clip(bg_rgb[1] + ngrain * 0.5, 0.02, 0.45)
    name_rgb[:, :, 2] = np.clip(bg_rgb[2] + ngrain * 0.25, 0.02, 0.35)

    n_chars = len(text)
    scale_x = 4 if n_chars <= 12 else 3
    scale_y = 6
    total_w = max(1, (n_chars * 6 - 1) * scale_x)
    start_x = max(16, (nw - total_w) // 2)
    start_y = nh - 7 * scale_y - 36
    for ci, ch in enumerate(text.upper()):
        g = GLYPHS.get(ch, GLYPHS[" "])
        for row_i, row in enumerate(g):
            py0 = start_y + (6 - row_i) * scale_y
            for col_i, bit in enumerate(row):
                if bit == "1":
                    px0 = start_x + (ci * 6 + col_i) * scale_x
                    if px0 + scale_x < nw:
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 0] = 0.95
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 1] = 0.81
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 2] = 0.30

    name_rgb[nh - 24 : nh - 19, 24 : nw - 24] = [0.92, 0.78, 0.30]
    return th.make_image_from_array(tex_name, name_rgb)


def make_carvel_hull_texture(
    tex_name: str,
    topsides_rgb: tuple[float, float, float],
    antifoul_rgb: tuple[float, float, float],
    boottop_rgb: tuple[float, float, float],
    cove_rgb: tuple[float, float, float],
) -> bpy.types.Image:
    rng = np.random.default_rng(1927)
    cw, ch = 512, 1024
    cv = np.linspace(0, 1, ch, endpoint=False)[:, None]
    cz = cv * 4.2 - 2.2
    carvel_planks = 56
    cf = (cv * carvel_planks) % 1.0
    c_seam = (cf < 0.042) & (cz >= 0.18)
    c_noise = 0.008 * rng.normal(0, 1, (ch, cw))

    is_antifoul = cz < 0.10
    is_boottop = (cz >= 0.10) & (cz < 0.18)
    is_cove = (cz >= 0.86) & (cz < 0.915)

    tr, tg, tb = topsides_rgb
    ar, ag, ab = antifoul_rgb
    br, bg, bb = boottop_rgb
    cr, cg, cb = cove_rgb

    r = np.where(is_antifoul, ar + c_noise * 0.4, np.where(is_boottop, br, np.where(is_cove, cr, np.where(c_seam, tr * 0.65, tr + c_noise))))
    g = np.where(is_antifoul, ag + c_noise * 0.4, np.where(is_boottop, bg, np.where(is_cove, cg, np.where(c_seam, tg * 0.65, tg + c_noise))))
    b = np.where(is_antifoul, ab + c_noise * 0.4, np.where(is_boottop, bb, np.where(is_cove, cb, np.where(c_seam, tb * 0.65, tb + c_noise))))
    return th.make_image_from_array(tex_name, np.stack([r, g, b], axis=-1))


def make_custom_teak_texture(tex_name: str, base_rgb: tuple[float, float, float], seam_dark=0.06) -> bpy.types.Image:
    rng = np.random.default_rng(1913)
    w, h = 512, 512
    u = np.linspace(0, 1, w, endpoint=False)[None, :]
    v = np.linspace(0, 1, h, endpoint=False)[:, None]
    planks = 18
    pf = (u * planks) % 1.0
    seam = pf < 0.075
    plank_id = np.floor(u * planks)
    plank_var = 0.03 * np.sin(plank_id * 1.9 + 0.5)
    grain = 0.020 * np.sin(v * 30.0 + u * 5.0 + plank_id * 1.3) + 0.012 * rng.normal(0, 1, (h, w))
    r = np.where(seam, seam_dark, np.clip(base_rgb[0] + plank_var + grain, 0.04, 0.95))
    g = np.where(seam, seam_dark * 0.9, np.clip(base_rgb[1] + plank_var * 0.8 + grain * 0.85, 0.04, 0.95))
    b = np.where(seam, seam_dark * 0.8, np.clip(base_rgb[2] + plank_var * 0.5 + grain * 0.70, 0.04, 0.95))
    return th.make_image_from_array(tex_name, np.stack([r, g, b], axis=-1))


def create_livery_materials(
    name_text: str,
    topsides_rgb: tuple[float, float, float],
    antifoul_rgb: tuple[float, float, float],
    boottop_rgb: tuple[float, float, float],
    cove_rgb: tuple[float, float, float],
    teak_rgb: tuple[float, float, float],
    furled_sail_rgb: tuple[float, float, float],
    inner_bulwark_rgb: tuple[float, float, float],
    trim_wood_rgb: tuple[float, float, float] = (0.36, 0.13, 0.05),
):
    tex = th.generate_textures()
    tex["carvel"] = make_carvel_hull_texture(
        f"Carvel_{name_text}",
        topsides_rgb=topsides_rgb,
        antifoul_rgb=antifoul_rgb,
        boottop_rgb=boottop_rgb,
        cove_rgb=cove_rgb,
    )
    tex["teak_custom"] = make_custom_teak_texture(f"Teak_{name_text}", teak_rgb)
    tex["nameplate"] = make_transom_nameplate(name_text, f"Name_{name_text}", bg_rgb=trim_wood_rgb)

    mats = th.create_materials(tex)
    mats["hull_white"] = th.make_mat(
        "HullCarvel", (*topsides_rgb, 1.0), roughness=0.25, coat=0.35, coat_roughness=0.12, image=tex["carvel"]
    )
    mats["antifouling"] = th.make_mat("Antifouling", (*antifoul_rgb, 1.0), roughness=0.52)
    mats["boot_black"] = th.make_mat("BootStripe", (*boottop_rgb, 1.0), roughness=0.34)
    mats["teak"] = th.make_mat("TeakDeckCustom", (*teak_rgb, 1.0), roughness=0.68, image=tex["teak_custom"])
    mats["mahogany"] = th.make_mat(
        "TrimWood", (*trim_wood_rgb, 1.0), roughness=0.36, coat=0.16, coat_roughness=0.18, image=tex["mahogany"]
    )
    mats["transom_name"] = th.make_mat(
        "TransomName", (*trim_wood_rgb, 1.0), roughness=0.30, coat=0.28, coat_roughness=0.16, image=tex["nameplate"]
    )
    mats["furled_sail"] = th.make_mat("FurledCanvas", (*furled_sail_rgb, 1.0), roughness=0.88)
    mats["inner_bulwark"] = th.make_mat("InnerBulwark", (*inner_bulwark_rgb, 1.0), roughness=0.45)
    mats["coachroof_canvas"] = th.make_mat("CoachroofCanvas", (0.87, 0.83, 0.72, 1.0), roughness=0.78)
    mats["copper"] = th.make_mat("CharleyCopper", (0.68, 0.34, 0.16, 1.0), roughness=0.32, metallic=0.86)
    mats["crimson_vent"] = th.make_mat("VentRed", (0.58, 0.08, 0.07, 1.0), roughness=0.45)
    mats["tanbark_canvas"] = th.make_mat("TanbarkHatchCanvas", (0.52, 0.25, 0.13, 1.0), roughness=0.86)
    mats["stainless"] = th.make_mat("StainlessWire", (0.72, 0.75, 0.78, 1.0), roughness=0.24, metallic=0.92)
    mats["lifebuoy_band"] = th.make_mat("LifebuoyBand", (0.68, 0.11, 0.09, 1.0), roughness=0.65)
    return mats


def remove_objects_matching(prefixes: tuple[str, ...]):
    for obj in list(bpy.data.objects):
        if obj.name.startswith(prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)


def add_bar(name, p0, p1, r0, r1, mat, segments=12, parent=None, smooth=True):
    obj = th.make_spar(name, p0, p1, r0, r1, mat, segments=segments)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    if parent is not None:
        obj.parent = parent
    return obj


def add_box(name, loc, scale, mat, rot=(0, 0, 0), parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    me = o.data
    bm_b = bmesh.new()
    bm_b.from_mesh(me)
    uv_b = bm_b.loops.layers.uv.verify()
    for f in bm_b.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_b].uv = (v.x * 0.55 + 0.5, v.y * 0.35 + 0.5)
            elif ax >= ay:
                loop[uv_b].uv = (v.y * 0.45 + 0.5, v.z * 0.55 + 0.5)
            else:
                loop[uv_b].uv = (v.x * 0.55 + 0.5, v.z * 0.55 + 0.5)
    bm_b.to_mesh(me)
    bm_b.free()
    o.data.materials.append(mat)
    if parent is not None:
        o.parent = parent
    o.location = loc
    o.rotation_euler = rot
    return o


def add_horizontal_windlass(y_pos: float, z_deck: float, mats):
    """Heavy dark-iron & bronze horizontal anchor windlass with samson post (classic working schooner/pilot cutter)."""
    # Twin oak/mahogany windlass cheeks + heavy timber samson post
    for side in (-1, 1):
        add_box(f"WindlassCheck_{side}", (side * 0.36, y_pos, z_deck + 0.24), (0.09, 0.28, 0.46), mats["mahogany"])
    add_box("SamsonPost", (0.0, y_pos + 0.36, z_deck + 0.36), (0.16, 0.16, 0.72), mats["mahogany"])
    add_box("SamsonPostCap", (0.0, y_pos + 0.36, z_deck + 0.74), (0.19, 0.19, 0.045), mats["brass"])
    add_bar("SamsonNormandPin", (-0.18, y_pos + 0.36, z_deck + 0.58), (0.18, y_pos + 0.36, z_deck + 0.58), 0.022, 0.022, mats["iron"], segments=10)
    # Main horizontal iron axle, chain gypsy wheels & warping drums
    add_bar("WindlassAxle", (-0.64, y_pos, z_deck + 0.34), (0.64, y_pos, z_deck + 0.34), 0.048, 0.048, mats["iron"], segments=14)
    for side in (-1, 1):
        add_bar(
            f"WindlassDrum_{side}",
            (side * 0.44, y_pos, z_deck + 0.34),
            (side * 0.62, y_pos, z_deck + 0.34),
            0.135, 0.105, mats["bronze_dark"], segments=20,
        )
        add_bar(
            f"WindlassGypsy_{side}",
            (side * 0.14, y_pos, z_deck + 0.34),
            (side * 0.28, y_pos, z_deck + 0.34),
            0.165, 0.165, mats["iron"], segments=18,
        )
    # Ratchet wheel & pawl center gear
    add_bar("WindlassRatchet", (-0.06, y_pos, z_deck + 0.34), (0.06, y_pos, z_deck + 0.34), 0.185, 0.185, mats["brass"], segments=24)
    # Pump-handle rocking beam (authentic hand-lever windlass)
    add_bar("WindlassLeverShaft", (0.0, y_pos + 0.18, z_deck + 0.68), (0.0, y_pos + 0.18, z_deck + 0.38), 0.026, 0.026, mats["iron"], segments=10)
    add_bar("WindlassCrossBar", (-0.52, y_pos + 0.18, z_deck + 0.68), (0.52, y_pos + 0.18, z_deck + 0.68), 0.022, 0.022, mats["spruce"], segments=10)


def add_cowl_vent(name: str, loc: tuple[float, float, float], facing_y: float, mats, scale=1.0):
    x, y, z = loc
    add_box(f"{name}_Box", (x, y, z + 0.09 * scale), (0.24 * scale, 0.34 * scale, 0.18 * scale), mats["white_paint"])
    add_box(f"{name}_Trim", (x, y, z + 0.185 * scale), (0.26 * scale, 0.36 * scale, 0.025 * scale), mats["mahogany"])
    add_bar(f"{name}_Neck", (x, y, z + 0.18 * scale), (x, y, z + 0.44 * scale), 0.078 * scale, 0.078 * scale, mats["white_paint"], segments=18)
    add_bar(
        f"{name}_Scoop",
        (x, y, z + 0.44 * scale),
        (x, y + facing_y * 0.20 * scale, z + 0.48 * scale),
        0.080 * scale, 0.138 * scale, mats["white_paint"], segments=20,
    )
    add_bar(
        f"{name}_Throat",
        (x, y + facing_y * 0.10 * scale, z + 0.46 * scale),
        (x, y + facing_y * 0.195 * scale, z + 0.478 * scale),
        0.072 * scale, 0.118 * scale, mats["crimson_vent"], segments=18,
    )


def add_lifebuoy(
    name: str,
    loc: tuple[float, float, float],
    rot: tuple[float, float, float],
    mats,
    radius: float = 0.20,
    tube: float = 0.042,
):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=28, minor_segments=12, major_radius=radius, minor_radius=tube, location=loc, rotation=rot
    )
    ring = bpy.context.active_object
    ring.name = name
    for p in ring.data.polygons:
        p.use_smooth = True
    ring.data.materials.append(mats["white_paint"])
    for bi in range(4):
        ang = bi * (math.pi * 0.5)
        bpy.ops.mesh.primitive_torus_add(
            major_segments=16,
            minor_segments=8,
            major_radius=tube * 1.04,
            minor_radius=0.011,
            location=(math.cos(ang) * radius, math.sin(ang) * radius, 0.0),
            rotation=(math.pi * 0.5, 0.0, ang),
        )
        band = bpy.context.active_object
        band.name = f"{name}_Band_{bi}"
        for p in band.data.polygons:
            p.use_smooth = True
        band.data.materials.append(mats["lifebuoy_band"])
        band.parent = ring


def add_sculpted_winch(
    winch_name: str,
    loc: tuple[float, float, float],
    mats,
    scale: float = 1.0,
    add_outboard_knee: bool = False,
):
    """Builds a smooth-shaded revolved classic bronze hourglass winch with coiled hemp rope turns."""
    w_root = bpy.data.objects.new(winch_name, None)
    w_root.location = loc
    bpy.context.collection.objects.link(w_root)

    # Integrated mahogany mounting plinth flush atop the coaming
    plinth = add_box(
        winch_name + "_Plinth",
        (0.0, 0.0, -0.025 * scale),
        (0.22 * scale, 0.24 * scale, 0.055 * scale),
        mats["mahogany"],
        parent=w_root,
    )
    if add_outboard_knee:
        knee_x = (0.04 if loc[0] >= 0 else -0.04) * scale
        add_box(
            winch_name + "_Knee",
            (-knee_x * 0.5, 0.0, -0.078 * scale),
            (0.14 * scale, 0.20 * scale, 0.06 * scale),
            mats["mahogany"],
            parent=w_root,
        )

    # Spinning bronze hourglass drum pivot (matches JS winch animation name *_Drum!)
    drum_pivot = bpy.data.objects.new(winch_name + "_Drum", None)
    drum_pivot.location = (0.0, 0.0, 0.0)
    drum_pivot.parent = w_root
    bpy.context.collection.objects.link(drum_pivot)

    segs = 32
    bm_w = bmesh.new()
    profile = [
        (0.0, 0.002),
        (0.102, 0.002),
        (0.100, 0.016),
        (0.072, 0.038),
        (0.066, 0.056),
        (0.062, 0.082),
        (0.066, 0.108),
        (0.074, 0.125),
        (0.086, 0.140),
        (0.082, 0.155),
        (0.0, 0.155),
    ]
    bot_v = bm_w.verts.new((0.0, 0.0, profile[0][1] * scale))
    top_v = bm_w.verts.new((0.0, 0.0, profile[-1][1] * scale))
    rings = []
    for r, z in profile[1:-1]:
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm_w.verts.new((r * scale * math.cos(a), r * scale * math.sin(a), z * scale)))
        rings.append(ring)

    for s in range(segs):
        sn = (s + 1) % segs
        f = bm_w.faces.new((bot_v, rings[0][sn], rings[0][s]))
        f.smooth = False
    for ri in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm_w.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
            f.smooth = True
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm_w.faces.new((top_v, rings[-1][s], rings[-1][sn]))
        f.smooth = False

    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
    me_w = bpy.data.meshes.new(winch_name + "_DrumMesh")
    bm_w.to_mesh(me_w)
    bm_w.free()
    drum_body = bpy.data.objects.new(winch_name + "_DrumBody", me_w)
    drum_body.data.materials.append(mats["brass"])
    drum_body.parent = drum_pivot
    bpy.context.collection.objects.link(drum_body)

    cap = add_bar(
        winch_name + "_Cap",
        (0.0, 0.0, 0.156 * scale),
        (0.0, 0.0, 0.168 * scale),
        0.044 * scale,
        0.042 * scale,
        mats["iron"],
        segments=24,
        parent=drum_pivot,
    )

    # 4 smooth-shaded coiled hemp rope turns wrapped around the waist
    for ri in range(4):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=28,
            minor_segments=12,
            major_radius=0.072 * scale,
            minor_radius=0.011 * scale,
            location=(0.0, 0.0, (0.052 + ri * 0.019) * scale),
        )
        turn = bpy.context.active_object
        turn.name = f"{winch_name}_Rope_{ri}"
        for p in turn.data.polygons:
            p.use_smooth = True
        turn.data.materials.append(mats["rope"])
        turn.parent = drum_pivot

    return w_root


def add_skylight_gables(
    prefix: str,
    y_center: float,
    length: float,
    half_w: float,
    z_base: float,
    z_ridge: float,
    mat,
    thickness: float = 0.052,
):
    """Builds watertight triangular gable ends + central ridge beam under a pitched butterfly skylight."""
    ht = thickness * 0.5
    for end_tag, end_y in (("Aft", y_center - length * 0.5), ("Fwd", y_center + length * 0.5)):
        bm_g = bmesh.new()
        tri_a = [
            (-half_w, end_y - ht, z_base),
            (half_w, end_y - ht, z_base),
            (0.0, end_y - ht, z_ridge),
        ]
        tri_b = [(x, end_y + ht, z) for (x, _, z) in tri_a]
        va = [bm_g.verts.new(p) for p in tri_a]
        vb = [bm_g.verts.new(p) for p in tri_b]
        bm_g.faces.new(va)
        bm_g.faces.new(list(reversed(vb)))
        for k in range(3):
            kn = (k + 1) % 3
            bm_g.faces.new((va[k], va[kn], vb[kn], vb[k]))
        bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
        me_g = bpy.data.meshes.new(f"{prefix}_{end_tag}_Mesh")
        bm_g.to_mesh(me_g)
        bm_g.free()
        o_g = bpy.data.objects.new(f"{prefix}_{end_tag}", me_g)
        o_g.data.materials.append(mat)
        bpy.context.collection.objects.link(o_g)
    # Central mahogany ridge hinge beam connecting front & aft triangular gables
    add_box(f"{prefix}_Ridge", (0.0, y_center, z_ridge - 0.012), (0.068, length + thickness, 0.044), mat)


# ==============================================================================
# 1. JOLIE BRISE (1913 Le Havre Pilot Cutter)
# ==============================================================================
def customize_jolie_brise_deck_and_tiller(mats):
    # Strip Tally Ho's signature yacht furniture so Jolie Brise feels like an authentic working pilot cutter
    remove_objects_matching((
        "CompanionWingBox_", "CompanionWingTop_", "Porthole",
        "CompanionWallOuter_", "CompanionWallInner_", "CompanionJamb_",
        "CompanionTrack_", "CabinGrab_", "CompanionFwd",
        "CabinDeckheadFwd", "CabinSideDeckhead_", "CabinDeckBeam_",
        "Skylight",
        "Forehatch",
        "Dorade",
        "Capstan", "BowspritBitt", "ChainStopper", "ForedeckCapPrism", "ForedeckChain_",
        "KingPlank_", "DeckPrism", "BulwarkCleat_", "Stanchion_", "InnerBulwark_", "Caprail_",
        "TillerSeg_", "TillerCollar", "HelmHandGroup", "Hand",
    ))

    # 1. Working-boat cream/buff inner bulwarks & raised dark tarred-oak caprails (+8 cm deeper bulwark!)
    for side in (-1, 1):
        bm_cr = bmesh.new()
        cr_rings = []
        bm_ib = bmesh.new()
        ib_rings = []
        for y in np.linspace(-7.20, 7.38, 42):
            hb = th.hull_half_beam(float(y))
            sz = th.hull_sheer_z(float(y)) + 0.295
            x_c = side * hb * 0.995
            pts = [
                (x_c - 0.080, float(y), sz - 0.032),
                (x_c + 0.080, float(y), sz - 0.032),
                (x_c + 0.080, float(y), sz + 0.038),
                (x_c - 0.080, float(y), sz + 0.038),
            ]
            cr_rings.append([bm_cr.verts.new(p) for p in pts])
            x_in = side * (hb * 0.955 - 0.01)
            sz_bot = th.hull_sheer_z(float(y)) - 0.01
            sz_top = sz - 0.030
            ib_rings.append([bm_ib.verts.new((x_in, float(y), sz_bot)), bm_ib.verts.new((x_in, float(y), sz_top))])

        for i in range(len(cr_rings) - 1):
            for j in range(4):
                jn = (j + 1) % 4
                bm_cr.faces.new((cr_rings[i][j], cr_rings[i + 1][j], cr_rings[i + 1][jn], cr_rings[i][jn]))
            if side > 0:
                bm_ib.faces.new((ib_rings[i][0], ib_rings[i][1], ib_rings[i + 1][1], ib_rings[i + 1][0]))
            else:
                bm_ib.faces.new((ib_rings[i][0], ib_rings[i + 1][0], ib_rings[i + 1][1], ib_rings[i][1]))

        m_cr = bpy.data.meshes.new(f"PilotCaprail_{side}")
        bm_cr.to_mesh(m_cr)
        bm_cr.free()
        o_cr = bpy.data.objects.new(f"PilotCaprail_{side}", m_cr)
        o_cr.data.materials.append(mats["mahogany"])
        bpy.context.collection.objects.link(o_cr)

        m_ib = bpy.data.meshes.new(f"PilotInnerBulwark_{side}")
        bm_ib.to_mesh(m_ib)
        bm_ib.free()
        o_ib = bpy.data.objects.new(f"PilotInnerBulwark_{side}", m_ib)
        o_ib.data.materials.append(mats["inner_bulwark"])
        bpy.context.collection.objects.link(o_ib)

        for idx_st, st_y in enumerate(np.linspace(-6.10, 6.20, 14)):
            hb_s = th.hull_half_beam(float(st_y)) * 0.94
            sz_s = th.hull_sheer_z(float(st_y)) + 0.135
            add_box(f"PilotTimberhead_{side}_{idx_st}", (side * hb_s, float(st_y), sz_s), (0.065, 0.075, 0.27), mats["inner_bulwark"])

        # Compact red-banded lifebuoy hung cleanly on the inner bulwark caprail strictly above the teak deck
        y_lb = -4.75
        hb_lb = th.hull_half_beam(y_lb)
        sz_lb = th.hull_sheer_z(y_lb)
        add_lifebuoy(
            f"PilotLifebuoy_{side}",
            (side * (hb_lb * 0.955 - 0.056), y_lb, sz_lb + 0.285),
            (0.0, math.pi * 0.48 * side, 0.0),
            mats,
        )
        add_box(
            f"PilotLifebuoyHook_{side}",
            (side * (hb_lb * 0.965), y_lb, sz_lb + 0.34),
            (0.075, 0.032, 0.032),
            mats["brass"],
        )

    # 2. Compact Narrow Cream-Panelled Pilot Companionway (no side wing boxes, wider clear working side decks!)
    for side in (-1, 1):
        add_box(f"PilotCompSide_{side}", (side * 0.54, -3.11, 1.38), (0.075, 1.24, 0.56), mats["inner_bulwark"])
        add_box(f"PilotCompCorner_{side}", (side * 0.54, -2.51, 1.38), (0.09, 0.08, 0.58), mats["mahogany"])
        add_box(f"PilotCompCornerAft_{side}", (side * 0.54, -3.71, 1.38), (0.09, 0.08, 0.58), mats["mahogany"])
        # Return coaming closing the gap between the wider cockpit side coaming (±0.90) and the narrow pilot cabin (±0.54)
        add_box(f"PilotCoamingReturn_{side}", (side * 0.72, -3.72, 1.15), (0.40, 0.08, 0.42), mats["mahogany"])
        add_box(f"PilotCompTrack_{side}", (side * 0.495, -3.02, 1.67), (0.075, 1.40, 0.050), mats["mahogany"])
        add_bar(f"PilotCompGrab_{side}", (side * 0.59, -3.60, 1.68), (side * 0.59, -2.58, 1.68), 0.017, 0.017, mats["brass"], segments=8)
    add_box("PilotCompFwdWall", (0.0, -2.50, 1.38), (1.12, 0.075, 0.56), mats["inner_bulwark"])
    add_box("PilotCompFwdFrame", (0.0, -2.47, 1.65), (1.16, 0.085, 0.06), mats["mahogany"])

    # 3. Steep-Pitched Cream & Oiled-Teak Brass-Barred Le Havre Pilot Skylight (animated wings preserved!)
    sky_yc = -0.92
    sky_len = 1.48
    sky_half_w = 0.46
    for side in (-1, 1):
        add_box(f"PilotSkyCoam_{side}", (side * sky_half_w, sky_yc, 1.25), (0.065, sky_len, 0.30), mats["inner_bulwark"])
        add_box(f"PilotSkySill_{side}", (side * sky_half_w, sky_yc, 1.39), (0.080, sky_len + 0.04, 0.04), mats["mahogany"])
    slope_p = 0.48
    ridge_dz = math.tan(slope_p) * sky_half_w
    for end_n, end_y in (("Aft", sky_yc - sky_len * 0.5), ("Fwd", sky_yc + sky_len * 0.5)):
        bm_g = bmesh.new()
        g_pts = [
            (-sky_half_w - 0.02, end_y - 0.03, 1.10),
            (sky_half_w + 0.02, end_y - 0.03, 1.10),
            (sky_half_w + 0.02, end_y - 0.03, 1.40),
            (0.0, end_y - 0.03, 1.40 + ridge_dz),
            (-sky_half_w - 0.02, end_y - 0.03, 1.40),
        ]
        f_pts = [(x, end_y + 0.03, z) for (x, _, z) in g_pts]
        bv = [bm_g.verts.new(p) for p in g_pts]
        fv = [bm_g.verts.new(p) for p in f_pts]
        bm_g.faces.new(bv)
        bm_g.faces.new(list(reversed(fv)))
        for j in range(5):
            jn = (j + 1) % 5
            bm_g.faces.new((bv[j], fv[j], fv[jn], bv[jn]))
        bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
        m_g = bpy.data.meshes.new(f"PilotSkyGable_{end_n}")
        bm_g.to_mesh(m_g)
        bm_g.free()
        o_g = bpy.data.objects.new(f"PilotSkyGable_{end_n}", m_g)
        o_g.data.materials.append(mats["inner_bulwark"])
        bpy.context.collection.objects.link(o_g)

    add_box("PilotSkyRidge", (0.0, sky_yc, 1.40 + ridge_dz + 0.014), (0.095, sky_len + 0.06, 0.055), mats["mahogany"])
    add_box("PilotSkyDarkVoid", (0.0, sky_yc, 1.07), (0.84, sky_len - 0.14, 0.08), mats["dark_cabin"])

    # Animated Pilot Skylight Wings with dense vertical polished-brass storm bars
    wing_w = sky_half_w / math.cos(slope_p) + 0.04
    for wing_side, sgn in (("Port", -1.0), ("Stbd", 1.0)):
        wp = bpy.data.objects.new(f"SkylightWing{wing_side}", None)
        wp.location = (sgn * 0.042, sky_yc, 1.40 + ridge_dz + 0.012)
        bpy.context.collection.objects.link(wp)
        cx = sgn * (wing_w * 0.5) * math.cos(slope_p)
        cz = -(wing_w * 0.5) * math.sin(slope_p)
        tilt = sgn * slope_p
        add_box(f"PilotWingFrame_{wing_side}", (cx, 0.0, cz), (wing_w, sky_len + 0.04, 0.036), mats["mahogany"], rot=(0.0, tilt, 0.0), parent=wp)
        add_box(f"PilotWingGlass_{wing_side}", (cx, 0.0, cz + 0.008), (wing_w * 0.72, sky_len - 0.16, 0.018), mats["glass"], rot=(0.0, tilt, 0.0), parent=wp)
        for bi in range(6):
            by_off = -sky_len * 0.36 + bi * (sky_len * 0.72 / 5.0)
            p_top = (sgn * 0.07 * math.cos(slope_p), by_off, -0.07 * math.sin(slope_p) + 0.025)
            p_bot = (sgn * (wing_w - 0.07) * math.cos(slope_p), by_off, -(wing_w - 0.07) * math.sin(slope_p) + 0.025)
            add_bar(f"PilotBrassBar_{wing_side}_{bi}", p_top, p_bot, 0.009, 0.009, mats["brass"], segments=8, parent=wp)

    # 4. Iconic "Charley Noble" Copper Galley Stove Chimney + Twin Cowl Vents + Canvas Forehatch
    add_bar("CharleyNobleCollar", (-0.78, 1.15, 1.06), (-0.78, 1.15, 1.18), 0.105, 0.095, mats["brass"], segments=16)
    add_bar("CharleyNobleFlue", (-0.78, 1.15, 1.16), (-0.78, 1.15, 1.88), 0.068, 0.065, mats["copper"], segments=18)
    add_bar("CharleyNobleCapTop", (-0.78, 1.15, 1.88), (-0.78, 1.15, 1.98), 0.135, 0.135, mats["copper"], segments=18)
    add_bar("CharleyNobleTBar", (-0.93, 1.15, 1.91), (-0.63, 1.15, 1.91), 0.048, 0.048, mats["copper"], segments=14)

    add_cowl_vent("PilotVentPort", (-0.98, 0.40, 1.10), -1.0, mats, scale=0.95)
    add_cowl_vent("PilotVentStbd", (0.98, 0.40, 1.10), -1.0, mats, scale=0.95)

    # Canvas-lashed Working Sail/Cargo Forehatch (y = +3.35 .. +4.25)
    add_box("PilotForehatchCoam", (0.0, 3.80, 1.44), (0.92, 0.94, 0.24), mats["mahogany"])
    add_box("PilotForehatchCover", (0.0, 3.80, 1.59), (0.98, 1.00, 0.09), mats["tanbark_canvas"])
    for bx in (-0.30, 0.0, 0.30):
        add_box(f"PilotForehatchBatten_{bx:.2f}", (bx, 3.80, 1.645), (0.045, 0.96, 0.025), mats["mahogany"])

    # Heavy Black Cast-Iron Pilot Windlass & Timber Sampson Post
    add_horizontal_windlass(4.92, 1.48, mats)

    # 5. Tall Brass & Teak Cockpit Binnacle Column at Forward Cockpit (y = -4.18) with closed brass dome
    add_bar("PilotBinnacleBase", (0.0, -4.18, 0.66), (0.0, -4.18, 0.78), 0.18, 0.14, mats["brass"], segments=20)
    add_bar("PilotBinnaclePillar", (0.0, -4.18, 0.78), (0.0, -4.18, 1.42), 0.105, 0.118, mats["mahogany"], segments=20)
    add_bar("PilotBinnacleBowl", (0.0, -4.18, 1.42), (0.0, -4.18, 1.56), 0.145, 0.145, mats["brass"], segments=22)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=12, radius=0.145, location=(0.0, -4.18, 1.56))
    hood = bpy.context.active_object
    hood.name = "PilotBinnacleHood"
    for p in hood.data.polygons:
        p.use_smooth = True
    hood.data.materials.append(mats["brass"])
    for s_lamp in (-1, 1):
        add_bar(f"PilotBinnacleLamp_{s_lamp}", (s_lamp * 0.165, -4.18, 1.49), (s_lamp * 0.165, -4.18, 1.58), 0.032, 0.024, mats["brass"], segments=12)

    # 6. Massive Straight Ash/Oak Pilot Tiller + Iron Yoke parented cleanly to RudderAssembly
    rudder_piv = bpy.data.objects.get("RudderAssembly")
    if rudder_piv is not None:
        m_inv = rudder_piv.matrix_world.inverted()

        def w2r(pt):
            return tuple(m_inv @ Vector(pt))

        p_root = w2r((0.0, -7.24, 1.48))
        p_end = w2r((0.0, -4.82, 1.56))
        t_bar = add_bar("PilotStraightTiller", p_root, p_end, 0.062, 0.036, mats["spruce"], segments=14, parent=rudder_piv)
        t_yoke = add_bar("PilotTillerYoke", w2r((0.0, -7.28, 1.47)), w2r((0.0, -7.05, 1.49)), 0.082, 0.075, mats["iron"], segments=12, parent=rudder_piv)
        t_tip = add_bar("PilotTillerTip", w2r((0.0, -4.92, 1.56)), p_end, 0.042, 0.042, mats["brass"], segments=12, parent=rudder_piv)

        # Helmsman hand cleanly aligned onto straight pilot tiller
        helm_hand = bpy.data.objects.new("HelmHandGroup", None)
        helm_hand.location = w2r((0.0, -5.05, 1.55))
        helm_hand.rotation_euler = (-th.STERN_RAKE, 0.0, 0.0)
        helm_hand.parent = rudder_piv
        bpy.context.collection.objects.link(helm_hand)
        for p_idx, (nm, loc, sc, rot, mt) in enumerate((
            ("HandWrist", (0.095, -0.025, 0.018), (0.048, 0.036, 0.026), (0.1, -0.25, -0.45), mats["glove_leather"]),
            ("HandPalm", (0.024, 0.004, 0.026), (0.044, 0.046, 0.026), (0.0, 0.35, -0.18), mats["glove_leather"]),
            ("HandKnuckles", (-0.015, 0.005, 0.034), (0.024, 0.046, 0.020), (0.0, 0.15, 0.0), mats["glove_leather"]),
            ("HandThumb", (0.028, 0.035, 0.030), (0.015, 0.026, 0.013), (0.2, 0.0, 0.45), mats["skin"]),
        )):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1.0, location=loc, rotation=rot)
            o = bpy.context.active_object
            o.name = f"Pilot{nm}_{p_idx}"
            o.scale = sc
            o.data.materials.append(mt)
            o.parent = helm_hand
        for fi in range(4):
            fy = -0.028 + fi * 0.021
            for part_n, lx, lz, rx in (("Top", -0.032, 0.016, -0.35), ("Tip", -0.024, -0.016, 0.55)):
                bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=1.0, location=(lx, fy, lz), rotation=(0.0, rx, 0.0))
                o = bpy.context.active_object
                o.name = f"PilotFinger{part_n}_{fi}"
                o.scale = (0.016, 0.011, 0.020)
                o.data.materials.append(mats["skin"])
                o.parent = helm_hand


def build_jolie_brise():
    th.clear_scene()
    mats = create_livery_materials(
        name_text="JOLIE BRISE",
        topsides_rgb=(0.045, 0.050, 0.060),
        antifoul_rgb=(0.44, 0.085, 0.075),
        boottop_rgb=(0.90, 0.90, 0.87),
        cove_rgb=(0.86, 0.67, 0.24),
        teak_rgb=(0.45, 0.34, 0.23),        # Darker oiled working oak/teak deck
        furled_sail_rgb=(0.68, 0.34, 0.19), # Iconic Jolie Brise tanbark canvas
        inner_bulwark_rgb=(0.85, 0.78, 0.64),
        trim_wood_rgb=(0.14, 0.09, 0.06),   # Dark tarred working oak rails & framing
    )
    th.build_hull(mats)
    th.build_deck_and_cockpit(mats)
    th.build_rig_and_spurs(mats)
    th.build_articulated_parts(mats)
    customize_jolie_brise_deck_and_tiller(mats)

    out_path = os.path.join(OUT_DIR, "jolie_brise.glb")
    blend_dir = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets"))
    os.makedirs(blend_dir, exist_ok=True)
    for img in bpy.data.images:
        if not img.packed_file:
            try:
                img.pack()
            except Exception:
                pass
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    blend_path = os.path.join(blend_dir, "jolie_brise.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print("Saved Jolie Brise BLEND to:", blend_path)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_lights=False,
        export_cameras=False,
    )
    print("Exported Jolie Brise GLB to:", out_path)


# ==============================================================================
# 2. LA GOLETA (1925 John Alden 2-Masted Gaff Schooner)
# ==============================================================================
def build_schooner_deck_and_rig(mats):
    # Remove Tally Ho's cutter deck furniture & tiller so La Goleta becomes an authentic Alden schooner
    remove_objects_matching((
        "MastPartner", "PinRail", "FurledMainsail",
        "CompanionWingBox_", "CompanionWingTop_", "Porthole",
        "CompanionWallOuter_", "CompanionWallInner_", "CompanionJamb_",
        "CompanionTrack_", "CabinGrab_", "CompanionFwd",
        "CabinDeckheadFwd", "CabinSideDeckhead_", "CabinDeckBeam_",
        "Skylight",
        "Forehatch",
        "Dorade",
        "Capstan", "BowspritBitt", "ChainStopper", "ForedeckCapPrism", "ForedeckChain_",
        "KingPlank_", "DeckPrism", "DeckCoil_", "MastBoot", "FifeRail",
        "TillerSeg_", "TillerCollar", "HelmHandGroup", "Hand",
    ))

    # 1. Long White-Sided Alden Trunk Coachroof (y = -3.72 .. +0.20, width = 2.02 m)
    # Houses the companionway aft while projecting forward right up to the Mainmast!
    trunk_y0, trunk_y1 = -3.72, 0.22
    trunk_yc = (trunk_y0 + trunk_y1) * 0.5
    trunk_len = trunk_y1 - trunk_y0
    trunk_hw = 1.00

    for side in (-1, 1):
        add_box(f"AldenTrunkSide_{side}", (side * trunk_hw, trunk_yc, 1.33), (0.075, trunk_len, 0.52), mats["white_paint"])
        add_box(f"AldenTrunkSillTrim_{side}", (side * (trunk_hw + 0.02), trunk_yc, 1.56), (0.095, trunk_len + 0.06, 0.05), mats["mahogany"])
        add_bar(f"AldenTrunkGrab_{side}", (side * (trunk_hw - 0.08), -3.55, 1.66), (side * (trunk_hw - 0.08), 0.05, 1.66), 0.017, 0.017, mats["mahogany"], segments=10)
        # 4 classic bronze opening portholes along each white trunk side!
        for p_idx, py in enumerate((-3.15, -2.20, -1.25, -0.35)):
            add_bar(f"AldenPortRim_{side}_{p_idx}", (side * (trunk_hw + 0.028), py, 1.36), (side * (trunk_hw + 0.048), py, 1.36), 0.095, 0.088, mats["brass"], segments=20)
            add_bar(f"AldenPortGlass_{side}_{p_idx}", (side * (trunk_hw + 0.032), py, 1.36), (side * (trunk_hw + 0.045), py, 1.36), 0.068, 0.068, mats["glass"], segments=18)

    # Cambered cream/canvas Alden Coachroof top (open over -3.72..-2.48 for CompanionwayHatchSlide!)
    add_box("AldenCoachroofTop", (0.0, -1.14, 1.60), (2.06, 2.74, 0.065), mats["coachroof_canvas"])
    add_box("AldenCoachroofCrown", (0.0, -1.14, 1.635), (1.30, 2.70, 0.045), mats["coachroof_canvas"])
    add_box("AldenTrunkFwdBulkhead", (0.0, trunk_y1, 1.35), (2.04, 0.075, 0.54), mats["white_paint"])
    add_box("AldenTrunkFwdTopTrim", (0.0, trunk_y1, 1.61), (2.08, 0.10, 0.055), mats["mahogany"])

    # Side deck aft cheeks flanking the sliding companionway hatch + aft grab tracks
    # + closed white aft trunk bulkhead walls & mahogany door jambs right at y = -3.72!
    for side in (-1, 1):
        add_box(f"AldenHatchCheek_{side}", (side * 0.74, -3.11, 1.59), (0.52, 1.24, 0.055), mats["coachroof_canvas"])
        add_box(f"AldenHatchSlideBeam_{side}", (side * 0.495, -3.02, 1.65), (0.065, 1.40, 0.045), mats["mahogany"])
        add_box(f"AldenTrunkAftWall_{side}", (side * 0.74, trunk_y0, 1.33), (0.56, 0.075, 0.54), mats["white_paint"])
        add_box(f"AldenTrunkAftTrim_{side}", (side * 0.74, trunk_y0, 1.60), (0.60, 0.095, 0.050), mats["mahogany"])
        add_box(f"AldenDoorJamb_{side}", (side * 0.46, trunk_y0, 1.24), (0.055, 0.090, 0.72), mats["mahogany"])

    # Cut out Tally Ho's underlying TeakDeck polygons inside La Goleta's wider/longer Alden trunk cabin
    # so ZERO teak deck planks ever pass through the cabin interior!
    teak_deck_obj = bpy.data.objects.get("TeakDeck")
    if teak_deck_obj and teak_deck_obj.type == "MESH":
        bm_cut = bmesh.new()
        bm_cut.from_mesh(teak_deck_obj.data)
        to_del = []
        for f in bm_cut.faces:
            c = f.calc_center_median()
            if (trunk_y0 + 0.02) < c.y < (trunk_y1 - 0.02) and abs(c.x) < (trunk_hw - 0.02):
                to_del.append(f)
        if to_del:
            bmesh.ops.delete(bm_cut, geom=to_del, context="FACES")
            bm_cut.to_mesh(teak_deck_obj.data)
            teak_deck_obj.data.update()
        bm_cut.free()

    # Dark shadowed cabin sole & inner aft companionway threshold so stairs read cleanly descending below deck
    cabin_dark_mat = th.make_mat("AldenCabinDark", (0.07, 0.032, 0.016, 1.0), roughness=0.55)
    add_box("AldenCabinDarkSole", (0.0, -1.75, -0.05), (1.92, 3.88, 0.05), cabin_dark_mat)
    add_box("AldenCompSill", (0.0, trunk_y0, 0.89), (0.90, 0.075, 0.12), mats["mahogany"])

    # White Lifebuoy lashed to starboard trunk cabin side (exact detail from Philippe's archival photo!)
    add_lifebuoy("AldenStarboardLifebuoy", (1.13, -1.95, 1.42), (0.0, math.pi * 0.46, 0.0), mats)

    # 2. Upturned Wooden Dinghy / Tender lashed on Chocks between Mainmast (y=+0.65) & Foremast (y=+4.55)
    dinghy_yc = 2.60
    dinghy_z0 = 1.18
    for cy_off in (-0.65, 0.65):
        add_box(f"DinghyChock_{cy_off:.2f}", (0.0, dinghy_yc + cy_off, dinghy_z0), (0.94, 0.08, 0.14), mats["mahogany"])
    # Sculpted upturned tender hull in bmesh (flat oval gunwale down on deck chocks, rounded bilge keel up!)
    bm_d = bmesh.new()
    dy_steps = np.linspace(-1.12, 1.12, 15)
    d_rings = []
    for yy in dy_steps:
        u = abs(float(yy)) / 1.12
        hw_d = 0.50 * math.sqrt(max(0.02, 1.0 - u * u))
        h_d = 0.34 * (1.0 - 0.38 * u * u)
        ring = []
        for s_ang in np.linspace(0.0, math.pi, 13):
            px = math.cos(float(s_ang)) * hw_d
            pz = dinghy_z0 + 0.04 + math.sin(float(s_ang)) * h_d
            ring.append(bm_d.verts.new((px, dinghy_yc + float(yy), pz)))
        d_rings.append(ring)
    for i in range(len(d_rings) - 1):
        for j in range(len(d_rings[0]) - 1):
            f = bm_d.faces.new((d_rings[i][j], d_rings[i + 1][j], d_rings[i + 1][j + 1], d_rings[i][j + 1]))
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm_d, faces=bm_d.faces)
    m_d = bpy.data.meshes.new("SchoonerDinghyMesh")
    bm_d.to_mesh(m_d)
    bm_d.free()
    o_d = bpy.data.objects.new("SchoonerDeckDinghy", m_d)
    o_d.data.materials.append(mats["coachroof_canvas"])
    bpy.context.collection.objects.link(o_d)
    add_bar("SchoonerDinghyKeel", (0.0, dinghy_yc - 1.05, dinghy_z0 + 0.25), (0.0, dinghy_yc + 1.05, dinghy_z0 + 0.25), 0.025, 0.025, mats["mahogany"], segments=8)
    for ly in (dinghy_yc - 0.65, dinghy_yc + 0.65):
        add_bar(f"DinghyLashing_{ly:.2f}", (-0.48, ly, dinghy_z0 + 0.06), (0.48, ly, dinghy_z0 + 0.36), 0.012, 0.012, mats["rope"], segments=6)

    # 3. Twin White Swan-Neck Cowl Vents + Horizontal Windlass + Twin Wire Stanchion Lifelines
    add_cowl_vent("SchoonerVentPort", (-0.84, 0.85, 1.12), -1.0, mats, scale=0.88)
    add_cowl_vent("SchoonerVentStbd", (0.84, 0.85, 1.12), -1.0, mats, scale=0.88)
    add_horizontal_windlass(5.30, 1.50, mats)

    for side in (-1, 1):
        rail_ys = np.linspace(-5.80, 6.40, 11)
        prev_top = None
        prev_mid = None
        for idx, ry in enumerate(rail_ys):
            hb = th.hull_half_beam(float(ry)) * 0.94
            sz = th.hull_sheer_z(float(ry)) + 0.20
            p0 = (side * hb, float(ry), sz)
            p_top = (side * hb, float(ry), sz + 0.56)
            p_mid = (side * hb, float(ry), sz + 0.28)
            add_bar(f"LifelineStanchion_{side}_{idx}", p0, p_top, 0.014, 0.012, mats["stainless"], segments=8)
            if prev_top is not None:
                add_bar(f"LifelineTop_{side}_{idx}", prev_top, p_top, 0.006, 0.006, mats["stainless"], segments=6)
                add_bar(f"LifelineMid_{side}_{idx}", prev_mid, p_mid, 0.005, 0.005, mats["stainless"], segments=6)
            prev_top = p_top
            prev_mid = p_mid

    # 4. Pedestal Ship's Wheel & Domed Brass Binnacle Hood at Cockpit Center (replaces tiller!)
    ped_y = -5.22
    add_box("AldenPedestalBase", (0.0, ped_y, 0.72), (0.28, 0.28, 0.14), mats["mahogany"])
    add_bar("AldenPedestalColumn", (0.0, ped_y, 0.78), (0.0, ped_y, 1.50), 0.105, 0.092, mats["mahogany"], segments=18)
    add_bar("AldenGearBox", (0.0, ped_y - 0.20, 1.44), (0.0, ped_y + 0.10, 1.44), 0.052, 0.068, mats["brass"], segments=16)
    # Domed brass binnacle hood atop pedestal
    add_bar("AldenBinnacleRing", (0.0, ped_y, 1.50), (0.0, ped_y, 1.62), 0.125, 0.125, mats["brass"], segments=22)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=12, radius=0.125, location=(0.0, ped_y, 1.62))
    a_hood = bpy.context.active_object
    a_hood.name = "AldenBinnacleHood"
    for p in a_hood.data.polygons:
        p.use_smooth = True
    a_hood.data.materials.append(mats["brass"])
    for s_lamp in (-1, 1):
        add_bar(f"AldenBinnacleLamp_{s_lamp}", (s_lamp * 0.145, ped_y, 1.55), (s_lamp * 0.145, ped_y, 1.62), 0.026, 0.022, mats["brass"], segments=12)

    # Articulated 8-Spoke Varnished Mahogany & Brass Ship's Wheel (spins around Three.js Z axis, aft clear of pedestal!)
    wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
    wheel_piv.location = (0.0, ped_y - 0.20, 1.44)
    bpy.context.collection.objects.link(wheel_piv)

    add_bar("WheelHubShaft", (0.0, -0.055, 0.0), (0.0, 0.055, 0.0), 0.062, 0.062, mats["brass"], segments=16, parent=wheel_piv)
    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=12, major_radius=0.39, minor_radius=0.024,
        location=(0.0, 0.0, 0.0), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    rim = bpy.context.active_object
    rim.name = "WheelMahoganyRim"
    for p in rim.data.polygons:
        p.use_smooth = True
    rim.data.materials.append(mats["mahogany"])
    rim.parent = wheel_piv

    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=10, major_radius=0.365, minor_radius=0.011,
        location=(0.0, 0.0, 0.0), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    b_ring = bpy.context.active_object
    b_ring.name = "WheelBrassInnerRing"
    for p in b_ring.data.polygons:
        p.use_smooth = True
    b_ring.data.materials.append(mats["brass"])
    b_ring.parent = wheel_piv

    for si in range(8):
        ang = 2.0 * math.pi * si / 8.0
        ca, sa = math.cos(ang), math.sin(ang)
        add_bar(f"WheelSpoke_{si}", (ca * 0.05, 0.0, sa * 0.05), (ca * 0.39, 0.0, sa * 0.39), 0.017, 0.013, mats["mahogany"], segments=10, parent=wheel_piv)
        add_bar(f"WheelGrip_{si}", (ca * 0.39, 0.0, sa * 0.39), (ca * 0.49, 0.0, sa * 0.49), 0.015, 0.019, mats["spruce"], segments=10, parent=wheel_piv)

    # 5. Twin Mast Partners + Twin Fife Rails (Fore y=+4.55, Main y=+0.65)
    for tag, my in (("Fore", 4.55), ("Main", 0.65)):
        sz_m = th.hull_sheer_z(my) + 0.02
        add_bar(f"{tag}MastBoot", (0.0, my, sz_m), (0.0, my - 0.02, sz_m + 0.32), 0.185, 0.150, mats["white_paint"], segments=18)
        fy = my - 0.28
        add_box(f"{tag}FifeRailBar", (0.0, fy, sz_m + 0.38), (0.82, 0.10, 0.048), mats["mahogany"])
        add_box(f"{tag}FifeRailPostP", (-0.34, fy, sz_m + 0.22), (0.055, 0.075, 0.34), mats["mahogany"])
        add_box(f"{tag}FifeRailPostS", (0.34, fy, sz_m + 0.22), (0.055, 0.075, 0.34), mats["mahogany"])
        for fx in (-0.22, -0.10, 0.10, 0.22):
            add_bar(f"{tag}FifePin_{fx:.2f}", (fx, fy, sz_m + 0.28), (fx, fy, sz_m + 0.50), 0.014, 0.014, mats["spruce"], segments=8)

    # 6. FOREMAST (y = +4.55 -> Three.js z = -4.55)
    th.make_spar("ForeMast", (0, 4.55, 0.85), (0, 4.18, 13.70), 0.132, 0.088, mats["spruce"], segments=18)
    th.make_spar("ForeTopMast", (0, 4.24, 12.15), (0, 4.00, 16.40), 0.064, 0.035, mats["spruce"], segments=14)
    th.make_spar("ForeCrosstrees", (-0.80, 4.22, 12.40), (0.80, 4.22, 12.40), 0.038, 0.038, mats["spruce"], segments=10)
    th.make_spar("ForeMastCap", (0, 4.18, 13.55), (0, 4.18, 13.71), 0.112, 0.112, mats["iron"], segments=12)

    for i in range(13):
        t = i / 12.0
        z = 2.25 + t * 7.80
        y = 4.46 - t * 0.22
        bpy.ops.mesh.primitive_torus_add(major_radius=0.148 - t * 0.025, minor_radius=0.013, location=(0, y, z), rotation=(0.03, 0, 0))
        hoop = bpy.context.active_object
        hoop.name = f"ForeMastHoop_{i}"
        hoop.data.materials.append(mats["mahogany"])

    fore_chains = [4.62, 4.35, 4.08]
    fore_hounds = (0, 4.22, 12.45)
    for side in (-1, 1):
        for idx, cy in enumerate(fore_chains):
            hb = th.hull_half_beam(cy)
            sz = th.hull_sheer_z(cy) + 0.14
            th.make_spar(f"ForeShroud_{side}_{idx}", (side * (hb - 0.04), cy, sz), (side * 0.07, fore_hounds[1] - idx * 0.04, fore_hounds[2]), 0.011, 0.011, mats["rigging"], segments=6)
        hb0, sz0 = th.hull_half_beam(fore_chains[0]), th.hull_sheer_z(fore_chains[0]) + 0.14
        hb2, sz2 = th.hull_half_beam(fore_chains[2]), th.hull_sheer_z(fore_chains[2]) + 0.14
        for r in range(16):
            frac = 0.07 + 0.85 * (r / 15.0)
            p_f = (side * (hb0 - 0.04) * (1 - frac) + side * 0.07 * frac, fore_chains[0] * (1 - frac) + fore_hounds[1] * frac, sz0 * (1 - frac) + fore_hounds[2] * frac)
            p_a = (side * (hb2 - 0.04) * (1 - frac) + side * 0.07 * frac, fore_chains[2] * (1 - frac) + (fore_hounds[1] - 0.08) * frac, sz2 * (1 - frac) + fore_hounds[2] * frac)
            th.make_spar(f"ForeRatline_{side}_{r}", p_f, p_a, 0.007, 0.007, mats["rope"], segments=5)

    # 7. MAINMAST (y = +0.65 -> Three.js z = -0.65)
    th.make_spar("MainMast", (0, 0.65, 0.85), (0, 0.26, 15.20), 0.142, 0.092, mats["spruce"], segments=18)
    th.make_spar("MainTopMast", (0, 0.34, 13.70), (0, 0.08, 18.80), 0.070, 0.036, mats["spruce"], segments=14)
    th.make_spar("MainCrosstrees", (-0.88, 0.31, 13.95), (0.88, 0.31, 13.95), 0.042, 0.042, mats["spruce"], segments=10)
    th.make_spar("MainMastCap", (0, 0.26, 15.05), (0, 0.26, 15.21), 0.120, 0.120, mats["iron"], segments=12)

    for i in range(16):
        t = i / 15.0
        z = 2.30 + t * 10.20
        y = 0.56 - t * 0.24
        bpy.ops.mesh.primitive_torus_add(major_radius=0.160 - t * 0.032, minor_radius=0.014, location=(0, y, z), rotation=(0.03, 0, 0))
        hoop = bpy.context.active_object
        hoop.name = f"MainMastHoop_{i}"
        hoop.data.materials.append(mats["mahogany"])

    main_chains = [0.75, 0.48, 0.21]
    main_hounds = (0, 0.30, 14.00)
    for side in (-1, 1):
        for idx, cy in enumerate(main_chains):
            hb = th.hull_half_beam(cy)
            sz = th.hull_sheer_z(cy) + 0.14
            th.make_spar(f"MainShroud_{side}_{idx}", (side * (hb - 0.04), cy, sz), (side * 0.08, main_hounds[1] - idx * 0.04, main_hounds[2]), 0.012, 0.012, mats["rigging"], segments=6)
        hb0, sz0 = th.hull_half_beam(main_chains[0]), th.hull_sheer_z(main_chains[0]) + 0.14
        hb2, sz2 = th.hull_half_beam(main_chains[2]), th.hull_sheer_z(main_chains[2]) + 0.14
        for r in range(18):
            frac = 0.07 + 0.85 * (r / 17.0)
            p_f = (side * (hb0 - 0.04) * (1 - frac) + side * 0.08 * frac, main_chains[0] * (1 - frac) + main_hounds[1] * frac, sz0 * (1 - frac) + main_hounds[2] * frac)
            p_a = (side * (hb2 - 0.04) * (1 - frac) + side * 0.08 * frac, main_chains[2] * (1 - frac) + (main_hounds[1] - 0.08) * frac, sz2 * (1 - frac) + main_hounds[2] * frac)
            th.make_spar(f"MainRatline_{side}_{r}", p_f, p_a, 0.007, 0.007, mats["rope"], segments=5)

    # 8. BOWSPRIT, TRIATIC STAYS & HEADSAIL STAYS
    th.make_spar("Bowsprit", (0, 4.95, 1.50), (0, 11.75, 2.34), 0.138, 0.074, mats["spruce"], segments=16)
    th.make_spar("GammonIron", (0, 7.26, 1.73), (0, 7.38, 1.75), 0.130, 0.130, mats["iron"], segments=10)
    th.make_spar("Bobstay", (0, 7.26, 0.08), (0, 11.60, 2.28), 0.011, 0.011, mats["rigging"], segments=6)
    for side in (-1, 1):
        hb_bow = th.hull_half_beam(6.2)
        sz_bow = th.hull_sheer_z(6.2) + 0.10
        th.make_spar(f"WhiskerStay_{side}", (side * hb_bow, 6.2, sz_bow), (0, 11.60, 2.32), 0.009, 0.009, mats["rigging"], segments=6)

    th.make_spar("Forestay", (0, 7.45, 1.72), (0, 4.25, 11.80), 0.013, 0.013, mats["rigging"], segments=6)
    th.make_spar("Jibstay", (0, 10.10, 2.08), (0, 4.18, 13.45), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("TopmastStay", (0, 11.68, 2.33), (0, 4.02, 16.15), 0.010, 0.010, mats["rigging"], segments=6)
    th.make_spar("TriaticStay", (0, 4.18, 13.68), (0, 0.26, 15.18), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("TopTriaticStay", (0, 4.02, 16.35), (0, 0.09, 18.65), 0.009, 0.009, mats["rigging"], segments=6)

    # 9. Replace BoomPivot & GaffPivot with Schooner Fore + Main Articulated Pivots
    remove_objects_matching(("BoomPivot", "BoomSpar", "Gooseneck", "BoomSheetBlock", "GaffPivot", "GaffSpar", "GaffJawPort", "GaffJawStbd"))

    fore_boom_piv = bpy.data.objects.new("ForeBoomPivot", None)
    fore_boom_piv.location = (0.0, 4.44, 2.04)
    bpy.context.collection.objects.link(fore_boom_piv)
    add_bar("ForeBoomSpar", (0, 0, 0), (0, -3.55, 0.08), 0.074, 0.054, mats["spruce"], segments=12, parent=fore_boom_piv)
    add_bar("ForeGooseneck", (0, 0.05, 0), (0, -0.12, 0), 0.065, 0.065, mats["brass"], segments=8, parent=fore_boom_piv)

    fore_gaff_piv = bpy.data.objects.new("ForeGaffPivot", None)
    fore_gaff_piv.location = (0.0, 4.44, 2.60)
    bpy.context.collection.objects.link(fore_gaff_piv)
    add_bar("ForeGaffSpar", (0, 0, 0), (0, -3.15, 0), 0.065, 0.044, mats["spruce"], segments=12, parent=fore_gaff_piv)

    main_boom_piv = bpy.data.objects.new("BoomPivot", None)
    main_boom_piv.location = (0.0, 0.54, 2.12)
    bpy.context.collection.objects.link(main_boom_piv)
    add_bar("BoomSpar", (0, 0, 0), (0, -6.75, 0.14), 0.088, 0.064, mats["spruce"], segments=14, parent=main_boom_piv)
    add_bar("Gooseneck", (0, 0.05, 0), (0, -0.14, 0), 0.075, 0.075, mats["brass"], segments=8, parent=main_boom_piv)

    main_gaff_piv = bpy.data.objects.new("GaffPivot", None)
    main_gaff_piv.location = (0.0, 0.54, 2.70)
    bpy.context.collection.objects.link(main_gaff_piv)
    add_bar("GaffSpar", (0, 0, 0), (0, -5.25, 0), 0.075, 0.048, mats["spruce"], segments=12, parent=main_gaff_piv)
    add_bar("GaffJawPort", (-0.10, -0.22, 0), (-0.13, 0.22, 0), 0.032, 0.026, mats["mahogany"], segments=8, parent=main_gaff_piv)
    add_bar("GaffJawStbd", (0.10, -0.22, 0), (0.13, 0.22, 0), 0.032, 0.026, mats["mahogany"], segments=8, parent=main_gaff_piv)


def build_la_goleta():
    th.clear_scene()
    mats = create_livery_materials(
        name_text="LA GOLETA",
        topsides_rgb=(0.042, 0.092, 0.175),
        antifoul_rgb=(0.46, 0.14, 0.09),
        boottop_rgb=(0.91, 0.91, 0.88),
        cove_rgb=(0.86, 0.68, 0.25),
        teak_rgb=(0.74, 0.63, 0.45),        # Sun-bleached pale Alden teak deck
        furled_sail_rgb=(0.91, 0.87, 0.77),
        inner_bulwark_rgb=(0.94, 0.93, 0.90),
        trim_wood_rgb=(0.42, 0.16, 0.06),
    )
    th.build_hull(mats)
    th.build_deck_and_cockpit(mats)
    th.build_articulated_parts(mats)
    build_schooner_deck_and_rig(mats)

    out_path = os.path.join(OUT_DIR, "la_goleta.glb")
    blend_dir = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets"))
    os.makedirs(blend_dir, exist_ok=True)
    for img in bpy.data.images:
        if not img.packed_file:
            try:
                img.pack()
            except Exception:
                pass
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    blend_path = os.path.join(blend_dir, "la_goleta.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print("Saved La Goleta BLEND to:", blend_path)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_lights=False,
        export_cameras=False,
    )
    print("Exported La Goleta GLB to:", out_path)


if __name__ == "__main__":
    build_jolie_brise()
    build_la_goleta()
