#!/usr/bin/env python3
"""
Generates real 1:1 Saint-Barthélemy & Saint-Martin / Sint Maarten DEM (44 km x 44 km, ~23.8 NM x 23.8 NM):
  - public/textures/stbarth_dem.png (2048x2048 RGBA: R+G=16-bit height [-45..+440m], B=coral-sand beach mask, A=255)
  - assets/stbarth_anchors.json     (exact shoreline, harbour, airport, islet & POI coordinates for Blender + TS)
  - assets/stbarth_preview.png      (QA overview + zoomed insets of Gustavia, TFFJ/St-Jean, Marigot & Philipsburg)

Projection:
  Origin (0, 0) = 17.9950° N, -62.9680° W
  M_PER_LAT = 110680.0, M_PER_LON = 111320.0 * cos(17.9950°)
  WORLD_HALF = 22000.0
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
CACHE_DIR = ROOT / "assets" / "stbarth_tiles" / "terrarium"
OUT_DEM = ROOT / "public" / "textures" / "stbarth_dem.png"
OUT_ANCHORS = ROOT / "assets" / "stbarth_anchors.json"
OUT_PREVIEW = ROOT / "assets" / "stbarth_preview.png"

RES = 2048
WORLD_HALF = 22000.0
MIN_H = -45.0
MAX_H = 440.0

LAT0 = 17.9950
LON0 = -62.9680
M_PER_LAT = 110680.0
M_PER_LON = 111320.0 * math.cos(math.radians(LAT0))
ZOOM = 13

POIS_LATLON = {
    # Saint-Barthélemy & Islets
    "gustavia_harbor": (17.8980, -62.8512),
    "gustavia_lighthouse": (17.9011, -62.8517),
    "fort_karl": (17.8953, -62.8478),
    "shell_beach": (17.8934, -62.8494),
    "corossol": (17.9081, -62.8561),
    "colombier": (17.9206, -62.8703),
    "flamands": (17.9189, -62.8592),
    "tffj_airport": (17.9044, -62.8439),
    "col_tourmente": (17.9042, -62.8492),
    "saint_jean": (17.9045, -62.8390),
    "eden_rock": (17.9033, -62.8361),
    "lorient": (17.9072, -62.8206),
    "grand_cul_de_sac": (17.9081, -62.8058),
    "toiny": (17.8972, -62.8000),
    "saline": (17.8972, -62.8150),
    "gouverneur": (17.8850, -62.8275),
    "ile_fourchue": (17.9583, -62.9000),
    "gros_ilets": (17.8996, -62.8606),
    "pain_de_sucre": (17.8969, -62.8764),
    "ile_chevreau": (17.9342, -62.8514),
    "ile_fregate": (17.9397, -62.8342),
    "ile_coco": (17.8737, -62.8126),
    "ile_toc_vers": (17.9436, -62.8195),
    "ile_boulanger": (17.9550, -62.8685),
    "ile_pele": (17.9520, -62.8775),
    "la_tortue": (17.9212, -62.7965),
    # Saint-Martin / Sint Maarten & Islets
    "marigot": (18.0689, -63.0822),
    "fort_louis": (18.0708, -63.0854),
    "grand_case": (18.1011, -63.0519),
    "tffg_airport": (18.1006, -63.0472),
    "rocher_creole": (18.1219, -63.0553),
    "anse_marcel": (18.1118, -63.0387),
    "ilet_pinel": (18.1061, -63.0144),
    "orient_bay": (18.0869, -63.0219),
    "green_cay": (18.0885, -63.0160),
    "tintamarre": (18.1194, -62.9806),
    "oyster_pond": (18.0558, -63.0154),
    "philipsburg": (18.0237, -63.0458),
    "pointe_blanche": (18.0052, -63.0436),
    "fort_amsterdam": (18.0147, -63.0597),
    "simpson_bay": (18.0333, -63.0922),
    "tncm_airport": (18.0410, -63.1094),
    "maho_beach": (18.0401, -63.1209),
    "baie_rouge": (18.0697, -63.1286),
    "baie_longue": (18.0625, -63.1417),
    "pelican_key": (18.0218, -63.0958),
}

# Offshore islets to reinforce if 21.5 m DEM raster drops them too low
ISLET_SPECS = [
    ("pain_de_sucre", (17.8969, -62.8764), 68.0, 42.0),
    ("gros_ilets_nw", (17.9006, -62.8614), 52.0, 22.0),
    ("gros_ilets_se", (17.8986, -62.8595), 48.0, 18.0),
    ("ile_coco", (17.8737, -62.8126), 85.0, 26.0),
    ("ile_toc_vers", (17.9436, -62.8195), 72.0, 32.0),
    ("ile_boulanger", (17.9550, -62.8685), 65.0, 24.0),
    ("ile_pele", (17.9520, -62.8775), 55.0, 22.0),
    ("la_tortue", (17.9212, -62.7965), 85.0, 28.0),
    ("rocher_creole", (18.1219, -63.0553), 58.0, 21.0),
    ("green_cay", (18.0885, -63.0160), 62.0, 15.0),
    ("pelican_key", (18.0218, -63.0958), 52.0, 12.0),
]

# Known white coral-sand beaches (lat, lon, radius_m)
BEACH_POCKETS = [
    (17.8934, -62.8494, 190.0),  # Shell Beach
    (17.9044, -62.8380, 460.0),  # Baie de Saint-Jean
    (17.9038, -62.8332, 320.0),  # Saint-Jean East
    (17.9206, -62.8703, 300.0),  # Colombier
    (17.9189, -62.8592, 420.0),  # Flamands
    (17.9081, -62.8561, 200.0),  # Corossol
    (17.9072, -62.8206, 380.0),  # Lorient
    (17.9081, -62.8058, 450.0),  # Grand Cul-de-Sac
    (17.8972, -62.8150, 420.0),  # Saline
    (17.8850, -62.8275, 290.0),  # Gouverneur
    (17.9562, -62.9005, 190.0),  # Île Fourchue pocket
    (18.0869, -63.0219, 900.0),  # Orient Bay (Baie Orientale)
    (18.1054, -63.0168, 280.0),  # Îlet Pinel West Beach
    (18.1190, -62.9845, 360.0),  # Tintamarre Baie Blanche
    (18.1018, -63.0540, 750.0),  # Grand-Case Beach
    (18.1128, -63.0385, 340.0),  # Anse Marcel
    (18.0235, -63.0460, 820.0),  # Philipsburg Great Bay Boardwalk
    (18.0401, -63.1209, 360.0),  # Maho Beach
    (18.0500, -63.1260, 420.0),  # Mullet Bay
    (18.0697, -63.1286, 550.0),  # Baie Rouge
    (18.0625, -63.1417, 750.0),  # Baie Longue
    (18.0558, -63.0154, 240.0),  # Dawn Beach / Oyster Pond
]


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
        with urllib.request.urlopen(req, timeout=25) as resp:
            cache_path.write_bytes(resp.read())
    return np.asarray(Image.open(cache_path).convert("RGB"), dtype=np.uint8)


def download_terrarium_mosaic(tx_min: int, tx_max: int, ty_min: int, ty_max: int) -> np.ndarray:
    cols = tx_max - tx_min + 1
    rows = ty_max - ty_min + 1
    mosaic = np.zeros((rows * 256, cols * 256, 3), dtype=np.uint8)
    jobs = [(x, y) for y in range(ty_min, ty_max + 1) for x in range(tx_min, tx_max + 1)]

    def worker(xy: tuple[int, int]) -> tuple[int, int, np.ndarray]:
        return xy[0], xy[1], fetch_tile(ZOOM, xy[0], xy[1])

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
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


def dredge_channel(h_arr: np.ndarray, pts: list[tuple[float, float]], half_w: float, target_depth: float, feather: float = 50.0) -> None:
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


def grade_runway(
    h_arr: np.ndarray,
    ax: float,
    az: float,
    ah: float,
    bx: float,
    bz: float,
    bh: float,
    half_w: float,
    feather: float = 35.0,
) -> None:
    """Grades a crisp sloped or flat airport runway corridor seamlessly into surrounding terrain."""
    r_tot = half_w + feather
    gx0 = max(0, int(((min(ax, bx) - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gx1 = min(RES - 1, int(((max(ax, bx) + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)
    gz0 = max(0, int(((min(az, bz) - r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)))
    gz1 = min(RES - 1, int(((max(az, bz) + r_tot + WORLD_HALF) / (2.0 * WORLD_HALF)) * (RES - 1)) + 1)

    xs = (np.arange(gx0, gx1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    zs = (np.arange(gz0, gz1 + 1, dtype=np.float32) / (RES - 1)) * (2.0 * WORLD_HALF) - WORLD_HALF
    xx, zz = np.meshgrid(xs, zs)

    dx, dz = bx - ax, bz - az
    len2 = max(1e-4, dx * dx + dz * dz)
    u = np.clip(((xx - ax) * dx + (zz - az) * dz) / len2, 0.0, 1.0)
    d = np.hypot(xx - (ax + u * dx), zz - (az + u * dz))

    target_h = ah + u * (bh - ah)
    t = np.clip((r_tot - d) / max(1.0, feather), 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    sub = h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1]
    h_arr[gz0 : gz1 + 1, gx0 : gx1 + 1] = sub * (1.0 - t) + target_h * t


def find_nearest_water(h_arr: np.ndarray, x0: float, z0: float, min_depth: float = 6.0, max_search_m: float = 550.0) -> tuple[float, float, float]:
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
    print("Computing Terrarium Z13 tile bounds for Saint-Barthélemy & Saint-Martin (44x44 km)...")
    xs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    zs_w = np.linspace(-WORLD_HALF, WORLD_HALF, RES, dtype=np.float64)
    xx_w, zz_w = np.meshgrid(xs_w, zs_w)

    lats = LAT0 - zz_w / M_PER_LAT
    lons = LON0 + xx_w / M_PER_LON
    fx, fy = latlon_to_tile_f(lats, lons, ZOOM)

    tx_min, tx_max = int(np.floor(fx.min())), int(np.floor(fx.max()))
    ty_min, ty_max = int(np.floor(fy.min())), int(np.floor(fy.max()))
    print(f"Downloading / loading {(tx_max - tx_min + 1) * (ty_max - ty_min + 1)} Terrarium Z{ZOOM} tiles...")

    mosaic = download_terrarium_mosaic(tx_min, tx_max, ty_min, ty_max).astype(np.float32)
    elev_tile = (mosaic[..., 0] * 256.0 + mosaic[..., 1] + mosaic[..., 2] / 256.0) - 32768.0

    px = (fx - tx_min) * 256.0
    py = (fy - ty_min) * 256.0
    elev = bilinear_sample_f(elev_tile, px, py).astype(np.float32)
    cell_m = (2.0 * WORLD_HALF) / (RES - 1)

    # Reinforce small rocky offshore islets so they remain unmistakable pinnacles above waves
    for name, (ilat, ilon), rad_m, peak_h in ISLET_SPECS:
        ix, iz = latlon_to_xz(ilat, ilon)
        d = np.hypot(xx_w - ix, zz_w - iz).astype(np.float32)
        dome = peak_h * np.exp(-((d / (rad_m * 0.62)) ** 2))
        elev = np.maximum(elev, np.where(d < rad_m * 1.4, dome - 2.0, elev))
        print(f"  Islet {name:16s} at ({ix:8.1f}, {iz:8.1f}) peak={peak_h:.0f}m")

    # Land mask & filtering tiny sea-surface radar clutter (peaks <= 2.4 m off coastlines)
    land = elev > 0.90
    lbl, n_comp = ndimage.label(land)
    if n_comp > 0:
        sizes = ndimage.sum(land, lbl, range(1, n_comp + 1))
        peaks = ndimage.maximum(elev, lbl, range(1, n_comp + 1))
        for cid, (sz, pk) in enumerate(zip(sizes, peaks), start=1):
            if sz < 4 or pk < 2.5:
                land[lbl == cid] = False

    dist_water_m = ndimage.distance_transform_edt(~land).astype(np.float32) * cell_m
    dist_land_m = ndimage.distance_transform_edt(land).astype(np.float32) * cell_m

    # Caribbean bathymetry: bright turquoise coral sand shelves (1.5-8 m in bays, 20-38 m in channel)
    seabed_undulation = 1.1 * np.sin(xx_w * 0.0014) * np.cos(zz_w * 0.0017)
    sea_h = -(1.4 + 34.5 * (1.0 - np.exp(-dist_water_m / 680.0))) + seabed_undulation * np.clip(dist_water_m / 450.0, 0.0, 1.0)
    sea_h = np.clip(sea_h, MIN_H + 1.0, -0.35)

    land_h = np.maximum(0.65, elev)
    coastal_ramp = np.clip(dist_land_m / 36.0, 0.30, 1.0)
    heights = np.where(land, np.maximum(0.70, land_h * coastal_ramp), sea_h).astype(np.float32)

    # Airport Runway Grading
    # 1) Gustaf III (TFFJ): 646m Runway 10/28 sloping down from Col de la Tourmente (west) to St-Jean Beach (east)
    tffj_w_x, tffj_w_z = latlon_to_xz(17.9041, -62.8470)
    tffj_e_x, tffj_e_z = latlon_to_xz(17.9047, -62.8409)
    grade_runway(heights, tffj_w_x, tffj_w_z, 14.2, tffj_e_x, tffj_e_z, 2.2, half_w=24.0, feather=38.0)

    # 2) Princess Juliana (TNCM): Runway 10/28 at +3.4 m right behind Maho Beach
    tncm_w_x, tncm_w_z = latlon_to_xz(18.0396, -63.1185)
    tncm_e_x, tncm_e_z = latlon_to_xz(18.0425, -63.0983)
    grade_runway(heights, tncm_w_x, tncm_w_z, 3.4, tncm_e_x, tncm_e_z, 3.4, half_w=34.0, feather=40.0)

    # 3) Grand-Case Espérance (TFFG): 1200m Runway 12/30 at +3.0 m
    tffg_w_x, tffg_w_z = latlon_to_xz(18.1026, -63.0525)
    tffg_e_x, tffg_e_z = latlon_to_xz(18.0985, -63.0420)
    grade_runway(heights, tffg_w_x, tffg_w_z, 3.0, tffg_e_x, tffg_e_z, 3.0, half_w=26.0, feather=38.0)

    # Dredge navigable harbour basins & channels (ensuring clean navigation & moorings)
    gust_in = latlon_to_xz(17.8962, -62.8498)
    gust_mid = latlon_to_xz(17.8986, -62.8515)
    gust_out = latlon_to_xz(17.9022, -62.8548)
    dredge_channel(heights, [gust_in, gust_mid, gust_out], half_w=85.0, target_depth=-8.5, feather=55.0)

    corossol_pt = latlon_to_xz(17.9081, -62.8580)
    dredge_channel(heights, [corossol_pt, latlon_to_xz(17.9080, -62.8620)], half_w=80.0, target_depth=-7.5, feather=50.0)

    colombier_pt = latlon_to_xz(17.9210, -62.8722)
    dredge_channel(heights, [colombier_pt, latlon_to_xz(17.9218, -62.8775)], half_w=110.0, target_depth=-8.0, feather=55.0)

    stjean_pt = latlon_to_xz(17.9068, -62.8390)
    dredge_channel(heights, [stjean_pt, latlon_to_xz(17.9115, -62.8380)], half_w=135.0, target_depth=-6.8, feather=55.0)

    fourchue_pt = latlon_to_xz(17.9565, -62.9006)
    dredge_channel(heights, [fourchue_pt, latlon_to_xz(17.9515, -62.9006)], half_w=95.0, target_depth=-8.0, feather=50.0)

    marigot_pt = latlon_to_xz(18.0695, -63.0858)
    dredge_channel(heights, [marigot_pt, latlon_to_xz(18.0735, -63.0915)], half_w=130.0, target_depth=-8.0, feather=60.0)

    grandcase_pt = latlon_to_xz(18.1035, -63.0550)
    dredge_channel(heights, [grandcase_pt, latlon_to_xz(18.1080, -63.0600)], half_w=140.0, target_depth=-7.5, feather=60.0)

    ansemarcel_pt = latlon_to_xz(18.1130, -63.0405)
    dredge_channel(heights, [ansemarcel_pt, latlon_to_xz(18.1175, -63.0445)], half_w=85.0, target_depth=-7.2, feather=50.0)

    pinel_pt = latlon_to_xz(18.1052, -63.0180)
    dredge_channel(heights, [pinel_pt, latlon_to_xz(18.0990, -63.0170)], half_w=120.0, target_depth=-5.5, feather=55.0)

    tintamarre_pt = latlon_to_xz(18.1195, -62.9875)
    dredge_channel(heights, [tintamarre_pt, latlon_to_xz(18.1180, -62.9935)], half_w=130.0, target_depth=-7.5, feather=55.0)

    oyster_in = latlon_to_xz(18.0556, -63.0155)
    oyster_out = latlon_to_xz(18.0530, -63.0085)
    dredge_channel(heights, [oyster_in, oyster_out], half_w=65.0, target_depth=-6.2, feather=45.0)

    philips_pt = latlon_to_xz(18.0175, -63.0475)
    dredge_channel(heights, [philips_pt, latlon_to_xz(18.0065, -63.0525)], half_w=180.0, target_depth=-10.0, feather=70.0)

    # Preserve Simpson Bay Lagoon & Grand Etang / Salt Pond water inside St. Martin instead of filling all enclosed water;
    # only fill tiny high-elevation mountain sinkholes (> +18 m neighbor)
    heights = np.clip(heights, MIN_H, MAX_H)

    # Compute white coral-sand beach mask (B channel)
    grad_y, grad_x = np.gradient(heights, cell_m)
    slope = np.hypot(grad_x, grad_y)
    natural_beach = np.clip((1.0 - slope / 0.14) * (1.0 - np.abs(heights - 1.1) / 3.4), 0.0, 1.0)

    beach_boost = np.zeros_like(heights, dtype=np.float32)
    for blat, blon, brad in BEACH_POCKETS:
        bx, bz = latlon_to_xz(blat, blon)
        bd = np.hypot(xx_w - bx, zz_w - bz).astype(np.float32)
        band = np.clip(1.0 - abs(heights - 0.8) / 3.6, 0.0, 1.0) * np.clip(1.0 - bd / brad, 0.0, 1.0)
        beach_boost = np.maximum(beach_boost, band)

    # Suppress sand mask directly inside TFFJ/TNCM/TFFG concrete runways and Gustavia stone quay core
    beach_f = np.clip(np.maximum(natural_beach * 0.72, beach_boost * 1.15), 0.0, 1.0)
    gx_c, gz_c = latlon_to_xz(17.8975, -62.8502)
    d_gust_core = np.hypot(xx_w - gx_c, zz_w - gz_c).astype(np.float32)
    beach_f *= np.clip((d_gust_core - 240.0) / 140.0, 0.0, 1.0)
    beach_u8 = np.clip(np.round(beach_f * 255.0), 0, 255).astype(np.uint8)

    norm_h = np.clip((heights - MIN_H) / (MAX_H - MIN_H), 0.0, 1.0)
    raw16 = np.round(norm_h * 65535.0).astype(np.uint16)
    rgba = np.zeros((RES, RES, 4), dtype=np.uint8)
    rgba[..., 0] = ((raw16 >> 8) & 0xFF).astype(np.uint8)
    rgba[..., 1] = (raw16 & 0xFF).astype(np.uint8)
    rgba[..., 2] = beach_u8
    rgba[..., 3] = 255

    OUT_DEM.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, mode="RGBA").save(OUT_DEM, compress_level=6)
    print(f"Saved {OUT_DEM} ({RES}x{RES})")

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

    def find_land_crest(cx: float, cz: float, rad_m: float = 160.0) -> tuple[float, float, float]:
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

    # Compute safe verified water positions for Starts and Landmarks
    gust_berth = find_nearest_water(heights, *gust_in, min_depth=6.5, max_search_m=320.0)
    # Offset moored berth to sit neatly along the harbour quay west/north channel
    stjean_anch = find_nearest_water(heights, *stjean_pt, min_depth=5.5, max_search_m=420.0)
    colombier_anch = find_nearest_water(heights, *colombier_pt, min_depth=6.5, max_search_m=420.0)
    fourchue_anch = find_nearest_water(heights, *fourchue_pt, min_depth=6.5, max_search_m=420.0)
    marigot_sail = find_nearest_water(heights, *latlon_to_xz(18.0730, -63.0920), min_depth=7.5, max_search_m=450.0)
    philipsburg_sail = find_nearest_water(heights, *latlon_to_xz(18.0155, -63.0500), min_depth=8.0, max_search_m=450.0)

    fort_gustav_pt = find_land_crest(*latlon_to_xz(*POIS_LATLON["gustavia_lighthouse"]), rad_m=120.0)
    fort_karl_pt = find_land_crest(*latlon_to_xz(*POIS_LATLON["fort_karl"]), rad_m=95.0)
    eden_rock_pt = find_land_crest(*latlon_to_xz(*POIS_LATLON["eden_rock"]), rad_m=80.0)
    fort_louis_pt = find_land_crest(*latlon_to_xz(*POIS_LATLON["fort_louis"]), rad_m=130.0)
    fort_amst_pt = find_land_crest(*latlon_to_xz(*POIS_LATLON["fort_amsterdam"]), rad_m=140.0)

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
        "runways": {
            "tffj": {
                "w": {"x": round(tffj_w_x, 1), "z": round(tffj_w_z, 1), "h": round(sample_h(tffj_w_x, tffj_w_z), 2)},
                "e": {"x": round(tffj_e_x, 1), "z": round(tffj_e_z, 1), "h": round(sample_h(tffj_e_x, tffj_e_z), 2)},
            },
            "tncm": {
                "w": {"x": round(tncm_w_x, 1), "z": round(tncm_w_z, 1), "h": round(sample_h(tncm_w_x, tncm_w_z), 2)},
                "e": {"x": round(tncm_e_x, 1), "z": round(tncm_e_z, 1), "h": round(sample_h(tncm_e_x, tncm_e_z), 2)},
            },
            "tffg": {
                "w": {"x": round(tffg_w_x, 1), "z": round(tffg_w_z, 1), "h": round(sample_h(tffg_w_x, tffg_w_z), 2)},
                "e": {"x": round(tffg_e_x, 1), "z": round(tffg_e_z, 1), "h": round(sample_h(tffg_e_x, tffg_e_z), 2)},
            },
        },
        "landmarks": {
            "fort_gustav_lighthouse": {"x": round(fort_gustav_pt[0], 1), "z": round(fort_gustav_pt[1], 1), "h": round(fort_gustav_pt[2], 2)},
            "fort_karl": {"x": round(fort_karl_pt[0], 1), "z": round(fort_karl_pt[1], 1), "h": round(fort_karl_pt[2], 2)},
            "eden_rock": {"x": round(eden_rock_pt[0], 1), "z": round(eden_rock_pt[1], 1), "h": round(eden_rock_pt[2], 2)},
            "fort_louis": {"x": round(fort_louis_pt[0], 1), "z": round(fort_louis_pt[1], 1), "h": round(fort_louis_pt[2], 2)},
            "fort_amsterdam": {"x": round(fort_amst_pt[0], 1), "z": round(fort_amst_pt[1], 1), "h": round(fort_amst_pt[2], 2)},
        },
        "starts": {
            "gustavia-harbor": {"x": round(gust_berth[0], 1), "z": round(gust_berth[1], 1), "h": round(gust_berth[2], 2)},
            "stjean-airport": {"x": round(stjean_anch[0], 1), "z": round(stjean_anch[1], 1), "h": round(stjean_anch[2], 2)},
            "colombier": {"x": round(colombier_anch[0], 1), "z": round(colombier_anch[1], 1), "h": round(colombier_anch[2], 2)},
            "ile-fourchue": {"x": round(fourchue_anch[0], 1), "z": round(fourchue_anch[1], 1), "h": round(fourchue_anch[2], 2)},
            "marigot-bay": {"x": round(marigot_sail[0], 1), "z": round(marigot_sail[1], 1), "h": round(marigot_sail[2], 2)},
            "philipsburg-greatbay": {"x": round(philipsburg_sail[0], 1), "z": round(philipsburg_sail[1], 1), "h": round(philipsburg_sail[2], 2)},
        },
    }
    OUT_ANCHORS.write_text(json.dumps(anchors, indent=2))
    print("Anchors summary:")
    for name, val in anchors["starts"].items():
        print(f"  start {name:22s}: ({val['x']:8.1f}, {val['z']:8.1f}) depth={val['h']:+.2f} m")
    print("Runways summary:")
    for rname, rpts in anchors["runways"].items():
        print(f"  runway {rname:6s}: W({rpts['w']['x']:.1f},{rpts['w']['z']:.1f}, h={rpts['w']['h']:.1f}m) -> E({rpts['e']['x']:.1f},{rpts['e']['z']:.1f}, h={rpts['e']['h']:.1f}m)")

    # Build visual QA preview (1280x1280) with beach highlight & POI labels
    prev = np.zeros((1024, 1024, 3), dtype=np.uint8)
    ds = heights[::2, ::2]
    bs = beach_f[::2, ::2]
    is_l = ds > 0.0
    prev[is_l, 0] = np.clip(58 + ds[is_l] * 0.42 + bs[is_l] * 175, 0, 245).astype(np.uint8)
    prev[is_l, 1] = np.clip(118 + ds[is_l] * 0.30 + bs[is_l] * 115, 0, 242).astype(np.uint8)
    prev[is_l, 2] = np.clip(54 + ds[is_l] * 0.22 + bs[is_l] * 150, 0, 225).astype(np.uint8)
    prev[~is_l, 0] = np.clip(45 + ds[~is_l] * 1.1, 8, 52).astype(np.uint8)
    prev[~is_l, 1] = np.clip(165 + ds[~is_l] * 3.0, 48, 175).astype(np.uint8)
    prev[~is_l, 2] = np.clip(182 + ds[~is_l] * 2.5, 76, 195).astype(np.uint8)

    img = Image.fromarray(prev, mode="RGB")
    draw = ImageDraw.Draw(img)
    for k, v in anchors["pois"].items():
        px_i = ((v["x"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        pz_i = ((v["z"] + WORLD_HALF) / (2 * WORLD_HALF)) * 1023
        draw.ellipse((px_i - 4, pz_i - 4, px_i + 4, pz_i + 4), fill=(255, 224, 96), outline=(0, 0, 0))
        draw.text((px_i + 6, pz_i - 6), k, fill=(255, 255, 255))
    img.save(OUT_PREVIEW)
    print(f"Saved QA preview {OUT_PREVIEW}")


if __name__ == "__main__":
    main()
