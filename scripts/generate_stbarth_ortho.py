#!/usr/bin/env python3
"""
Generates a high-resolution real satellite/aerial orthophoto aligned 1:1 with
public/textures/stbarth_dem.png for Saint-Barthélemy & Saint-Martin (44 km x 44 km):
  - public/textures/stbarth_ortho.jpg   (8192x8192 sRGB JPEG, ~5.3 m/px, flipY=false / row 0 = North)
  - assets/stbarth_ortho_preview.png    (QA overview + zoomed insets of Gustavia, TFFJ/St-Jean,
                                         Colombier, Marigot & Philipsburg)

Features:
  - Exact same projection as scripts/generate_stbarth_dem.py
  - Only downloads Esri World Imagery Z15 (~4.5 m/px) tiles overlapping land
  - Removes coastal sea/turquoise water pixels & stray clouds via nearest-land dilation
  - Natural rich color calibration + crisp detail sharpening for Three.js PBR sun lighting
"""
from __future__ import annotations

import concurrent.futures
import math
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
DEM_PATH = ROOT / "public" / "textures" / "stbarth_dem.png"
CACHE_DIR = ROOT / "assets" / "stbarth_tiles" / "esri_z15"
OUT_ORTHO = ROOT / "public" / "textures" / "stbarth_ortho.jpg"
OUT_PREVIEW = ROOT / "assets" / "stbarth_ortho_preview.png"

OUT_RES = 8192
WORLD_HALF = 22000.0
MIN_H = -45.0
MAX_H = 440.0

LAT0 = 17.9950
LON0 = -62.9680
M_PER_LAT = 110680.0
M_PER_LON = 111320.0 * math.cos(math.radians(LAT0))
ZOOM = 15


def latlon_to_tile_f(lat: np.ndarray | float, lon: np.ndarray | float, z: int) -> tuple[np.ndarray, np.ndarray]:
    n = float(1 << z)
    lat_rad = np.radians(lat)
    fx = (np.asarray(lon) + 180.0) / 360.0 * n
    fy = (1.0 - np.arcsinh(np.tan(lat_rad)) / math.pi) / 2.0 * n
    return fx, fy


def latlon_to_px(lat: float, lon: float, res: int) -> tuple[int, int]:
    x = (lon - LON0) * M_PER_LON
    z = -(lat - LAT0) * M_PER_LAT
    gx = int(round(((x + WORLD_HALF) / (2.0 * WORLD_HALF)) * (res - 1)))
    gz = int(round(((z + WORLD_HALF) / (2.0 * WORLD_HALF)) * (res - 1)))
    return max(0, min(res - 1, gx)), max(0, min(res - 1, gz))


def load_dem_heights_and_beach() -> tuple[np.ndarray, np.ndarray]:
    im = Image.open(DEM_PATH).convert("RGBA")
    arr = np.asarray(im, dtype=np.uint8)
    raw16 = (arr[..., 0].astype(np.float32) * 256.0) + arr[..., 1].astype(np.float32)
    h = MIN_H + (raw16 / 65535.0) * (MAX_H - MIN_H)
    beach = arr[..., 2].astype(np.float32) / 255.0
    return h, beach


def fetch_esri_tile(z: int, x: int, y: int) -> np.ndarray:
    cache_path = CACHE_DIR / f"{z}_{x}_{y}.jpg"
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    if not cache_path.exists():
        # Note ArcGIS tile order: {z}/{y}/{x}
        url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        req = urllib.request.Request(url, headers={"User-Agent": "TallyHoSim/1.0"})
        with urllib.request.urlopen(req, timeout=25) as resp:
            cache_path.write_bytes(resp.read())
    return np.asarray(Image.open(cache_path).convert("RGB"), dtype=np.uint8)


def main() -> None:
    print(f"Loading DEM from {DEM_PATH}...")
    dem_h_2k, dem_beach_2k = load_dem_heights_and_beach()

    # Determine needed Z15 tiles directly on the 2048x2048 DEM grid (fast & low RAM)
    xs_2k = np.linspace(-WORLD_HALF, WORLD_HALF, dem_h_2k.shape[1], dtype=np.float64)
    zs_2k = np.linspace(-WORLD_HALF, WORLD_HALF, dem_h_2k.shape[0], dtype=np.float64)
    xx_2k, zz_2k = np.meshgrid(xs_2k, zs_2k)
    lats_2k = LAT0 - zz_2k / M_PER_LAT
    lons_2k = LON0 + xx_2k / M_PER_LON
    fx_2k, fy_2k = latlon_to_tile_f(lats_2k, lons_2k, ZOOM)

    tx_min, tx_max = int(np.floor(fx_2k.min())), int(np.floor(fx_2k.max()))
    ty_min, ty_max = int(np.floor(fy_2k.min())), int(np.floor(fy_2k.max()))

    near_land_2k = ndimage.binary_dilation(dem_h_2k > -3.0, iterations=6)
    land_tx = np.floor(fx_2k[near_land_2k]).astype(np.int32)
    land_ty = np.floor(fy_2k[near_land_2k]).astype(np.int32)
    needed_tiles: set[tuple[int, int]] = set()
    for tx, ty in set(zip(land_tx.tolist(), land_ty.tolist())):
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                nx, ny = tx + dx, ty + dy
                if tx_min <= nx <= tx_max and ty_min <= ny <= ty_max:
                    needed_tiles.add((nx, ny))

    print(
        f"Tile bounds Z{ZOOM}: x=[{tx_min}..{tx_max}], y=[{ty_min}..{ty_max}] "
        f"(downloading {len(needed_tiles)} land tiles out of {(tx_max - tx_min + 1) * (ty_max - ty_min + 1)} total)..."
    )

    tile_dict: dict[tuple[int, int], np.ndarray] = {}

    def worker(xy: tuple[int, int]) -> tuple[tuple[int, int], np.ndarray]:
        return xy, fetch_esri_tile(ZOOM, xy[0], xy[1])

    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
        for xy, tile in ex.map(worker, sorted(needed_tiles)):
            tile_dict[xy] = tile

    # Upsample DEM height & beach mask to 8192x8192
    print(f"Upsampling DEM and reprojecting Z{ZOOM} tiles to {OUT_RES}x{OUT_RES}...")
    scale = OUT_RES / dem_h_2k.shape[0]
    dem_h = ndimage.zoom(dem_h_2k, scale, order=1).astype(np.float32)
    dem_beach = ndimage.zoom(dem_beach_2k, scale, order=1).astype(np.float32)

    xs_w = np.linspace(-WORLD_HALF, WORLD_HALF, OUT_RES, dtype=np.float64)
    zs_w = np.linspace(-WORLD_HALF, WORLD_HALF, OUT_RES, dtype=np.float64)
    lons_1d = LON0 + xs_w / M_PER_LON
    lats_1d = LAT0 - zs_w / M_PER_LAT
    n_zoom = float(1 << ZOOM)
    fx_1d = (lons_1d + 180.0) / 360.0 * n_zoom
    fy_1d = (1.0 - np.arcsinh(np.tan(np.radians(lats_1d))) / math.pi) / 2.0 * n_zoom

    # Precompute tile indices and fractional pixel coordinates (separable X and Y!)
    # This avoids building a huge 10000x10000 mosaic in RAM and runs in ~2 seconds!
    tx_1d = np.floor(fx_1d).astype(np.int32)
    ty_1d = np.floor(fy_1d).astype(np.int32)
    px_f_1d = (fx_1d - tx_1d) * 256.0
    py_f_1d = (fy_1d - ty_1d) * 256.0

    # Build output image tile-row by tile-row for low memory & high speed
    ortho = np.full((OUT_RES, OUT_RES, 3), (138, 134, 118), dtype=np.uint8)
    default_tile = np.full((256, 256, 3), (138, 134, 118), dtype=np.uint8)

    unique_ty = np.unique(ty_1d)
    unique_tx = np.unique(tx_1d)
    for ty in unique_ty:
        y_rows = np.where(ty_1d == ty)[0]
        if y_rows.size == 0:
            continue
        # Only process tile rows that have at least one downloaded land tile
        row_has_tile = any((int(tx), int(ty)) in tile_dict for tx in unique_tx)
        if not row_has_tile:
            continue
        py_local = np.clip(py_f_1d[y_rows], 0.0, 254.999)
        py0 = np.floor(py_local).astype(np.int32)
        vy = (py_local - py0)[:, None, None].astype(np.float32)
        for tx in unique_tx:
            t_img = tile_dict.get((int(tx), int(ty)))
            if t_img is None:
                continue
            x_cols = np.where(tx_1d == tx)[0]
            if x_cols.size == 0:
                continue
            px_local = np.clip(px_f_1d[x_cols], 0.0, 254.999)
            px0 = np.floor(px_local).astype(np.int32)
            vx = (px_local - px0)[None, :, None].astype(np.float32)

            c00 = t_img[py0[:, None], px0[None, :]].astype(np.float32)
            c10 = t_img[py0[:, None], px0[None, :] + 1].astype(np.float32)
            c01 = t_img[py0[:, None] + 1, px0[None, :]].astype(np.float32)
            c11 = t_img[py0[:, None] + 1, px0[None, :] + 1].astype(np.float32)
            interp = (
                c00 * (1.0 - vx) * (1.0 - vy)
                + c10 * vx * (1.0 - vy)
                + c01 * (1.0 - vx) * vy
                + c11 * vx * vy
            )
            ortho[np.ix_(y_rows, x_cols)] = np.clip(interp + 0.5, 0, 255).astype(np.uint8)

    del tile_dict, default_tile

    # Clean coastal water pixels without ever cutting holes into real villas, trails, or rocky bluffs.
    print("Cleaning shoreline with streak-free diffusion & Pain de Sucre cloud cleanup...")
    r_c = ortho[..., 0].astype(np.float32) / 255.0
    g_c = ortho[..., 1].astype(np.float32) / 255.0
    b_c = ortho[..., 2].astype(np.float32) / 255.0
    luma = 0.299 * r_c + 0.587 * g_c + 0.114 * b_c
    max_rgb = np.maximum(np.maximum(r_c, g_c), b_c)
    min_rgb = np.minimum(np.minimum(r_c, g_c), b_c)
    sat = (max_rgb - min_rgb) / np.maximum(max_rgb, 1e-4)

    # Reject ocean / turquoise lagoon water / rocky surf foam ONLY right along the waterline (h < 3.2m)
    is_deep_blue = (b_c > r_c + 0.035) & (b_c > g_c - 0.015) & (luma < 0.52)
    is_turquoise_water = (b_c > r_c + 0.030) & (g_c > r_c + 0.025) & (b_c > 0.16)
    is_surf_foam = (luma > 0.72) & (sat < 0.18) & (dem_beach < 0.10) & (dem_h < 2.8)

    # Only clean the single isolated cloud puff over the tiny uninhabited rock Pain de Sucre (17.8969, -62.8764)
    pds_x, pds_y = latlon_to_px(17.8969, -62.8764, OUT_RES)
    pds_rad = 24  # ~128 m radius around Pain de Sucre
    pds_mask = np.zeros((OUT_RES, OUT_RES), dtype=bool)
    yy_p, xx_p = np.ogrid[max(0, pds_y - pds_rad) : min(OUT_RES, pds_y + pds_rad + 1), max(0, pds_x - pds_rad) : min(OUT_RES, pds_x + pds_rad + 1)]
    pds_circle = (xx_p - pds_x) ** 2 + (yy_p - pds_y) ** 2 <= pds_rad ** 2
    pds_mask[max(0, pds_y - pds_rad) : min(OUT_RES, pds_y + pds_rad + 1), max(0, pds_x - pds_rad) : min(OUT_RES, pds_x + pds_rad + 1)] = pds_circle
    pds_cloud = pds_mask & (luma > 0.58) & (sat < 0.22)

    sat_looks_like_water = is_deep_blue | is_turquoise_water | is_surf_foam
    # Real land above 3.2 m is ALWAYS preserved 100% intact (never cut out villas, trails, or sunlit cliffs!)
    reliable_land = ((dem_h > 0.5) & ~(sat_looks_like_water & (dem_h < 3.4)) | (dem_h >= 3.4)) & ~pds_cloud

    del r_c, g_c, b_c, luma, max_rgb, min_rgb, sat, is_deep_blue, is_turquoise_water, is_surf_foam, sat_looks_like_water, pds_mask

    # Paint the small Pain de Sucre cloud puff with textured volcanic rock/scrub tone
    if np.any(pds_cloud):
        ortho[pds_cloud] = (102, 100, 84)
        reliable_land |= pds_cloud & (dem_h > 0.5)

    # Fast, streak-free coastal margin expansion (~130 m offshore):
    # Nearest-land fill followed by Gaussian smoothing ONLY on the offshore margin pixels so real land
    # stays 100% razor-sharp while shoreline transitions never show radial Voronoi streaks or blue water bleed.
    dist, (iy, ix) = ndimage.distance_transform_edt(~reliable_land, return_indices=True)
    margin_px = 26.0
    coast_fill_mask = (~reliable_land) & (dist <= margin_px)
    ortho[coast_fill_mask] = ortho[iy[coast_fill_mask], ix[coast_fill_mask]]

    far_ocean = dist > margin_px
    ortho[far_ocean] = (128, 126, 110)

    # Smooth only the filled coastal margin in strips (keeps peak RAM low and finishes in ~2s)
    strip_s = 1024
    for r0 in range(0, OUT_RES, strip_s):
        r1 = min(OUT_RES, r0 + strip_s)
        m_sub = coast_fill_mask[r0:r1]
        if not np.any(m_sub):
            continue
        p0 = max(0, r0 - 12)
        p1 = min(OUT_RES, r1 + 12)
        bl = ndimage.gaussian_filter(ortho[p0:p1].astype(np.float32), sigma=(3.2, 3.2, 0.0))
        bl_crop = np.clip(bl[(r0 - p0) : (r1 - p0)] + 0.5, 0, 255).astype(np.uint8)
        ortho[r0:r1][m_sub] = bl_crop[m_sub]

    del dist, iy, ix, coast_fill_mask, reliable_land, pds_cloud

    # Natural rich color calibration & crisp detail sharpening (in strips to keep RAM modest)
    print("Applying rich Caribbean albedo calibration & sharpening...")
    out_u8 = np.empty_like(ortho)
    strip = 512
    for r0 in range(0, OUT_RES, strip):
        r1 = min(OUT_RES, r0 + strip)
        # Include 2-px overlap for crisp unsharp mask without seam lines
        p0 = max(0, r0 - 2)
        p1 = min(OUT_RES, r1 + 2)
        chunk = ortho[p0:p1].astype(np.float32) / 255.0

        # Subtle unsharp mask to bring out rooftops, roads, ridge lines, and vegetation texture
        blur = ndimage.gaussian_filter(chunk, sigma=(1.1, 1.1, 0.0))
        sharp = np.clip(chunk + (chunk - blur) * 0.45, 0.0, 1.0)
        sharp = sharp[(r0 - p0) : (r1 - p0)]

        # Rich, natural Caribbean albedo calibration:
        # Gently lift deep satellite tree shadows (gamma 0.94) so hills stay vibrant even at dusk/sunset,
        # keep subtle crisp contrast (1.06) and healthy tropical saturation (+18%).
        cal = np.power(sharp, 0.94)
        cal = np.clip((cal - 0.5) * 1.06 + 0.5, 0.0, 1.0)
        c_luma = (0.299 * cal[..., 0] + 0.587 * cal[..., 1] + 0.114 * cal[..., 2])[..., None]
        cal = np.clip(c_luma + (cal - c_luma) * 1.18, 0.0, 1.0)

        # Reinforce clean white coral-sand beaches on low true beaches so dark reef shadows never muddy shores
        dh_s = dem_h[r0:r1]
        db_s = dem_beach[r0:r1]
        beach_w = np.clip(db_s * np.clip((4.4 - dh_s) / 3.4, 0.0, 1.0) * (dh_s > -1.5), 0.0, 1.0)
        coral_sand = np.array([0.92, 0.89, 0.81], dtype=np.float32)
        cal = cal * (1.0 - beach_w[..., None] * 0.62) + coral_sand * (beach_w[..., None] * 0.62)

        # Keep far-ocean completely flat for tiny JPEG size
        fo_s = far_ocean[r0:r1]
        cal[fo_s] = np.array([0.50, 0.49, 0.43], dtype=np.float32)
        out_u8[r0:r1] = np.clip(cal * 255.0 + 0.5, 0, 255).astype(np.uint8)

    OUT_ORTHO.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(out_u8, mode="RGB").save(OUT_ORTHO, format="JPEG", quality=84, optimize=True, progressive=True)
    size_mb = OUT_ORTHO.stat().st_size / (1024 * 1024)
    print(f"Saved {OUT_ORTHO} ({OUT_RES}x{OUT_RES}, {size_mb:.2f} MB)")

    # Build QA preview sheet (overview + 4 zoomed bays with coastline contour)
    print(f"Building QA preview {OUT_PREVIEW}...")
    preview = Image.new("RGB", (1600, 1200), (16, 28, 42))
    draw = ImageDraw.Draw(preview)

    # Downsample 4x for overview
    ov_rgb = out_u8[::4, ::4].copy()
    ov_h = dem_h[::4, ::4]
    ov_rgb[ov_h <= 0.0] = (18, 52, 82)
    ov_img = Image.fromarray(ov_rgb, mode="RGB").resize((760, 760), Image.Resampling.LANCZOS)
    preview.paste(ov_img, (20, 40))
    draw.text((24, 14), f"Saint-Barth & Saint-Martin Satellite Ortho ({OUT_RES}x{OUT_RES} Z{ZOOM}) — Overview", fill=(235, 245, 255))

    insets = [
        ("Gustavia & St-Jean / TFFJ", 17.901, -62.845, 420),
        ("Colombier & Flamands", 17.919, -62.863, 380),
        ("Marigot & Fort Louis (St-Martin)", 18.069, -63.082, 460),
        ("Philipsburg & Great Bay", 18.023, -63.048, 520),
    ]
    positions = [(800, 40), (1200, 40), (800, 440), (1200, 440)]
    for (title, lat, lon, half_px), (px0, py0) in zip(insets, positions):
        cx, cy = latlon_to_px(lat, lon, OUT_RES)
        x0, x1 = max(0, cx - half_px), min(OUT_RES, cx + half_px)
        y0, y1 = max(0, cy - half_px), min(OUT_RES, cy + half_px)
        crop_rgb = out_u8[y0:y1, x0:x1].copy()
        crop_h = dem_h[y0:y1, x0:x1]
        crop_rgb[crop_h <= 0.0] = (crop_rgb[crop_h <= 0.0].astype(np.float32) * 0.35 + np.array([15, 55, 85]) * 0.65).astype(np.uint8)
        coast = (crop_h > 0.0) & ndimage.binary_dilation(crop_h <= 0.0, iterations=1)
        crop_rgb[coast] = (80, 235, 255)
        crop_img = Image.fromarray(crop_rgb, mode="RGB").resize((380, 360), Image.Resampling.LANCZOS)
        preview.paste(crop_img, (px0, py0))
        draw.text((px0 + 4, py0 - 20), title, fill=(235, 245, 255))

    sb_cx, sb_cy = latlon_to_px(17.902, -62.833, OUT_RES)
    sb_crop = out_u8[sb_cy - 640 : sb_cy + 640, sb_cx - 960 : sb_cx + 960].copy()
    sb_h = dem_h[sb_cy - 640 : sb_cy + 640, sb_cx - 960 : sb_cx + 960]
    sb_crop[sb_h <= 0.0] = (18, 60, 92)
    sb_img = Image.fromarray(sb_crop, mode="RGB").resize((760, 340), Image.Resampling.LANCZOS)
    preview.paste(sb_img, (20, 835))
    draw.text((24, 812), "Saint-Barthélemy Full Island Ortho (Z15)", fill=(235, 245, 255))

    sm_cx, sm_cy = latlon_to_px(18.068, -63.065, OUT_RES)
    sm_crop = out_u8[sm_cy - 1040 : sm_cy + 1040, sm_cx - 1440 : sm_cx + 1440].copy()
    sm_h = dem_h[sm_cy - 1040 : sm_cy + 1040, sm_cx - 1440 : sm_cx + 1440]
    sm_crop[sm_h <= 0.0] = (18, 60, 92)
    sm_img = Image.fromarray(sm_crop, mode="RGB").resize((760, 340), Image.Resampling.LANCZOS)
    preview.paste(sm_img, (810, 835))
    draw.text((814, 812), "Saint-Martin / Sint Maarten Full Island Ortho (Z15)", fill=(235, 245, 255))

    preview.save(OUT_PREVIEW)
    print("Done!")


if __name__ == "__main__":
    main()
