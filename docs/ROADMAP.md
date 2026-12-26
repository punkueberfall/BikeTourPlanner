# 🚴 BikeTourPlanner — Roadmap & Release History

> **Open-source, self-hosted cycling route planner (AGPL-3.0)** · Local GraphHopper 11 routing, sketch-to-route & discovery search, interactive elevation panorama, FTP climb physics, tour library & yearly statistics.

---

## Release History (Retrospective)

### v1.0 — Public Open-Source Foundation (2026-12-26)
- **Initial Release (`d4c6cec`):**
  - Local **GraphHopper 11** routing engine (`bike` profile in Landmarks/LM mode with SRTM elevation and request-time custom models) + Windows 1-click launcher (`Starten.cmd` / `start.ps1`) and portable JDK workflow.
  - **Sketch-to-Route & Tap-to-Route:** Freehand mouse/pen/touch drawing with a single 0–100 fidelity slider, Turf corridor area penalty, automatic dead-end spur pruning (`findSpurs`), point dragging/removal, undo/redo (`Ctrl+Z`), and street-name waypoint list.
  - **7 Ride Types & 5 Way Preferences:** *Tour, Schnell, Hügelig, Gravel, Kriterium, Zeitfahren, Genuss* + *Alle, Ruhig, Nur Nebenstraßen, Viel Radweg, Nur Radweg*.
  - **Route Discovery (`suggest.ts`):** 12-heading × round/narrow ellipse search for loops, out-and-back, and one-way rides with length/climbing range sliders, retrace penalty, and directional diversity.
  - **Elevation Panorama & Physics (`RouteHero.tsx`, `profile.ts`):** Interactive ridge chart synced to MapLibre map (incl. 3D Tilezen relief), numbered climbs, and FTP/weight power-balance riding times.
  - **Tours, Statistics & Offline PWA:** IndexedDB persistence, JSON backup/restore, GPX import/export, Web Share Sheet, Komoot/Garmin handoff, year-over-year cumulative chart, `vite-plugin-pwa` offline support, and **NAS Docker Compose** stack (`nas/`).
- **GNU AGPL-3.0 Licensing (`9972752`):** Switched repository license to **AGPL-3.0-only** with full third-party attribution in `NOTICE`.

---

## Upcoming Roadmap (Open Issues)

| Priority | Issue | Category | Milestone Scope |
| :---: | :---: | --- | --- |
| **Next** | [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) | `performance`, `architecture` | **Cut Main Bundle Below 300 kB & Memoize Suggestions:** Remove eager `@turf/jsts` from the 582 kB entry chunk and memoize suggestion riding-time loops in `Planner.tsx`. |
| **Next** | [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) | `performance`, `architecture` | **Bounded Concurrency & Timeouts in Route Discovery:** Replace unbounded 48-way `Promise.allSettled` burst in `suggest.ts` with a concurrency pool, per-request abort timeouts, and progress reporting. |
| **Next** | [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) | `bug`, `architecture` | **GPX Parser & Large-Track Safety:** Fix `Math.min/max(...coords)` stack overflow on long 1 Hz GPX files, reject empty `lat=""`/`lon=""` Null-Island points, and scan beyond `points[0]` for `<time>`. |
| **Next** | [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) | `bug`, `architecture` | **Dynamic Region Bounds from GraphHopper `/info`:** Auto-center map & bounds from loaded OSM graph instead of hardcoding Graz / Steiermark. |
| **Next** | [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) | `architecture`, `security` | **NAS Nginx, Cloudflare Access & Docker Hardening:** Allowlist `/gh` endpoints, add security headers + rate limiting, add `/^\/cdn-cgi\//` to SW `navigateFallbackDenylist`, and add Docker healthchecks. |
| **Next** | [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) | `architecture` | **CI Pipeline & Architecture Guardrails:** Add `.github/workflows/ci.yml`, ESLint/Prettier checks, `architecture.test.ts` enforcing React-free `lib/`, and strict `parseBackup` validation. |
| **Planned** | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | `ui-ux`, `accessibility` | **Touch Ergonomics, Scroll Containment & Micro-Interactions:** `touch-action: manipulation`, ≥ 44 px touch targets, `overscroll-behavior: contain`, `scrollbar-gutter: stable`, and tactile button press states. |
| **Planned** | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | `ui-ux`, `bug` | **Mobile Sheet & Responsive Hero Polish:** Reactive `RouteHero` resize hook, bottom-sheet scrim/Escape dismiss, controlled weight input, and unsaved-edit indicator. |
| **Planned** | [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) | `architecture`, `roadmap` | **Resilience & Modularization:** React Error Boundary, debounced draft persistence + bounded undo history, decomposing `Planner.tsx` (597 LOC) and `styles.css` (1,630 LOC). |
| **Planned** | [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10) | `bike-feature`, `roadmap` | **Place Search, Wind-Aware Riding Time & Optional Self-Hosted Sync:** Keyless Photon/Nominatim search, opt-in Open-Meteo wind/temperature adjustment, and lightweight NAS tour sync. |

---

## Related Documentation
- [Architecture Review & Roadmap (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/main/docs/architecture-review-and-roadmap.md)
- [UI/UX Design Review (Repo Doc)](https://github.com/punkueberfall/BikeTourPlanner/blob/main/docs/ui-design-review.md)
- [Open Issues](https://github.com/punkueberfall/BikeTourPlanner/issues?q=is%3Aissue+is%3Aopen)
