# BikeTourPlanner — UI/UX Design Review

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
| 6 | **Geographic Context on Map & Profile** (Maps & Sports UX) | Added cached Photon pass/summit & destination labels in `RouteHero`/`RouteDetail`, pulsing search highlight pin with `+ Punkt`, highlighted route climbs & pass climb approaches on `MapView`, and closure/snow warning banners. | [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11), [#12](https://github.com/punkueberfall/BikeTourPlanner/issues/12) | ✅ Done |
