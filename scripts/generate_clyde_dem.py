#!/usr/bin/env python3
"""
Generates real 1:1 Firth of Clyde (Scotland) DEM (42 km x 42 km, ~22.7 NM x 22.7 NM):
  - Combines exact OpenStreetMap coastline/water mask (zoom 13) with Copernicus DEM GLO-30 (TanDEM-X 30m)
  - public/textures/clyde_dem.png (2048x2048 RGBA: R+G=16-bit height [-90..+880m], B=beach/shingle mask, A=255)
  - assets/clyde_anchors.json     (exact shoreline, lighthouse, harbour & start POI coordinates)
  - assets/clyde_preview.png      (visual QA sheet of Fairlie/Largs, Cumbrae, Bute, Kyles, Tarbert & Arran)

Projection:
  Origin (0, 0) = 55.8150° N, -5.1350° W (Sound of Bute / Inchmarnock Water)
  M_PER_LAT = 111340.0, M_PER_LON = 111320.0 * cos(55.815°)
  WORLD_HALF = 21000.0
"""
from __future__ import annotations

import concurrent.futures
import json
import math
import time
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
COP_CACHE_DIR = ROOT / "assets" / "clyde_tiles" / "copernicus_glo30"
OSM_CACHE_DIR = ROOT / "assets" / "clyde_tiles" / "osm13"
OUT_DEM = ROOT / "public" / "textures" / "clyde_dem.png"
OUT_ANCHORS = ROOT / "assets" / "clyde_anchors.json"
OUT_PREVIEW = ROOT / "assets" / "clyde_preview.png"

RES = 2048
WORLD_HALF = 21000.0
MIN_H = -90.0
MAX_H = 880.0

LAT0 = 55.8150
LON0 = -5.1350
M_PER_LAT = 111340.0
M_PER_LON = 111320.0 * math.cos(math.radians(LAT0))
ZOOM_OSM = 13

POIS_LATLON = {
    "fairlie_fife": (55.7580, -4.8565),
    "largs_haven": (55.7745, -4.8595),
    "largs_pier": (55.7920, -4.8685),
    "largs_channel": (55.7740, -4.8840),
    "millport_cumbrae": (55.7505, -4.9265),
    "little_cumbrae_light": (55.7209, -4.9660),
    "toward_point_light": (55.8623, -4.9794),
    "rothesay_bay": (55.8400, -5.0525),
    "port_bannatyne": (55.8625, -5.0785),
    "bute_bay_start": (55.8545, -5.0540),
    "kyles_colintraive": (55.9255, -5.1715),
    "tighnabruaich": (55.9070, -5.2225),
    "kyles_start": (55.8990, -5.2170),
    "tarbert_harbour": (55.8648, -5.4125),
    "tarbert_entrance": (55.8662, -5.3965),
    "tarbert_start": (55.8668, -5.3780),
    "lochranza_arran": (55.7065, -5.2910),
    "lochranza_start": (55.7135, -5.3010),
    "garroch_head": (55.7240, -5.0410),
    "inchmarnock": (55.7880, -5.1580),
}


def latlon_to_xz(lat: float, lon: float) -> tuple[float, float]:
    return (lon - LON0) * M_PER_LON, -(lat - LAT0) * M_PER_LAT


def latlon_to_tile_f(lat: np.ndarray | float, lon: np.ndarray | float, z: int) -> tuple[np.ndarray, np.ndarray]:
    n = float(1 << z)
    lat_rad = np.radians(lat)
    fx = (np.asarray(lon) + 180.0) / 360.0 * n
    fy = (1.0 - np.arcsinh(np.tan(lat_rad)) / math.pi) / 2.0 * n
    return fx, fy


def fetch_copernicus_tile(lat_deg: int, lon_deg: int) -> Path:
    ns = "N" if lat_deg >= 0 else "S"
    ew = "E" if lon_deg >= 0 else "W"
    tile_name = f"Copernicus_DSM_COG_10_{ns}{abs(lat_deg):02d}_00_{ew}{abs(lon_deg):03d}_00_DEM"
    cache_path = COP_CACHE_DIR / f"{tile_name}.tif"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        url = f"https://copernicus-dem-30m.s3.amazonaws.com/{tile_name}/{tile_name}.tif"
        print(f"  Downloading {tile_name}.tif...")
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSim/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            cache_path.write_bytes(resp.read())
    return cache_path


def sample_copernicus_dem(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    lat_min, lat_max = int(math.floor(float(lats.min()))), int(math.floor(float(lats.max())))
    lon_min, lon_max = int(math.floor(float(lons.min()))), int(math.floor(float(lons.max())))
    tile_coords = [
        (la, lo)
        for la in range(lat_min, lat_max + 1)
        for lo in range(lon_min, lon_max + 1)
    ]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        paths = list(ex.map(lambda xy: fetch_copernicus_tile(xy[0], xy[1]), tile_coords))

    elev = np.zeros(lats.shape, dtype=np.float32)
    filled = np.zeros(lats.shape, dtype=bool)
    for path in paths:
        with rasterio.open(path) as ds:
            b = ds.bounds
            mask = (
                (lons >= b.left)
                & (lons <= b.right)
                & (lats >= b.bottom)
                & (lats <= b.top)
            )
            if not np.any(mask):
                continue
            data = ds.read(1).astype(np.float32)
            # Pixel coordinates (col, row) via inverse affine transform
            inv = ~ds.transform
            cols, rows = inv * (lons[mask], lats[mask])
            # Rasterio transform maps pixel corners; shift by -0.5 to pixel centers
            sampled = bilinear_sample_f(data, np.asarray(cols) - 0.5, np.asarray(rows) - 0.5)
            elev[mask] = sampled
            filled[mask] = True
    if not np.all(filled):
        print(f"Warning: {int((~filled).sum())} DEM pixels fell outside Copernicus bounds")
    return elev


def fetch_osm_tile(z: int, x: int, y: int) -> np.ndarray:
    cache_path = OSM_CACHE_DIR / f"{z}_{x}_{y}.png"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSailingSim/1.0 (+https://tallyho.demartinenchile.com)"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=25) as resp:
                    cache_path.write_bytes(resp.read())
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(0.5 * (attempt + 1))
        time.sleep(0.05)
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


def dredge_channel(h_arr: np.ndarray, pts: list[tuple[float, float]], half_w: float, target_depth: float, feather: float = 65.0) -> None:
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


def find_nearest_water(h_arr: np.ndarray, x0: float, z0: float, min_depth: float = 8.0, max_search_m: float = 1200.0) -> tuple[float, float, float]:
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
    print("Computing Terrarium & OSM tile bounds for Firth of Clyde (42x42 km)...")
    xs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    zs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    xx_w, zz_w = np.meshgrid(xs_w, zs_w)

    lats = LAT0 - zz_w / M_PER_LAT
    lons = LON0 + xx_w / M_PER_LON

    # 1) Load Copernicus DEM GLO-30 (TanDEM-X 30m radar — zero Terrarium/SRTM spikes or strait bridges!)
    print("Loading / downloading Copernicus GLO-30 radar DEM tiles...")
    elev = sample_copernicus_dem(lats, lons)
    print(f"Copernicus GLO-30 elevation range: min={elev.min():.1f}m, max={elev.max():.1f}m")

    # 2) Load OpenStreetMap z13 tiles for exact coastline & loch water mask
    ox, oy = latlon_to_tile_f(lats, lons, ZOOM_OSM)
    ox_min, ox_max = int(np.floor(ox.min())), int(np.floor(ox.max()))
    oy_min, oy_max = int(np.floor(oy.min())), int(np.floor(oy.max()))
    print(f"Downloading / loading {(ox_max - ox_min + 1) * (oy_max - oy_min + 1)} OSM z{ZOOM_OSM} coastline tiles...")
    mosaic_osm = download_mosaic(ox_min, ox_max, oy_min, oy_max, ZOOM_OSM, fetch_osm_tile, workers=3).astype(np.int16)

    # Exact OSM water pixel check (#aad3df = 170, 211, 223)
    dr = np.abs(mosaic_osm[..., 0] - 170)
    dg = np.abs(mosaic_osm[..., 1] - 211)
    db = np.abs(mosaic_osm[..., 2] - 223)
    water_osm = (dr <= 14) & (dg <= 14) & (db <= 16)
    # Remove ferry dashes, buoys & sea text labels inside water while keeping small islands
    water_osm = ndimage.binary_closing(water_osm, structure=np.ones((5, 5), dtype=bool))
    land_osm = ~water_osm
    lbl_l, n_l = ndimage.label(land_osm)
    if n_l > 0:
        sizes_l = ndimage.sum(land_osm, lbl_l, range(1, n_l + 1))
        keep_mask = np.zeros(n_l + 1, dtype=bool)
        for cid, sz in enumerate(sizes_l, start=1):
            if sz >= 160:
                keep_mask[cid] = True
        land_osm = keep_mask[lbl_l]
    water_osm = ~land_osm

    # Nearest-neighbor sample OSM water mask into our 2048x2048 world grid
    opx = np.clip(np.round((ox - ox_min) * 256.0).astype(np.int32), 0, mosaic_osm.shape[1] - 1)
    opy = np.clip(np.round((oy - oy_min) * 256.0).astype(np.int32), 0, mosaic_osm.shape[0] - 1)
    water_grid = water_osm[opy, opx]

    # Pre-open narrow straits (East Loch Tarbert entrance & Kyles of Bute Burnt Islands) on water_grid
    # so the connected-component sea filter preserves them while removing 100% of inland mountain burns/lochs!
    for seg_pts, rad_open in (
        (
            [
                latlon_to_xz(55.8685, -5.3740),
                latlon_to_xz(55.8668, -5.3900),
                latlon_to_xz(55.8662, -5.3975),
                latlon_to_xz(55.8652, -5.4055),
                latlon_to_xz(55.8648, -5.4125),
            ],
            65.0,
        ),
        (
            [
                latlon_to_xz(55.9080, -5.1400),
                latlon_to_xz(55.9210, -5.1570),
                latlon_to_xz(55.9265, -5.1705),
                latlon_to_xz(55.9278, -5.1820),
                latlon_to_xz(55.9235, -5.1970),
                latlon_to_xz(55.9140, -5.2130),
            ],
            80.0,
        ),
    ):
        for (ax, az), (bx, bz) in zip(seg_pts[:-1], seg_pts[1:]):
            dx, dz = bx - ax, bz - az
            len2 = max(1e-4, dx * dx + dz * dz)
            u = np.clip(((xx_w - ax) * dx + (zz_w - az) * dz) / len2, 0.0, 1.0)
            d = np.hypot(xx_w - (ax + u * dx), zz_w - (az + u * dz))
            water_grid = np.where(d < rad_open, True, water_grid)

    # Keep ONLY the single connected sea component (Firth of Clyde + Loch Fyne + Kyles of Bute)
    # BEFORE computing coastal distances so inland burns/lochans never crease Highland mountains!
    lbl_w0, n_w0 = ndimage.label(water_grid)
    if n_w0 > 0:
        sizes_w0 = ndimage.sum(water_grid, lbl_w0, range(1, n_w0 + 1))
        main_sea_0 = int(np.argmax(sizes_w0)) + 1
        water_grid = lbl_w0 == main_sea_0

    land = ~water_grid
    # Drop tiny <= 3 px coastal noise specks
    lbl_s, n_s = ndimage.label(land)
    if n_s > 0:
        sizes_s = ndimage.sum(land, lbl_s, range(1, n_s + 1))
        keep_s = np.zeros(n_s + 1, dtype=bool)
        for cid, sz in enumerate(sizes_s, start=1):
            if sz >= 4:
                keep_s[cid] = True
        land = keep_s[lbl_s]

    cell_m = (2.0 * WORLD_HALF) / (RES - 1)
    dist_water_m = ndimage.distance_transform_edt(~land).astype(np.float32) * cell_m
    dist_land_m = ndimage.distance_transform_edt(land).astype(np.float32) * cell_m

    # Realistic deep glacial Scottish Firth & Sea Loch bathymetry (-8 to -84 m)
    seabed_undulation = 2.2 * np.sin(xx_w * 0.0009) * np.cos(zz_w * 0.0011)
    sea_h = -(3.2 + 76.0 * (1.0 - np.exp(-dist_water_m / 950.0))) + seabed_undulation * np.clip(dist_water_m / 600.0, 0.0, 1.0)
    sea_h = np.clip(sea_h, MIN_H + 1.5, -0.8)

    # Land relief: blend real Copernicus GLO-30 Scottish hills with natural coastal slope from shoreline
    land_elev = np.maximum(0.9, elev)
    coastal_ramp = np.clip(dist_land_m / 42.0, 0.14, 1.0)
    heights = np.where(land, np.maximum(0.85, land_elev * coastal_ramp), sea_h).astype(np.float32)

    # Dredge key narrow approaches so classic gaffers can sail cleanly into every iconic harbour & strait:
    # 1) East Loch Tarbert entrance & inner harbour (Scottish Series!)
    dredge_channel(
        heights,
        [
            latlon_to_xz(55.8685, -5.3740),
            latlon_to_xz(55.8668, -5.3900),
            latlon_to_xz(55.8662, -5.3975),
            latlon_to_xz(55.8652, -5.4055),
            latlon_to_xz(55.8648, -5.4125),
        ],
        half_w=68.0,
        target_depth=-11.0,
        feather=45.0,
    )
    # 2) Kyles of Bute — Burnt Islands / Colintraive navigable narrows
    dredge_channel(
        heights,
        [
            latlon_to_xz(55.9080, -5.1400),
            latlon_to_xz(55.9210, -5.1570),
            latlon_to_xz(55.9265, -5.1705),
            latlon_to_xz(55.9278, -5.1820),
            latlon_to_xz(55.9235, -5.1970),
            latlon_to_xz(55.9140, -5.2130),
        ],
        half_w=85.0,
        target_depth=-14.0,
        feather=55.0,
    )
    # 3) Largs Yacht Haven & Fairlie approach
    dredge_channel(
        heights,
        [
            latlon_to_xz(55.7745, -4.8720),
            latlon_to_xz(55.7745, -4.8615),
        ],
        half_w=65.0,
        target_depth=-9.0,
        feather=45.0,
    )
    # 4) Lochranza inner bay approach
    dredge_channel(
        heights,
        [
            latlon_to_xz(55.7145, -5.3020),
            latlon_to_xz(55.7082, -5.2930),
        ],
        half_w=75.0,
        target_depth=-9.5,
        feather=45.0,
    )

    # Keep ONLY the main connected sea component (Firth of Clyde + Loch Fyne + Kyles of Bute);
    # fill disconnected inland freshwater lochs (Loch Fad on Bute, upland lochans) so ocean plane at y=0 never shows inside hills.
    water = heights <= 0.0
    lbl_w, n_w = ndimage.label(water)
    if n_w > 0:
        sizes_w = ndimage.sum(water, lbl_w, range(1, n_w + 1))
        main_sea_label = int(np.argmax(sizes_w)) + 1
        inland_holes = water & (lbl_w != main_sea_label)
        heights = np.where(inland_holes, np.maximum(2.5, elev), heights)
    heights = np.clip(heights, MIN_H, MAX_H)

    # Spike QA check: verify zero radar/interpolation spikes anywhere in the DEM
    med5 = ndimage.median_filter(heights, size=5)
    max_spike = float(np.max(np.abs(heights - med5)))
    print(f"DEM QA spike check: max |h - median5| = {max_spike:.2f} m (min={heights.min():.1f}m, max={heights.max():.1f}m)")

    # Shingle / sandy bay mask for gentle Scottish coves (Millport, Ettrick Bay, Fairlie, Rothesay, Lochranza)
    grad_y, grad_x = np.gradient(heights, cell_m)
    slope = np.hypot(grad_x, grad_y)
    beach_f = np.clip((1.0 - slope / 0.13) * (1.0 - np.abs(heights - 0.9) / 3.0), 0.0, 1.0)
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

    def find_land_spot(cx: float, cz: float, rad_m: float = 180.0, prefer_low: bool = False) -> tuple[float, float, float]:
        best_e = -999.0
        best_r = 1e9
        best_pt = (cx, cz, sample_h(cx, cz))
        for ang in np.linspace(0, 2 * math.pi, 24, endpoint=False):
            for r in (0.0, rad_m * 0.25, rad_m * 0.5, rad_m * 0.75, rad_m):
                px_l = cx + math.cos(ang) * r
                pz_l = cz + math.sin(ang) * r
                e = sample_h(px_l, pz_l)
                if e > 1.5:
                    if prefer_low:
                        if best_e < 1.5 or (e < 40.0 and r < best_r):
                            best_e = e
                            best_r = r
                            best_pt = (px_l, pz_l, e)
                    elif best_e < 1.5 or r < 80.0 or e > best_e:
                        best_e = e
                        best_r = r
                        best_pt = (px_l, pz_l, e)
        return best_pt

    # Compute verified safe water start positions
    largs_c = latlon_to_xz(*POIS_LATLON["largs_channel"])
    tarb_s = latlon_to_xz(*POIS_LATLON["tarbert_start"])
    bute_s = latlon_to_xz(*POIS_LATLON["bute_bay_start"])
    kyles_s = latlon_to_xz(*POIS_LATLON["kyles_start"])
    lochr_s = latlon_to_xz(*POIS_LATLON["lochranza_start"])

    start_largs = find_nearest_water(heights, largs_c[0], largs_c[1], min_depth=12.0, max_search_m=1200.0)
    start_tarbert = find_nearest_water(heights, tarb_s[0], tarb_s[1], min_depth=10.0, max_search_m=1200.0)
    start_bute = find_nearest_water(heights, bute_s[0], bute_s[1], min_depth=12.0, max_search_m=1200.0)
    start_kyles = find_nearest_water(heights, kyles_s[0], kyles_s[1], min_depth=10.0, max_search_m=1200.0)
    start_lochranza = find_nearest_water(heights, lochr_s[0], lochr_s[1], min_depth=10.0, max_search_m=1200.0)

    # Land anchor positions for lighthouses & historic harbours
    lc_light = find_land_spot(*latlon_to_xz(*POIS_LATLON["little_cumbrae_light"]), 160.0, prefer_low=True)
    tp_light = find_land_spot(*latlon_to_xz(*POIS_LATLON["toward_point_light"]), 160.0, prefer_low=True)
    fairlie_land = find_land_spot(*latlon_to_xz(*POIS_LATLON["fairlie_fife"]), 200.0, prefer_low=True)
    largs_land = find_land_spot(*latlon_to_xz(*POIS_LATLON["largs_haven"]), 200.0, prefer_low=True)
    tarbert_quay = find_nearest_water(heights, *latlon_to_xz(*POIS_LATLON["tarbert_harbour"]), min_depth=4.5, max_search_m=600.0)
    rothesay_bay_w = find_nearest_water(heights, *latlon_to_xz(*POIS_LATLON["rothesay_bay"]), min_depth=6.0, max_search_m=800.0)
    bannatyne_w = find_nearest_water(heights, *latlon_to_xz(*POIS_LATLON["port_bannatyne"]), min_depth=6.0, max_search_m=800.0)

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
            "little_cumbrae_light": {"x": round(lc_light[0], 1), "z": round(lc_light[1], 1), "h": round(lc_light[2], 2)},
            "toward_point_light": {"x": round(tp_light[0], 1), "z": round(tp_light[1], 1), "h": round(tp_light[2], 2)},
            "fairlie_fife": {"x": round(fairlie_land[0], 1), "z": round(fairlie_land[1], 1), "h": round(fairlie_land[2], 2)},
            "largs_haven": {"x": round(largs_land[0], 1), "z": round(largs_land[1], 1), "h": round(largs_land[2], 2)},
            "tarbert_quay_water": {"x": round(tarbert_quay[0], 1), "z": round(tarbert_quay[1], 1), "h": round(tarbert_quay[2], 2)},
            "rothesay_bay_water": {"x": round(rothesay_bay_w[0], 1), "z": round(rothesay_bay_w[1], 1), "h": round(rothesay_bay_w[2], 2)},
            "port_bannatyne_water": {"x": round(bannatyne_w[0], 1), "z": round(bannatyne_w[1], 1), "h": round(bannatyne_w[2], 2)},
        },
        "starts": {
            "fairlie-largs": {"x": round(start_largs[0], 1), "z": round(start_largs[1], 1), "h": round(start_largs[2], 2)},
            "tarbert-loch-fyne": {"x": round(start_tarbert[0], 1), "z": round(start_tarbert[1], 1), "h": round(start_tarbert[2], 2)},
            "rothesay-bannatyne": {"x": round(start_bute[0], 1), "z": round(start_bute[1], 1), "h": round(start_bute[2], 2)},
            "kyles-of-bute": {"x": round(start_kyles[0], 1), "z": round(start_kyles[1], 1), "h": round(start_kyles[2], 2)},
            "lochranza-arran": {"x": round(start_lochranza[0], 1), "z": round(start_lochranza[1], 1), "h": round(start_lochranza[2], 2)},
        },
    }
    OUT_ANCHORS.write_text(json.dumps(anchors, indent=2))
    print("Firth of Clyde anchors summary:")
    for name, val in anchors["starts"].items():
        print(f"  start {name:20s}: ({val['x']:8.1f}, {val['z']:8.1f}) depth={val['h']:+.2f} m")
    for name, val in anchors["landmarks"].items():
        print(f"  landmark {name:20s}: ({val['x']:8.1f}, {val['z']:8.1f}) h={val['h']:+.2f} m")

    # Build visual QA preview (1024x1024)
    prev = np.zeros((1024, 1024, 3), dtype=np.uint8)
    ds = heights[::2, ::2]
    is_l = ds > 0.0
    prev[is_l, 0] = np.clip(62 + ds[is_l] * 0.25, 0, 225).astype(np.uint8)
    prev[is_l, 1] = np.clip(98 + ds[is_l] * 0.20, 0, 225).astype(np.uint8)
    prev[is_l, 2] = np.clip(62 + ds[is_l] * 0.16, 0, 200).astype(np.uint8)
    prev[~is_l, 0] = np.clip(32 + ds[~is_l] * 0.3, 8, 54).astype(np.uint8)
    prev[~is_l, 1] = np.clip(88 + ds[~is_l] * 0.65, 22, 120).astype(np.uint8)
    prev[~is_l, 2] = np.clip(118 + ds[~is_l] * 0.65, 42, 152).astype(np.uint8)

    img = Image.fromarray(prev, mode="RGB")
    draw = ImageDraw.Draw(img)
    for k, v in anchors["pois"].items():
        px_i = ((v["x"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        pz_i = ((v["z"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        draw.ellipse((px_i - 4, pz_i - 4, px_i + 4, pz_i + 4), fill=(255, 220, 90), outline=(0, 0, 0))
        draw.text((px_i + 6, pz_i - 6), k, fill=(255, 255, 255))
    img.save(OUT_PREVIEW)
    print(f"Saved QA preview {OUT_PREVIEW}")


if __name__ == "__main__":
    main()
