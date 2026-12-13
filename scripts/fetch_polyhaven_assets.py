#!/usr/bin/env python3
"""
Download CC0 Poly Haven HDRIs, 1K photographic PBR textures, and 1K photogrammetric GLTF models
into public/ and assets/ for self-hosted photorealistic WebGL rendering.
"""
import json
import os
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "TallyHoSim/1.0 (+https://polyhaven.com)"}


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1024:
        print(f"  [skip] {dest.relative_to(ROOT)} ({dest.stat().st_size // 1024} KB)")
        return
    req = urllib.request.Request(url, headers=UA)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as f:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            f.write(chunk)
    tmp.replace(dest)
    print(f"  [ok]   {dest.relative_to(ROOT)} ({dest.stat().st_size // 1024} KB)")


def download_hdri(asset_id: str, out_name: str) -> None:
    print(f"HDRI: {asset_id} -> {out_name}")
    files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    hdr_info = files["hdri"]["1k"]["hdr"]
    download_file(hdr_info["url"], ROOT / "public" / "hdri" / out_name)


def pick_map(files: dict, map_key: str) -> str | None:
    if map_key not in files or "1k" not in files[map_key]:
        return None
    bucket = files[map_key]["1k"]
    for ext in ("jpg", "png"):
        if ext in bucket:
            return bucket[ext]["url"]
    return None


def download_texture(asset_id: str, out_dir: Path, prefix: str, include_arm: bool = False) -> None:
    print(f"Texture: {asset_id} -> {out_dir.relative_to(ROOT)}/{prefix}_*")
    files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    diff_url = pick_map(files, "Diffuse")
    nor_url = pick_map(files, "nor_gl") or pick_map(files, "nor_dx")
    if not diff_url or not nor_url:
        raise RuntimeError(f"Missing Diffuse/Normal for {asset_id}: keys={list(files.keys())}")
    download_file(diff_url, out_dir / f"{prefix}_diff.jpg")
    download_file(nor_url, out_dir / f"{prefix}_nor.jpg")
    if include_arm:
        arm_url = pick_map(files, "arm") or pick_map(files, "Rough")
        if arm_url:
            download_file(arm_url, out_dir / f"{prefix}_arm.jpg")


def download_gltf_model(asset_id: str) -> None:
    print(f"Model: {asset_id}")
    files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    gltf_entry = files["gltf"]["1k"]["gltf"]
    base_dir = ROOT / "assets" / "raw_polyhaven" / asset_id
    gltf_name = os.path.basename(gltf_entry["url"])
    download_file(gltf_entry["url"], base_dir / gltf_name)
    for rel_path, info in gltf_entry.get("include", {}).items():
        download_file(info["url"], base_dir / rel_path)


def main() -> None:
    # 1. Four 1K PureSky HDRIs matching weather presets
    hdris = [
        ("kloofendal_38d_partly_cloudy_puresky", "nordic.hdr"),
        ("kloofendal_28d_misty_puresky", "brume.hdr"),
        ("belfast_sunset_puresky", "soleil.hdr"),
        ("aristea_wreck_puresky", "coup_de_vent.hdr"),
    ]
    for aid, fname in hdris:
        download_hdri(aid, fname)

    # 2. Real 1K photographic terrain textures served directly by Three.js
    terrain_dir = ROOT / "public" / "textures" / "terrain"
    download_texture("cliff_side", terrain_dir, "cliff", include_arm=True)
    download_texture("aerial_grass_rock", terrain_dir, "grass", include_arm=True)
    download_texture("coast_sand_03", terrain_dir, "sand", include_arm=False)
    download_texture("aerial_rocks_02", terrain_dir, "pebble", include_arm=False)

    # 3. Real 1K photographic harbor building & quay textures packed into Blender GLB
    harbor_tex_dir = ROOT / "assets" / "polyhaven_textures"
    for aid, prefix in [
        ("mossy_stone_wall", "mossy_stone_wall"),
        ("rustic_stone_wall", "rustic_stone_wall"),
        ("old_stone_wall_02", "old_stone_wall_02"),
        ("cobblestone_02", "cobblestone_02"),
        ("painted_plaster_wall", "painted_plaster_wall"),
        ("blue_plaster_weathered", "blue_plaster_weathered"),
        ("clay_roof_tiles_02", "clay_roof_tiles_02"),
        ("roof_slates_02", "roof_slates_02"),
        ("corrugated_iron", "corrugated_iron"),
        ("brown_planks_05", "brown_planks_05"),
    ]:
        download_texture(aid, harbor_tex_dir / aid, prefix, include_arm=True)

    # 4. Photogrammetric 3D scans for cliffs, reef rocks, conifer & harbor oak barrels
    for aid in [
        "coastal_cliff_01",
        "coastal_cliff_02",
        "coast_rocks_01",
        "coast_rocks_02",
        "coast_rocks_03",
        "fir_tree_01",
        "barrel_03",
    ]:
        download_gltf_model(aid)

    print("All Poly Haven CC0 assets ready.")


if __name__ == "__main__":
    main()
