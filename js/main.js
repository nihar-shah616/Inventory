/* main.js - must be the LAST script. Starts the app once every screen has registered itself.
 * Order: wait for the saved data (already loading since core.js ran) -> start the app -> everything else on idle.
 * Nothing here waits for the network. Timings are kept in App.perf (milliseconds since the page began loading). */
(() => {
  'use strict';
  const App = window.App;
  const perf = App.perf = App.perf || {};
  perf.scripts = Math.round(performance.now());
  const idle = (fn, ms) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 5000 }) : fn()), ms || 0);

  function go() {
    perf.dataReady = Math.round(performance.now());
    App.start();
    perf.started = Math.round(performance.now());
    requestAnimationFrame(() => { perf.firstFrame = Math.round(performance.now()); });
    idle(afterStart, 1500);
  }

  function afterStart() {
    App.store.background();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    registerWorker();
  }

  /* ---------- offline cache (service worker) ---------- */
  function registerWorker() {
    if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
    const hadWorker = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !hadWorker) return;      // first install: nothing to reload
      reloading = true;
      location.reload();
    });
    const announce = worker => {
      App.ui.notify('Update ready. Reload to use the new version.', 'success', {
        actionLabel: 'Reload', duration: 600000,
        onAction: () => { App.store.flush(); worker.postMessage('skip-waiting'); }
      });
    };
    navigator.serviceWorker.register('sw.js').then(reg => {
      if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) announce(worker);
        });
      });
      // Look for a new version when the app comes back to the front (cheap; fails quietly offline).
      document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) reg.update().catch(() => {}); });
    }).catch(err => console.warn('Offline cache not started:', err && err.message));
  }

  App.store.init().catch(() => {}).then(go);
})();
