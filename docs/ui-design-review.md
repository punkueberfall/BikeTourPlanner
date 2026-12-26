# BikeTourPlanner — UI/UX Design Review

> **Audit Date:** 2026-12-26 · **Reference Standards:** Vercel Web Interface Guidelines, Apple Human Interface Guidelines (Maps & Sheets), Material Design 3, Linear / Refactoring UI

---

## What Already Works Very Well

- **Cohesive Visual Identity:** Custom teal/deep-slate palette with `light-dark()` CSS tokens, matched MapLibre dark map recoloring (`DARK_MAP`), and expressive Barlow Condensed display numerals with `font-variant-numeric: tabular-nums`.
- **Strong Core Accessibility:** Semantic landmarks, `<fieldset>`/`<legend>`, `aria-pressed`, `aria-current`, keyboard-navigable `role="slider"` elevation & year charts (`ArrowLeft`/`ArrowRight`/`PageUp`/`PageDown`/`Home`/`End`), screen-reader labels, and `prefers-reduced-motion: reduce` support.
- **Touch-Aware Map Interaction:** Differentiated mouse vs. touch tap/grab thresholds (`TAP_PIXELS`, `GRAB_PIXELS`), one-finger draw vs. two-finger pan/zoom, and sticky-top ResizeObserver compensation when the elevation dock opens.

---

## Audit Summary & Actionable Findings

| # | Guideline Principle | Current Finding in BikeTourPlanner | Fix Plan | Tracked Issue |
| --- | --- | --- | --- | :---: |
| 1 | **44 px Touch Targets & Zero Tap Delay** (Apple HIG, Vercel HIG) | Global `touch-action: manipulation` and `-webkit-tap-highlight-color: transparent` are not set; ride-date removal chips in `Tours.tsx` (`.rides button`) are `32×32 px` and MapLibre zoom/geolocate controls are `36×36 px`. | Apply `touch-action: manipulation` & clean tap highlight globally on controls; raise `.rides button` and `.maplibregl-ctrl-group button` targets to `>= 40–44 px`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) |
| 2 | **Scroll Containment & Zero Layout Jitter** (Apple HIG Sheets, Vercel HIG) | Scrollable `.panel` (desktop sidebar & mobile sheet) and `.points` list omit `overscroll-behavior: contain` and desktop `scrollbar-gutter: stable`, allowing mobile scroll bleed onto the map and desktop width shifts. | Add `overscroll-behavior: contain` to `.panel` and `.points`, and `scrollbar-gutter: stable` to desktop `.panel`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) |
| 3 | **Tactile Micro-Interactions** (Linear, Material 3) | Primary/secondary buttons, tab toggles, suggestion cards, and map tool pills only change border/background on hover without subtle press feedback or unified transition timing. | Add restrained active press feedback (`scale(0.985)` with `150 ms cubic-bezier(0.2, 0, 0, 1)`), disabled under `prefers-reduced-motion: reduce`. | [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) |
| 4 | **Responsive Orientation & Sheet Ergonomics** (Apple HIG Sheets) | `Planner.tsx` and `RouteDetail.tsx` read `window.innerWidth` directly during render without subscribing to resize events; mobile `.panel.open` bottom sheet lacks a backdrop scrim and `Escape`-key dismissal. | Replace static `window.innerWidth` checks with a reactive `useMediaQuery` hook; add a dismissible backdrop scrim and `Escape` handler for the mobile settings sheet. | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) |
| 5 | **Form State Clarity & Controlled Inputs** (Vercel HIG, Refactoring UI) | `RouteDetail.tsx` (L95) uses an uncontrolled `defaultValue={settings.weight}` input, and the Planner save bar does not distinguish between an already-saved tour and unsaved edits. | Synchronize the weight input cleanly with `settings.weight` and show a clear saved/modified visual cue on the Planner save action. | [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) |
| 6 | **Geographic Context in Elevation Profile** (Maps & Sports UX) | `RouteHero.tsx` and `RouteDetail.tsx` number climbs generically (`Anstieg 1`, `Anstieg 2`) without summit, pass, or destination names. | Surface pass/summit names for major climbs and the route destination via offline OSM pass data + cached Photon reverse geocoding without cluttering small climbs. | [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11) |
