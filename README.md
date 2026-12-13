# Sailing Up — Classic Yacht Sailing Simulator

⛵ **Play Live in Your Browser:** **[https://tallyho.demartinenchile.com/](https://tallyho.demartinenchile.com/)** *(Desktop or laptop recommended for best graphics and sailing controls; also runs on phones & tablets)*

![Johanna Lucretia sailing in the turquoise waters of St Barths](docs/screenshots/johanna-lucretia-caribbean.jpg)

An open-source 3D WebGL / Three.js classic yacht sailing simulator featuring real hydro-aerodynamic physics, 3D Perlin-Worley volumetric clouds, live Open-Meteo real-time weather & NOAA astronomical sun, and 8 iconic classic sailing yachts across 4 sea areas.

## Screenshots

| *Jolie Brise* under Storm Clouds | Dawn Navigation Lights (Caribbean) |
| :---: | :---: |
| ![Jolie Brise sailing under brooding storm clouds](docs/screenshots/jolie-brise-storm.jpg) | ![Dawn navigation lights reflecting on calm Caribbean water](docs/screenshots/caribbean-dawn-navlights.jpg) |

| Live Real-Time Weather at Fastnet (Ireland) |
| :---: |
| ![Pen Duick heeling at 20 degrees in live Fastnet overcast weather](docs/screenshots/fastnet-live-weather.jpg) |

## Highlights
- **8 Classic Yachts:** *Tally Ho*, *Jolie Brise*, *Tuiga*, *The Lady Anne*, *Pen Duick*, *La Goleta*, *Johanna Lucretia*, and *La Belle Poule* — with animated gaff/topsail/spinnaker rigs, backlit sails, and realistic shroud & running-backstay dynamics.
- **4 Sea Areas:** Fastnet Rock & Baltimore (Ireland), The Solent (UK), Port Kerrera / Oban (Scotland), and St Barths / St Martin (Caribbean) — with sculpted regional anchored fleets and wind-swaying 3D coastal forests & palms.
- **Ocean & Sky Engine:** 10-wave short-crested Gerstner ocean with spilling breakers, Beaufort whitecaps, planar reflections, 3D Perlin-Worley volumetric raymarched clouds (7 meteorological genera), and live Open-Meteo real-time weather + NOAA solar positioning.
- **Multiplayer & Regattas:** Real-time WebSocket fleet sailing & Solent regatta courses.

## Development
```bash
npm install
npm run dev
```

## Production Build
```bash
npm run build
```

## License
Released under the **GNU General Public License v2.0 (GPL-2.0)** — see [LICENSE](./LICENSE).
