/* A static, CSP-compatible bootstrap for the landing and legacy hash bookmarks. */
(() => {
  const demo = document.documentElement.hasAttribute('data-midaan-demo');
  if (!demo && ['/', '/app/', '/app'].includes(location.pathname)) {
    // Only migrate router-shaped fragments. Landing section anchors and external URLs
    // are not routes. The server and Angular guards validate the resulting local route.
    if (location.hash === '#/' && location.pathname === '/') {
      location.replace('/app/' + location.search);
      return;
    }
    const route = location.hash.match(/^#\/([a-zA-Z][a-zA-Z0-9]*)(\?.*)?$/);
    if (route && !['main', 'workflow', 'features', 'questions'].includes(route[1])) {
      // The path is not decoded or taken from a query parameter: never an open redirect.
      location.replace('/app/' + route[1] + (route[2] || location.search));
      return;
    }
  }
  try {
    const prefs = JSON.parse(
      localStorage.getItem((demo ? 'midaan-preview' : 'midaan-app') + '-display-v1') || '{}',
    );
    document.documentElement.dataset.font = prefs.font === 'abar' ? 'abar' : 'yekan';
  } catch {
    document.documentElement.dataset.font = 'yekan';
  }
})();
