# BikeTourPlanner — Architecture Review & Cycling Roadmap

> **Audit Date:** 2026-12-26 · **Baseline Branch / Commit:** `main` (`b38ecaa` / BRouter `9667dec`) · **Test Suite:** 5 unit files / 38 tests passing (+ 19 live integration tests, Vitest 5.1.2) · **Build:** `tsc --noEmit` + Vite 8.4.6 clean (PWA precache 2,024 KiB)

---

## 1. System Architecture Assessment

BikeTourPlanner (`main`) uses a clean client-heavy PWA architecture backed by a stateless local/NAS **BRouter 1.7.11** routing engine, with strict separation between pure TypeScript domain modules (`web/src/lib/`) and React UI (`web/src/ui/`). *(The `graphhopper` branch keeps the earlier GraphHopper 11 version runnable side by side on separate ports.)*

```mermaid
flowchart LR
  subgraph Client["Client PWA (React 19 + Vite 8 + MapLibre GL)"]
    Shell["App.tsx (Hash Router, Theme, SW, Toast)"]
    State["usePlanner.ts (Strokes, Undo/Redo, Draft)"]
    UI["src/ui/* (Planner, MapView, RouteHero, RouteDetail, Tours, Analytics)"]
    Shell --> UI
    Shell --> State --> UI
  end

  subgraph Domain["Pure Domain Core (web/src/lib/ — zero React)"]
    Types["rideTypes.ts (7 Ride Types, 5 Ways, BRF Cost Multipliers)"]
    Sketch["sketch.ts (Simplification & Density-Based Waypoint Sampling)"]
    Routing["routing.ts (BRouter Client, Island Pruning, WayTags Facts)"]
    Suggest["suggest.ts (12-Heading Search & Ranking)"]
    Profile["profile.ts (Elevation Smoothing, Climbs, FTP Physics)"]
    Data["gpx.ts, stats.ts, store.ts (IDB/LS), format.ts"]
  end

  subgraph Edge["Local Proxy / NAS Nginx"]
    Proxy["Vite /brouter Proxy (dev) · nginx = /brouter (NAS)"]
  end

  subgraph Engine["BRouter 1.7.11 (64-Thread RouteServer)"]
    BR["POST /brouter (profile=ride, format=geojson, profile:* overrides)"]
    ProfileBRF["routing/profiles/ride.brf + lookups.dat"]
    TilesRD5["5x5° .rd5 Segments (SRTM + OSM Tags, no import)"]
    BR --> ProfileBRF
    BR --> TilesRD5
  end

  subgraph Storage["Browser Storage & External Tiles"]
    IDB["IndexedDB (Tours) + localStorage (Settings/Draft)"]
    MapTiles["OpenFreeMap Vector Tiles + Tilezen Terrarium DEM (SW cached)"]
  end

  UI --> Domain
  State --> Domain
  Routing -->|Same-origin POST form-urlencoded| Proxy --> BR
  Data --> IDB
  UI --> MapTiles
```

### Codebase Footprint (Verified on `main`)
- **Total TypeScript/TSX (`web/src/`):** ~2,780 LOC across 19 source files + **1,630 LOC** stylesheet (`styles.css`) + **118 LOC** BRouter profile (`routing/profiles/ride.brf`).
- **Largest files:** `styles.css` (1,630), `Planner.tsx` (596), `MapView.tsx` (420), `Analytics.tsx` (376), `App.tsx` (295), `routing.ts` (231), `RouteHero.tsx` (230).
- **Production bundle (`vite build`):**
  - `dist/assets/index-*.js`: **294.82 kB** (96.23 kB gzip) — down from 582 kB after dropping `@turf/buffer` (`@turf/jsts`).
  - `dist/assets/MapView-*.js`: **1,025.91 kB** (272.34 kB gzip) — lazy-loaded.
  - `dist/assets/maplibre-gl-worker-*.js`: **503.70 kB** — dedicated web worker.
  - `dist/assets/Analytics-*.js`: **10.53 kB** (3.89 kB gzip) — lazy-loaded.
  - `dist/assets/index-*.css` (25.91 kB) + `MapView-*.css` (71.20 kB).

### What Is Already Excellent
- **Pure, React-free domain core (`web/src/lib/`):** All routing, geometry, climb detection, riding-time physics, GPX parsing, and statistics are isolated from React and cleanly unit-tested (`38` fast unit tests in `< 1 s`).
- **Lean, zero-import worldwide routing (`BRouter 1.7.11` + `ride.brf`):** Dropping GraphHopper's graph import & `@turf/jsts` cut the main bundle nearly in half (294.8 kB), enabled multi-region/worldwide `.rd5` tiles, and allowed direct Portainer Git builds (`nas/Dockerfile` with `sha256sum` verification).
- **Smart BRouter security isolation & heuristics:** `nas/nginx.conf` exposes strictly `location = /brouter` (blocking BRouter profile uploads); `routing.ts` leverages `correctMisplacedViaPoints=1` and strips island/unmapped via points; `suggest.ts` drops lake-detour routes (`> 2×` target) and enforces ≥ 45° angular diversity.
- **Self-hosted & offline-first craftsmanship:** Plain-HTTP NAS compatibility (`crypto.getRandomValues` fallback for `newId()`), atomic IndexedDB commits (`tx.oncomplete`), Cloudflare Access expired-session recovery (`opaqueredirect` → `/brouter/login`), and comprehensive headless Chrome E2E verification (`scripts/check.mjs`).

### Concrete Architecture, Reliability, Performance & Security Gaps Found

| Area | Finding | Impact | Tracked Issue |
| --- | --- | --- | :---: |
| **Render Performance** | `Planner.tsx` (L252) runs `buildProfile` + `rideTimes` inline on every render for every suggestion card (including 60 fps elevation panorama hovers); `chunkSizeWarningLimit: 1200` hides future regressions in the now-295 kB entry chunk. | Avoidable main-thread CPU burn on every pointer move while inspecting suggestions. | [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) |
| **Unbounded BRouter Burst** | `suggest.ts` fires up to **48 concurrent `attempt()` chains** (`2 targets × 2 widths × 12 headings`) via unbounded `Promise.allSettled`, close to BRouter's 64-thread hard cap (above which BRouter kills oldest active requests); `routing.ts` has no client-side `AbortSignal.timeout`. Note also `WAYS` `side`/`bikeonly` use cost factors `15–20` despite `ride.brf` guidance to keep factors `<= 10`. | Two overlapping searches or quick re-searches can trigger request kills & RAM/CPU spikes on a 1 GB NAS container; stalled proxies hang indefinitely. | [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) |
| **GPX Crash & Edge Bugs** | `TrackShape` (`bits.tsx` L124–125) spreads `Math.min(...lon)` / `Math.max(...lon)` over undecimated imported GPX coordinates (`RangeError: Maximum call stack size exceeded` on long 1 Hz tracks); `fromGpx` treats empty `lat=""`/`lon=""` as `0` (Null Island) and only checks `points[0]` for `<time>`. | Large Garmin/Strava GPX imports crash Tours/Detail views; malformed GPX attributes corrupt tracks silently. | [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) |
| **Hardcoded Graz Map Center** | Despite worldwide BRouter `.rd5` coverage (EU + Taiwan defaults), `MapView.tsx` and `Planner.tsx` always initialize on Graz (`[15.4395, 47.0707]`) without persisting the last viewport. | Users outside Styria must pan across Europe on every fresh visit. | [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) |
| **NAS Security & CF Access** | `nas/nginx.conf` omits browser security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), body-size caps, and `limit_req`; `vite.config.ts` omits `/^\/cdn-cgi\//` from SW `navigateFallbackDenylist`; `docker-compose.yml` lacks container healthchecks; `npm audit` flags 4 moderate build-time advisories (`glob`/`minimatch`). | Missing defense-in-depth headers & rate limits; potential Service Worker interference with Cloudflare Access login routes. | [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) |
| **CI & Automated Guardrails** | No `.github/workflows/ci.yml`, no ESLint/Prettier verification (despite `.prettierrc`), no automated `architecture.test.ts` enforcing React-free `lib/`, and `store.ts` `parseBackup` uses `any` without coordinate/enum range checks. | Regressions, layer leaks, and malformed backup imports are not caught automatically in PRs. | [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) |
| **Resilience & Modularization** | No React Error Boundary (WebGL loss or corrupt state blanks the app); `usePlanner.ts` serializes full route geometry to `localStorage` on every keystroke and keeps unbounded undo history; `Planner.tsx` (596 LOC) and `styles.css` (1,630 LOC) are monolithic. | Higher maintenance friction and unnecessary main-thread serialization overhead. | [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) |
| **UI/UX Ergonomics & Mobile** | Missing global `touch-action: manipulation`, `< 44 px` touch targets (`.rides button`, MapLibre controls), missing scroll containment, non-reactive `window.innerWidth` height checks in `RouteHero` callers, and no mobile sheet scrim / Escape dismiss. | Suboptimal mobile ergonomics and stale hero layout after orientation change. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8), [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) |

---

## 2. Cycling Planner Community Perspective (2025–2026)

Common high-value features requested by road, gravel, and touring cyclists:

1. **Named Major Climbs & Destination in Elevation Profile ([#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11)):** Because BRouter `.rd5` segments do not carry street or POI names, combining a compact offline OSM pass/saddle index (`mountain_pass=yes`, `natural=saddle`, ODbL / Wikidata CC0) with cached keyless Photon reverse geocoding gives major climbs and the route destination meaningful names in `RouteHero` and `RouteDetail`.
2. **Instant Place / Pass Search ([#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10)):** Essential now that BRouter covers all of Europe (and beyond) so users can jump straight to a mountain pass or train station.
3. **Wind & Weather Reality + Cross-Device Sync ([#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10)):** Opt-in Open-Meteo wind vectors sharpen FTP riding times, and an optional lightweight NAS tour sync avoids manual JSON backup transfers between desktop and phone.

---

## 3. Prioritized Issue Backlog

### Phase 1 — Correctness, Performance & Hardening (Immediate Priority)
- **#1** `perf(web)` — Memoize suggestion riding-time calculations in `Planner.tsx` & tighten chunk limit
- **#2** `perf(suggest)` — Bound concurrent BRouter requests + add per-request timeouts & progress
- **#3** `fix(gpx)` — Prevent stack overflow on large GPX tracks & guard empty lat/lon attributes
- **#4** `fix(map)` — Persist last viewport / use geolocation instead of always opening on hardcoded Graz
- **#5** `arch(ops)` — Add NAS nginx security headers & rate limits, `/cdn-cgi/` SW bypass & Docker healthchecks
- **#6** `arch(ci)` — Add GitHub Actions CI workflow, lint/format checks & `architecture.test.ts`

### Phase 2 — UI/UX Polish & Structural Refactoring
- **#8** `ui(ergonomics)` — `touch-action: manipulation`, 44 px touch targets, scroll containment & press states
- **#9** `ui(mobile)` — Reactive `RouteHero` resize handling, bottom-sheet scrim/Escape dismiss & unsaved cue
- **#7** `arch(web)` — React Error Boundary, debounced draft persistence + bounded undo, decompose `Planner.tsx` & `styles.css`

### Phase 3 — High-Value Cycling Features (Roadmap)
- **#11** `feat(profile)` — Label major climbs & destination in elevation panorama (offline OSM passes + cached Photon reverse geocoding)
- **#10** `feat(bike)` — Keyless address/POI search, opt-in Open-Meteo wind-aware riding time & optional self-hosted NAS tour sync
