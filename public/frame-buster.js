(function () {
  try {
    if (window.self !== window.top) {
      document.documentElement.remove();
      return;
    }
  } catch (_err) {
    document.documentElement.remove();
    return;
  }

  try {
    var saved = window.localStorage ? window.localStorage.getItem('rm_theme') : null;
    var isDark =
      saved === 'dark' ||
      ((saved === null || saved === 'system') &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var resolved = isDark ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDark ? '#14532D' : '#15803D');
    }
  } catch (_themeErr) {
    // Ignore restricted storage contexts
  }
})();
