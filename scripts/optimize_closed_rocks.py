#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/optimize_closed_rocks.py
Converts 4 closed 360-degree Poly Haven rock scans into compact (~500 KB), coastal-toned
public/models/rock_outcrop_01..04.glb ready for GPU instancing.
"""
import math
from pathlib import Path
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "raw_polyhaven"
OUT_PUBLIC = ROOT / "public" / "models"


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def world_bounds(objs):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
    return mins, maxs


def count_tris(obj) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    tris = len(mesh.loop_triangles)
    eval_obj.to_mesh_clear()
    return tris


def tone_match_rock_materials(obj) -> None:
    """Slightly cools/darkens rock albedo so 3D rocks blend organically with coastal granite cliffs."""
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        base_inp = bsdf.inputs["Base Color"]
        if base_inp.is_linked:
            src_sock = base_inp.links[0].from_socket
            nt.links.remove(base_inp.links[0])
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = (0.72, 0.72, 0.70, 1.0)
            nt.links.new(src_sock, mix.inputs[6])
            nt.links.new(mix.outputs[2], base_inp)


def process_rock(asset_id: str, out_name: str, target_width: float) -> None:
    print(f"\nOptimizing 360° rock {asset_id} -> public/models/{out_name}")
    reset_scene()
    asset_dir = RAW_DIR / asset_id
    gltf_files = list(asset_dir.glob("*.gltf"))
    if not gltf_files:
        raise FileNotFoundError(f"No .gltf in {asset_dir}")

    bpy.ops.import_scene.gltf(filepath=str(gltf_files[0]))
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = out_name.replace(".glb", "")

    mins, maxs = world_bounds([obj])
    size = maxs - mins
    print(f"  raw size: ({size.x:.2f}, {size.y:.2f}, {size.z:.2f})")

    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    anchor_z = mins.z + size.z * 0.22 # Deeply anchored base -> never floats!
    obj.location.x -= cx
    obj.location.y -= cy
    obj.location.z -= anchor_z

    horiz = max(0.01, math.hypot(size.x, size.y))
    sc = target_width / horiz
    obj.scale = (sc, sc, sc * 1.15)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    cur_tris = count_tris(obj)
    target_tris = 2100
    if cur_tris > target_tris:
        mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.0005, target_tris / float(cur_tris))
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    print(f"  tris: {cur_tris} -> {count_tris(obj)}")

    tone_match_rock_materials(obj)
    for img in bpy.data.images:
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(min(512, img.size[0]), min(512, img.size[1]))

    out_path = OUT_PUBLIC / out_name
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=82,
        export_materials="EXPORT",
    )
    print(f"  exported {out_path.stat().st_size // 1024} KB")


def main() -> None:
    specs = [
        ("boulder_01", "rock_outcrop_01.glb", 9.5),
        ("coast_land_rocks_02", "rock_outcrop_02.glb", 12.5),
        ("coast_land_rocks_03", "rock_outcrop_03.glb", 13.5),
        ("coast_land_rocks_04", "rock_outcrop_04.glb", 11.0),
    ]
    for aid, out_name, w in specs:
        process_rock(aid, out_name, w)


if __name__ == "__main__":
    main()
