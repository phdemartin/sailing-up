#!/usr/bin/env python3
"""
Downloads 4 closed 360-degree Poly Haven coastal rocks (`boulder_01`, `coast_land_rocks_02`,
`coast_land_rocks_03`, `coast_land_rocks_04`) and removes obsolete open-backed cliff stickers.
"""
import json
import os
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "TallyHoSim/1.0"}


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1024:
        print(f"  [skip] {dest.relative_to(ROOT)}")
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


def main() -> None:
    # Remove open-backed rectangular cliff sticker GLBs
    for old in [
        "coastal_cliff_01.glb",
        "coastal_cliff_02.glb",
        "coast_rocks_01.glb",
        "coast_rocks_02.glb",
        "coast_rocks_03.glb",
    ]:
        p = ROOT / "public" / "models" / old
        if p.exists():
            p.unlink()
            print(f"  [removed] {p.relative_to(ROOT)}")

    for aid in ["boulder_01", "coast_land_rocks_02", "coast_land_rocks_03", "coast_land_rocks_04"]:
        print(f"Downloading closed rock scan: {aid}")
        files = fetch_json(f"https://api.polyhaven.com/files/{aid}")
        gltf_entry = files["gltf"]["1k"]["gltf"]
        base_dir = ROOT / "assets" / "raw_polyhaven" / aid
        download_file(gltf_entry["url"], base_dir / os.path.basename(gltf_entry["url"]))
        for rel_path, info in gltf_entry.get("include", {}).items():
            download_file(info["url"], base_dir / rel_path)


if __name__ == "__main__":
    main()
