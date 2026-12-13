#!/usr/bin/env python3
"""
Generates public/textures/archipelago_dem.png (1024x1024 RGBA) and assets/harbor_ground.json:
  R+G = 16-bit elevation in [-40.0m .. +220.0m]
  B   = explicit golden sandy beach mask [0..255]
  A   = exposed sea-cliff & reef rock mask [0..255]
Uses vectorized ridged noise, thermal erosion, wave-cut sheer sea cliffs, 4 crescent sandy
beaches, jagged offshore skerries, and an open-sea cove + natural hillside slope for Port de Kerrera.
"""
import json
import math
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_PNG = ROOT / "public" / "textures" / "archipelago_dem.png"
HARBOR_JSON = ROOT / "assets" / "harbor_ground.json"

RES = 1024
WORLD_HALF = 3200.0
MIN_H = -40.0
MAX_H = 220.0

HARBOR_QUAY_X = 460.0
HARBOR_QUAY_Z = -960.0


def value_noise_2d(gx: np.ndarray, gz: np.ndarray, seed: int) -> np.ndarray:
    ix = np.floor(gx).astype(np.int64)
    iz = np.floor(gz).astype(np.int64)
    fx = gx - ix
    fz = gz - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uz = fz * fz * (3.0 - 2.0 * fz)

    def h(a: np.ndarray, b: np.ndarray) -> np.ndarray:
        n = np.sin(a * 127.1 + b * 311.7 + seed * 19.37) * 43758.5453123
        return n - np.floor(n)

    n00 = h(ix, iz)
    n10 = h(ix + 1, iz)
    n01 = h(ix, iz + 1)
    n11 = h(ix + 1, iz + 1)
    return n00 + (n10 - n00) * ux + (n01 - n00) * uz + (n00 - n10 - n01 + n11) * ux * uz


def fbm2(x: np.ndarray, z: np.ndarray, freq: float, octaves: int = 4, seed: int = 1) -> np.ndarray:
    val = np.zeros_like(x, dtype=np.float64)
    amp = 0.5
    f = freq
    for i in range(octaves):
        val += amp * (value_noise_2d(x * f, z * f, seed + i * 7) * 2.0 - 1.0)
        f *= 2.03
        amp *= 0.5
    return val


def ridge_fbm(x: np.ndarray, z: np.ndarray, freq: float, octaves: int = 4, seed: int = 31) -> np.ndarray:
    val = np.zeros_like(x, dtype=np.float64)
    amp = 0.55
    f = freq
    weight = np.ones_like(x, dtype=np.float64)
    for i in range(octaves):
        n = 1.0 - np.abs(value_noise_2d(x * f, z * f, seed + i * 11) * 2.0 - 1.0)
        n = n * n * weight
        weight = np.clip(n * 1.8, 0.25, 1.0)
        val += amp * n
        f *= 2.07
        amp *= 0.5
    return val


def gaussian_hill(x, z, cx, cz, rx, rz, height, rot=0.0):
    dx = x - cx
    dz = z - cz
    c, s = math.cos(rot), math.sin(rot)
    lx = (dx * c - dz * s) / rx
    lz = (dx * s + dz * c) / rz
    d2 = lx * lx + lz * lz
    return height * np.exp(-np.minimum(d2, 20.0))


def carve_segment(x, z, x0, z0, x1, z1, width, target_depth):
    vx, vz = x1 - x0, z1 - z0
    len2 = vx * vx + vz * vz
    t = np.clip(((x - x0) * vx + (z - z0) * vz) / len2, 0.0, 1.0)
    px = x0 + vx * t
    pz = z0 + vz * t
    d2 = ((x - px) ** 2 + (z - pz) ** 2) / (width * width)
    return np.exp(-np.minimum(d2, 20.0)), target_depth


def thermal_erode(h: np.ndarray, iterations: int = 24, talus: float = 1.85) -> np.ndarray:
    """Fast vectorized 4-neighbor thermal/talus erosion to carve realistic gullies & ridges."""
    out = h.copy()
    for _ in range(iterations):
        padded = np.pad(out, 1, mode="edge")
        n_up = padded[:-2, 1:-1]
        n_dn = padded[2:, 1:-1]
        n_lf = padded[1:-1, :-2]
        n_rt = padded[1:-1, 2:]

        d_up = out - n_up
        d_dn = out - n_dn
        d_lf = out - n_lf
        d_rt = out - n_rt

        # Only erode above-water terrain to keep carved channels deep
        land = (out > -1.0).astype(np.float64)
        move = np.zeros_like(out)
        for d in (d_up, d_dn, d_lf, d_rt):
            excess = np.maximum(0.0, np.abs(d) - talus) * np.sign(d)
            move -= excess * 0.09
        out += move * land
    return out


def main() -> None:
    coords = np.linspace(-WORLD_HALF, WORLD_HALF, RES)
    x, z = np.meshgrid(coords, coords)

    # Base sea basin (-26m..-34m)
    h = -28.0 + 5.0 * fbm2(x, z, 0.00055, octaves=3, seed=3)

    # Multi-scale domain warping for rugged jagged coastlines & rocky peninsulas
    wx = x + 230.0 * fbm2(x, z, 0.0013, octaves=3, seed=13) + 65.0 * fbm2(x, z, 0.0045, octaves=2, seed=41)
    wz = z + 230.0 * fbm2(x, z, 0.0013, octaves=3, seed=23) + 65.0 * fbm2(x, z, 0.0045, octaves=2, seed=53)

    # 1. Northern Scottish Highlands framing Grand Inlet & Loch Émeraude
    h += gaussian_hill(wx, wz, -920.0, -1720.0, 620.0, 920.0, 152.0, 0.28)
    h += gaussian_hill(wx, wz, 960.0, -1620.0, 660.0, 880.0, 162.0, -0.22)
    h += gaussian_hill(wx, wz, 0.0, -2950.0, 1280.0, 560.0, 185.0, 0.06)

    # Cap du Phare rugged rocky promontory (clearly overlooking west entrance)
    h += gaussian_hill(x + 40.0 * fbm2(x, z, 0.006, 2, 71), z + 40.0 * fbm2(x, z, 0.006, 2, 79), -620.0, -820.0, 185.0, 215.0, 62.0, 0.42)

    # 2. Île des Brumes (West/Northwest rugged island)
    h += gaussian_hill(wx, wz, -1960.0, -1080.0, 620.0, 680.0, 144.0, -0.45)
    h += gaussian_hill(wx, wz, -2180.0, -340.0, 440.0, 460.0, 102.0, 0.30)

    # 3. Île de Skye (Southeast island + sweeping sandy beach bay)
    h += gaussian_hill(wx, wz, 1560.0, 960.0, 580.0, 720.0, 128.0, 0.35)
    h += gaussian_hill(wx, wz, 2060.0, -160.0, 450.0, 420.0, 96.0, -0.20)

    # 4. Outer islets & jagged offshore skerries
    h += gaussian_hill(wx, wz, -1480.0, 1780.0, 540.0, 440.0, 112.0, 0.22)
    h += gaussian_hill(wx, wz, 220.0, 2420.0, 720.0, 420.0, 106.0, -0.15)
    h += gaussian_hill(wx, wz, -480.0, 780.0, 150.0, 130.0, 54.0, 0.55)   # Îlot des Mouettes
    h += gaussian_hill(wx, wz, 820.0, -80.0, 120.0, 105.0, 48.0, -0.40)    # Rocher du Veau
    h += gaussian_hill(wx, wz, 2120.0, -1500.0, 440.0, 380.0, 112.0, 0.30) # Île du Nord-Est

    # Écueils Noirs jagged reef skerries (SE of harbor approach, safely clear of harbor exit!)
    h += gaussian_hill(x, z, 720.0, -420.0, 68.0, 54.0, 36.0, 0.6)
    h += gaussian_hill(x, z, 790.0, -365.0, 42.0, 34.0, 31.0, -0.3)

    # 5. Deep navigable inlet & fiord channels
    for x0, z0, x1, z1, width, depth in [
        (-95.0, -560.0, -30.0, -1420.0, 275.0, 58.0),
        (-30.0, -1420.0, 140.0, -2040.0, 245.0, 62.0),
        (140.0, -2040.0, -130.0, -2480.0, 235.0, 60.0),
        # Cove entrances
        (-80.0, -1360.0, -340.0, -1500.0, 165.0, 40.0),   # Anse aux Sapins
        (160.0, -1900.0, 600.0, -1940.0, 185.0, 42.0),    # Crique des Galets
        (-1220.0, -760.0, -1500.0, -880.0, 175.0, 40.0),  # Anse du Cormoran
        (920.0, 500.0, 1240.0, 580.0, 195.0, 36.0),       # Plage de Skye
    ]:
        w, d = carve_segment(x, z, x0, z0, x1, z1, width, d_val := depth)
        h -= w * d_val

    # 6. Ridged Highland & Fjord Spur Detail + Vectorized Thermal Erosion
    land_mask = np.clip((h + 12.0) / 26.0, 0.0, 1.0)
    ridges = ridge_fbm(x + 120.0, z - 80.0, 0.0028, octaves=4, seed=67)
    fine_ridges = fbm2(x, z, 0.011, octaves=3, seed=89)
    h += land_mask * (ridges * 44.0 - 10.0 + fine_ridges * 9.0)

    # Ensure Grand Inlet & all cove approach channels stay cleanly navigable deep water
    for x0, z0, x1, z1, width, min_floor in [
        (-95.0, -560.0, -30.0, -1420.0, 210.0, -16.0),
        (-30.0, -1420.0, 140.0, -2040.0, 185.0, -15.0),
        (140.0, -2040.0, -130.0, -2480.0, 180.0, -10.5),
        (-80.0, -1360.0, -310.0, -1480.0, 115.0, -8.2),    # Anse aux Sapins approach
        (160.0, -1900.0, 560.0, -1920.0, 130.0, -7.5),     # Crique des Galets approach
        (-1220.0, -760.0, -1460.0, -860.0, 125.0, -8.2),   # Anse du Cormoran approach
        (920.0, 500.0, 1160.0, 560.0, 145.0, -7.0),        # Plage de Skye approach
    ]:
        w_ch, _ = carve_segment(x, z, x0, z0, x1, z1, width, min_floor)
        h = np.where(w_ch > 0.02, h * (1.0 - w_ch * 0.92) + np.minimum(h, min_floor) * (w_ch * 0.92), h)

    h = thermal_erode(h, iterations=22, talus=1.75)

    # 7. Explicitly Sculpted Wide Golden Crescent Sandy Beaches (7m anchorage -> rolling surf -> golden dry sand -> dunes)
    beach_mask = np.zeros_like(h, dtype=np.float64)
    beaches = [
        # (beach_cx, beach_cz, water_x, water_z, rx_along, rz_across, anchor_depth)
        (-455.0, -1565.0, -310.0, -1480.0, 150.0, 115.0, -7.8),  # Anse aux Sapins crescent beach
        (725.0, -1940.0, 560.0, -1920.0, 170.0, 125.0, -7.2),    # Crique des Galets golden beach
        (1345.0, 610.0, 1160.0, 560.0, 215.0, 140.0, -6.5),      # Plage de Skye wide sweeping beach
        (-1615.0, -905.0, -1460.0, -860.0, 155.0, 115.0, -8.0),  # Anse du Cormoran wild beach
    ]
    for bcx, bcz, wx0, wz0, r_along, r_across, a_depth in beaches:
        ax = bcx - wx0
        az = bcz - wz0
        alen = math.hypot(ax, az)
        nx_dir, nz_dir = ax / alen, az / alen
        tx_dir, tz_dir = -nz_dir, nx_dir

        dx = x - bcx
        dz = z - bcz
        along_shore = dx * tx_dir + dz * tz_dir
        across_shore = dx * nx_dir + dz * nz_dir  # negative = anchorage/water, 0 = shore, positive = dune

        # Parabolic crescent bay curvature!
        bay_curve = (along_shore / r_along) ** 2 * 34.0
        u_across = (across_shore + bay_curve) / r_across
        u_along = along_shore / r_along

        envelope = np.exp(-np.minimum(u_along ** 2, 16.0)) * np.exp(-np.minimum((u_across * 0.65) ** 2, 16.0))
        # Continuous shelf: a_depth (-7m) in bay -> 0m waterline around u_across=-0.35 -> +3.8m golden beach -> +9m dunes
        u_s = u_across + 0.35
        beach_profile = np.where(
            u_s < 0.0,
            a_depth * (1.0 - np.exp(np.maximum(-8.0, u_s * 3.8))),
            3.8 * np.tanh(u_s * 1.9) + np.maximum(0.0, u_s - 0.6) * 5.2,
        )
        blend = np.clip(envelope * 1.35, 0.0, 1.0)
        h = h * (1.0 - blend) + beach_profile * blend

        local_beach = np.clip(np.exp(-u_along ** 2 * 1.15) * (1.0 - np.clip((np.abs(u_s - 0.12) - 0.65) / 0.55, 0.0, 1.0)), 0.0, 1.0)
        beach_mask = np.maximum(beach_mask, local_beach)

    # 8. Wave-Cut Sheer Sea Cliffs along Exposed Rocky Headlands (outside sandy beaches & harbor)
    non_beach = np.clip(1.0 - beach_mask * 1.35, 0.0, 1.0)
    harbor_zone = np.exp(-((x - HARBOR_QUAY_X) / 210.0) ** 2 - ((z - HARBOR_QUAY_Z) / 180.0) ** 2)
    cliff_allow = non_beach * np.clip(1.0 - harbor_zone * 1.3, 0.0, 1.0)

    cliff_zone = np.exp(-((h - 9.0) / 14.0) ** 2) * cliff_allow
    t_coast = np.clip((h + 2.0) / 24.0, 0.0, 1.0)
    # Sharpen transition through h=0..18m into steep rocky bluff topped by undulating grassy plateau
    steep_profile = -2.0 + np.where(t_coast < 0.45, t_coast * 1.68, 0.756 + (t_coast - 0.45) * 0.44) * 28.0
    h = h * (1.0 - cliff_zone * 0.68) + steep_profile * (cliff_zone * 0.68)

    # 9. Sculpt Open-Sea Port de Kerrera Cove & Natural Gently Rising Village Hillside
    def smoothstep(e0, e1, v):
        t = np.clip((v - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    # Apply harbor village shelf FIRST so the waterfront plateau rises naturally from 2.85 m up the village hillside
    z_vill = 1.0 - smoothstep(105.0, 165.0, np.abs(z - HARBOR_QUAY_Z))
    x_vill_in = smoothstep(HARBOR_QUAY_X - 10.0, HARBOR_QUAY_X - 4.0, x)
    x_vill_out = 1.0 - smoothstep(615.0, 695.0, x)
    w_vill = z_vill * x_vill_in * x_vill_out

    dx_hill = np.maximum(0.0, x - (HARBOR_QUAY_X + 24.0))
    hill_profile = (
        2.85
        + smoothstep(0.0, 125.0, dx_hill) * 18.5
        + fbm2(x, z, 0.022, 2, 101) * 0.65 * smoothstep(15.0, 65.0, dx_hill)
    )
    h = h * (1.0 - w_vill) + hill_profile * w_vill

    # Deep open-sea SW harbor basin carved SECOND so transition (-9 m -> +2.85 m) stays inside the SeaWall footprint
    z_basin = 1.0 - smoothstep(95.0, 175.0, np.abs(z - HARBOR_QUAY_Z))
    x_basin_in = smoothstep(-280.0, 340.0, x)
    x_quay_stop = 1.0 - smoothstep(HARBOR_QUAY_X - 6.0, HARBOR_QUAY_X - 2.0, x)
    w_basin = z_basin * x_basin_in * x_quay_stop
    basin_target = np.where(x < 330.0, -17.0, -9.0)
    h = np.where(w_basin > 0.01, h * (1.0 - w_basin) + basin_target * w_basin, h)

    # Wide southern/SW navigable exit corridor out toward the main Sound
    z_exit = 1.0 - smoothstep(130.0, 230.0, np.abs(z - (-740.0)))
    x_exit = (1.0 - smoothstep(320.0, 445.0, x)) * smoothstep(20.0, 180.0, x)
    w_exit = z_exit * x_exit
    h = np.where(w_exit > 0.01, np.minimum(h, -15.5) * w_exit + h * (1.0 - w_exit), h)

    beach_mask *= (1.0 - np.clip(w_vill + w_basin, 0.0, 1.0))

    # 10. Guarantee Deep Open Spawn at Sound center (0, 0) & outer open horizon borders
    dist_spawn2 = x * x + z * z
    s_spawn = np.exp(-np.minimum(dist_spawn2 / (220.0 ** 2), 20.0))
    h = np.minimum(h, -22.0) * s_spawn + h * (1.0 - s_spawn)

    r_edge = np.maximum(np.abs(x), np.abs(z))
    edge_t = np.clip((r_edge - 2750.0) / 450.0, 0.0, 1.0)
    h = h * (1.0 - edge_t) + (-30.0) * edge_t

    # Compute exact finite-difference slope -> cliff mask
    cell = (WORLD_HALF * 2.0) / (RES - 1)
    gy, gx = np.gradient(h, cell, cell)
    slope = np.hypot(gx, gy)
    cliff_mask = np.clip((slope - 0.22) / 0.34, 0.0, 1.0) * (1.0 - beach_mask * 0.9) * (1.0 - w_vill * 0.85)

    # Encode RGBA 1024x1024 PNG (keep Alpha=255 opaque so HTML5 Canvas drawImage never premultiplies/corrupts RGB!)
    norm_h = np.clip((h - MIN_H) / (MAX_H - MIN_H), 0.0, 1.0)
    val16 = np.round(norm_h * 65535.0).astype(np.uint16)
    r_chan = ((val16 >> 8) & 0xFF).astype(np.uint8)
    g_chan = (val16 & 0xFF).astype(np.uint8)
    b_chan = np.round(np.clip(beach_mask, 0.0, 1.0) * 255.0).astype(np.uint8)
    a_chan = np.full(h.shape, 255, dtype=np.uint8)

    rgba = np.stack([r_chan, g_chan, b_chan, a_chan], axis=-1)
    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, mode="RGBA").save(OUT_PNG, compress_level=6)

    # Helper to sample exact generated height for reporting & cottage foundation grounding
    def sample_h(wx_pt: float, wz_pt: float) -> float:
        fx = (wx_pt + WORLD_HALF) / (WORLD_HALF * 2.0) * (RES - 1)
        fz = (wz_pt + WORLD_HALF) / (WORLD_HALF * 2.0) * (RES - 1)
        ix0 = max(0, min(RES - 2, int(math.floor(fx))))
        iz0 = max(0, min(RES - 2, int(math.floor(fz))))
        tx = fx - ix0
        tz = fz - iz0
        return float(
            h[iz0, ix0] * (1 - tx) * (1 - tz)
            + h[iz0, ix0 + 1] * tx * (1 - tz)
            + h[iz0 + 1, ix0] * (1 - tx) * tz
            + h[iz0 + 1, ix0 + 1] * tx * tz
        )

    # Export height grid for Port de Kerrera cottages, lanes & terrace walls (local offsets relative to quayX, quayZ)
    harbor_meta = {
        "quayX": HARBOR_QUAY_X,
        "quayZ": HARBOR_QUAY_Z,
        "sampleStep": 4.0,
        "lzMin": -116.0,
        "heights": {},
    }
    for lx in range(-4, 156, 4):
        row = []
        for lz in range(-116, 117, 4):
            row.append(round(sample_h(HARBOR_QUAY_X + lx, HARBOR_QUAY_Z + lz), 3))
        harbor_meta["heights"][str(lx)] = row
    HARBOR_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(HARBOR_JSON, "w") as f:
        json.dump(harbor_meta, f)

    print(f"Saved {OUT_PNG.relative_to(ROOT)} ({OUT_PNG.stat().st_size // 1024} KB)")
    print(f"  Beach pixels (>0.25): {int(np.sum(beach_mask > 0.25))}, Steep cliff pixels (>0.45): {int(np.sum(cliff_mask > 0.45))}")
    for name, px, pz in [
        ("Port (Ponton berth)", 428.0, -955.2),
        ("Port Exit WSW", 280.0, -880.0),
        ("Anse aux Sapins", -310.0, -1480.0),
        ("Crique des Galets", 560.0, -1920.0),
        ("Plage de Skye", 1160.0, 560.0),
        ("Loch Émeraude", -130.0, -2460.0),
        ("Large (Sous voiles)", 30.0, 140.0),
        ("Cap du Phare hill", -620.0, -820.0),
    ]:
        print(f"  {name:24s} -> elev = {sample_h(px, pz):6.2f} m")


if __name__ == "__main__":
    main()
