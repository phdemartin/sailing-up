"""
Generates the Class 2 William Fife 15m JI / Racing Cutter fleet in public/models/:
  1. tuiga.glb     — 1909 William Fife III 15m JI (gloss white hull, gold Fife cove,
                     green antifouling, pale teak deck, spoked mahogany ship's wheel + binnacle)
  2. lady_anne.glb — 1912 William Fife III 15m JI (varnished mahogany planked hull, gold Fife cove,
                     white boot-top, green antifouling, golden teak deck, spoked ship's wheel)
  3. pen_duick.glb — 1898 Plan William Fife III Fairlie (gloss black hull, gold Fife cove,
                     white boot-top, copper-red antifouling, weathered teak, long racing tiller)

Coordinate system (Blender):
  +X = Starboard, -X = Port
  +Y = Forward (Bow), -Y = Aft (Counter Stern)
  +Z = Up (Waterline = 0)
glTF export with export_yup=True maps:
  three_x =  blender_x
  three_y =  blender_z
  three_z = -blender_y
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Euler, Vector
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_tally_ho as th
import build_classic_yachts as cy

OUT_DIR = os.path.join(th.ROOT_DIR, "public", "models")

# Add missing letters for "TUIGA", "THE LADY ANNE", "PEN DUICK"
FIFE_GLYPHS = {
    **cy.GLYPHS,
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
}

# Hull principal dimensions (15m JI racing cutter — sleek ~6.0:1 Fife racing proportions)
FIFE_Y_MIN = -10.00   # Delicate narrow counter stern transom
FIFE_Y_MAX = 9.60     # Razor-sharp sweeping spoon bow tip
FIFE_BEAM_MAX = 1.64  # Half-beam amidships (3.28 m beam — aristocratic 15m JI proportions)
FIFE_STERN_WL_Y = -6.70
FIFE_STERN_WL_Z = 0.06
FIFE_STERN_RAKE = 0.25  # ~14.3 deg raked rudder post


def fife_stern_rake_y(z: float) -> float:
    return FIFE_STERN_WL_Y - (z - FIFE_STERN_WL_Z) * math.tan(FIFE_STERN_RAKE)


def fife_sheer_z(y: float) -> float:
    """Graceful low Fife racing sheerline with sweeping bow and delicate slender counter stern (C2 smooth)."""
    t = max(0.0, min(1.0, (y - FIFE_Y_MIN) / (FIFE_Y_MAX - FIFE_Y_MIN)))
    base = 0.78
    aft_lift = 0.14 * max(0.0, (0.45 - t) / 0.45) ** 2.0
    fwd_lift = 0.50 * max(0.0, (t - 0.45) / 0.55) ** 2.0
    return base + aft_lift + fwd_lift


def fife_half_beam(y: float) -> float:
    """Sleek William Fife III 15m JI beam curve: delicate counter transom (0.26m), 1.64m amidships, razor 13 deg bow entry."""
    t = max(0.0, min(1.0, (y - FIFE_Y_MIN) / (FIFE_Y_MAX - FIFE_Y_MIN)))
    if t < 0.001:
        return 0.26
    if t < 0.48:
        u = t / 0.48
        return 0.26 + (FIFE_BEAM_MAX - 0.26) * (math.sin(u * math.pi * 0.5) ** 1.12)
    u = (t - 0.48) / 0.52
    # C1-smooth at max beam, tapering to an acute ~13 deg knife-edge Fife/J-Class spoon bow
    return FIFE_BEAM_MAX * max(0.0, (1.0 - u) * (1.0 + u - 0.55 * u * u))


def _fife_smoothstep(edge0: float, edge1: float, x: float) -> float:
    """C2-continuous quintic smootherstep supporting both edge0 < edge1 and edge0 > edge1."""
    denom = edge1 - edge0
    if abs(denom) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / denom))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def fife_canoe_z(y: float) -> float:
    """C2-continuous William Fife III 15m JI canoe-body buttock curve (ZERO curvature singularity at midships!).
    Matched quadratic curvature d²z/dy² across y=-0.60 so the bottom sweeps like sculpted marble."""
    if y <= -0.60:
        # Matched quadratic + cubic: d²z/dy² at y=-0.60 is 2 * 1.12 / 9.40² = 0.0253 m⁻¹
        u = max(0.0, min(1.0, (-0.60 - y) / (10.00 - 0.60)))
        return -0.80 + 1.12 * (u * u) + 0.42 * (u * u * u)
    if y <= 7.35:
        # Matched quadratic: d²z/dy² at y=-0.60 is 2 * 0.80 / 7.95² = 0.0253 m⁻¹ (EXACT C2 match!)
        u = (y + 0.60) / (7.35 + 0.60)
        return -0.80 + 0.80 * (u * u)
    # Smooth C1-matched forward spoon bow overhang above waterline (slope at y=7.35 is 1.60/7.95 = 0.201)
    u = max(0.0, min(1.0, (y - 7.35) / (FIFE_Y_MAX - 7.35)))
    return 0.45 * u + 0.79 * (u * u)


def fife_keel_z(y: float) -> float:
    """Deep cutaway Fife 15m JI racing keel with flush raked sternpost and C2-smooth forefoot."""
    y_heel = fife_stern_rake_y(-2.55)  # ~ -6.034 m
    if y <= FIFE_STERN_WL_Y:
        return fife_canoe_z(y)
    if y <= y_heel:
        z_sp = FIFE_STERN_WL_Z - (y - FIFE_STERN_WL_Y) / max(1e-4, math.tan(FIFE_STERN_RAKE))
        return max(-2.55, min(fife_canoe_z(y), z_sp))
    if y <= 5.40:
        # Unclamped straight keel drag line blended with C2 quintic smootherstep into canoe body
        z_keel = -2.55 + 0.038 * (y - y_heel)
        t_ff = _fife_smoothstep(-0.40, 5.40, y)
        return z_keel * (1.0 - t_ff) + fife_canoe_z(y) * t_ff
    return fife_canoe_z(y)


def fife_station_profile(y: float, n_half: int = 24):
    """C-infinity smooth William Fife III / International Rule 15m JI wineglass S-curve sections:
    - Two-band fixed topology: keel fin band (k=0..7, z in [kz, cz]) + canoe body band (k=8..24, z in [cz, sz_top]).
      Because canoe-body rings depend ONLY on smooth cz(y) & sz_top(y) and NEVER on kz(y), the canoe body
      flows 100% undisturbed past the sternpost into the long counter overhang with ZERO step/crantage!
    - Single continuous softplus garboard transition (ZERO ridge/diagonal shadow)."""
    hb = fife_half_beam(y)
    sz = fife_sheer_z(y)
    sz_top = sz - 0.08
    kz = fife_keel_z(y)
    cz = max(kz, min(sz_top - 0.14, fife_canoe_z(y)))

    t_aft = _fife_smoothstep(-1.40, -7.20, y)
    t_fwd = _fife_smoothstep(1.20, 7.60, y)
    # Taper keel thickness smoothly over a long 1.5m run toward sternpost & counter so ZERO step/rib forms
    keel_hw = 0.090 * (1.0 - 0.78 * _fife_smoothstep(0.5, 5.4, y)) * (1.0 - 0.92 * _fife_smoothstep(-5.20, -6.75, y))

    # Sleek Fife racing section exponent: fair rounded bilge amidships -> fine V-flare fore & aft
    bilge_exp = 0.80 + 0.42 * t_aft + 0.56 * t_fwd

    n_keel = 8
    n_canoe = max(8, n_half - n_keel)
    fin_h = max(0.0, cz - kz)
    fin_fade = _fife_smoothstep(0.0, 0.25, fin_h)

    def _x_canoe(u_c: float) -> float:
        # Pure canoe-body Fife wineglass section (100% independent of kz(y)!)
        g = _fife_smoothstep(0.0, 0.45, u_c)
        arc = math.sin(u_c * math.pi * 0.502) ** bilge_exp
        hollow = u_c ** 1.52
        return hb * (g * arc + (1.0 - g) * hollow)

    pts = []
    # Band 1: Keel fin (k = 0 .. n_keel - 1), z in [kz, cz)
    for k in range(n_keel):
        u_k = k / n_keel
        z = kz + fin_h * u_k
        if k == 0 or fin_h < 1e-4:
            x = 0.0
        else:
            keel_cap = math.sin(max(0.0, min(1.0, (z - kz) / 0.14)) * math.pi * 0.5) ** 0.50
            x = keel_hw * keel_cap
        pts.append((x, z))
    # Band 2: Canoe body (k = 0 .. n_canoe), z in [cz, sz_top] — 100% independent of kz(y)!
    for k in range(n_canoe + 1):
        u_c = k / n_canoe
        z = cz + (sz_top - cz) * (u_c ** 0.94)
        xc = _x_canoe(u_c)
        keel_contrib = keel_hw * fin_fade * ((1.0 - _fife_smoothstep(0.0, 0.45, u_c)) ** 1.5)
        x = min(hb, xc + keel_contrib)
        if k == 0 and fin_h < 1e-4:
            x = 0.0
        pts.append((x, z))

    # Crisp gold cove ring + low racing toe-rail (no tall offshore bulwark!)
    pts.append((hb * 0.992, sz - 0.055))
    pts.append((hb * 0.996, sz))
    pts.append((hb * 0.995, sz + 0.095))
    return pts


def make_fife_transom_nameplate(text: str, tex_name: str, bg_rgb: tuple[float, float, float]) -> bpy.types.Image:
    nw, nh = 512, 256
    nu = np.linspace(0, 1, nw)[None, :]
    nv = np.linspace(0, 1, nh)[:, None]
    ngrain = 0.036 * np.sin(nu * 30.0 + 2.2 * np.sin(nv * 18.0))
    name_rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    name_rgb[:, :, 0] = np.clip(bg_rgb[0] + ngrain, 0.02, 0.72)
    name_rgb[:, :, 1] = np.clip(bg_rgb[1] + ngrain * 0.6, 0.02, 0.55)
    name_rgb[:, :, 2] = np.clip(bg_rgb[2] + ngrain * 0.4, 0.02, 0.45)

    # Center text cleanly on the upper visible face of the narrow counter transom (right below the gold cove stripe!)
    n_chars = len(text)
    scale_x = 3 if n_chars > 9 else 5 if n_chars <= 6 else 4
    scale_y = 8
    total_w = max(1, (n_chars * 6 - 1) * scale_x)
    start_x = max(18, (nw - total_w) // 2)
    start_y = nh - 7 * scale_y - 44
    for ci, ch in enumerate(text.upper()):
        g = FIFE_GLYPHS.get(ch, FIFE_GLYPHS[" "])
        for row_i, row in enumerate(g):
            py0 = start_y + (6 - row_i) * scale_y
            for col_i, bit in enumerate(row):
                if bit == "1":
                    px0 = start_x + (ci * 6 + col_i) * scale_x
                    if 0 <= px0 and px0 + scale_x < nw:
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 0] = 0.99
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 1] = 0.86
                        name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 2] = 0.34

    name_rgb[nh - 26 : nh - 20, 24 : nw - 24] = [0.96, 0.82, 0.30]
    return th.make_image_from_array(tex_name, name_rgb)


def make_fife_carvel_texture(
    tex_name: str,
    topsides_rgb: tuple[float, float, float],
    antifoul_rgb: tuple[float, float, float],
    boottop_rgb: tuple[float, float, float],
    cove_rgb: tuple[float, float, float],
    wood_grain: bool = False,
) -> bpy.types.Image:
    rng = np.random.default_rng(1909)
    cw, ch = 512, 1024
    cu = np.linspace(0, 1, cw, endpoint=False)[None, :]
    cv = np.linspace(0, 1, ch, endpoint=False)[:, None]
    cz = cv * 4.2 - 2.7  # Maps z in [-2.7 .. +1.5]
    carvel_planks = 64
    cf = (cv * carvel_planks) % 1.0
    c_seam = (cf < 0.048) & (cz >= 0.14)
    plank_id = np.floor(cv * carvel_planks)
    c_noise = 0.008 * rng.normal(0, 1, (ch, cw))

    if wood_grain:
        # Rich varnished Honduras mahogany planking variation for The Lady Anne
        grain = 0.042 * np.sin(cu * 42.0 + 2.4 * np.sin(cv * 95.0 + plank_id * 1.3)) + 0.025 * np.sin(plank_id * 2.1)
    else:
        grain = 0.0

    is_antifoul = cz < 0.06
    is_boottop = (cz >= 0.06) & (cz < 0.14)
    is_cove = (cz >= 1.15) & (cz < 1.20)  # backup band; main cove uses dedicated mesh stripe

    tr, tg, tb = topsides_rgb
    ar, ag, ab = antifoul_rgb
    br, bg, bb = boottop_rgb
    cr, cg, cb = cove_rgb

    top_r = np.clip(tr + grain + c_noise, 0.02, 0.98)
    top_g = np.clip(tg + grain * 0.45 + c_noise, 0.02, 0.98)
    top_b = np.clip(tb + grain * 0.25 + c_noise, 0.02, 0.98)

    r = np.where(is_antifoul, ar + c_noise * 0.35, np.where(is_boottop, br, np.where(is_cove, cr, np.where(c_seam, top_r * 0.62, top_r))))
    g = np.where(is_antifoul, ag + c_noise * 0.35, np.where(is_boottop, bg, np.where(is_cove, cg, np.where(c_seam, top_g * 0.62, top_g))))
    b = np.where(is_antifoul, ab + c_noise * 0.35, np.where(is_boottop, bb, np.where(is_cove, cb, np.where(c_seam, top_b * 0.62, top_b))))
    return th.make_image_from_array(tex_name, np.stack([r, g, b], axis=-1))


def create_fife_materials(
    name_text: str,
    topsides_rgb: tuple[float, float, float],
    antifoul_rgb: tuple[float, float, float],
    boottop_rgb: tuple[float, float, float],
    cove_rgb: tuple[float, float, float],
    teak_rgb: tuple[float, float, float],
    furled_sail_rgb: tuple[float, float, float],
    trim_wood_rgb: tuple[float, float, float],
    transom_bg_rgb: tuple[float, float, float],
    wood_grain_hull: bool = False,
):
    tex = th.generate_textures()
    tex["carvel"] = make_fife_carvel_texture(
        f"FifeCarvel_{name_text}",
        topsides_rgb=topsides_rgb,
        antifoul_rgb=antifoul_rgb,
        boottop_rgb=boottop_rgb,
        cove_rgb=cove_rgb,
        wood_grain=wood_grain_hull,
    )
    tex["teak_custom"] = cy.make_custom_teak_texture(f"FifeTeak_{name_text}", teak_rgb, seam_dark=0.075)
    tex["nameplate"] = make_fife_transom_nameplate(name_text, f"FifeName_{name_text}", bg_rgb=transom_bg_rgb)

    mats = th.create_materials(tex)
    mats["hull_white"] = th.make_mat(
        "FifeHull",
        (*topsides_rgb, 1.0),
        roughness=0.18 if wood_grain_hull else 0.22,
        coat=0.58 if wood_grain_hull else 0.42,
        coat_roughness=0.09,
        image=tex["carvel"],
    )
    mats["antifouling"] = th.make_mat("FifeAntifouling", (*antifoul_rgb, 1.0), roughness=0.46)
    mats["boot_black"] = th.make_mat("FifeBootStripe", (*boottop_rgb, 1.0), roughness=0.30)
    mats["cove_gold"] = th.make_mat("FifeGoldCove", (*cove_rgb, 1.0), roughness=0.22, metallic=0.68)
    mats["teak"] = th.make_mat("FifeTeakDeck", (*teak_rgb, 1.0), roughness=0.66, image=tex["teak_custom"])
    mats["mahogany"] = th.make_mat(
        "FifeMahogany", (*trim_wood_rgb, 1.0), roughness=0.26, coat=0.32, coat_roughness=0.12, image=tex["mahogany"]
    )
    mats["transom_name"] = th.make_mat(
        "FifeTransomName", (*transom_bg_rgb, 1.0), roughness=0.24, coat=0.36, coat_roughness=0.12, image=tex["nameplate"]
    )
    mats["furled_sail"] = th.make_mat("FifeFurledCanvas", (*furled_sail_rgb, 1.0), roughness=0.86)
    mats["stainless"] = th.make_mat("FifeStainless", (0.76, 0.79, 0.82, 1.0), roughness=0.22, metallic=0.92)
    mats["coachroof_canvas"] = th.make_mat("FifeCoachCanvas", (0.89, 0.85, 0.74, 1.0), roughness=0.76)
    mats["crimson_vent"] = th.make_mat("FifeVentRed", (0.60, 0.08, 0.07, 1.0), roughness=0.45)
    mats["tanbark_canvas"] = th.make_mat("FifeTanbarkCanvas", (0.48, 0.22, 0.11, 1.0), roughness=0.86)
    mats["lifebuoy_band"] = th.make_mat("FifeLifebuoyBand", (0.70, 0.11, 0.09, 1.0), roughness=0.65)
    mats["gloss_black"] = th.make_mat("FifeGlossBlack", (0.038, 0.042, 0.052, 1.0), roughness=0.20, coat=0.45, coat_roughness=0.10)
    mats["cabin_dark"] = th.make_mat("FifeCabinDark", (0.065, 0.028, 0.014, 1.0), roughness=0.58)
    mats["cabin_sole"] = th.make_mat("FifeCabinSoleDark", (0.12, 0.065, 0.032, 1.0), roughness=0.48)
    return mats


def build_fife_hull(mats, wood_grain_hull: bool = False):
    bm = bmesh.new()
    n_half = 24
    ys = sorted(
        list(np.linspace(FIFE_Y_MIN, -6.72, 14, endpoint=False))
        + list(np.linspace(-6.72, -5.98, 12, endpoint=False))
        + list(np.linspace(-5.98, 4.80, 34, endpoint=False))
        + list(np.linspace(4.80, 7.60, 14, endpoint=False))
        + list(np.linspace(7.60, FIFE_Y_MAX, 10))
    )
    n_stations = len(ys)

    rings = []
    for si, y in enumerate(ys):
        prof = fife_station_profile(float(y), n_half=n_half)
        sz_cur = fife_sheer_z(float(y))
        rake_t = max(0.0, min(1.0, (-8.2 - float(y)) / 1.8))
        ring_verts = []
        for x, z in prof:
            yy = float(y) + max(0.0, sz_cur - z) * 1.15 * rake_t
            if si == n_stations - 1:
                x *= 0.025  # Razor spoon bow stem bevel
            ring_verts.append(bm.verts.new((x, yy, z)))
        for k in range(len(prof) - 1, 0, -1):
            x, z = prof[k]
            yy = float(y) + max(0.0, sz_cur - z) * 1.15 * rake_t
            if si == n_stations - 1:
                x *= 0.025
            ring_verts.append(bm.verts.new((-x, yy, z)))
        rings.append(ring_verts)

    bm.verts.ensure_lookup_table()
    ring_len = len(rings[0])
    n_prof = len(fife_station_profile(0.0, n_half=n_half))

    for si in range(n_stations - 1):
        r0 = rings[si]
        r1 = rings[si + 1]
        for j in range(ring_len):
            jn = (j + 1) % ring_len
            if j == n_prof - 1:
                continue  # Don't bridge across open deck
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # Cap spoon bow forward face cleanly
    r_bow = rings[-1]
    for j in range(len(r_bow) // 2):
        jn = ring_len - 1 - j
        if j + 1 < jn:
            try:
                bm.faces.new((r_bow[j], r_bow[j + 1], r_bow[jn - 1], r_bow[jn]))
            except ValueError:
                pass

    # Cap delicate aft-raked elliptical Fife counter transom at y = FIFE_Y_MIN
    transom_layer = bm.faces.layers.int.new("is_transom")
    r_aft = rings[0]
    transom_center = bm.verts.new((0.0, FIFE_Y_MIN - 0.05, 0.83))
    for j in range(ring_len):
        jn = (j + 1) % ring_len
        if j == n_prof - 1:
            continue
        f = bm.faces.new((r_aft[j], r_aft[jn], transom_center))
        f[transom_layer] = 1
    f_top = bm.faces.new((r_aft[n_prof - 1], r_aft[n_prof], transom_center))
    f_top[transom_layer] = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("FifeHullMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Hull", mesh)
    bpy.context.collection.objects.link(obj)
    for m in (
        mats["hull_white"],   # 0
        mats["antifouling"],  # 1
        mats["boot_black"],   # 2
        mats["mahogany"],     # 3
        mats["transom_name"], # 4
        mats["cove_gold"],    # 5
    ):
        obj.data.materials.append(m)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    transom_layer = bm.faces.layers.int.get("is_transom")
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        c = f.calc_center_median()
        if transom_layer and f[transom_layer] == 1:
            f.material_index = 4
            for loop in f.loops:
                co = loop.vert.co
                u_t = max(0.0, min(1.0, (co.x + 0.36) / 0.72))
                v_t = max(0.0, min(1.0, (co.z - 0.72) / 0.24))
                loop[uv_layer].uv = (u_t, v_t)
            continue

        sz = fife_sheer_z(c.y)
        if c.z > sz + 0.005:
            f.material_index = 3  # Low varnished mahogany toe-rail
        elif c.z > sz - 0.075:
            f.material_index = 5  # Crisp gold Fife cove stripe right under sheer!
        else:
            f.material_index = 0  # UV-mapped carvel hull (antifoul + boottop + topsides)

        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = ((co.y + 10.2) / 20.0, (co.z + 2.7) / 4.2)

    bm.to_mesh(obj.data)
    bm.free()

    for poly in obj.data.polygons:
        poly.use_smooth = (poly.material_index not in (3, 4))

    # Sleek bronze heel shoe cradling the lower rudder pintle flush against the raked sternpost
    y_heel = fife_stern_rake_y(-2.55)
    cy.add_box("FifeKeelHeelShoe", (0.0, y_heel - 0.08, -2.54), (0.10, 0.34, 0.055), mats["antifouling"])

    # 3-blade folding/feathering racing bronze Propeller inside aperture
    prop_piv = bpy.data.objects.new("PropellerAssembly", None)
    prop_piv.location = (0.0, -7.24, -1.16)
    bpy.context.collection.objects.link(prop_piv)
    shaft = th.make_spar("PropShaft", (0.0, 0.55, 0.06), (0.0, -0.02, 0.0), 0.028, 0.028, mats["brass"], segments=10)
    shaft.parent = prop_piv
    hub = th.make_spar("PropHub", (0.0, 0.04, 0.0), (0.0, -0.09, 0.0), 0.048, 0.036, mats["brass"], segments=12)
    hub.parent = prop_piv
    for bi in range(3):
        ang = 2.0 * math.pi * bi / 3.0
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(math.sin(ang) * 0.14, -0.03, math.cos(ang) * 0.14))
        bl = bpy.context.active_object
        bl.name = f"PropBlade_{bi}"
        bl.scale = (0.015, 0.085, 0.24)
        bl.rotation_euler = (0.0, -ang, 0.42)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bl.data.materials.append(mats["brass"])
        bl.parent = prop_piv

    return obj


def add_cabin_plaque(name: str, cx: float, cy_front: float, cz: float, width: float, height: float, mat):
    """Builds an outward-facing (-Y toward helmsman) UV-mapped nameplate plaque with brass bevel frame."""
    bm_p = bmesh.new()
    hw, hh = width * 0.5, height * 0.5
    v0 = bm_p.verts.new((cx - hw, cy_front, cz - hh))
    v1 = bm_p.verts.new((cx + hw, cy_front, cz - hh))
    v2 = bm_p.verts.new((cx + hw, cy_front, cz + hh))
    v3 = bm_p.verts.new((cx - hw, cy_front, cz + hh))
    f = bm_p.faces.new((v0, v1, v2, v3))
    f.normal_update()
    if f.normal.y > 0:
        f.normal_flip()
    uv_l = bm_p.loops.layers.uv.verify()
    coords = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, (u, v) in zip(f.loops, coords):
        loop[uv_l].uv = (u, v)
    me = bpy.data.meshes.new(f"{name}_Mesh")
    bm_p.to_mesh(me)
    bm_p.free()
    obj = bpy.data.objects.new(name, me)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def build_fife_deck_and_cockpit(mats, helm_type: str, deck_style: str):
    bm = bmesh.new()
    ys = sorted(
        list(np.linspace(FIFE_Y_MIN + 0.08, -6.30, 14, endpoint=False))
        + list(np.linspace(-6.30, -4.15, 10, endpoint=False))
        + list(np.linspace(-4.15, -3.72, 4, endpoint=False))
        + list(np.linspace(-3.72, -0.36, 12, endpoint=False))
        + list(np.linspace(-0.36, 7.20, 22, endpoint=False))
        + list(np.linspace(7.20, FIFE_Y_MAX - 0.15, 10))
    )

    cockpit_y0, cockpit_y1 = -6.28, -4.14
    cw = 0.70  # Open racing cockpit half-width proportional to sleek 15m JI beam
    # Cutout footprint depends on yacht's real deck architecture:
    # - The Lady Anne has a sleek low coachroof (-4.14 .. -0.55, hw=0.70)
    # - Tuiga (1909) & Pen Duick (1898) are true flush-deck racers with only a narrow companionway + skylight cutout (-4.14 .. -1.05, hw=0.44)
    coach_cut_y0 = -4.14
    coach_cut_y1 = -0.55 if deck_style == "lady_anne" else -1.05
    coach_hw = 0.70 if deck_style == "lady_anne" else 0.44
    comp_w = 0.39

    grid = []
    for y in ys:
        hb = fife_half_beam(float(y)) * 0.992
        sz = fife_sheer_z(float(y))
        in_cockpit_y = (cockpit_y0 - 1e-4) <= y <= (cockpit_y1 + 1e-4)
        cw_eff = min(cw, hb * 0.70)
        ch_eff = min(coach_hw, hb * 0.84)
        xs_outer = [
            -hb,
            (-hb - ch_eff) * 0.5,
            -ch_eff,
            -cw_eff,
            -cw_eff + 0.008,
            -min(comp_w, cw_eff * 0.72),
            0.0,
            min(comp_w, cw_eff * 0.72),
            cw_eff - 0.008,
            cw_eff,
            ch_eff,
            (hb + ch_eff) * 0.5,
            hb,
        ]
        row = []
        for ix, x in enumerate(xs_outer):
            u = max(-1.0, min(1.0, x / max(hb, 0.01)))
            camber = 0.075 * (1.0 - u * u)
            z = sz + camber
            if in_cockpit_y and 4 <= ix <= 8:
                z = 0.56  # Teak racing cockpit sole well clear above WL
            row.append(bm.verts.new((float(x), float(y), float(z))))
        grid.append(row)

    n_x = len(grid[0]) - 1
    uv_layer = bm.loops.layers.uv.verify()
    for iy in range(len(ys) - 1):
        y_mid = 0.5 * (ys[iy] + ys[iy + 1])
        in_cockpit_mid = cockpit_y0 < y_mid < cockpit_y1
        in_coach_interior = coach_cut_y0 < y_mid < coach_cut_y1
        for ix in range(n_x):
            # Cut out the companionway / coachroof opening cleanly right from cockpit forward edge (-4.14)
            # so NO teak deck planks ever cross through the doorway or protrude into the cabin!
            if in_coach_interior and (
                (deck_style == "lady_anne" and 2 <= ix <= 9)
                or (deck_style != "lady_anne" and 5 <= ix <= 6)
            ):
                continue
            f = bm.faces.new((grid[iy][ix], grid[iy + 1][ix], grid[iy + 1][ix + 1], grid[iy][ix + 1]))
            # ONLY the vertical inner walls of the cockpit well get mahogany; 100% of the deck & side decks are narrow-plank teak!
            is_wall = in_cockpit_mid and (ix == 3 or ix == 8)
            f.material_index = 1 if is_wall else 0
            for loop in f.loops:
                co = loop.vert.co
                if is_wall:
                    loop[uv_layer].uv = ((co.x + co.y) * 0.55, co.z * 0.90)
                else:
                    # Crisp, authentic narrow Fife teak deck planks ("lames fines de teck")
                    loop[uv_layer].uv = (co.x * 1.28 + 0.5, co.y * 0.45)

    mesh = bpy.data.meshes.new("FifeTeakDeckMesh")
    bm.to_mesh(mesh)
    bm.free()
    deck = bpy.data.objects.new("TeakDeck", mesh)
    deck.data.materials.append(mats["teak"])
    deck.data.materials.append(mats["mahogany"])
    bpy.context.collection.objects.link(deck)

    # Low toe-rail along sheer (Pen Duick uses signature gloss-black caprail, Tuiga/Lady Anne varnished mahogany)
    rail_mat = mats["gloss_black"] if deck_style == "pen_duick" else mats["mahogany"]
    for side in (-1, 1):
        bm_cr = bmesh.new()
        cr_rings = []
        for y in np.linspace(FIFE_Y_MIN + 0.05, FIFE_Y_MAX - 0.04, 48):
            hb = fife_half_beam(float(y))
            sz = fife_sheer_z(float(y)) + 0.095
            x_c = side * hb * 0.995
            pts = [
                (x_c - 0.045, float(y), sz - 0.018),
                (x_c + 0.045, float(y), sz - 0.018),
                (x_c + 0.045, float(y), sz + 0.022),
                (x_c - 0.045, float(y), sz + 0.022),
            ]
            cr_rings.append([bm_cr.verts.new(p) for p in pts])
        for i in range(len(cr_rings) - 1):
            for j in range(4):
                jn = (j + 1) % 4
                bm_cr.faces.new((cr_rings[i][j], cr_rings[i + 1][j], cr_rings[i + 1][jn], cr_rings[i][jn]))
        m_cr = bpy.data.meshes.new(f"ToeRail_{side}")
        bm_cr.to_mesh(m_cr)
        bm_cr.free()
        o_cr = bpy.data.objects.new(f"ToeRail_{side}", m_cr)
        o_cr.data.materials.append(rail_mat)
        bpy.context.collection.objects.link(o_cr)

    # Racing Cockpit Coamings, Slatted Teak Grating & Side Benches (distinct per yacht!)
    coam_mat = mats["white_paint"] if deck_style == "tuiga" else mats["mahogany"]
    cy.add_box("CockpitCoamingPort", (-0.72, -5.21, 0.98), (0.055, 2.20, 0.34), coam_mat)
    cy.add_box("CockpitCoamingStbd", (0.72, -5.21, 0.98), (0.055, 2.20, 0.34), coam_mat)
    cy.add_box("CockpitCoamingCapPort", (-0.72, -5.21, 1.155), (0.082, 2.22, 0.030), mats["mahogany"])
    cy.add_box("CockpitCoamingCapStbd", (0.72, -5.21, 1.155), (0.082, 2.22, 0.030), mats["mahogany"])
    cy.add_box("CockpitCoamingFwdL", (-0.56, -4.14, 0.97), (0.32, 0.055, 0.32), coam_mat)
    cy.add_box("CockpitCoamingFwdR", (0.56, -4.14, 0.97), (0.32, 0.055, 0.32), coam_mat)
    cy.add_box("CockpitCoamingAft", (0.0, -6.28, 1.04), (1.42, 0.055, 0.30), coam_mat)

    # Slatted teak cockpit floor grating ("caillebotis en teck") right ahead of the helm
    for gi in range(9):
        gx = -0.30 + gi * 0.075
        cy.add_box(f"CockpitGrateLong_{gi}", (gx, -5.18, 0.578), (0.026, 1.82, 0.018), mats["mahogany"])
    for gj in range(11):
        gy = -6.02 + gj * 0.17
        cy.add_box(f"CockpitGrateCross_{gj}", (0.0, gy, 0.574), (0.64, 0.024, 0.014), mats["teak"])

    if deck_style == "pen_duick":
        # Pen Duick (1898): classic varnished slatted mahogany side benches (like classic Fife cockpit!)
        for side in (-1, 1):
            for bi in range(4):
                bx = side * (0.40 + bi * 0.075)
                cy.add_box(f"PenBenchSlat_{side}_{bi}", (bx, -5.20, 0.80), (0.048, 1.98, 0.024), mats["mahogany"])
    else:
        cy.add_box("CockpitSeatPort", (-0.52, -5.22, 0.80), (0.34, 2.02, 0.042), mats["teak"])
        cy.add_box("CockpitSeatStbd", (0.52, -5.22, 0.80), (0.34, 2.02, 0.042), mats["teak"])
    cy.add_box("CockpitSeatAft", (0.0, -6.04, 0.82), (1.36, 0.38, 0.042), mats["teak"])

    # Boat-specific Deck Superstructure (so every Fife yacht is unmistakable from the helm!):
    # Doorway sits cleanly right at the forward cockpit bulkhead (y = -4.14) descending straight down stairs!
    if deck_style == "lady_anne":
        # THE LADY ANNE (1912): Low canvas-topped mahogany racing coachroof (-4.14 .. -0.55) + twin crimson cowl vents
        roof_yc = -2.345
        roof_len = 3.59
        roof_hw = 0.70
        for side in (-1, 1):
            cy.add_box(f"FifeCoachSide_{side}", (side * roof_hw, roof_yc, 1.02), (0.060, roof_len, 0.44), mats["mahogany"])
            cy.add_box(f"FifeCoachEaveTrim_{side}", (side * (roof_hw + 0.015), roof_yc, 1.245), (0.082, roof_len + 0.04, 0.040), mats["mahogany"])
            cy.add_bar(
                f"FifeCoachGrab_{side}",
                (side * (roof_hw - 0.08), -3.95, 1.285),
                (side * (roof_hw - 0.08), -0.70, 1.285),
                0.015, 0.015, mats["mahogany"], segments=10,
            )
            for p_idx, py in enumerate((-3.25, -2.25, -1.25)):
                cy.add_bar(f"PortholeRim_{side}_{p_idx}", (side * (roof_hw + 0.022), py, 1.08), (side * (roof_hw + 0.042), py, 1.08), 0.068, 0.064, mats["brass"], segments=18)
                cy.add_bar(f"PortholeGlass_{side}_{p_idx}", (side * (roof_hw + 0.027), py, 1.08), (side * (roof_hw + 0.040), py, 1.08), 0.050, 0.050, mats["glass"], segments=16)

        cy.add_box("FifeCoachFwdBulkhead", (0.0, -0.55, 1.02), (1.44, 0.060, 0.44), mats["mahogany"])
        cy.add_box("FifeCoachFwdTopTrim", (0.0, -0.55, 1.245), (1.48, 0.085, 0.042), mats["mahogany"])
        # Coachroof canvas top built around a REAL rectangular skylight cutout (y = -2.35 .. -0.95, |x| < 0.41)
        # so the butterfly skylight opens straight down into the dark cabin interior!
        cy.add_box("FifeCoachTopFwd", (0.0, -0.75, 1.24), (1.44, 0.40, 0.048), mats["coachroof_canvas"])
        cy.add_box("FifeCoachTopAft", (0.0, -2.62, 1.24), (1.44, 0.54, 0.048), mats["coachroof_canvas"])
        for side in (-1, 1):
            cy.add_box(f"FifeCoachTopSide_{side}", (side * 0.56, -1.65, 1.24), (0.32, 1.42, 0.048), mats["coachroof_canvas"])
            # Raised varnished mahogany butterfly skylight coaming frame seated cleanly around the roof cutout
            cy.add_box(f"LadySkyCoam_{side}", (side * 0.43, -1.65, 1.32), (0.052, 1.44, 0.16), mats["mahogany"])
        cy.add_box("LadySkyCoamFwd", (0.0, -0.94, 1.32), (0.90, 0.052, 0.16), mats["mahogany"])
        cy.add_box("LadySkyCoamAft", (0.0, -2.36, 1.32), (0.90, 0.052, 0.16), mats["mahogany"])
        for side in (-1, 1):
            cy.add_box(f"FifeCoachCheek_{side}", (side * 0.56, -3.52, 1.23), (0.32, 1.24, 0.048), mats["coachroof_canvas"])
            cy.add_box(f"FifeHatchBeam_{side}", (side * 0.41, -3.48, 1.27), (0.052, 1.32, 0.038), mats["mahogany"])
            cy.add_box(f"FifeCoachAftWall_{side}", (side * 0.555, -4.14, 1.02), (0.31, 0.060, 0.44), mats["mahogany"])
            cy.add_box(f"FifeCoachAftTrim_{side}", (side * 0.555, -4.14, 1.245), (0.35, 0.085, 0.042), mats["mahogany"])
            cy.add_box(f"FifeDoorJamb_{side}", (side * 0.39, -4.14, 0.94), (0.048, 0.075, 0.62), mats["mahogany"])
        for p_tag, px in (("L", -0.555), ("R", 0.555)):
            cy.add_box(f"FifePlaqueFrame_{p_tag}", (px, -4.175, 1.07), (0.28, 0.016, 0.13), mats["brass"])
            add_cabin_plaque(f"FifePlaqueText_{p_tag}", px, -4.185, 1.07, 0.25, 0.11, mats["transom_name"])
        cy.add_cowl_vent("LadyAnneVentPort", (-0.64, -0.18, 0.88), -1.0, mats, scale=0.86)
        cy.add_cowl_vent("LadyAnneVentStbd", (0.64, -0.18, 0.88), -1.0, mats, scale=0.86)

    elif deck_style == "tuiga":
        # TUIGA (1909 Monaco): Authentic FLUSH TEAK DECK 15m JI racer!
        # Compact varnished mahogany companionway hatch (-4.14 .. -2.95) + flush-deck mahogany butterfly skylight ahead (-2.35 .. -0.95)
        for side in (-1, 1):
            cy.add_box(f"TuigaCompSide_{side}", (side * 0.43, -3.54, 1.02), (0.055, 1.20, 0.42), mats["mahogany"])
            cy.add_box(f"TuigaHatchRail_{side}", (side * 0.43, -3.54, 1.24), (0.070, 1.24, 0.036), mats["mahogany"])
            cy.add_box(f"FifeDoorJamb_{side}", (side * 0.39, -4.14, 0.94), (0.048, 0.075, 0.60), mats["mahogany"])
        cy.add_box("TuigaCompFwd", (0.0, -2.95, 1.02), (0.90, 0.055, 0.42), mats["mahogany"])
        # Flush-deck mahogany skylight coaming box sitting directly on the pale narrow-plank teak deck
        for side in (-1, 1):
            cy.add_box(f"TuigaSkyCoam_{side}", (side * 0.44, -1.65, 0.95), (0.052, 1.46, 0.22), mats["mahogany"])
        cy.add_box("TuigaSkyFwd", (0.0, -0.92, 0.95), (0.92, 0.052, 0.22), mats["mahogany"])
        cy.add_box("TuigaSkyAft", (0.0, -2.38, 0.95), (0.92, 0.052, 0.22), mats["mahogany"])
        # Signature Monaco white-and-red racing lifebuoy resting flat on the port teak deck + brass nameplate
        cy.add_lifebuoy("TuigaLifebuoy", (-0.96, -2.55, fife_sheer_z(-2.55) + 0.108), (0.0, 0.07, 0.0), mats, radius=0.19, tube=0.04)
        cy.add_box("FifePlaqueFrame_C", (0.0, -2.91, 1.08), (0.34, 0.016, 0.14), mats["brass"])
        add_cabin_plaque("FifePlaqueText_C", 0.0, -2.90, 1.08, 0.31, 0.115, mats["transom_name"])

    else:
        # PEN DUICK (1898 — Fairlie Plan Fife): Raised varnished mahogany companionway doghouse (-4.14 .. -2.95)
        # flowing directly into a raised multi-pane mahogany butterfly skylight with brass bars (-2.95 .. -1.05)!
        for side in (-1, 1):
            cy.add_box(f"PenCompSide_{side}", (side * 0.44, -3.54, 1.04), (0.058, 1.22, 0.46), mats["mahogany"])
            cy.add_box(f"PenHatchRail_{side}", (side * 0.44, -3.54, 1.27), (0.074, 1.26, 0.038), mats["mahogany"])
            cy.add_box(f"FifeDoorJamb_{side}", (side * 0.39, -4.14, 0.94), (0.048, 0.075, 0.64), mats["mahogany"])
            # Sculpted mahogany cheek wings flanking the doghouse
            cy.add_box(f"PenCheekWing_{side}", (side * 0.56, -4.02, 0.98), (0.22, 0.24, 0.24), mats["mahogany"])
            # Raised skylight coaming directly forward of the companionway
            cy.add_box(f"PenSkyCoam_{side}", (side * 0.43, -2.00, 0.99), (0.055, 1.90, 0.28), mats["mahogany"])
            cy.add_bar(f"PenSkyGrab_{side}", (side * 0.48, -2.85, 1.15), (side * 0.48, -1.15, 1.15), 0.014, 0.014, mats["brass"], segments=8)
        cy.add_box("PenSkyFwd", (0.0, -1.05, 0.99), (0.90, 0.055, 0.28), mats["mahogany"])
        cy.add_box("PenCompFwd", (0.0, -2.95, 1.02), (0.90, 0.055, 0.42), mats["mahogany"])
        for p_tag, px in (("L", -0.56), ("R", 0.56)):
            cy.add_box(f"FifePlaqueFrame_{p_tag}", (px, -4.15, 1.02), (0.20, 0.016, 0.10), mats["brass"])
            add_cabin_plaque(f"FifePlaqueText_{p_tag}", px, -4.16, 1.02, 0.18, 0.085, mats["transom_name"])

    # Clean dark shadowed mahogany cabin interior + 5 descending companionway stairs right inside the doors (-4.14 -> -3.00)!
    # NO sunlit teak deck slab ever blocks or protrudes into the open doorway!
    cy.add_box("FifeCabinSole", (0.0, -2.40, -0.02), (0.76, 3.55, 0.04), mats["cabin_sole"])
    cy.add_box("FifeCabinFwdWall", (0.0, -0.60, 0.40), (0.76, 0.05, 0.84), mats["cabin_dark"])
    for side in (-1, 1):
        cy.add_box(f"FifeCabinSideWall_{side}", (side * 0.38, -2.40, 0.40), (0.05, 3.55, 0.84), mats["cabin_dark"])
    cy.add_box("FifeCabinTable", (0.0, -1.55, 0.32), (0.40, 0.85, 0.04), mats["mahogany"])
    cy.add_bar("CabinLampGlow", (0.30, -1.25, 0.64), (0.30, -1.25, 0.74), 0.028, 0.020, mats["brass_lamp_glow"], segments=10)
    # Crisp mahogany washboard threshold sill at the forward cockpit bulkhead (y = -4.14)
    cy.add_box("FifeCompSill", (0.0, -4.14, 0.61), (0.72, 0.055, 0.11), mats["mahogany"])
    # 5 wide mahogany & brass-nosed companionway steps descending cleanly straight from the doorway (-3.98) down to the cabin sole
    for si in range(5):
        sy = -3.98 + si * 0.19
        sz_s = 0.52 - si * 0.13
        cy.add_box(f"FifeStep_{si}", (0.0, sy, sz_s), (0.60, 0.16, 0.030), mats["mahogany"])
        cy.add_box(f"FifeStepTrim_{si}", (0.0, sy - 0.078, sz_s + 0.010), (0.60, 0.014, 0.014), mats["brass"])
        cy.add_box(f"FifeStepRiser_{si}", (0.0, sy + 0.075, sz_s - 0.065), (0.58, 0.022, 0.125), mats["cabin_dark"])
    for side in (-1, 1):
        cy.add_bar(f"FifeLadderRail_{side}", (side * 0.30, -4.08, 0.68), (side * 0.30, -3.12, 0.00), 0.022, 0.022, mats["mahogany"], segments=8)

    # Racing Forehatch (Pen Duick carries dark tanbark-canvas cover matching pilot heritage)
    cy.add_box("FifeForehatchFrame", (0.0, 4.10, 1.18), (0.72, 0.68, 0.14), mats["mahogany"])
    cy.add_box(
        "FifeForehatchLid",
        (0.0, 4.10, 1.26),
        (0.76, 0.72, 0.048),
        mats["tanbark_canvas"] if deck_style == "pen_duick" else mats["teak"],
    )

    # Mast Partners & Fife Pinrail around Mainmast (y = +2.45)
    sz_m = fife_sheer_z(2.45) + 0.02
    cy.add_bar("MastBoot", (0.0, 2.45, sz_m), (0.0, 2.43, sz_m + 0.28), 0.19, 0.15, mats["mahogany"], segments=18)
    cy.add_box("PinRailBar", (0.0, 2.15, sz_m + 0.36), (0.86, 0.09, 0.045), mats["mahogany"])
    for sx in (-0.34, 0.34):
        cy.add_box(f"PinRailPost_{sx:.2f}", (sx, 2.15, sz_m + 0.20), (0.05, 0.07, 0.32), mats["mahogany"])

    # Forward Capstan Windlass (CapstanDrumPivot) & Anchor (AnchorObj)
    cap_piv = bpy.data.objects.new("CapstanDrumPivot", None)
    cap_piv.location = (0.0, 6.20, 1.22)
    bpy.context.collection.objects.link(cap_piv)
    cy.add_bar("CapstanBody", (0.0, 0.0, 0.0), (0.0, 0.0, 0.30), 0.13, 0.10, mats["brass"], segments=18, parent=cap_piv)
    cy.add_bar("CapstanCrown", (0.0, 0.0, 0.30), (0.0, 0.0, 0.36), 0.145, 0.135, mats["brass"], segments=18, parent=cap_piv)

    anchor_obj = bpy.data.objects.new("AnchorObj", None)
    anchor_obj.location = (0.50, 5.75, 1.26)
    bpy.context.collection.objects.link(anchor_obj)
    cy.add_bar("AnchorShank", (0, 0.42, 0.04), (0, -0.52, 0.04), 0.028, 0.036, mats["iron"], segments=8, parent=anchor_obj)
    cy.add_bar("AnchorStock", (-0.32, 0.34, 0.04), (0.32, 0.34, 0.04), 0.018, 0.018, mats["iron"], segments=8, parent=anchor_obj)
    cy.add_bar("AnchorArmL", (0, -0.52, 0.04), (-0.26, -0.24, 0.06), 0.026, 0.013, mats["iron"], segments=8, parent=anchor_obj)
    cy.add_bar("AnchorArmR", (0, -0.52, 0.04), (0.26, -0.24, 0.06), 0.026, 0.013, mats["iron"], segments=8, parent=anchor_obj)

    # Helm Station: Ship's Wheel + Brass Binnacle (Tuiga / The Lady Anne) OR Binnacle only for Tiller (Pen Duick)
    if helm_type == "wheel":
        ped_y = -5.50
        cy.add_box("FifePedestalBase", (0.0, ped_y, 0.62), (0.26, 0.26, 0.14), mats["mahogany"])
        cy.add_bar("FifePedestalCol", (0.0, ped_y, 0.68), (0.0, ped_y, 1.42), 0.095, 0.085, mats["mahogany"], segments=18)
        cy.add_bar("FifeGearBox", (0.0, ped_y - 0.19, 1.36), (0.0, ped_y + 0.09, 1.36), 0.050, 0.064, mats["brass"], segments=16)
        cy.add_bar("FifeBinnacleRing", (0.0, ped_y, 1.42), (0.0, ped_y, 1.54), 0.118, 0.118, mats["brass"], segments=22)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.118, location=(0.0, ped_y, 1.54))
        hood = bpy.context.active_object
        hood.name = "FifeBinnacleHood"
        for p in hood.data.polygons:
            p.use_smooth = True
        hood.data.materials.append(mats["brass"])

        wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
        wheel_piv.location = (0.0, ped_y - 0.19, 1.36)
        bpy.context.collection.objects.link(wheel_piv)
        cy.add_bar("WheelHubShaft", (0.0, -0.05, 0.0), (0.0, 0.05, 0.0), 0.058, 0.058, mats["brass"], segments=16, parent=wheel_piv)
        bpy.ops.mesh.primitive_torus_add(
            major_segments=36, minor_segments=12, major_radius=0.40, minor_radius=0.023,
            location=(0.0, 0.0, 0.0), rotation=(math.pi * 0.5, 0.0, 0.0),
        )
        rim = bpy.context.active_object
        rim.name = "WheelMahoganyRim"
        for p in rim.data.polygons:
            p.use_smooth = True
        rim.data.materials.append(mats["mahogany"])
        rim.parent = wheel_piv

        bpy.ops.mesh.primitive_torus_add(
            major_segments=36, minor_segments=10, major_radius=0.375, minor_radius=0.010,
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
            cy.add_bar(f"WheelSpoke_{si}", (ca * 0.05, 0.0, sa * 0.05), (ca * 0.40, 0.0, sa * 0.40), 0.016, 0.012, mats["mahogany"], segments=10, parent=wheel_piv)
            cy.add_bar(f"WheelGrip_{si}", (ca * 0.40, 0.0, sa * 0.40), (ca * 0.50, 0.0, sa * 0.50), 0.014, 0.018, mats["spruce"], segments=10, parent=wheel_piv)
    else:
        # Pen Duick: unobstructed open racing cockpit (no tall center pole blocking the tiller or companionway!)
        # Compact brass dome compass mounted cleanly on the port forward doghouse cheek
        cy.add_bar("BinnacleBase", (-0.56, -4.04, 1.10), (-0.56, -4.04, 1.16), 0.072, 0.068, mats["brass"], segments=18)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=10, radius=0.068, location=(-0.56, -4.04, 1.16))
        hood = bpy.context.active_object
        hood.name = "BinnacleHood"
        for p in hood.data.polygons:
            p.use_smooth = True
        hood.data.materials.append(mats["brass"])


def build_fife_rig_and_spurs(mats):
    # Tall raked Main Mast: deck (0, 2.45, 1.05) -> cap (0, 1.70, 17.30)
    th.make_spar("MainMast", (0, 2.45, 1.05), (0, 1.70, 17.30), 0.148, 0.092, mats["spruce"], segments=20)
    # Towering Fidded Topmast: (0, 1.82, 15.20) -> truck (0, 1.42, 23.20)
    th.make_spar("TopMast", (0, 1.82, 15.20), (0, 1.42, 23.20), 0.072, 0.036, mats["spruce"], segments=16)

    # Wide Fife racing Crosstrees at z = 15.65
    th.make_spar("Crosstrees", (-1.05, 1.78, 15.65), (1.05, 1.78, 15.65), 0.044, 0.044, mats["spruce"], segments=10)
    th.make_spar("MastCap", (0, 1.70, 17.15), (0, 1.70, 17.32), 0.128, 0.128, mats["iron"], segments=14)

    # 22 wooden Mast Hoops along luff z = 2.40 .. 14.50
    for i in range(22):
        t = i / 21.0
        z = 2.40 + t * 12.10
        y = 2.38 - t * 0.56
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.168 - t * 0.042, minor_radius=0.014, location=(0, y, z), rotation=(0.045, 0, 0),
        )
        hoop = bpy.context.active_object
        hoop.name = f"MastHoop_{i}"
        hoop.data.materials.append(mats["mahogany"])

    # Long Racing Bowsprit: heel (0, 6.60, 1.36) -> tip (0, 14.10, 2.25)
    th.make_spar("Bowsprit", (0, 6.60, 1.36), (0, 14.10, 2.25), 0.136, 0.070, mats["spruce"], segments=16)
    th.make_spar("GammonIron", (0, 9.42, 1.66), (0, 9.54, 1.68), 0.126, 0.126, mats["iron"], segments=12)

    # Standing rigging: 4 shrouds per side + ratlines + topmast diamond shrouds
    chainplate_ys = [2.62, 2.34, 2.06, 1.78]
    hounds_p = (0, 1.78, 15.80)
    for side in (-1, 1):
        for idx, cy_pos in enumerate(chainplate_ys):
            hb = fife_half_beam(cy_pos)
            sz = fife_sheer_z(cy_pos) + 0.08
            th.make_spar(f"Shroud_{side}_{idx}", (side * (hb - 0.04), cy_pos, sz), (side * 0.08, hounds_p[1] - idx * 0.04, hounds_p[2]), 0.011, 0.011, mats["rigging"], segments=6)

        hb0, sz0 = fife_half_beam(chainplate_ys[0]), fife_sheer_z(chainplate_ys[0]) + 0.08
        hb3, sz3 = fife_half_beam(chainplate_ys[3]), fife_sheer_z(chainplate_ys[3]) + 0.08
        for r in range(24):
            frac = 0.05 + 0.87 * (r / 23.0)
            p_f = (side * (hb0 - 0.04) * (1 - frac) + side * 0.08 * frac, chainplate_ys[0] * (1 - frac) + hounds_p[1] * frac, sz0 * (1 - frac) + hounds_p[2] * frac)
            p_a = (side * (hb3 - 0.04) * (1 - frac) + side * 0.08 * frac, chainplate_ys[3] * (1 - frac) + (hounds_p[1] - 0.10) * frac, sz3 * (1 - frac) + hounds_p[2] * frac)
            th.make_spar(f"Ratline_{side}_{r}", p_f, p_a, 0.007, 0.007, mats["rope"], segments=5)

        hb_mid, sz_mid = fife_half_beam(2.20), fife_sheer_z(2.20) + 0.08
        th.make_spar(f"TopShroudLow_{side}", (side * (hb_mid - 0.04), 2.20, sz_mid), (side * 1.02, 1.78, 15.65), 0.009, 0.009, mats["rigging"], segments=6)
        th.make_spar(f"TopShroudHi_{side}", (side * 1.02, 1.78, 15.65), (side * 0.04, 1.44, 22.85), 0.009, 0.009, mats["rigging"], segments=6)

        hb_bow, sz_bow = fife_half_beam(8.10), fife_sheer_z(8.10) + 0.06
        th.make_spar(f"WhiskerStay_{side}", (side * hb_bow, 8.10, sz_bow), (0, 13.90, 2.20), 0.0085, 0.0085, mats["rigging"], segments=6)

    th.make_spar("Bobstay", (0, 7.65, 0.06), (0, 13.95, 2.18), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("Forestay", (0, 9.30, 1.42), (0, 1.82, 15.05), 0.013, 0.013, mats["rigging"], segments=6)
    th.make_spar("Jibstay", (0, 11.90, 1.98), (0, 1.72, 16.90), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("TopmastStay", (0, 14.00, 2.23), (0, 1.44, 22.85), 0.010, 0.010, mats["rigging"], segments=6)


def build_fife_articulated_parts(mats, helm_type: str, deck_style: str = "tuiga"):
    # 1. BoomPivot at (0, +2.28, 2.10) extending aft along local -Y for 11.80 m
    boom_piv = bpy.data.objects.new("BoomPivot", None)
    boom_piv.location = (0.0, 2.28, 2.10)
    bpy.context.collection.objects.link(boom_piv)
    cy.add_bar("BoomSpar", (0, 0, 0), (0, -11.80, 0.20), 0.094, 0.064, mats["spruce"], segments=16, parent=boom_piv)
    cy.add_bar("Gooseneck", (0, 0.06, 0), (0, -0.14, 0), 0.08, 0.08, mats["brass"], segments=10, parent=boom_piv)
    cy.add_bar("BoomSheetBlock", (0, -8.50, 0.12), (0, -8.50, -0.04), 0.054, 0.046, mats["mahogany"], segments=10, parent=boom_piv)

    # 2. GaffPivot at (0, +2.28, 2.65) extending aft along local -Y for 8.10 m
    gaff_piv = bpy.data.objects.new("GaffPivot", None)
    gaff_piv.location = (0.0, 2.28, 2.65)
    bpy.context.collection.objects.link(gaff_piv)
    cy.add_bar("GaffSpar", (0, 0, 0), (0, -8.10, 0), 0.080, 0.048, mats["spruce"], segments=14, parent=gaff_piv)
    cy.add_bar("GaffJawPort", (-0.11, -0.25, 0), (-0.14, 0.24, 0), 0.034, 0.026, mats["mahogany"], segments=8, parent=gaff_piv)
    cy.add_bar("GaffJawStbd", (0.11, -0.25, 0), (0.14, 0.24, 0), 0.034, 0.026, mats["mahogany"], segments=8, parent=gaff_piv)

    # 3. RudderAssembly at (0, -6.70, 0.06) tilted along FIFE_STERN_RAKE
    rudder_piv_pos = Vector((0.0, FIFE_STERN_WL_Y, FIFE_STERN_WL_Z))
    rudder_piv = bpy.data.objects.new("RudderAssembly", None)
    rudder_piv.location = rudder_piv_pos
    rudder_piv.rotation_euler = (FIFE_STERN_RAKE, 0.0, 0.0)
    bpy.context.collection.objects.link(rudder_piv)

    bm_r = bmesh.new()
    verts_l = [
        bm_r.verts.new((-0.046, -0.02, 0.62)),
        bm_r.verts.new((-0.038, -0.22, 0.02)),
        bm_r.verts.new((-0.032, -0.78, -0.25)),
        bm_r.verts.new((-0.028, -0.95, -1.05)),
        bm_r.verts.new((-0.032, -0.78, -2.42)),
        bm_r.verts.new((-0.048, -0.03, -2.54)),
        bm_r.verts.new((-0.046, -0.02, -1.58)),
        bm_r.verts.new((-0.042, -0.18, -1.42)),
        bm_r.verts.new((-0.040, -0.24, -1.20)),
        bm_r.verts.new((-0.042, -0.18, -0.98)),
        bm_r.verts.new((-0.046, -0.02, -0.82)),
    ]
    verts_r = [bm_r.verts.new((-v.co.x, v.co.y, v.co.z)) for v in verts_l]
    bm_r.faces.new(verts_l)
    bm_r.faces.new(list(reversed(verts_r)))
    for i in range(len(verts_l)):
        inext = (i + 1) % len(verts_l)
        bm_r.faces.new((verts_l[i], verts_r[i], verts_r[inext], verts_l[inext]))
    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    m_rud = bpy.data.meshes.new("FifeRudderMesh")
    bm_r.to_mesh(m_rud)
    bm_r.free()
    o_rud = bpy.data.objects.new("RudderBlade", m_rud)
    o_rud.data.materials.append(mats["antifouling"])
    o_rud.parent = rudder_piv
    bpy.context.collection.objects.link(o_rud)

    if helm_type == "tiller":
        rake_inv = Euler((FIFE_STERN_RAKE, 0.0, 0.0), "XYZ").to_matrix().inverted()
        def w2r(pt):
            return rake_inv @ (Vector(pt) - rudder_piv_pos)

        r_post = th.make_spar("RudderHeadPost", w2r((0, -6.58, 0.82)), w2r((0, -6.55, 1.38)), 0.056, 0.050, mats["brass"], segments=12)
        r_post.parent = rudder_piv
        t_segs = [w2r((0, -6.55, 1.34)), w2r((0, -5.85, 1.38)), w2r((0, -4.95, 1.35))]
        t_rad = [0.046, 0.036, 0.026]
        for i in range(len(t_segs) - 1):
            ts = th.make_spar(f"TillerSeg_{i}", t_segs[i], t_segs[i + 1], t_rad[i], t_rad[i + 1], mats["mahogany"], segments=12)
            ts.parent = rudder_piv

        helm_hand = bpy.data.objects.new("HelmHandGroup", None)
        helm_hand.location = w2r((0.0, -5.12, 1.35))
        helm_hand.rotation_euler = (-FIFE_STERN_RAKE, 0.0, 0.0)
        helm_hand.parent = rudder_piv
        bpy.context.collection.objects.link(helm_hand)
        for p_n, loc, sc, rot, mat in (
            ("HandWrist", (0.09, -0.025, 0.016), (0.046, 0.034, 0.024), (0.1, -0.25, -0.45), mats["glove_leather"]),
            ("HandPalm", (0.022, 0.004, 0.024), (0.042, 0.044, 0.024), (0.0, 0.35, -0.18), mats["glove_leather"]),
            ("HandKnuckles", (-0.014, 0.005, 0.032), (0.022, 0.044, 0.018), (0.0, 0.15, 0.0), mats["glove_leather"]),
            ("HandThumb", (0.026, 0.032, 0.028), (0.014, 0.024, 0.012), (0.2, 0.0, 0.45), mats["skin"]),
        ):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1.0, location=loc, rotation=rot)
            o = bpy.context.active_object
            o.name = p_n
            o.scale = sc
            for p in o.data.polygons:
                p.use_smooth = True
            o.data.materials.append(mat)
            o.parent = helm_hand

    # 4. Sculpted Classic Bronze Racing Winches & Aft Traveler (same exact drum names for JS animation!)
    if deck_style == "tuiga":
        # Tuiga (1909): famously sailed WITHOUT modern winches — classic bronze horn cleats on coaming caps instead!
        for cx, cy_c in ((0.72, -4.55), (0.72, -5.20), (-0.72, -4.55), (-0.72, -5.20)):
            cy.add_box(f"TuigaCleatBase_{cx:.2f}_{cy_c:.2f}", (cx, cy_c, 1.18), (0.04, 0.14, 0.028), mats["brass"])
            cy.add_bar(f"TuigaCleatHorn_{cx:.2f}_{cy_c:.2f}", (cx, cy_c - 0.12, 1.21), (cx, cy_c + 0.12, 1.21), 0.014, 0.014, mats["brass"], segments=8)
    else:
        cy.add_sculpted_winch("WinchStbdJib", (0.74, -4.55, 1.18), mats, scale=0.92, add_outboard_knee=True)
        cy.add_sculpted_winch("WinchStbdStay", (0.74, -5.20, 1.18), mats, scale=0.92, add_outboard_knee=True)
        cy.add_sculpted_winch("WinchPortJib", (-0.74, -4.55, 1.18), mats, scale=0.92, add_outboard_knee=True)
        cy.add_sculpted_winch("WinchPortStay", (-0.74, -5.20, 1.18), mats, scale=0.92, add_outboard_knee=True)
        cy.add_sculpted_winch("MainsheetWinch", (0.34, -6.25, 1.24), mats, scale=0.88, add_outboard_knee=False)

    for side in (-1, 1):
        for fname, fy, fx in (("StayLead", -2.20, 1.40), ("JibLead", -3.20, 1.40), ("FlyingJibLead", -4.30, 1.30)):
            sz_l = fife_sheer_z(fy) + 0.06
            th.make_spar(f"{fname}Pad_{side}", (side * fx, fy - 0.07, sz_l), (side * fx, fy + 0.07, sz_l), 0.042, 0.042, mats["mahogany"], segments=8)
            th.make_spar(f"{fname}Block_{side}", (side * fx, fy, sz_l), (side * fx, fy, sz_l + 0.08), 0.032, 0.032, mats["brass"], segments=10)

    th.make_spar("AftTravelerBar", (-0.52, -6.32, 1.20), (0.52, -6.32, 1.20), 0.013, 0.013, mats["iron"], segments=8)
    th.make_spar("AftTravelerBlock", (0.0, -6.32, 1.20), (0.0, -6.32, 1.30), 0.040, 0.036, mats["mahogany"], segments=10)

    # 5. Articulated Companionway Doors, Sliding Hatch & Butterfly Skylight (matched to each boat's deck plan!)
    def add_pivot_box(name, parent_obj, loc, scale, mat, rot=(0, 0, 0)):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        o.name = name
        o.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        o.data.materials.append(mat)
        o.parent = parent_obj
        o.location = loc
        o.rotation_euler = rot
        return o

    # Tall double paneled mahogany doors right at the forward cockpit bulkhead (y = -4.14)
    for door_side, pivot_x, sgn in (("Port", -0.38, 1.0), ("Stbd", 0.38, -1.0)):
        dp = bpy.data.objects.new(f"CompanionwayDoor{door_side}", None)
        dp.location = (pivot_x, -4.14, 0.90)
        bpy.context.collection.objects.link(dp)
        add_pivot_box(f"DoorPanel_{door_side}", dp, (sgn * 0.19, 0.0, 0.0), (0.37, 0.032, 0.58), mats["mahogany"])
        add_pivot_box(f"DoorBrassHinge_{door_side}", dp, (sgn * 0.04, -0.018, 0.18), (0.06, 0.012, 0.024), mats["brass"])

    hatch_z = 1.29 if deck_style == "pen_duick" else 1.25 if deck_style == "tuiga" else 1.28
    hatch_slide = bpy.data.objects.new("CompanionwayHatchSlide", None)
    hatch_slide.location = (0.0, -3.54, hatch_z)
    bpy.context.collection.objects.link(hatch_slide)
    add_pivot_box("HatchRoofMain", hatch_slide, (0.0, 0.0, 0.0), (0.86, 1.18, 0.038), mats["mahogany"])

    sky_slope = 0.34
    sky_y = -1.65 if deck_style == "tuiga" else -2.00 if deck_style == "pen_duick" else -1.65
    sky_len = 1.42 if deck_style == "tuiga" else 1.82 if deck_style == "pen_duick" else 1.38
    sky_base_z = 1.06 if deck_style == "tuiga" else 1.12 if deck_style == "pen_duick" else 1.38
    sky_ridge_z = sky_base_z + math.tan(sky_slope) * 0.42
    # Watertight triangular mahogany gables at front & aft ends rising up to the central skylight hinge ridge
    cy.add_skylight_gables(
        "FifeSkyGable",
        sky_y,
        sky_len + 0.04,
        0.435,
        sky_base_z - 0.015,
        sky_ridge_z + 0.018,
        mats["mahogany"],
    )
    cos_s, sin_s = math.cos(sky_slope), math.sin(sky_slope)
    for wing_side, pivot_x, xs in (("Port", -0.032, -1.0), ("Stbd", 0.032, 1.0)):
        wp = bpy.data.objects.new(f"SkylightWing{wing_side}", None)
        wp.location = (pivot_x, sky_y, sky_ridge_z)
        bpy.context.collection.objects.link(wp)
        wrot = (0.0, xs * sky_slope, 0.0)
        add_pivot_box(f"SkyFrame_{wing_side}", wp, (xs * 0.21 * cos_s, 0.0, -0.21 * sin_s), (0.42, sky_len, 0.032), mats["mahogany"], rot=wrot)
        add_pivot_box(f"SkyGlass_{wing_side}_0", wp, (xs * 0.21 * cos_s, -sky_len * 0.23, -0.21 * sin_s + 0.008), (0.32, sky_len * 0.40, 0.018), mats["glass"], rot=wrot)
        add_pivot_box(f"SkyGlass_{wing_side}_1", wp, (xs * 0.21 * cos_s, +sky_len * 0.23, -0.21 * sin_s + 0.008), (0.32, sky_len * 0.40, 0.018), mats["glass"], rot=wrot)
        # Authentic brass protective skylight bars!
        for bi in (-1, 0, 1):
            add_pivot_box(f"SkyBrassBar_{wing_side}_{bi}", wp, (xs * (0.12 + bi * 0.07) * cos_s, 0.0, -(0.12 + bi * 0.07) * sin_s + 0.022), (0.010, sky_len * 0.92, 0.010), mats["brass"], rot=wrot)


def export_fife_yacht(
    filename: str,
    name_text: str,
    topsides_rgb: tuple[float, float, float],
    antifoul_rgb: tuple[float, float, float],
    boottop_rgb: tuple[float, float, float],
    cove_rgb: tuple[float, float, float],
    teak_rgb: tuple[float, float, float],
    furled_sail_rgb: tuple[float, float, float],
    trim_wood_rgb: tuple[float, float, float],
    transom_bg_rgb: tuple[float, float, float],
    helm_type: str,
    deck_style: str,
    wood_grain_hull: bool = False,
):
    th.clear_scene()
    mats = create_fife_materials(
        name_text=name_text,
        topsides_rgb=topsides_rgb,
        antifoul_rgb=antifoul_rgb,
        boottop_rgb=boottop_rgb,
        cove_rgb=cove_rgb,
        teak_rgb=teak_rgb,
        furled_sail_rgb=furled_sail_rgb,
        trim_wood_rgb=trim_wood_rgb,
        transom_bg_rgb=transom_bg_rgb,
        wood_grain_hull=wood_grain_hull,
    )
    build_fife_hull(mats, wood_grain_hull=wood_grain_hull)
    build_fife_deck_and_cockpit(mats, helm_type=helm_type, deck_style=deck_style)
    build_fife_rig_and_spurs(mats)
    build_fife_articulated_parts(mats, helm_type=helm_type, deck_style=deck_style)

    out_path = os.path.join(OUT_DIR, filename)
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
    blend_name = os.path.splitext(filename)[0] + ".blend"
    blend_path = os.path.join(blend_dir, blend_name)
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print(f"Saved {name_text} BLEND -> {blend_path}")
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
    print(f"Exported {name_text} ({os.path.getsize(out_path):,} bytes) -> {out_path}")


def main():
    # 1. TUIGA (1909, 15m JI, William Fife III — White hull, white coachroof, lifebuoy, ship's wheel)
    export_fife_yacht(
        filename="tuiga.glb",
        name_text="TUIGA",
        topsides_rgb=(0.95, 0.945, 0.92),
        antifoul_rgb=(0.04, 0.25, 0.16),
        boottop_rgb=(0.05, 0.05, 0.06),
        cove_rgb=(0.90, 0.72, 0.24),
        teak_rgb=(0.74, 0.64, 0.46),
        furled_sail_rgb=(0.95, 0.91, 0.80),
        trim_wood_rgb=(0.40, 0.14, 0.05),
        transom_bg_rgb=(0.40, 0.14, 0.05),
        helm_type="wheel",
        deck_style="tuiga",
        wood_grain_hull=False,
    )

    # 2. THE LADY ANNE (1912, 15m JI, William Fife III — Varnished mahogany hull, canvas coachroof, cowl vents, ship's wheel)
    export_fife_yacht(
        filename="lady_anne.glb",
        name_text="THE LADY ANNE",
        topsides_rgb=(0.39, 0.13, 0.05),
        antifoul_rgb=(0.04, 0.24, 0.15),
        boottop_rgb=(0.92, 0.92, 0.89),
        cove_rgb=(0.92, 0.75, 0.26),
        teak_rgb=(0.70, 0.58, 0.40),
        furled_sail_rgb=(0.93, 0.89, 0.78),
        trim_wood_rgb=(0.42, 0.15, 0.06),
        transom_bg_rgb=(0.36, 0.12, 0.04),
        helm_type="wheel",
        deck_style="lady_anne",
        wood_grain_hull=True,
    )

    # 3. PEN DUICK (1898, Plan William Fife III — Gloss black hull & coamings, tanbark forehatch, racing tiller)
    export_fife_yacht(
        filename="pen_duick.glb",
        name_text="PEN DUICK",
        topsides_rgb=(0.042, 0.046, 0.056),
        antifoul_rgb=(0.46, 0.09, 0.075),
        boottop_rgb=(0.92, 0.92, 0.89),
        cove_rgb=(0.90, 0.72, 0.24),
        teak_rgb=(0.60, 0.50, 0.36),
        furled_sail_rgb=(0.90, 0.86, 0.75),
        trim_wood_rgb=(0.36, 0.13, 0.05),
        transom_bg_rgb=(0.06, 0.06, 0.08),
        helm_type="tiller",
        deck_style="pen_duick",
        wood_grain_hull=False,
    )


if __name__ == "__main__":
    main()
