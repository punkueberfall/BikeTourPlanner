# 🚴 BikeTourPlanner

[![CI](https://github.com/punkueberfall/BikeTourPlanner/actions/workflows/ci.yml/badge.svg)](https://github.com/punkueberfall/BikeTourPlanner/actions/workflows/ci.yml)
[![Routing: BRouter 1.7](https://img.shields.io/badge/Routing-BRouter%201.7-1f6feb.svg)](routing/profiles/ride.brf)
[![Frontend: TypeScript + React](https://img.shields.io/badge/Frontend-TypeScript%20%2B%20React-3178c6.svg)](web/package.json)
[![Region: Worldwide (.rd5)](https://img.shields.io/badge/Region-Worldwide%20(.rd5)-2e7d32.svg)](#quick-start--self-hosting)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Windows%20%7C%20Docker%20NAS-10b981.svg)](#quick-start--self-hosting)

**Free, privacy-first, open-source self-hosted bike route planner** — draw a rough line and get a real cycling route, or set distance and climbing limits to discover routes in every direction, complete with an interactive elevation panorama, FTP-based climb times, tour history, yearly statistics, and an installable offline-ready PWA (German UI).

> **Routing Engine:** `main` runs **BRouter 1.7.11** with worldwide 5×5° `.rd5` tiles (zero graph import, direct Portainer Git build). The earlier **GraphHopper 11** version (single-region Steiermark with street names in the point list) is archived at the [`archive/graphhopper-v1.0` tag](https://github.com/punkueberfall/BikeTourPlanner/tree/archive/graphhopper-v1.0).

> [Start on Windows or NAS](#quick-start--self-hosting) · [Zur deutschen Anleitung springen](#-deutsch--funktionen--self-hosting) · [Roadmap & History](docs/ROADMAP.md) · [Architecture Review](docs/architecture-review-and-roadmap.md) · [Wiki](https://github.com/punkueberfall/BikeTourPlanner/wiki)

---

## Invite riders without accounts

The optional NAS guest site uses a separate HTTPS hostname and port. Create a reusable link in the private planner at `/#/gaeste`. Links default to 30 days and can be extended or revoked. Guest tours stay in the local browser. Routing uses installed regions only. [Setup and access boundaries (German)](docs/gaeste.md)

## Before you ride

| Task | What to expect |
| --- | --- |
| Plan a route | Way preferences influence the route. Check the actual shares and any sections marked for walking. A mandatory turn is preserved on retry. |
| Change a waypoint | Wait for the new calculation before exporting. A failed calculation cannot be used to export the previous line as the new route. |
| Import a recording | In **Touren → GPX oder Backup laden**, each usable track segment becomes a tour. Route elements are used only if there are no usable track segments. A segment without a usable point timestamp adds no ride to your statistics. |
| Keep a copy | **Touren → Backup** saves the current tour library as JSON, including ride history. Save unfinished plans separately as tours. GPX is for exchanging tracks. |
| Use a shared device | Check the account in **Touren-Sync** before making changes. **Teilweise synchronisiert** means some data still needs attention. Open the status for details and keep a local backup. |
| Limit external requests | See [Privacy](#privacy--datenschutz) for the automatic lookup switch and the separate requests made by the map, search and live wind. |

[Changes through PR #116](docs/ROADMAP.md#changes-since-v13) · [Exzellenzreview und Projektverlauf](docs/EXCELLENCE-2026-12-30.md) · [NAS update checklist](#nas-update-checklist) · [Automated checks](.github/workflows/ci.yml)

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

- **Local routing and NAS sync** Runs locally on your PC or on your NAS via Portainer/Docker Compose — drop in any 5×5° BRouter `.rd5` tiles with zero graph import step. Tours are offline-first in browser IndexedDB (with JSON backup/restore) and automatically sync across desktop & phone via the NAS sync sidecar (`nas/sync.mjs`), which transfers only changed tours — with automatic per-user isolation behind **Cloudflare Zero Trust Access** (set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`).
- **Route textures:** Toggle the layers icon and choose **Belag** (surface) or **Wegtyp** (road class). Hover over a legend row or the route to highlight matching stretches. Click or tap to pin the highlight, repeat to clear it. The line keeps its colour. The legend shows distances for each pattern. Boundaries are approximate, based on BRouter message distances. Road classes describe mapped use, not official road numbers or trail difficulty. GPX imports and old tours need recalculation for section data.
- **Close a loop:** After three waypoints or a freehand line, tap on or near the start to finish there. You can also draw or drag the finish into the green ring.
- **Sketch-to-Route, Tap-to-Route, Route-Line Drag & Right-Click Pan:** Draw freehand with mouse, pen, or one finger (two fingers pan and pinch to zoom without tilting or rotating), or tap exact waypoints. Drag points to adjust, **drag the yellow route line directly on the map** to insert via points (or bend freehand routes), reorder waypoints via drag-and-drop (or keyboard arrows), pan comfortably with **right-click drag** (no accidental 3D tilt), tap again to remove, and tune a single **fidelity slider** between good roads and hugging your line.
- **Smart & Wind-Optimized Route Discovery:** Generate **Loop**, **Out & Back**, or **One-Way** suggestions across 12 compass headings and round/narrow ellipse shapes, automatically length-corrected and ranked by distance, climbing, retraced overlap, ride-type fit, and optional **Live-Wind loop optimization** (*„Rückenwind heim“* — headwind outbound, tailwind home).
- **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* — each overrides cost factors on the single BRouter profile [`routing/profiles/ride.brf`](routing/profiles/ride.brf). Combine with way preferences (*avoid busy roads* using road class + BRouter traffic estimates, *side roads preferred*, *max cycleway*, *cycleways strongly preferred*) — finite cost multipliers rather than hard exclusions, with honest percentage and deviation reporting.
- **Elevation Panorama, Named Climbs & Live-Weather Physics:** Interactive ridge panorama with numbered climbs (≥ 50 m gain, ≥ 3 % grade), automatic pass/summit & destination naming via keyless Photon (cached in IndexedDB), live rider scrub synced to the map (incl. 3D Tilezen relief), and power-balance riding times from your **FTP**, **weight**, and optional **Open-Meteo live weather & wind analysis** (temperature, gusts, precipitation, outbound vs. return headwind/tailwind & reverse hint).
- **Place & Pass Search + Climb Approaches:** Keyless Photon place/pass search highlights the exact spot with a pulsing pin, name pill & 1-tap `+ Punkt`. For passes and saddles (e.g. *Gollersattel*, *Rechberg*, *Gaberl*), BRouter automatically discovers and highlights all real climb approaches (distance, elevation gain & average grade) right on the map, clickable to adopt into your route.
- **Map Climb Highlights, Pass Closures & Profile Warning Markers:** Every climb on a planned route is highlighted directly on the map with numbered summit badges synced to the elevation panorama. Checks against three sources warn of **live road closures** (optional free `TOMTOM_API_KEY` on NAS), **OSM seasonal winter closures & roadworks** (`access:conditional` via Overpass), and **summit snow/frost** (Open-Meteo `snow_depth` & temperature) — rendered both as clickable `km`-badged cards and as **interactive `!` markers right on the elevation profile** at the exact location. When a source does not answer, the app says what it could not check.
- **Tours, Search/Sort/Rename, Statistics & Export:** Search saved tours by name, ride type, or cached pass name, sort by date/distance/climbing/name, rename inline, log rides, import recorded GPX tracks, compare year-to-date kilometres and elevation against last year, and export via GPX download, Web Share Sheet, or one-click handoff to **Komoot** and **Garmin Connect**.
- **GPX segments and dismounts:** Each usable track segment imports as a separate tour. This keeps gaps out of distance and climbing totals. BRouter routes show the distance to push the bike. Time estimates assume 4 km/h on these sections. GPX track descriptions list their metre ranges from the start. Some devices hide GPX descriptions.
- **Offline-Ready PWA:** Saved tours, elevation profiles, statistics, and GPX export continue working without the routing server, and visited map/terrain tiles stay cached.

---

## Quick Start & Self-Hosting

### Prerequisites (Local PC)

- Windows, **Node 26** (same major as CI), ~1 GB free disk plus `.rd5` map tiles, ~2 GB free RAM.
- No Docker, no admin rights, and no global JDK required on Windows — a portable Temurin JDK 21 lives in `routing/vendor/`.

### First-Time Setup (Downloads)

Large binaries and map tiles are git-ignored (`routing/vendor/`, `routing/data/`, `web/node_modules/`):

```powershell
# 1. Portable Temurin JDK 21 + BRouter 1.7.11 -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip" -OutFile routing/vendor/brouter.zip
Expand-Archive routing/vendor/brouter.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/brouter.zip

# 2. Map tiles -> routing/data/segments/ (example: Austria, ~320 MB, no import needed)
mkdir routing/data/segments
foreach ($tile in 'E10_N45', 'E15_N45') {
    Invoke-WebRequest "https://brouter.de/brouter/segments4/$tile.rd5" -OutFile "routing/data/segments/$tile.rd5"
}

# 3. Frontend dependencies
npm --prefix web ci
./Starten.cmd
```

### Option A — 1-Click Local Start (Windows)

Double-click **`Starten.cmd`**. It starts BRouter on `http://localhost:17777`, builds the frontend, launches the preview server on `http://localhost:3001` (port `3000` stays free for the development server), and opens the browser. Closing the window stops both servers.

### Option B — Separate Development Servers

```powershell
# Terminal 1 — BRouter engine on http://localhost:17777
cd routing
./serve.ps1

# Terminal 2 — Vite dev server (live reload) or preview (with PWA Service Worker)
cd web
npm run dev
# or: npm run build; npm run preview
```

### Option C — Docker Compose / Portainer / NAS (Direct Repo Build)

`nas/` builds **BRouter 1.7.11** (`eclipse-temurin:25-jre-jammy`, ~1 GB heap), **sync** (`nas/sync.mjs`, zero-dep Node tour sync, limited to 512 MB RAM), and **nginx** (`nginx:1.31-alpine`) directly from GitHub via [`nas/Dockerfile`](nas/Dockerfile) — nothing needs to be copied manually to the NAS:

1. In Portainer: **Stacks → Add stack**, name `biketourplanner-brouter`, build method **Repository**.
2. Repository URL: `https://github.com/punkueberfall/BikeTourPlanner`, reference `refs/heads/main`, compose path `nas/docker-compose.yml`.
3. **Deploy the stack.** Available on port **`8788`**.

On startup, the sync sidecar preloads the configured `TILES` (1.5 GB default covering Western/Central Europe + Taiwan) into the persistent `tiles` volume in the background — each region works as soon as its tile finishes downloading. When you plan a route in a region whose `.rd5` tile is not installed yet, the NAS pipeline (`nas/tiles.mjs`) **automatically downloads the missing 5×5° tile on demand** (streamed to a private temporary file and published atomically, deduplicated across parallel requests, with 24 h ocean-404 cache and a 500 MB free-disk guard) and retries BRouter transparently. Both paths use the same size, HTTP and content checks. Explicit `TILES` still load with `AUTO_DOWNLOAD_TILES=false`. The shared volume must support hard links. Keep the same stack and named volumes when updating.

Without Portainer:

```sh
docker compose -f nas/docker-compose.yml up -d --build
```

> **Tip (HTTPS & Access Protection):** PWA installation and Geolocation require HTTPS (or `localhost`). Put your NAS behind a **Cloudflare Tunnel** pointing to `http://<nas>:8788` and protect the hostname with **Cloudflare Zero Trust Access**. The app has no built-in login; when an Access session expires, it redirects cleanly through `/brouter/login` while keeping your current draft.

---

### NAS update checklist

1. Save unfinished plans as tours. Export **Backup** for each account, note FTP and weight, then close old tabs and installed app windows. Back up the NAS volume `tours` separately.
2. In the existing Portainer stack, choose **Pull and redeploy**. Keep the environment and volumes. Rebuild `web`, `sync` and `routing` together. For a clean Git checkout on `main`, the equivalent commands from the repository root are given below.
3. Check all three services, then open the app and confirm the account, saved tours and a short route. A healthy sync endpoint alone does not test BRouter or map coverage.

```sh
git pull --ff-only
docker compose -f nas/docker-compose.yml up -d --build --wait
docker compose -f nas/docker-compose.yml ps
curl -fsS "http://localhost:${BIKETOUR_PORT:-8788}/api/health"
```

Use the published port if you changed it. Keep the same Compose project name so the stack reuses `tours` and `tiles`. See [account migration](#security--configuration--sicherheit--konfiguration) before opening the updated app.

**Tile recovery.** Run one sync sidecar per tile volume. A repair checks its owner on the next download attempt. Empty legacy `.rd5.repair` directories expire after 24 hours. If a region stays unavailable, check the sync logs, free space and volume permissions. Stop all writers before inspecting a lock manually. Preserve any unfamiliar contents and the original map. Restart the stack and retry the region. The region list excludes damaged or incomplete maps.

## 🇩🇪 Deutsch — Funktionen & Self-Hosting

Ein kostenloser, datenschutzfreundlicher **Open-Source-Radroutenplaner zum Selbst-Hosten** — auf `main` mit lokalem **BRouter 1.7.11** für beliebige Regionen weltweit ohne Karten-Import, Freihand-Skizzenrouting, automatischer Routensuche nach Distanz & Höhenmetern, interaktivem Höhenpanorama, FTP-Fahrzeitmodell und installierbarer PWA. *(Die frühere GraphHopper-11-Version ist unverändert im Tag [`archive/graphhopper-v1.0`](https://github.com/punkueberfall/BikeTourPlanner/tree/archive/graphhopper-v1.0) archiviert.)*

> **Self-Host First:** Routing läuft komplett auf deinem PC oder NAS (Portainer/Docker Compose), gespeicherte Touren liegen lokal in der Browser-IndexedDB (inkl. JSON-Backup). Ohne Routing-Server funktionieren gespeicherte Touren, Höhenprofile, Statistik und GPX-Export weiterhin offline.

### Freunde ohne Konto einladen

[Einmalige Einrichtung und Gästeverwaltung](docs/gaeste.md) · Im privaten Planer **Touren-Sync → Gäste verwalten** öffnen, einen Link erstellen und weiterleiten. Alle Empfänger desselben Links teilen sich die Laufzeit. Gast-Touren bleiben auf dem jeweiligen Gerät. Den separaten Gast-Host ausschließlich zum Gastport führen.

### NAS aktualisieren und Daten sichern

Vor dem Update offene Entwürfe als Tour speichern, unter **Touren → Backup** je Konto eine JSON-Datei sichern und FTP sowie Gewicht notieren. Alte Tabs und App-Fenster schließen. In Portainer beim bestehenden Stack **Pull and redeploy** wählen. Alle drei Dienste gemeinsam aktualisieren und die Volumes `tours` und `tiles` behalten. Danach Konto, Touren und eine kurze Route prüfen.

Beim ersten Öffnen aktualisiert die App die lokale Datenbank pro Konto auf Version 2. Blockiert ein alter Tab das Update, diesen schließen und neu laden. Alte Entwürfe, Kartenausschnitte und Fahrerwerte ohne eindeutige Kontozuordnung bleiben lokal erhalten, werden aber weder angezeigt noch hochgeladen. Die JSON-Datei enthält die gespeicherten Touren samt Fahrten. Über **GPX oder Backup laden** kannst du sie wieder einlesen.

### Highlights

- **Weltweite `.rd5`-Kacheln ohne Import (inkl. On-Demand-Download am NAS):** Jede Kachel deckt 5×5° ab (z. B. `E15_N45` für die Steiermark). Am NAS werden fehlende Kacheln beim ersten Routen in einer neuen Region **automatisch on-demand nachgeladen** (dedupliziert, atomar gestreamt, inkl. 500-MB-Speicherplatz-Schutz und Ozean-404-Cache) — kein Import, kein Neustart nötig.
- **7 Fahrtypen & 5 Wege-Präferenzen:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* kombiniert mit *Viel befahrene Straßen meiden* (inkl. BRouter-Verkehrsschätzung), *Nebenstraßen bevorzugt*, *So viel Radweg wie möglich* oder *Möglichst nur Radweg* — weiche Kostenpräferenzen statt harter Sperren, inkl. ehrlicher Prozent- und Abweichungsanzeige.
- **Belag und Wegtyp:** Über das Ebenensymbol kannst du Linienmuster und die aufklappbare Kilometerlegende ein- und ausblenden. Fahre mit der Maus über die Legende oder Strecke, um alle passenden Abschnitte hervorzuheben. Klicken oder Antippen fixiert die Auswahl, ein zweites Mal hebt sie auf. Die Grenzen sind aus BRouter-Abschnittslängen angenähert. Haupt- und Verbindungsstraßen sind Kartenklassen. Eine amtliche B-/L-Nummer oder der Schwierigkeitsgrad eines Trails lässt sich daraus nicht ablesen. Ältere Touren und GPX-Dateien enthalten erst nach einer Neuberechnung Abschnittsdaten.
- **Runde schließen:** Nach drei Wegpunkten oder einer Freihandlinie reicht ein Tipp auf den Start oder knapp daneben. Du kannst auch direkt in den grünen Ring zeichnen oder das Ziel hineinziehen.
- **Selbst zeichnen, tippen, Route ziehen & Rechtsklick-Pan:** Freihand-Skizze per Maus, Stift oder Finger (zwei Finger verschieben und zoomen ohne Drehen oder Kippen, **3D** aktiviert die Geländeansicht), exakte Wegpunkte inkl. **Drag-and-Drop-Umsortierung**, **direktes Ziehen an der gelben Routenlinie** zum Einfügen/Anpassen von Zwischenpunkten (wie bei Komoot/Strava) sowie bequemes **Karten-Verschieben per Rechtsklick** (ohne ungewolltes 3D-Drehen). Ein einziger Regler steuert zwischen guten Straßen und genauer Linienfolge.
- **Strecke finden (inkl. Live-Wind-Optimierung):** Rundkurs, Hin & zurück oder Nur hin mit Unter- und Obergrenze für Länge und Höhenmeter; sucht in 12 Himmelsrichtungen (runde & schmale Schleifen), korrigiert die Distanz, optimiert auf Wunsch nach **„Rückenwind heim“** (erst in den Wind, mit Rückenwind zurück) und liefert bis zu 4 abwechslungsreiche Vorschläge.
- **Höhenpanorama, Anstiegsnamen & Live-Wetter:** Interaktives Bergpanorama mit nummerierten Anstiegen (≥ 50 Hm, ≥ 3 % Schnitt), automatischen Gipfel-/Pass- und Zielnamen (Photon, im Tour-Objekt gecached), abfahrbarem Fahrer-Marker, physikalischer Fahrzeitschätzung aus **FTP**, **Gewicht** und optionaler **Open-Meteo Wetter- & Windanalyse** (Temperatur, Böen, Niederschlag, Hin-/Rückweg-Wind inkl. Umkehr-Empfehlung).
- **Ort- & Pass-Suche inkl. Auffahrten & Highlight-Pin:** Kostenlose Photon-Suche markiert den exakten Punkt mit Puls-Pin, Namen-Badge und 1-Klick-`+ Punkt`. Bei Pässen/Sätteln (z. B. *Gollersattel*, *Rechberg*, *Gaberl*) werden automatisch alle echten **Auffahrts-Rampen** (km, Hm, % Schnitt) über BRouter auf der Karte hervorgehoben und sind per Klick übernehmbar.
- **Routen-Anstiege, Pass-/Sperrenprüfung & Profil-Info-Marker:** Alle Anstiege deiner Route werden direkt auf der Karte farbig markiert (inkl. Gipfel-Badges). Eine 3-Quellen-Prüfung warnt vor **Live-Vollsperrungen** (optionaler kostenloser `TOMTOM_API_KEY` am NAS), **OSM-Wintersperren/Baustellen** (`access:conditional`) sowie **Gipfelschnee & Frost** (Open-Meteo) — sichtbar sowohl als klickbare `km`-Karten unter dem Profil als auch als **interaktive `!`-Marker direkt an der zutreffenden Stelle im Höhenprofil**. Antwortet eine Quelle nicht, steht dabei, was ungeprüft blieb.
- **Multi-Device & Multi-User NAS-Sync:** Touren & gefahrene Termine bleiben Offline-First in der Browser-IndexedDB und synchronisieren sich über den NAS-Sidecar (`nas/sync.mjs`) automatisch, wobei nur geänderte Touren übertragen werden, zwischen Desktop & Smartphone — hinter **Cloudflare Access** mit automatischer Nutzer-Trennung pro E-Mail (`PRIMARY_USER` optional).
- **Touren, Suche/Sortierung/Umbenennen, Statistik & Export:** Gespeicherte Touren nach Name, Fahrtyp oder Pass durchsuchen, sortieren (Neueste, Länge, Hm, Name), direkt umbenennen, als gefahren markieren, GPX importieren, Jahresverlauf gegen das Vorjahr vergleichen, als GPX teilen oder direkt an **Komoot** und **Garmin Connect** übergeben.
- **GPX und Schiebestrecken:** Jedes nutzbare Tracksegment wird eine eigene Tour. Lücken zählen weder zur Strecke noch zu den Höhenmetern. Für Schiebestrecken rechnet der Planer mit 4 km/h. Im GPX stehen die Abschnitte in der Trackbeschreibung als Meter ab Start. Manche Geräte blenden diese Beschreibung aus.

### Tests & Checks lokal ausführen

Die [CI](.github/workflows/ci.yml) prüft den Web-Build und startet zusätzlich den NAS-Stack. Der separate [E2E-Workflow](.github/workflows/e2e.yml) läuft montags oder manuell. Er prüft die Zugangsregeln des Routingprofils, Live-Routing und Chrome. Für die lokalen Live-Tests muss BRouter mit `E15_N45` laufen. Für den Browsercheck zusätzlich nach dem Build in einem zweiten Terminal in `web` die Vorschau mit `npm run preview` starten. Bei Verwendung von `Starten.cmd` vor dem Browsercheck `$env:APP_URL = "http://localhost:3001"` setzen.

```powershell
cd web
npm run format:check      # Prettier-Formatprüfung
npm run lint              # Statischer Linter (Biome)
npm run typecheck         # TypeScript-Check
npm test                  # Unit-, Contract-, Sync-, Tile-, Closure-, UI- & Architekturtests (Vitest)
npm run build             # Produktions-Build + PWA Service Worker
npm run test:live         # Live-Routing-Tests gegen laufenden BRouter-Server
npm run check             # Headless-Chrome-E2E: GPX, Undo, Offline, Install, Touch
npm run screenshots       # Erzeugt docs/*.jpg neu (benötigt Server + Preview + Chrome)
```

---

## Architecture & How It Routes

```text
routing/        Local BRouter 1.7.11 server (portable JDK + JAR, .rd5 tiles) & profiles/ride.brf
web/            Vite 8 + React 19 + TypeScript + MapLibre GL + vite-plugin-pwa
nas/            Multi-stage Dockerfile (web + sync/tiles/closures + routing), docker-compose.yml, nginx.conf, routing.sh
docs/           Screenshots, Roadmap, Architecture Review & UI Design Review
Starten.cmd     1-click Windows launcher (start.ps1)
```

- **Application lifecycle** — `App.tsx` connects `usePlanner` (routing and recovery), `useTours` (library changes), `useSync` (account and server coordination) and `useToasts` (notifications). The local store commits tour changes and deletion markers in one IndexedDB transaction.
- **Sketch-to-Route (`web/src/lib/sketch.ts` & `routing.ts`):** Freehand strokes are simplified and sampled into waypoints whose density is controlled by the fidelity slider (`6 km` down to `1.3 km` spacing). BRouter prunes dead-end detours (`correctMisplacedViaPoints=1`), except at points where the drawn line itself turns back, and retries may drop optional points while keeping mandatory turns.
- **Single Tunable Profile (`routing/profiles/ride.brf`):** Every request overrides cost multipliers via `profile:<name>=<value>` (`Costs` in `rideTypes.ts`) without requiring multiple `.brf` profiles.
- **Route Discovery (`web/src/lib/suggest.ts`):** Probes 12 compass headings (and two ellipse widths for loops), iteratively adjusts air-line size toward target distance (dropping directions that loop around lakes at `> 2×` target), and ranks candidates by length/climbing fit, retraced-road share, and ride-type/way mismatch with ≥ 45° directional diversity.
- **Physics & Elevation (`web/src/lib/profile.ts`):** Resamples coordinates onto the router's distance, smooths elevation noise over ~100 m, detects climbs, and solves power balance (gravity + rolling resistance + aerodynamic drag, still air, no breaks) per segment.

See the full **[Architecture Review](docs/architecture-review-and-roadmap.md)**, **[UI Design Review](docs/ui-design-review.md)**, and **[Wiki](https://github.com/punkueberfall/BikeTourPlanner/wiki)** for system diagrams, design decisions and past milestones.

---

## Data Sources / Datenquellen

- **Routing & Map Data:** [BRouter](https://brouter.de/) (MIT) over [OpenStreetMap](https://www.openstreetmap.org/) data (ODbL)
- **Elevation & 3D Terrain:** SRTM (embedded in BRouter `.rd5` segments) and [Tilezen Joerd](https://github.com/tilezen/joerd) Terrarium tiles (MapLibre 3D relief)
- **Vector Map Tiles:** [OpenFreeMap](https://openfreemap.org/) © OpenMapTiles, data © OpenStreetMap contributors
- **Place/Pass Search & Climb Naming:** [Photon](https://photon.komoot.io/) (OSM data, keyless)
- **Live Wind, Summit Snow & Pass Closures:** [Open-Meteo](https://open-meteo.com/) (keyless), [Overpass API](https://overpass-api.de/) (OSM `access:conditional`), and optional [TomTom Traffic Incidents v5](https://developer.tomtom.com/) (`TOMTOM_API_KEY`)
- **Typography & Icons:** Barlow & Barlow Condensed (SIL OFL 1.1), Lucide Icons (ISC) — see [`NOTICE`](NOTICE)

---

## Privacy / Datenschutz

The browser or the NAS sends location data to these providers (longitude/latitude; decimals ≈ precision: 5 ≈ 1 m, 4 ≈ 11 m):

| Provider | What is sent | When | Can be switched off |
|----------|--------------|------|---------------------|
| Photon | destination (only if > 400 m from the start) and up to 6 climb summits, 5 decimals | automatically on opening route details; names are cached | yes |
| Open-Meteo | highest point of the route, or the picked pass, 4 decimals | automatically for every planned or opened route (highest route point). A picked pass is checked on its own only while there is no route analysis yet | yes |
| Overpass (direct or via the NAS) | boxes around the whole route or pass with a 0.005° margin. Sent directly: 4 decimals. With a NAS: the browser sends 4 decimals to the NAS, which rounds them outwards to a 0.05° grid before asking Overpass | same triggers as Open-Meteo above | yes |
| TomTom (via the NAS, only with `TOMTOM_API_KEY`) | boxes with a 0.01° margin; the browser sends 4 decimals to the NAS, which rounds them outwards to a 0.05° grid before asking TomTom | same triggers as Open-Meteo above | yes |
| Photon | search text and map centre, 4 decimals | while typing in the place search | only by not searching |
| Open-Meteo | route midpoint or search start, 4 decimals | only with *Live-Wind* | off unless chosen |
| OpenFreeMap, Tilezen (AWS) | map tiles of the visible area (the area itself reveals the location) | whenever the map is shown | no |

The checkbox **„Ortsnamen und Sperren automatisch abfragen“** (planner panel and route details, on by default, stored per device) controls the rows marked *yes*. When it is off, the app states that closures were not checked; names already saved with a tour are still shown.

Ist der Haken aus, werden keine Ortsnamen, Sperren, Baustellen oder Schneelagen automatisch abgefragt. Suche, Live-Wind und Kartenkacheln bleiben davon unberührt.

---

## Security & Configuration / Sicherheit & Konfiguration

**When updating the NAS**, rebuild the web, sync and routing services together. Close older BikeTourPlanner tabs before reopening the app. Each account upgrades its local IndexedDB database to version 2 on first use. Tour changes and deletion markers then commit together. The upgrade imports existing local deletion markers and leaves the original browser data in place. If another tab blocks the upgrade, close it and reload. Keep a JSON backup before updating.

**Before upgrading a shared browser**, save any unfinished plan as a tour and note your FTP and weight. Older drafts, map views and rider values without an owner stay in browser storage but are no longer displayed or uploaded. This also applies to standalone installations. New guest data follows the first account to sign in. Theme and automatic lookup preferences remain device-wide.

BikeTourPlanner has **no built-in login** — it is designed for `localhost`, a private LAN, or behind **Cloudflare Zero Trust Access**. `nas/nginx.conf` enforces a strict `Content-Security-Policy` (`script-src 'self'`), `Cross-Origin-Opener-Policy`, `X-Frame-Options: DENY`, and serves the app alongside `/brouter`, `/brouter/login` and `/api/`; all NAS containers run hardened (`no-new-privileges`, `cap_drop: ALL`, non-root `routing` & `sync`, `read_only: true` + `tmpfs` on all 3 services), `nas/Dockerfile` pins all base images by multi-arch SHA-256 digest and verifies BRouter with `sha256sum`, and `.github/dependabot.yml` tracks updates for `npm`, `docker`, and `github-actions`. Set `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD` for cryptographic RS256 JWT verification of `Cf-Access-Jwt-Assertion`.

| Variable | Default | Purpose / Wirkung |
| --- | --- | --- |
| `TILES` | Western/Central EU + Taiwan | Space-separated 5×5° BRouter `.rd5` tile names auto-downloaded on NAS startup. |
| `AUTO_DOWNLOAD_TILES` | `true` | Automatically download missing `.rd5` tiles on demand when routing in a new region on NAS (HTTP, size and content checks, capped at 450 MiB). |
| `MIN_FREE_DISK_MB` | `500` | Minimum free disk space required on the `tiles` volume before auto-downloading a new `.rd5` tile. |
| `MAX_SECONDS` | `20` | Per-route BRouter time limit in seconds on the NAS (`routing/serve.ps1` uses `8 s` locally). |
| `SYNC_TOKEN` | *(empty)* | Optional bearer token for `nas/sync.mjs` (`/api/tours/*`, `/api/closures`, `/api/osm-closures`) if not behind Cloudflare Access. |
| `PRIMARY_USER` | *(empty)* | Optional email to link one Cloudflare Access user to the LAN `tours.json` file; all other CF Access users are automatically isolated in `users/<hash>.json`. |
| `CF_ACCESS_TEAM_DOMAIN` | *(empty)* | Recommended behind Cloudflare Access: team domain (e.g. `myteam.cloudflareaccess.com`) for cryptographic RS256 JWKS verification of `Cf-Access-Jwt-Assertion`. The sync server refuses to start when only one of the two is set. |
| `CF_ACCESS_AUD` | *(empty)* | Recommended together with `CF_ACCESS_TEAM_DOMAIN`: Cloudflare Access Application Audience (`AUD`) tag. |
| `TRUST_CF_HEADERS` | *(empty)* | Only matters without the two settings above. Empty: requests with a `Cf-Access-Authenticated-User-Email` header are refused, because anybody who reaches port `8788` can forge it. `false`: the header is ignored and all users share one store. `true`: the header is believed. |
| `TOMTOM_API_KEY` | *(empty)* | Optional TomTom key for live European pass & road closures (`GET /api/closures`, 10-min cache). |
| `BIKETOUR_PORT` | `8788` | Host HTTP port exposed by `biketourplanner-brouter-web` (nginx). |
| `BROUTER_HEAP` | `2g` | Local `routing/serve.ps1` JVM heap size (`-Xmx`). |
| `BROUTER_URL` | `http://localhost:17777` | BRouter upstream target for Vite dev/preview `/brouter` proxy and `test:live`. |
| `PORT` | `3000` (`3001` via `Starten.cmd`) | Local Vite dev/preview port. |
| `APP_URL` / `CHROME_PATH` | `http://localhost:3000` / Chrome | Overrides for headless Chrome scripts (`check.mjs`, `screenshots.mjs`). |

---

## Contributing

- Domain logic lives in [`web/src/lib/`](web/src/lib/) and must stay free of React imports.
- Ride types and way preferences are centrally defined in [`web/src/lib/rideTypes.ts`](web/src/lib/rideTypes.ts) and map directly to variables in [`routing/profiles/ride.brf`](routing/profiles/ride.brf) (keep cost factors ≤ ~10 where possible so forest waypoints stay fast).
- Check the [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues) and [Roadmap](docs/ROADMAP.md) before starting larger changes, and run `cd web && npm test && npm run build` before opening a PR.

---

## ⚠️ Disclaimer (Road Safety)

All routed paths, surface classifications, elevation profiles, and riding-time estimates are derived from OpenStreetMap, SRTM elevation data, and a simplified power model without guarantee. Road conditions, closures, traffic, and weather change constantly — always obey local traffic laws and ride with caution. **Use at your own risk** (see [`LICENSE`](LICENSE)).

---

## License / Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
