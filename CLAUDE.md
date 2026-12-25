# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

BikeTourPlanner plans bike rides on a local GraphHopper server: draw a line or search by length and climbing, look at the route as an elevation panorama, save it, mark it as ridden, export it. The interface is German; code and comments are English. Windows-only setup (PowerShell, portable JDK).

## Layout

```
routing/   local GraphHopper 11 server: portable JDK + JAR in vendor/, OSM extract + graph cache in data/
web/       the app: Vite, React, TypeScript, MapLibre, vite-plugin-pwa
nas/       compose file, nginx config and start.sh for a NAS; how to pack it is in README.md
```

`routing/vendor/`, `routing/data/`, `routing/logs/`, `web/node_modules/` and `web/dist/` are git-ignored; first-time download steps are in `README.md`.

## Commands

```powershell
# both servers, build and browser in one window (run from the root)
./Starten.cmd

# routing engine on http://localhost:8989 (run from routing/; heap via $env:GH_HEAP, default 6g)
./serve.ps1

# app on http://localhost:3000 (run from web/)
npm run dev
npm run build; npm run preview       # the service worker only exists here
npm test                             # unit tests
npx vitest run test/profile.test.ts
npm run test:live                    # against the running routing server
npm run check                        # headless Chrome: GPX, undo, offline, install, touch (needs server + preview)
npm run screenshots                  # walkthrough, regenerates docs/*.jpg (needs server + preview)
```

## How the app is built

- `web/src/lib/` has no React. `rideTypes.ts` is the single place that defines a ride type: GraphHopper rules, ranking, effort, rolling resistance, colour, search defaults. `WAYS` in the same file does it for the way preference (side roads, cycleways).
- `lib/routing.ts` sends requests and moves waypoints that cause dead-end detours (`findSpurs`). `lib/sketch.ts` turns strokes into a request; `fidelityToParams()` maps the 0-100 slider. `lib/suggest.ts` searches and ranks routes.
- `lib/profile.ts` holds the elevation samples, climbs and the riding-time model. Pass it `route.distance`, because the geometry is about 1 % shorter.
- `lib/store.ts`: tours in IndexedDB, settings in localStorage. `Tour` is also the backup format, so change it only in a compatible way.
- `usePlanner.ts` is the state of the current plan (strokes, undo, routing, draft). `App.tsx` has the hash routes, saving and theme.
- `ui/Planner.tsx` is the start page: settings in `.panel` (a sheet on phones, below 800 px), result in `.dock`. Messages belong on the map, because the sheet is usually closed.
- The app also runs over plain HTTP on a NAS: no `crypto.randomUUID`, no geolocation, no service worker there.
- `ui/RouteHero.tsx` is the panorama, `ui/MapView.tsx` the map and the pointer handling for drawing.
- A ridden tour is history: saving a changed route creates a new tour, so the statistics stay true.
- Custom-model `multiply_by` must be <= 1; Landmarks routing rejects anything higher.
- Colours are tokens at the top of `styles.css` using `light-dark()`; check both modes.

## Routing server

- The app calls `/gh/...`; `web/vite.config.ts` proxies that to `localhost:8989` for both `dev` and `preview`.
- `routing/config.yml`: a single `bike` profile using GraphHopper's built-in `bike.json` + `bike_elevation.json`, **hybrid/Landmarks mode with no CH** (`profiles_ch: []`) because request-time custom models need `ch.disable=true`, SRTM elevation, motorway/trunk dropped on import, generous `routing.non_ch.max_waypoint_distance` for dense sketch waypoints.
- Own tuned cost models go in `routing/custom_models/` under a name that is **not** `bike*.json` (would shadow the built-ins), then get added to the profile in `config.yml`.
- Changing region: put a new `.osm.pbf` in `routing/data/`, point `datareader.file` at it, **delete `routing/data/graph-cache`**, restart. Any change to profiles or encoded values also requires deleting the graph cache, otherwise GraphHopper refuses to load it. First import needs ~6 GB RAM and a few minutes.
- Server log: `routing/logs/graphhopper.log`.

Current coverage is Steiermark (Graz). `serve.ps1` reads `datareader.file` from `config.yml` to check the extract exists, so `config.yml` is the single place to change the region.

## Known limits

Komoot and Garmin have no open upload API, so export goes through GPX or the share sheet. No address search, no turn-by-turn navigation, no sync between devices, coverage only for the loaded region.
