# 🚴 BikeTourPlanner — Roadmap & Release History

> **Open-source, self-hosted cycling route planner (AGPL-3.0)** · Local BRouter 1.7.11 routing (worldwide `.rd5` tiles), sketch-to-route & discovery search, interactive elevation panorama with named climbs, FTP + live-wind physics, tour library & yearly statistics.

---

## Release History (Retrospective)

### v1.0 — Public Open-Source Foundation (`graphhopper` branch, 2026-12-26)
- **Initial Release (`d4c6cec`):**
  - Local **GraphHopper 11** routing engine (`bike` profile in Landmarks/LM mode with SRTM elevation) + Windows 1-click launcher (`Starten.cmd` / `start.ps1`).
  - **Sketch-to-Route & Tap-to-Route:** Freehand mouse/pen/touch drawing with a single 0–100 fidelity slider, automatic dead-end pruning, point dragging/removal, and undo/redo (`Ctrl+Z`).
  - **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* + *Alle, Ruhig, Nur Nebenstraßen, Viel Radweg, Nur Radweg*.
  - **Route Discovery (`suggest.ts`):** 12-heading × round/narrow ellipse search for loops, out-and-back, and one-way rides with length/climbing range sliders, retrace penalty, and directional diversity.
  - **Elevation Panorama & Physics (`RouteHero.tsx`, `profile.ts`):** Interactive ridge chart synced to MapLibre map (incl. 3D Tilezen relief), numbered climbs, and FTP/weight power-balance riding times.
  - **Tours, Statistics & Offline PWA:** IndexedDB persistence, JSON backup/restore, GPX import/export, Web Share Sheet, Komoot/Garmin handoff, year-over-year cumulative chart, `vite-plugin-pwa` offline support, and NAS Docker Compose stack.
- **GNU AGPL-3.0 Licensing (`9972752`):** Switched repository license to **AGPL-3.0-only** with full third-party attribution in `NOTICE`.

### v1.1 — BRouter 1.7.11 Multi-Region Engine & Portainer Build (`main`, 2026-12-26)
- **BRouter Engine Migration (`0a44457`):** Replaced GraphHopper with **BRouter 1.7.11** + single tunable profile (`routing/profiles/ride.brf`) using worldwide 5×5° `.rd5` tiles with zero graph import; removed `@turf/buffer` / `@turf/jsts`, cutting main JS bundle from 582 kB to **294.8 kB**.
- **Water & Timeout Resilience (`77e5836`):** Added 8 s local / 20 s NAS per-route time limits, skipped retrying timed-out searches, and dropped lake-detour directions exceeding 2× target length.
- **Direct Portainer NAS Build (`6ea365a`–`9667dec`):** Added multi-stage `nas/Dockerfile` (with SHA-256 verification for BRouter), automatic `.rd5` tile bootstrapping (`nas/routing.sh`), and strict `location = /brouter` proxy isolation in `nas/nginx.conf`.
- **Promoted to `main` (`b38ecaa`):** Merged `brouter` onto `main` while preserving GraphHopper 11 on the `graphhopper` branch.

### v1.2 — Architecture Hardening, Usability Polish & Cycling Features (2026-12-26)
- **Performance & Routing Resilience ([#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1), [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2)):** Memoized suggestion riding times in `Planner.tsx`, bounded `suggest()` concurrency (`MAX_CONCURRENCY = 6`) with live search progress (`done/total`), and added a 30 s client-side `AbortSignal` timeout in `routing.ts`.
- **GPX Safety & Viewport Persistence ([#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3), [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4)):** Replaced argument-spread `Math.min/max` with stack-safe `minMax()` (verified at 150k points), guarded empty `lat=""`/`lon=""`/`<ele/>` attributes, added delayed/`<metadata>` timestamp scanning, and persisted map viewport (`center`/`zoom`) in `localStorage`.
- **NAS Security, CF Access & CI Guardrails ([#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5), [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6)):** Added nginx security headers, `limit_req`, `client_max_body_size`, Docker healthchecks, `/^\/cdn-cgi\//` SW `navigateFallbackDenylist`, `.github/workflows/ci.yml`, `architecture.test.ts` (zero React in `lib/`, zero circular imports), and strict `parseBackup` validation (52 unit tests passing).
- **Resilience & Usability Polish ([#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7), [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8), [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9)):** Added React `ErrorBoundary`, debounced draft persistence + capped 50-step undo history, extracted `ui/planner/Controls.tsx`, added `touch-action: manipulation`, ≥ 40–44 px touch targets, scroll containment (`overscroll-behavior: contain`, `scrollbar-gutter: stable`), tactile press feedback, reactive `useMediaQuery` for `RouteHero`, mobile bottom-sheet scrim + `Escape` dismiss, controlled weight input, and saved/unsaved state indicator.
- **Named Climbs, Place Search & Live-Wind Physics ([#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11), [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10)):** Keyless Photon pass/summit & destination naming (cached in `route.placeNames` & shown on major climbs in `RouteHero` + full climb list in `RouteDetail`), keyless Photon place/pass search in Planner, and opt-in Open-Meteo headwind/tailwind + temperature adjustment in `RouteDetail`.
- **Optional Self-Hosted NAS Tour Sync ([#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10)):** Zero-dependency Node sync sidecar (`nas/sync.mjs`, atomic JSON + 3 rotating backups, optional `SYNC_TOKEN`, Docker volume `tours:/data`), offline-first per-tour LWW merge with `rides`/`placeNames` union & 90-day tombstones (`web/src/lib/sync.ts`), and an unobtrusive Cloud status & diagnostics popover in the header (auto-hidden when running locally without a sync server).
- **On-Demand `.rd5` Tile Download Pipeline ([#13](https://github.com/punkueberfall/BikeTourPlanner/issues/13)):** Transparent BRouter proxy pipeline (`nas/tiles.mjs`) that detects missing `.rd5` segments on first route request in any new region, streams them atomically (`.part` → `rename`) with concurrent-request deduplication, 24 h ocean-404 negative cache, 500 MB free-disk guard, `GET /api/tiles` status endpoint, Portainer `Control: Total` compose fix, and automatic BRouter retry + UI toast.
- **Pass/Road Closure & Summit Snow Checks + Map Climb Highlights ([#12](https://github.com/punkueberfall/BikeTourPlanner/issues/12), [#14](https://github.com/punkueberfall/BikeTourPlanner/issues/14)):** Pulsing search highlight pin with `+ Punkt`, highlighted route climbs with summit badges on `MapView`, automatic pass climb-approach discovery (`web/src/lib/approaches.ts`), and 3-source closure checks (`nas/closures.mjs` optional TomTom Incidents v5 proxy with 10-min cache + keyless OSM `access:conditional`/construction + Open-Meteo summit snow/frost).
- **Wind-Optimized Loop Discovery, Weather Analysis & Right-Click Pan ([#15](https://github.com/punkueberfall/BikeTourPlanner/issues/15)):** Opt-in *"Rückenwind heim (Live-Wind)"* loop ranking in Find mode (`windPenalty` in `suggest.ts`), richer Open-Meteo weather card (condition, gusts, precipitation, outbound vs. return wind analysis & reverse hint in `RouteDetail`), and right-click map panning without 3D drag-rotation.
- **Multi-User Cloudflare Access Sync Isolation ([#16](https://github.com/punkueberfall/BikeTourPlanner/issues/16)):** Automatic per-user tour storage (`users/<sha256>.json`) from `Cf-Access-Authenticated-User-Email` in `nas/sync.mjs`, optional `PRIMARY_USER` binding to the LAN `tours.json` file, and active-user display via `X-Sync-User` in `SyncStatus.tsx`.
- **Sidebar Visual Harmony & Elevation Profile Warning Markers ([#17](https://github.com/punkueberfall/BikeTourPlanner/issues/17), [#18](https://github.com/punkueberfall/BikeTourPlanner/issues/18)):** 12-column flush grid for the 7 ridge-profile cards, unified uppercase section labels, golden selection ring, custom Lucide dropdown chevron, and interactive `!` closure/snow markers directly on the elevation panorama (`RouteHero`) synced with clickable `km`-badged warning cards.
- **Excellence Sprints — Security, Workflow & Architecture ([#20](https://github.com/punkueberfall/BikeTourPlanner/issues/20)–[#25](https://github.com/punkueberfall/BikeTourPlanner/issues/25)):**
  - **Security & NAS Hardening (`#20`, `#21`):** Cryptographic RS256 `Cf-Access-Jwt-Assertion` JWKS verification (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`), non-poisonable sync queue with pre-queue body reads & prototype-pollution protection, strict `Content-Security-Policy` (`script-src 'self'` via external `theme.js`) + consistent Nginx headers, `.rd5` content/size validation + orphan cleanup, and non-root `routing` container with `no-new-privileges` & `cap_drop: ALL`.
  - **UX & Workflow Polish (`#22`, `#23`):** Structural `isPlanSaved` check across reloads/syncs, non-clobbering Undo toast stack, search cancel button, `Space`-pan blur reset, `clear()` Undo preserving tour name/ID, 1-click *„Richtung umkehren“* on the live-wind tip, tour search/sort/inline rename, slow tile-load hint, and clean sibling ARIA warning buttons on `RouteHero`.
  - **Modularity & CI (`#24`, `#25`, `#27`–`#29`):** Modularized `styles.css` into `web/src/styles/*`, extracted `ui/map/drawing.ts` & `ui/planner/FindPanel.tsx`, memoized `YearClimb`, capped client caches, pinned all Docker base images by SHA-256 digest + enforced `read_only: true` + `tmpfs` on `web`/`sync` (`#27`), added Prettier CI check + scheduled/manual Headless Chrome E2E workflow (`.github/workflows/e2e.yml`, `#28`), and added drag-and-drop/keyboard waypoint reordering + direct yellow route-line dragging to insert/shape via points (`#29`, `77` unit/contract/UI tests passing).

---

## Upcoming Roadmap

All planned architecture, security, usability, and cycling-feature issues (`#1`–`#29`) are complete! New ideas and bug reports are tracked in [GitHub Issues](https://github.com/punkueberfall/BikeTourPlanner/issues).

---

## Related Documentation
- [Architecture Review & Roadmap (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/main/docs/architecture-review-and-roadmap.md)
- [UI/UX Design Review (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/main/docs/ui-design-review.md)
- [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues?q=is%3Aissue+is%3Aopen)
