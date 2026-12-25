# BikeTourPlanner

![routing: GraphHopper 11](https://img.shields.io/badge/routing-GraphHopper%2011-1f6feb)
![frontend: TypeScript + React](https://img.shields.io/badge/frontend-TypeScript%20%2B%20React-3178c6)
![region: Graz / Styria](https://img.shields.io/badge/region-Graz%20%2F%20Styria-2e7d32)
![license: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-green)

Plan bike rides on your own machine: draw a rough line and get a real route, or name a length
and some climbing and get suggestions. The app is an installable PWA with a German interface.

![Planner: a freehand line across Graz, the route that follows it and its elevation profile](docs/planen.jpg)

- **Seven ride types** (Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss). Each one
  changes the routing, the ranking of suggestions and the time estimate.
- **Draw it yourself**: freehand or tap by tap. Tap a point again to remove it, drag it to move it.
  A slider decides between good roads and your line. Every point is listed with its street name.
- **Result at a glance**: map, elevation panorama, length, climbing, time and the share of gravel and
  cycleway on one screen, with saving and export right there. On a phone the settings slide up from the bottom.
- **Find a route**: loop, there and back, or one way, with a lower and an upper limit for length and climbing.
- **Choose the ways**: avoid busy roads, side roads only, as much cycleway as possible, or cycleways only.
  This goes by road class and speed limit, because OpenStreetMap has no traffic counts. Where "only" is not
  possible, the app says how much it got.
- **Profile page**: the route as a mountain panorama with numbered climbs, and the time for each
  climb at your FTP and weight.
- **Tours and statistics**: save, mark as ridden, import GPX, back up. Kilometres and climbing per
  month, against last year, per ride type and surface.
- **Export**: GPX download, the share sheet of the device, and shortcuts to the import pages of
  Komoot and Garmin Connect. Neither offers an open upload API, so the file is handed over there.

| Suggestions | Profile |
|---|---|
| ![Four gravel loops on the map](docs/finden.jpg) | ![Elevation panorama with climbs](docs/profil.jpg) |

| Statistics | Phone |
|---|---|
| ![Running total of the year](docs/statistik.jpg) | <img src="docs/mobil.jpg" alt="Planner on a phone" width="260"> |

## Layout

```
routing/        local GraphHopper server (portable JDK + JAR, Steiermark/Graz OSM extract)
web/            the app (Vite, React, TypeScript, MapLibre)
nas/            the same two parts as containers, for a NAS or any Docker host
Starten.cmd     starts everything on Windows
```

Coverage is **Steiermark (Styria, Austria)**. To use a different region, drop another `.osm.pbf` in
`routing/data/`, point `datareader.file` in `routing/config.yml` at it, delete
`routing/data/graph-cache`, and restart `serve.ps1`.
Whole-Austria extract: <https://download.geofabrik.de/europe/austria-latest.osm.pbf>.

## Prerequisites

- Windows, **Node 20+**, ~2 GB free disk, ~6 GB free RAM for the one-time graph import.
- No Docker, no admin rights, no JDK on PATH needed on the PC: a portable Temurin JDK 21 is
  downloaded into `routing/vendor/` by the setup below.

## First-time setup

Everything large is git-ignored (`routing/vendor/`, `routing/data/`, `web/node_modules/`),
so a fresh clone needs these downloads:

```powershell
# 1. portable Java + GraphHopper server jar  -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://repo1.maven.org/maven2/com/graphhopper/graphhopper-web/11.0/graphhopper-web-11.0.jar" -OutFile routing/vendor/graphhopper-web-11.0.jar

# 2. Steiermark (Graz) OSM extract  -> routing/data/
mkdir routing/data
Invoke-WebRequest "http://download.openstreetmap.fr/extracts/europe/austria/steiermark.osm.pbf" -OutFile routing/data/steiermark.osm.pbf

# 3. frontend deps
cd web; npm install; cd ..
```

## Run

Double-click **`Starten.cmd`**. It starts both servers in one window and opens the app; closing the window stops everything.
The very first start imports the map and takes a few minutes, later ones about ten seconds.

To run the parts separately, for example during development:

```powershell
# terminal 1 - routing engine on http://localhost:8989
cd routing
./serve.ps1
#   first run: imports the graph + downloads SRTM elevation tiles (a few minutes)
#   later runs: loads data/graph-cache and is ready in seconds

# terminal 2 - the app on http://localhost:3000
cd web
npm run build
npm run preview
```

Use `npm run dev` instead for development with live reload; the service worker only exists in the build.
## Run it on a NAS

`nas/` runs the app in two containers: GraphHopper and nginx. They need about 1.2 GB RAM and less than 1 GB of disk.
The map import happens on the PC, so start the app there once before. Then pack one folder:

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

Copy that folder to the NAS and run this in it:

```sh
sudo sh start.sh
```

The script copies the files to `/volume1/docker/biketourplanner`, starts the containers and waits until the
app answers on port **8787**. Portainer and Container Manager then list them as `biketourplanner`. For an update,
pack and copy again and run the same command. Another place or port:
`sudo BIKETOUR_DIR=/path BIKETOUR_PORT=9000 sh start.sh`.

Browsers only install the app and only give it your location over HTTPS (or on `localhost`). A Cloudflare tunnel
does that without opening a port on your router: add a published application that points to
`http://<nas>:8787`. **The app has no login**, so first create a Cloudflare Access application for that hostname
with a policy for your own email address. When that login expires, the app sends you back to it.

## Your data

Tours are stored in the browser (IndexedDB), not on a server. Use **Backup** on the tours page to
move them. Without the routing server, saved tours, profiles, statistics and export keep working.

## Test

```powershell
cd web
npm test                  # unit tests
npm run test:live         # sketches and suggestions against the running routing server
npm run check             # app in headless Chrome: GPX, undo, offline, install, phone
npm run screenshots       # walks through the app and regenerates docs/*.jpg
```

`check` and `screenshots` need the routing server and the preview, and an installed Chrome.

## How it routes

A freehand line is simplified and sampled into waypoints, and a corridor around it goes to
GraphHopper as a custom-model `area` whose outside is less attractive. Waypoints that would cause a
dead-end detour are moved back to the junction. Suggestions try 12 directions with round and narrow
shapes, correct each towards the wanted length, and rank them by length, climbing, how much is
ridden twice, and what the ride type asks for.

Riding times are estimates from FTP, weight, grade, rolling and air resistance, without wind or breaks.
