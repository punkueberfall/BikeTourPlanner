# BikeTourPlanner — Architecture Review & Cycling Roadmap

> **Audit Date:** 2026-12-26 · **Baseline Commit:** `9972752` · **Test Suite:** 5 unit files / 36 tests passing (+ 19 live integration tests, Vitest 5.1.2) · **Build:** `tsc --noEmit` + Vite 8.4.6 clean (PWA precache 2,305 KiB)

---

## 1. System Architecture Assessment

BikeTourPlanner uses a clean client-heavy PWA architecture backed by a stateless local/NAS GraphHopper 11 routing engine, with strict separation between pure TypeScript domain modules (`web/src/lib/`) and React UI (`web/src/ui/`):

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
    Types["rideTypes.ts (7 Ride Types, 5 Ways)"]
    Sketch["sketch.ts (Simplification, Turf Corridor)"]
    Routing["routing.ts (GH Client, Spur Pruning, Facts)"]
    Suggest["suggest.ts (12-Heading Search & Ranking)"]
    Profile["profile.ts (SRTM Smoothing, Climbs, FTP Physics)"]
    Data["gpx.ts, stats.ts, store.ts (IDB/LS), format.ts"]
  end

  subgraph Edge["Local Proxy / NAS Nginx"]
    Proxy["Vite /gh Proxy (dev) · nginx /gh/ (NAS)"]
  end

  subgraph Engine["GraphHopper 11 (Landmarks / LM Mode)"]
    GH["POST /route (custom_model) · GET /health · GET /info"]
    Graph["OSM Extract (.pbf -> graph-cache) + SRTM"]
    GH --> Graph
  end

  subgraph Storage["Browser Storage & External Tiles"]
    IDB["IndexedDB (Tours) + localStorage (Settings/Draft)"]
    Tiles["OpenFreeMap Vector Tiles + Tilezen Terrarium DEM (SW cached)"]
  end

  UI --> Domain
  State --> Domain
  Routing -->|Same-origin HTTPS/HTTP JSON| Proxy --> GH
  Data --> IDB
  UI --> Tiles
```

### Codebase Footprint (Verified)
- **Total TypeScript/TSX (`web/src/`):** ~2,840 LOC across 19 source files + **1,630 LOC** stylesheet (`styles.css`).
- **Largest files:** `styles.css` (1,630), `Planner.tsx` (597), `MapView.tsx` (423), `Analytics.tsx` (376), `App.tsx` (295), `routing.ts` (260), `RouteHero.tsx` (230).
- **Production bundle (`vite build`):**
  - `dist/assets/index-*.js`: **582.23 kB** (161.90 kB gzip) — eager entry chunk (contains `@turf/jsts` via `@turf/buffer`).
  - `dist/assets/MapView-*.js`: **1,026.07 kB** (272.40 kB gzip) — lazy-loaded.
  - `dist/assets/maplibre-gl-worker-*.js`: **503.70 kB** — dedicated web worker.
  - `dist/assets/Analytics-*.js`: **10.53 kB** (3.89 kB gzip) — lazy-loaded.
  - `dist/assets/index-*.css` (25.91 kB) + `MapView-*.css` (71.20 kB).

### What Is Already Excellent
- **Pure, React-free domain core (`web/src/lib/`):** All routing, geometry, climb detection, riding-time physics, GPX parsing, and statistics are isolated from React and cleanly unit-tested (`36` fast unit tests in `< 1 s`).
- **Single source of truth for ride semantics (`rideTypes.ts`):** Priority rules, rolling resistance, FTP effort, search length defaults, hero sky palettes, and ranking mismatch live in one cohesive module, with an automated test ensuring all `multiply_by` values stay `<= 1` for Landmarks compatibility.
- **Thoughtful cycling heuristics:** Corridor-constrained sketch routing, automatic dead-end spur pruning (`findSpurs`), 12-heading × 2-ellipse-width route discovery with retrace penalty and ≥ 45° angular diversity, and SRTM moving-average smoothing + flat run-up trimming in `findClimbs`.
- **Self-hosted & offline-first craftsmanship:** Plain-HTTP NAS compatibility (`crypto.getRandomValues` fallback for `newId()`), atomic IndexedDB commits (`tx.oncomplete`), Cloudflare Access expired-session recovery (`opaqueredirect` → `/gh/login`), and comprehensive headless Chrome E2E verification (`scripts/check.mjs`).

### Concrete Architecture, Reliability, Performance & Security Gaps Found

| Area | Finding | Impact | Tracked Issue |
| --- | --- | --- | :---: |
| **Bundle Size & Render Perf** | `index-*.js` is **582.23 kB** because `@turf/buffer` bundles `@turf/jsts` eagerly into the main entry chunk; `Planner.tsx` (L253) also runs `buildProfile` + `rideTimes` inline on every render for each suggestion card (including 60 fps elevation hovers). | Unnecessarily heavy PWA initial load + avoidable CPU work while hovering the elevation panorama. | [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) |
| **Unbounded Routing Burst** | `suggest.ts` fires up to **48 concurrent `attempt()` chains** (`2 targets × 2 widths × 12 headings`, each up to 3 rounds × up to 4 GH requests) via unbounded `Promise.allSettled`, and `routing.ts` has no client-side request timeout. | Can saturate CPU or OOM-kill a 1 GB RAM NAS GraphHopper container (especially on larger OSM extracts) and hang indefinitely on stalled connections. | [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) |
| **GPX Crash & Edge Bugs** | `TrackShape` (`bits.tsx` L124–125) spreads `Math.min(...lon)` / `Math.max(...lon)` over undecimated imported GPX coordinates (`RangeError: Maximum call stack size exceeded` on long 1 Hz tracks); `fromGpx` treats empty `lat=""`/`lon=""` as `0` (Null Island) and only checks `points[0]` for `<time>`. | Large Garmin/Strava GPX imports crash Tours/Detail views; malformed GPX attributes corrupt tracks silently. | [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) |
| **Hardcoded Region Metadata** | Graz coordinates (`[15.4395, 47.0707]`) and `"Steiermark"` error text are hardcoded in `MapView.tsx`, `Planner.tsx`, and `routing.ts` instead of reading `bbox` from GraphHopper's `GET /gh/info`. | Swapping the `.osm.pbf` for another region (as documented in README) opens on Graz and displays wrong out-of-bounds copy. | [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) |
| **NAS Security & CF Access** | `nas/nginx.conf` proxies all of `/gh/*` (exposing GH web UI / `/mvt` / `/isochrone`), omits security headers, body-size caps, and rate limiting; `vite.config.ts` omits `/^\/cdn-cgi\//` from SW `navigateFallbackDenylist`; `docker-compose.yml` lacks healthchecks; `npm audit` reports 4 moderate build-time advisories (`glob`/`minimatch`). | Over-exposed GraphHopper surface on NAS; potential Service Worker interference with Cloudflare Access login routes. | [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) |
| **CI & Automated Guardrails** | No `.github/workflows/ci.yml`, no ESLint/Prettier verification (despite `.prettierrc`), no automated `architecture.test.ts` enforcing React-free `lib/`, and `store.ts` `parseBackup` uses `any` without coordinate/enum range checks. | Regressions, layer leaks, and malformed backup imports are not caught automatically in PRs. | [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) |
| **Resilience & Modularization** | No React Error Boundary (WebGL loss or corrupt state blanks the app); `usePlanner.ts` serializes full route geometry to `localStorage` on every keystroke and keeps unbounded undo history; `Planner.tsx` (597 LOC) and `styles.css` (1,630 LOC) are monolithic. | Higher maintenance friction and unnecessary main-thread serialization overhead. | [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) |
| **UI/UX Ergonomics & Mobile** | Missing global `touch-action: manipulation`, `< 44 px` touch targets (`.rides button`, MapLibre controls), missing scroll containment, non-reactive `window.innerWidth` height checks in `RouteHero` callers, and no mobile sheet scrim / Escape dismiss. | Suboptimal mobile ergonomics and stale hero layout after orientation change. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8), [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) |

---

## 2. Cycling Planner Community Perspective (2025–2026)

Common pain points among road, gravel, and touring cyclists using self-hosted and commercial planners (Komoot, BRouter, Strava Routes, RideWithGPS):

1. **Instant Place / Pass Search:** Drawing freehand is fantastic around home, but planning a weekend ride from a mountain pass or train station requires typing a town/pass name rather than zooming out and hunting across the map.
2. **Wind & Weather Reality:** Still-air FTP estimates are accurate on calm days, but a 20 km/h headwind on an exposed valley return leg changes both pacing and ideal loop direction (ride *into* the wind first, return with a tailwind).
3. **Seamless Desktop → Phone Handoff:** Cyclists typically plan on a wide desktop screen and export/ride from their phone or bike computer — a lightweight optional NAS sync avoids manual JSON backup/import transfers.

These are captured as planned feature scope in [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10).

---

## 3. Prioritized Issue Backlog

### Phase 1 — Correctness, Performance & Hardening (Immediate Priority)
- **#1** `perf(web)` — Eliminate eager `@turf/jsts` from 582 kB main bundle & memoize suggestion durations
- **#2** `perf(suggest)` — Bound concurrent GraphHopper requests + add per-request timeouts & progress
- **#3** `fix(gpx)` — Prevent stack overflow on large GPX tracks & guard empty lat/lon attributes
- **#4** `fix(routing)` — Read map bounds & center dynamically from GraphHopper `/info`
- **#5** `arch(ops)` — Harden NAS nginx proxy, add `/cdn-cgi/` SW bypass & Docker healthchecks
- **#6** `arch(ci)` — Add GitHub Actions CI workflow, lint/format checks & `architecture.test.ts`

### Phase 2 — UI/UX Polish & Structural Refactoring
- **#8** `ui(ergonomics)` — `touch-action: manipulation`, 44 px touch targets, scroll containment & press states
- **#9** `ui(mobile)` — Reactive `RouteHero` resize handling, bottom-sheet scrim/Escape dismiss & unsaved cue
- **#7** `arch(web)` — React Error Boundary, debounced draft persistence + bounded undo, decompose `Planner.tsx` & `styles.css`

### Phase 3 — High-Value Cycling Features (Roadmap)
- **#10** `feat(bike)` — Keyless address/POI search, opt-in Open-Meteo wind-aware riding time & optional self-hosted NAS tour sync
