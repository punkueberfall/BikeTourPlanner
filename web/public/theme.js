// Runs synchronously before first paint so a saved theme never flashes (external file for strict CSP).
try {
    var theme = JSON.parse(localStorage.getItem('settings') || '{}').theme
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch (_) {}
