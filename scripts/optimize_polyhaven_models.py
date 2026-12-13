#!/usr/bin/env python3
"""
Run via: blender --background --python scripts/optimize_polyhaven_models.py
Converts raw Poly Haven 1K GLTF photogrammetry scans into compact, GPU-instancing-ready
GLB assets in public/models/ (and optimized oak barrel in assets/polyhaven_optimized/).
"""
import math
from pathlib import Path
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "raw_polyhaven"
OUT_PUBLIC = ROOT / "public" / "models"
OUT_OPT = ROOT / "assets" / "polyhaven_optimized"


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def count_tris(obj) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    tris = len(mesh.loop_triangles)
    eval_obj.to_mesh_clear()
    return tris


def decimate_object(obj, target_tris: int) -> None:
    cur_tris = count_tris(obj)
    if cur_tris <= target_tris or cur_tris == 0:
        print(f"    keep {obj.name}: {cur_tris} tris")
        return
    ratio = max(0.0004, min(1.0, target_tris / float(cur_tris)))
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    after = count_tris(obj)
    print(f"    decimated {obj.name}: {cur_tris} -> {after} tris (ratio={ratio:.4f})")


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


def import_gltf(asset_id: str):
    asset_dir = RAW_DIR / asset_id
    gltf_files = list(asset_dir.glob("*.gltf"))
    if not gltf_files:
        raise FileNotFoundError(f"No .gltf found in {asset_dir}")
    bpy.ops.import_scene.gltf(filepath=str(gltf_files[0]))
    objs = get_mesh_objects()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return get_mesh_objects()


def optimize_single_mesh_prop(
    asset_id: str,
    out_path: Path,
    target_tris: int,
    xy_scale: float = 1.0,
    z_scale: float = 1.0,
    sink_frac: float = 0.16,
    keep_exact_height: float | None = None,
) -> None:
    print(f"\nOptimizing {asset_id} -> {out_path.relative_to(ROOT)}")
    reset_scene()
    objs = import_gltf(asset_id)
    if not objs:
        raise RuntimeError(f"No meshes imported for {asset_id}")

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = asset_id

    mins, maxs = world_bounds([obj])
    size = maxs - mins
    print(f"    raw bounds size: ({size.x:.2f}, {size.y:.2f}, {size.z:.2f})")

    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    anchor_z = mins.z + size.z * sink_frac
    obj.location.x -= cx
    obj.location.y -= cy
    obj.location.z -= anchor_z

    if keep_exact_height is not None:
        sc = keep_exact_height / max(0.001, size.z)
        obj.scale = (sc, sc, sc)
    else:
        obj.scale = (xy_scale, xy_scale, z_scale)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    decimate_object(obj, target_tris)
    b2_min, b2_max = world_bounds([obj])
    s2 = b2_max - b2_min
    print(f"    final size: ({s2.x:.2f}m x {s2.y:.2f}m x {s2.z:.2f}m)")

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
    print(f"    exported {out_path.stat().st_size // 1024} KB")


def optimize_fir_tree(asset_id: str, out_path: Path) -> None:
    print(f"\nOptimizing conifer {asset_id} -> {out_path.relative_to(ROOT)}")
    reset_scene()
    objs = import_gltf(asset_id)
    if not objs:
        raise RuntimeError(f"No meshes imported for {asset_id}")

    # Keep only variation 'a' so origin stays centered on one real tree
    keep = [o for o in objs if "_b_" not in o.name.lower() and "_c_" not in o.name.lower()]
    for o in objs:
        if o not in keep:
            bpy.data.objects.remove(o, do_unlink=True)
    objs = keep or get_mesh_objects()

    mins, maxs = world_bounds(objs)
    size = maxs - mins
    print(f"    raw tree bounds: ({size.x:.2f}, {size.y:.2f}, {size.z:.2f})")
    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    sc = 12.0 / max(0.001, size.z) # Normalize fir tree to 12m reference height

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.location.x -= cx
        o.location.y -= cy
        o.location.z -= mins.z
        o.scale = (o.scale.x * sc, o.scale.y * sc, o.scale.z * sc)
        o.location *= sc
        o.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Separate/group into Trunk vs Foliage meshes cleanly by material name
    trunk_objs = []
    foliage_objs = []
    for o in objs:
        mat_names = " ".join(m.name.lower() for m in o.data.materials if m)
        if any(k in mat_names for k in ("twig", "leaf", "foliage", "needle")):
            foliage_objs.append(o)
        else:
            trunk_objs.append(o)

    def join_group(group_objs, name: str):
        if not group_objs:
            return None
        bpy.ops.object.select_all(action="DESELECT")
        for g in group_objs:
            g.select_set(True)
        bpy.context.view_layer.objects.active = group_objs[0]
        if len(group_objs) > 1:
            bpy.ops.object.join()
        res = bpy.context.view_layer.objects.active
        res.name = name
        return res

    # If everything was combined into 1 mesh with multiple material slots, split by material!
    if len(objs) == 1 and len(objs[0].data.materials) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        objs[0].select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.separate(type="MATERIAL")
        bpy.ops.object.mode_set(mode="OBJECT")
        objs = get_mesh_objects()
        trunk_objs, foliage_objs = [], []
        for o in objs:
            mat_names = " ".join(m.name.lower() for m in o.data.materials if m)
            if any(k in mat_names for k in ("twig", "leaf", "foliage", "needle")):
                foliage_objs.append(o)
            else:
                trunk_objs.append(o)

    # Merge any multi-trunk objects (`bark`, `trunk_a/b/c`)
    trunk = join_group(trunk_objs, "FirTrunk")
    foliage = join_group(foliage_objs, "FirFoliage")

    if trunk:
        decimate_object(trunk, 900)
    if foliage:
        # Photogrammetric conifer needle sprays -> keep lush density within ~4200 tris
        decimate_object(foliage, 4200)
        for mat in foliage.data.materials:
            if mat:
                mat.blend_method = "CLIP" if hasattr(mat, "blend_method") else "OPAQUE"
                if hasattr(mat, "alpha_threshold"):
                    mat.alpha_threshold = 0.42
                mat.use_backface_culling = False

    bpy.ops.object.select_all(action="DESELECT")
    for o in [x for x in (trunk, foliage) if x is not None]:
        o.select_set(True)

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
    print(f"    exported {out_path.stat().st_size // 1024} KB")


def main() -> None:
    # Photogrammetric sea-cliff wall segments (real meters: ~28m x 12m tall & ~22m x 11m tall)
    optimize_single_mesh_prop("coastal_cliff_01", OUT_PUBLIC / "coastal_cliff_01.glb", 4500, xy_scale=0.32, z_scale=1.15, sink_frac=0.22)
    optimize_single_mesh_prop("coastal_cliff_02", OUT_PUBLIC / "coastal_cliff_02.glb", 4500, xy_scale=0.55, z_scale=1.10, sink_frac=0.22)

    # Photogrammetric intertidal rock ledges & sea reefs (~14-20m wide x ~3.5-4.5m tall)
    optimize_single_mesh_prop("coast_rocks_01", OUT_PUBLIC / "coast_rocks_01.glb", 2600, xy_scale=0.32, z_scale=1.25, sink_frac=0.18)
    optimize_single_mesh_prop("coast_rocks_02", OUT_PUBLIC / "coast_rocks_02.glb", 2600, xy_scale=0.35, z_scale=1.35, sink_frac=0.18)
    optimize_single_mesh_prop("coast_rocks_03", OUT_PUBLIC / "coast_rocks_03.glb", 2600, xy_scale=0.58, z_scale=1.25, sink_frac=0.18)

    # Photogrammetric 3D Scottish fir conifer (12m tall)
    optimize_fir_tree("fir_tree_01", OUT_PUBLIC / "fir_tree_01.glb")

    # Harbor oak barrel (0.92m tall for quay dressing in build_port_kerrera.py)
    optimize_single_mesh_prop("barrel_03", OUT_OPT / "barrel_03.glb", 700, keep_exact_height=0.92, sink_frac=0.0)


if __name__ == "__main__":
    main()
