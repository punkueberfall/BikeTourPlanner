# 🚴 BikeTourPlanner — Roadmap & Release History

> **Open-source, self-hosted cycling route planner (AGPL-3.0)** · Local BRouter 1.7.11 routing (worldwide `.rd5` tiles), sketch-to-route & discovery search, interactive elevation panorama, FTP climb physics, tour library & yearly statistics.

---

## Release History (Retrospective)

### v1.0 — Public Open-Source Foundation (`main`, 2026-12-26)
- **Initial Release (`d4c6cec`):**
  - Local **GraphHopper 11** routing engine (`bike` profile in Landmarks/LM mode with SRTM elevation) + Windows 1-click launcher (`Starten.cmd` / `start.ps1`).
  - **Sketch-to-Route & Tap-to-Route:** Freehand mouse/pen/touch drawing with a single 0–100 fidelity slider, automatic dead-end pruning, point dragging/removal, and undo/redo (`Ctrl+Z`).
  - **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* + *Alle, Ruhig, Nur Nebenstraßen, Viel Radweg, Nur Radweg*.
  - **Route Discovery (`suggest.ts`):** 12-heading × round/narrow ellipse search for loops, out-and-back, and one-way rides with length/climbing range sliders, retrace penalty, and directional diversity.
  - **Elevation Panorama & Physics (`RouteHero.tsx`, `profile.ts`):** Interactive ridge chart synced to MapLibre map (incl. 3D Tilezen relief), numbered climbs, and FTP/weight power-balance riding times.
  - **Tours, Statistics & Offline PWA:** IndexedDB persistence, JSON backup/restore, GPX import/export, Web Share Sheet, Komoot/Garmin handoff, year-over-year cumulative chart, `vite-plugin-pwa` offline support, and NAS Docker Compose stack.
- **GNU AGPL-3.0 Licensing (`9972752`):** Switched repository license to **AGPL-3.0-only** with full third-party attribution in `NOTICE`.

### v1.1 (Preview) — BRouter 1.7.11 Multi-Region Engine & Portainer Build (`brouter` branch, 2026-12-26)
- **BRouter Engine Migration (`0a44457`):** Replaced GraphHopper with **BRouter 1.7.11** + single tunable profile (`routing/profiles/ride.brf`) using worldwide 5×5° `.rd5` tiles with zero graph import; removed `@turf/buffer` / `@turf/jsts`, cutting main JS bundle from 582 kB to **294.8 kB**.
- **Water & Timeout Resilience (`77e5836`):** Added 8 s local / 20 s NAS per-route time limits, skipped retrying timed-out searches, and dropped lake-detour directions exceeding 2× target length.
- **Direct Portainer NAS Build (`6ea365a`–`9667dec`):** Added multi-stage `nas/Dockerfile` (with SHA-256 verification for BRouter), automatic `.rd5` tile bootstrapping (`nas/routing.sh`), and strict `location = /brouter` proxy isolation in `nas/nginx.conf`.

---

## Upcoming Roadmap (Open Issues)

| Priority | Issue | Category | Milestone Scope |
| :---: | :---: | --- | --- |
| **Next** | [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) | `performance`, `architecture` | **Memoize Suggestion Durations & Tighten Chunk Limit:** Stop recomputing `buildProfile` + `rideTimes` on every 60 fps elevation hover in `Planner.tsx`. |
| **Next** | [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) | `performance`, `architecture` | **Bounded Concurrency & Timeouts in Route Discovery:** Replace unbounded 48-way `Promise.allSettled` burst in `suggest.ts` (near BRouter's 64-thread kill limit) with a concurrency pool, client timeouts, and progress reporting. |
| **Next** | [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) | `bug`, `architecture` | **GPX Parser & Large-Track Safety:** Fix `Math.min/max(...coords)` stack overflow on long 1 Hz GPX files, reject empty `lat=""`/`lon=""` Null-Island points, and scan beyond `points[0]` for `<time>`. |
| **Next** | [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) | `bug`, `architecture` | **Persist Map Viewport & Geolocation Fallback:** Remember last map `center`/`zoom` in `localStorage` instead of always opening on hardcoded Graz for worldwide BRouter tiles. |
| **Next** | [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) | `architecture`, `security` | **NAS Nginx, Cloudflare Access & Docker Hardening:** Add security headers + rate limiting on `/brouter`, add `/^\/cdn-cgi\//` to SW `navigateFallbackDenylist`, and add Docker healthchecks. |
| **Next** | [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) | `architecture` | **CI Pipeline & Architecture Guardrails:** Add `.github/workflows/ci.yml`, ESLint/Prettier checks, `architecture.test.ts` enforcing React-free `lib/`, and strict `parseBackup` validation. |
| **Planned** | [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11) | `bike-feature`, `ui-ux`, `roadmap` | **Climb & Destination Names in Elevation Profile:** Offline OSM pass/saddle index (`mountain_pass=yes`, `natural=saddle`) + cached keyless Photon reverse geocoding for major climbs & destination in `RouteHero` and `RouteDetail`. |
| **Planned** | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | `ui-ux`, `accessibility` | **Touch Ergonomics, Scroll Containment & Micro-Interactions:** `touch-action: manipulation`, ≥ 44 px touch targets, `overscroll-behavior: contain`, `scrollbar-gutter: stable`, and tactile button press states. |
| **Planned** | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | `ui-ux`, `bug` | **Mobile Sheet & Responsive Hero Polish:** Reactive `RouteHero` resize hook, bottom-sheet scrim/Escape dismiss, controlled weight input, and unsaved-edit indicator. |
| **Planned** | [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) | `architecture`, `roadmap` | **Resilience & Modularization:** React Error Boundary, debounced draft persistence + bounded undo history, decomposing `Planner.tsx` (596 LOC) and `styles.css` (1,630 LOC). |
| **Planned** | [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10) | `bike-feature`, `roadmap` | **Place Search, Wind-Aware Riding Time & Optional Self-Hosted Sync:** Keyless Photon/Nominatim search, opt-in Open-Meteo wind/temperature adjustment, and lightweight NAS tour sync. |

---

## Related Documentation
- [Architecture Review & Roadmap (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/brouter/docs/architecture-review-and-roadmap.md)
- [UI/UX Design Review (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/brouter/docs/ui-design-review.md)
- [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues?q=is%3Aissue+is%3Aopen)
