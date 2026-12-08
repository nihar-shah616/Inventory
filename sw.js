/* Service worker: caches the app shell so it opens with no signal.
 * BUMP CACHE on every release, and add any new file to FILES.
 * Update flow: a new version installs quietly in the background and WAITS. The app shows "Update ready. Reload"
 * (main.js); tapping it sends 'skip-waiting', the new worker takes over and the page reloads once.
 * If any file cannot be downloaded, the install fails as a whole and the old version keeps working. */
var CACHE = "shirt-inv-v58";
var FILES = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "css/styles.css", "css/motion.css", "css/features.css", "css/billing.css", "css/reports.css", "css/home.css", "css/settings.css", "js/view-settings.js",
  "js/view-home.js", "js/drawer.js", "js/fabnav.js", "js/backnav.js",
  "js/reports.js", "js/view-reports.js", "js/view-count.js",
  "js/view-more.js", "js/billing.js", "js/pdf.js", "js/bill-template.js", "js/bill-share.js", "js/view-bill.js", "js/view-party.js", "js/statement-pdf.js",
  "js/config.js", "js/core.js", "js/backup.js", "js/google.js", "js/app.js",
  "js/view-add.js", "js/view-stock.js", "js/view-history.js",
  "js/records.js", "js/photo.js", "js/designs.js", "js/customers.js", "js/motion.js", "js/main.js"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (cache) {
    // One by one with a fresh copy (bypass the browser's HTTP cache) so the cache never mixes old and new files.
    return Promise.all(FILES.map(function (f) {
      return fetch(new Request(f, { cache: "reload" })).then(function (r) {
        if (!r.ok) throw new Error(f + " answered " + r.status);
        return cache.put(f, r);
      });
    }));
  }).catch(function (err) {
    // Not deleting CACHE here: if CACHE was not bumped it is the cache the running version still uses.
    // A half-filled cache with a new name is removed by the next successful activate.
    console.error("Service worker install failed, keeping the old version:", err && err.message);
    throw err;
  }));
});

self.addEventListener("message", function (e) {
  if (e.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n.indexOf("shirt-inv-") === 0 && n !== CACHE; })
      .map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res.ok && res.type === "basic") cache.put(req, res.clone());
        return res;
      }).catch(function () {
        // Offline and not cached: opening the app (navigation) still works.
        return req.mode === "navigate" ? cache.match("index.html") : Response.error();
      });
    });
  }));
});
