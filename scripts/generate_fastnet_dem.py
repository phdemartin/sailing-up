#!/usr/bin/env python3
"""
Generates real 1:1 SW Ireland & Fastnet Rock DEM (38 km x 38 km, ~20.5 NM x 20.5 NM):
  - public/textures/fastnet_dem.png (2048x2048 RGBA: R+G=16-bit height [-70..+440m], B=beach mask, A=255)
  - assets/fastnet_anchors.json     (exact shoreline, pier, berth & POI coordinates for Blender + TS)
  - assets/fastnet_preview.png      (visual QA sheet of full SW Ireland + zoomed anchorages)

Projection:
  Origin (0, 0) = 51.4400° N, -9.6000° W
  M_PER_LAT = 111258.0, M_PER_LON = 111320.0 * cos(51.44°)
  WORLD_HALF = 19000.0
"""
from __future__ import annotations

import concurrent.futures
import json
import math
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "assets" / "fastnet_tiles" / "terrarium"
OUT_DEM = ROOT / "public" / "textures" / "fastnet_dem.png"
OUT_ANCHORS = ROOT / "assets" / "fastnet_anchors.json"
OUT_PREVIEW = ROOT / "assets" / "fastnet_preview.png"

RES = 2048
WORLD_HALF = 19000.0
MIN_H = -70.0
MAX_H = 440.0

LAT0 = 51.4400
LON0 = -9.6000
M_PER_LAT = 111258.0
M_PER_LON = 111320.0 * math.cos(math.radians(LAT0))
ZOOM = 12

# Geographic landmarks (lat, lon)
POIS_LATLON = {
    "fastnet_rock": (51.3891, -9.6031),
    "cape_clear_north": (51.4452, -9.4968),
    "cape_clear_south": (51.4285, -9.5030),
    "mizen_head": (51.4508, -9.8195),
    "brow_head": (51.4448, -9.7660),
    "crookhaven": (51.4712, -9.7195),
    "calf_islands": (51.4660, -9.5080),
    "sherkin_island": (51.4700, -9.4200),
    "baltimore_beacon": (51.4730, -9.3878),
    "baltimore_harbour": (51.4832, -9.3738),
    "schull": (51.5240, -9.5440),
}


def latlon_to_xz(lat: float, lon: float) -> tuple[float, float]:
    return (lon - LON0) * M_PER_LON, -(lat - LAT0) * M_PER_LAT


def latlon_to_tile_f(lat: np.ndarray | float, lon: np.ndarray | float, z: int) -> tuple[np.ndarray, np.ndarray]:
    n = float(1 << z)
    lat_rad = np.radians(lat)
    fx = (np.asarray(lon) + 180.0) / 360.0 * n
    fy = (1.0 - np.arcsinh(np.tan(lat_rad)) / math.pi) / 2.0 * n
    return fx, fy


def fetch_tile(z: int, x: int, y: int) -> np.ndarray:
    cache_path = CACHE_DIR / f"{z}_{x}_{y}.png"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSim/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            cache_path.write_bytes(resp.read())
    return np.asarray(Image.open(cache_path).convert("RGB"), dtype=np.uint8)


def download_terrarium_mosaic(tx_min: int, tx_max: int, ty_min: int, ty_max: int) -> np.ndarray:
    cols = tx_max - tx_min + 1
    rows = ty_max - ty_min + 1
    mosaic = np.zeros((rows * 256, cols * 256, 3), dtype=np.uint8)
    jobs = [(x, y) for y in range(ty_min, ty_max + 1) for x in range(tx_min, tx_max + 1)]

    def worker(xy: tuple[int, int]) -> tuple[int, int, np.ndarray]:
        return xy[0], xy[1], fetch_tile(ZOOM, xy[0], xy[1])

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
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


def dredge_circle(h_arr: np.ndarray, cx: float, cz: float, radius: float, target_depth: float, feather: float = 55.0) -> None:
    cell_m = (2.0 * WORLD_HALF) / (RES - 1)
    r_tot = radius + feather
    gx0 = max(0, int(((cx - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gx1 = min(RES - 1, int(((cx + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)
    gz0 = max(0, int(((cz - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gz1 = min(RES - 1, int(((cz + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)

    xs = (np.arange(gx0, gx1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    zs = (np.arange(gz0, gz1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    xx, zz = np.meshgrid(xs, zs)
    d = np.hypot(xx - cx, zz - cz)
    t = np.clip((r_tot - d) / max(1.0, feather), 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    sub = h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1]
    h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1] = np.minimum(sub, sub * (1.0 - t) + target_depth * t)


def dredge_channel(h_arr: np.ndarray, pts: list[tuple[float, float]], half_w: float, target_depth: float, feather: float = 45.0) -> None:
    """Carves a smooth navigable channel along a polyline so narrow harbours connect to open sea."""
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


def find_nearest_water(h_arr: np.ndarray, x0: float, z0: float, min_depth: float = 6.5, max_search_m: float = 420.0) -> tuple[float, float, float]:
    """Scans outward from (x0, z0) for a nearby safe water cell of depth >= min_depth."""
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
    print("Computing Terrarium tile bounds for SW Ireland & Fastnet (38x38 km)...")
    xs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    zs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    xx_w, zz_w = np.meshgrid(xs_w, zs_w)

    lats = LAT0 - zz_w / M_PER_LAT
    lons = LON0 + xx_w / M_PER_LON
    fx, fy = latlon_to_tile_f(lats, lons, ZOOM)

    tx_min, tx_max = int(np.floor(fx.min())), int(np.floor(fx.max()))
    ty_min, ty_max = int(np.floor(fy.min())), int(np.floor(fy.max()))
    print(f"Downloading / loading {(tx_max - tx_min + 1) * (ty_max - ty_min + 1)} Terrarium tiles...")

    mosaic = download_terrarium_mosaic(tx_min, tx_max, ty_min, ty_max).astype(np.float32)
    elev_tile = (mosaic[..., 0] * 256.0 + mosaic[..., 1] + mosaic[..., 2] / 256.0) - 32768.0

    px = (fx - tx_min) * 256.0
    py = (fy - ty_min) * 256.0
    elev = bilinear_sample_f(elev_tile, px, py).astype(np.float32)

    # Clear coarse Terrarium pinnacle at Fastnet Rock so our high-res Blender rock + reef shelf stands cleanly
    fn_x, fn_z = latlon_to_xz(*POIS_LATLON["fastnet_rock"])
    cell_m = (2.0 * WORLD_HALF) / (RES - 1)
    d_fastnet = np.hypot(xx_w - fn_x, zz_w - fn_z).astype(np.float32)
    elev = np.where(d_fastnet < 220.0, np.minimum(elev, -12.0), elev)

    # Smooth land/water boundary slightly & filter tiny <4px noise islets in open water
    land = elev > 0.70
    lbl, n_comp = ndimage.label(land)
    if n_comp > 0:
        sizes = ndimage.sum(land, lbl, range(1, n_comp + 1))
        for cid, sz in enumerate(sizes, start=1):
            if sz < 4:
                land[lbl == cid] = False

    # Bathymetry: realistic shelving Celtic Sea / Atlantic depth outside land
    dist_water_m = ndimage.distance_transform_edt(~land).astype(np.float32) * cell_m
    dist_land_m = ndimage.distance_transform_edt(land).astype(np.float32) * cell_m

    seabed_undulation = 1.4 * np.sin(xx_w * 0.0018) * np.cos(zz_w * 0.0021)
    sea_h = -(2.2 + 56.0 * (1.0 - np.exp(-dist_water_m / 920.0))) + seabed_undulation * np.clip(dist_water_m / 500.0, 0.0, 1.0)
    sea_h = np.clip(sea_h, MIN_H + 1.0, -0.4)

    # Fastnet Rock underwater rocky shelf (-9 m under pinnacle tapering smoothly to seabed)
    shelf_t = np.exp(-((d_fastnet / 160.0) ** 2))
    sea_h = sea_h * (1.0 - shelf_t) + (-9.5) * shelf_t

    # Land relief: blend Terrarium elevation with crisp coastal transition
    land_h = np.maximum(0.65, elev)
    coastal_ramp = np.clip(dist_land_m / 42.0, 0.25, 1.0)
    land_h = np.where(land, np.maximum(0.75, land_h * coastal_ramp), sea_h)
    heights = land_h.astype(np.float32)

    # Carve true Admiralty harbour channels before ocean flood-fill so Cape Clear N/S,
    # Crookhaven and Baltimore Sound connect cleanly to the open sea despite 30m DEM quantization
    ccn_pt = (7060.0, -610.0)
    dredge_channel(heights, [ccn_pt, (6940.0, -960.0), (6560.0, -1350.0), (5950.0, -1700.0)], 72.0, -9.0, feather=48.0)
    dredge_channel(heights, [(6730.0, 1320.0), (6920.0, 1620.0), (7260.0, 2050.0)], 85.0, -10.0, feather=55.0)
    dredge_channel(heights, [(-8220.0, -3420.0), (-7720.0, -3380.0), (-7150.0, -3280.0)], 85.0, -9.5, feather=50.0)
    dredge_channel(heights, [(15620.0, -4720.0), (15150.0, -4450.0), (14620.0, -4020.0), (14540.0, -3420.0)], 95.0, -9.5, feather=55.0)

    # Remove isolated inland mountain hollows (<= 0m not connected to outer Atlantic ocean)
    water = heights <= 0.0
    lbl_w, _ = ndimage.label(water)
    ocean_labels = set(np.unique(lbl_w[-1, :])) - {0}
    inland_holes = water & (~np.isin(lbl_w, list(ocean_labels)))
    heights = np.where(inland_holes, np.maximum(1.8, heights + 12.0), heights)

    # Clamp heights to DEM range
    heights = np.clip(heights, MIN_H, MAX_H)

    # Compute slope & sandy beach mask for sheltered low coves (e.g. Barleycove / Sherkin / Cape Clear)
    grad_y, grad_x = np.gradient(heights, cell_m)
    slope = np.hypot(grad_x, grad_y)
    # Exposure proxy: beaches form mainly where slope is low near waterline
    beach_f = np.clip((1.0 - slope / 0.16) * (1.0 - np.abs(heights - 1.2) / 3.8), 0.0, 1.0)
    # Exclude exposed Fastnet reef from sandy beaches
    beach_f *= np.clip((d_fastnet - 350.0) / 250.0, 0.0, 1.0)
    beach_u8 = np.clip(np.round(beach_f * 255.0), 0, 255).astype(np.uint8)

    # Encode 16-bit heights with OPAQUE alpha A=255
    norm_h = np.clip((heights - MIN_H) / (MAX_H - MIN_H), 0.0, 1.0)
    raw16 = np.round(norm_h * 65535.0).astype(np.uint16)
    rgba = np.zeros((RES, RES, 4), dtype=np.uint8)
    rgba[..., 0] = ((raw16 >> 8) & 0xFF).astype(np.uint8)
    rgba[..., 1] = (raw16 & 0xFF).astype(np.uint8)
    rgba[..., 2] = beach_u8
    rgba[..., 3] = 255  # CRITICAL: keep opaque so HTML5 Canvas premultiplied alpha never zeroes R,G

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

    # Find guaranteed safe deep-water start spots for each harbour / approach
    cc_s_x, cc_s_z = latlon_to_xz(*POIS_LATLON["cape_clear_south"])
    crk_x, crk_z = latlon_to_xz(*POIS_LATLON["crookhaven"])
    blt_b_x, blt_b_z = latlon_to_xz(*POIS_LATLON["baltimore_beacon"])
    miz_x, miz_z = latlon_to_xz(*POIS_LATLON["mizen_head"])

    # 1) Fastnet Approach (~1.3 NM = 2400 m SE of Fastnet Rock, heading NW 318 deg = -0.73 rad)
    app_x, app_z = fn_x + 1650.0, fn_z + 1750.0
    # 2) Cape Clear North Harbour moored spot (facing NNW toward harbour exit)
    ccn_berth_x, ccn_berth_z = ccn_pt[0], ccn_pt[1]
    # 3) Cape Clear South Harbour anchorage
    ccs_anch_x, ccs_anch_z, _ = find_nearest_water(heights, cc_s_x, cc_s_z + 30.0, min_depth=7.0, max_search_m=400.0)
    # 4) Crookhaven Bay anchorage
    crk_anch_x, crk_anch_z, _ = find_nearest_water(heights, -8210.0, -3420.0, min_depth=7.0, max_search_m=420.0)
    # 5) Baltimore Sound underway spot
    blt_anch_x, blt_anch_z, _ = find_nearest_water(heights, 14560.0, -3520.0, min_depth=8.0, max_search_m=500.0)

    # Find highest land spot near Baltimore Beacon headland, Mizen Head signal station, and Crookhaven headland for landmark grounding
    def find_land_crest(cx: float, cz: float, rad_m: float = 240.0) -> tuple[float, float, float]:
        best_e = -999.0
        best_pt = (cx, cz, sample_h(cx, cz))
        for ang in np.linspace(0, 2 * math.pi, 24, endpoint=False):
            for r in (0.0, rad_m * 0.35, rad_m * 0.7, rad_m):
                px_l = cx + math.cos(ang) * r
                pz_l = cz + math.sin(ang) * r
                e = sample_h(px_l, pz_l)
                if e > best_e:
                    best_e = e
                    best_pt = (px_l, pz_l, e)
        return best_pt

    blt_beacon_pt = find_land_crest(blt_b_x, blt_b_z, 180.0)
    mizen_pt = find_land_crest(miz_x + 120.0, miz_z, 220.0)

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
        "pois": {k: {"x": round(latlon_to_xz(*v)[0], 1), "z": round(latlon_to_xz(*v)[1], 1), "h": round(sample_h(*latlon_to_xz(*v)), 2)} for k, v in POIS_LATLON.items()},
        "landmarks": {
            "fastnet_rock": {"x": round(fn_x, 1), "z": round(fn_z, 1), "seabed_h": round(sample_h(fn_x, fn_z), 2)},
            "cape_clear_north_harbour": {"x": round(ccn_berth_x, 1), "z": round(ccn_berth_z, 1), "water_h": round(sample_h(ccn_berth_x, ccn_berth_z), 2)},
            "baltimore_beacon": {"x": round(blt_beacon_pt[0], 1), "z": round(blt_beacon_pt[1], 1), "h": round(blt_beacon_pt[2], 2)},
            "mizen_head": {"x": round(mizen_pt[0], 1), "z": round(mizen_pt[1], 1), "h": round(mizen_pt[2], 2)},
            "crookhaven_pier": {"x": round(crk_anch_x, 1), "z": round(crk_anch_z, 1), "water_h": round(sample_h(crk_anch_x, crk_anch_z), 2)},
        },
        "starts": {
            "fastnet-approach": {"x": round(app_x, 1), "z": round(app_z, 1), "h": round(sample_h(app_x, app_z), 2)},
            "cape-clear-north": {"x": round(ccn_berth_x, 1), "z": round(ccn_berth_z, 1), "h": round(sample_h(ccn_berth_x, ccn_berth_z), 2)},
            "cape-clear-south": {"x": round(ccs_anch_x, 1), "z": round(ccs_anch_z, 1), "h": round(sample_h(ccs_anch_x, ccs_anch_z), 2)},
            "crookhaven": {"x": round(crk_anch_x, 1), "z": round(crk_anch_z, 1), "h": round(sample_h(crk_anch_x, crk_anch_z), 2)},
            "baltimore": {"x": round(blt_anch_x, 1), "z": round(blt_anch_z, 1), "h": round(sample_h(blt_anch_x, blt_anch_z), 2)},
        },
    }
    OUT_ANCHORS.write_text(json.dumps(anchors, indent=2))
    print("Anchors summary:")
    for name, val in anchors["starts"].items():
        print(f"  start {name:20s}: ({val['x']:8.1f}, {val['z']:8.1f}) depth={val['h']:+.2f} m")

    # Build visual QA preview (1024x1024)
    prev = np.zeros((1024, 1024, 3), dtype=np.uint8)
    ds = heights[::2, ::2]
    is_l = ds > 0.0
    prev[is_l, 0] = np.clip(62 + ds[is_l] * 0.45, 0, 220).astype(np.uint8)
    prev[is_l, 1] = np.clip(95 + ds[is_l] * 0.35, 0, 220).astype(np.uint8)
    prev[is_l, 2] = np.clip(58 + ds[is_l] * 0.25, 0, 180).astype(np.uint8)
    prev[~is_l, 0] = np.clip(36 + ds[~is_l] * 0.4, 8, 60).astype(np.uint8)
    prev[~is_l, 1] = np.clip(90 + ds[~is_l] * 0.9, 24, 120).astype(np.uint8)
    prev[~is_l, 2] = np.clip(118 + ds[~is_l] * 0.9, 44, 150).astype(np.uint8)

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
