import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix, Euler

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_DIR = os.path.join(ROOT_DIR, "assets")
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "tally_ho.glb")
OUT_BLEND = os.path.join(ASSETS_DIR, "tally_ho.blend")

os.makedirs(ASSETS_DIR, exist_ok=True)
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_image_from_array(name: str, rgb: np.ndarray) -> bpy.types.Image:
    """rgb shape: (H, W, 3) float32 in [0, 1]."""
    h, w, _ = rgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)
    img = bpy.data.images.new(name, width=w, height=h, alpha=False, float_buffer=False)
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def generate_textures():
    rng = np.random.default_rng(42)

    # 1. Teak deck texture (planks along V / Y, caulking seams along U / X)
    w, h = 512, 512
    u = np.linspace(0, 1, w, endpoint=False)[None, :]
    v = np.linspace(0, 1, h, endpoint=False)[:, None]
    planks = 20
    plank_idx = np.floor(u * planks)
    plank_frac = (u * planks) - plank_idx
    seam_u = (plank_frac < 0.07) | (plank_frac > 0.93)
    # Staggered butt joints
    butt_offset = ((plank_idx * 0.37) % 1.0)
    v_shifted = (v * 3.0 + butt_offset) % 1.0
    seam_v = v_shifted < 0.015
    caulk = seam_u | seam_v

    # Warm golden-blonde teak tones with crisp wood grain (matching Photos 1 & 2)
    plank_var = 0.92 + 0.14 * np.sin(plank_idx * 2.17 + 0.5)
    grain = 0.038 * np.sin(v * 90.0 + np.sin(u * 240.0 + plank_idx) * 1.4) + 0.020 * rng.normal(0, 1, (h, w))
    teak_r = np.where(caulk, 0.06, np.clip(0.68 * plank_var + grain, 0.36, 0.86))
    teak_g = np.where(caulk, 0.06, np.clip(0.51 * plank_var + grain * 0.85, 0.25, 0.69))
    teak_b = np.where(caulk, 0.05, np.clip(0.32 * plank_var + grain * 0.55, 0.14, 0.46))
    img_teak = make_image_from_array("TeakDeckTex", np.stack([teak_r, teak_g, teak_b], axis=-1))

    # 1b. White painted tongue-and-groove interior paneling (companionway trunk, inner skylight & bulwarks)
    pw, ph = 256, 256
    pu = np.linspace(0, 1, pw, endpoint=False)[None, :]
    pv = np.linspace(0, 1, ph, endpoint=False)[:, None]
    groove = np.abs(((pu * 14.0) % 1.0) - 0.5) * 2.0
    bevel = np.where(groove > 0.86, 0.72, 0.95)
    p_noise = 0.012 * rng.normal(0, 1, (ph, pw))
    pan_r = np.clip(bevel * 0.94 + p_noise, 0.55, 0.98)
    pan_g = np.clip(bevel * 0.94 + p_noise, 0.55, 0.98)
    pan_b = np.clip(bevel * 0.91 + p_noise, 0.52, 0.96)
    img_panel = make_image_from_array("WhitePanelTex", np.stack([pan_r, pan_g, pan_b], axis=-1))

    # 2. Varnished Mahogany texture (transom, coamings, skylight, tiller)
    mah_grain = 0.055 * np.sin(v * 45.0 + 3.0 * np.sin(u * 25.0)) + 0.02 * np.sin(u * 160.0)
    mah_r = np.clip(0.42 + mah_grain, 0.18, 0.62)
    mah_g = np.clip(0.16 + mah_grain * 0.55, 0.05, 0.32)
    mah_b = np.clip(0.07 + mah_grain * 0.3, 0.02, 0.16)
    img_mah = make_image_from_array("MahoganyTex", np.stack([mah_r, mah_g, mah_b], axis=-1))

    # 3. Spruce spar texture (mast, boom, gaff, bowsprit)
    sp_grain = 0.045 * np.sin(u * 120.0 + 2.0 * np.sin(v * 18.0)) + 0.02 * np.sin(v * 65.0)
    sp_r = np.clip(0.72 + sp_grain, 0.45, 0.88)
    sp_g = np.clip(0.50 + sp_grain * 0.8, 0.30, 0.68)
    sp_b = np.clip(0.24 + sp_grain * 0.45, 0.12, 0.38)
    img_spruce = make_image_from_array("SpruceSparTex", np.stack([sp_r, sp_g, sp_b], axis=-1))

    # 4. Carvel hull painted texture: green antifouling (z < 0.10), black boot-top (0.10..0.18), white carvel above
    # UV v = (z + 2.2) / 4.2 -> pixel row
    cw, ch = 512, 1024
    cu = np.linspace(0, 1, cw, endpoint=False)[None, :]
    cv = np.linspace(0, 1, ch, endpoint=False)[:, None]
    cz = cv * 4.2 - 2.2
    carvel_planks = 56
    cf = (cv * carvel_planks) % 1.0
    c_seam = (cf < 0.045) & (cz >= 0.18)
    c_noise = 0.010 * rng.normal(0, 1, (ch, cw))

    is_antifoul = cz < 0.10
    is_boottop = (cz >= 0.10) & (cz < 0.18)

    cw_r = np.where(is_antifoul, 0.04 + c_noise * 0.5, np.where(is_boottop, 0.04, np.where(c_seam, 0.80, 0.94 + c_noise)))
    cw_g = np.where(is_antifoul, 0.25 + c_noise * 0.5, np.where(is_boottop, 0.04, np.where(c_seam, 0.80, 0.935 + c_noise)))
    cw_b = np.where(is_antifoul, 0.17 + c_noise * 0.5, np.where(is_boottop, 0.05, np.where(c_seam, 0.78, 0.91 + c_noise)))
    img_carvel = make_image_from_array("CarvelWhiteTex", np.stack([cw_r, cw_g, cw_b], axis=-1))

    # 5. Transom nameplate ("TALLY HO" gold lettering on varnished mahogany)
    nw, nh = 512, 256
    nu = np.linspace(0, 1, nw)[None, :]
    nv = np.linspace(0, 1, nh)[:, None]
    ngrain = 0.045 * np.sin(nu * 32.0 + 2.5 * np.sin(nv * 20.0))
    name_rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    name_rgb[:, :, 0] = np.clip(0.40 + ngrain, 0.18, 0.58)
    name_rgb[:, :, 1] = np.clip(0.15 + ngrain * 0.5, 0.05, 0.28)
    name_rgb[:, :, 2] = np.clip(0.06 + ngrain * 0.25, 0.02, 0.14)

    # Crisp 5x7 bitmap font for "TALLY HO"
    glyphs = {
        "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
        "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
        "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
        "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
        "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
        "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
        " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    }
    # Place "TALLY HO" cleanly on port side of transom (matching real Tally Ho photo)
    text = "TALLY HO"
    scale_x, scale_y = 4, 6
    total_px_w = len(text) * 6 * scale_x
    start_x = 34
    start_y = nh - 7 * scale_y - 36
    for ci, ch in enumerate(text):
        g = glyphs[ch]
        for row_i, row in enumerate(g):
            py0 = start_y + (6 - row_i) * scale_y
            for col_i, bit in enumerate(row):
                if bit == "1":
                    px0 = start_x + (ci * 6 + col_i) * scale_x
                    name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 0] = 0.94
                    name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 1] = 0.80
                    name_rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 2] = 0.32

    # Gold border stripe near top of transom nameplate
    name_rgb[nh - 24 : nh - 19, 24 : nw - 24] = [0.92, 0.78, 0.30]
    img_name = make_image_from_array("TransomNameTex", name_rgb)

    return {
        "teak": img_teak,
        "panel": img_panel,
        "mahogany": img_mah,
        "spruce": img_spruce,
        "carvel": img_carvel,
        "nameplate": img_name,
    }


def make_mat(
    name,
    base_color=(0.8, 0.8, 0.8, 1.0),
    roughness=0.5,
    metallic=0.0,
    coat=0.0,
    coat_roughness=0.18,
    image=None,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def create_materials(tex):
    return {
        "hull_white": make_mat("HullWhite", (0.94, 0.93, 0.90, 1.0), roughness=0.32, coat=0.25, coat_roughness=0.14, image=tex["carvel"]),
        "antifouling": make_mat("AntifoulingGreen", (0.0032, 0.051, 0.0245, 1.0), roughness=0.55),
        "boot_black": make_mat("BootBlack", (0.04, 0.04, 0.05, 1.0), roughness=0.35),
        "teak": make_mat("TeakDeck", (0.68, 0.51, 0.32, 1.0), roughness=0.68, image=tex["teak"]),
        "mahogany": make_mat("VarnishedMahogany", (0.40, 0.14, 0.05, 1.0), roughness=0.38, coat=0.14, coat_roughness=0.20, image=tex["mahogany"]),
        "white_paneling": make_mat("WhitePaneling", (0.93, 0.92, 0.89, 1.0), roughness=0.42, image=tex["panel"]),
        "white_paint": make_mat("WhiteMarinePaint", (0.94, 0.93, 0.90, 1.0), roughness=0.34, coat=0.22, coat_roughness=0.14),
        "transom_name": make_mat("TransomName", (0.40, 0.15, 0.06, 1.0), roughness=0.30, coat=0.28, coat_roughness=0.16, image=tex["nameplate"]),
        "spruce": make_mat("SpruceSpar", (0.70, 0.48, 0.22, 1.0), roughness=0.32, coat=0.25, coat_roughness=0.18, image=tex["spruce"]),
        "brass": make_mat("AgedBronze", (0.76, 0.58, 0.26, 1.0), roughness=0.32, metallic=0.84),
        "bronze_dark": make_mat("DarkCastBronze", (0.16, 0.15, 0.13, 1.0), roughness=0.48, metallic=0.82),
        "iron": make_mat("GalvIron", (0.20, 0.21, 0.23, 1.0), roughness=0.52, metallic=0.82),
        "rigging": make_mat("StandingRigging", (0.14, 0.14, 0.15, 1.0), roughness=0.55, metallic=0.45),
        "rope": make_mat("HempRope", (0.62, 0.54, 0.38, 1.0), roughness=0.88),
        "glass": make_mat("SkylightGlass", (0.04, 0.09, 0.11, 1.0), roughness=0.12, coat=0.45, coat_roughness=0.08),
        "furled_sail": make_mat("FurledCanvas", (0.89, 0.85, 0.74, 1.0), roughness=0.88),
        "oilskin": make_mat("OilskinNavy", (0.10, 0.16, 0.24, 1.0), roughness=0.62),
        "glove_leather": make_mat("GloveLeather", (0.48, 0.30, 0.16, 1.0), roughness=0.58),
        "skin": make_mat("HandSkin", (0.78, 0.60, 0.48, 1.0), roughness=0.62),
        "dark_cabin": make_mat("DarkCabin", (0.015, 0.015, 0.02, 1.0), roughness=0.95),
        "cabin_sole": make_mat("CabinSole", (0.28, 0.16, 0.08, 1.0), roughness=0.45, coat=0.18, coat_roughness=0.22, image=tex["teak"]),
        "cabin_interior_white": make_mat("CabinInteriorWhite", (0.78, 0.77, 0.72, 1.0), roughness=0.55, image=tex["panel"]),
        "cabin_cushion": make_mat("CabinCushion", (0.11, 0.18, 0.28, 1.0), roughness=0.82),
        "brass_lamp_glow": make_mat("BrassLampGlow", (0.95, 0.76, 0.42, 1.0), roughness=0.30),
    }


STERN_RAKE = 0.28557  # ~16.36 deg aft rake along sternpost & transom centerline
STERN_WATERLINE_Y = -6.82
STERN_WATERLINE_Z = 0.05
STERN_RAKE_SLOPE = math.tan(STERN_RAKE)


def stern_rake_y(z: float) -> float:
    """World Y along the raked sternpost / rudder hinge line as a function of Z."""
    return STERN_WATERLINE_Y - STERN_RAKE_SLOPE * (z - STERN_WATERLINE_Z)


def hull_sheer_z(y: float) -> float:
    """Deck sheer height Z in meters from y=-7.18 (stern) to y=+7.40 (bow)."""
    t = max(0.0, min(1.0, (y + 7.18) / (7.40 + 7.18)))
    # Classic sweeping sheer: 1.32 aft, dipping to ~1.04 around t=0.42, rising to 1.68 at stem
    base = 1.32 * (1 - t) + 1.68 * t
    dip = -0.44 * math.sin(math.pi * (t ** 0.88))
    return base + dip


def hull_half_beam(y: float) -> float:
    """Maximum half-beam at deck for station y."""
    t = max(0.0, min(1.0, (y + 7.18) / (7.40 + 7.18)))
    if t < 0.001:
        return 1.24
    # Broad transom (1.24 m half-beam), fuller amidships (1.955 m around t=0.53), muscular cutter bow entry
    if t < 0.54:
        u = t / 0.54
        return 1.24 + (1.955 - 1.24) * math.sin(u * math.pi * 0.5) ** 0.85
    else:
        u = (t - 0.54) / 0.46
        return 1.955 * ((1.0 - u ** 1.82) ** 0.68)


def stem_forefoot_z(y: float) -> float:
    """Deep cutaway English cutter forefoot & near-plumb stem curve forward of y=1.50."""
    u = max(0.0, min(1.0, (y - 1.50) / (7.36 - 1.50)))
    return 0.52 - 2.48 * math.sqrt(max(0.0, 1.0 - (u ** 2.35)))


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    """C2-continuous quintic smootherstep supporting both edge0 < edge1 and edge0 > edge1."""
    denom = edge1 - edge0
    if abs(denom) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / denom))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def hull_canoe_z(y: float) -> float:
    """C2-continuous classic English cutter canoe-body buttock curve
    (EXACT matched quadratic curvature d²z/dy² across y=-0.35, ZERO midships pinch/bulge!)."""
    if y <= -6.82:
        return 0.05
    if y <= -0.35:
        # Matched quadratic + cubic: d²z/dy² at y=-0.35 is 2 * 0.80 / 6.47² = 0.0382 m⁻¹
        u = max(0.0, min(1.0, (-0.35 - y) / (6.82 - 0.35)))
        return -1.14 + 0.80 * (u * u) + 0.39 * (u * u * u)
    if y <= 6.20:
        # Matched quadratic: d²z/dy² at y=-0.35 is 2 * 0.82 / 6.55² = 0.0382 m⁻¹ (EXACT C2 match!)
        u = (y + 0.35) / (6.20 + 0.35)
        return -1.14 + 0.82 * (u * u)
    # Smooth C1-matched sweep up into the stem forefoot (slope at y=6.20 is 1.64/6.55 = 0.250)
    u = max(0.0, min(1.0, (y - 6.20) / (7.36 - 6.20)))
    return -0.32 + 0.29 * u + 0.55 * (u * u)


def hull_keel_z(y: float) -> float:
    """Carvel hull centerline bottom Z at station y (traditional long keel with C2-smooth forefoot)."""
    if y <= -6.82:
        return 0.05
    if y <= -5.78:
        u = (y + 6.82) / (-5.78 + 6.82)
        return 0.05 - 2.18 * (u ** 0.88)
    if y <= 7.36:
        z_keel = -2.13 + 0.023 * (y + 5.78)
        t_ff = _smoothstep(0.60, 7.36, y)
        return z_keel * (1.0 - t_ff) + stem_forefoot_z(max(1.50, y)) * t_ff
    return stem_forefoot_z(y)


def station_profile(y: float, n_half: int = 20):
    """Return list of (x, z) points from keel centerline up starboard side to bulwark top.
    Uses C-infinity smooth classic English cutter wineglass S-curve sections (single continuous softplus
    garboard transition with ZERO ridge/step/diagonal shadow)."""
    hb = hull_half_beam(y)
    sz = hull_sheer_z(y)
    sz_top = sz - 0.15
    kz = hull_keel_z(y)
    cz = max(kz, min(sz_top - 0.22, hull_canoe_z(y)))

    # Slender keel half-thickness tapering cleanly toward stem & matching deadwood sternpost (0.070 m) aft
    t_bow = _smoothstep(2.5, 7.2, y)
    t_stern = _smoothstep(-4.8, -6.75, y)
    keel_hw = 0.112 * (1.0 - 0.72 * t_bow) * (1.0 - 0.38 * t_stern)

    # Bilge fullness softens naturally into fine entry forward and fair V/wineglass run aft
    bilge_exp = 0.72 + 0.34 * t_stern + 0.42 * t_bow

    # C-infinity softplus wineglass fillet (eliminates all garboard creases/shadows)
    eps = 0.28 + 0.14 * t_stern + 0.14 * t_bow
    sp_bot = 0.5 * ((kz - cz) + math.sqrt((kz - cz) ** 2 + eps * eps))
    sp_top = max(0.18, 0.5 * ((sz_top - cz) + math.sqrt((sz_top - cz) ** 2 + eps * eps)) - sp_bot)

    pts = []
    for k in range(n_half + 1):
        s = k / n_half
        z = kz + (sz_top - kz) * (s ** 0.96)
        sp_z = 0.5 * ((z - cz) + math.sqrt((z - cz) ** 2 + eps * eps))
        t_w = max(0.0, min(1.0, (sp_z - sp_bot) / sp_top))

        canoe_w = math.sin(t_w * math.pi * 0.502) ** bilge_exp
        keel_cap = math.sin(max(0.0, min(1.0, (z - kz) / 0.14)) * math.pi * 0.5) ** 0.50
        x = keel_cap * (keel_hw + max(0.0, hb - keel_hw) * canoe_w)

        if k == 0:
            x = 0.0
        pts.append((x, z))

    # Crisp sheer-cove stripe ring & bulwark top
    pts.append((hb * 0.992, sz - 0.09))
    pts.append((hb * 0.996, sz))
    pts.append((hb * 0.995, sz + 0.21))
    return pts


def build_hull(mats):
    bm = bmesh.new()
    n_half = 22
    ys = sorted(
        list(np.linspace(-6.82, -5.65, 14, endpoint=False))
        + list(np.linspace(-5.65, 4.60, 42, endpoint=False))
        + list(np.linspace(4.60, 7.05, 16, endpoint=False))
        + list(np.linspace(7.05, 7.36, 10))
    )
    n_stations = len(ys)

    # Create starboard & port rings per station
    # Ring order: starboard keel->top, then port top->keel (excluding duplicate centerline at 0)
    rings = []
    for si, y in enumerate(ys):
        prof = station_profile(float(y), n_half=n_half)
        ring_verts = []
        # Starboard from k=0..len-1
        for k, (x, z) in enumerate(prof):
            yy = float(y)
            if si == 0:
                # Match aftmost ring flush onto the continuous ~16 deg raked transom/sternpost plane
                yy = stern_rake_y(z)
            elif si == n_stations - 1:
                x *= 0.038  # crisp plumb stem bevel
                yy += 0.06 * max(0.0, (z - 0.52) / 1.38)
            v = bm.verts.new((x, yy, z))
            ring_verts.append(v)
        # Port from top back down to k=1
        for k in range(len(prof) - 1, 0, -1):
            x, z = prof[k]
            yy = float(y)
            if si == 0:
                yy = stern_rake_y(z)
            elif si == n_stations - 1:
                x *= 0.038
                yy += 0.06 * max(0.0, (z - 0.52) / 1.38)
            v = bm.verts.new((-x, yy, z))
            ring_verts.append(v)
        rings.append(ring_verts)

    bm.verts.ensure_lookup_table()
    ring_len = len(rings[0])

    # Side skin faces
    for si in range(n_stations - 1):
        r0 = rings[si]
        r1 = rings[si + 1]
        for j in range(ring_len):
            jn = (j + 1) % ring_len
            if j == len(station_profile(0, n_half)) - 1:
                # Don't bridge across open deck from starboard bulwark to port bulwark!
                continue
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # Cap stem (front) cleanly
    r_bow = rings[-1]
    for j in range(len(r_bow) // 2):
        jn = ring_len - 1 - j
        if j + 1 < jn:
            try:
                bm.faces.new((r_bow[j], r_bow[j + 1], r_bow[jn - 1], r_bow[jn]))
            except ValueError:
                pass

    # Cap transom (aft) flush along raked plane with outward-facing mahogany/green faces
    transom_layer = bm.faces.layers.int.new("is_transom")
    r_aft = rings[0]
    transom_center = bm.verts.new((0.0, stern_rake_y(0.55), 0.55))
    for j in range(ring_len):
        jn = (j + 1) % ring_len
        if j == len(station_profile(0, n_half)) - 1:
            continue
        f = bm.faces.new((r_aft[j], r_aft[jn], transom_center))
        f[transom_layer] = 1

    # Cap top of transom across bulwark/deck edge
    n_prof = len(station_profile(0, n_half))
    f_top = bm.faces.new((r_aft[n_prof - 1], r_aft[n_prof], transom_center))
    f_top[transom_layer] = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Create mesh & object
    mesh = bpy.data.meshes.new("TallyHoHullMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Hull", mesh)
    bpy.context.collection.objects.link(obj)

    # Assign materials
    mat_slots = [
        mats["hull_white"],   # 0
        mats["antifouling"],  # 1
        mats["boot_black"],   # 2
        mats["mahogany"],     # 3
        mats["transom_name"], # 4
    ]
    for m in mat_slots:
        obj.data.materials.append(m)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    transom_layer = bm.faces.layers.int.get("is_transom")
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        c = f.calc_center_median()
        if transom_layer and f[transom_layer] == 1:
            # Transom has green antifouling below boot-top (z <= 0.14) and varnished mahogany + "TALLY HO" above!
            if c.z <= 0.12:
                f.material_index = 1
            elif c.z <= 0.19:
                f.material_index = 2
            else:
                f.material_index = 4
            for loop in f.loops:
                co = loop.vert.co
                u_t = max(0.0, min(1.0, (co.x + 1.24) / 2.48))
                v_t = max(0.0, min(1.0, (co.z - 0.18) / 1.25))
                loop[uv_layer].uv = (u_t, v_t)
            continue
        else:
            sz = hull_sheer_z(c.y)
            if c.z > sz + 0.02:
                f.material_index = 3 if c.z > sz + 0.16 else 0
            elif c.z > sz - 0.145:
                f.material_index = 2  # Crisp black sheer cove stripe
            else:
                f.material_index = 0  # Painted carvel hull (green bottom + black boot-top + white topsides via UV!)

        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = ((co.y + 7.5) / 15.0, (co.z + 2.2) / 4.2)

    bm.to_mesh(obj.data)
    bm.free()

    for poly in obj.data.polygons:
        poly.use_smooth = (poly.material_index not in (3, 4))

    # Build tapered Deadwood / Sternpost with arched Propeller Aperture & lower heel shoe (Photo 3 & 4)
    # Tapered forward half-width (0.035m embedded inside wineglass hull) -> crisp sternpost (0.078m) so join is 100% seamless
    def add_deadwood_strip(mesh_name, z_samples, half_w_aft_fn, y_fwd_val, y_aft_fn, half_w_fwd=0.035):
        bm_d = bmesh.new()
        st_rings = []
        for zz in z_samples:
            hw = half_w_aft_fn(zz)
            yf = y_fwd_val(zz)
            ya = y_aft_fn(zz)
            st_rings.append([
                bm_d.verts.new((-half_w_fwd, yf, zz)),
                bm_d.verts.new((+half_w_fwd, yf, zz)),
                bm_d.verts.new((+hw, ya, zz)),
                bm_d.verts.new((-hw, ya, zz)),
            ])
        for i in range(len(st_rings) - 1):
            r0, r1 = st_rings[i], st_rings[i + 1]
            for j in range(4):
                jn = (j + 1) % 4
                bm_d.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
        bm_d.faces.new(list(reversed(st_rings[0])))
        bm_d.faces.new(st_rings[-1])
        bmesh.ops.recalc_face_normals(bm_d, faces=bm_d.faces)
        me_d = bpy.data.meshes.new(mesh_name)
        bm_d.to_mesh(me_d)
        bm_d.free()
        o_d = bpy.data.objects.new(mesh_name, me_d)
        o_d.data.materials.append(mats["antifouling"])
        for p in o_d.data.polygons:
            p.use_smooth = True
        bpy.context.collection.objects.link(o_d)
        return o_d

    def deadwood_hw(zz):
        return 0.062 + 0.018 * max(0.0, (-0.2 - zz) / 2.0)

    def upper_aft_y(zz):
        stern_edge = stern_rake_y(zz) - 0.01
        if zz >= -0.74:
            return stern_edge
        u = max(0.0, min(1.0, (zz - (-1.12)) / 0.38))
        arch_cut = 0.72 * math.sqrt(max(0.0, 1.0 - u * u))
        return stern_edge + arch_cut

    def lower_aft_y(zz):
        stern_edge = stern_rake_y(zz) - 0.01
        if zz <= -1.52:
            return stern_edge + 0.01
        u = max(0.0, min(1.0, (-1.12 - zz) / 0.40))
        arch_cut = 0.72 * math.sqrt(max(0.0, 1.0 - u * u))
        return stern_edge + arch_cut

    add_deadwood_strip(
        "DeadwoodUpper",
        [-1.12, -1.04, -0.94, -0.84, -0.74, -0.50, -0.20, 0.05],
        deadwood_hw,
        lambda zz: -5.45,
        upper_aft_y,
        half_w_fwd=0.025,
    )
    add_deadwood_strip(
        "DeadwoodHeelShoe",
        [-2.125, -1.94, -1.72, -1.52, -1.36, -1.20, -1.12],
        deadwood_hw,
        lambda zz: -5.45,
        lower_aft_y,
        half_w_fwd=0.025,
    )

    # Bronze Stern-Tube Boss emerging into Propeller Aperture + 3-Blade Bronze Propeller!
    make_spar("PropSternTube", (0.0, -5.74, -1.12), (0.0, -6.14, -1.12), 0.068, 0.050, mats["brass"], segments=16)
    prop_pivot = bpy.data.objects.new("PropellerAssembly", None)
    prop_pivot.location = (0.0, -6.19, -1.12)
    bpy.context.collection.objects.link(prop_pivot)

    prop_hub = make_spar("PropHubCone", (0.0, 0.07, 0.0), (0.0, -0.09, 0.0), 0.052, 0.018, mats["brass"], segments=16)
    prop_hub.parent = prop_pivot
    for bi in range(3):
        ang = (bi / 3.0) * math.tau
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
        bl = bpy.context.active_object
        bl.name = f"PropBlade_{bi}"
        bl.scale = (0.095, 0.015, 0.22)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bl.location = (math.cos(ang) * 0.135, 0.0, math.sin(ang) * 0.135)
        bl.rotation_euler = (0.45, -ang + math.pi * 0.5, 0.0)
        bl.data.materials.append(mats["brass"])
        bl.parent = prop_pivot

    # Proud Cutwater / Stempost Timber sweeping up the lower forefoot to the plumb bow stemhead!
    bm_st = bmesh.new()
    stem_rings = []
    stem_pts = []
    for yy in np.linspace(5.20, 7.36, 14):
        stem_pts.append((float(yy), stem_forefoot_z(float(yy))))
    for zz in np.linspace(0.66, 1.84, 7):
        stem_pts.append((7.36 + 0.06 * ((zz - 0.52) / 1.38), float(zz)))
    for k, (py, pz) in enumerate(stem_pts):
        if k < len(stem_pts) - 1:
            dy = stem_pts[k + 1][0] - py
            dz = stem_pts[k + 1][1] - pz
        else:
            dy = py - stem_pts[k - 1][0]
            dz = pz - stem_pts[k - 1][1]
        ll = max(1e-5, math.hypot(dy, dz))
        ny, nz = dy / ll, dz / ll
        # Outward normal pointing forward/down along cutwater profile: (+nz, -ny)
        oy, oz = nz, -ny
        d_in = 0.08
        d_out = 0.055 if pz < 1.68 else 0.075
        y_in, z_in = py - oy * d_in, pz - oz * d_in
        y_out, z_out = py + oy * d_out, pz + oz * d_out
        stem_rings.append([
            bm_st.verts.new((-0.058, y_in, z_in)),
            bm_st.verts.new((+0.058, y_in, z_in)),
            bm_st.verts.new((+0.028, y_out, z_out)),
            bm_st.verts.new((-0.028, y_out, z_out)),
        ])
    for i in range(len(stem_rings) - 1):
        r0, r1 = stem_rings[i], stem_rings[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_st.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm_st.faces.new(list(reversed(stem_rings[0])))
    bm_st.faces.new(stem_rings[-1])
    bmesh.ops.recalc_face_normals(bm_st, faces=bm_st.faces)
    me_st = bpy.data.meshes.new("StempostTimberMesh")
    bm_st.to_mesh(me_st)
    bm_st.free()
    o_st = bpy.data.objects.new("StempostTimber", me_st)
    o_st.data.materials.append(mats["hull_white"])
    o_st.data.materials.append(mats["antifouling"])
    o_st.data.materials.append(mats["boot_black"])
    o_st.data.materials.append(mats["white_paint"])
    for poly in o_st.data.polygons:
        zc = poly.center.z
        if zc < 0.10:
            poly.material_index = 1
        elif zc < 0.18:
            poly.material_index = 2
        else:
            poly.material_index = 3
    bpy.context.collection.objects.link(o_st)

    return obj


def build_deck_and_cockpit(mats):
    """Build cambered flush teak deck with crisp recessed aft cockpit, mitered mahogany coamings & cabin trunk."""
    bm = bmesh.new()

    # Stations with explicit 2 cm lip-to-well drops at aft (-6.36 -> -6.34) and fwd (-4.16 -> -4.14),
    # plus exact longitudinal bounds for the open companionway trunk (-3.72 .. -2.50)
    cockpit_y0, cockpit_y1 = -6.34, -4.16
    comp_y0, comp_y1 = -3.72, -2.50
    fwd_stations = [
        y for y in np.linspace(-4.10, 7.14, 38)
        if abs(y - comp_y0) > 0.03 and abs(y - comp_y1) > 0.03
    ]
    ys = sorted(
        list(np.linspace(-7.14, -6.38, 6))
        + [-6.36, -6.34, -5.80, -5.25, -4.70, -4.16, -4.14, comp_y0, comp_y1]
        + fwd_stations
    )
    cockpit_x = 0.86

    grid = []
    for y in ys:
        hb = hull_half_beam(float(y)) * 0.955
        sz = hull_sheer_z(float(y))
        cw = min(cockpit_x, hb * 0.72)
        comp_w = min(0.485, max(0.02, (cw - 0.012) * 0.85))
        in_cockpit_y = (cockpit_y0 - 1e-4) <= y <= (cockpit_y1 + 1e-4)

        # 13 transverse vertices: side deck -> cockpit lip -> companionway opening -> lip -> side deck
        xs_outer = [
            -hb,
            (-hb - cw) * 0.5,
            -cw,
            -cw + 0.008,
            -comp_w,
            -comp_w * 0.5,
            0.0,
            comp_w * 0.5,
            comp_w,
            cw - 0.008,
            cw,
            (hb + cw) * 0.5,
            hb,
        ]
        row = []
        for ix, x in enumerate(xs_outer):
            u = max(-1.0, min(1.0, x / max(hb, 0.01)))
            camber = 0.09 * (1.0 - u * u)
            z = sz + camber
            if in_cockpit_y and 3 <= ix <= 9:
                # Flat recessed cockpit sole at z = 0.66
                z = 0.66
            row.append(bm.verts.new((float(x), float(y), float(z))))
        grid.append(row)

    n_x = len(grid[0]) - 1
    uv_layer = bm.loops.layers.uv.verify()
    for iy in range(len(ys) - 1):
        y_mid = 0.5 * (ys[iy] + ys[iy + 1])
        in_companionway_y = comp_y0 < y_mid < comp_y1
        for ix in range(n_x):
            if in_companionway_y and 4 <= ix <= 7:
                # Cut clean rectangular opening under the companionway hatch down into the cabin
                continue
            v00 = grid[iy][ix]
            v10 = grid[iy + 1][ix]
            v11 = grid[iy + 1][ix + 1]
            v01 = grid[iy][ix + 1]
            f = bm.faces.new((v00, v10, v11, v01))
            c = f.calc_center_median()
            # Sole faces (< 0.70) get teak deck planks; vertical well walls (0.70..1.02) get mahogany
            is_cockpit_wall = (0.70 <= c.z < 1.03)
            f.material_index = 1 if is_cockpit_wall else 0
            for loop in f.loops:
                co = loop.vert.co
                if is_cockpit_wall:
                    loop[uv_layer].uv = ((co.x + co.y) * 0.55, co.z * 0.90)
                else:
                    loop[uv_layer].uv = (co.x * 0.45 + 0.5, co.y * 0.25)

    mesh = bpy.data.meshes.new("TeakDeckMesh")
    bm.to_mesh(mesh)
    bm.free()
    deck = bpy.data.objects.new("TeakDeck", mesh)
    deck.data.materials.append(mats["teak"])
    deck.data.materials.append(mats["mahogany"])
    bpy.context.collection.objects.link(deck)

    # Helper creating cylinders/bars cleanly aligned between two 3D points (local to parent if given)
    def add_bar(name, p0, p1, r0, r1, mat, segments=12, parent=None, smooth=True):
        obj = make_spar(name, p0, p1, r0, r1, mat, segments=segments)
        for p in obj.data.polygons:
            p.use_smooth = smooth
        if parent is not None:
            obj.parent = parent
        return obj

    # Helper creating boxes with true baked scale + box-projected woodgrain UVs
    def add_box(name, loc, scale, mat, rot=(0, 0, 0), parent=None):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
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
        return o

    # Continuous side cockpit coamings running all the way forward to the cabin bulkhead (y = -3.70)
    # so spray stays outboard — NO unnatural inward coaming return across the bridge deck!
    add_box("CockpitCoamingPort", (-0.90, -5.07, 1.15), (0.08, 2.74, 0.42), mats["mahogany"])
    add_box("CockpitCoamingStbd", (0.90, -5.07, 1.15), (0.08, 2.74, 0.42), mats["mahogany"])
    add_box("CockpitBridgeSill", (0.0, -3.92, 1.07), (1.74, 0.40, 0.08), mats["teak"])
    add_box("CockpitCoamingAft", (0.0, -6.40, 1.24), (1.72, 0.08, 0.40), mats["mahogany"])
    add_box("CockpitSeatPort", (-0.65, -5.25, 0.92), (0.42, 2.16, 0.05), mats["teak"])
    add_box("CockpitSeatStbd", (0.65, -5.25, 0.92), (0.42, 2.16, 0.05), mats["teak"])
    add_box("CockpitSeatAft", (0.0, -6.13, 0.96), (1.68, 0.42, 0.05), mats["teak"])
    add_box("CockpitRiserPort", (-0.45, -5.25, 0.785), (0.04, 2.12, 0.25), mats["mahogany"])
    add_box("CockpitRiserStbd", (0.45, -5.25, 0.785), (0.04, 2.12, 0.25), mats["mahogany"])
    add_box("CockpitRiserAft", (0.0, -5.93, 0.81), (0.94, 0.04, 0.30), mats["mahogany"])

    # Varnished mahogany caprail, white painted inner bulwarks & timberhead stanchions (Photos 1 & 2)
    for side in (-1, 1):
        bm_cr = bmesh.new()
        cr_rings = []
        bm_ib = bmesh.new()
        ib_rings = []
        for y in np.linspace(-7.20, 7.38, 42):
            hb = hull_half_beam(float(y))
            sz = hull_sheer_z(float(y)) + 0.215
            x_c = side * hb * 0.995
            pts = [
                (x_c - 0.068, float(y), sz - 0.025),
                (x_c + 0.068, float(y), sz - 0.025),
                (x_c + 0.068, float(y), sz + 0.030),
                (x_c - 0.068, float(y), sz + 0.030),
            ]
            cr_rings.append([bm_cr.verts.new(p) for p in pts])

            # Inner white bulwark lining between deck edge and rail
            x_in = side * (hb * 0.955 - 0.01)
            sz_bot = hull_sheer_z(float(y)) - 0.01
            sz_top = sz - 0.024
            ib_rings.append([bm_ib.verts.new((x_in, float(y), sz_bot)), bm_ib.verts.new((x_in, float(y), sz_top))])

        for i in range(len(cr_rings) - 1):
            for j in range(4):
                jn = (j + 1) % 4
                bm_cr.faces.new((cr_rings[i][j], cr_rings[i + 1][j], cr_rings[i + 1][jn], cr_rings[i][jn]))
            if side > 0:
                bm_ib.faces.new((ib_rings[i][0], ib_rings[i][1], ib_rings[i + 1][1], ib_rings[i + 1][0]))
            else:
                bm_ib.faces.new((ib_rings[i][0], ib_rings[i + 1][0], ib_rings[i + 1][1], ib_rings[i][1]))

        m_cr = bpy.data.meshes.new(f"Caprail_{side}")
        bm_cr.to_mesh(m_cr)
        bm_cr.free()
        o_cr = bpy.data.objects.new(f"Caprail_{side}", m_cr)
        o_cr.data.materials.append(mats["mahogany"])
        bpy.context.collection.objects.link(o_cr)

        m_ib = bpy.data.meshes.new(f"InnerBulwark_{side}")
        bm_ib.to_mesh(m_ib)
        bm_ib.free()
        o_ib = bpy.data.objects.new(f"InnerBulwark_{side}", m_ib)
        o_ib.data.materials.append(mats["white_paint"])
        bpy.context.collection.objects.link(o_ib)

        # Timberhead stanchions spaced cleanly inside bulwarks
        for idx_st, st_y in enumerate(np.linspace(-6.10, 6.20, 15)):
            hb_s = hull_half_beam(float(st_y)) * 0.945
            sz_s = hull_sheer_z(float(st_y)) + 0.095
            add_box(f"Stanchion_{side}_{idx_st}", (side * hb_s, float(st_y), sz_s), (0.045, 0.055, 0.19), mats["white_paint"])

        # Wooden inner-bulwark cheek cleats along side decks (Photo 1)
        for idx_cl, cl_y in enumerate((-3.2, -1.6, 0.3, 3.8)):
            hb_c = hull_half_beam(cl_y) * 0.935
            sz_c = hull_sheer_z(cl_y) + 0.09
            add_box(f"BulwarkCleat_{side}_{idx_cl}", (side * hb_c, cl_y, sz_c), (0.04, 0.28, 0.045), mats["mahogany"])

    # Centerline Varnished Mahogany King-Plank linking hatches & mast (Photo 2)
    for seg_name, y0_kp, y1_kp in (
        ("KingPlank_Aft", -2.48, -1.62),
        ("KingPlank_Mid", 0.42, 3.16),
        ("KingPlank_Fwd", 3.98, 4.55),
        ("KingPlank_Stem", 5.35, 7.05),
    ):
        ym = (y0_kp + y1_kp) * 0.5
        yl = y1_kp - y0_kp
        sz_m = hull_sheer_z(ym) + 0.088
        slope_kp = math.atan2(hull_sheer_z(y1_kp) - hull_sheer_z(y0_kp), yl)
        add_box(seg_name, (0.0, ym, sz_m), (0.24, yl, 0.014), mats["mahogany"], rot=(slope_kp, 0, 0))

    # Bronze circular Deck Prisms & Flush Filler Plates along side decks (Photo 1)
    for side in (-1, 1):
        for p_idx, py in enumerate((-3.35, -1.90, -0.45, 1.05)):
            hb_p = hull_half_beam(py)
            px = side * min(1.36, hb_p * 0.72)
            u_p = px / max(hb_p, 0.01)
            pz = hull_sheer_z(py) + 0.09 * (1.0 - u_p * u_p) + 0.004
            add_bar(f"DeckPrismRim_{side}_{p_idx}", (px, py, pz), (px, py, pz + 0.012), 0.075, 0.070, mats["brass"], segments=18)
            add_bar(f"DeckPrismGlass_{side}_{p_idx}", (px, py, pz + 0.002), (px, py, pz + 0.014), 0.052, 0.052, mats["glass"], segments=16)

    # White-painted Mast Coat / Collar & Fife Rail with Coiled Halyards at Mainmast base (Photo 2)
    add_bar("MastBoot", (0.0, 2.09, 1.12), (0.0, 2.07, 1.44), 0.175, 0.146, mats["white_paint"], segments=18)
    add_box("FifeRailBar", (0.0, 1.82, 1.48), (0.86, 0.11, 0.05), mats["mahogany"])
    add_box("FifeRailPostP", (-0.36, 1.82, 1.32), (0.06, 0.08, 0.34), mats["mahogany"])
    add_box("FifeRailPostS", (0.36, 1.82, 1.32), (0.06, 0.08, 0.34), mats["mahogany"])
    for fx in (-0.24, -0.12, 0.12, 0.24):
        add_bar(f"FifePin_{fx:.2f}", (fx, 1.82, 1.38), (fx, 1.82, 1.62), 0.015, 0.015, mats["spruce"], segments=8)
    for hx, hy in ((-0.26, 2.08), (0.26, 2.08), (-0.22, 1.72)):
        bpy.ops.mesh.primitive_torus_add(major_segments=22, minor_segments=10, major_radius=0.11, minor_radius=0.018, location=(hx, hy, hull_sheer_z(hy) + 0.105))
        coil = bpy.context.active_object
        coil.name = f"DeckCoil_{hx:.2f}"
        for p in coil.data.polygons:
            p.use_smooth = True
        coil.data.materials.append(mats["rope"])

    # Stepped Mahogany Companionway (Photo 1): flanking wing-boxes with bronze portholes,
    # white tongue-and-groove interior trunk, descending teak steps, + slide tracks
    trunk_y0, trunk_y1 = -3.72, -2.50
    trunk_yc = (trunk_y0 + trunk_y1) * 0.5
    wing_yc = -3.14
    for side in (-1, 1):
        # Wing-box & overhanging varnished lid
        add_box(f"CompanionWingBox_{side}", (side * 0.72, wing_yc, 1.25), (0.36, 1.14, 0.34), mats["mahogany"])
        add_box(f"CompanionWingTop_{side}", (side * 0.725, wing_yc, 1.435), (0.40, 1.20, 0.045), mats["mahogany"])
        # 2 cast-bronze portholes on each outboard wing-box face
        for ph_idx, ph_y in enumerate((-3.40, -2.86)):
            bezel = make_spar(
                f"PortholeRim_{side}_{ph_idx}",
                (side * 0.895, ph_y, 1.28),
                (side * 0.920, ph_y, 1.28),
                0.088, 0.082, mats["brass"], segments=20,
            )
            for p in bezel.data.polygons:
                p.use_smooth = True
            pglass = make_spar(
                f"PortholeGlass_{side}_{ph_idx}",
                (side * 0.898, ph_y, 1.28),
                (side * 0.916, ph_y, 1.28),
                0.062, 0.062, mats["glass"], segments=16,
            )
            for p in pglass.data.polygons:
                p.use_smooth = True

        # Central trunk outer mahogany walls, white tongue-and-groove inner paneling, & aft doorway jambs
        add_box(f"CompanionWallOuter_{side}", (side * 0.525, trunk_yc, 1.38), (0.05, 1.24, 0.56), mats["mahogany"])
        add_box(f"CompanionWallInner_{side}", (side * 0.488, trunk_yc + 0.04, 1.32), (0.025, 1.16, 0.58), mats["white_paneling"])
        add_box(f"CompanionJamb_{side}", (side * 0.468, -3.725, 1.39), (0.055, 0.045, 0.56), mats["mahogany"])
        # Neat slide track beams flush atop trunk sides (with short supported overhang forward)
        add_box(f"CompanionTrack_{side}", (side * 0.495, -3.02, 1.67), (0.065, 1.40, 0.045), mats["mahogany"])
        # Brass companionway grab rails on trunk outer shoulders
        add_bar(f"CabinGrab_{side}", (side * 0.57, -3.62, 1.69), (side * 0.57, -2.56, 1.68), 0.015, 0.015, mats["brass"], segments=8)

    # Forward bulkhead of trunk, doorway bottom sill, descending 5-step companionway stairs & visible below-decks saloon
    add_box("CompanionFwdBulkhead", (0.0, trunk_y1, 1.38), (1.06, 0.055, 0.56), mats["mahogany"])
    add_box("CompanionFwdLining", (0.0, trunk_y1 - 0.03, 1.35), (0.96, 0.02, 0.56), mats["white_paneling"])
    add_box("CabinDoorSill", (0.0, -3.73, 1.095), (0.94, 0.075, 0.055), mats["mahogany"])
    add_box("CabinDoorBrassTrim", (0.0, -3.755, 1.125), (0.90, 0.025, 0.014), mats["brass"])

    # Descending companionway staircase immediately inside doorway (below sill z=1.10 and inset x=+-0.35 so inward doors clear)
    for st_i in range(5):
        sy = -3.50 + st_i * 0.25
        sz = 0.94 - st_i * 0.22
        add_box(f"CabinStep_{st_i}", (0.0, sy, sz), (0.64, 0.24, 0.036), mats["teak"])
        add_box(f"CabinStepNosing_{st_i}", (0.0, sy - 0.115, sz + 0.015), (0.62, 0.018, 0.012), mats["brass"])
    for side in (-1, 1):
        add_box(f"CabinStairStringer_{side}", (side * 0.345, -2.99, 0.46), (0.045, 1.68, 0.18), mats["mahogany"], rot=(-0.69, 0.0, 0.0))
        add_bar(f"CabinStairRail_{side}", (side * 0.34, -3.26, 1.24), (side * 0.34, -2.38, 0.48), 0.014, 0.014, mats["brass"], segments=8)
        add_bar(f"CabinStairPostTop_{side}", (side * 0.34, -3.26, 1.24), (side * 0.34, -3.26, 0.86), 0.011, 0.011, mats["brass"], segments=6)
        add_bar(f"CabinStairPostBot_{side}", (side * 0.34, -2.38, 0.48), (side * 0.34, -2.38, 0.08), 0.011, 0.011, mats["brass"], segments=6)

    # Below-decks saloon interior enclosure & furnishings visible down the companionway
    add_box("CabinFloorSole", (0.0, -2.30, -0.14), (1.76, 2.94, 0.04), mats["cabin_sole"])
    add_box("CabinAftBulkhead", (0.0, -3.76, 0.48), (1.76, 0.05, 1.24), mats["cabin_interior_white"])
    add_box("CabinAftStileL", (-0.46, -3.725, 0.48), (0.06, 0.03, 1.22), mats["mahogany"])
    add_box("CabinAftStileR", (0.46, -3.725, 0.48), (0.06, 0.03, 1.22), mats["mahogany"])
    for side in (-1, 1):
        add_box(f"CabinLowerWall_{side}", (side * 0.88, -2.30, 0.46), (0.04, 2.94, 1.22), mats["cabin_interior_white"])
        add_box(f"CabinSideDeckhead_{side}", (side * 0.68, -3.13, 1.03), (0.44, 1.26, 0.04), mats["cabin_interior_white"])
    add_box("CabinDeckheadFwd", (0.0, -1.66, 1.03), (1.76, 1.68, 0.04), mats["cabin_interior_white"])
    for b_idx, b_y in enumerate((-2.46, -1.85, -1.25)):
        add_box(f"CabinDeckBeam_{b_idx}", (0.0, b_y, 0.99), (1.74, 0.07, 0.075), mats["mahogany"])

    # Forward saloon bulkhead with central mahogany arched doorway into dark forecabin
    add_box("CabinFwdBulkheadL", (-0.63, -0.85, 0.46), (0.50, 0.05, 1.20), mats["cabin_interior_white"])
    add_box("CabinFwdBulkheadR", (0.63, -0.85, 0.46), (0.50, 0.05, 1.20), mats["cabin_interior_white"])
    add_box("CabinFwdArchHeader", (0.0, -0.85, 0.94), (0.82, 0.07, 0.24), mats["mahogany"])
    add_box("CabinFwdJambL", (-0.39, -0.85, 0.42), (0.06, 0.07, 1.12), mats["mahogany"])
    add_box("CabinFwdJambR", (0.39, -0.85, 0.42), (0.06, 0.07, 1.12), mats["mahogany"])
    add_box("CabinFwdDarkVoid", (0.0, -0.68, 0.46), (0.90, 0.04, 1.20), mats["dark_cabin"])

    # Starboard chart table + rolled chart paper, Port galley counter, forward settees & drop-leaf saloon table
    add_box("CabinChartTableTop", (0.62, -2.65, 0.44), (0.46, 0.92, 0.04), mats["mahogany"])
    add_box("CabinChartTableBase", (0.63, -2.65, 0.14), (0.44, 0.88, 0.56), mats["mahogany"])
    add_box("CabinChartPaper", (0.60, -2.65, 0.468), (0.36, 0.56, 0.008), mats["white_paint"], rot=(0.0, 0.0, 0.12))
    add_box("CabinGalleyTop", (-0.62, -2.65, 0.42), (0.46, 0.92, 0.04), mats["mahogany"])
    add_box("CabinGalleyBase", (-0.63, -2.65, 0.14), (0.44, 0.88, 0.56), mats["mahogany"])
    for side in (-1, 1):
        add_box(f"CabinSetteeBase_{side}", (side * 0.64, -1.48, 0.14), (0.44, 1.15, 0.34), mats["mahogany"])
        add_box(f"CabinSetteeCushion_{side}", (side * 0.64, -1.48, 0.34), (0.42, 1.12, 0.09), mats["cabin_cushion"])
    add_box("CabinSaloonTableTop", (0.0, -1.45, 0.44), (0.52, 0.82, 0.04), mats["mahogany"])
    add_box("CabinSaloonTableLeg", (0.0, -1.45, 0.15), (0.14, 0.44, 0.54), mats["mahogany"])
    add_bar("CabinLampBody", (0.56, -0.90, 0.65), (0.56, -0.90, 0.72), 0.045, 0.036, mats["brass"], segments=12)
    add_bar("CabinLampGlow", (0.56, -0.90, 0.72), (0.56, -0.90, 0.83), 0.028, 0.020, mats["brass_lamp_glow"], segments=12)

    # Iconic Butterfly Skylight Coaming & Gabled Ends (Photos 1 & 2, y = -1.62 to +0.42)
    sky_yc = -0.60
    sky_len = 2.04
    for side in (-1, 1):
        add_box(f"SkylightCoaming_{side}", (side * 0.555, sky_yc, 1.24), (0.055, sky_len, 0.28), mats["mahogany"])
        add_box(f"SkylightInnerTrim_{side}", (side * 0.518, sky_yc, 1.24), (0.02, sky_len - 0.10, 0.24), mats["white_paneling"])
    # Gabled fore & aft end-plates built precisely with triangular pitch matching slope=0.38 rad!
    sky_slope = 0.38
    wing_span = 0.555
    ridge_dz = math.tan(sky_slope) * wing_span  # ~0.222 m peak rise above eaves (z = 1.38 -> 1.602)
    for end_name, end_y in (("Aft", -1.60), ("Fwd", 0.40)):
        bm_g = bmesh.new()
        g_pts = [
            (-0.56, end_y - 0.028, 1.10),
            (0.56, end_y - 0.028, 1.10),
            (0.56, end_y - 0.028, 1.38),
            (0.0, end_y - 0.028, 1.38 + ridge_dz),
            (-0.56, end_y - 0.028, 1.38),
        ]
        f_pts = [(x, end_y + 0.028, z) for (x, _, z) in g_pts]
        bv = [bm_g.verts.new(p) for p in g_pts]
        fv = [bm_g.verts.new(p) for p in f_pts]
        bm_g.faces.new(bv)
        bm_g.faces.new(list(reversed(fv)))
        for j in range(5):
            jn = (j + 1) % 5
            bm_g.faces.new((bv[j], fv[j], fv[jn], bv[jn]))
        bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
        uv_g = bm_g.loops.layers.uv.verify()
        for f in bm_g.faces:
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_g].uv = (co.x * 0.55 + 0.5, co.z * 0.55)
        m_g = bpy.data.meshes.new(f"SkylightGable_{end_name}")
        bm_g.to_mesh(m_g)
        bm_g.free()
        o_g = bpy.data.objects.new(f"SkylightGable_{end_name}", m_g)
        o_g.data.materials.append(mats["mahogany"])
        bpy.context.collection.objects.link(o_g)

    add_box("SkylightRidgeBeam", (0.0, sky_yc, 1.38 + ridge_dz + 0.012), (0.095, sky_len + 0.05, 0.055), mats["mahogany"])
    add_box("SkylightInteriorVoid", (0.0, sky_yc, 1.07), (1.02, sky_len - 0.14, 0.08), mats["dark_cabin"])
    # Brass internal stay bars visible when wings open
    for sy_b in (-1.20, -0.60, 0.00):
        add_bar(f"SkylightInnerTie_{sy_b:.2f}", (-0.50, sy_b, 1.33), (0.50, sy_b, 1.33), 0.010, 0.010, mats["brass"], segments=8)

    # Detailed Forehatch (Photo 2, y = +3.58)
    add_box("ForehatchBase", (0.0, 3.58, 1.44), (0.86, 0.80, 0.22), mats["mahogany"])
    add_box("ForehatchFrame", (0.0, 3.58, 1.565), (0.90, 0.84, 0.045), mats["mahogany"])
    add_box("ForehatchGlass", (0.0, 3.58, 1.582), (0.64, 0.58, 0.025), mats["glass"])
    for fg_i in (-0.18, 0.0, 0.18):
        add_bar(f"ForehatchGuard_{fg_i:.2f}", (fg_i, 3.26, 1.608), (fg_i, 3.90, 1.608), 0.009, 0.009, mats["brass"], segments=8)

    # Dorade boxes & spun bronze cowl vents
    for side in (-1, 1):
        add_box(f"DoradeBox_{side}", (side * 0.86, -1.78, 1.22), (0.24, 0.34, 0.16), mats["mahogany"])
        add_bar(f"DoradeCowl_{side}", (side * 0.86, -1.78, 1.30), (side * 0.86, -1.78, 1.50), 0.065, 0.072, mats["brass"], segments=16)

    # Authentic Tally Ho Foredeck Assembly: White Bowsprit Bitts, Iconic Port-Mounted White Cast-Iron Capstan,
    # Dual Hand-Cranks, Bronze Spurling Pipe, Chain Stopper & Anchor Chain (matching Philippe's 3 Capstan Photos)
    cap_x, cap_y = -0.36, 4.72
    cap_deck_z = 1.48

    # Twin tall White-Painted Bowsprit Bitts flanking the bowsprit heel + mahogany cap plates (Photo 2 & 3)
    add_box("BowspritBittPort", (-0.22, 5.20, 1.84), (0.13, 0.16, 0.68), mats["white_paint"])
    add_box("BowspritBittStbd", (0.22, 5.20, 1.84), (0.13, 0.16, 0.68), mats["white_paint"])
    add_box("BowspritBittCross", (0.0, 5.20, 1.98), (0.58, 0.13, 0.09), mats["white_paint"])
    add_box("BowspritBittCapP", (-0.22, 5.20, 2.19), (0.15, 0.18, 0.025), mats["mahogany"])
    add_box("BowspritBittCapS", (0.22, 5.20, 2.19), (0.15, 0.18, 0.025), mats["mahogany"])
    add_box("BowspritBittStrapP", (-0.22, 5.11, 2.02), (0.14, 0.02, 0.10), mats["iron"])
    add_box("BowspritBittStrapS", (0.22, 5.11, 2.02), (0.14, 0.02, 0.10), mats["iron"])

    # Shaped Teak Deck Mounting Pad & White 4-Lug Scalloped Cast-Iron Base Flange
    add_box("CapstanOakPad", (cap_x, cap_y, cap_deck_z + 0.02), (0.54, 0.56, 0.055), mats["teak"])
    add_bar("CapstanBaseRing", (cap_x, cap_y, cap_deck_z + 0.045), (cap_x, cap_y, cap_deck_z + 0.105), 0.215, 0.195, mats["white_paint"], segments=28)
    for lug_deg in (45.0, 135.0, 225.0, 315.0):
        ar = math.radians(lug_deg)
        lx = cap_x + 0.220 * math.cos(ar)
        ly = cap_y + 0.220 * math.sin(ar)
        add_bar(f"CapstanLug_{int(lug_deg)}", (lx, ly, cap_deck_z + 0.045), (lx, ly, cap_deck_z + 0.095), 0.056, 0.050, mats["white_paint"], segments=16)
        add_bar(f"CapstanBolt_{int(lug_deg)}", (lx, ly, cap_deck_z + 0.094), (lx, ly, cap_deck_z + 0.114), 0.024, 0.022, mats["bronze_dark"], segments=8, smooth=False)

    # Dark recessed Lower Chain Gypsy / Wildcat Ring with 8 whelp teeth
    add_bar("CapstanChainGypsy", (cap_x, cap_y, cap_deck_z + 0.102), (cap_x, cap_y, cap_deck_z + 0.168), 0.168, 0.168, mats["bronze_dark"], segments=24)
    for wi in range(8):
        ar = 2.0 * math.pi * wi / 8.0
        add_box(
            f"CapstanGypsyTooth_{wi}",
            (cap_x + 0.166 * math.cos(ar), cap_y + 0.166 * math.sin(ar), cap_deck_z + 0.135),
            (0.024, 0.024, 0.055),
            mats["bronze_dark"],
            rot=(0, 0, ar),
        )

    # Articulated Rotating Vertical White Cast-Iron Capstan Drumhead & Body Pivot (spins during anchoring!)
    cap_pivot = bpy.data.objects.new("CapstanDrumPivot", None)
    cap_pivot.location = (cap_x, cap_y, cap_deck_z + 0.16)
    bpy.context.collection.objects.link(cap_pivot)

    cap_prof = [
        (0.000, 0.000),
        (0.195, 0.000),
        (0.192, 0.035),
        (0.155, 0.090),
        (0.118, 0.180),
        (0.104, 0.260),
        (0.118, 0.330),
        (0.172, 0.390),
        (0.206, 0.420),
        (0.188, 0.455),
        (0.188, 0.495),
        (0.215, 0.535),
        (0.212, 0.595),
        (0.186, 0.620),
        (0.095, 0.620),
        (0.095, 0.605),
        (0.000, 0.605),
    ]
    bm_cp = bmesh.new()
    cp_rings = []
    cp_bot = bm_cp.verts.new((0.0, 0.0, cap_prof[0][1]))
    cp_top = bm_cp.verts.new((0.0, 0.0, cap_prof[-1][1]))
    for r_c, z_c in cap_prof[1:-1]:
        ring = [bm_cp.verts.new((r_c * math.cos(2 * math.pi * s / 32), r_c * math.sin(2 * math.pi * s / 32), z_c)) for s in range(32)]
        cp_rings.append(ring)
    for s in range(32):
        sn = (s + 1) % 32
        bm_cp.faces.new((cp_bot, cp_rings[0][sn], cp_rings[0][s]))
        bm_cp.faces.new((cp_top, cp_rings[-1][s], cp_rings[-1][sn]))
    for ri in range(len(cp_rings) - 1):
        for s in range(32):
            sn = (s + 1) % 32
            f = bm_cp.faces.new((cp_rings[ri][s], cp_rings[ri][sn], cp_rings[ri + 1][sn], cp_rings[ri + 1][s]))
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm_cp, faces=bm_cp.faces)
    m_cp = bpy.data.meshes.new("CapstanBodyMesh")
    bm_cp.to_mesh(m_cp)
    bm_cp.free()
    o_cp = bpy.data.objects.new("CapstanBody", m_cp)
    o_cp.data.materials.append(mats["white_paint"])
    o_cp.parent = cap_pivot
    bpy.context.collection.objects.link(o_cp)

    # 6 sculpted white vertical whelp ribs curving up the hourglass waist
    for wi in range(6):
        ar = 2.0 * math.pi * wi / 6.0
        for s_idx, (r0_w, z0_w, r1_w, z1_w) in enumerate((
            (0.162, 0.04, 0.114, 0.19),
            (0.114, 0.19, 0.114, 0.27),
            (0.114, 0.27, 0.168, 0.37),
        )):
            wh = add_bar(
                f"CapstanWhelp_{wi}_{s_idx}",
                (r0_w * math.cos(ar), r0_w * math.sin(ar), z0_w),
                (r1_w * math.cos(ar), r1_w * math.sin(ar), z1_w),
                0.014, 0.014, mats["white_paint"], segments=8, parent=cap_pivot,
            )

    # Varnished Mahogany Domed Center Medallion Cap atop drumhead (Photo 3)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1.0, location=(0.0, 0.0, 0.612))
    top_cap = bpy.context.active_object
    top_cap.name = "CapstanTopCap"
    top_cap.scale = (0.092, 0.092, 0.026)
    for p in top_cap.data.polygons:
        p.use_smooth = True
    top_cap.data.materials.append(mats["mahogany"])
    top_cap.parent = cap_pivot

    # Dual opposing cast-bronze crank drive bosses + S-curved iron arms & turned wooden handles (Photo 3)
    for c_side, c_sgn in (("Port", -1.0), ("Stbd", 1.0)):
        # Cast-bronze drive flange + white horizontal crank socket hub
        add_bar(
            f"CapstanBossFlange_{c_side}",
            (c_sgn * 0.205, 0.0, 0.555), (c_sgn * 0.232, 0.0, 0.555),
            0.048, 0.044, mats["brass"], segments=16, parent=cap_pivot,
        )
        add_bar(
            f"CapstanBossHub_{c_side}",
            (c_sgn * 0.228, 0.0, 0.555), (c_sgn * 0.272, 0.0, 0.555),
            0.033, 0.030, mats["white_paint"], segments=16, parent=cap_pivot,
        )
        # Opposing 180-degree S-curved crank arms + turned wooden grip handles (matching Photo 3!)
        arm_dy = c_sgn * 0.055
        arm_dz = c_sgn * 0.230
        add_bar(
            f"CapstanCrankArmA_{c_side}",
            (c_sgn * 0.268, 0.0, 0.555), (c_sgn * 0.285, arm_dy * 0.5, 0.555 + arm_dz * 0.48),
            0.020, 0.017, mats["iron"], segments=10, parent=cap_pivot,
        )
        add_bar(
            f"CapstanCrankArmB_{c_side}",
            (c_sgn * 0.285, arm_dy * 0.5, 0.555 + arm_dz * 0.48), (c_sgn * 0.265, arm_dy, 0.555 + arm_dz),
            0.017, 0.016, mats["iron"], segments=10, parent=cap_pivot,
        )
        add_bar(
            f"CapstanHandle_{c_side}",
            (c_sgn * 0.262, arm_dy, 0.555 + arm_dz), (c_sgn * 0.435, arm_dy, 0.555 + arm_dz),
            0.022, 0.024, mats["mahogany"], segments=14, parent=cap_pivot,
        )

    # Bronze Spurling Pipe (starboard side next to capstan), Bronze Chain Stopper, & Aft-Port Deck Prism (Photo 3)
    add_bar("CapstanSpurlingPipe", (cap_x + 0.23, cap_y - 0.17, 1.49), (cap_x + 0.23, cap_y - 0.17, 1.56), 0.048, 0.040, mats["brass"], segments=16)
    add_box("CapstanSpurlingCollar", (cap_x + 0.23, cap_y - 0.17, 1.54), (0.095, 0.095, 0.022), mats["brass"])
    add_box("ChainStopperBlock", (cap_x - 0.04, cap_y + 0.30, 1.53), (0.11, 0.14, 0.075), mats["teak"])
    add_box("ChainStopperYoke", (cap_x - 0.04, cap_y + 0.30, 1.59), (0.075, 0.11, 0.055), mats["brass"])
    add_bar("ForedeckCapPrismRim", (cap_x - 0.38, cap_y - 0.34, 1.48), (cap_x - 0.38, cap_y - 0.34, 1.494), 0.088, 0.082, mats["bronze_dark"], segments=20)
    add_bar("ForedeckCapPrismGlass", (cap_x - 0.38, cap_y - 0.34, 1.482), (cap_x - 0.38, cap_y - 0.34, 1.496), 0.062, 0.062, mats["glass"], segments=18)

    # Galvanized Anchor Chain emerging from capstan lower gypsy -> stopper -> port of white bitt -> bow roller
    chain_pts = [
        (cap_x - 0.16, cap_y + 0.10, 1.61), (cap_x - 0.08, cap_y + 0.24, 1.60),
        (cap_x - 0.04, cap_y + 0.34, 1.61), (-0.31, 5.22, 1.62),
        (-0.24, 5.85, 1.64), (-0.16, 6.50, 1.67), (-0.09, 7.12, 1.72),
    ]
    for ci_l in range(len(chain_pts) - 1):
        pA = Vector(chain_pts[ci_l])
        pB = Vector(chain_pts[ci_l + 1])
        seg_dir = (pB - pA).normalized()
        steps_c = max(3, int((pB - pA).length / 0.028))
        for si_c in range(steps_c):
            pt = pA.lerp(pB, (si_c + 0.5) / steps_c)
            rot_lk = seg_dir.to_track_quat("Z", "X").to_euler()
            bpy.ops.mesh.primitive_torus_add(
                major_segments=12, minor_segments=6, major_radius=0.022, minor_radius=0.0065,
                location=pt, rotation=(rot_lk.x, rot_lk.y + (si_c % 2) * (math.pi * 0.5), rot_lk.z),
            )
            lk = bpy.context.active_object
            lk.name = f"ForedeckChain_{ci_l}_{si_c}"
            lk.data.materials.append(mats["iron"])

    # Mooring cleats & shroud pinrails
    for side in (-1, 1):
        add_box(f"Pinrail_{side}", (side * 1.65, 1.95, 1.30), (0.14, 1.15, 0.05), mats["mahogany"])
        for py in (-0.35, 0.0, 0.35):
            add_bar(f"Pin_{side}_{py:.2f}", (side * 1.65, 1.95 + py, 1.20), (side * 1.65, 1.95 + py, 1.47), 0.018, 0.014, mats["spruce"], segments=8)

    # Low-profile bronze stemhead bow roller
    add_box("BowRollerBracket", (-0.08, 7.18, 1.67), (0.08, 0.26, 0.10), mats["brass"])
    add_bar("BowRollerSheave", (-0.12, 7.22, 1.70), (-0.04, 7.22, 1.70), 0.042, 0.042, mats["brass"], segments=14)


def make_spar(name, p0, p1, r0, r1, mat, segments=16):
    v0 = Vector(p0)
    v1 = Vector(p1)
    vec = v1 - v0
    length = vec.length
    mid = (v0 + v1) * 0.5
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=r0,
        radius2=r1,
        depth=length,
    )
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    obj.location = mid
    rot_quat = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = rot_quat
    bpy.context.collection.objects.link(obj)
    return obj


def build_rig_and_spurs(mats):
    # Main Mast (raked aft: deck (0, 2.10, 0.90) -> cap (0, 1.56, 13.85))
    make_spar("MainMast", (0, 2.10, 0.90), (0, 1.56, 13.85), 0.145, 0.094, mats["spruce"], segments=20)
    # Fidded Topmast: hounds/cap (0, 1.65, 12.20) -> truck (0, 1.36, 18.20) — shorter so flèche stays proportional!
    make_spar("TopMast", (0, 1.65, 12.20), (0, 1.36, 18.20), 0.072, 0.038, mats["spruce"], segments=16)

    # Crosstrees / Spreaders at z=12.50 (compact span so eased gaff/topsail stay clear)
    make_spar("Crosstrees", (-0.88, 1.62, 12.50), (0.88, 1.62, 12.50), 0.042, 0.042, mats["spruce"], segments=10)
    # Masthead cap & bands
    make_spar("MastCap", (0, 1.56, 13.70), (0, 1.56, 13.86), 0.125, 0.125, mats["iron"], segments=14)

    # Wooden Mast Hoops (18 hoops lining the full hoisted mainsail luff z=2.25..11.45)
    for i in range(18):
        t = i / 17.0
        z = 2.25 + t * 9.20
        y = 2.05 - t * 0.40
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.165 - t * 0.035,
            minor_radius=0.015,
            location=(0, y, z),
            rotation=(0.04, 0, 0),
        )
        hoop = bpy.context.active_object
        hoop.name = f"MastHoop_{i}"
        hoop.data.materials.append(mats["mahogany"])

    # Bowsprit: heel extending aft between white bitts (0, 4.30, 1.42) -> tip (0, 11.55, 2.30)
    make_spar("Bowsprit", (0, 4.30, 1.42), (0, 11.55, 2.30), 0.142, 0.076, mats["spruce"], segments=16)
    # Bowsprit gammon iron collar neatly hugging stemhead
    make_spar("GammonIron", (0, 7.26, 1.73), (0, 7.38, 1.75), 0.130, 0.130, mats["iron"], segments=12)

    # Standing rigging: Shrouds abreast of the mast (clear of eased boom & mainsail belly up to 62+ deg!)
    chainplate_ys = [2.25, 1.98, 1.72]
    hounds_p = (0, 1.62, 12.60)
    for side in (-1, 1):
        for idx, cy in enumerate(chainplate_ys):
            hb = hull_half_beam(cy)
            sz = hull_sheer_z(cy) + 0.16
            p_base = (side * (hb - 0.04), cy, sz)
            p_top = (side * 0.08, hounds_p[1] - idx * 0.04, hounds_p[2])
            make_spar(f"Shroud_{side}_{idx}", p_base, p_top, 0.012, 0.012, mats["rigging"], segments=6)

        # Ratlines across front & aft shrouds
        n_rat = 22
        for r in range(n_rat):
            frac = 0.06 + 0.86 * (r / (n_rat - 1))
            hb0 = hull_half_beam(chainplate_ys[0])
            sz0 = hull_sheer_z(chainplate_ys[0]) + 0.16
            hb2 = hull_half_beam(chainplate_ys[2])
            sz2 = hull_sheer_z(chainplate_ys[2]) + 0.16
            p_f = (
                side * (hb0 - 0.04) * (1 - frac) + side * 0.08 * frac,
                chainplate_ys[0] * (1 - frac) + hounds_p[1] * frac,
                sz0 * (1 - frac) + hounds_p[2] * frac,
            )
            p_a = (
                side * (hb2 - 0.04) * (1 - frac) + side * 0.08 * frac,
                chainplate_ys[2] * (1 - frac) + (hounds_p[1] - 0.08) * frac,
                sz2 * (1 - frac) + hounds_p[2] * frac,
            )
            make_spar(f"Ratline_{side}_{r}", p_f, p_a, 0.008, 0.008, mats["rope"], segments=5)

        # Topmast shrouds over crosstrees
        hb_mid = hull_half_beam(1.98)
        sz_mid = hull_sheer_z(1.98) + 0.16
        make_spar(f"TopShroudLow_{side}", (side * (hb_mid - 0.04), 1.98, sz_mid), (side * 0.86, 1.62, 12.50), 0.009, 0.009, mats["rigging"], segments=6)
        make_spar(f"TopShroudHi_{side}", (side * 0.86, 1.62, 12.50), (side * 0.04, 1.38, 17.85), 0.009, 0.009, mats["rigging"], segments=6)

        # Whisker stays (bowsprit lateral stays)
        hb_bow = hull_half_beam(6.2)
        sz_bow = hull_sheer_z(6.2) + 0.10
        make_spar(f"WhiskerStay_{side}", (side * hb_bow, 6.2, sz_bow), (0, 11.40, 2.28), 0.009, 0.009, mats["rigging"], segments=6)

    # Bobstay (thin rigging rod from cutwater stem iron at waterline up to bowsprit tip)
    make_spar("Bobstay", (0, 7.26, 0.08), (0, 11.40, 2.24), 0.011, 0.011, mats["rigging"], segments=6)

    # Forestay, Jibstay, Topmast Stay (running backstays are dynamic in Three.js so leeward side stays slack!)
    make_spar("Forestay", (0, 7.10, 1.72), (0, 1.66, 11.95), 0.013, 0.013, mats["rigging"], segments=6)
    make_spar("Jibstay", (0, 9.80, 2.02), (0, 1.58, 13.55), 0.011, 0.011, mats["rigging"], segments=6)
    make_spar("TopmastStay", (0, 11.45, 2.30), (0, 1.38, 17.85), 0.010, 0.010, mats["rigging"], segments=6)


def build_articulated_parts(mats):
    # 1. BoomPivot at (0, 1.94, 2.05) extending along local -Y for 9.45 m
    boom_pivot = bpy.data.objects.new("BoomPivot", None)
    boom_pivot.location = (0.0, 1.94, 2.05)
    bpy.context.collection.objects.link(boom_pivot)

    boom_spar = make_spar("BoomSpar", (0, 0, 0), (0, -9.45, 0.18), 0.095, 0.068, mats["spruce"], segments=16)
    boom_spar.parent = boom_pivot
    gooseneck = make_spar("Gooseneck", (0, 0.06, 0), (0, -0.14, 0), 0.08, 0.08, mats["brass"], segments=10)
    gooseneck.parent = boom_pivot
    boom_block = make_spar("BoomSheetBlock", (0, -8.60, 0.10), (0, -8.60, -0.04), 0.055, 0.048, mats["mahogany"], segments=10)
    boom_block.parent = boom_pivot

    # 2. GaffPivot at (0, 1.94, 2.65) extending along local -Y for 6.75 m
    gaff_pivot = bpy.data.objects.new("GaffPivot", None)
    gaff_pivot.location = (0.0, 1.94, 2.65)
    bpy.context.collection.objects.link(gaff_pivot)

    gaff_spar = make_spar("GaffSpar", (0, 0, 0), (0, -6.75, 0), 0.082, 0.052, mats["spruce"], segments=14)
    gaff_spar.parent = gaff_pivot
    # Wooden gaff jaws clasping the mast (+Y side of origin)
    jaw_p = make_spar("GaffJawPort", (-0.11, -0.25, 0), (-0.14, 0.24, 0), 0.035, 0.028, mats["mahogany"], segments=8)
    jaw_s = make_spar("GaffJawStbd", (0.11, -0.25, 0), (0.14, 0.24, 0), 0.035, 0.028, mats["mahogany"], segments=8)
    jaw_p.parent = gaff_pivot
    jaw_s.parent = gaff_pivot

    # 3. Sternpost-Attached Raked RudderAssembly at (0, -6.82, 0.05) rotated along STERN_RAKE
    rudder_piv_pos = Vector((0.0, STERN_WATERLINE_Y, STERN_WATERLINE_Z))
    rudder_pivot = bpy.data.objects.new("RudderAssembly", None)
    rudder_pivot.location = rudder_piv_pos
    rudder_pivot.rotation_euler = (STERN_RAKE, 0.0, 0.0)
    bpy.context.collection.objects.link(rudder_pivot)

    rake_inv = Euler((STERN_RAKE, 0.0, 0.0), "XYZ").to_matrix().inverted()

    def w2r(pt):
        return rake_inv @ (Vector(pt) - rudder_piv_pos)

    # Rudder blade flush against the raked sternpost (y_l ~ -0.02) with matching propeller aperture cutout!
    # Above z_l=0.04: white marine paint; submerged (z_l <= 0.04): green antifouling (Photo 3 & 4)
    bm_r = bmesh.new()
    verts_l = [
        bm_r.verts.new((-0.056, -0.02, +1.45)),   # top of rudder stock at transom top
        bm_r.verts.new((-0.044, -0.34, +1.28)),   # upper aft cheek
        bm_r.verts.new((-0.036, -0.78, +0.20)),   # aft curve above WL
        bm_r.verts.new((-0.032, -0.96, -0.78)),   # broad submerged blade
        bm_r.verts.new((-0.034, -0.84, -2.14)),   # lower aft corner
        bm_r.verts.new((-0.054, -0.03, -2.27)),   # heel pintle foot resting on deadwood shoe
        # Propeller aperture curved notch along leading edge (z_w ~ -1.45 .. -0.79 -> z_l ~ -1.56 .. -0.88)
        bm_r.verts.new((-0.054, -0.02, -1.56)),
        bm_r.verts.new((-0.048, -0.18, -1.42)),
        bm_r.verts.new((-0.046, -0.25, -1.22)),
        bm_r.verts.new((-0.048, -0.18, -1.02)),
        bm_r.verts.new((-0.054, -0.02, -0.88)),
    ]
    verts_r = [bm_r.verts.new((-v.co.x, v.co.y, v.co.z)) for v in verts_l]
    bm_r.faces.new(verts_l)
    bm_r.faces.new(list(reversed(verts_r)))
    for i in range(len(verts_l)):
        inext = (i + 1) % len(verts_l)
        bm_r.faces.new((verts_l[i], verts_r[i], verts_r[inext], verts_l[inext]))
    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    m_rud = bpy.data.meshes.new("RudderBladeMesh")
    bm_r.to_mesh(m_rud)
    bm_r.free()
    o_rud = bpy.data.objects.new("RudderBlade", m_rud)
    o_rud.data.materials.append(mats["antifouling"])
    o_rud.data.materials.append(mats["white_paint"])
    for poly in o_rud.data.polygons:
        poly.material_index = 1 if poly.center.z > 0.04 else 0
    o_rud.parent = rudder_pivot
    bpy.context.collection.objects.link(o_rud)

    # White-Painted Vertical Rudder Stock hugging the transom centerline (Photos 3 & 4)
    r_stock = make_spar("RudderWhiteStock", (0.0, -0.06, 0.02), (0.0, -0.06, 1.46), 0.072, 0.068, mats["white_paint"], segments=12)
    r_stock.parent = rudder_pivot

    # White rudder post cheek cap & bronze pintle/gudgeon straps anchoring rudder right onto sternpost
    post_cap = make_spar("RudderPostCap", (0, -0.06, 1.44), (0, -0.06, 1.51), 0.080, 0.078, mats["white_paint"], segments=12)
    post_cap.parent = rudder_pivot
    for pz in (0.78, -0.15, -0.76, -1.68, -2.22):
        strap = make_spar(f"Pintle_{pz:.2f}", (0, 0.08, pz), (0, -0.42, pz), 0.048, 0.044, mats["brass"], segments=8)
        strap.parent = rudder_pivot

    # Curved varnished wooden Tiller converted into tilted rudder local frame (runs horizontally into cockpit!)
    tiller_segs = [
        w2r((0, -7.24, 1.46)),
        w2r((0, -6.68, 1.56)),
        w2r((0, -5.88, 1.50)),
        w2r((0, -4.96, 1.56)),
    ]
    radii = [0.052, 0.046, 0.038, 0.030]
    for i in range(len(tiller_segs) - 1):
        ts = make_spar(f"TillerSeg_{i}", tiller_segs[i], tiller_segs[i + 1], radii[i], radii[i + 1], mats["mahogany"], segments=12)
        ts.parent = rudder_pivot
    # Brass tiller head collar
    t_collar = make_spar("TillerCollar", w2r((0, -7.28, 1.45)), w2r((0, -7.10, 1.48)), 0.075, 0.070, mats["brass"], segments=12)
    t_collar.parent = rudder_pivot

    # Smooth gloved hand gripping the tiller cleanly from the windward side
    helm_hand = bpy.data.objects.new("HelmHandGroup", None)
    helm_hand.location = w2r((0.0, -5.12, 1.55))
    helm_hand.rotation_euler = (-STERN_RAKE, 0.0, 0.0)
    helm_hand.parent = rudder_pivot
    bpy.context.collection.objects.link(helm_hand)

    def add_smooth_part(name, loc, scale, rot, mat, segments=14):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=10, radius=1.0, location=loc, rotation=rot)
        obj = bpy.context.active_object
        obj.name = name
        obj.scale = scale
        obj.data.materials.append(mat)
        for p in obj.data.polygons:
            p.use_smooth = True
        obj.parent = helm_hand
        return obj

    # Short neat leather wrist cuff & organic palm arching over the tiller grip
    add_smooth_part("HandWrist", (0.095, -0.025, 0.018), (0.048, 0.036, 0.026), (0.1, -0.25, -0.45), mats["glove_leather"])
    add_smooth_part("HandPalm", (0.024, 0.004, 0.026), (0.044, 0.046, 0.026), (0.0, 0.35, -0.18), mats["glove_leather"])
    add_smooth_part("HandKnuckles", (-0.015, 0.005, 0.034), (0.024, 0.046, 0.020), (0.0, 0.15, 0.0), mats["glove_leather"])

    # 4 individually curved fingers wrapping around the port/under side of the tiller
    for fi in range(4):
        fy = -0.028 + fi * 0.021
        add_smooth_part(f"HandFingerTop_{fi}", (-0.032, fy, 0.016), (0.016, 0.011, 0.020), (0.0, -0.35, 0.0), mats["skin"], 10)
        add_smooth_part(f"HandFingerTip_{fi}", (-0.024, fy, -0.016), (0.013, 0.010, 0.016), (0.0, 0.55, 0.0), mats["skin"], 10)

    # Opposable thumb resting naturally along the upper-windward side of the tiller
    add_smooth_part("HandThumb", (0.028, 0.035, 0.030), (0.015, 0.026, 0.013), (0.2, 0.0, 0.45), mats["skin"], 10)

    # 4. Smooth-Shaded Revolved Bronze Cockpit Sheet Winches & Aft Mainsheet Winch
    def create_winch_drum_mesh(mesh_name, segs=32):
        bm_w = bmesh.new()
        profile = [
            (0.0,    0.002),
            (0.102,  0.002),
            (0.100,  0.016),
            (0.072,  0.038),
            (0.066,  0.056),
            (0.062,  0.082),
            (0.066,  0.108),
            (0.074,  0.125),
            (0.086,  0.140),
            (0.082,  0.155),
            (0.0,    0.155),
        ]
        rings = []
        # Bottom centerpole + top centerpole + intermediate open rings
        bot_v = bm_w.verts.new((0.0, 0.0, profile[0][1]))
        top_v = bm_w.verts.new((0.0, 0.0, profile[-1][1]))
        for r, z in profile[1:-1]:
            ring = []
            for s in range(segs):
                a = 2.0 * math.pi * s / segs
                ring.append(bm_w.verts.new((r * math.cos(a), r * math.sin(a), z)))
            rings.append(ring)

        # Bottom cap (flat shaded)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm_w.faces.new((bot_v, rings[0][sn], rings[0][s]))
            f.smooth = False
        # Revolved side quads (smooth shaded -> zero flat-facet strobing or coplanar seams!)
        for ri in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                f = bm_w.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
                f.smooth = True
        # Top cap (flat shaded)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm_w.faces.new((top_v, rings[-1][s], rings[-1][sn]))
            f.smooth = False

        bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
        me_w = bpy.data.meshes.new(mesh_name)
        bm_w.to_mesh(me_w)
        bm_w.free()
        return me_w

    def build_winch(winch_name, loc, add_outboard_knee=True):
        w_root = bpy.data.objects.new(winch_name, None)
        w_root.location = loc
        bpy.context.collection.objects.link(w_root)

        # Integrated mahogany & teak mounting plinth flush atop the coaming (zero overhang!)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.025))
        plinth = bpy.context.active_object
        plinth.name = winch_name + "_Plinth"
        plinth.scale = (0.22, 0.25, 0.055)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        plinth.data.materials.append(mats["mahogany"])
        plinth.parent = w_root

        if add_outboard_knee:
            # Bevelled support knee tying plinth cleanly down into the coaming side
            knee_x = 0.04 if loc[0] >= 0 else -0.04
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-knee_x * 0.5, 0, -0.078))
            knee = bpy.context.active_object
            knee.name = winch_name + "_Knee"
            knee.scale = (0.14, 0.20, 0.06)
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            knee.data.materials.append(mats["mahogany"])
            knee.parent = w_root

        # Spinning bronze drum + rope wraps
        drum_pivot = bpy.data.objects.new(winch_name + "_Drum", None)
        drum_pivot.location = (0, 0, 0.0)
        drum_pivot.parent = w_root
        bpy.context.collection.objects.link(drum_pivot)

        drum_mesh = create_winch_drum_mesh(winch_name + "_DrumMesh", segs=32)
        drum_body = bpy.data.objects.new(winch_name + "_DrumBody", drum_mesh)
        drum_body.data.materials.append(mats["brass"])
        drum_body.parent = drum_pivot
        bpy.context.collection.objects.link(drum_body)

        cap = make_spar(winch_name + "_Cap", (0, 0, 0.156), (0, 0, 0.168), 0.044, 0.042, mats["iron"], segments=24)
        for p in cap.data.polygons:
            p.use_smooth = True
        cap.parent = drum_pivot

        # 4 smooth-shaded coiled hemp rope turns wrapped around the waist
        for ri in range(4):
            bpy.ops.mesh.primitive_torus_add(
                major_segments=28,
                minor_segments=12,
                major_radius=0.072,
                minor_radius=0.011,
                location=(0, 0, 0.052 + ri * 0.019),
            )
            turn = bpy.context.active_object
            turn.name = f"{winch_name}_Rope_{ri}"
            for p in turn.data.polygons:
                p.use_smooth = True
            turn.data.materials.append(mats["rope"])
            turn.parent = drum_pivot

    # Two smooth satin-bronze winches per side on integrated coaming plinths + aft mainsheet winch
    build_winch("WinchStbdJib", (0.94, -4.58, 1.38), add_outboard_knee=True)
    build_winch("WinchStbdStay", (0.94, -5.24, 1.38), add_outboard_knee=True)
    build_winch("WinchPortJib", (-0.94, -4.58, 1.38), add_outboard_knee=True)
    build_winch("WinchPortStay", (-0.94, -5.24, 1.38), add_outboard_knee=True)
    build_winch("MainsheetWinch", (0.34, -6.40, 1.46), add_outboard_knee=False)

    # Deck fairlead turning blocks (StayLead, JibLead & FlyingJibLead) seated cleanly inboard on teak side decks
    for side in (-1, 1):
        for fname, fy, fx in (("StayLead", -2.05, 1.54), ("JibLead", -3.05, 1.54), ("FlyingJibLead", -4.25, 1.42)):
            sz_l = hull_sheer_z(fy) + 0.08
            make_spar(f"{fname}Pad_{side}", (side * fx, fy - 0.08, sz_l), (side * fx, fy + 0.08, sz_l), 0.045, 0.045, mats["mahogany"], segments=10)
            make_spar(f"{fname}Block_{side}", (side * fx, fy, sz_l), (side * fx, fy, sz_l + 0.09), 0.036, 0.036, mats["brass"], segments=12)

    # Aft cockpit traveler horse & block
    make_spar("AftTravelerBar", (-0.55, -6.48, 1.38), (0.55, -6.48, 1.38), 0.014, 0.014, mats["iron"], segments=8)
    make_spar("AftTravelerBlock", (0.0, -6.48, 1.38), (0.0, -6.48, 1.49), 0.045, 0.040, mats["mahogany"], segments=10)

    # 6. Articulated Deck Openings (animated dynamically in Three.js by wind speed!)
    # Helper local box maker attached to an Empty pivot
    def add_pivot_box(name, parent_obj, loc, scale, mat, rot=(0, 0, 0)):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        o.name = name
        o.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        me = o.data
        bm_pb = bmesh.new()
        bm_pb.from_mesh(me)
        uv_pb = bm_pb.loops.layers.uv.verify()
        for f in bm_pb.faces:
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                v = loop.vert.co
                if az >= ax and az >= ay:
                    loop[uv_pb].uv = (v.x * 0.55 + 0.5, v.y * 0.35 + 0.5)
                elif ax >= ay:
                    loop[uv_pb].uv = (v.y * 0.45 + 0.5, v.z * 0.55 + 0.5)
                else:
                    loop[uv_pb].uv = (v.x * 0.55 + 0.5, v.z * 0.55 + 0.5)
        bm_pb.to_mesh(me)
        bm_pb.free()
        o.data.materials.append(mat)
        o.parent = parent_obj
        o.location = loc
        o.rotation_euler = rot
        return o

    # 6a. Articulated Companionway Doors (full doorway height to meet sliding hatch cleanly, fold INWARD)
    for door_side, pivot_x, sgn in (("Port", -0.445, 1.0), ("Stbd", 0.445, -1.0)):
        dp = bpy.data.objects.new(f"CompanionwayDoor{door_side}", None)
        dp.location = (pivot_x, -3.725, 1.40)
        bpy.context.collection.objects.link(dp)
        # Outer stile, inner stile, top & bottom rails, recessed panel, brass hinges & latch
        add_pivot_box(f"DoorFrameOuter_{door_side}", dp, (sgn * 0.04, 0.0, 0.0), (0.065, 0.038, 0.54), mats["mahogany"])
        add_pivot_box(f"DoorFrameInner_{door_side}", dp, (sgn * 0.39, 0.0, 0.0), (0.065, 0.038, 0.54), mats["mahogany"])
        add_pivot_box(f"DoorRailTop_{door_side}", dp, (sgn * 0.215, 0.0, 0.238), (0.31, 0.038, 0.065), mats["mahogany"])
        add_pivot_box(f"DoorRailBot_{door_side}", dp, (sgn * 0.215, 0.0, -0.238), (0.31, 0.038, 0.065), mats["mahogany"])
        add_pivot_box(f"DoorPanel_{door_side}", dp, (sgn * 0.215, 0.0, 0.0), (0.30, 0.022, 0.42), mats["mahogany"])
        add_pivot_box(f"DoorHandle_{door_side}", dp, (sgn * 0.39, -0.026, 0.06), (0.022, 0.020, 0.08), mats["brass"])
        for hz in (-0.17, 0.17):
            h_obj = make_spar(f"DoorHinge_{door_side}_{hz:.2f}", (0, 0, hz - 0.025), (0, 0, hz + 0.025), 0.012, 0.012, mats["brass"], segments=8)
            h_obj.parent = dp

    # 6b. Articulated Sliding Companionway Hatch (slides forward along rails when wind is light!)
    hatch_slide = bpy.data.objects.new("CompanionwayHatchSlide", None)
    hatch_slide.location = (0.0, -3.14, 1.695)
    bpy.context.collection.objects.link(hatch_slide)
    add_pivot_box("HatchRoofMain", hatch_slide, (0.0, 0.0, 0.0), (1.04, 1.24, 0.042), mats["mahogany"])
    add_pivot_box("HatchCrown", hatch_slide, (0.0, 0.0, 0.024), (0.94, 1.20, 0.028), mats["mahogany"])
    add_pivot_box("HatchRunnerL", hatch_slide, (-0.50, 0.0, -0.024), (0.045, 1.24, 0.035), mats["mahogany"])
    add_pivot_box("HatchRunnerR", hatch_slide, (0.50, 0.0, -0.024), (0.045, 1.24, 0.035), mats["mahogany"])
    # Sculpted curved mahogany aft hand-lip matching Photo 1
    add_pivot_box("HatchAftLip", hatch_slide, (0.0, -0.59, 0.048), (0.98, 0.045, 0.045), mats["mahogany"])

    # 6c. Articulated Butterfly Skylight Wings (4 glazed panes + 4 longitudinal brass guard rods, Photo 1!)
    sky_slope = 0.38
    sky_ridge_z = 1.38 + math.tan(sky_slope) * 0.555 + 0.015
    cos_s, sin_s = math.cos(sky_slope), math.sin(sky_slope)
    for wing_side, pivot_x, xs in (("Port", -0.045, -1.0), ("Stbd", 0.045, 1.0)):
        wp = bpy.data.objects.new(f"SkylightWing{wing_side}", None)
        wp.location = (pivot_x, -0.60, sky_ridge_z)
        bpy.context.collection.objects.link(wp)

        # Build child pitched sash parts directly in local coordinates around ridge hinge (rot=(0, xs * sky_slope, 0) pitches outer edge DOWN!)
        wing_rot = (0.0, xs * sky_slope, 0.0)
        mid_d = 0.28
        outer_d = 0.55
        # Top/bottom longitudinal sash rails & fore/aft transverse end rails
        add_pivot_box(f"SkyTopRail_{wing_side}", wp, (xs * 0.035 * cos_s, 0.0, -0.035 * sin_s), (0.065, 2.04, 0.045), mats["mahogany"], rot=wing_rot)
        add_pivot_box(f"SkyEaveRail_{wing_side}", wp, (xs * outer_d * cos_s, 0.0, -outer_d * sin_s), (0.075, 2.04, 0.045), mats["mahogany"], rot=wing_rot)
        for end_y in (-0.985, 0.985):
            add_pivot_box(f"SkyEndStile_{wing_side}_{end_y:.2f}", wp, (xs * mid_d * cos_s, end_y, -mid_d * sin_s), (0.56, 0.07, 0.045), mats["mahogany"], rot=wing_rot)
        # 3 transverse mullions dividing 4 glass panes
        for mul_y in (-0.48, 0.0, 0.48):
            add_pivot_box(f"SkyMullion_{wing_side}_{mul_y:.2f}", wp, (xs * mid_d * cos_s, mul_y, -mid_d * sin_s), (0.50, 0.045, 0.042), mats["mahogany"], rot=wing_rot)
        # 4 dark glass panes recessed inside sash
        for pane_idx, py_c in enumerate((-0.735, -0.24, 0.24, 0.735)):
            add_pivot_box(f"SkyGlass_{wing_side}_{pane_idx}", wp, (xs * mid_d * cos_s, py_c, -mid_d * sin_s), (0.45, 0.43, 0.018), mats["glass"], rot=wing_rot)
        # 4 full-length longitudinal brass guard rods over the glass (characteristic of Tally Ho's skylight!)
        for rod_idx, rd in enumerate((0.15, 0.24, 0.33, 0.42)):
            rx = xs * rd * cos_s
            rz = -rd * sin_s + 0.028
            rod = make_spar(f"SkyBrassRod_{wing_side}_{rod_idx}", (rx, -0.97, rz), (rx, 0.97, rz), 0.0085, 0.0085, mats["brass"], segments=8)
            rod.parent = wp
        # 3 brass ridge hinges
        for hy_r in (-0.75, 0.0, 0.75):
            hg = make_spar(f"SkyHinge_{wing_side}_{hy_r:.2f}", (0.0, hy_r - 0.03, 0.02), (0.0, hy_r + 0.03, 0.02), 0.011, 0.011, mats["brass"], segments=8)
            hg.parent = wp

    # 5. Bower Anchor stowed cleanly INBOARD on starboard foredeck chocks at (+0.56, 5.35, 1.56)
    anchor_obj = bpy.data.objects.new("AnchorObj", None)
    anchor_obj.location = (0.56, 5.35, 1.56)
    bpy.context.collection.objects.link(anchor_obj)
    shank = make_spar("AnchorShank", (0, 0.45, 0.04), (0, -0.55, 0.04), 0.030, 0.038, mats["iron"], segments=8)
    shank.parent = anchor_obj
    stock = make_spar("AnchorStock", (-0.34, 0.36, 0.04), (0.34, 0.36, 0.04), 0.020, 0.020, mats["iron"], segments=8)
    stock.parent = anchor_obj
    fluke_l = make_spar("AnchorArmL", (0, -0.55, 0.04), (-0.28, -0.25, 0.06), 0.028, 0.014, mats["iron"], segments=8)
    fluke_l.parent = anchor_obj
    fluke_r = make_spar("AnchorArmR", (0, -0.55, 0.04), (0.28, -0.25, 0.06), 0.028, 0.014, mats["iron"], segments=8)
    fluke_r.parent = anchor_obj


def render_previews():
    scene = bpy.context.scene
    # Use Workbench or EEVEE Next depending on availability
    available = [e for e in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES")]
    for eng in available:
        try:
            scene.render.engine = eng
            break
        except Exception:
            continue
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.render.image_settings.file_format = "PNG"

    # Bright overcast Scottish sky world light
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.55, 0.64, 0.74, 1.0)
        bg.inputs["Strength"].default_value = 1.6

    # Key sun light
    sun_data = bpy.data.lights.new(name="Sun", type="SUN")
    sun_data.energy = 3.2
    sun = bpy.data.objects.new(name="Sun", object_data=sun_data)
    sun.rotation_euler = (0.7, 0.2, 0.8)
    bpy.context.collection.objects.link(sun)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    def aim_and_render(loc, target, out_name):
        cam.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(ASSETS_DIR, out_name)
        bpy.ops.render.render(write_still=True)

    aim_and_render((19.0, -16.0, 9.5), (0.0, 1.0, 5.5), "preview_quarter.png")
    aim_and_render((26.0, 1.5, 5.0), (0.0, 1.5, 7.0), "preview_side.png")
    aim_and_render((6.5, 11.2, 2.4), (0.0, 6.8, 1.2), "preview_bow.png")
    aim_and_render((16.5, 0.2, 0.2), (0.0, 0.2, -0.2), "preview_hull_profile.png")
    aim_and_render((-4.5, -6.15, -1.0), (0.0, -6.25, -1.0), "preview_stern_prop.png")
    aim_and_render((-1.65, -4.70, 2.38), (0.05, -1.65, 1.35), "preview_deck_closeup.png")
    aim_and_render((-0.75, 3.70, 2.75), (-0.22, 4.88, 1.78), "preview_foredeck.png")
    aim_and_render((-2.80, -9.80, 2.10), (0.0, -7.10, 0.85), "preview_stern.png")
    cam_data.lens = 24
    aim_and_render((0.50, -6.05, 2.15), (0.0, -3.0, 1.25), "preview_helm.png")
    cam_data.lens = 50

    # Remove preview cam & sun before glTF export
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(sun, do_unlink=True)


def main():
    clear_scene()
    tex = generate_textures()
    mats = create_materials(tex)
    build_hull(mats)
    build_deck_and_cockpit(mats)
    build_rig_and_spurs(mats)
    build_articulated_parts(mats)

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    render_previews()

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_lights=False,
        export_cameras=False,
    )
    print("Exported Tally Ho GLB to:", OUT_GLB)


if __name__ == "__main__":
    main()
