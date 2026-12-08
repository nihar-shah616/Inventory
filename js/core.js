/* core.js - shared helpers, storage and the stock history (ledger).
 *
 * RULES (see PROJECT.md):
 *  - Stock is ONLY changed through App.store.apply(). It writes a ledger entry for every change.
 *  - App.store.items keeps the original shape { id: {design, colour, size, qty} } under key 'shirt-inv-v1'.
 *  - Current stock can always be rebuilt from the ledger (App.store.rebuild()).
 */
(() => {
  'use strict';
  const App = window.App = { version: '5.0.0', views: [], ui: {}, _h: {} };

  App.SIZES = ['1', '2', '3', '4', '5', '6', '8', '10', '12', '14', '16'];
  App.COLOURS = ['White', 'Off White', 'Cream', 'Beige', 'Khaki', 'Yellow', 'Lemon Yellow', 'Mustard', 'Gold', 'Orange', 'Peach', 'Coral', 'Rust', 'Red', 'Maroon', 'Wine', 'Pink', 'Baby Pink', 'Light Pink', 'Hot Pink', 'Magenta', 'Purple', 'Lavender', 'Blue', 'Navy Blue', 'Royal Blue', 'Sky Blue', 'Light Blue', 'Dark Blue', 'Light Denim', 'Dark Denim', 'Denim Blue', 'Teal', 'Turquoise', 'Green', 'Light Green', 'Dark Green', 'Bottle Green', 'Olive Green', 'Mint', 'Grey', 'Light Grey', 'Dark Grey', 'Silver', 'Brown', 'Black'].concat(
    ['Blue', 'Navy Blue', 'Sky Blue', 'Red', 'Green', 'Olive Green', 'Maroon', 'Grey', 'Yellow', 'Mustard', 'Pink', 'Black', 'White', 'Brown', 'Orange', 'Purple'].map(c => c + ' Checks'),
    ['Black & White Checks', 'Red & Black Checks', 'Blue & White Checks']);
  /** Typed colour text -> the app's spelling of "check": 'blue check' / 'BLUE CHECKS' -> 'blue Checks' (case is fixed by the caller). */
  App.fixColour = t => String(t == null ? '' : t).replace(/\bchecks?\b/gi, 'Checks');
  /* Owner settings (Settings screen): key shirt-inv-settings, this phone only. Read here so every file sees them at start.
   * App.LOW is the low-stock level (default 2); the Settings screen changes it with App.settings.set({low}). */
  const SETTINGS_KEY = 'shirt-inv-settings';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { saved = {}; }
  App.settings = {
    get: (k, d) => (saved[k] === undefined ? d : saved[k]),
    all: () => ({ ...saved }),
    set: patch => { const next = { ...saved, ...patch }; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { return false; } saved = next; return true; }
  };
  /* Appearance is applied here, before anything is drawn, so there is no flash of the wrong theme. */
  if (saved.theme === 'light' || saved.theme === 'dark') document.documentElement.setAttribute('data-theme', saved.theme);
  if (saved.text === 'large') document.documentElement.style.fontSize = '18px';
  App.LOW = Number.isInteger(saved.low) && saved.low >= 0 && saved.low <= 50 ? saved.low : 2;
  App.KEYS = {
    stock: 'shirt-inv-v1',        // current stock (shape must not change)
    ledger: 'shirt-inv-ledger',   // append-only history of every change
    device: 'shirt-inv-device',
    meta: 'shirt-inv-meta',       // login mode, user, sheet id, last sync
    snaps: 'shirt-inv-snaps',     // old location of restore points (now IndexedDB; read once to migrate)
    stamp: 'shirt-inv-stock-seq'  // which ledger entry the saved stock already includes
  };

  /* ---------- small helpers ---------- */
  const $ = App.$ = id => document.getElementById(id);
  App.normalise = value => String(value || '').trim().replace(/\s+/g, ' ');
  App.makeId = (design, colour, size) => [design, colour, size]
    .map(v => App.normalise(v).toLowerCase().replace(/[^a-z0-9]+/g, '-')).join('__');
  const nf = new Intl.NumberFormat('en-IN'); // Indian style only: 12,34,567 // Settings > More options > Number style
  App.numberText = v => nf.format(v);
  App.plural = (n, word) => n === 1 ? word : word + 's';
  const pad = n => String(n).padStart(2, '0');
  App.dateStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  App.timeStamp = (d = new Date()) => `${pad(d.getHours())}-${pad(d.getMinutes())}`;
  App.prettyDate = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  App.prettyDateTime = (d) => App.prettyDate(d) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  App.node = (tag, classes, content) => {
    const el = document.createElement(tag);
    if (classes) el.className = classes;
    if (content !== undefined) el.textContent = content;
    return el;
  };
  App.icon = name => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  };
  App.button = (classes, label, iconName) => {
    const el = App.node('button', classes, label);
    el.type = 'button';
    if (iconName) el.prepend(App.icon(iconName));
    return el;
  };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  App.replay = (el, effect) => {
    if (reduceMotion.matches) return;
    el.classList.remove(effect);
    void el.offsetWidth;
    el.classList.add(effect);
  };
  App.updateNumber = (el, value, animate = false) => {
    const text = typeof value === 'number' ? App.numberText(value) : value;
    if (el.textContent === text) return;
    el.textContent = text;
    if (animate) App.replay(el, 'uxm-frequent');
  };
  /** Add icons from another file: App.addIcons('<symbol id="i-name" viewBox="0 0 24 24">...</symbol>') */
  App.addIcons = markup => $('sprite').insertAdjacentHTML('beforeend', markup);

  /* ---------- tiny event bus ---------- */
  App.on = (name, fn) => { (App._h[name] = App._h[name] || []).push(fn); };
  App.emit = (name, detail) => (App._h[name] || []).forEach(fn => { try { fn(detail); } catch (e) { console.error(name, e); } });

  /* ---------- storage ---------- */
  App.read = (key, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; }
    catch { return fallback; }
  };
  App.write = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  };
  App.meta = App.read(App.KEYS.meta, {});
  App.saveMeta = () => App.write(App.KEYS.meta, App.meta);

  let device = localStorage.getItem(App.KEYS.device);
  if (!device) { device = Math.random().toString(36).slice(2, 8); try { localStorage.setItem(App.KEYS.device, device); } catch { /* ignore */ } }
  App.deviceId = device;

  /* ---------- store: current stock + ledger ----------
   * Where things live (see PROJECT.md section 4):
   *   shirt-inv-v1 (localStorage)  current stock, shape unchanged. Saved a moment after a change (debounced, on idle,
   *                                and when the page is hidden), so a tap never waits for a 700 KB write.
   *   IndexedDB "shirt-inv-db"     store "ledger": one record per entry (key = running number). A change only ADDS
   *                                records, it never rewrites the history. Store "snaps": daily restore points.
   *   shirt-inv-stock-seq          small stamp: which ledger entry the saved stock already includes.
   * The whole ledger is kept in memory (App.store.ledger, a plain array) so the API stays synchronous.
   * If IndexedDB is not available the old localStorage layout is used (debounced). */
  const store = App.store = { items: {}, ledger: [], repaired: false, storage: 'idb' };
  let counter = 0;
  const newEntryId = () => Date.now().toString(36) + '-' + device + '-' + (counter++).toString(36) + Math.random().toString(36).slice(2, 5);
  const idle = (fn, ms) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 3000 }) : fn()), ms);

  /** Ledger entry: { id, time(ISO), device, design, colour, size, change, reason, ref, kind, synced } */
  function entry(line, change, reason, ref, kind) {
    return {
      id: newEntryId(), time: new Date().toISOString(), device,
      design: line.design, colour: line.colour, size: line.size,
      change, reason: reason || '', ref: ref || '', kind: kind || '', synced: false
    };
  }

  /** Rebuild current stock from a list of ledger entries. */
  function derive(entries) {
    const sorted = entries.slice().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : 1));
    const out = {};
    for (const e of sorted) {
      const id = App.makeId(e.design, e.colour, e.size);
      if (e.kind === 'remove') { delete out[id]; continue; }
      const cur = out[id] || { design: e.design, colour: e.colour, size: e.size, qty: 0 };
      cur.qty += Number(e.change) || 0;
      out[id] = cur;
    }
    return out;
  }
  store.derive = derive;

  /* ----- IndexedDB plumbing ----- */
  const DB_NAME = 'shirt-inv-db';
  let db = null, mode = 'idb', initPromise = null, loaded = false;
  let unsynced = 0, lineIndex = null;
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txP = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error || new Error('tx')); });
  let warned = false;
  function saveFailed() {
    if (warned) return; warned = true;
    if (App.ui && App.ui.notify) App.ui.notify('Could not save on this phone. Free some space and try again.', 'error', { duration: 12000 });
  }
  const track = p => { p.catch(e => { console.error('save failed', e); saveFailed(); }); return p; };

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('no idb')); return; }
      const timer = setTimeout(() => reject(new Error('idb timeout')), 4000);
      let req;
      try { req = indexedDB.open(DB_NAME, 2); } catch (e) { clearTimeout(timer); reject(e); return; }
      req.onupgradeneeded = () => {
        // v1: ledger + snaps. v2: photos (design photos, so they no longer fill up localStorage).
        const names = req.result.objectStoreNames;
        if (!names.contains('ledger')) req.result.createObjectStore('ledger');
        if (!names.contains('snaps')) req.result.createObjectStore('snaps');
        if (!names.contains('photos')) req.result.createObjectStore('photos');
      };
      req.onsuccess = () => { clearTimeout(timer); resolve(req.result); };
      req.onerror = req.onblocked = () => { clearTimeout(timer); reject(req.error || new Error('idb blocked')); };
    });
  }

  /* The ledger is saved as segments of SEG entries, each one JSON text under its number (reading 20,000 entries as
   * 80 texts is ~5x faster than 20,000 separate records). A change rewrites only the segment(s) it touched,
   * normally just the last one, so the cost does not grow with the history. */
  const SEG = 250;
  function putSegments(from, to, clear) {             // write entries [from, to) of the in-memory ledger
    if (mode !== 'idb') { stockSoon(); return; }
    const tx = db.transaction('ledger', 'readwrite');
    const st = tx.objectStore('ledger');
    if (clear) st.clear();
    const all = store.ledger;
    for (let s = Math.floor(from / SEG); s * SEG < to; s++) st.put(JSON.stringify(all.slice(s * SEG, (s + 1) * SEG)), s);
    track(txP(tx));
  }
  const dbAppend = from => putSegments(from, store.ledger.length);
  const dbReplace = () => putSegments(0, store.ledger.length, true);
  function dbUpdate(indexes) {                        // flags changed (synced): rewrite only the segments that hold them
    if (mode !== 'idb') { stockSoon(); return; }
    const segs = new Set(indexes.map(i => Math.floor(i / SEG)));
    const tx = db.transaction('ledger', 'readwrite');
    const st = tx.objectStore('ledger');
    for (const s of segs) st.put(JSON.stringify(store.ledger.slice(s * SEG, (s + 1) * SEG)), s);
    track(txP(tx));
  }

  /* ----- saving the current stock (debounced) ----- */
  let stockDirty = false, stockTimer = 0;
  function stockSoon() {
    stockDirty = true;
    if (!stockTimer) stockTimer = idle(flushStock, 700);
  }
  function flushStock() {
    stockTimer = 0;
    if (!stockDirty) return;
    stockDirty = false;
    let ok = App.write(App.KEYS.stock, store.items);
    if (mode === 'ls') ok = App.write(App.KEYS.ledger, store.ledger) && ok;
    else if (ok) {
      let lines = 0, pieces = 0;
      for (const k in store.items) { lines++; pieces += store.items[k].qty; }
      ok = App.write(App.KEYS.stamp, { s: store.ledger.length, l: lines, p: pieces });
    }
    if (!ok) saveFailed();
  }
  store.flush = () => { flushStock(); takeSnapshot(true); };
  addEventListener('pagehide', () => store.flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush(); });

  /* ----- start-up: read everything once, then everything is in memory ----- */
  store.init = () => initPromise || (initPromise = doInit());
  async function doInit() {
    let ledger = null;
    const perf = App.perf = App.perf || {};
    try { db = await openDb(); } catch { mode = 'ls'; }
    perf.dbOpen = Math.round(performance.now());
    if (mode === 'idb') {
      try {
        const texts = await reqP(db.transaction('ledger', 'readonly').objectStore('ledger').getAll());
        perf.dbRead = Math.round(performance.now());
        ledger = [];
        for (const text of texts) for (const e of JSON.parse(text)) ledger.push(e);
        // One-time move of the old single-key ledger into IndexedDB. Removed only after it is safely stored.
        const legacy = App.read(App.KEYS.ledger, null);
        if (Array.isArray(legacy)) {
          if (!ledger.length && legacy.length) {
            ledger = legacy;
            store.ledger = legacy;
            const wtx = db.transaction('ledger', 'readwrite');
            const wst = wtx.objectStore('ledger');
            for (let s = 0; s * SEG < legacy.length; s++) wst.put(JSON.stringify(legacy.slice(s * SEG, (s + 1) * SEG)), s);
            await txP(wtx);
          }
          try { localStorage.removeItem(App.KEYS.ledger); } catch { /* ignore */ }
        }
      } catch (e) { console.error('IndexedDB read failed, using localStorage', e); mode = 'ls'; ledger = null; }
    }
    store.storage = mode;
    if (mode === 'ls') { ledger = App.read(App.KEYS.ledger, []); if (!Array.isArray(ledger)) ledger = []; }
    if (!loaded) finishLoad(ledger);
  }

  function finishLoad(ledger) {
    let items = App.read(App.KEYS.stock, {});
    if (!items || typeof items !== 'object' || Array.isArray(items)) items = {};
    let lines = 0, pieces = 0;
    for (const k in items) { lines++; pieces += Number(items[k] && items[k].qty) || 0; }
    const stamp = mode === 'idb' ? App.read(App.KEYS.stamp, null) : null;
    const last = ledger.length;
    let fixes = [], replayed = false;
    if (stamp && stamp.l === lines && stamp.p === pieces && stamp.s <= last) {
      // Saved stock matches what we wrote last. Add only the entries it has not seen yet (a change made just before the phone closed the app).
      if (stamp.s < last) {
        for (const e of ledger.slice(stamp.s)) {
          const id = App.makeId(e.design, e.colour, e.size);
          if (e.kind === 'remove') delete items[id];
          else { const cur = items[id] || (items[id] = { design: e.design, colour: e.colour, size: e.size, qty: 0 }); cur.qty += Number(e.change) || 0; }
        }
        replayed = true;
      }
    } else {
      // Old data, or stock edited outside the app: bring stock and ledger into line (adds visible correction entries).
      const derived = derive(ledger);
      const ids = new Set([...Object.keys(items), ...Object.keys(derived)]);
      for (const id of ids) {
        const want = items[id], have = derived[id];
        if (want && !have) fixes.push(entry(want, want.qty, ledger.length ? 'Correction (stock changed outside the app)' : 'Opening stock', '', ''));
        else if (!want && have) fixes.push(entry(have, -have.qty, 'Correction (stock changed outside the app)', '', 'remove'));
        else if (want && have && want.qty !== have.qty) fixes.push(entry(want, want.qty - have.qty, 'Correction (stock changed outside the app)', '', ''));
      }
    }
    store.items = items;
    store.ledger = ledger;
    aggRebuild();
    unsynced = 0;
    for (let i = 0; i < ledger.length; i++) if (!ledger[i].synced) unsynced++;
    if (fixes.length) {
      const from = ledger.length;
      if (from) store.repaired = true;
      for (const e of fixes) ledger.push(e);
      unsynced += fixes.length;
      dbAppend(from);
    }
    if (fixes.length || replayed || (mode === 'idb' && !stamp)) stockSoon();
    loaded = true;
  }

  /** Called by the shell. Normally init() has already finished; if not, fall back to a plain synchronous read. */
  store.load = () => {
    if (loaded) return;
    mode = 'ls'; store.storage = 'ls'; initPromise = initPromise || Promise.resolve();
    const ledger = App.read(App.KEYS.ledger, []);
    finishLoad(Array.isArray(ledger) ? ledger : []);
  };

  /**
   * Change stock. changes: [{design, colour, size, change, kind?}]  (kind 'remove' deletes the line)
   * opts: { reason, ref, allowNegative }
   * Returns { ok:true, entries } or { ok:false, error }.
   */
  store.apply = (changes, reason, opts = {}) => {
    const touched = new Map();                         // id -> new line, or null when removed
    const entries = [], ids = [];
    for (const c of changes) {
      const id = App.makeId(c.design, c.colour, c.size);
      const prev = touched.has(id) ? touched.get(id) : store.items[id];
      const before = prev ? prev.qty : 0;
      const line = { design: prev ? prev.design : c.design, colour: prev ? prev.colour : c.colour, size: c.size };
      if (c.kind === 'remove') {
        if (!prev) continue;
        touched.set(id, null);
        entries.push(entry(line, -before, reason, opts.ref, 'remove')); ids.push(id);
        continue;
      }
      const change = Number(c.change);
      const qty = before + change;
      if (!Number.isSafeInteger(change) || !Number.isSafeInteger(qty)) return { ok: false, error: 'That quantity is too large.' };
      if (qty < 0 && !opts.allowNegative) return { ok: false, error: `Only ${before} in stock for ${line.design} / ${line.colour} / size ${line.size}.` };
      if (change === 0 && prev) continue;
      touched.set(id, { design: line.design, colour: line.colour, size: line.size, qty });
      entries.push(entry(line, change, reason, opts.ref, '')); ids.push(id);
    }
    if (!entries.length) return { ok: true, entries };
    for (const [id, v] of touched) {
      if (store.items[id]) aggAdd(store.items[id], -1);
      if (v) { store.items[id] = v; aggAdd(v, 1); } else delete store.items[id];
    }
    const from = store.ledger.length;
    for (const e of entries) store.ledger.push(e);
    if (lineIndex) entries.forEach((e, i) => { (lineIndex.get(ids[i]) || lineIndex.set(ids[i], []).get(ids[i])).push(e); });
    unsynced += entries.length;
    dbAppend(from);
    stockSoon();
    snapSoon();
    App.emit('changed', { entries, reason, rebuilt: Boolean(opts.rebuilt) });
    return { ok: true, entries };
  };

  /** Replace the ledger (used by Google sync) and recompute stock. A ledger that only has new entries on the end is appended, not rewritten. */
  store.setLedger = (ledger, quiet) => {
    const old = store.ledger;
    const items = derive(ledger);
    const sameStart = old.length <= ledger.length && (!old.length || (ledger[0] === old[0] && ledger[old.length - 1] === old[old.length - 1]));
    store.items = items;
    store.ledger = ledger;
    aggRebuild();
    lineIndex = null;
    unsynced = 0;
    for (let i = 0; i < ledger.length; i++) if (!ledger[i].synced) unsynced++;
    if (sameStart) dbAppend(old.length); else dbReplace();
    stockSoon();
    if (!quiet) { snapSoon(); App.emit('changed', { rebuilt: true }); }
    return true;
  };

  /** Mark entries as sent to the sheet. Pass a Set of entry ids to mark only those (safe if changes were made while syncing); no argument marks all. */
  store.markSynced = ids => {
    const changed = [];                                // positions in the ledger
    const all = store.ledger;
    for (let i = 0; i < all.length; i++) { const e = all[i]; if (!e.synced && (!ids || ids.has(e.id))) { e.synced = true; changed.push(i); } }
    if (!changed.length) return;
    unsynced -= changed.length;
    dbUpdate(changed);
  };
  store.unsyncedCount = () => unsynced;
  store.history = id => {
    if (!lineIndex) {
      lineIndex = new Map();
      for (const e of store.ledger) {
        const k = App.makeId(e.design, e.colour, e.size);
        const list = lineIndex.get(k);
        if (list) list.push(e); else lineIndex.set(k, [e]);
      }
    }
    return (lineIndex.get(id) || []).slice().reverse();
  };

  /* ---------- automatic daily restore points (cheap: at most one every 10 minutes, on idle, and when the app is hidden) ---------- */
  let snapCache = null, snapDirty = false, snapTimer = 0, lastSnap = 0;
  function snapSoon() {
    snapDirty = true;
    if (!snapTimer) snapTimer = setTimeout(() => { snapTimer = 0; idle(() => takeSnapshot(), 0); }, Math.max(30000, lastSnap + 600000 - Date.now()));
  }
  function takeSnapshot(onlyIfDirty) {
    if (onlyIfDirty && !snapDirty) return;
    snapDirty = false; clearTimeout(snapTimer); snapTimer = 0;
    const now = new Date();
    lastSnap = now.getTime();
    const key = App.dateStamp(now);
    const snap = { time: now.toISOString(), rows: Object.values(store.items).map(i => [i.design, i.colour, i.size, i.qty]) };
    if (snapCache) snapCache[key] = snap;
    if (mode === 'idb') {
      const tx = db.transaction('snaps', 'readwrite');
      const st = tx.objectStore('snaps');
      st.put(snap, key);
      reqP(st.getAllKeys()).then(keys => {
        keys.sort().slice(0, Math.max(0, keys.length - 10)).forEach(k => { st.delete(k); if (snapCache) delete snapCache[k]; });
      }).catch(() => {});
      track(txP(tx));
    } else {
      const snaps = App.read(App.KEYS.snaps, {});
      snaps[key] = snap;
      const keys = Object.keys(snaps).sort();
      while (keys.length > 10) delete snaps[keys.shift()];
      if (!App.write(App.KEYS.snaps, snaps)) saveFailed();
    }
  }
  /** Restore points are read on demand (they are big): await App.store.loadSnapshots(), then App.store.snapshots(). */
  store.loadSnapshots = async () => {
    if (snapCache) return snapCache;
    const out = {};
    if (mode === 'idb') {
      try {
        const st = db.transaction('snaps', 'readonly').objectStore('snaps');
        const [keys, vals] = await Promise.all([reqP(st.getAllKeys()), reqP(st.getAll())]);
        keys.forEach((k, i) => { out[k] = vals[i]; });
        const legacy = App.read(App.KEYS.snaps, null);           // old layout: move across, then free the space
        if (legacy && typeof legacy === 'object') {
          const tx = db.transaction('snaps', 'readwrite');
          for (const k of Object.keys(legacy)) if (!out[k]) { out[k] = legacy[k]; tx.objectStore('snaps').put(legacy[k], k); }
          await txP(tx);
          try { localStorage.removeItem(App.KEYS.snaps); } catch { /* ignore */ }
        }
      } catch (e) { console.error(e); }
    } else Object.assign(out, App.read(App.KEYS.snaps, {}));
    return (snapCache = out);
  };
  store.snapshots = () => snapCache || {};
  /** Idle work after start: make sure there is a restore point for today. */
  store.background = () => idle(async () => {
    try { const s = await store.loadSnapshots(); if (!s[App.dateStamp()] && Object.keys(store.items).length) takeSnapshot(); } catch { /* ignore */ }
  }, 4000);

  /* Running totals, kept up to date by apply() so the header numbers cost nothing per change. */
  let agg = { pieces: 0, low: 0, designs: new Map() };
  function aggAdd(line, sign) {
    agg.pieces += sign * line.qty;
    if (line.qty <= App.LOW) agg.low += sign;
    const n = (agg.designs.get(line.design) || 0) + sign;
    if (n > 0) agg.designs.set(line.design, n); else agg.designs.delete(line.design);
  }
  function aggRebuild() {
    agg = { pieces: 0, low: 0, designs: new Map() };
    for (const k in store.items) aggAdd(store.items[k], 1);
  }
  /** Recount low-stock sizes after the low-stock level changed (Settings). */
  store.recountLow = () => aggRebuild();
  store.totals = () => ({ pieces: agg.pieces, designs: agg.designs.size, low: agg.low });
  /* Start reading storage now, while the other scripts are still loading. main.js waits for it. */
  store.init().catch(e => console.error('store init', e));

  /* ---------- big phone-only values (design photos) live in IndexedDB store "photos", not in localStorage ----------
   * Keys look like "shirt-inv-designs|1042__navy-blue|photo". Only works when IndexedDB is in use (store.storage === 'idb');
   * otherwise records.js keeps the value in localStorage as before. */
  App.blobStore = {
    ok: () => mode === 'idb' && !!db,
    async all(prefix) {
      const out = {};
      if (!this.ok()) return out;
      const st = db.transaction('photos', 'readonly').objectStore('photos');
      const [keys, vals] = await Promise.all([reqP(st.getAllKeys()), reqP(st.getAll())]);
      keys.forEach((k, i) => { if (String(k).startsWith(prefix)) out[k] = vals[i]; });
      return out;
    },
    put(key, value) {
      if (!this.ok()) return Promise.resolve(false);
      const tx = db.transaction('photos', 'readwrite');
      if (value) tx.objectStore('photos').put(value, key); else tx.objectStore('photos').delete(key);
      return txP(tx).then(() => true, () => false);
    }
  };

  /* ---------- view registry: add a screen without editing app.js ---------- */
  /** App.registerView({ id, label, icon, title, description, order, mount(rootEl), show() }) */
  App.registerView = view => { App.views.push(view); App.views.sort((a, b) => (a.order || 50) - (b.order || 50)); };
})();
