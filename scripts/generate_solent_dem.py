#!/usr/bin/env python3
"""
Generates real 1:1 East & Central Solent DEM (20 km x 20 km, ~10.8 NM x 10.8 NM):
  - Combines exact OpenStreetMap coastline/water mask (zoom 13) with AWS Terrarium relief (zoom 12)
  - public/textures/solent_dem.png (2048x2048 RGBA: R+G=16-bit height [-45..+180m], B=beach mask, A=255)
  - assets/solent_anchors.json     (exact shoreline, fort, tower, pier & start POI coordinates)
  - assets/solent_preview.png      (visual QA sheet of Portsmouth, Cowes, Isle of Wight & Solent Forts)

Projection:
  Origin (0, 0) = 50.7650° N, -1.1950° W
  M_PER_LAT = 111245.0, M_PER_LON = 111320.0 * cos(50.765°)
  WORLD_HALF = 10000.0
"""
from __future__ import annotations

import concurrent.futures
import json
import math
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "assets" / "solent_tiles" / "terrarium"
OSM_CACHE_DIR = ROOT / "assets" / "solent_tiles" / "osm13"
OUT_DEM = ROOT / "public" / "textures" / "solent_dem.png"
OUT_ANCHORS = ROOT / "assets" / "solent_anchors.json"
OUT_PREVIEW = ROOT / "assets" / "solent_preview.png"

RES = 2048
WORLD_HALF = 10000.0
MIN_H = -45.0
MAX_H = 180.0

LAT0 = 50.7650
LON0 = -1.1950
M_PER_LAT = 111245.0
M_PER_LON = 111320.0 * math.cos(math.radians(LAT0))
ZOOM_DEM = 12
ZOOM_OSM = 13

POIS_LATLON = {
    "cowes_rys": (50.7662, -1.3005),
    "cowes_roads": (50.7745, -1.2920),
    "medina_entrance": (50.7638, -1.2958),
    "osborne_bay": (50.7580, -1.2580),
    "solent_arena": (50.7715, -1.2150),
    "ryde_pier": (50.7395, -1.1610),
    "ryde_sands": (50.7320, -1.1420),
    "gilkicker_point": (50.7738, -1.1404),
    "spithead_start": (50.7615, -1.1280),
    "portsmouth_entrance": (50.7905, -1.1088),
    "spinnaker_tower": (50.7955, -1.1085),
    "southsea_castle": (50.7782, -1.0888),
    "spitbank_fort": (50.7686, -1.0992),
    "nomansland_fort": (50.7400, -1.0942),
    "horse_sand_fort": (50.7501, -1.0724),
    "bramble_bank": (50.7930, -1.2920),
}


def latlon_to_xz(lat: float, lon: float) -> tuple[float, float]:
    return (lon - LON0) * M_PER_LON, -(lat - LAT0) * M_PER_LAT


def latlon_to_tile_f(lat: np.ndarray | float, lon: np.ndarray | float, z: int) -> tuple[np.ndarray, np.ndarray]:
    n = float(1 << z)
    lat_rad = np.radians(lat)
    fx = (np.asarray(lon) + 180.0) / 360.0 * n
    fy = (1.0 - np.arcsinh(np.tan(lat_rad)) / math.pi) / 2.0 * n
    return fx, fy


def fetch_terrarium_tile(z: int, x: int, y: int) -> np.ndarray:
    cache_path = CACHE_DIR / f"{z}_{x}_{y}.png"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSim/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            cache_path.write_bytes(resp.read())
    return np.asarray(Image.open(cache_path).convert("RGB"), dtype=np.uint8)


def fetch_osm_tile(z: int, x: int, y: int) -> np.ndarray:
    cache_path = OSM_CACHE_DIR / f"{z}_{x}_{y}.png"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSailingSim/1.0 (+https://github.com)"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            cache_path.write_bytes(resp.read())
        time.sleep(0.06)
    return np.asarray(Image.open(cache_path).convert("RGB"), dtype=np.uint8)


def download_mosaic(tx_min: int, tx_max: int, ty_min: int, ty_max: int, zoom: int, fetcher, workers: int = 8) -> np.ndarray:
    cols = tx_max - tx_min + 1
    rows = ty_max - ty_min + 1
    mosaic = np.zeros((rows * 256, cols * 256, 3), dtype=np.uint8)
    jobs = [(x, y) for y in range(ty_min, ty_max + 1) for x in range(tx_min, tx_max + 1)]

    def worker(xy: tuple[int, int]) -> tuple[int, int, np.ndarray]:
        return xy[0], xy[1], fetcher(zoom, xy[0], xy[1])

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        for x, y, tile in ex.map(worker, jobs):
            ry = (y - ty_min) * 256
            rx = (x - tx_min) * 256
            mosaic[ry : ry + 256, rx : rx + 256] = tile
    return mosaic


def bilinear_sample_f(grid: np.ndarray, px: np.ndarray, py: np.ndarray) -> np.ndarray:
    h, w = grid.shape
    pxc = np.clip(px, 0.0, w - 1.001)
    pyc = np.clip(py, 0.0, h - 1.001)
    x0 = np.floor(pxc).astype(np.int32)
    y0 = np.floor(pyc).astype(np.int32)
    tx = pxc - x0
    ty = pyc - y0
    return (
        grid[y0, x0] * (1.0 - tx) * (1.0 - ty)
        + grid[y0, x0 + 1] * tx * (1.0 - ty)
        + grid[y0 + 1, x0] * (1.0 - tx) * ty
        + grid[y0 + 1, x0 + 1] * tx * ty
    )


def world_to_grid(x: float, z: float) -> tuple[int, int]:
    gx = int(round(((x + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gz = int(round(((z + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    return max(0, min(RES - 1, gx)), max(0, min(RES - 1, gz))


def grid_to_world(gx: float, gz: float) -> tuple[float, float]:
    return (gx / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF, (gz / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF


def dredge_channel(h_arr: np.ndarray, pts: list[tuple[float, float]], half_w: float, target_depth: float, feather: float = 55.0) -> None:
    r_tot = half_w + feather
    xs_all = [p[0] for p in pts]
    zs_all = [p[1] for p in pts]
    gx0 = max(0, int(((min(xs_all) - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gx1 = min(RES - 1, int(((max(xs_all) + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)
    gz0 = max(0, int(((min(zs_all) - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gz1 = min(RES - 1, int(((max(zs_all) + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)

    xs = (np.arange(gx0, gx1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    zs = (np.arange(gz0, gz1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    xx, zz = np.meshgrid(xs, zs)

    min_d = np.full_like(xx, 1e9, dtype=np.float32)
    for (ax, az), (bx, bz) in zip(pts[:-1], pts[1:]):
        dx, dz = bx - ax, bz - az
        len2 = max(1e-4, dx * dx + dz * dz)
        u = np.clip(((xx - ax) * dx + (zz - az) * dz) / len2, 0.0, 1.0)
        d = np.hypot(xx - (ax + u * dx), zz - (az + u * dz))
        min_d = np.minimum(min_d, d)

    t = np.clip((r_tot - min_d) / max(1.0, feather), 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    sub = h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1]
    h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1] = np.minimum(sub, sub * (1.0 - t) + target_depth * t)


def find_nearest_water(h_arr: np.ndarray, x0: float, z0: float, min_depth: float = 6.5, max_search_m: float = 700.0) -> tuple[float, float, float]:
    gx0, gz0 = world_to_grid(x0, z0)
    cell_m = (2.0 * WORLD_HALF) / (RES - 1)
    best = (x0, z0, float(h_arr[gz0, gx0]))
    best_dist = 1e9
    max_steps = int(max_search_m / cell_m) + 1
    for dz in range(-max_steps, max_steps + 1):
        gz = gz0 + dz
        if gz < 0 or gz >= RES:
            continue
        for dx in range(-max_steps, max_steps + 1):
            gx = gx0 + dx
            if gx < 0 or gx >= RES:
                continue
            elev = float(h_arr[gz, gx])
            if elev <= -min_depth:
                dist = math.hypot(dx * cell_m, dz * cell_m)
                if dist < best_dist:
                    best_dist = dist
                    wx, wz = grid_to_world(gx, gz)
                    best = (wx, wz, elev)
    return best


def main() -> None:
    print("Computing Terrarium & OSM tile bounds for The Solent (20x20 km)...")
    xs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    zs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    xx_w, zz_w = np.meshgrid(xs_w, zs_w)

    lats = LAT0 - zz_w / M_PER_LAT
    lons = LON0 + xx_w / M_PER_LON

    # 1) Load AWS Terrarium z12 for real Isle of Wight / Hampshire hill elevations
    fx, fy = latlon_to_tile_f(lats, lons, ZOOM_DEM)
    tx_min, tx_max = int(np.floor(fx.min())), int(np.floor(fx.max()))
    ty_min, ty_max = int(np.floor(fy.min())), int(np.floor(fy.max()))
    mosaic_dem = download_mosaic(tx_min, tx_max, ty_min, ty_max, ZOOM_DEM, fetch_terrarium_tile, workers=10).astype(np.float32)
    elev_tile = (mosaic_dem[..., 0] * 256.0 + mosaic_dem[..., 1] + mosaic_dem[..., 2] / 256.0) - 32768.0
    elev = bilinear_sample_f(elev_tile, (fx - tx_min) * 256.0, (fy - ty_min) * 256.0).astype(np.float32)

    # 2) Load OpenStreetMap z13 tiles for exact coastline & water mask (fixes Terrarium coastal sea offset!)
    ox, oy = latlon_to_tile_f(lats, lons, ZOOM_OSM)
    ox_min, ox_max = int(np.floor(ox.min())), int(np.floor(ox.max()))
    oy_min, oy_max = int(np.floor(oy.min())), int(np.floor(oy.max()))
    print(f"Downloading / loading {(ox_max - ox_min + 1) * (oy_max - oy_min + 1)} OSM z13 coastline tiles...")
    mosaic_osm = download_mosaic(ox_min, ox_max, oy_min, oy_max, ZOOM_OSM, fetch_osm_tile, workers=3).astype(np.int16)

    # Exact OSM water pixel check on the z13 mosaic before resampling:
    # Sea/river fill is #aad3df (170, 211, 223); also treat bright blue ferry/shipping route dashes on water
    # (near #0066cc..#66ccff) and anti-aliased text labels inside water as water via closing + small island removal.
    dr = np.abs(mosaic_osm[..., 0] - 170)
    dg = np.abs(mosaic_osm[..., 1] - 211)
    db = np.abs(mosaic_osm[..., 2] - 223)
    water_osm = (dr <= 14) & (dg <= 14) & (db <= 16)
    # Remove tiny annotation holes (ferry dashed lines, buoys, street names over sea) inside water
    water_osm = ndimage.binary_closing(water_osm, structure=np.ones((5, 5), dtype=bool))
    land_osm = ~water_osm
    lbl_l, n_l = ndimage.label(land_osm)
    if n_l > 0:
        sizes_l = ndimage.sum(land_osm, lbl_l, range(1, n_l + 1))
        # Drop isolated < 250 px label/bridge/pier artifacts floating inside open water (real forts will be 3D Blender)
        keep_mask = np.zeros(n_l + 1, dtype=bool)
        for cid, sz in enumerate(sizes_l, start=1):
            if sz >= 250:
                keep_mask[cid] = True
        land_osm = keep_mask[lbl_l]
    water_osm = ~land_osm

    # Nearest-neighbor sample OSM water mask into our 2048x2048 world grid
    opx = np.clip(np.round((ox - ox_min) * 256.0).astype(np.int32), 0, mosaic_osm.shape[1] - 1)
    opy = np.clip(np.round((oy - oy_min) * 256.0).astype(np.int32), 0, mosaic_osm.shape[0] - 1)
    water_grid = water_osm[opy, opx]

    # Clear sea forts & Ryde Pier from water_grid so they stay pure water under our 3D Blender models
    for key, clr_r in (("spitbank_fort", 130.0), ("nomansland_fort", 140.0), ("horse_sand_fort", 140.0)):
        fx_m, fz_m = latlon_to_xz(*POIS_LATLON[key])
        d_f = np.hypot(xx_w - fx_m, zz_w - fz_m)
        water_grid = np.where(d_f < clr_r, True, water_grid)

    land = ~water_grid
    # Drop tiny <= 4 px coastal noise specks
    lbl_s, n_s = ndimage.label(land)
    if n_s > 0:
        sizes_s = ndimage.sum(land, lbl_s, range(1, n_s + 1))
        keep_s = np.zeros(n_s + 1, dtype=bool)
        for cid, sz in enumerate(sizes_s, start=1):
            if sz >= 5:
                keep_s[cid] = True
        land = keep_s[lbl_s]

    cell_m = (2.0 * WORLD_HALF) / (RES - 1)
    dist_water_m = ndimage.distance_transform_edt(~land).astype(np.float32) * cell_m
    dist_land_m = ndimage.distance_transform_edt(land).astype(np.float32) * cell_m

    # Realistic Solent bathymetry: deep main channel (-12 to -26m) + gentle coastal shelves
    seabed_undulation = 0.85 * np.sin(xx_w * 0.0016) * np.cos(zz_w * 0.0020)
    sea_h = -(2.4 + 23.0 * (1.0 - np.exp(-dist_water_m / 420.0))) + seabed_undulation * np.clip(dist_water_m / 400.0, 0.0, 1.0)
    sea_h = np.clip(sea_h, MIN_H + 1.0, -0.5)

    # Tactical shallow sandbanks: Bramble Bank (-3.6m) & Ryde Sands (-3.8m)
    br_x, br_z = latlon_to_xz(*POIS_LATLON["bramble_bank"])
    bramble_t = np.exp(-(np.hypot((xx_w - br_x) / 650.0, (zz_w - br_z) / 380.0) ** 2))
    sea_h = np.maximum(sea_h, sea_h * (1.0 - bramble_t) + (-3.6) * bramble_t)

    rs_x, rs_z = latlon_to_xz(*POIS_LATLON["ryde_sands"])
    ryde_t = np.exp(-(np.hypot((xx_w - rs_x) / 850.0, (zz_w - rs_z) / 340.0) ** 2))
    sea_h = np.maximum(sea_h, sea_h * (1.0 - ryde_t) + (-3.8) * ryde_t)

    # Land relief: blend Terrarium elevation where positive, smooth coastal bank near shoreline
    land_elev = np.maximum(1.2, elev - 0.3)
    coastal_ramp = np.clip(dist_land_m / 28.0, 0.32, 1.0)
    heights = np.where(land, np.maximum(0.85, land_elev * coastal_ramp), sea_h).astype(np.float32)

    # Ensure clean navigable channels at Portsmouth & Cowes Medina entrances
    pm_e = latlon_to_xz(*POIS_LATLON["portsmouth_entrance"])
    sp_t = latlon_to_xz(*POIS_LATLON["spinnaker_tower"])
    dredge_channel(
        heights,
        [(sp_t[0] - 85.0, sp_t[1]), pm_e, (pm_e[0] + 60.0, pm_e[1] + 750.0)],
        105.0,
        -12.5,
        feather=50.0,
    )
    med_e = latlon_to_xz(*POIS_LATLON["medina_entrance"])
    dredge_channel(
        heights,
        [(med_e[0] + 15.0, med_e[1] + 350.0), med_e, (med_e[0] + 120.0, med_e[1] - 700.0)],
        85.0,
        -11.0,
        feather=45.0,
    )

    # Fill isolated inland ponds disconnected from outer Solent waters
    water = heights <= 0.0
    lbl_w, _ = ndimage.label(water)
    ocean_labels = (set(np.unique(lbl_w[:, -2])) | set(np.unique(lbl_w[:, 1]))) - {0}
    inland_holes = water & (~np.isin(lbl_w, list(ocean_labels)))
    heights = np.where(inland_holes, np.maximum(1.5, heights + 6.0), heights)
    heights = np.clip(heights, MIN_H, MAX_H)

    # Beach mask for gentle sandy bays (Osborne Bay, Priory Bay, Southsea, Ryde)
    grad_y, grad_x = np.gradient(heights, cell_m)
    slope = np.hypot(grad_x, grad_y)
    beach_f = np.clip((1.0 - slope / 0.14) * (1.0 - np.abs(heights - 0.9) / 3.2), 0.0, 1.0)
    beach_u8 = np.clip(np.round(beach_f * 255.0), 0, 255).astype(np.uint8)

    # Encode 16-bit heights with STRICT A=255
    norm_h = np.clip((heights - MIN_H) / (MAX_H - MIN_H), 0.0, 1.0)
    raw16 = np.round(norm_h * 65535.0).astype(np.uint16)
    rgba = np.zeros((RES, RES, 4), dtype=np.uint8)
    rgba[..., 0] = ((raw16 >> 8) & 0xFF).astype(np.uint8)
    rgba[..., 1] = (raw16 & 0xFF).astype(np.uint8)
    rgba[..., 2] = beach_u8
    rgba[..., 3] = 255

    OUT_DEM.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, mode="RGBA").save(OUT_DEM, compress_level=6)
    print(f"Saved {OUT_DEM} ({RES}x{RES}), alpha min={rgba[...,3].min()}, max={rgba[...,3].max()}")

    def sample_h(x: float, z: float) -> float:
        fx_g = np.clip(((x + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1), 0.0, RES - 1.001)
        fz_g = np.clip(((z + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1), 0.0, RES - 1.001)
        ix, iz = int(fx_g), int(fz_g)
        tx, tz = fx_g - ix, fz_g - iz
        return float(
            heights[iz, ix] * (1 - tx) * (1 - tz)
            + heights[iz, ix + 1] * tx * (1 - tz)
            + heights[iz + 1, ix] * (1 - tx) * tz
            + heights[iz + 1, ix + 1] * tx * tz
        )

    def find_land_spot(cx: float, cz: float, rad_m: float = 120.0) -> tuple[float, float, float]:
        best_e = -999.0
        best_pt = (cx, cz, sample_h(cx, cz))
        for ang in np.linspace(0, 2 * math.pi, 16, endpoint=False):
            for r in (0.0, rad_m * 0.35, rad_m * 0.75, rad_m):
                px_l = cx + math.cos(ang) * r
                pz_l = cz + math.sin(ang) * r
                e = sample_h(px_l, pz_l)
                if e > 0.6 and (best_e < 0.6 or r < 60.0 or e > best_e):
                    best_e = e
                    best_pt = (px_l, pz_l, e)
        return best_pt

    arena_x, arena_z = latlon_to_xz(*POIS_LATLON["solent_arena"])
    rys_x, rys_z = latlon_to_xz(*POIS_LATLON["cowes_rys"])
    spinn_x, spinn_z = latlon_to_xz(*POIS_LATLON["spinnaker_tower"])
    ssc_x, ssc_z = latlon_to_xz(*POIS_LATLON["southsea_castle"])
    ryde_x, ryde_z = latlon_to_xz(*POIS_LATLON["ryde_pier"])
    sb_x, sb_z = latlon_to_xz(*POIS_LATLON["spitbank_fort"])
    nml_x, nml_z = latlon_to_xz(*POIS_LATLON["nomansland_fort"])
    hsf_x, hsf_z = latlon_to_xz(*POIS_LATLON["horse_sand_fort"])
    osb_x, osb_z = latlon_to_xz(*POIS_LATLON["osborne_bay"])
    cr_x, cr_z = latlon_to_xz(*POIS_LATLON["cowes_roads"])
    sph_x, sph_z = latlon_to_xz(*POIS_LATLON["spithead_start"])

    # Verified safe water start positions
    start_arena = find_nearest_water(heights, arena_x, arena_z, min_depth=10.0, max_search_m=800.0)
    start_spithead = find_nearest_water(heights, sph_x, sph_z, min_depth=10.0, max_search_m=800.0)
    start_cowes = find_nearest_water(heights, cr_x + 80.0, cr_z - 120.0, min_depth=8.0, max_search_m=800.0)
    start_osborne = find_nearest_water(heights, osb_x + 260.0, osb_z - 320.0, min_depth=6.5, max_search_m=800.0)

    # Coastal land anchor heights
    rys_land = find_land_spot(rys_x, rys_z + 25.0, 120.0)
    spinn_land = find_land_spot(spinn_x, spinn_z, 120.0)
    ssc_land = find_land_spot(ssc_x, ssc_z, 120.0)
    ryde_shore = find_land_spot(ryde_x - 160.0, ryde_z + 320.0, 220.0)

    anchors = {
        "projection": {
            "lat0": LAT0,
            "lon0": LON0,
            "m_per_lat": M_PER_LAT,
            "m_per_lon": M_PER_LON,
            "world_half": WORLD_HALF,
            "res": RES,
            "min_h": MIN_H,
            "max_h": MAX_H,
        },
        "pois": {
            k: {
                "x": round(latlon_to_xz(*v)[0], 1),
                "z": round(latlon_to_xz(*v)[1], 1),
                "h": round(sample_h(*latlon_to_xz(*v)), 2),
            }
            for k, v in POIS_LATLON.items()
        },
        "landmarks": {
            "spitbank_fort": {"x": round(sb_x, 1), "z": round(sb_z, 1), "seabed_h": round(sample_h(sb_x, sb_z), 2)},
            "nomansland_fort": {"x": round(nml_x, 1), "z": round(nml_z, 1), "seabed_h": round(sample_h(nml_x, nml_z), 2)},
            "horse_sand_fort": {"x": round(hsf_x, 1), "z": round(hsf_z, 1), "seabed_h": round(sample_h(hsf_x, hsf_z), 2)},
            "cowes_rys": {"x": round(rys_land[0], 1), "z": round(rys_land[1], 1), "h": round(rys_land[2], 2)},
            "spinnaker_tower": {"x": round(spinn_land[0], 1), "z": round(spinn_land[1], 1), "h": round(spinn_land[2], 2)},
            "southsea_castle": {"x": round(ssc_land[0], 1), "z": round(ssc_land[1], 1), "h": round(ssc_land[2], 2)},
            "ryde_pier": {"x": round(ryde_x, 1), "z": round(ryde_z, 1), "h": round(sample_h(ryde_x, ryde_z), 2), "shore_x": round(ryde_shore[0], 1), "shore_z": round(ryde_shore[1], 1)},
        },
        "starts": {
            "solent-arena": {"x": round(start_arena[0], 1), "z": round(start_arena[1], 1), "h": round(start_arena[2], 2)},
            "spithead-forts": {"x": round(start_spithead[0], 1), "z": round(start_spithead[1], 1), "h": round(start_spithead[2], 2)},
            "cowes-rys": {"x": round(start_cowes[0], 1), "z": round(start_cowes[1], 1), "h": round(start_cowes[2], 2)},
            "osborne-bay": {"x": round(start_osborne[0], 1), "z": round(start_osborne[1], 1), "h": round(start_osborne[2], 2)},
        },
    }
    OUT_ANCHORS.write_text(json.dumps(anchors, indent=2))
    print("Solent anchors summary:")
    for name, val in anchors["starts"].items():
        print(f"  start {name:16s}: ({val['x']:8.1f}, {val['z']:8.1f}) depth={val['h']:+.2f} m")
    for name, val in anchors["landmarks"].items():
        print(f"  landmark {name:16s}: ({val['x']:8.1f}, {val['z']:8.1f})")

    # Build visual QA preview (1024x1024)
    prev = np.zeros((1024, 1024, 3), dtype=np.uint8)
    ds = heights[::2, ::2]
    is_l = ds > 0.0
    prev[is_l, 0] = np.clip(68 + ds[is_l] * 0.55, 0, 220).astype(np.uint8)
    prev[is_l, 1] = np.clip(102 + ds[is_l] * 0.45, 0, 220).astype(np.uint8)
    prev[is_l, 2] = np.clip(60 + ds[is_l] * 0.30, 0, 180).astype(np.uint8)
    prev[~is_l, 0] = np.clip(38 + ds[~is_l] * 0.5, 8, 60).astype(np.uint8)
    prev[~is_l, 1] = np.clip(95 + ds[~is_l] * 1.1, 24, 128).astype(np.uint8)
    prev[~is_l, 2] = np.clip(124 + ds[~is_l] * 1.1, 44, 160).astype(np.uint8)

    img = Image.fromarray(prev, mode="RGB")
    draw = ImageDraw.Draw(img)
    for k, v in anchors["pois"].items():
        px_i = ((v["x"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        pz_i = ((v["z"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        draw.ellipse((px_i - 5, pz_i - 5, px_i + 5, pz_i + 5), fill=(255, 220, 90), outline=(0, 0, 0))
        draw.text((px_i + 7, pz_i - 6), k, fill=(255, 255, 255))
    img.save(OUT_PREVIEW)
    print(f"Saved QA preview {OUT_PREVIEW}")


if __name__ == "__main__":
    main()
