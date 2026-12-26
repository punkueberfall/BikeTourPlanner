# 🚴 BikeTourPlanner

[![Routing: GraphHopper 11](https://img.shields.io/badge/Routing-GraphHopper%2011-1f6feb.svg)](routing/config.yml)
[![Frontend: TypeScript + React](https://img.shields.io/badge/Frontend-TypeScript%20%2B%20React-3178c6.svg)](web/package.json)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Windows%20%7C%20Docker%20NAS-10b981.svg)](#-quick-start--self-hosting)

**Free, privacy-first, open-source self-hosted bike route planner** — draw a rough line and get a real cycling route, or set distance and climbing limits to discover routes in every direction, complete with an interactive elevation panorama, FTP-based climb times, tour history, yearly statistics, and an installable offline-ready PWA (German UI).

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

- **100% Self-Hosted & Private:** Runs locally on your PC or on your home NAS via Docker Compose — no accounts, no cloud tracking, no subscriptions. Saved tours live in browser IndexedDB with full JSON backup & restore.
- **Sketch-to-Route & Tap-to-Route:** Draw freehand with mouse, pen, or one finger (two fingers pan/zoom), or tap exact waypoints. Drag points to adjust, tap again to remove, and tune a single **fidelity slider** between good roads and hugging your drawn line — with automatic dead-end spur pruning.
- **Smart Route Discovery:** Generate **Loop**, **Out & Back**, or **One-Way** suggestions across 12 compass headings and round/narrow ellipse shapes, automatically length-corrected and ranked by distance, climbing, retraced overlap, and ride-type fit.
- **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* — each tunes GraphHopper custom-model priority rules, suggestion ranking, rolling resistance, and FTP effort. Combine with way filters (*avoid busy roads*, *side roads only*, *max cycleway*, *cycleways only*) with honest percentage reporting.
- **Elevation Panorama & Physics Time Model:** Interactive ridge panorama with numbered climbs (≥ 50 m gain, ≥ 3 % grade), live rider scrub synced to the map, and power-balance riding times from your **FTP** and **weight** (gravity, rolling resistance, aerodynamic drag).
- **Tours, Statistics & Export:** Log rides, import recorded GPX tracks, compare year-to-date kilometres and elevation against last year, and export via GPX download, Web Share Sheet, or one-click handoff to **Komoot** and **Garmin Connect**.
- **Offline-Ready PWA:** Saved tours, elevation profiles, statistics, and GPX export continue working without the routing server, and visited map/terrain tiles stay cached.

---

## Quick Start & Self-Hosting

### Prerequisites (Local PC)

- Windows, **Node 20+**, ~2 GB free disk, ~6 GB free RAM for the one-time OSM graph import.
- No Docker, no admin rights, and no global JDK required on Windows — a portable Temurin JDK 21 lives in `routing/vendor/`.

### First-Time Setup (Downloads)

Large binaries and map data are git-ignored (`routing/vendor/`, `routing/data/`, `web/node_modules/`):

```powershell
# 1. Portable Temurin JDK 21 + GraphHopper 11 server JAR -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://repo1.maven.org/maven2/com/graphhopper/graphhopper-web/11.0/graphhopper-web-11.0.jar" -OutFile routing/vendor/graphhopper-web-11.0.jar

# 2. Steiermark (Graz) OSM extract -> routing/data/
mkdir routing/data
Invoke-WebRequest "http://download.openstreetmap.fr/extracts/europe/austria/steiermark.osm.pbf" -OutFile routing/data/steiermark.osm.pbf

# 3. Frontend dependencies
cd web; npm install; cd ..
```

### Option A — 1-Click Local Start (Windows)

Double-click **`Starten.cmd`**. It starts GraphHopper, builds the frontend, launches the preview server on `http://localhost:3000`, and opens the browser. Closing the window stops both servers. First import takes a few minutes; subsequent starts take ~10 seconds.

### Option B — Separate Development Servers

```powershell
# Terminal 1 — GraphHopper routing engine on http://localhost:8989
cd routing
./serve.ps1

# Terminal 2 — Vite dev server (live reload) or preview (with PWA Service Worker) on http://localhost:3000
cd web
npm run dev
# or: npm run build; npm run preview
```

### Option C — Docker Compose / Portainer / NAS

`nas/` packages **GraphHopper** (`eclipse-temurin:21-jre-jammy`, ~1 GB heap) and **nginx** (`nginx:stable-alpine`) into two lightweight containers (~1.2 GB RAM, < 1 GB disk). Run the one-time map import on your PC first, then pack the deployment folder:

```powershell
cd web; npm run build; cd ..
$out = "$env:TEMP\biketourplanner"
Remove-Item $out -Recurse -ErrorAction Ignore
mkdir $out\routing\data, $out\routing\logs
Copy-Item nas\* $out
Copy-Item web\dist $out\web -Recurse
Copy-Item routing\config.yml, routing\custom_models $out\routing -Recurse
Copy-Item routing\vendor\graphhopper-web-11.0.jar $out\routing\graphhopper.jar
Copy-Item routing\data\graph-cache $out\routing\data -Recurse
```

Copy that folder to your NAS and start it:

```sh
sudo sh start.sh
# Custom directory or port:
sudo BIKETOUR_DIR=/path BIKETOUR_PORT=9000 sh start.sh
```

Available at `http://<nas>:8787` (and visible as the `biketourplanner` stack in Portainer / Container Manager).

> **Tip (HTTPS & Access Protection):** PWA installation and Geolocation require HTTPS (or `localhost`). Put your NAS behind a **Cloudflare Tunnel** pointing to `http://<nas>:8787` and protect the hostname with **Cloudflare Zero Trust Access** (free up to 50 users). The app has no built-in login; when an Access session expires, it automatically redirects cleanly through `/gh/login` while preserving your current draft.

---

## 🇩🇪 Deutsch — Funktionen & Self-Hosting

Ein kostenloser, datenschutzfreundlicher **Open-Source-Radroutenplaner zum Selbst-Hosten** — mit lokalem GraphHopper-11-Server, Freihand-Skizzenrouting, automatischer Routensuche nach Distanz & Höhenmetern, interaktivem Höhenpanorama, FTP-Fahrzeitmodell und installierbarer PWA.

> **Self-Host First:** Routing läuft komplett auf deinem PC oder NAS (Docker Compose), gespeicherte Touren liegen lokal in der Browser-IndexedDB (inkl. JSON-Backup). Ohne Routing-Server funktionieren gespeicherte Touren, Höhenprofile, Statistik und GPX-Export weiterhin offline.

### Highlights

- **7 Fahrtypen & 5 Wege-Profile:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* kombiniert mit *Viel befahrene Straßen meiden*, *Nur Nebenstraßen*, *So viel Radweg wie möglich* oder *Nur Radweg* (inkl. ehrlicher Prozentangabe, wenn „Nur …“ lokal nicht durchgehend möglich ist).
- **Selbst zeichnen oder tippen:** Freihand-Skizze per Maus, Stift oder Finger (zwei Finger verschieben/zoomen die Karte) oder exakte Wegpunkte mit Straßenname. Ein einziger Regler steuert zwischen guten Straßen und genauer Linienfolge — Sackgassen-Abstecher werden automatisch auf die Kreuzung zurückgezogen.
- **Strecke finden:** Rundkurs, Hin & zurück oder Nur hin mit Unter- und Obergrenze für Länge und Höhenmeter; sucht in 12 Himmelsrichtungen (runde & schmale Schleifen), korrigiert die Distanz und liefert bis zu 4 abwechslungsreiche Vorschläge.
- **Höhenpanorama & Anstiege:** Interaktives Bergpanorama mit nummerierten Anstiegen (≥ 50 Hm, ≥ 3 % Schnitt), abfahrbarem Fahrer-Marker und physikalischer Fahrzeitschätzung aus deiner **FTP** und deinem **Gewicht**.
- **Touren, Statistik & Export:** Touren speichern, als gefahren markieren, GPX importieren, Jahresverlauf gegen das Vorjahr vergleichen, als GPX teilen oder direkt an **Komoot** und **Garmin Connect** übergeben.

### Andere Region laden

Standardabdeckung ist **Steiermark (Graz)**. Für eine andere Region (z. B. [Ganz Österreich](https://download.geofabrik.de/europe/austria-latest.osm.pbf)):

1. Neue `.osm.pbf` in `routing/data/` ablegen.
2. `datareader.file` in [`routing/config.yml`](routing/config.yml) anpassen.
3. `routing/data/graph-cache` löschen und `routing/serve.ps1` neu starten.

### Tests & Checks lokal ausführen

```powershell
cd web
npm test                  # 36 Unit-Tests (Vitest)
npm run build             # TypeScript-Check + Produktions-Build + PWA Service Worker
npm run test:live         # 19 Live-Routing-Tests gegen laufenden GraphHopper-Server
npm run check             # Headless-Chrome-E2E: GPX, Undo, Offline, Install, Touch
npm run screenshots       # Erzeugt docs/*.jpg neu (benötigt Server + Preview + Chrome)
```

---

## Architecture & How It Routes

```text
routing/        Local GraphHopper 11 server (portable JDK + JAR, Landmarks/LM mode, SRTM)
web/            Vite + React 19 + TypeScript + MapLibre GL + vite-plugin-pwa
nas/            Docker Compose stack (GraphHopper JRE + nginx reverse proxy) + start.sh
docs/           Screenshots, Roadmap, Architecture Review & UI Design Review
Starten.cmd     1-click Windows launcher (start.ps1)
```

- **Sketch-to-Route (`web/src/lib/sketch.ts` & `routing.ts`):** Freehand strokes are simplified and sampled into waypoints surrounded by a buffered corridor polygon sent to GraphHopper as a request-time custom-model `area` (`!in_corridor` penalty). Flexible interior waypoints that trigger dead-end detours (`findSpurs`) are moved back to their junction.
- **Route Discovery (`web/src/lib/suggest.ts`):** Probes 12 compass headings (and two ellipse widths for loops), iteratively adjusts air-line size toward target distance, and ranks candidates by length/climbing fit, retraced-road share, and ride-type/way mismatch with ≥ 45° directional diversity.
- **Physics & Elevation (`web/src/lib/profile.ts`):** Resamples coordinates onto the router's distance, smooths SRTM noise over ~100 m, detects climbs, and solves power balance (gravity + rolling resistance + aerodynamic drag, still air, no breaks) per segment.

See the full **[Architecture Review](docs/architecture-review-and-roadmap.md)** and **[Wiki](https://github.com/punkueberfall/BikeTourPlanner/wiki)** for system diagrams, bundle metrics, security assessment, and tracked issues.

---

## Data Sources / Datenquellen

- **Routing & Map Data:** [GraphHopper](https://www.graphhopper.com/) (Apache-2.0) over [OpenStreetMap](https://www.openstreetmap.org/) data (ODbL)
- **Elevation & 3D Terrain:** SRTM (GraphHopper server) and [Tilezen Joerd](https://github.com/tilezen/joerd) Terrarium tiles (MapLibre 3D relief)
- **Vector Map Tiles:** [OpenFreeMap](https://openfreemap.org/) © OpenMapTiles, data © OpenStreetMap contributors
- **Typography & Icons:** Barlow & Barlow Condensed (SIL OFL 1.1), Lucide Icons (ISC) — see [`NOTICE`](NOTICE)

---

## Security & Configuration / Sicherheit & Konfiguration

BikeTourPlanner has **no built-in authentication** — it is designed for `localhost`, a private LAN, or behind an authenticating reverse proxy (such as **Cloudflare Zero Trust Access**). Do not expose port `8787` directly to the public internet without access control.

| Variable | Default | Purpose / Wirkung |
| --- | --- | --- |
| `GH_HEAP` | `6g` | Local `routing/serve.ps1` JVM heap size (`-Xmx`) for graph import & routing. |
| `GH_URL` | `http://localhost:8989` | GraphHopper upstream target for Vite dev/preview `/gh` proxy and `test:live`. |
| `BIKETOUR_DIR` | `/volume1/docker/biketourplanner` | NAS deployment target directory used by `nas/start.sh` and `docker-compose.yml`. |
| `BIKETOUR_PORT` | `8787` | Host HTTP port exposed by `biketourplanner-web` (nginx). |
| `APP_URL` | `http://localhost:3000` | Target URL for headless Chrome scripts (`check.mjs`, `screenshots.mjs`). |
| `CHROME_PATH` | `C:/Program Files/Google/Chrome/...` | Chrome binary override for E2E check & screenshot generation. |

---

## Contributing

- Domain logic lives in [`web/src/lib/`](web/src/lib/) and must stay free of React imports.
- Ride types and way preferences are centrally defined in [`web/src/lib/rideTypes.ts`](web/src/lib/rideTypes.ts) — all `multiply_by` priority factors must remain `<= 1` (required by GraphHopper Landmarks mode, verified by `routing.test.ts`).
- Check the [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues) and [Roadmap](docs/ROADMAP.md) before starting larger changes, and run `cd web && npm test && npm run build` before opening a PR.

---

## ⚠️ Disclaimer (Road Safety)

All routed paths, surface classifications, elevation profiles, and riding-time estimates are derived from OpenStreetMap, SRTM elevation data, and a simplified power model without guarantee. Road conditions, closures, traffic, and weather change constantly — always obey local traffic laws and ride with caution. **Use at your own risk** (see [`LICENSE`](LICENSE)).

---

## License / Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
