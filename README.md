# 🚴 BikeTourPlanner

[![Routing: BRouter 1.7](https://img.shields.io/badge/Routing-BRouter%201.7%20(brouter)-1f6feb.svg)](https://github.com/punkueberfall/BikeTourPlanner/tree/brouter)
[![Frontend: TypeScript + React](https://img.shields.io/badge/Frontend-TypeScript%20%2B%20React-3178c6.svg)](web/package.json)
[![Region: Worldwide (.rd5)](https://img.shields.io/badge/Region-Worldwide%20(.rd5)-2e7d32.svg)](#-quick-start--self-hosting)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Docker%20NAS%20%7C%20Windows-10b981.svg)](#-quick-start--self-hosting)

**Free, privacy-first, open-source self-hosted bike route planner** — draw a rough line and get a real cycling route, or set distance and climbing limits to discover routes in every direction, complete with an interactive elevation panorama, FTP-based climb times, tour history, yearly statistics, and an installable offline-ready PWA (German UI).

> **Active Engine — BRouter 1.7.11 ([`brouter` branch](https://github.com/punkueberfall/BikeTourPlanner/tree/brouter)):** Uses **BRouter 1.7.11** with worldwide 5×5° `.rd5` tiles (zero graph import, direct Portainer Git build, port `8788` / `3001`). The `main` branch still keeps the earlier **GraphHopper 11** (Steiermark) setup runnable side by side on port `8787` / `3000`.

> **English summary below** · [Zur deutschen Anleitung springen](#-deutsch--funktionen--self-hosting) · [Roadmap & History](docs/ROADMAP.md) · [Architecture Review](docs/architecture-review-and-roadmap.md) · [Wiki](https://github.com/punkueberfall/BikeTourPlanner/wiki)

---

## Screenshots

![BikeTourPlanner — Freehand line across Graz, routed bike track and elevation panorama](docs/planen.jpg)

| Route Suggestions (Gravel Loops) | Elevation Panorama & Climb Analysis |
| :---: | :---: |
| ![Four gravel loop suggestions ranked on the map](docs/finden.jpg) | ![Elevation panorama with numbered climbs and FTP riding times](docs/profil.jpg) |

| Yearly Cycling Statistics | Mobile PWA (Bottom-Sheet Planner) |
| :---: | :---: |
| ![Running yearly total compared against last year](docs/statistik.jpg) | <img src="docs/mobil.jpg" alt="Planner on a smartphone" width="260"> |

---

## Why BikeTourPlanner?

- **100% Self-Hosted & Worldwide Coverage:** Runs on your home NAS via Portainer/Docker Compose or locally on your PC — no accounts, no cloud tracking, no subscriptions. With **BRouter** (`brouter` branch), drop in any 5×5° `.rd5` tiles with zero import step (Europe ~3 GB, world ~9.4 GB). Saved tours live in browser IndexedDB with full JSON backup & restore.
- **Sketch-to-Route & Tap-to-Route:** Draw freehand with mouse, pen, or one finger (two fingers pan/zoom), or tap exact waypoints. Drag points to adjust, tap again to remove, and tune a single **fidelity slider** between good roads and hugging your line — with automatic dead-end detour pruning.
- **Smart Route Discovery:** Generate **Loop**, **Out & Back**, or **One-Way** suggestions across 12 compass headings and round/narrow ellipse shapes, automatically length-corrected and ranked by distance, climbing, retraced overlap, and ride-type fit.
- **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* — combined with way filters (*avoid busy roads*, *side roads only*, *max cycleway*, *cycleways only*) and honest percentage reporting whenever *"only"* is not locally possible.
- **Elevation Panorama & Physics Time Model:** Interactive ridge panorama with numbered climbs (≥ 50 m gain, ≥ 3 % grade), live rider scrub synced to the map (incl. 3D Tilezen relief), and power-balance riding times from your **FTP** and **weight** (gravity, rolling resistance, aerodynamic drag).
- **Tours, Statistics & Export:** Log rides, import recorded GPX tracks, compare year-to-date kilometres and elevation against last year, and export via GPX download, Web Share Sheet, or one-click handoff to **Komoot** and **Garmin Connect**.
- **Offline-Ready PWA:** Saved tours, elevation profiles, statistics, and GPX export continue working without the routing server, and visited map/terrain tiles stay cached.

---

## Quick Start & Self-Hosting

### Option A — Docker / Portainer / NAS with BRouter (`brouter` branch — Recommended)

[`nas/Dockerfile`](https://github.com/punkueberfall/BikeTourPlanner/blob/brouter/nas/Dockerfile) builds **BRouter 1.7.11** (`eclipse-temurin:21-jre-jammy`, ~1 GB heap) and **nginx** (`nginx:stable-alpine`) directly from GitHub — nothing needs to be copied manually to the NAS:

1. In Portainer: **Stacks → Add stack**, name `biketourplanner-brouter`, build method **Repository**.
2. Repository URL: `https://github.com/punkueberfall/BikeTourPlanner`, reference `refs/heads/brouter`, compose path `nas/docker-compose.yml`.
3. **Deploy the stack.** Available on port **`8788`**.

On first boot, `nas/routing.sh` downloads the configured `TILES` (1.5 GB default covering Western/Central Europe + Taiwan) into a persistent Docker volume in the background — each region works as soon as its tile arrives. Update anytime via **Pull and redeploy** (tiles persist).

Without Portainer:

```sh
git clone -b brouter https://github.com/punkueberfall/BikeTourPlanner.git
cd BikeTourPlanner
docker compose -f nas/docker-compose.yml up -d --build
```

> **Tip (HTTPS & Access Protection):** PWA installation and Geolocation require HTTPS (or `localhost`). Put your NAS behind a **Cloudflare Tunnel** pointing to `http://<nas>:8788` and protect the hostname with **Cloudflare Zero Trust Access** (free up to 50 users). The app has no built-in login; when an Access session expires, it redirects cleanly through `/brouter/login` while keeping your current draft.

### Option B — Local Windows Setup with BRouter (`brouter` branch)

Requires Windows, **Node 20+**, ~1 GB free disk plus `.rd5` tiles, ~2 GB free RAM (no global JDK or Docker needed):

```powershell
git clone -b brouter https://github.com/punkueberfall/BikeTourPlanner.git
cd BikeTourPlanner

# 1. Portable Temurin JDK 21 + BRouter 1.7.11 -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip" -OutFile routing/vendor/brouter.zip
Expand-Archive routing/vendor/brouter.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/brouter.zip

# 2. Map tiles -> routing/data/segments/ (example: Austria, ~320 MB, no import)
mkdir routing/data/segments
foreach ($tile in 'E10_N45', 'E15_N45') {
    Invoke-WebRequest "https://brouter.de/brouter/segments4/$tile.rd5" -OutFile "routing/data/segments/$tile.rd5"
}

# 3. Frontend deps & 1-click launch
cd web; npm install; cd ..
./Starten.cmd
```

Double-clicking **`Starten.cmd`** launches BRouter (`http://localhost:17777`) and the web app (`http://localhost:3001`). For separate development servers, run `cd routing && ./serve.ps1` and `cd web && npm run dev`.

### Option C — GraphHopper 11 Version (`main` branch, Steiermark / Graz)

The `main` branch runs **GraphHopper 11** locally (`Starten.cmd` on port `3000`, GraphHopper on `8989`) or on a NAS (`nas/start.sh` on port `8787`) with street names in the point list and a single-region `.osm.pbf` import (~6 GB RAM on first import).

<details>
<summary>Show GraphHopper 11 first-time setup &amp; NAS packing steps (<code>main</code> branch)</summary>

```powershell
# 1. Portable Temurin JDK 21 + GraphHopper 11 JAR -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://repo1.maven.org/maven2/com/graphhopper/graphhopper-web/11.0/graphhopper-web-11.0.jar" -OutFile routing/vendor/graphhopper-web-11.0.jar

# 2. Steiermark (Graz) OSM extract -> routing/data/
mkdir routing/data
Invoke-WebRequest "http://download.openstreetmap.fr/extracts/europe/austria/steiermark.osm.pbf" -OutFile routing/data/steiermark.osm.pbf

# 3. Frontend deps & start
cd web; npm install; cd ..
./Starten.cmd
```

For a NAS deployment on `main`, build and pack `nas/`, `web/dist/`, `routing/config.yml`, `routing/custom_models/`, `graphhopper-web-11.0.jar`, and `routing/data/graph-cache/`, copy to the NAS, and run `sudo sh start.sh` (answers on port `8787`).

</details>

---

## 🇩🇪 Deutsch — Funktionen & Self-Hosting

Ein kostenloser, datenschutzfreundlicher **Open-Source-Radroutenplaner zum Selbst-Hosten** — aktiv auf dem [`brouter`-Branch](https://github.com/punkueberfall/BikeTourPlanner/tree/brouter) mit lokalem **BRouter 1.7.11** (weltweite `.rd5`-Kacheln ohne Karten-Import, direkter Portainer-Build), Freihand-Skizzenrouting, automatischer Routensuche nach Distanz & Höhenmetern, interaktivem Höhenpanorama, FTP-Fahrzeitmodell und installierbarer PWA. *(Auf `main` läuft die frühere GraphHopper-11-Version weiterhin parallel.)*

> **Self-Host First:** Routing läuft komplett auf deinem NAS (Portainer/Docker Compose) oder PC, gespeicherte Touren liegen lokal in der Browser-IndexedDB (inkl. JSON-Backup). Ohne Routing-Server funktionieren gespeicherte Touren, Höhenprofile, Statistik und GPX-Export weiterhin offline.

### Highlights

- **Weltweite `.rd5`-Kacheln ohne Import (`brouter`):** Jede Kachel deckt 5×5° ab (benannt nach der Südwest-Ecke, z. B. `E15_N45` für die Steiermark). Neue Regionen einfach von [brouter.de/brouter/segments4/](https://brouter.de/brouter/segments4/) laden bzw. über `TILES` in Portainer setzen — kein stundenlanger Import, kein Neustart nötig.
- **7 Fahrtypen & 5 Wege-Profile:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* kombiniert mit *Viel befahrene Straßen meiden* (inkl. BRouter-Verkehrsschätzung), *Nur Nebenstraßen*, *So viel Radweg wie möglich* oder *Nur Radweg* (inkl. ehrlicher Prozentangabe).
- **Selbst zeichnen oder tippen:** Freihand-Skizze per Maus, Stift oder Finger (zwei Finger verschieben/zoomen die Karte) oder exakte Wegpunkte. Ein einziger Regler steuert zwischen guten Straßen und genauer Linienfolge; Sackgassen-Abstecher werden automatisch abgeschnitten.
- **Strecke finden:** Rundkurs, Hin & zurück oder Nur hin mit Unter- und Obergrenze für Länge und Höhenmeter; sucht in 12 Himmelsrichtungen (runde & schmale Schleifen), korrigiert die Distanz und liefert bis zu 4 abwechslungsreiche Vorschläge.
- **Höhenpanorama & Anstiege:** Interaktives Bergpanorama mit nummerierten Anstiegen (≥ 50 Hm, ≥ 3 % Schnitt), abfahrbarem Fahrer-Marker und physikalischer Fahrzeitschätzung aus deiner **FTP** und deinem **Gewicht**.
- **Touren, Statistik & Export:** Touren speichern, als gefahren markieren, GPX importieren, Jahresverlauf gegen das Vorjahr vergleichen, als GPX teilen oder direkt an **Komoot** und **Garmin Connect** übergeben.

### Tests & Checks lokal ausführen

```powershell
cd web
npm test                  # Unit-Tests (Vitest: 38 auf brouter, 36 auf main)
npm run build             # TypeScript-Check + Produktions-Build + PWA Service Worker
npm run test:live         # 19 Live-Routing-Tests gegen laufenden Routing-Server
npm run check             # Headless-Chrome-E2E: GPX, Undo, Offline, Install, Touch
npm run screenshots       # Erzeugt docs/*.jpg neu (benötigt Server + Preview + Chrome)
```

---

## Architecture & How It Routes

```text
routing/        Local routing engine (BRouter 1.7.11 + ride.brf on brouter · GraphHopper 11 on main)
web/            Vite 8 + React 19 + TypeScript + MapLibre GL + vite-plugin-pwa
nas/            Docker Compose stack (Portainer multi-stage Dockerfile on brouter · nginx + routing)
docs/           Screenshots, Roadmap, Architecture Review & UI Design Review
Starten.cmd     1-click Windows launcher (start.ps1)
```

- **Sketch-to-Route (`web/src/lib/sketch.ts` & `routing.ts`):** Freehand strokes are simplified and sampled into waypoints whose density is controlled by the fidelity slider (`6 km` down to `1.3 km` spacing on `brouter`). BRouter prunes dead-end detours (`correctMisplacedViaPoints=1`) and `fetchRoute()` strips unreachable interior waypoints automatically.
- **Single Tunable Profile (`routing/profiles/ride.brf`):** Every request overrides cost multipliers via `profile:<name>=<value>` (`Costs` in `rideTypes.ts`) on a single profile.
- **Route Discovery (`web/src/lib/suggest.ts`):** Probes 12 compass headings (and two ellipse widths for loops), iteratively adjusts air-line size toward target distance (dropping lake detours at `> 2×` target), and ranks candidates by length/climbing fit, retraced-road share, and ride-type/way mismatch with ≥ 45° directional diversity.
- **Physics & Elevation (`web/src/lib/profile.ts`):** Resamples coordinates onto the router's distance, smooths elevation noise over ~100 m, detects climbs, and solves power balance (gravity + rolling resistance + aerodynamic drag, still air, no breaks) per segment.

See the full **[Architecture Review](docs/architecture-review-and-roadmap.md)**, **[Roadmap](docs/ROADMAP.md)**, and **[Wiki](https://github.com/punkueberfall/BikeTourPlanner/wiki)** for system diagrams, bundle metrics, security assessment, and tracked issues (`#1`–`#11`).

---

## Data Sources / Datenquellen

- **Routing & Map Data:** [BRouter](https://brouter.de/) (MIT, `brouter` branch) / [GraphHopper](https://www.graphhopper.com/) (Apache-2.0, `main` branch) over [OpenStreetMap](https://www.openstreetmap.org/) data (ODbL)
- **Elevation & 3D Terrain:** SRTM (embedded in `.rd5` segments / GraphHopper) and [Tilezen Joerd](https://github.com/tilezen/joerd) Terrarium tiles (MapLibre 3D relief)
- **Vector Map Tiles:** [OpenFreeMap](https://openfreemap.org/) © OpenMapTiles, data © OpenStreetMap contributors
- **Typography & Icons:** Barlow & Barlow Condensed (SIL OFL 1.1), Lucide Icons (ISC) — see [`NOTICE`](NOTICE)

---

## Security & Configuration / Sicherheit & Konfiguration

BikeTourPlanner has **no built-in authentication** — it is designed for `localhost`, a private LAN, or behind an authenticating reverse proxy (such as **Cloudflare Zero Trust Access**). On `brouter`, `nas/nginx.conf` exposes only `location = /brouter` (blocking BRouter profile uploads) and `nas/Dockerfile` verifies the BRouter download with `sha256sum`. Do not expose ports `8787`/`8788` directly to the public internet without access control.

| Variable | Default | Branch | Purpose / Wirkung |
| --- | --- | :---: | --- |
| `TILES` | Western/Central EU + Taiwan | `brouter` | Space-separated 5×5° BRouter `.rd5` tiles auto-downloaded on NAS startup. |
| `MAX_SECONDS` | `20` | `brouter` | Per-route BRouter time limit in seconds on NAS (`8 s` locally in `serve.ps1`). |
| `BIKETOUR_PORT` | `8788` / `8787` | both | Host HTTP port exposed by nginx (`8788` on `brouter`, `8787` on `main`). |
| `BROUTER_HEAP` / `GH_HEAP` | `2g` / `6g` | `brouter` / `main` | Local `routing/serve.ps1` JVM heap size (`-Xmx`). |
| `BROUTER_URL` / `GH_URL` | `localhost:17777` / `:8989` | `brouter` / `main` | Upstream routing target for Vite proxy and `test:live`. |
| `PORT` | `3000` (`3001` via `Starten.cmd`) | `brouter` | Local Vite dev/preview port. |
| `APP_URL` / `CHROME_PATH` | `http://localhost:3000` / Chrome | both | Overrides for headless Chrome scripts (`check.mjs`, `screenshots.mjs`). |

---

## Contributing

- Domain logic lives in [`web/src/lib/`](web/src/lib/) and must stay free of React imports.
- Ride types and way preferences are centrally defined in [`web/src/lib/rideTypes.ts`](web/src/lib/rideTypes.ts).
- Check the [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues) and [Roadmap](docs/ROADMAP.md) before starting larger changes, and run `cd web && npm test && npm run build` before opening a PR.

---

## ⚠️ Disclaimer (Road Safety)

All routed paths, surface classifications, elevation profiles, and riding-time estimates are derived from OpenStreetMap, SRTM elevation data, and a simplified power model without guarantee. Road conditions, closures, traffic, and weather change constantly — always obey local traffic laws and ride with caution. **Use at your own risk** (see [`LICENSE`](LICENSE)).

---

## License / Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
