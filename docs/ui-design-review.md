# BikeTourPlanner — UI/UX Design Review

> Historical review from 26 December 2026. For later fixes see [Changes since v1.3](ROADMAP.md#changes-since-v13). The [README](../README.md) describes the current setup and migration.

> **Audit & Polish Date:** 2026-12-26 · **Reference Standards:** Vercel Web Interface Guidelines, Apple Human Interface Guidelines (Maps & Sheets), Material Design 3, Linear / Refactoring UI · **Design Rule:** Preserve BikeTourPlanner's signature teal/slate palette, Barlow Condensed numerals, and ridge-panorama identity — focus strictly on usability & ergonomics.

---

## What Makes the Visual Design Stand Out

- **Cohesive Visual Identity:** Custom teal/deep-slate palette with `light-dark()` CSS tokens, matched MapLibre dark map recoloring (`DARK_MAP`), and expressive Barlow Condensed display numerals with `font-variant-numeric: tabular-nums`.
- **Strong Core Accessibility:** Semantic landmarks, `<fieldset>`/`<legend>`, `aria-pressed`, `aria-current`, keyboard-navigable `role="slider"` elevation & year charts (`ArrowLeft`/`ArrowRight`/`PageUp`/`PageDown`/`Home`/`End`), screen-reader labels, and `prefers-reduced-motion: reduce` support.
- **Touch-Aware Map Interaction:** Differentiated mouse vs. touch tap/grab thresholds (`TAP_PIXELS`, `GRAB_PIXELS`), one-finger draw vs. two-finger pan/zoom, and sticky-top ResizeObserver compensation when the elevation dock opens.

---

## Usability Audit & Delivered Improvements (`v1.2`)

| # | Guideline Principle | Delivered Improvement | Issue | Status |
| --- | --- | --- | :---: | :---: |
| 1 | **44 px Touch Targets & Zero Tap Delay** (Apple HIG, Vercel HIG) | Applied global `touch-action: manipulation` & `-webkit-tap-highlight-color: transparent`; raised MapLibre controls to `44×44 px` and ride-chip delete buttons to `40×40 px`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | ✅ Done |
| 2 | **Scroll Containment & Zero Layout Jitter** (Apple HIG Sheets, Vercel HIG) | Added `overscroll-behavior: contain` on `.panel` & `.points` and desktop `scrollbar-gutter: stable` on `.panel`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | ✅ Done |
| 3 | **Tactile Micro-Interactions** (Linear, Material 3) | Added restrained active press feedback (`scale(0.985)` with `150 ms cubic-bezier(0.2, 0, 0, 1)`), respecting `prefers-reduced-motion: reduce`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | ✅ Done |
| 4 | **Responsive Orientation & Sheet Ergonomics** (Apple HIG Sheets) | Replaced static `window.innerWidth` checks with reactive `useMediaQuery`; added dismissible backdrop scrim + `Escape` dismissal for the mobile settings sheet. | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | ✅ Done |
| 5 | **Form State Clarity & Controlled Inputs** (Vercel HIG, Refactoring UI) | Synchronized rider weight input cleanly with `settings.weight` and added a **Gespeichert / Speichern** status indicator in the Planner dock. | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | ✅ Done |
| 6 | **Geographic Context on Map & Profile** (Maps & Sports UX) | Added cached Photon pass/summit & destination labels in `RouteHero`/`RouteDetail`, pulsing search highlight pin with `+ Punkt`, highlighted route climbs & pass climb approaches on `MapView`, right-click map panning without 3D tilt, and closure/snow warning banners. | [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11), [#12](https://github.com/punkueberfall/BikeTourPlanner/issues/12), [#14](https://github.com/punkueberfall/BikeTourPlanner/issues/14), [#15](https://github.com/punkueberfall/BikeTourPlanner/issues/15) | ✅ Done |
| 7 | **Sidebar Visual Hierarchy & Grid Harmony** (Linear, Refactoring UI) | Replaced mismatched legend/label sizing with unified uppercase section labels, switched the 7 ridge-profile cards to a flush 12-column grid (4× `span 3` + 3× `span 4`) so longer names breathe, harmonized active card ring (`#ffd84d`/`#0d3b45`), unified `10px` radii & hairline section dividers, and replaced the native `<select>` arrow with a theme-aware Lucide chevron. | [#17](https://github.com/punkueberfall/BikeTourPlanner/issues/17) | ✅ Done |
| 8 | **In-Context Elevation Profile Warning Markers & Clean ARIA** (Maps & Sports UX, WCAG) | Placed collision-free `!` info/warning markers below the ridge line at the exact sample index (`at`) in `RouteHero` with sibling overlay hit-buttons outside `<svg role="slider">`, hover/click detail cards, compact dock readout alerts, and bidirectional click sync + smooth scroll from `km`-badged warning rows in `RouteDetail`. | [#18](https://github.com/punkueberfall/BikeTourPlanner/issues/18), [#23](https://github.com/punkueberfall/BikeTourPlanner/issues/23) | ✅ Done |
| 9 | **Workflow Resilience & Library Scale** (Linear, Apple HIG) | Fixed structural `isPlanSaved` state across reloads/syncs, introduced a prioritized non-clobbering toast stack for Undo actions, added a Find-mode cancel button, 1-click wind direction reversal, tour search/sort/inline rename, and a slow tile-download status pill. | [#22](https://github.com/punkueberfall/BikeTourPlanner/issues/22), [#23](https://github.com/punkueberfall/BikeTourPlanner/issues/23) | ✅ Done |
| 10 | **Direct-Manipulation Route Editing** (Maps & Sports UX) | Added drag-and-drop + keyboard (`ArrowUp`/`ArrowDown`) waypoint reordering in `PointList` and direct dragging of the yellow route line on the map to insert intermediate via points (tap mode) or smoothly bend freehand/suggested routes. | [#29](https://github.com/punkueberfall/BikeTourPlanner/issues/29) | ✅ Done |
