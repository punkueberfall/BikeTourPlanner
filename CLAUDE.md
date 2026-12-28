# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

BikeTourPlanner plans bike rides on a local BRouter server: draw a line or search by length and climbing, look at the route as an elevation panorama, save it, mark it as ridden, export it. The interface is German; code and comments are English. Windows-only setup (PowerShell, portable JDK).

## Layout

```
routing/   local BRouter 1.7 server: portable JDK + JAR in vendor/, map tiles in data/segments/, the bike profile in profiles/
web/       the app: Vite, React, TypeScript, MapLibre, vite-plugin-pwa
nas/       Dockerfile, compose file, nginx config and start script for a NAS; Portainer builds it from the repository
```

`routing/vendor/`, `routing/data/`, `routing/logs/`, `web/node_modules/` and `web/dist/` are git-ignored; first-time download steps are in `README.md`.

## Commands

```powershell
# both servers, build and browser in one window (run from the root)
./Starten.cmd

# routing engine on http://localhost:17777 (run from routing/; heap via $env:BROUTER_HEAP, default 2g)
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

- `web/src/lib/` has no React. `rideTypes.ts` is the single place that defines a ride type: cost factors, ranking, effort, rolling resistance, colour, search defaults. `WAYS` in the same file does it for the way preference (side roads, cycleways).
- `lib/routing.ts` sends requests and can drop unreachable optional samples while preserving mandatory turns. `lib/sketch.ts` turns strokes into a request; `fidelityToParams()` maps the 0-100 slider to the distance between waypoints. `lib/suggest.ts` searches and ranks routes.
- `lib/profile.ts` holds the elevation samples, climbs and the riding-time model. Pass it `route.distance`, because the geometry is about 1 % shorter.
- `lib/store.ts`: tours and deletion markers in one IndexedDB transaction (schema v2), settings in localStorage. Draft, viewport, FTP and weight belong to the account: read and write them with `privateKey()`, passing the owner of what is shown. Only explicit guest values transfer on first sign-in. Leave unscoped legacy plans and rider values untouched because their owner is unknown. `Tour` is also the backup format, so change it only in a compatible way.
- `usePlanner.ts` is the state of the current plan (strokes, undo, routing, draft, retry while the server is down).
- `useTours.ts` loads and writes saved tours, `useSync.ts` does sync and account changes, `useToasts.ts` the notifications. `App.tsx` only composes them: hash routes, theme, install.
- `ui/Planner.tsx` is the start page: settings in `.panel` (a sheet on phones, below 800 px), result in `.dock`. Messages belong on the map, because the sheet is usually closed.
- The app also runs over plain HTTP on a NAS: no `crypto.randomUUID`, no geolocation, no service worker there.
- `ui/RouteHero.tsx` is the panorama, `ui/MapView.tsx` the map and the pointer handling for drawing.
- A ridden tour is history: saving a changed route creates a new tour, so the statistics stay true.
- Colours are tokens at the top of `styles.css` using `light-dark()`; check both modes.

## Routing server

- The app posts to `/brouter`; `web/vite.config.ts` proxies that to `localhost:17777` for both `dev` and `preview`.
- `routing/profiles/ride.brf` is the only profile. The app overrides its variables per request with `profile:<name>=<value>` (`Costs` in `rideTypes.ts`). The colon must not be percent-encoded: BRouter then ignores the factor without an error.
- In `.brf` files `=` only compares tags; numbers need `equal`. `tag=|value` does not match a missing tag, use `or tag= tag=value`.
- Keep factors at about 10 or below. With 20 a waypoint in a forest makes BRouter search for seconds.
- A weighted nogo polygon only costs something where a way crosses its edge, so it cannot serve as a corridor.
- More regions: put more `.rd5` tiles into `routing/data/segments/`, no import and no restart of the app needed.
- BRouter stops the oldest request when more than its thread limit (64 in `serve.ps1`) run at once; one search sends up to 48.

## Known limits

Komoot and Garmin have no open upload API, so export goes through GPX or the share sheet. No turn-by-turn navigation; BRouter has no street names in point lists (climb/pass names come from Photon, and tours planned with the archived GraphHopper version, tag `archive/graphhopper-v1.0`, keep their street names). Multi-device & multi-user sync, on-demand `.rd5` tile downloads, and closure checks (TomTom, Overpass) run via the NAS sidecar (`nas/sync.mjs`). The merge logic and `hashText` exist there and in `web/src/lib/sync.ts`; change both, `web/test/sync.test.ts` compares them.
