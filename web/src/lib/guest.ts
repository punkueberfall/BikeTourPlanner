// The guest listener serves a marked app shell on its own origin, including the PWA entry point.
export const guestMode = typeof document !== 'undefined' && !!document.querySelector('meta[name="bike-guest"]')
