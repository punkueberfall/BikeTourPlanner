# BikeTourPlanner

![routing: BRouter 1.7](https://img.shields.io/badge/routing-BRouter%201.7-1f6feb)
![frontend: TypeScript + React](https://img.shields.io/badge/frontend-TypeScript%20%2B%20React-3178c6)
![region: worldwide](https://img.shields.io/badge/region-worldwide-2e7d32)
![license: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-green)

Plan bike rides on your own machine: draw a rough line and get a real route, or name a length
and some climbing and get suggestions. The app is an installable PWA with a German interface.

> **This is the `brouter` branch, a test version.** It replaces GraphHopper with BRouter, so that it covers more than
> one region. Street names in the list of points are gone, and climbing figures come out lower, because BRouter
> filters out small bumps. The version on `main` still uses GraphHopper.

![Planner: a freehand line across Graz, the route that follows it and its elevation profile](docs/planen.jpg)

- **Seven ride types** (Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss). Each one
  changes the routing, the ranking of suggestions and the time estimate.
- **Draw it yourself**: freehand or tap by tap. Tap a point again to remove it, drag it to move it.
  A slider decides between good roads and your line. Every point is listed with its distance.
- **Result at a glance**: map, elevation panorama, length, climbing, time and the share of gravel and
  cycleway on one screen, with saving and export right there. On a phone the settings slide up from the bottom.
- **Find a route**: loop, there and back, or one way, with a lower and an upper limit for length and climbing.
- **Choose the ways**: avoid busy roads, side roads only, as much cycleway as possible, or cycleways only.
  This goes by road class and the traffic estimate in the BRouter data. Where "only" is not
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
routing/        local BRouter server (portable JDK + JAR, map tiles) and its bike profile
web/            the app (Vite, React, TypeScript, MapLibre)
nas/            the same two parts as containers, for a NAS or any Docker host
Starten.cmd     starts everything on Windows
```

Coverage is whatever tiles are in `routing/data/segments/`. Each `.rd5` file covers 5 x 5 degrees and is named after its
south-west corner: `E15_N45` reaches from 15 to 20 degrees east and 45 to 50 north. To add a region, download its tiles from
<https://brouter.de/brouter/segments4/>; there is no import. Europe takes about 3 GB, the whole world 9.4 GB.

## Prerequisites

- Windows, **Node 20+**, ~1 GB free disk plus the map tiles, ~2 GB free RAM.
- No Docker, no admin rights, no JDK on PATH needed on the PC: a portable Temurin JDK 21 is
  downloaded into `routing/vendor/` by the setup below.

## First-time setup

Everything large is git-ignored (`routing/vendor/`, `routing/data/`, `web/node_modules/`),
so a fresh clone needs these downloads:

```powershell
# 1. portable Java + BRouter  -> routing/vendor/
mkdir routing/vendor
Invoke-WebRequest "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip" -OutFile routing/vendor/jdk.zip
Expand-Archive routing/vendor/jdk.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/jdk.zip
Invoke-WebRequest "https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip" -OutFile routing/vendor/brouter.zip
Expand-Archive routing/vendor/brouter.zip -DestinationPath routing/vendor; Remove-Item routing/vendor/brouter.zip

# 2. map tiles  -> routing/data/segments/, here Austria (320 MB)
mkdir routing/data/segments
foreach ($tile in 'E10_N45', 'E15_N45') {
    Invoke-WebRequest "https://brouter.de/brouter/segments4/$tile.rd5" -OutFile "routing/data/segments/$tile.rd5"
}

# 3. frontend deps
cd web; npm install; cd ..
```

## Run

Double-click **`Starten.cmd`**. It starts both servers in one window and opens the app; closing the window stops everything.
This version runs on port 3001, next to the one from `main` on port 3000. Tours do not carry over by themselves: use **Backup**.

To run the parts separately, for example during development:

```powershell
# terminal 1 - routing engine on http://localhost:17777
cd routing
./serve.ps1

# terminal 2 - the app on http://localhost:3000
cd web
npm run build
npm run preview
```

Use `npm run dev` instead for development with live reload; the service worker only exists in the build.

## Run it on a NAS

`nas/` runs the app in two containers: BRouter and nginx. They need up to 1.6 GB RAM, and disk space for the map tiles.
Pack one folder on the PC:

```powershell
cd web; npm run build; cd ..
$out = "$env:TEMP\biketourplanner"
Remove-Item $out -Recurse -ErrorAction Ignore
mkdir $out\routing\profiles
Copy-Item nas\* $out
Copy-Item web\dist $out\web -Recurse
Copy-Item routing\profiles\ride.brf, routing\vendor\brouter-1.7.11\profiles2\lookups.dat $out\routing\profiles
Copy-Item routing\vendor\brouter-1.7.11\brouter-1.7.11-all.jar $out\routing\brouter.jar
Copy-Item routing\data\segments $out\routing -Recurse
```

Copy that folder to the NAS and run this in it:

```sh
sudo sh start.sh
```

The script copies the files to `/volume1/docker/biketourplanner-brouter`, starts the containers and waits until the
app answers on port **8788**. Portainer and Container Manager then list them as `biketourplanner-brouter`, next to the version from `main`. For an update,
pack and copy again and run the same command. Another place or port:
`sudo BIKETOUR_DIR=/path BIKETOUR_PORT=9000 sh start.sh`.

Browsers only install the app and only give it your location over HTTPS (or on `localhost`). A Cloudflare tunnel
does that without opening a port on your router: add a published application that points to
`http://<nas>:8788`. **The app has no login**, so first create a Cloudflare Access application for that hostname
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

A freehand line is simplified and sampled into waypoints: the closer the slider is to your line, the more of them. BRouter
cuts dead-end detours to them, and the app leaves out waypoints that cannot be reached. `routing/profiles/ride.brf` is the only
profile; the app sends the cost factors of the ride type and the way preference with every request. Suggestions try 12 directions with round and narrow
shapes, correct each towards the wanted length, and rank them by length, climbing, how much is
ridden twice, and what the ride type asks for.

Riding times are estimates from FTP, weight, grade, rolling and air resistance, without wind or breaks.
