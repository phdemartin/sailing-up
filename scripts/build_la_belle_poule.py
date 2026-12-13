"""
Generates La Belle Poule (1932 Marine Nationale / Chantiers de Normandie, Fécamp)
2-masted French Navy Topsail Schooner ("Goélette à hunier") in:
  public/models/la_belle_poule.glb

Historical design & visual references (Philippe's 4 reference photos):
  - Sister ship of Étoile, modeled on Paimpol Icelandic cod-fishing schooners.
  - Gloss pure WHITE carvel oak hull & crisp white solid bulwarks with subtle white
    rubbing moulding, deep emerald-green / dark marine-green antifouling, crisp dark-navy
    boottop stripe, sweeping classic sheerline, raked clipper bow with heavy varnished
    bowsprit + martingale + bowsprit netting, graceful white stern counter.
  - Signature varnished mahogany deckhouses with white cambered roofs:
    * Aft wheelhouse / chartroom deckhouse with rounded white stern hood & helm wheel
    * Forward varnished mahogany galley/crew deckhouse between the two masts
  - Tall varnished spruce masts with dense wooden ratlines on 4 shrouds/side,
    boomed gaff foresail + articulated Square Fore-Topsail yards (ForeLowerYardPivot,
    ForeUpperYardPivot), boomed gaff mainsail, main gaff topsail, fisherman staysail,
    3 headsails, and angled stern flagstaff flying the French Naval Tricolore Ensign!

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
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_tally_ho as th
import build_classic_yachts as cy
import build_johanna_lucretia as jl

OUT_DIR = os.path.join(th.ROOT_DIR, "public", "models")

BP_GLYPHS = {
    **jl.JL_GLYPHS,
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
}


def make_bp_hull_texture(tex_name: str) -> bpy.types.Image:
    """Pure glossy French Navy white carvel topsides, dark navy boottop, deep emerald-green antifouling."""
    rng = np.random.default_rng(1932)
    cw, ch = 512, 1024
    cv = np.linspace(0, 1, ch, endpoint=False)[:, None]
    cz = cv * 4.8 - 2.5
    carvel_planks = 60
    cf = (cv * carvel_planks) % 1.0
    c_seam = (cf < 0.040) & (cz >= 0.16)
    c_noise = 0.005 * rng.normal(0, 1, (ch, cw))

    is_antifoul = cz < 0.08
    is_boottop = (cz >= 0.08) & (cz < 0.145)

    # Crisp pure glossy white hull, dark navy-slate waterline boottop, deep marine green antifouling
    tr, tg, tb = 0.93, 0.935, 0.925
    ar, ag, ab = 0.065, 0.24, 0.17
    br, bg, bb = 0.08, 0.14, 0.24

    r = np.where(is_antifoul, ar + c_noise * 0.4, np.where(is_boottop, br, np.where(c_seam, tr * 0.86, np.clip(tr + c_noise, 0.0, 0.98))))
    g = np.where(is_antifoul, ag + c_noise * 0.4, np.where(is_boottop, bg, np.where(c_seam, tg * 0.86, np.clip(tg + c_noise, 0.0, 0.98))))
    b = np.where(is_antifoul, ab + c_noise * 0.4, np.where(is_boottop, bb, np.where(c_seam, tb * 0.86, np.clip(tb + c_noise, 0.0, 0.98))))
    return th.make_image_from_array(tex_name, np.stack([r, g, b], axis=-1))


def make_bp_nameplate(text: str, tex_name: str) -> bpy.types.Image:
    nw, nh = 512, 160
    rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    # White hull stern/quarter background with crisp French Navy gold/navy lettering
    rgb[:, :, 0] = 0.92
    rgb[:, :, 1] = 0.92
    rgb[:, :, 2] = 0.90

    scale_x, scale_y = 4, 7
    total_w = len(text) * 6 * scale_x
    start_x = max(16, (nw - total_w) // 2)
    start_y = (nh - 7 * scale_y) // 2
    for ci, ch in enumerate(text.upper()):
        g = BP_GLYPHS.get(ch, BP_GLYPHS[" "])
        for row_i, row in enumerate(g):
            py0 = start_y + (6 - row_i) * scale_y
            for col_i, bit in enumerate(row):
                if bit == "1":
                    px0 = start_x + (ci * 6 + col_i) * scale_x
                    if 0 <= px0 and px0 + scale_x < nw:
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 0] = 0.07
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 1] = 0.14
                        rgb[py0 : py0 + scale_y, px0 : px0 + scale_x, 2] = 0.30
    rgb[14:18, 24 : nw - 24] = [0.76, 0.60, 0.22]
    rgb[nh - 18 : nh - 14, 24 : nw - 24] = [0.76, 0.60, 0.22]
    return th.make_image_from_array(tex_name, rgb)


def create_bp_materials():
    tex = th.generate_textures()
    tex["bp_hull"] = make_bp_hull_texture("BP_CarvelHull")
    tex["bp_teak"] = cy.make_custom_teak_texture("BP_HolystonedTeak", (0.72, 0.62, 0.48), seam_dark=0.07)
    tex["bp_name"] = make_bp_nameplate("LA BELLE POULE", "BP_Nameplate")

    mats = th.create_materials(tex)
    # Pure white hull & white upper bulwarks (La Belle Poule's unmistakable Marine Nationale livery!)
    mats["hull_black"] = th.make_mat(
        "BPHullWhite", (0.93, 0.935, 0.925, 1.0), roughness=0.20, coat=0.45, coat_roughness=0.10, image=tex["bp_hull"]
    )
    mats["bulwark_grey"] = th.make_mat(
        "BPBulwarkWhite", (0.94, 0.94, 0.92, 1.0), roughness=0.24, coat=0.35, coat_roughness=0.12
    )
    mats["bulwark_inner"] = th.make_mat(
        "BPBulwarkInner", (0.91, 0.90, 0.87, 1.0), roughness=0.38
    )
    mats["rubbing_dark"] = th.make_mat(
        "BPRubbingWhite", (0.86, 0.87, 0.85, 1.0), roughness=0.28, coat=0.25
    )
    mats["oak_rail"] = th.make_mat(
        "BPMahoganyRail", (0.36, 0.13, 0.05, 1.0), roughness=0.26, coat=0.38, coat_roughness=0.12, image=tex["mahogany"]
    )
    mats["teak"] = th.make_mat(
        "BPTeakDeck", (0.72, 0.62, 0.48, 1.0), roughness=0.66, image=tex["bp_teak"]
    )
    mats["mahogany"] = th.make_mat(
        "BPMahoganyHouse", (0.38, 0.12, 0.045, 1.0), roughness=0.24, coat=0.42, coat_roughness=0.11, image=tex["mahogany"]
    )
    mats["deckhouse_roof"] = th.make_mat(
        "BPDeckhouseRoof", (0.94, 0.94, 0.92, 1.0), roughness=0.45
    )
    mats["antifouling"] = th.make_mat("BPAntifouling", (0.065, 0.24, 0.17, 1.0), roughness=0.50)
    mats["spruce"] = th.make_mat(
        "BPSpruceSpar", (0.62, 0.36, 0.15, 1.0), roughness=0.30, coat=0.28, coat_roughness=0.15, image=tex["spruce"]
    )
    mats["yard_wood"] = th.make_mat(
        "BPYardSpar", (0.55, 0.32, 0.13, 1.0), roughness=0.32, coat=0.24, coat_roughness=0.18, image=tex["spruce"]
    )
    mats["transom_name"] = th.make_mat(
        "BPNameplateMat", (0.92, 0.92, 0.90, 1.0), roughness=0.22, coat=0.32, coat_roughness=0.12, image=tex["bp_name"]
    )
    mats["lifebuoy_band"] = th.make_mat("BPLifebuoyRed", (0.78, 0.14, 0.14, 1.0), roughness=0.55)
    mats["netting"] = th.make_mat("BPBowspritNet", (0.82, 0.80, 0.74, 1.0), roughness=0.88)
    mats["furled_sail"] = th.make_mat("BPFurledCanvas", (0.96, 0.95, 0.92, 1.0), roughness=0.84)
    mats["crimson_vent"] = th.make_mat("BPVentRed", (0.62, 0.08, 0.08, 1.0), roughness=0.42)
    return mats


def customize_bp_deckhouses(mats):
    """
    Replaces Johanna Lucretia's cargo hatch with La Belle Poule's signature forward varnished
    mahogany galley deckhouse (clearly visible between the masts in Philippe's Photos 1 & 4)
    and adds the classic white rounded aft stern hood over the tiller/quadrant housing!
    """
    cy.remove_objects_matching(("JLForeHatch", "ForehatchGlass_JL"))

    # 1. Iconic Forward Varnished Mahogany Deckhouse between Foremast (y=+4.65) and Mainmast (y=+0.45)
    fh_y = 2.65
    fh_z = jl.jl_sheer_z(fh_y) + 0.05
    fh_hw = 0.84
    fh_len = 1.85
    cy.add_box("BPFwdHouseBody", (0.0, fh_y, fh_z + 0.32), (fh_hw * 2.0, fh_len, 0.64), mats["mahogany"])
    cy.add_box("BPFwdHouseRoof", (0.0, fh_y, fh_z + 0.66), (fh_hw * 2.12, fh_len + 0.12, 0.065), mats["deckhouse_roof"])
    cy.add_box("BPFwdHouseTrim", (0.0, fh_y, fh_z + 0.62), (fh_hw * 2.06, fh_len + 0.06, 0.045), mats["oak_rail"])
    for side in (-1, 1):
        for wi, wy in enumerate((fh_y - 0.45, fh_y + 0.45)):
            cy.add_bar(f"BPFwdPortRim_{side}_{wi}", (side * (fh_hw + 0.015), wy, fh_z + 0.42), (side * (fh_hw + 0.04), wy, fh_z + 0.42), 0.095, 0.090, mats["brass"], segments=18)
            cy.add_bar(f"PortholeGlass_BP_{side}_{wi}", (side * (fh_hw + 0.02), wy, fh_z + 0.42), (side * (fh_hw + 0.038), wy, fh_z + 0.42), 0.068, 0.068, mats["glass"], segments=16)

    # 2. Sleek Varnished Mahogany & White-Topped Steering Quadrant Box aft of the cockpit
    hood_y = -7.05
    hood_z = jl.jl_sheer_z(hood_y) + 0.16
    cy.add_box("BPAftHoodBase", (0.0, hood_y, hood_z), (1.18, 0.78, 0.30), mats["mahogany"])
    cy.add_box("BPAftHoodTop", (0.0, hood_y, hood_z + 0.175), (1.26, 0.86, 0.055), mats["deckhouse_roof"])
    cy.add_box("BPAftHoodTrim", (0.0, hood_y, hood_z + 0.145), (1.22, 0.82, 0.035), mats["oak_rail"])

    # 3. White naval stanchion lifeline along the waist & stern (Photo 1 & 4)
    for side in (-1, 1):
        rail_ys = np.linspace(-7.45, 6.20, 10)
        prev = None
        for idx, ry in enumerate(rail_ys):
            hb = jl.jl_half_beam(float(ry), stern_style="transom") * 0.98
            sz = jl.jl_sheer_z(float(ry)) + jl.jl_bulwark_h(float(ry))
            pt = (side * hb, float(ry), sz + 0.34)
            cy.add_bar(f"BPRailPost_{side}_{idx}", (side * hb, float(ry), sz), pt, 0.013, 0.012, mats["bulwark_grey"], segments=8)
            if prev is not None:
                cy.add_bar(f"BPRailLine_{side}_{idx}", prev, pt, 0.007, 0.007, mats["bulwark_grey"], segments=6)
            prev = pt

    # 4. Iconic Marine Nationale Quarterdeck & Helm Details (unmistakably distinct from Johanna Lucretia!)
    # a) Red (port) & Green (starboard) Kelvin compensating compass spheres on brass arms flanking the binnacle!
    port_sphere_mat = th.make_mat("BPKelvinPortRed", (0.72, 0.08, 0.08, 1.0), roughness=0.22, coat=0.45)
    stbd_sphere_mat = th.make_mat("BPKelvinStbdGreen", (0.06, 0.48, 0.16, 1.0), roughness=0.22, coat=0.45)
    binn_y, binn_z = -5.18, 1.78
    cy.add_bar("BPKelvinArm", (-0.28, binn_y, binn_z), (0.28, binn_y, binn_z), 0.016, 0.016, mats["brass"], segments=10)
    for side, sname, smat in ((-1, "BPKelvinPort", port_sphere_mat), (1, "BPKelvinStbd", stbd_sphere_mat)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=10, radius=0.078, location=(side * 0.28, binn_y, binn_z + 0.05))
        sp = bpy.context.active_object
        sp.name = sname
        for p in sp.data.polygons:
            p.use_smooth = True
        sp.data.materials.append(smat)

    # b) Twin naval lifebuoys resting cleanly flat on the white chartroom roof + twin naval cowl vents!
    for side in (-1, 1):
        cy.add_lifebuoy(f"BPHouseLifebuoy_{side}", (side * 0.72, -3.48, 1.812), (0.0, 0.0, 0.0), mats, radius=0.20, tube=0.042)
        cy.add_cowl_vent(f"BPNavalVent_{side}", (side * 1.18, -1.05, 1.44), -1.0, mats, scale=0.95)

    # c) Slatted mahogany & teak naval helm grating on the cockpit sole
    for gi in range(7):
        gx = -0.45 + gi * 0.15
        cy.add_box(f"BPHelmGrate_{gi}", (gx, -5.55, 0.865), (0.045, 0.72, 0.022), mats["mahogany"])


def build_la_belle_poule():
    th.clear_scene()
    mats = create_bp_materials()
    jl.build_jl_hull(mats, stern_style="transom")
    jl.build_jl_deck_and_cockpit(mats, stern_style="transom")
    jl.build_jl_underwater_appendages(mats)
    jl.build_jl_topsail_schooner_rig(mats)
    customize_bp_deckhouses(mats)

    out_path = os.path.join(OUT_DIR, "la_belle_poule.glb")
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
    blend_path = os.path.join(blend_dir, "la_belle_poule.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print("Saved La Belle Poule BLEND to:", blend_path)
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
    print(f"Exported La Belle Poule GLB to: {out_path} ({size_bytes:,} bytes)")


if __name__ == "__main__":
    build_la_belle_poule()
