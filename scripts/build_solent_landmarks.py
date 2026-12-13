#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/build_solent_landmarks.py
Builds and exports 1:1 Solent 3D landmarks to public/models/solent_landmarks.glb:
  - Spitbank Fort, No Man's Land Fort, Horse Sand Fort (Palmerston Victorian Sea Forts)
  - Portsmouth Spinnaker Tower (170m iconic sail tower) + waterfront blocks
  - Southsea Castle & Lighthouse
  - Cowes Royal Yacht Squadron (RYS) Castle, starting platform, flagpole & seafront villas
  - Ryde Pier & pavilion
  - Bobbing spectator sailboats (BobbingBoat_*) off Cowes Roads & Osborne Bay
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

ROOT = Path(__file__).resolve().parent.parent
ANCHORS_JSON = ROOT / "assets" / "solent_anchors.json"
OUT_GLB = ROOT / "public" / "models" / "solent_landmarks.glb"


def w_to_bl(wx: float, wz: float, wy: float) -> Vector:
    return Vector((wx, -wz, wy))


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name: str, color: tuple[float, float, float, float], roughness: float = 0.72, metallic: float = 0.0, emission: tuple[float, float, float] | None = None, emission_strength: float = 0.0) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_cylinder(bm: bmesh.types.BMesh, mat_idx: int, center: Vector, r_bot: float, r_top: float, height: float, segs: int = 24, z_bottom: bool = True) -> None:
    start_v = len(bm.verts)
    z0 = 0.0 if z_bottom else -height * 0.5
    z1 = height if z_bottom else height * 0.5
    bot_ring = []
    top_ring = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        ca, sa = math.cos(a), math.sin(a)
        bot_ring.append(bm.verts.new(center + Vector((ca * r_bot, sa * r_bot, z0))))
        if r_top > 0.001:
            top_ring.append(bm.verts.new(center + Vector((ca * r_top, sa * r_top, z1))))
    if r_top <= 0.001:
        apex = bm.verts.new(center + Vector((0.0, 0.0, z1)))
        for i in range(segs):
            f = bm.faces.new((bot_ring[i], bot_ring[(i + 1) % segs], apex))
            f.material_index = mat_idx
    else:
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((bot_ring[i], bot_ring[ni], top_ring[ni], top_ring[i]))
            f.material_index = mat_idx
        ft = bm.faces.new(top_ring)
        ft.material_index = mat_idx
    fb = bm.faces.new(list(reversed(bot_ring)))
    fb.material_index = mat_idx


def add_box(bm: bmesh.types.BMesh, mat_idx: int, center: Vector, sx: float, sy: float, sz: float, rot_z: float = 0.0) -> None:
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    cz, sz_r = math.cos(rot_z), math.sin(rot_z)
    local_pts = [
        (-hx, -hy, 0.0),
        (hx, -hy, 0.0),
        (hx, hy, 0.0),
        (-hx, hy, 0.0),
        (-hx, -hy, sz),
        (hx, -hy, sz),
        (hx, hy, sz),
        (-hx, hy, sz),
    ]
    vs = []
    for lx, ly, lz in local_pts:
        rx = lx * cz - ly * sz_r
        ry = lx * sz_r + ly * cz
        vs.append(bm.verts.new(center + Vector((rx, ry, lz))))
    faces_idx = [
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (1, 2, 6, 5),
        (2, 3, 7, 6),
        (3, 0, 4, 7),
    ]
    for fi in faces_idx:
        f = bm.faces.new(tuple(vs[k] for k in fi))
        f.material_index = mat_idx


def build_palmerston_fort(
    name: str,
    wx: float,
    wz: float,
    radius: float,
    tiers: int,
    mats: list[bpy.types.Material],
    jetty_angle_rad: float = 0.0,
) -> bpy.types.Object:
    """
    Constructs a Victorian Palmerston armoured sea fort (granite base drum,
    armoured iron casemate bands with gun embrasure pillars, parapet, courtyard buildings & signal tower).
    Material order expected:
      0=granite, 1=iron_armour, 2=brick_warm, 3=slate_roof, 4=white_paint, 5=dark_glass, 6=beacon_metal
    """
    bm = bmesh.new()
    origin = w_to_bl(wx, wz, 0.0)

    # Underwater granite foundation (-8m to +3.8m)
    add_cylinder(bm, 0, Vector((0, 0, -8.0)), radius + 3.2, radius + 1.0, 11.8, segs=32)

    # Casemate drum tiers
    drum_z = 3.8
    for tier in range(tiers):
        t_h = 5.4
        r_t = radius - tier * 1.4
        # Dark armoured iron wall core
        add_cylinder(bm, 1, Vector((0, 0, drum_z)), r_t, r_t * 0.99, t_h, segs=32)
        # Granite casemate piers between gun embrasures
        n_piers = 16
        for i in range(n_piers):
            ang = (2.0 * math.pi * i) / n_piers
            px = math.cos(ang) * (r_t + 0.15)
            py = math.sin(ang) * (r_t + 0.15)
            add_box(bm, 0, Vector((px, py, drum_z)), 1.9, 2.8, t_h, rot_z=ang)
        # Embrasure dark slots between piers
        for i in range(n_piers):
            ang = (2.0 * math.pi * (i + 0.5)) / n_piers
            px = math.cos(ang) * (r_t - 0.1)
            py = math.sin(ang) * (r_t - 0.1)
            add_box(bm, 5, Vector((px, py, drum_z + 1.8)), 0.8, 1.5, 1.6, rot_z=ang)
        drum_z += t_h

    # Upper granite parapet ring
    add_cylinder(bm, 0, Vector((0, 0, drum_z)), radius - (tiers - 1) * 1.2, radius - (tiers - 1) * 1.35, 1.6, segs=32)
    parapet_top = drum_z + 1.6

    # Inner courtyard pavilion & rooftop deck
    add_cylinder(bm, 2, Vector((0, 0, parapet_top - 0.5)), radius * 0.56, radius * 0.56, 3.8, segs=24)
    add_cylinder(bm, 3, Vector((0, 0, parapet_top + 3.3)), radius * 0.58, radius * 0.42, 2.2, segs=24)

    # Watch/Beacon tower & white flagmast
    add_cylinder(bm, 4, Vector((radius * 0.18, 0.0, parapet_top + 4.5)), 2.4, 2.0, 4.8, segs=16)
    add_cylinder(bm, 3, Vector((radius * 0.18, 0.0, parapet_top + 9.3)), 2.4, 0.3, 1.8, segs=16)
    add_cylinder(bm, 4, Vector((-radius * 0.25, radius * 0.15, parapet_top + 3.5)), 0.22, 0.12, 9.5, segs=8)

    # Stone landing jetty + wooden slipway steps
    jx = math.cos(jetty_angle_rad) * (radius + 9.0)
    jy = math.sin(jetty_angle_rad) * (radius + 9.0)
    add_box(bm, 0, Vector((jx, jy, -1.5)), 20.0, 5.2, 4.4, rot_z=jetty_angle_rad)
    add_box(bm, 4, Vector((jx + math.cos(jetty_angle_rad) * 7.5, jy + math.sin(jetty_angle_rad) * 7.5, 2.9)), 1.2, 4.8, 1.0, rot_z=jetty_angle_rad)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = origin
    bpy.context.collection.objects.link(obj)
    return obj


def build_spinnaker_tower(wx: float, wz: float, ground_h: float, mats: list[bpy.types.Material]) -> bpy.types.Object:
    """
    Portsmouth's iconic 170m white twin-arch Spinnaker Tower + Gunwharf base podium & waterfront quay buildings.
    Mats: 0=granite, 4=white_paint, 5=dark_glass, 6=beacon_metal
    """
    bm = bmesh.new()
    origin = w_to_bl(wx, wz, ground_h)

    # Concrete waterfront promenade plinth extending safely down to water/land
    add_box(bm, 0, Vector((0, 0, -5.0)), 44.0, 52.0, 7.5, rot_z=0.18)

    # Observation viewing deck pod at z = 98m..110m
    add_cylinder(bm, 5, Vector((0, 0, 98.0)), 14.0, 12.2, 9.5, segs=20)
    add_cylinder(bm, 4, Vector((0, 0, 96.5)), 14.6, 14.2, 1.8, segs=20)
    add_cylinder(bm, 4, Vector((0, 0, 107.5)), 12.5, 11.2, 2.2, segs=20)

    # Twin parabolic steel spinnaker bows rising from spread legs (+-22m) up to 146m crest and 170m spire
    n_seg = 14
    for side in (-1.0, 1.0):
        for i in range(n_seg):
            t0 = i / n_seg
            t1 = (i + 1) / n_seg
            z0 = 2.0 + t0 * 142.0
            z1 = 2.0 + t1 * 142.0
            # Bow outwards cleanly around deck (max belly around 55m), tapering to mast at 144m
            x0 = side * (22.0 * (1.0 - t0) ** 0.72 + 11.5 * math.sin(t0 * math.pi))
            x1 = side * (22.0 * (1.0 - t1) ** 0.72 + 11.5 * math.sin(t1 * math.pi))
            mid_x = (x0 + x1) * 0.5
            mid_z = (z0 + z1) * 0.5
            seg_len = math.hypot(x1 - x0, z1 - z0) + 1.4
            w_thick = 4.6 * (1.0 - 0.55 * t0)
            # Build slanted segment along bow
            dx, dz = x1 - x0, z1 - z0
            ang_y = math.atan2(dx, dz)
            # Simple axis-oriented rotated prism via local verts
            hx, hy, hz = w_thick * 0.5, 2.4, seg_len * 0.5
            ca, sa = math.cos(ang_y), math.sin(ang_y)
            pts = [
                (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
                (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
            ]
            vs = []
            for lx, ly, lz in pts:
                rx = lx * ca + lz * sa
                rz = -lx * sa + lz * ca
                vs.append(bm.verts.new(Vector((mid_x + rx, ly, mid_z + rz))))
            for fi in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
                f = bm.faces.new(tuple(vs[k] for k in fi))
                f.material_index = 4

    # Central concrete elevator spine & 170m steel spire
    add_cylinder(bm, 4, Vector((0, 0, 2.0)), 4.6, 3.6, 138.0, segs=12)
    add_cylinder(bm, 6, Vector((0, 0, 140.0)), 1.6, 0.25, 32.0, segs=10)

    # Gunwharf Quays waterfront blocks nearby
    for bx, by, sx, sy, sz, m_idx in [
        (-36, -24, 24, 18, 18, 2),
        (-42, 22, 26, 20, 22, 4),
        (36, -18, 22, 26, 16, 2),
        (32, 28, 28, 20, 19, 4),
    ]:
        add_box(bm, m_idx, Vector((bx, by, -3.0)), sx, sy, sz + 3.0, rot_z=0.18)

    mesh = bpy.data.meshes.new("SpinnakerTower_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("SpinnakerTower", mesh)
    obj.location = origin
    bpy.context.collection.objects.link(obj)
    return obj


def build_cowes_rys_and_town(wx: float, wz: float, ground_h: float, mats: list[bpy.types.Material]) -> bpy.types.Object:
    """
    Royal Yacht Squadron Castle & Batteries + Regatta starting box & white flagmast + Cowes seafront villas.
    """
    bm = bmesh.new()
    origin = w_to_bl(wx, wz, ground_h)

    # Stone RYS seafront seawall & octagonal bastion terrace
    add_box(bm, 0, Vector((0, 0, -4.0)), 52.0, 28.0, 7.2, rot_z=-0.25)
    add_cylinder(bm, 0, Vector((0, 9.0, -4.0)), 12.0, 11.2, 11.5, segs=12)
    # RYS main castle keep & pitched slate roof
    add_box(bm, 0, Vector((-4.0, -2.0, 3.0)), 22.0, 14.0, 8.5, rot_z=-0.25)
    add_box(bm, 3, Vector((-4.0, -2.0, 11.5)), 23.0, 15.0, 2.2, rot_z=-0.25)
    # Iconic white race committee starting box overlooking the Solent
    add_box(bm, 4, Vector((11.0, 6.0, 3.2)), 11.0, 6.8, 5.2, rot_z=-0.25)
    add_box(bm, 5, Vector((11.5, 7.2, 5.6)), 9.6, 4.8, 2.2, rot_z=-0.25)
    # Tall white RYS signal flagpole on the battery (+24m above castle)
    add_cylinder(bm, 4, Vector((3.0, 11.0, 7.5)), 0.35, 0.14, 18.5, segs=8)
    add_box(bm, 4, Vector((3.0, 11.0, 19.0)), 8.5, 0.25, 0.25, rot_z=-0.25)

    # Cowes seafront houses along the Parade (east and west of RYS)
    rng = random.Random(42)
    for i in range(14):
        ox = -140.0 + i * 24.0 + (rng.random() - 0.5) * 6.0
        if abs(ox) < 34.0:
            continue
        oy = -18.0 - abs(ox) * 0.15 + (rng.random() - 0.5) * 8.0
        w = 11.0 + rng.random() * 5.0
        d = 9.0 + rng.random() * 4.0
        h = 7.0 + rng.random() * 5.0
        mat_wall = 4 if i % 2 == 0 else 2
        add_box(bm, mat_wall, Vector((ox, oy, -2.0)), w, d, h + 2.0, rot_z=-0.22)
        add_box(bm, 3, Vector((ox, oy, h)), w + 1.0, d + 1.0, 2.0, rot_z=-0.22)

    mesh = bpy.data.meshes.new("CowesRYS_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("CowesRYS", mesh)
    obj.location = origin
    bpy.context.collection.objects.link(obj)
    return obj


def build_southsea_castle(wx: float, wz: float, ground_h: float, mats: list[bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()
    origin = w_to_bl(wx, wz, ground_h)
    add_box(bm, 0, Vector((0, 0, -4.0)), 36.0, 36.0, 8.5, rot_z=0.78)
    add_box(bm, 0, Vector((0, 0, 4.5)), 16.0, 16.0, 7.5, rot_z=0.78)
    # White lighthouse tower inside Southsea Castle
    add_cylinder(bm, 4, Vector((-6.0, 5.0, 4.5)), 2.5, 1.9, 13.5, segs=14)
    add_cylinder(bm, 6, Vector((-6.0, 5.0, 18.0)), 2.1, 2.1, 2.0, segs=14)

    mesh = bpy.data.meshes.new("SouthseaCastle_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("SouthseaCastle", mesh)
    obj.location = origin
    bpy.context.collection.objects.link(obj)
    return obj


def build_ryde_pier(shore_wx: float, shore_wz: float, head_wx: float, head_wz: float, mats: list[bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()
    p0 = w_to_bl(shore_wx, shore_wz, 2.6)
    p1 = w_to_bl(head_wx, head_wz, 2.6)
    mid = (p0 + p1) * 0.5
    dx, dy = p1.x - p0.x, p1.y - p0.y
    length = math.hypot(dx, dy) + 180.0
    ang = math.atan2(dy, dx)

    # Long Victorian pier deck + spaced support pilings
    add_box(bm, 2, Vector((0, 0, 0.0)), length, 10.5, 1.2, rot_z=ang)
    n_piles = 24
    for i in range(n_piles + 1):
        s = (i / n_piles - 0.5) * length
        px = math.cos(ang) * s
        py = math.sin(ang) * s
        for lat in (-4.2, 4.2):
            lx = px - math.sin(ang) * lat
            ly = py + math.cos(ang) * lat
            add_cylinder(bm, 1, Vector((lx, ly, -14.0)), 0.48, 0.45, 14.5, segs=6)

    # Pierhead ferry pavilion
    hx = math.cos(ang) * (length * 0.48)
    hy = math.sin(ang) * (length * 0.48)
    add_box(bm, 4, Vector((hx, hy, 1.2)), 36.0, 22.0, 5.2, rot_z=ang)
    add_box(bm, 3, Vector((hx, hy, 6.4)), 38.0, 24.0, 1.8, rot_z=ang)

    mesh = bpy.data.meshes.new("RydePier_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("RydePier", mesh)
    obj.location = mid
    bpy.context.collection.objects.link(obj)
    return obj


def build_spectator_yachts(anchors: dict, mats: list[bpy.types.Material]) -> None:
    """Adds moored spectator yachts named BobbingBoat_* near Cowes Roads & Osborne Bay."""
    cr = anchors["pois"]["cowes_roads"]
    osb = anchors["pois"]["osborne_bay"]
    spots = [
        (cr["x"] - 360, cr["z"] + 420, 0.4),
        (cr["x"] - 210, cr["z"] + 510, 1.1),
        (cr["x"] - 480, cr["z"] + 280, -0.5),
        (cr["x"] + 90, cr["z"] + 460, 0.8),
        (cr["x"] + 250, cr["z"] + 540, -1.2),
        (osb["x"] + 180, osb["z"] - 360, 2.2),
        (osb["x"] + 340, osb["z"] - 420, 1.8),
        (osb["x"] + 490, osb["z"] - 310, 2.5),
    ]
    for idx, (wx, wz, yaw) in enumerate(spots):
        bm = bmesh.new()
        # Sleek hull + cabin + mast
        add_box(bm, 4 if idx % 2 == 0 else 1, Vector((0, 0, -0.6)), 11.5, 3.2, 1.5, rot_z=0.0)
        add_box(bm, 4, Vector((-0.5, 0, 0.9)), 4.2, 2.1, 0.95, rot_z=0.0)
        add_cylinder(bm, 4, Vector((0.8, 0, 1.5)), 0.14, 0.08, 14.5, segs=8)
        mesh = bpy.data.meshes.new(f"BobbingBoat_{idx}_Mesh")
        bm.to_mesh(mesh)
        bm.free()
        for m in mats:
            mesh.materials.append(m)
        obj = bpy.data.objects.new(f"BobbingBoat_{idx}", mesh)
        obj.location = w_to_bl(wx, wz, 0.05)
        obj.rotation_euler = Euler((0.0, 0.0, yaw), "XYZ")
        bpy.context.collection.objects.link(obj)


def main() -> None:
    reset_scene()
    anchors = json.loads(ANCHORS_JSON.read_text())
    lm = anchors["landmarks"]

    mats = [
        make_mat("Granite", (0.48, 0.47, 0.44, 1.0), roughness=0.86, metallic=0.02),
        make_mat("IronArmour", (0.20, 0.22, 0.24, 1.0), roughness=0.52, metallic=0.65),
        make_mat("BrickWarm", (0.58, 0.36, 0.28, 1.0), roughness=0.82, metallic=0.02),
        make_mat("SlateRoof", (0.24, 0.27, 0.31, 1.0), roughness=0.68, metallic=0.05),
        make_mat("WhitePaint", (0.93, 0.94, 0.92, 1.0), roughness=0.45, metallic=0.04),
        make_mat("DarkGlass", (0.12, 0.22, 0.30, 1.0), roughness=0.16, metallic=0.55),
        make_mat("BeaconMetal", (0.78, 0.62, 0.28, 1.0), roughness=0.35, metallic=0.75),
    ]

    sb = lm["spitbank_fort"]
    build_palmerston_fort("SpitbankFort", sb["x"], sb["z"], radius=23.0, tiers=1, mats=mats, jetty_angle_rad=2.5)

    nml = lm["nomansland_fort"]
    build_palmerston_fort("NoMansLandFort", nml["x"], nml["z"], radius=30.0, tiers=2, mats=mats, jetty_angle_rad=2.3)

    hsf = lm["horse_sand_fort"]
    build_palmerston_fort("HorseSandFort", hsf["x"], hsf["z"], radius=28.0, tiers=2, mats=mats, jetty_angle_rad=2.8)

    spt = lm["spinnaker_tower"]
    build_spinnaker_tower(spt["x"], spt["z"], max(1.0, spt["h"]), mats)

    rys = lm["cowes_rys"]
    build_cowes_rys_and_town(rys["x"], rys["z"], max(0.8, rys["h"]), mats)

    ssc = lm["southsea_castle"]
    build_southsea_castle(ssc["x"], ssc["z"], max(1.0, ssc["h"]), mats)

    rp = lm["ryde_pier"]
    build_ryde_pier(rp["shore_x"], rp["shore_z"], rp["x"], rp["z"], mats)

    build_spectator_yachts(anchors, mats)

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
    )
    size_kb = OUT_GLB.stat().st_size / 1024.0
    print(f"Exported {OUT_GLB} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
