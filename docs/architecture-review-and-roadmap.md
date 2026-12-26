# BikeTourPlanner — Architecture Review & Cycling Roadmap

> **Audit & Delivery Date:** 2026-12-26 · **Baseline Branch / Commit:** `main` (`6ecf09a`) · **Test Suite:** 13 unit/contract/UI files / **77 tests passing** (+ 19 live routing tests, Vitest 5.1.2) · **CI:** GitHub Actions green (Node 22 · `nas/` syntax + Prettier + `typecheck` + `test` + `build` + weekly/manual Headless Chrome E2E)

---

## 1. System Architecture Assessment

BikeTourPlanner (`main`) follows a clean, offline-first PWA architecture backed by a stateless local/NAS **BRouter 1.7.11** routing engine and a zero-dependency Node sidecar (`nas/sync.mjs`) for tour sync, on-demand `.rd5` tile downloads, and optional TomTom live closure checks. Layer isolation is enforced automatically by [`web/test/architecture.test.ts`](../web/test/architecture.test.ts) (**zero React/UI/MapLibre imports in `web/src/lib/`**, **zero circular imports** across `web/src/`). *(The `graphhopper` branch keeps the earlier GraphHopper 11 version preserved.)*

```mermaid
flowchart LR
  subgraph Client["Client PWA (React 19 + Vite 8 + MapLibre GL)"]
    Shell["App.tsx + ErrorBoundary + SyncStatus"]
    State["usePlanner.ts (Debounced Draft, 50-Step Undo)"]
    UI["src/ui/* (Planner, MapView, RouteHero, RouteDetail, Tours, Analytics)"]
    Shell --> UI
    Shell --> State --> UI
  end

  subgraph Domain["Pure Domain Core (web/src/lib/ — zero React)"]
    Types["rideTypes.ts (7 Ride Types, 5 Ways, BRF Costs)"]
    Routing["routing.ts, sketch.ts, suggest.ts (6-Worker Pool), approaches.ts"]
    Physics["profile.ts (SRTM Smoothing, Climbs, FTP + Wind Physics)"]
    Intel["places.ts (Photon), weather.ts (Open-Meteo), closures.ts (3-Source)"]
    Data["gpx.ts, stats.ts, store.ts (IDB/LS), sync.ts (LWW + Tombstones)"]
  end

  subgraph NAS["NAS Docker Stack (nas/)"]
    Nginx["nginx (Security Headers, Rate Limits, /brouter + /api/)"]
    Sidecar["sync sidecar (sync.mjs + tiles.mjs + closures.mjs, ~25 MB RAM)"]
    BR["BRouter 1.7.11 (ride.brf + 5x5° .rd5 tiles)"]
    VolTiles[("tiles volume (.rd5)")]
    VolTours[("tours volume (tours.json + .1..3)")]
    Nginx --> Sidecar
    Sidecar -->|On-Demand .rd5 Pipeline| BR
    Sidecar <--> VolTiles
    BR --> VolTiles
    Sidecar <--> VolTours
  end

  subgraph External["Optional / Keyless External Services"]
    Open["OpenFreeMap · Tilezen DEM · Photon · Open-Meteo · Overpass"]
    TomTom["TomTom Incidents v5 (optional TOMTOM_API_KEY, 10-min cache)"]
  end

  UI --> Domain
  State --> Domain
  Routing -->|Same-origin POST /brouter| Nginx
  Data -->|Offline-first POST /api/tours/sync| Nginx
  Intel --> Open
  Sidecar -->|Server-side proxy| TomTom
```

### Verified Metrics (`v1.2`)
- **Automated Tests:** `13` test files / **`77` unit, architecture, security, sync-contract, tile-pipeline, closure & React UI tests passing** in `~1.2 s` (plus `19` live BRouter integration tests and `.github/workflows/e2e.yml`).
- **Production Bundle (`vite build`):**
  - `dist/assets/index-*.js`: **341.04 kB** (`111.57 kB` gzip) — down from 582 kB on the old GraphHopper branch (`@turf/jsts` removed).
  - `dist/assets/MapView-*.js`: **1,032.05 kB** (`273.97 kB` gzip) — lazy-loaded.
  - `dist/assets/maplibre-gl-worker-*.js`: **503.70 kB** — dedicated web worker.
  - `dist/assets/Analytics-*.js`: **10.79 kB** (`3.99 kB` gzip) — lazy-loaded.

### What Is Strong
- **Enforced architectural boundaries:** `web/test/architecture.test.ts` guarantees `web/src/lib/` stays 100 % React/UI-free and circular-import-free on every CI run.
- **Zero-import worldwide routing with on-demand `.rd5` pipeline (`nas/tiles.mjs`):** Missing 5×5° tiles download transparently on first route click in any new region (streamed atomically `.part` → `rename`, concurrent-request deduplication, 24 h ocean-404 negative cache, 500 MB free-disk guard).
- **Resilient, offline-first multi-user sync (`nas/sync.mjs` + `web/src/lib/sync.ts`):** Zero-dependency Node sidecar (~25 MB RAM) with automatic per-user isolation via Cloudflare Access (`Cf-Access-Authenticated-User-Email` → `users/<sha256>.json`, optional `PRIMARY_USER`), atomic writes, 3 rotating backups, deterministic per-tour LWW merge, ride-date & place-name union, 90-day tombstones, and silent `404` fallback when running locally without a NAS.
- **Defense-in-depth NAS operations:** Strict `location = /brouter` & `/api/` isolation, security headers, rate limits, Docker healthchecks, SHA-256 verification of BRouter downloads, `/^\/cdn-cgi\//` & `/^\/api\//` Service-Worker denylist, and server-side-only `TOMTOM_API_KEY`.

---

## 2. Architecture Audit Findings & Delivery Status (All Delivered in `v1.2`)

| Issue | Area | Resolution Delivered on `main` | Status |
| :---: | --- | --- | :---: |
| [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) | **Render Perf** | Memoized suggestion riding-time calculations in `Planner.tsx` (zero physics recomputation on 60 fps elevation hovers). | ✅ Closed |
| [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) | **BRouter Concurrency** | Added 6-worker `runPool` with incremental progress in `suggest.ts` and client-side `AbortSignal` timeout in `routing.ts`. | ✅ Closed |
| [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) | **GPX Safety** | Replaced spread `Math.min/max` with stack-safe `minMax()` (verified at 150k points); guarded empty `lat=""`/`lon=""`/`<ele/>` and delayed/`<metadata>` timestamps. | ✅ Closed |
| [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) | **Worldwide Viewport** | Persisted map `center`/`zoom` in `localStorage` (`loadViewport`/`saveViewport`) with strict bounds validation. | ✅ Closed |
| [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) | **NAS & PWA Security** | Added nginx security headers & `limit_req`, Docker healthchecks, and `/^\/cdn-cgi\//` + `/^\/api\//` in Workbox `navigateFallbackDenylist`. | ✅ Closed |
| [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) | **CI & Guardrails** | Added `.github/workflows/ci.yml`, `architecture.test.ts`, and strict `any`-free `parseBackup` validation. | ✅ Closed |
| [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) | **Resilience & Modularity** | Added German `ErrorBoundary`, debounced draft writes + 50-step undo cap, and extracted `web/src/ui/planner/Controls.tsx`. | ✅ Closed |
| [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | **UI Ergonomics** | Applied Ortinga Drive usability polish (`touch-action: manipulation`, ≥ 40–44 px touch targets, scroll containment, tactile press states) while preserving original design. | ✅ Closed |
| [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | **Mobile & Forms** | Added reactive `useMediaQuery` for `RouteHero`, mobile sheet scrim + `Escape` dismiss, controlled weight input, and saved/unsaved button state. | ✅ Closed |
| [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10) | **Search, Wind & Sync** | Delivered keyless Photon place/pass search, opt-in Open-Meteo live wind & temperature physics, and optional zero-dep NAS tour sync sidecar (`nas/sync.mjs`). | ✅ Closed |
| [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11) | **Named Climbs** | Delivered Photon summit/pass & destination naming cached in `route.placeNames`, shown in `RouteHero` (major climbs + destination) and `RouteDetail` climb list. | ✅ Closed |
| [#12](https://github.com/punkueberfall/BikeTourPlanner/issues/12) | **Pass Closures & Map Climbs** | Delivered 3-source closure checks (optional TomTom Incidents proxy + OSM `access:conditional` + Open-Meteo summit snow/frost), route climb map highlights, and automatic pass climb-approach discovery (`approaches.ts`). | ✅ Closed |
| [#13](https://github.com/punkueberfall/BikeTourPlanner/issues/13) | **On-Demand `.rd5` Pipeline** | Added transparent BRouter tile-download pipeline (`nas/tiles.mjs`) with request dedup, atomic `.part` rename, ocean-404 cache, 500 MB guard & Portainer `Control: Total` compose fix. | ✅ Closed |
| [#14](https://github.com/punkueberfall/BikeTourPlanner/issues/14) | **Map Search & Approaches** | Added pulsing search highlight pin with `+ Punkt`, highlighted route climbs & summit badges on `MapView`, and automatic pass climb-approach discovery. | ✅ Closed |
| [#15](https://github.com/punkueberfall/BikeTourPlanner/issues/15) | **Wind Loops & Map Pan** | Added opt-in *"Rückenwind heim"* live-wind loop optimization, outbound/return wind & weather analysis in `RouteDetail`, and right-click map panning (`dragRotate.disable()`). | ✅ Closed |
| [#16](https://github.com/punkueberfall/BikeTourPlanner/issues/16) | **Multi-User Sync** | Added automatic per-user tour isolation via Cloudflare Access `Cf-Access-Authenticated-User-Email` (`users/<sha256>.json`), optional `PRIMARY_USER` & `X-Sync-User` badge. | ✅ Closed |
| [#17](https://github.com/punkueberfall/BikeTourPlanner/issues/17) | **Sidebar Harmony** | Refined Planner sidebar into a cohesive 12-column profile grid, unified uppercase labels, golden active selection ring, `10px` radii & custom Lucide dropdown chevron. | ✅ Closed |
| [#18](https://github.com/punkueberfall/BikeTourPlanner/issues/18) | **Profile Alert Markers** | Mapped every closure/snow warning to its exact profile index (`at`) and rendered interactive `!` markers & detail cards directly on `RouteHero` synced with clickable `km`-badged notices. | ✅ Closed |
| [#20](https://github.com/punkueberfall/BikeTourPlanner/issues/20) | **Sync & JWT Security** | Added RS256 Cloudflare Access JWT JWKS verification, non-poisonable sync queue with pre-queue body reading, prototype-pollution guards, payload bounds & server timeouts. | ✅ Closed |
| [#21](https://github.com/punkueberfall/BikeTourPlanner/issues/21) | **CSP & Container Ops** | Externalized `theme.js` for strict `script-src 'self'` CSP, unified Nginx headers, validated `.rd5` content/size + orphan cleanup, and hardened non-root containers (`no-new-privileges`, `cap_drop: ALL`). | ✅ Closed |
| [#22](https://github.com/punkueberfall/BikeTourPlanner/issues/22) | **UX Reliability Fixes** | Fixed `isPlanSaved` structural route check, non-clobbering Undo toast stack, search cancel button, `Space`-pan blur reset & `clear()` Undo metadata preservation. | ✅ Closed |
| [#23](https://github.com/punkueberfall/BikeTourPlanner/issues/23) | **Workflow & ARIA Polish** | Added 1-click *„Richtung umkehren“* on wind tip, tour search/sort/inline rename, slow tile-load hint, smooth scroll to panorama & sibling ARIA warning buttons. | ✅ Closed |
| [#24](https://github.com/punkueberfall/BikeTourPlanner/issues/24) | **Modularity & Perf** | Split `styles.css` into `web/src/styles/*`, extracted `ui/map/drawing.ts` & `ui/planner/FindPanel.tsx`, memoized `YearClimb`, capped in-memory caches & refreshed `CLAUDE.md`. | ✅ Closed |
| [#25](https://github.com/punkueberfall/BikeTourPlanner/issues/25) | **CI & UI/Contract Tests** | Aligned Node 22 across CI & Docker, added `nas/` syntax check, client/server sync contract parity tests & `jsdom` React UI tests. | ✅ Closed |
| [#27](https://github.com/punkueberfall/BikeTourPlanner/issues/27) | **Supply-Chain & Read-Only** | Pinned all 4 Docker base images in `nas/Dockerfile` by official multi-arch SHA-256 digests and enforced `read_only: true` + `tmpfs` on `web` & `sync`. | ✅ Closed |
| [#28](https://github.com/punkueberfall/BikeTourPlanner/issues/28) | **Prettier & E2E CI** | Added `prettier --check` to CI and a scheduled/manual Headless Chrome + live BRouter E2E workflow (`.github/workflows/e2e.yml`). | ✅ Closed |
| [#29](https://github.com/punkueberfall/BikeTourPlanner/issues/29) | **Waypoint Reorder & Route Drag** | Added drag-and-drop & keyboard waypoint reordering in `PointList` plus direct yellow route-line dragging to insert via points or smoothly bend freehand routes (`77` tests passing). | ✅ Closed |
| [#31](https://github.com/punkueberfall/BikeTourPlanner/issues/31) | **Final 10/10 Polish** | Added `read_only: true` + `tmpfs` on `routing`, `.github/dependabot.yml`, Biome static linting in CI, magnetic white hover preview dot on the yellow route line, and touch `↑`/`↓` waypoint reorder buttons. | ✅ Closed |
