"""
Generates Johanna Lucretia (1945 Ghent-built 2-masted Topsail Schooner) in:
  public/models/johanna_lucretia.glb

Historical design & visual references:
  - Built 1945 at Rhoose Shipyard, Ghent, Belgium (heavy North Sea oak trawler hull),
    converted 1954 to a two-masted topsail schooner (operated by The Island Trust).
  - Distinctive livery: gloss/satin black carvel oak topsides, rich red-oxide antifouling,
    crisp white boottop, iconic pale silver-grey / off-white upper bulwark strake framed
    by dark rubbing strake & heavy varnished oak caprail.
  - Full working North Sea deck: proud upward sheer, rounded elliptical cruiser counter stern,
    sheltered aft cockpit with 8-spoke wooden ship's wheel & domed brass binnacle,
    mahogany saloon deckhouse with brass-rimmed windows & butterfly skylight, forward cargo
    hatch, heavy horizontal anchor windlass & samson post, aft quarter lifebuoys,
    angled stern flagstaff (for animated Red Ensign), heavy bowsprit with dolphin striker &
    bowsprit netting.
  - Authentic 2-masted Topsail Schooner rig:
    * Foremast with 4 shrouds/side + dense wooden ratlines, crosstrees/top, boomed gaff foresail
      (ForeBoomPivot, ForeGaffPivot) AND articulated horizontal wooden yards
      (ForeLowerYardPivot, ForeUpperYardPivot) for the iconic Square Fore-Topsail ("Hunier carré")!
    * Mainmast (taller, 20.1 m) with 4 shrouds/side + ratlines, crosstrees, boomed gaff mainsail
      (BoomPivot, GaffPivot), main gaff topsail & main topmast/fisherman staysail.

Coordinate system (Blender):
  +X = Starboard, -X = Port
  +Y = Forward (Bow), -Y = Aft (Stern)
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
from mathutils import Vector
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_tally_ho as th
import build_classic_yachts as cy

OUT_DIR = os.path.join(th.ROOT_DIR, "public", "models")

# Complete 5x7 bitmap glyphs for "JOHANNA LUCRETIA"
JL_GLYPHS = {
    **cy.GLYPHS,
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
}

# Hull principal dimensions (scaled ~16.5 m LOD to feel visibly larger & fuller than La Goleta
# while staying cleanly aligned with ocean.ts cockpit cutout & bow/stern wake envelope)
JL_Y_MIN = -8.10     # Sleek overhanging counter stern (voûte élancée)
JL_Y_MAX = 8.35      # Proud raked North Sea stemhead
JL_BEAM_MAX = 2.08   # Half-beam amidships (4.16 m beam)
JL_STERN_POST_Y = -6.55
JL_STERN_RAKE = 0.16  # Classic trawler slightly-raked sternpost


def jl_sheer_z(y: float) -> float:
    """Bold North Sea trawler sheerline (deck edge height above WL)."""
    t = max(0.0, min(1.0, (y - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)))
    base = 1.18
    aft_lift = 0.24 * max(0.0, (0.42 - t) / 0.42) ** 1.95
    fwd_lift = 0.56 * max(0.0, (t - 0.42) / 0.58) ** 1.85
    return base + aft_lift + fwd_lift


def jl_bulwark_h(y: float) -> float:
    """Solid timber bulwark height above deck (deepest at bow & waist, ~38-46 cm)."""
    t = max(0.0, min(1.0, (y - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)))
    return 0.36 + 0.08 * (t ** 1.3)


def jl_half_beam(y: float, stern_style: str = "counter") -> float:
    """Full-bodied schooner beam curve with graceful tapering aft counter (elliptical or raked transom)."""
    t = max(0.0, min(1.0, (y - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)))
    if stern_style == "transom":
        # La Belle Poule: classic Paimpol Icelandic schooner — clean taper to a crisp trapezoidal transom (~2.04 m wide)
        if t <= 0.001:
            return 1.02
        if t < 0.24:
            u = t / 0.24
            return 1.02 + 0.72 * (u ** 0.82)
        if t < 0.56:
            u = (t - 0.24) / 0.32
            return 1.74 + (JL_BEAM_MAX - 1.74) * math.sin(u * math.pi * 0.5)
        u = (t - 0.56) / 0.44
        return JL_BEAM_MAX * ((1.0 - (u ** 1.82)) ** 0.68)

    # Johanna Lucretia: sleeker overhanging elliptical counter stern (narrower, pinched cleanly aft)
    if t <= 0.001:
        return 0.74
    if t < 0.22:
        u = t / 0.22
        return 0.74 + 0.96 * (u ** 0.85)
    if t < 0.56:
        u = (t - 0.22) / 0.34
        return 1.70 + (JL_BEAM_MAX - 1.70) * math.sin(u * math.pi * 0.5)
    # Proud flared trawler bow tapering cleanly to the oak stempost
    u = (t - 0.56) / 0.44
    return JL_BEAM_MAX * ((1.0 - (u ** 1.82)) ** 0.68)


def _jl_smoothstep(edge0: float, edge1: float, x: float) -> float:
    """C2-continuous quintic smootherstep supporting both edge0 < edge1 and edge0 > edge1."""
    denom = edge1 - edge0
    if abs(denom) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / denom))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def jl_canoe_z(y: float) -> float:
    """C2-continuous classic North Sea / Paimpol schooner canoe-body buttock curve
    (EXACT matched quadratic curvature d²z/dy² across y=-0.30, ZERO midships pinch/bulge!)."""
    if y <= -0.30:
        # Matched quadratic + cubic: d²z/dy² at y=-0.30 is 2 * 1.185 / 7.80² = 0.0389 m⁻¹
        u = max(0.0, min(1.0, (-0.30 - y) / (abs(JL_Y_MIN) - 0.30)))
        return -1.20 + 1.185 * (u * u) + 1.035 * (u * u * u)
    if y <= 7.55:
        # Matched quadratic: d²z/dy² at y=-0.30 is 2 * 1.20 / 7.85² = 0.0389 m⁻¹ (EXACT C2 match!)
        u = (y + 0.30) / (7.55 + 0.30)
        return -1.20 + 1.20 * (u * u)
    # Smooth C1-matched forward stem above waterline (slope at y=7.55 is 2.40/7.85 = 0.306)
    u = max(0.0, min(1.0, (y - 7.55) / (JL_Y_MAX - 7.55)))
    return 0.245 * u + 1.655 * (u * u)


def jl_keel_z(y: float) -> float:
    """Heavy full-length oak keel with aft drag, flush raked sternpost, and C2-smooth forefoot."""
    y_heel = JL_STERN_POST_Y + 2.30 * math.tan(JL_STERN_RAKE)  # ~ -6.179 m
    if y <= JL_STERN_POST_Y:
        return jl_canoe_z(y)
    if y <= y_heel:
        z_sp = -(y - JL_STERN_POST_Y) / max(1e-4, math.tan(JL_STERN_RAKE))
        return max(-2.30, min(jl_canoe_z(y), z_sp))
    if y <= 7.55:
        # Unclamped straight keel drag line blended with C2 quintic smootherstep into canoe body
        z_keel = -2.30 + 0.036 * (y - y_heel)
        t_ff = _jl_smoothstep(3.00, 7.55, y)
        return z_keel * (1.0 - t_ff) + jl_canoe_z(y) * t_ff
    return jl_canoe_z(y)


def jl_station_profile(y: float, n_half: int = 24, stern_style: str = "counter"):
    """
    C-infinity smooth classic topsail schooner wineglass S-curve section:
    - Two-band fixed topology: keel fin band (k=0..7, z in [kz, cz]) + canoe body band (k=8..24, z in [cz, sz]).
      Because canoe-body rings depend ONLY on smooth cz(y) & sz(y) and NEVER on kz(y), the canoe body
      flows 100% undisturbed past the sternpost into the counter overhang with ZERO step/crantage!
    - Single continuous softplus garboard transition (ZERO ridge/diagonal shadow).
    """
    hb = jl_half_beam(y, stern_style=stern_style)
    sz = jl_sheer_z(y)
    bh = jl_bulwark_h(y)
    kz = jl_keel_z(y)
    cz = max(kz, min(sz - 0.18, jl_canoe_z(y)))

    t_aft = _jl_smoothstep(-2.40, -7.20, y)
    t_fwd = _jl_smoothstep(2.50, 7.60, y)
    # Taper keel thickness smoothly over a long 1.4m run toward the sternpost & counter so ZERO step/rib forms
    keel_hw = 0.125 * (1.0 - 0.78 * t_fwd) * (1.0 - 0.92 * _jl_smoothstep(-5.20, -6.65, y))

    # Full sturdy schooner bilge amidships -> sleek V-counter aft (flatter for Paimpol transom) & fine entry forward
    aft_exp = 0.42 if stern_style == "transom" else 0.32
    bilge_exp = 0.72 + aft_exp * t_aft + 0.45 * t_fwd

    n_keel = 8
    n_canoe = max(8, n_half - n_keel)
    fin_h = max(0.0, cz - kz)
    fin_fade = _jl_smoothstep(0.0, 0.25, fin_h)

    def _x_canoe(u_c: float) -> float:
        # Pure canoe-body wineglass section (100% independent of kz(y)!)
        g = _jl_smoothstep(0.0, 0.42, u_c)
        arc = math.sin(u_c * math.pi * 0.502) ** bilge_exp
        hollow = u_c ** 1.45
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
    # Band 2: Canoe body (k = 0 .. n_canoe), z in [cz, sz] — 100% independent of kz(y)!
    for k in range(n_canoe + 1):
        u_c = k / n_canoe
        z = cz + (sz - cz) * (u_c ** 0.96)
        xc = _x_canoe(u_c)
        # Smooth C2 blend of keel thickness into the canoe body above cz (zero derivative jump at u_c=0!)
        keel_contrib = keel_hw * fin_fade * ((1.0 - _jl_smoothstep(0.0, 0.42, u_c)) ** 1.5)
        x = min(hb, xc + keel_contrib)
        if k == 0 and fin_h < 1e-4:
            x = 0.0
        pts.append((x, z))

    # Upper bulwark strake above deck sheerline
    t_fwd_n = max(0.0, min(1.0, (y - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)))
    flare = 1.0 + (0.045 if stern_style == "transom" else 0.025) * (t_fwd_n - 0.35)
    pts.append((hb * (0.995 + 0.008 * t_fwd_n), sz + bh * 0.06))   # Dark rubbing strake bottom
    pts.append((hb * (1.008 + 0.008 * t_fwd_n), sz + bh * 0.14))   # Rubbing strake lip
    pts.append((hb * flare, sz + bh * 0.92))                      # Upper bulwark strake top
    pts.append((hb * flare, sz + bh))                             # Caprail seat
    return pts


def make_jl_hull_texture(tex_name: str) -> bpy.types.Image:
    """
    Carvel-planked hull texture mapped by UV v = normalized vertical coordinate:
      - Below waterline (z < 0.08): rich red-oxide North Sea antifouling
      - Boottop (0.08 .. 0.15): crisp off-white waterline stripe
      - Main topsides (0.15 .. sheer): deep satin black oak planking with subtle carvel seams
      - Rubbing strake + upper bulwark: handled cleanly via sheer-relative material strip!
    """
    rng = np.random.default_rng(1945)
    cw, ch = 512, 1024
    cv = np.linspace(0, 1, ch, endpoint=False)[:, None]
    cz = cv * 4.8 - 2.5  # Maps z in [-2.5 .. +2.3]
    carvel_planks = 60
    cf = (cv * carvel_planks) % 1.0
    c_seam = (cf < 0.045) & (cz >= 0.16)
    c_noise = 0.007 * rng.normal(0, 1, (ch, cw))

    is_antifoul = cz < 0.08
    is_boottop = (cz >= 0.08) & (cz < 0.155)

    # Satin charcoal-black oak topsides & warm iron-oxide red antifouling
    tr, tg, tb = 0.036, 0.040, 0.046
    ar, ag, ab = 0.45, 0.105, 0.082
    br, bg, bb = 0.90, 0.89, 0.85

    r = np.where(is_antifoul, ar + c_noise * 0.45, np.where(is_boottop, br, np.where(c_seam, tr * 0.58, tr + c_noise)))
    g = np.where(is_antifoul, ag + c_noise * 0.45, np.where(is_boottop, bg, np.where(c_seam, tg * 0.58, tg + c_noise)))
    b = np.where(is_antifoul, ab + c_noise * 0.45, np.where(is_boottop, bb, np.where(c_seam, tb * 0.58, tb + c_noise)))
    return th.make_image_from_array(tex_name, np.stack([r, g, b], axis=-1))


def make_jl_nameplate(text: str, tex_name: str) -> bpy.types.Image:
    nw, nh = 512, 160
    nu = np.linspace(0, 1, nw)[None, :]
    nv = np.linspace(0, 1, nh)[:, None]
    grain = 0.018 * np.sin(nu * 36.0 + 2.0 * np.sin(nv * 18.0))
    rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    rgb[:, :, 0] = np.clip(0.05 + grain, 0.02, 0.20)
    rgb[:, :, 1] = np.clip(0.055 + grain, 0.02, 0.20)
    rgb[:, :, 2] = np.clip(0.065 + grain, 0.02, 0.22)

    scale_x, scale_y = 4, 7
    total_w = len(text) * 6 * scale_x
    start_x = max(16, (nw - total_w) // 2)
    start_y = (nh - 7 * scale_y) // 2
    for ci, ch in enumerate(text.upper()):
        g = JL_GLYPHS.get(ch, JL_GLYPHS[" "])
        for row_i, row in enumerate(g):
            py0 = start_y + (6 - row_i) * scale_y
            for col_i, bit in enumerate(row):
                if bit == "1":
                    px0 = start_x + (ci * 6 + col_i) * scale_x
                    if 0 <= px0 and px0 + scale_x < nw:
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 0] = 0.96
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 1] = 0.82
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 2] = 0.34
    rgb[14:19, 20 : nw - 20] = [0.92, 0.78, 0.30]
    rgb[nh - 19 : nh - 14, 20 : nw - 20] = [0.92, 0.78, 0.30]
    return th.make_image_from_array(tex_name, rgb)


def create_jl_materials():
    tex = th.generate_textures()
    tex["jl_hull"] = make_jl_hull_texture("JL_CarvelHull")
    tex["jl_teak"] = cy.make_custom_teak_texture("JL_IrokoDeck", (0.58, 0.45, 0.31), seam_dark=0.055)
    tex["jl_name"] = make_jl_nameplate("JOHANNA LUCRETIA", "JL_Nameplate")

    mats = th.create_materials(tex)
    mats["hull_black"] = th.make_mat(
        "JLHullBlack", (0.04, 0.042, 0.048, 1.0), roughness=0.26, coat=0.35, coat_roughness=0.14, image=tex["jl_hull"]
    )
    # Iconic pale silver-grey / warm parchment-white upper bulwark strake (signature of Johanna Lucretia!)
    mats["bulwark_grey"] = th.make_mat(
        "JLBulwarkStrake", (0.76, 0.75, 0.71, 1.0), roughness=0.40, coat=0.12, coat_roughness=0.22
    )
    mats["bulwark_inner"] = th.make_mat(
        "JLBulwarkInner", (0.79, 0.77, 0.72, 1.0), roughness=0.52
    )
    mats["rubbing_dark"] = th.make_mat(
        "JLRubbingStrake", (0.07, 0.055, 0.045, 1.0), roughness=0.42
    )
    mats["oak_rail"] = th.make_mat(
        "JLOakCaprail", (0.30, 0.14, 0.06, 1.0), roughness=0.32, coat=0.26, coat_roughness=0.15, image=tex["mahogany"]
    )
    mats["teak"] = th.make_mat(
        "JLIrokoDeck", (0.58, 0.45, 0.31, 1.0), roughness=0.68, image=tex["jl_teak"]
    )
    mats["mahogany"] = th.make_mat(
        "JLMahogany", (0.34, 0.13, 0.05, 1.0), roughness=0.30, coat=0.30, coat_roughness=0.14, image=tex["mahogany"]
    )
    mats["deckhouse_roof"] = th.make_mat(
        "JLDeckhouseRoof", (0.86, 0.83, 0.76, 1.0), roughness=0.72
    )
    mats["antifouling"] = th.make_mat("JLAntifouling", (0.45, 0.105, 0.082, 1.0), roughness=0.52)
    mats["spruce"] = th.make_mat(
        "JLSpruceSpar", (0.64, 0.40, 0.18, 1.0), roughness=0.34, coat=0.22, coat_roughness=0.18, image=tex["spruce"]
    )
    mats["yard_wood"] = th.make_mat(
        "JLYardSpar", (0.56, 0.34, 0.15, 1.0), roughness=0.36, coat=0.18, coat_roughness=0.20, image=tex["spruce"]
    )
    mats["transom_name"] = th.make_mat(
        "JLNameplateMat", (0.05, 0.055, 0.065, 1.0), roughness=0.28, coat=0.28, coat_roughness=0.14, image=tex["jl_name"]
    )
    mats["lifebuoy_band"] = th.make_mat("JLLifebuoyOrange", (0.85, 0.24, 0.08, 1.0), roughness=0.58)
    mats["netting"] = th.make_mat("JLBowspritNet", (0.65, 0.58, 0.45, 1.0), roughness=0.90)
    mats["furled_sail"] = th.make_mat("JLFurledCanvas", (0.88, 0.84, 0.74, 1.0), roughness=0.88)
    mats["crimson_vent"] = th.make_mat("JLVentRed", (0.58, 0.08, 0.07, 1.0), roughness=0.45)
    return mats


def build_jl_hull(mats, stern_style: str = "counter"):
    """Builds the carvel-planked oak hull with either sleek elliptical counter (Johanna Lucretia) or flat raked Paimpol transom (La Belle Poule)."""
    ys = np.concatenate([
        np.linspace(JL_Y_MIN, -6.58, 12, endpoint=False),
        np.linspace(-6.58, -6.10, 10, endpoint=False),
        np.linspace(-6.10, 5.50, 42, endpoint=False),
        np.linspace(5.50, JL_Y_MAX, 16),
    ])

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    rings = []
    n_half = 24
    stern_rake_slope = 0.50 if stern_style == "transom" else 0.32
    kz_aft = jl_keel_z(JL_Y_MIN)

    def stern_y_shift(yf: float, z: float) -> float:
        if yf >= -6.50:
            return 0.0
        aft_t = max(0.0, min(1.0, (-6.50 - yf) / (-6.50 - JL_Y_MIN)))
        aft_t = aft_t * aft_t * (3.0 - 2.0 * aft_t)
        return -max(0.0, z - kz_aft) * stern_rake_slope * aft_t

    # Profile indices: 0..20 = keel to deck sheer, 21..22 = rubbing strake, 23..24 = upper bulwark strake
    for y in ys:
        yf = float(y)
        prof = jl_station_profile(yf, n_half=n_half, stern_style=stern_style)
        ring = []
        # Port side (top down to keel, excluding keel centerline)
        for x, z in reversed(prof[1:]):
            ring.append(bm.verts.new((-x, yf + stern_y_shift(yf, z), z)))
        # Keel centerline
        z_k = prof[0][1]
        ring.append(bm.verts.new((0.0, yf + stern_y_shift(yf, z_k), z_k)))
        # Starboard side (keel up to rail)
        for x, z in prof[1:]:
            ring.append(bm.verts.new((x, yf + stern_y_shift(yf, z), z)))
        rings.append(ring)

    n_ring = len(rings[0])
    # Material slots: 0 = hull_black (carvel UV), 1 = rubbing_dark, 2 = bulwark_grey
    for i in range(len(rings) - 1):
        for j in range(n_ring - 1):
            v00 = rings[i][j]
            v10 = rings[i + 1][j]
            v11 = rings[i + 1][j + 1]
            v01 = rings[i][j + 1]
            f = bm.faces.new((v00, v10, v11, v01))
            f.smooth = True

            # Determine distance from rail edge on either port (j=0) or starboard (j=n_ring-2)
            edge_dist = min(j, (n_ring - 2) - j)
            if edge_dist <= 1:
                f.material_index = 2  # Upper bulwark strake
            elif edge_dist == 2:
                f.material_index = 1  # Rubbing strake moulding
            else:
                f.material_index = 0  # Carvel topsides + boottop + antifouling

            for loop in f.loops:
                co = loop.vert.co
                u_tex = (co.y - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)
                v_tex = (co.z + 2.5) / 4.8
                loop[uv_layer].uv = (u_tex, v_tex)

    # Close stern: flat crisp raked transom (La Belle Poule) vs sleek slightly-curved counter (Johanna Lucretia)
    aft_ring = rings[0]
    aft_center_z = 0.5 * (kz_aft + jl_sheer_z(JL_Y_MIN) + jl_bulwark_h(JL_Y_MIN))
    aft_bulge = 0.0 if stern_style == "transom" else -0.07
    aft_center_y = JL_Y_MIN + stern_y_shift(JL_Y_MIN, aft_center_z) + aft_bulge
    aft_center = bm.verts.new((0.0, aft_center_y, aft_center_z))
    for j in range(n_ring - 1):
        f = bm.faces.new((aft_ring[j + 1], aft_ring[j], aft_center))
        f.smooth = stern_style != "transom"
        edge_dist = min(j, (n_ring - 2) - j)
        f.material_index = 2 if edge_dist <= 1 else 0
        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (0.0, (co.z + 2.5) / 4.8)

    # Close bow stem cleanly
    fwd_ring = rings[-1]
    fwd_mid = bm.verts.new((0.0, JL_Y_MAX + 0.04, jl_sheer_z(JL_Y_MAX) + 0.18))
    for j in range(n_ring - 1):
        f = bm.faces.new((fwd_ring[j], fwd_ring[j + 1], fwd_mid))
        f.smooth = True
        edge_dist = min(j, (n_ring - 2) - j)
        f.material_index = 2 if edge_dist <= 1 else 0
        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (1.0, (co.z + 2.5) / 4.8)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("JLHullMesh")
    bm.to_mesh(me)
    bm.free()

    hull_obj = bpy.data.objects.new("Hull", me)
    hull_obj.data.materials.append(mats["hull_black"])
    hull_obj.data.materials.append(mats["rubbing_dark"])
    hull_obj.data.materials.append(mats["bulwark_grey"])
    bpy.context.collection.objects.link(hull_obj)

    # Stempost oak timber & bow cutwater knee
    cy.add_bar("JLStemPost", (0.0, 7.55, 0.02), (0.0, JL_Y_MAX + 0.05, jl_sheer_z(JL_Y_MAX) + jl_bulwark_h(JL_Y_MAX) - 0.02), 0.11, 0.095, mats["rubbing_dark"], segments=10)

    # Quarter nameboards conforming cleanly to the curved aft bulwark on both port & starboard sides
    nb_segs = 12
    y_aft_nb = -6.50
    y_fwd_nb = -4.65
    nb_h = 0.24
    for side in (-1, 1):
        bm_nb = bmesh.new()
        uv_layer = bm_nb.loops.layers.uv.new("UVMap")
        bot_verts = []
        top_verts = []
        for s in range(nb_segs + 1):
            t = s / nb_segs
            # Starboard (+1): bow on left (u=0) -> stern on right (u=1)
            # Port (-1): stern on left (u=0) -> bow on right (u=1)
            y_pos = (y_fwd_nb + (y_aft_nb - y_fwd_nb) * t) if side > 0 else (y_aft_nb + (y_fwd_nb - y_aft_nb) * t)
            hb = jl_half_beam(y_pos, stern_style=stern_style)
            sz = jl_sheer_z(y_pos)
            bh = jl_bulwark_h(y_pos)
            zc = sz + bh * 0.52
            x_out = side * (hb + 0.028)
            bot_verts.append(bm_nb.verts.new((x_out, y_pos, zc - nb_h * 0.5)))
            top_verts.append(bm_nb.verts.new((x_out, y_pos, zc + nb_h * 0.5)))
        for s in range(nb_segs):
            u0 = s / nb_segs
            u1 = (s + 1) / nb_segs
            # Outward-facing quad normal (+X on stbd, -X on port)
            f = bm_nb.faces.new((bot_verts[s], bot_verts[s + 1], top_verts[s + 1], top_verts[s]))
            f.smooth = True
            uvs = ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv
        bmesh.ops.recalc_face_normals(bm_nb, faces=bm_nb.faces)
        nb_mesh = bpy.data.meshes.new(f"JLNameboard_{side}")
        bm_nb.to_mesh(nb_mesh)
        bm_nb.free()
        nb = bpy.data.objects.new(f"JLNameboard_{side}", nb_mesh)
        nb.data.materials.append(mats["transom_name"])
        bpy.context.collection.objects.link(nb)

    # Stern nameplate flush on the raked transom / counter (right-side up, matching aft-rake slope!)
    nz = jl_sheer_z(JL_Y_MIN) + 0.10
    ny_plate = JL_Y_MIN + stern_y_shift(JL_Y_MIN, nz) + (aft_bulge - 0.042)
    rake_ang = math.atan(stern_rake_slope)
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, ny_plate, nz))
    sb = bpy.context.active_object
    sb.name = "JLSternNameplate"
    sb.scale = (1.26 if stern_style == "transom" else 0.96, 0.23, 1.0)
    sb.rotation_euler = (math.pi * 0.5 + rake_ang, 0.0, 0.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    sb.data.materials.append(mats["transom_name"])


def build_jl_deck_and_cockpit(mats, stern_style: str = "counter"):
    """Builds the iroko/teak main deck, solid raised inner bulwarks, oak caprail, sheltered aft cockpit & deckhouses."""
    stern_rake_slope = 0.50 if stern_style == "transom" else 0.32
    kz_aft = jl_keel_z(JL_Y_MIN)

    def stern_y_shift(yf: float, z: float) -> float:
        if yf >= -6.50:
            return 0.0
        aft_t = max(0.0, min(1.0, (-6.50 - yf) / (-6.50 - JL_Y_MIN)))
        aft_t = aft_t * aft_t * (3.0 - 2.0 * aft_t)
        return -max(0.0, z - kz_aft) * stern_rake_slope * aft_t

    # 1. Main Iroko/Teak Working Deck with recessed aft helm cockpit opening (y = -6.05 .. -4.15, |x| < 1.05)
    ys_deck = np.linspace(JL_Y_MIN + 0.04, JL_Y_MAX - 0.04, 48)
    cockpit_y0, cockpit_y1 = -6.05, -4.15
    cockpit_hw = 1.04
    cockpit_sole_z = 0.82

    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.verify()

    n_u = 16
    deck_rows = []
    for y in ys_deck:
        yf = float(y)
        hb = jl_half_beam(yf, stern_style=stern_style) * 0.985
        sz = jl_sheer_z(yf)
        y_sh = stern_y_shift(yf, sz)
        row = []
        for iu in range(n_u + 1):
            u = -1.0 + 2.0 * (iu / n_u)
            x = u * hb
            camber = 0.08 * (1.0 - u * u)
            z = sz + camber
            row.append(bm.verts.new((x, yf + y_sh, z)))
        deck_rows.append((yf, row))

    for i in range(len(deck_rows) - 1):
        y0, r0 = deck_rows[i]
        y1, r1 = deck_rows[i + 1]
        ym = 0.5 * (y0 + y1)
        for j in range(n_u):
            xm = 0.25 * (r0[j].co.x + r0[j + 1].co.x + r1[j].co.x + r1[j + 1].co.x)
            if cockpit_y0 < ym < cockpit_y1 and abs(xm) < cockpit_hw - 0.04:
                continue
            f = bm.faces.new((r0[j], r0[j + 1], r1[j + 1], r1[j]))
            f.smooth = False
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_l].uv = (co.x * 1.25 + 0.5, co.y * 0.45 + 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m_deck = bpy.data.meshes.new("JLDeckMesh")
    bm.to_mesh(m_deck)
    bm.free()
    deck_obj = bpy.data.objects.new("MainDeck", m_deck)
    deck_obj.data.materials.append(mats["teak"])
    bpy.context.collection.objects.link(deck_obj)

    # 2. Recessed Aft Helm Cockpit Well (teak sole, varnished coamings, bench seats)
    ck_yc = 0.5 * (cockpit_y0 + cockpit_y1)
    ck_len = cockpit_y1 - cockpit_y0
    cy.add_box("JLCockpitSole", (0.0, ck_yc, cockpit_sole_z), (cockpit_hw * 2.06, ck_len + 0.14, 0.07), mats["teak"])
    # Side & end cockpit walls + continuous side coamings extending straight forward to the deckhouse bulkhead (y = -3.75)
    coam_y0, coam_y1 = cockpit_y0 - 0.08, -3.75
    coam_yc = 0.5 * (coam_y0 + coam_y1)
    coam_len = coam_y1 - coam_y0
    for side in (-1, 1):
        cy.add_box(f"JLCockpitWall_{side}", (side * cockpit_hw, ck_yc, 1.12), (0.08, ck_len + 0.10, 0.62), mats["mahogany"])
        cy.add_box(f"JLCockpitBench_{side}", (side * (cockpit_hw - 0.24), ck_yc, 1.06), (0.42, ck_len - 0.16, 0.06), mats["teak"])
        cy.add_box(f"JLCockpitCoaming_{side}", (side * (cockpit_hw + 0.03), coam_yc, 1.44), (0.09, coam_len, 0.14), mats["oak_rail"])
    cy.add_box("JLCockpitAftWall", (0.0, cockpit_y0, 1.14), (cockpit_hw * 2.10, 0.09, 0.68), mats["mahogany"])
    cy.add_box("JLCockpitFwdWall", (0.0, cockpit_y1, 1.11), (cockpit_hw * 2.04, 0.09, 0.62), mats["mahogany"])
    cy.add_box("JLCockpitAftCoaming", (0.0, cockpit_y0 - 0.02, 1.48), (cockpit_hw * 2.16, 0.12, 0.14), mats["oak_rail"])

    # 3. Inner Bulwark Lining, Oak Timber Stanchions & Heavy Varnished Oak Caprail all around
    rail_ys = np.linspace(JL_Y_MIN + 0.08, JL_Y_MAX - 0.06, 36)
    for side in (-1, 1):
        bm_in = bmesh.new()
        bm_cap = bmesh.new()
        in_prev = None
        cap_prev = None
        for idx, y in enumerate(rail_ys):
            yf = float(y)
            hb = jl_half_beam(yf, stern_style=stern_style)
            sz = jl_sheer_z(yf)
            bh = jl_bulwark_h(yf)
            t_fwd = max(0.0, min(1.0, (yf - JL_Y_MIN) / (JL_Y_MAX - JL_Y_MIN)))
            flare = 1.0 + (0.045 if stern_style == "transom" else 0.025) * (t_fwd - 0.35)
            x_in0 = side * (hb * 0.945)
            x_in1 = side * (hb * flare - 0.09)
            x_out1 = side * (hb * flare + 0.035)
            y_bot = yf + stern_y_shift(yf, sz)
            y_top = yf + stern_y_shift(yf, sz + bh)

            v_bot = bm_in.verts.new((x_in0, y_bot, sz - 0.02))
            v_top = bm_in.verts.new((x_in1, y_top, sz + bh))
            if in_prev is not None:
                if side > 0:
                    bm_in.faces.new((in_prev[0], v_bot, v_top, in_prev[1]))
                else:
                    bm_in.faces.new((v_bot, in_prev[0], in_prev[1], v_top))
            in_prev = (v_bot, v_top)

            # Heavy oak caprail running continuously atop the bulwark
            c_in_b = bm_cap.verts.new((x_in1 - side * 0.03, y_top, sz + bh - 0.01))
            c_out_b = bm_cap.verts.new((x_out1, y_top, sz + bh - 0.01))
            c_out_t = bm_cap.verts.new((x_out1, y_top, sz + bh + 0.065))
            c_in_t = bm_cap.verts.new((x_in1 - side * 0.03, y_top, sz + bh + 0.065))
            cur_cap = (c_in_b, c_out_b, c_out_t, c_in_t)
            if cap_prev is not None:
                for k in range(4):
                    kn = (k + 1) % 4
                    if side > 0:
                        bm_cap.faces.new((cap_prev[k], cur_cap[k], cur_cap[kn], cap_prev[kn]))
                    else:
                        bm_cap.faces.new((cur_cap[k], cap_prev[k], cap_prev[kn], cur_cap[kn]))
            cap_prev = cur_cap

            # Vertical oak timber stanchions inside the bulwark every 2 stations
            if idx % 2 == 1 and idx < len(rail_ys) - 1:
                cy.add_box(
                    f"JLStanchion_{side}_{idx}",
                    (side * (hb * 0.945), 0.5 * (y_bot + y_top), sz + bh * 0.48),
                    (0.065, 0.085, bh * 0.96),
                    mats["oak_rail"],
                )

        bmesh.ops.recalc_face_normals(bm_in, faces=bm_in.faces)
        m_in = bpy.data.meshes.new(f"JLInnerBulwarkMesh_{side}")
        bm_in.to_mesh(m_in)
        bm_in.free()
        o_in = bpy.data.objects.new(f"JLInnerBulwark_{side}", m_in)
        o_in.data.materials.append(mats["bulwark_inner"])
        bpy.context.collection.objects.link(o_in)

        bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
        m_cap = bpy.data.meshes.new(f"JLCaprailMesh_{side}")
        bm_cap.to_mesh(m_cap)
        bm_cap.free()
        o_cap = bpy.data.objects.new(f"JLCaprail_{side}", m_cap)
        o_cap.data.materials.append(mats["oak_rail"])
        bpy.context.collection.objects.link(o_cap)

    # Stern taffrail oak cap connecting port & starboard caprails along the raked stern top
    stern_sz = jl_sheer_z(JL_Y_MIN)
    stern_bh = jl_bulwark_h(JL_Y_MIN)
    stern_hb = jl_half_beam(JL_Y_MIN, stern_style=stern_style)
    stern_top_y = JL_Y_MIN + stern_y_shift(JL_Y_MIN, stern_sz + stern_bh)
    cy.add_box("JLTaffrailCap", (0.0, stern_top_y + 0.04, stern_sz + stern_bh + 0.03), (stern_hb * 2.02, 0.16, 0.075), mats["oak_rail"])

    # 4. Aft Quarter Lifebuoys hung cleanly OUTBOARD of the aft stanchion rail (zero bulwark/rail clipping!)
    for side in (-1, 1):
        ly = -5.45
        hb = jl_half_beam(ly)
        sz = jl_sheer_z(ly)
        bh = jl_bulwark_h(ly)
        cy.add_lifebuoy(f"JLAftLifebuoy_{side}", (side * (hb + 0.145), ly, sz + bh + 0.24), (0.0, math.pi * 0.5, 0.0), mats, radius=0.20, tube=0.040)
        cy.add_bar(f"JLLifebuoyBracket_{side}", (side * (hb * 0.98), ly, sz + bh + 0.43), (side * (hb + 0.145), ly, sz + bh + 0.43), 0.012, 0.012, mats["brass"], segments=8)
        # Galvanized aft stanchion rails around quarterdeck
        for sy_i, sy_pos in enumerate((-6.75, -5.95, -5.05)):
            hb_s = jl_half_beam(sy_pos) * 0.98
            sz_s = jl_sheer_z(sy_pos) + jl_bulwark_h(sy_pos)
            cy.add_bar(f"JLAftRailPost_{side}_{sy_i}", (side * hb_s, sy_pos, sz_s), (side * hb_s, sy_pos, sz_s + 0.44), 0.015, 0.014, mats["iron"], segments=8)
        cy.add_bar(
            f"JLAftTopRail_{side}",
            (side * jl_half_beam(-6.75) * 0.98, -6.75, jl_sheer_z(-6.75) + jl_bulwark_h(-6.75) + 0.43),
            (side * jl_half_beam(-5.05) * 0.98, -5.05, jl_sheer_z(-5.05) + jl_bulwark_h(-5.05) + 0.43),
            0.015, 0.015, mats["oak_rail"], segments=8,
        )

    # 5. Classic Varnished Mahogany Saloon Deckhouse + Companionway + Skylight (y = -3.75 .. -0.45)
    dh_y0, dh_y1 = -3.75, -0.45
    dh_yc = 0.5 * (dh_y0 + dh_y1)
    dh_len = dh_y1 - dh_y0
    dh_hw = 1.06

    for side in (-1, 1):
        cy.add_box(f"JLDeckhouseSide_{side}", (side * dh_hw, dh_yc, 1.46), (0.08, dh_len, 0.50), mats["mahogany"])
        cy.add_box(f"JLDeckhouseTrim_{side}", (side * (dh_hw + 0.02), dh_yc, 1.71), (0.10, dh_len + 0.06, 0.05), mats["oak_rail"])
        cy.add_bar(f"JLDeckhouseGrab_{side}", (side * (dh_hw - 0.08), dh_y0 + 0.15, 1.80), (side * (dh_hw - 0.08), dh_y1 - 0.15, 1.80), 0.018, 0.018, mats["oak_rail"], segments=10)
        # 4 brass-rimmed bronze portholes with glowing warm cabin glass
        for pi, py in enumerate((-3.20, -2.35, -1.50, -0.82)):
            cy.add_bar(f"PortholeRim_{side}_{pi}", (side * (dh_hw + 0.025), py, 1.50), (side * (dh_hw + 0.05), py, 1.50), 0.10, 0.095, mats["brass"], segments=20)
            cy.add_bar(f"PortholeGlass_{side}_{pi}", (side * (dh_hw + 0.03), py, 1.50), (side * (dh_hw + 0.048), py, 1.50), 0.072, 0.072, mats["glass"], segments=18)

    cy.add_box("JLDeckhouseFwdWall", (0.0, dh_y1, 1.47), (dh_hw * 2.04, 0.08, 0.52), mats["mahogany"])
    cy.add_box("JLDeckhouseAftWallP", (-0.70, dh_y0, 1.47), (0.76, 0.08, 0.52), mats["mahogany"])
    cy.add_box("JLDeckhouseAftWallS", (0.70, dh_y0, 1.47), (0.76, 0.08, 0.52), mats["mahogany"])
    cy.add_box("JLDeckhouseRoof", (0.0, dh_yc + 0.40, 1.74), (dh_hw * 2.12, dh_len - 0.80, 0.07), mats["deckhouse_roof"])
    cy.add_box("JLDeckhouseCrown", (0.0, dh_yc + 0.40, 1.78), (1.36, dh_len - 0.86, 0.05), mats["deckhouse_roof"])
    # Aft companionway cheeks & sliding hatch (animated by TallyHoBoat!)
    for side in (-1, 1):
        cy.add_box(f"JLCompCheek_{side}", (side * 0.72, dh_y0 + 0.40, 1.74), (0.68, 0.84, 0.06), mats["deckhouse_roof"])
        cy.add_box(f"JLCompTrack_{side}", (side * 0.37, dh_y0 + 0.42, 1.79), (0.06, 0.90, 0.05), mats["oak_rail"])

    hatch_slide = cy.add_box("CompanionwayHatchSlide", (0.0, dh_y0 + 0.44, 1.81), (0.74, 0.86, 0.055), mats["mahogany"])
    # Companionway double doors (animated by wind strength)
    for side, name in ((-1, "CompanionwayDoorPort"), (1, "CompanionwayDoorStbd")):
        door_piv = bpy.data.objects.new(name, None)
        door_piv.location = (side * 0.34, dh_y0 - 0.02, 1.42)
        bpy.context.collection.objects.link(door_piv)
        cy.add_box(f"{name}_Panel", (-side * 0.165, 0.0, 0.0), (0.32, 0.04, 0.54), mats["mahogany"], parent=door_piv)

    # Warm interior glow backing inside companionway for night sailing
    cy.add_box("CabinLampGlow_JL", (0.0, dh_y0 + 0.14, 1.42), (0.58, 0.04, 0.46), mats["glass"])

    # Butterfly mahogany skylight on saloon roof with watertight triangular gable ends up to the central ridge
    sky_yc = -1.65
    cy.add_box("JLSkylightCoaming", (0.0, sky_yc, 1.86), (0.96, 1.18, 0.16), mats["mahogany"])
    cy.add_skylight_gables("JLSkyGable", sky_yc, 1.16, 0.48, 1.92, 2.005, mats["mahogany"])
    for side, name in ((-1, "SkylightWingPort"), (1, "SkylightWingStbd")):
        w_piv = bpy.data.objects.new(name, None)
        w_piv.location = (0.0, sky_yc, 1.98)
        bpy.context.collection.objects.link(w_piv)
        cy.add_box(f"{name}_Frame", (side * 0.25, 0.0, -0.02), (0.48, 1.12, 0.04), mats["mahogany"], rot=(0.0, side * 0.18, 0.0), parent=w_piv)
        cy.add_box(f"SkyGlass_{side}", (side * 0.25, 0.0, -0.015), (0.34, 0.92, 0.03), mats["glass"], rot=(0.0, side * 0.18, 0.0), parent=w_piv)

    # 6. Forward Working Cargo/Foredeck Hatch (y = +2.65) + Twin Cowl Vents + Horizontal Windlass
    fh_y = 2.65
    fh_z = jl_sheer_z(fh_y) + 0.06
    cy.add_box("JLForeHatchCoaming", (0.0, fh_y, fh_z + 0.14), (1.28, 1.36, 0.28), mats["mahogany"])
    cy.add_box("JLForeHatchCover", (0.0, fh_y, fh_z + 0.30), (1.36, 1.44, 0.07), mats["deckhouse_roof"])
    cy.add_box("JLForeHatchBattens", (0.0, fh_y, fh_z + 0.34), (1.26, 1.32, 0.03), mats["oak_rail"])
    cy.add_box("ForehatchGlass_JL", (0.0, fh_y, fh_z + 0.345), (0.64, 0.64, 0.02), mats["glass"])

    cy.add_cowl_vent("JLVentPort", (-0.88, 1.25, jl_sheer_z(1.25) + 0.04), -1.0, mats, scale=0.92)
    cy.add_cowl_vent("JLVentStbd", (0.88, 1.25, jl_sheer_z(1.25) + 0.04), -1.0, mats, scale=0.92)
    cy.add_horizontal_windlass(6.05, jl_sheer_z(6.05) + 0.04, mats)

    # 7. Ship's Wheel & Domed Brass Binnacle at Aft Cockpit (aligned to RIG.helmEyePos [0.48, 2.28, 6.28])
    ped_y = -5.12
    cy.add_box("JLPedestalBase", (0.0, ped_y, cockpit_sole_z + 0.07), (0.32, 0.34, 0.14), mats["mahogany"])
    cy.add_bar("JLPedestalColumn", (0.0, ped_y, cockpit_sole_z + 0.12), (0.0, ped_y, 1.56), 0.115, 0.098, mats["mahogany"], segments=18)
    cy.add_bar("JLGearBox", (0.0, ped_y - 0.22, 1.48), (0.0, ped_y + 0.10, 1.48), 0.056, 0.072, mats["brass"], segments=16)
    cy.add_bar("JLBinnacleRing", (0.0, ped_y, 1.56), (0.0, ped_y, 1.68), 0.132, 0.132, mats["brass"], segments=22)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=12, radius=0.132, location=(0.0, ped_y, 1.68))
    hood = bpy.context.active_object
    hood.name = "JLBinnacleHood"
    for p in hood.data.polygons:
        p.use_smooth = True
    hood.data.materials.append(mats["brass"])
    for s_lamp in (-1, 1):
        cy.add_bar(f"JLBinnacleLamp_{s_lamp}", (s_lamp * 0.155, ped_y, 1.60), (s_lamp * 0.155, ped_y, 1.68), 0.028, 0.024, mats["brass"], segments=12)

    # Articulated Large 8-Spoke Traditional Tall-Ship Wheel
    wheel_piv = bpy.data.objects.new("HelmWheelPivot", None)
    wheel_piv.location = (0.0, ped_y - 0.22, 1.48)
    bpy.context.collection.objects.link(wheel_piv)

    cy.add_bar("JLWheelHub", (0.0, -0.06, 0.0), (0.0, 0.06, 0.0), 0.068, 0.068, mats["brass"], segments=16, parent=wheel_piv)
    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=12, major_radius=0.44, minor_radius=0.026,
        location=(0.0, 0.0, 0.0), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    rim = bpy.context.active_object
    rim.name = "JLWheelRim"
    for p in rim.data.polygons:
        p.use_smooth = True
    rim.data.materials.append(mats["oak_rail"])
    rim.parent = wheel_piv

    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=10, major_radius=0.41, minor_radius=0.012,
        location=(0.0, 0.0, 0.0), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    bring = bpy.context.active_object
    bring.name = "JLWheelBrassRing"
    for p in bring.data.polygons:
        p.use_smooth = True
    bring.data.materials.append(mats["brass"])
    bring.parent = wheel_piv

    for si in range(8):
        ang = 2.0 * math.pi * si / 8.0
        ca, sa = math.cos(ang), math.sin(ang)
        cy.add_bar(f"JLWheelSpoke_{si}", (ca * 0.055, 0.0, sa * 0.055), (ca * 0.44, 0.0, sa * 0.44), 0.019, 0.014, mats["oak_rail"], segments=10, parent=wheel_piv)
        cy.add_bar(f"JLWheelGrip_{si}", (ca * 0.44, 0.0, sa * 0.44), (ca * 0.56, 0.0, sa * 0.56), 0.016, 0.021, mats["spruce"], segments=10, parent=wheel_piv)

    # Sculpted classic bronze hourglass cockpit sheet winches with coiled rope turns (matching TallyHoBoat!)
    for side, tag in ((-1, "Port"), (1, "Stbd")):
        for wy, wtag in ((4.58, "Jib"), (5.24, "Stay")):
            by = -wy  # Blender y = -three_z
            cy.add_sculpted_winch(f"Winch{tag}{wtag}", (side * 1.12, by, 1.50), mats, scale=0.92, add_outboard_knee=False)

    # Mainsheet bronze horse traveller + sculpted winch aft of cockpit
    cy.add_bar("JLMainsheetHorse", (-0.82, -6.48, 1.56), (0.82, -6.48, 1.56), 0.018, 0.018, mats["iron"], segments=10)
    cy.add_sculpted_winch("MainsheetWinch", (0.34, -6.40, 1.54), mats, scale=0.88, add_outboard_knee=False)

    # 8. Angled Varnished Stern Flagstaff (holds the animated waving Red Ensign!)
    # Base: (0, -7.50, 1.72) -> Tip: (0, -9.28, 3.00)  (Three.js z = +7.50 -> +9.28, y = 1.72 -> 3.00)
    cy.add_bar("JLSternFlagstaff", (0.0, -7.50, 1.72), (0.0, -9.28, 3.00), 0.032, 0.018, mats["spruce"], segments=12)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.036, location=(0.0, -9.30, 3.015))
    truck = bpy.context.active_object
    truck.name = "JLSternStaffTruck"
    truck.data.materials.append(mats["brass"])

    # Anchor stowed on port foredeck bow (hidden when deployed)
    anchor_piv = bpy.data.objects.new("AnchorObj", None)
    anchor_piv.location = (-0.52, 7.15, jl_sheer_z(7.15) + 0.14)
    bpy.context.collection.objects.link(anchor_piv)
    cy.add_bar("JLAnchorShank", (0, -0.55, 0), (0, 0.55, 0), 0.034, 0.026, mats["iron"], segments=10, parent=anchor_piv)
    cy.add_bar("JLAnchorStock", (-0.42, 0.42, 0), (0.42, 0.42, 0), 0.022, 0.022, mats["iron"], segments=10, parent=anchor_piv)
    cy.add_bar("JLAnchorArmL", (0, -0.50, 0), (-0.32, -0.22, 0), 0.028, 0.018, mats["iron"], segments=8, parent=anchor_piv)
    cy.add_bar("JLAnchorArmR", (0, -0.50, 0), (0.32, -0.22, 0), 0.028, 0.018, mats["iron"], segments=8, parent=anchor_piv)


def build_jl_underwater_appendages(mats):
    """Builds the keel-hung heavy oak trawler/schooner rudder bolted flush onto the raked sternpost + heel shoe."""
    # RudderAssembly pivoted flush along the raked sternpost at y = JL_STERN_POST_Y, z = 0.0
    rudder_piv = bpy.data.objects.new("RudderAssembly", None)
    rudder_piv.location = (0.0, JL_STERN_POST_Y, 0.0)
    rudder_piv.rotation_euler = (JL_STERN_RAKE, 0.0, 0.0)
    bpy.context.collection.objects.link(rudder_piv)

    cy.add_bar("JLRudderStock", (0.0, 0.02, -2.26), (0.0, 0.02, 1.35), 0.072, 0.068, mats["iron"], segments=12, parent=rudder_piv)
    # Sculpted heavy oak keel-hung rudder blade flush against the sternpost
    bm = bmesh.new()
    v_f_top = bm.verts.new((0.0, 0.02, 0.04))
    v_a_top = bm.verts.new((0.0, -0.78, -0.04))
    v_a_mid = bm.verts.new((0.0, -0.92, -1.35))
    v_a_bot = bm.verts.new((0.0, -0.74, -2.24))
    v_f_bot = bm.verts.new((0.0, 0.02, -2.26))
    bm.faces.new((v_f_top, v_a_top, v_a_mid, v_a_bot, v_f_bot))
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.11)
    for v in bm.verts:
        v.co.x += 0.055
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m_rud = bpy.data.meshes.new("JLRudderBladeMesh")
    bm.to_mesh(m_rud)
    bm.free()
    o_rud = bpy.data.objects.new("JLRudderBlade", m_rud)
    o_rud.data.materials.append(mats["antifouling"])
    o_rud.parent = rudder_piv
    bpy.context.collection.objects.link(o_rud)

    # Heavy forged iron pintle/gudgeon straps anchoring rudder solidly onto the oak sternpost
    for pi, pz in enumerate((-0.28, -1.10, -1.92)):
        cy.add_box(f"JLRudderPintle_{pi}", (0.0, -0.04, pz), (0.145, 0.28, 0.075), mats["iron"], parent=rudder_piv)

    # Heavy bronze/iron keel heel shoe extending aft under the bottom rudder pintle
    y_heel = JL_STERN_POST_Y + 2.30 * math.tan(JL_STERN_RAKE)
    cy.add_box("JLKeelHeelShoe", (0.0, y_heel - 0.10, -2.30), (0.14, 0.42, 0.065), mats["iron"])

    # 3-blade bronze propeller tucked cleanly in the sternpost boss ahead of the rudder
    prop_piv = bpy.data.objects.new("PropellerAssembly", None)
    prop_piv.location = (0.0, -6.28, -1.48)
    bpy.context.collection.objects.link(prop_piv)
    cy.add_bar("JLPropHub", (0.0, -0.10, 0.0), (0.0, 0.14, 0.0), 0.055, 0.042, mats["brass"], segments=12, parent=prop_piv)
    for bi in range(3):
        ang = 2.0 * math.pi * bi / 3.0
        cy.add_box(
            f"JLPropBlade_{bi}",
            (math.cos(ang) * 0.16, -0.02, math.sin(ang) * 0.16),
            (0.24, 0.022, 0.11),
            mats["brass"],
            rot=(0.35, -ang, 0.0),
            parent=prop_piv,
        )


def build_jl_topsail_schooner_rig(mats):
    """
    Builds Johanna Lucretia's iconic 2-masted Topsail Schooner rig:
      - Foremast (y=+4.65 -> Three.js z=-4.65), topmast to 17.85 m, ratlines, ForeBoomPivot, ForeGaffPivot,
        AND articulated ForeLowerYardPivot (z=12.58 m, 6.70 m span) & ForeUpperYardPivot (z=16.55 m, 5.10 m span)!
      - Mainmast (y=+0.45 -> Three.js z=-0.45), topmast to 20.10 m, ratlines, BoomPivot, GaffPivot!
      - Heavy varnished bowsprit (y=+5.40 -> +12.60) with dolphin striker, bobstay & triangular bowsprit netting!
    """
    # 1. Twin Mast Boots & Oak Fife Rails with Belaying Pins
    for tag, my in (("Fore", 4.65), ("Main", 0.45)):
        sz_m = jl_sheer_z(my) + 0.04
        cy.add_bar(f"{tag}MastBoot", (0.0, my, sz_m), (0.0, my - 0.02, sz_m + 0.34), 0.21, 0.17, mats["bulwark_grey"], segments=18)
        fy = my - 0.34
        cy.add_box(f"{tag}FifeRailBar", (0.0, fy, sz_m + 0.44), (0.94, 0.11, 0.055), mats["oak_rail"])
        cy.add_box(f"{tag}FifeRailPostP", (-0.40, fy, sz_m + 0.25), (0.065, 0.085, 0.42), mats["oak_rail"])
        cy.add_box(f"{tag}FifeRailPostS", (0.40, fy, sz_m + 0.25), (0.065, 0.085, 0.42), mats["oak_rail"])
        for fx in (-0.28, -0.14, 0.14, 0.28):
            cy.add_bar(f"{tag}FifePin_{fx:.2f}", (fx, fy, sz_m + 0.32), (fx, fy, sz_m + 0.58), 0.015, 0.015, mats["spruce"], segments=8)

    # 2. FOREMAST (deck y=+4.65 -> hounds y=+4.25, z=12.35 -> topmast truck y=+3.98, z=17.85)
    th.make_spar("ForeMast", (0.0, 4.65, 1.00), (0.0, 4.22, 13.45), 0.155, 0.105, mats["spruce"], segments=18)
    th.make_spar("ForeTopMast", (0.0, 4.28, 12.10), (0.0, 3.98, 17.85), 0.078, 0.040, mats["spruce"], segments=14)
    # Traditional dark-painted masthead band & iron cap
    th.make_spar("ForeMastCap", (0.0, 4.22, 13.28), (0.0, 4.22, 13.48), 0.135, 0.135, mats["iron"], segments=12)
    # Foremast trestletrees & crosstrees (wide tall-ship spreaders at z=12.35)
    th.make_spar("ForeCrosstreesLower", (-1.05, 4.26, 12.35), (1.05, 4.26, 12.35), 0.044, 0.044, mats["oak_rail"], segments=10)
    th.make_spar("ForeCrosstreesAft", (-0.98, 4.08, 12.35), (0.98, 4.08, 12.35), 0.040, 0.040, mats["oak_rail"], segments=10)
    for sx in (-0.28, 0.28):
        th.make_spar(f"ForeTrestle_{sx:.2f}", (sx, 4.50, 12.30), (sx, 3.92, 12.30), 0.042, 0.042, mats["oak_rail"], segments=8)
    # Upper topmast crosstrees at z=15.35
    th.make_spar("ForeUpperCrosstrees", (-0.52, 4.11, 15.35), (0.52, 4.11, 15.35), 0.026, 0.026, mats["oak_rail"], segments=8)

    # Wooden foremast hoops
    for i in range(13):
        t = i / 12.0
        z = 2.60 + t * 7.80
        y = 4.56 - t * 0.26
        bpy.ops.mesh.primitive_torus_add(major_radius=0.175 - t * 0.030, minor_radius=0.015, location=(0.0, y, z), rotation=(0.035, 0, 0))
        hoop = bpy.context.active_object
        hoop.name = f"ForeMastHoop_{i}"
        hoop.data.materials.append(mats["oak_rail"])

    # 4 Fore Shrouds per side + Deadeyes + Dense Wooden Ratlines (signature tall-ship look in all 3 photos!)
    fore_chains = [4.92, 4.62, 4.32, 4.02]
    fore_hounds = (0.0, 4.25, 12.32)
    for side in (-1, 1):
        for idx, cy_pos in enumerate(fore_chains):
            hb = jl_half_beam(cy_pos) + 0.04
            sz = jl_sheer_z(cy_pos) + jl_bulwark_h(cy_pos) - 0.04
            # Chainplate & deadeye
            cy.add_box(f"ForeDeadeye_{side}_{idx}", (side * hb, cy_pos, sz + 0.06), (0.05, 0.11, 0.11), mats["oak_rail"])
            th.make_spar(
                f"ForeShroud_{side}_{idx}",
                (side * hb, cy_pos, sz + 0.10),
                (side * 0.12, fore_hounds[1] - idx * 0.05, fore_hounds[2]),
                0.013, 0.012, mats["rigging"], segments=6,
            )
        # Dense ratline ladder across all 4 shrouds
        hb0, sz0 = jl_half_beam(fore_chains[0]) + 0.04, jl_sheer_z(fore_chains[0]) + jl_bulwark_h(fore_chains[0]) + 0.06
        hb3, sz3 = jl_half_beam(fore_chains[3]) + 0.04, jl_sheer_z(fore_chains[3]) + jl_bulwark_h(fore_chains[3]) + 0.06
        for r in range(22):
            frac = 0.05 + 0.89 * (r / 21.0)
            p_f = (
                side * hb0 * (1 - frac) + side * 0.12 * frac,
                fore_chains[0] * (1 - frac) + fore_hounds[1] * frac,
                sz0 * (1 - frac) + fore_hounds[2] * frac,
            )
            p_a = (
                side * hb3 * (1 - frac) + side * 0.12 * frac,
                fore_chains[3] * (1 - frac) + (fore_hounds[1] - 0.15) * frac,
                sz3 * (1 - frac) + fore_hounds[2] * frac,
            )
            th.make_spar(f"ForeRatline_{side}_{r}", p_f, p_a, 0.008, 0.008, mats["rope"], segments=5)
        # Topmast shrouds via crosstree tips
        th.make_spar(f"ForeTopShroudLower_{side}", (side * 0.12, 4.25, 10.60), (side * 1.02, 4.26, 12.35), 0.009, 0.009, mats["rigging"], segments=6)
        th.make_spar(f"ForeTopShroudUpper_{side}", (side * 1.02, 4.26, 12.35), (side * 0.07, 4.03, 17.20), 0.009, 0.009, mats["rigging"], segments=6)
        # Fore topmast backstay
        hb_bk = jl_half_beam(2.75) + 0.03
        sz_bk = jl_sheer_z(2.75) + jl_bulwark_h(2.75)
        th.make_spar(f"ForeBackstay_{side}", (side * hb_bk, 2.75, sz_bk), (side * 0.07, 4.02, 17.40), 0.009, 0.009, mats["rigging"], segments=6)

    # 3. MAINMAST (deck y=+0.45 -> hounds y=0.00, z=14.35 -> topmast truck y=-0.28, z=20.10)
    th.make_spar("MainMast", (0.0, 0.45, 1.00), (0.0, -0.05, 15.65), 0.165, 0.110, mats["spruce"], segments=18)
    th.make_spar("MainTopMast", (0.0, 0.04, 14.15), (0.0, -0.28, 20.10), 0.082, 0.042, mats["spruce"], segments=14)
    th.make_spar("MainMastCap", (0.0, -0.05, 15.48), (0.0, -0.05, 15.68), 0.142, 0.142, mats["iron"], segments=12)
    th.make_spar("MainCrosstrees", (-1.04, 0.00, 14.35), (1.04, 0.00, 14.35), 0.046, 0.046, mats["oak_rail"], segments=10)
    th.make_spar("MainCrosstreesAft", (-0.96, -0.18, 14.35), (0.96, -0.18, 14.35), 0.040, 0.040, mats["oak_rail"], segments=10)

    for i in range(16):
        t = i / 15.0
        z = 2.65 + t * 10.35
        y = 0.36 - t * 0.32
        bpy.ops.mesh.primitive_torus_add(major_radius=0.185 - t * 0.036, minor_radius=0.015, location=(0.0, y, z), rotation=(0.038, 0, 0))
        hoop = bpy.context.active_object
        hoop.name = f"MainMastHoop_{i}"
        hoop.data.materials.append(mats["oak_rail"])

    main_chains = [0.68, 0.38, 0.08, -0.22]
    main_hounds = (0.0, 0.00, 14.32)
    for side in (-1, 1):
        for idx, cy_pos in enumerate(main_chains):
            hb = jl_half_beam(cy_pos) + 0.04
            sz = jl_sheer_z(cy_pos) + jl_bulwark_h(cy_pos) - 0.04
            cy.add_box(f"MainDeadeye_{side}_{idx}", (side * hb, cy_pos, sz + 0.06), (0.05, 0.11, 0.11), mats["oak_rail"])
            th.make_spar(
                f"MainShroud_{side}_{idx}",
                (side * hb, cy_pos, sz + 0.10),
                (side * 0.13, main_hounds[1] - idx * 0.05, main_hounds[2]),
                0.014, 0.012, mats["rigging"], segments=6,
            )
        hb0, sz0 = jl_half_beam(main_chains[0]) + 0.04, jl_sheer_z(main_chains[0]) + jl_bulwark_h(main_chains[0]) + 0.06
        hb3, sz3 = jl_half_beam(main_chains[3]) + 0.04, jl_sheer_z(main_chains[3]) + jl_bulwark_h(main_chains[3]) + 0.06
        for r in range(20):
            frac = 0.05 + 0.88 * (r / 19.0)
            p_f = (
                side * hb0 * (1 - frac) + side * 0.13 * frac,
                main_chains[0] * (1 - frac) + main_hounds[1] * frac,
                sz0 * (1 - frac) + main_hounds[2] * frac,
            )
            p_a = (
                side * hb3 * (1 - frac) + side * 0.13 * frac,
                main_chains[3] * (1 - frac) + (main_hounds[1] - 0.15) * frac,
                sz3 * (1 - frac) + main_hounds[2] * frac,
            )
            th.make_spar(f"MainRatline_{side}_{r}", p_f, p_a, 0.008, 0.008, mats["rope"], segments=5)
        th.make_spar(f"MainTopShroudLower_{side}", (side * 0.13, 0.00, 12.60), (side * 1.00, 0.00, 14.35), 0.009, 0.009, mats["rigging"], segments=6)
        th.make_spar(f"MainTopShroudUpper_{side}", (side * 1.00, 0.00, 14.35), (side * 0.07, -0.24, 19.65), 0.009, 0.009, mats["rigging"], segments=6)

    # 4. HEAVY BOWSPRIT, DOLPHIN STRIKER, BOWSPRIT NETTING & ALL HEADSAIL / TRIATIC STAYS
    # Heel at (0, 5.40, 1.72) -> Stem gammoning at (0, 8.32, 2.18) -> Tip at (0, 12.60, 2.86)
    th.make_spar("Bowsprit", (0.0, 5.40, 1.72), (0.0, 12.60, 2.86), 0.165, 0.088, mats["spruce"], segments=16)
    th.make_spar("GammonIron", (0.0, 8.24, 2.16), (0.0, 8.40, 2.19), 0.155, 0.155, mats["iron"], segments=10)
    # Dolphin striker (martingale strut) & bobstay chain/wire
    ds_top = (0.0, 8.75, 2.24)
    ds_bot = (0.0, 8.55, 1.12)
    th.make_spar("DolphinStriker", ds_top, ds_bot, 0.036, 0.024, mats["oak_rail"], segments=10)
    th.make_spar("BobstayInner", (0.0, 7.62, 0.16), ds_bot, 0.013, 0.013, mats["rigging"], segments=6)
    th.make_spar("BobstayOuter", ds_bot, (0.0, 12.48, 2.82), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("BobstayDirect", (0.0, 7.75, 0.36), (0.0, 10.50, 2.50), 0.012, 0.012, mats["rigging"], segments=6)

    # Whisker shrouds + bowsprit footrope netting (super recognizable under the bowsprit in all 3 photos!)
    for side in (-1, 1):
        hb_bow = jl_half_beam(7.05) + 0.04
        sz_bow = jl_sheer_z(7.05) + jl_bulwark_h(7.05) - 0.06
        th.make_spar(f"WhiskerStay_{side}", (side * hb_bow, 7.05, sz_bow), (0.0, 12.48, 2.84), 0.010, 0.010, mats["rigging"], segments=6)
        # Footropes & vertical netting lines beneath bowsprit
        p_rail = (side * (jl_half_beam(7.90) + 0.03), 7.90, jl_sheer_z(7.90) + 0.25)
        p_mid = (side * 0.36, 10.15, 2.08)
        p_tip = (0.0, 12.45, 2.78)
        th.make_spar(f"BowspritNetEdge1_{side}", p_rail, p_mid, 0.008, 0.008, mats["netting"], segments=5)
        th.make_spar(f"BowspritNetEdge2_{side}", p_mid, p_tip, 0.008, 0.008, mats["netting"], segments=5)
        for ni in range(7):
            ft = (ni + 1) / 8.0
            sy = 8.40 + ft * 4.00
            sz_top = 2.18 + ft * 0.64
            if ft < 0.5:
                u2 = ft / 0.5
                sx_b = p_rail[0] * (1 - u2) + p_mid[0] * u2
                sz_b = p_rail[2] * (1 - u2) + p_mid[2] * u2
            else:
                u2 = (ft - 0.5) / 0.5
                sx_b = p_mid[0] * (1 - u2) + p_tip[0] * u2
                sz_b = p_mid[2] * (1 - u2) + p_tip[2] * u2
            th.make_spar(f"BowspritNetV_{side}_{ni}", (side * 0.12, sy, sz_top), (sx_b, sy, sz_b), 0.005, 0.005, mats["netting"], segments=4)

    # Stays: Forestay, Inner Jibstay, Outer/Flying Jibstay, Triatic & Topmast Triatic Stays
    th.make_spar("Forestay", (0.0, 8.28, 2.18), (0.0, 4.26, 12.15), 0.015, 0.015, mats["rigging"], segments=6)
    th.make_spar("Jibstay", (0.0, 10.45, 2.52), (0.0, 4.21, 13.45), 0.012, 0.012, mats["rigging"], segments=6)
    th.make_spar("TopmastStay", (0.0, 12.50, 2.84), (0.0, 4.02, 17.35), 0.011, 0.011, mats["rigging"], segments=6)
    th.make_spar("TriaticStay", (0.0, 4.22, 13.42), (0.0, -0.05, 15.60), 0.012, 0.012, mats["rigging"], segments=6)
    th.make_spar("TopTriaticStay", (0.0, 4.00, 17.65), (0.0, -0.27, 19.90), 0.010, 0.010, mats["rigging"], segments=6)

    # 5. ARTICULATED FORE & MAIN BOOMS + GAFFS
    fore_boom_piv = bpy.data.objects.new("ForeBoomPivot", None)
    fore_boom_piv.location = (0.0, 4.53, 2.38)
    bpy.context.collection.objects.link(fore_boom_piv)
    cy.add_bar("ForeBoomSpar", (0, 0, 0), (0, -3.72, 0.08), 0.082, 0.058, mats["spruce"], segments=12, parent=fore_boom_piv)
    cy.add_bar("ForeGooseneck", (0, 0.06, 0), (0, -0.14, 0), 0.074, 0.074, mats["iron"], segments=8, parent=fore_boom_piv)

    fore_gaff_piv = bpy.data.objects.new("ForeGaffPivot", None)
    fore_gaff_piv.location = (0.0, 4.53, 2.95)
    bpy.context.collection.objects.link(fore_gaff_piv)
    cy.add_bar("ForeGaffSpar", (0, 0, 0), (0, -3.35, 0), 0.072, 0.048, mats["spruce"], segments=12, parent=fore_gaff_piv)
    cy.add_bar("ForeGaffJawP", (-0.11, -0.24, 0), (-0.14, 0.24, 0), 0.032, 0.026, mats["oak_rail"], segments=8, parent=fore_gaff_piv)
    cy.add_bar("ForeGaffJawS", (0.11, -0.24, 0), (0.14, 0.24, 0), 0.032, 0.026, mats["oak_rail"], segments=8, parent=fore_gaff_piv)

    main_boom_piv = bpy.data.objects.new("BoomPivot", None)
    main_boom_piv.location = (0.0, 0.33, 2.42)
    bpy.context.collection.objects.link(main_boom_piv)
    cy.add_bar("BoomSpar", (0, 0, 0), (0, -7.35, 0.16), 0.098, 0.070, mats["spruce"], segments=14, parent=main_boom_piv)
    cy.add_bar("Gooseneck", (0, 0.06, 0), (0, -0.16, 0), 0.082, 0.082, mats["iron"], segments=8, parent=main_boom_piv)

    main_gaff_piv = bpy.data.objects.new("GaffPivot", None)
    main_gaff_piv.location = (0.0, 0.33, 3.00)
    bpy.context.collection.objects.link(main_gaff_piv)
    cy.add_bar("GaffSpar", (0, 0, 0), (0, -5.60, 0), 0.082, 0.052, mats["spruce"], segments=12, parent=main_gaff_piv)
    cy.add_bar("GaffJawPort", (-0.12, -0.26, 0), (-0.15, 0.26, 0), 0.034, 0.028, mats["oak_rail"], segments=8, parent=main_gaff_piv)
    cy.add_bar("GaffJawStbd", (0.12, -0.26, 0), (0.15, 0.26, 0), 0.034, 0.028, mats["oak_rail"], segments=8, parent=main_gaff_piv)

    # 6. ICONIC ARTICULATED HORIZONTAL FORE TOPSAIL YARDS ("Vergues du hunier carré")
    # Pivoted right on the foremast axis so rotating around Blender Z (= Three.js Y) braces the yards naturally!
    lower_yard_piv = bpy.data.objects.new("ForeLowerYardPivot", None)
    lower_yard_piv.location = (0.0, 4.26, 12.60)  # Three.js: (0, 12.60, -4.26)
    bpy.context.collection.objects.link(lower_yard_piv)
    # Truss collar + tapered horizontal spruce yard (total 6.70 m span, offset +0.20 m forward of mast)
    cy.add_bar("ForeLowerYardTruss", (0.0, 0.0, 0.0), (0.0, 0.22, 0.0), 0.048, 0.042, mats["iron"], segments=10, parent=lower_yard_piv)
    cy.add_bar("ForeLowerYardP", (0.0, 0.22, 0.0), (-3.35, 0.22, 0.0), 0.072, 0.036, mats["yard_wood"], segments=12, parent=lower_yard_piv)
    cy.add_bar("ForeLowerYardS", (0.0, 0.22, 0.0), (3.35, 0.22, 0.0), 0.072, 0.036, mats["yard_wood"], segments=12, parent=lower_yard_piv)
    # Footrope ("marchepied") slung slightly below lower yard
    cy.add_bar("ForeLowerFootropeP", (-3.15, 0.22, 0.0), (-1.40, 0.16, -0.34), 0.008, 0.008, mats["rope"], segments=5, parent=lower_yard_piv)
    cy.add_bar("ForeLowerFootropeM", (-1.40, 0.16, -0.34), (1.40, 0.16, -0.34), 0.008, 0.008, mats["rope"], segments=5, parent=lower_yard_piv)
    cy.add_bar("ForeLowerFootropeS", (1.40, 0.16, -0.34), (3.15, 0.22, 0.0), 0.008, 0.008, mats["rope"], segments=5, parent=lower_yard_piv)

    upper_yard_piv = bpy.data.objects.new("ForeUpperYardPivot", None)
    upper_yard_piv.location = (0.0, 4.06, 16.55)  # Three.js: (0, 16.55, -4.06)
    bpy.context.collection.objects.link(upper_yard_piv)
    cy.add_bar("ForeUpperYardParrel", (0.0, 0.0, 0.0), (0.0, 0.18, 0.0), 0.042, 0.038, mats["iron"], segments=10, parent=upper_yard_piv)
    cy.add_bar("ForeUpperYardP", (0.0, 0.18, 0.0), (-2.55, 0.18, 0.0), 0.062, 0.032, mats["yard_wood"], segments=12, parent=upper_yard_piv)
    cy.add_bar("ForeUpperYardS", (0.0, 0.18, 0.0), (2.55, 0.18, 0.0), 0.062, 0.032, mats["yard_wood"], segments=12, parent=upper_yard_piv)


def build_johanna_lucretia():
    th.clear_scene()
    mats = create_jl_materials()
    build_jl_hull(mats)
    build_jl_deck_and_cockpit(mats)
    build_jl_underwater_appendages(mats)
    build_jl_topsail_schooner_rig(mats)

    out_path = os.path.join(OUT_DIR, "johanna_lucretia.glb")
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
    blend_path = os.path.join(blend_dir, "johanna_lucretia.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print("Saved Johanna Lucretia BLEND to:", blend_path)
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
    size_bytes = os.path.getsize(out_path)
    print(f"Exported Johanna Lucretia GLB to: {out_path} ({size_bytes:,} bytes)")


if __name__ == "__main__":
    build_johanna_lucretia()
