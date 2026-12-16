# Sailing Up — Classic Yacht Sailing Simulator

⛵ **Play Live in Your Browser:** **[https://tallyho.demartinenchile.com/](https://tallyho.demartinenchile.com/)**  
🎮 **Play or Download (Windows & Linux) on itch.io:** **[https://phdemartin.itch.io/sailing-up](https://phdemartin.itch.io/sailing-up)**  
*(Desktop or laptop recommended for best graphics and sailing controls; also runs on phones & tablets)*

![Johanna Lucretia sailing in the turquoise waters of St Barths](docs/screenshots/johanna-lucretia-caribbean.jpg)

An open-source 3D WebGL / Three.js historic sailing simulator featuring real hydro-aerodynamic physics, 3D Perlin-Worley volumetric clouds, live Open-Meteo real-time weather & NOAA astronomical sun, and 11 iconic classic yachts & tall ships across 4 real coastal sea areas.

## Screenshots

| *Jolie Brise* under Storm Clouds | Dawn Navigation Lights (Caribbean) |
| :---: | :---: |
| ![Jolie Brise sailing under brooding storm clouds](docs/screenshots/jolie-brise-storm.jpg) | ![Dawn navigation lights reflecting on calm Caribbean water](docs/screenshots/caribbean-dawn-navlights.jpg) |

| Live Real-Time Weather at Fastnet (Ireland) |
| :---: |
| ![Pen Duick heeling at 20 degrees in live Fastnet overcast weather](docs/screenshots/fastnet-live-weather.jpg) |

## Highlights
- **11 Historic Vessels:** *Tally Ho* (1910), *Jolie Brise* (1913), *Tuiga* (1909), *The Lady Anne* (1912), *Pen Duick* (1898), *La Goleta*, *Johanna Lucretia* (1945), *La Belle Poule* (1932), *Duyfken* (1606, Dutch VOC jacht), *L'Hermione* (1779, 1:1 scale French frigate), and *HMS Victory* (1765, 1:1 scale 104-gun First-Rate Ship of the Line) — with direct-click individual sail management and animated gaff, topsail, square-rig, staysail & spinnaker physics.
- **4 Sea Areas:** Fastnet Rock & Baltimore (Ireland), The Solent (UK), Port Kerrera / Oban (Scotland), and St Barths / St Martin (Caribbean) — with sculpted regional anchored fleets and wind-swaying 3D coastal forests & palms.
- **Ocean & Sky Engine:** 10-wave short-crested Gerstner ocean with spilling breakers, Beaufort whitecaps, planar reflections, 3D Perlin-Worley volumetric raymarched clouds (7 meteorological genera), and live Open-Meteo real-time weather + NOAA solar positioning.
- **Multiplayer & Regattas:** Real-time WebSocket fleet sailing & Solent regatta courses.

## Download & Run Locally (ZIP Release)
You can download a ready-to-use archive from the **[Releases page](https://github.com/phdemartin/sailing-up/releases/latest)**:

### Option 1 — Run from Source ZIP (`npm run dev`)
Requires [Node.js](https://nodejs.org/) (v18+).
1. Download **`sailing-up-v1.0.0-source.zip`** from the latest release and unzip it.
2. Open a terminal inside the extracted folder and run:
```bash
npm install
npm run dev
```
3. Open the local URL shown in the terminal (usually `http://localhost:5173/`).

### Option 2 — Serve Pre-Built Static ZIP (No Build Required)
1. Download **`sailing-up-v1.0.0-dist.zip`** and unzip it.
2. Serve the extracted folder with any local or web server (nginx, Caddy, Apache, Node, or Python):
```bash
npx serve .
# or with Python:
python3 -m http.server 8080
```
3. Open `http://localhost:3000/` (or `http://localhost:8080/`) in your browser.

## Development (from Git)
```bash
git clone https://github.com/phdemartin/sailing-up.git
cd sailing-up
npm install
npm run dev
```

## Production Build
```bash
npm run build
```

## License
Released under the **GNU General Public License v2.0 (GPL-2.0)** — see [LICENSE](./LICENSE).
