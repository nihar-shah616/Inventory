/* google.js - Google sign-in (Google Identity Services) and Google Sheets sync.
 *
 * Model: the LEDGER (every stock change) is synced as rows in a sheet tab "Ledger". Rows are only ever
 * appended, so two phones never overwrite each other: each phone adds the rows the other is missing.
 * A tab "Stock" is rewritten each sync as a readable snapshot for the owner. The app works fully offline;
 * nothing here is required for local use.
 * Scope drive.file: the app can only see the file it created.
 */
(() => {
  'use strict';
  const App = window.App;
  const CFG = window.APP_CONFIG || {};
  const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email profile';
  const HEAD = ['ID', 'Time', 'Device', 'Design', 'Colour', 'Size', 'Change', 'Reason', 'Ref', 'Kind'];

  let token = null, expiry = 0, tokenClient = null, gisReady = null, pending = null;
  let syncing = false, timer = null, state = 'local';

  const g = App.google = {};
  g.configured = () => Boolean(CFG.GOOGLE_CLIENT_ID) && !CFG.GOOGLE_CLIENT_ID.startsWith('YOUR_CLIENT_ID');
  g.signedIn = () => App.meta.mode === 'google' && Boolean(App.meta.user);
  g.sheetUrl = () => App.meta.sheetId ? 'https://docs.google.com/spreadsheets/d/' + App.meta.sheetId : '';

  /* ---------- status shown in the header ---------- */
  function setState(s) { state = s; App.emit('syncstate', g.status()); }
  g.status = () => {
    const n = App.store.unsyncedCount();
    if (!g.signedIn()) return { state: 'local', label: 'Saved on this phone' };
    if (state === 'syncing') return { state, label: 'Syncing…' };
    if (state === 'reauth') return { state, label: 'Tap to reconnect' };
    if (state === 'error') return { state, label: 'Sync problem' };
    if (!navigator.onLine) return { state: 'offline', label: n ? `Offline · ${n} to sync` : 'Offline · saved' };
    if (n) return { state: 'pending', label: `${n} ${App.plural(n, 'change')} to sync` };
    return { state: 'synced', label: 'Synced' };
  };

  /* ---------- Google Identity Services ---------- */
  function loadGis() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    if (gisReady) return gisReady;
    gisReady = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisReady = null; reject(new Error('offline')); };
      document.head.append(s);
    });
    return gisReady;
  }

  async function getToken(interactive, prompt) {
    if (token && Date.now() < expiry - 60000) return token;
    await loadGis();
    if (!tokenClient) {
      const settle = (fn) => (arg) => { if (!pending) return; const p = pending; pending = null; clearTimeout(p.t); fn(p, arg); };
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CFG.GOOGLE_CLIENT_ID,
        scope: SCOPES,
        callback: settle((p, r) => r.error ? p.reject(new Error(r.error)) : p.resolve(r)),
        error_callback: settle((p, e) => p.reject(new Error(e.type || 'popup_failed')))
      });
    }
    const r = await new Promise((resolve, reject) => {
      pending = { resolve, reject, t: setTimeout(() => { pending = null; reject(new Error('timeout')); }, interactive ? 120000 : 15000) };
      tokenClient.requestAccessToken({ prompt: prompt !== undefined ? prompt : '' });
    });
    token = r.access_token;
    expiry = Date.now() + (Number(r.expires_in) || 3600) * 1000;
    return token;
  }

  async function api(url, options = {}) {
    const tk = await getToken(false);
    const res = await fetch(url, {
      ...options,
      headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    if (res.status === 401) { token = null; throw Object.assign(new Error('auth'), { status: 401 }); }
    if (!res.ok) throw Object.assign(new Error('Google said ' + res.status), { status: res.status });
    return res.status === 204 ? {} : res.json();
  }

  /* ---------- sheet helpers ---------- */
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
  const rng = (id, range) => SHEETS + id + '/values/' + encodeURIComponent(range);

  async function ensureSheet() {
    if (App.meta.sheetId) return App.meta.sheetId;
    const q = encodeURIComponent(`name='${(CFG.SHEET_NAME || 'Shirt Inventory Stock').replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
    const found = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&orderBy=createdTime`);
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) {
      const made = await api(SHEETS.slice(0, -1), {
        method: 'POST',
        body: JSON.stringify({ properties: { title: CFG.SHEET_NAME || 'Shirt Inventory Stock' }, sheets: [{ properties: { title: 'Stock' } }, { properties: { title: 'Ledger' } }] })
      });
      id = made.spreadsheetId;
      await api(rng(id, 'Ledger!A1') + '?valueInputOption=RAW', { method: 'PUT', body: JSON.stringify({ values: [HEAD] }) });
    }
    App.meta.sheetId = id;
    App.saveMeta();
    return id;
  }

  const toRow = e => [e.id, e.time, e.device, e.design, e.colour, e.size, e.change, e.reason, e.ref || '', e.kind || ''];
  const fromRow = r => (r[0] && r[3] && r[4] && r[5]) ? {
    id: String(r[0]), time: String(r[1] || ''), device: String(r[2] || ''), design: String(r[3]), colour: String(r[4]), size: String(r[5]),
    change: Number(r[6]) || 0, reason: String(r[7] || ''), ref: String(r[8] || ''), kind: String(r[9] || ''), synced: true
  } : null;

  async function readLedger(id) {
    const res = await api(rng(id, 'Ledger!A2:J'));
    return (res.values || []).map(fromRow).filter(Boolean);
  }
  async function appendLedger(id, entries) {
    for (let i = 0; i < entries.length; i += 400) {
      await api(rng(id, 'Ledger!A:J') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
        { method: 'POST', body: JSON.stringify({ values: entries.slice(i, i + 400).map(toRow) }) });
    }
  }
  async function writeStockTab(id) {
    const now = new Date().toLocaleString();
    const lines = Object.values(App.store.items)
      .sort((a, b) => a.design.localeCompare(b.design, undefined, { numeric: true }) || a.colour.localeCompare(b.colour) || Number(a.size) - Number(b.size))
      .map(i => [i.design, i.colour, i.size, i.qty, now]);
    await api(rng(id, 'Stock!A:E') + ':clear', { method: 'POST', body: '{}' });
    await api(rng(id, 'Stock!A1') + '?valueInputOption=RAW', { method: 'PUT', body: JSON.stringify({ values: [['Design', 'Colour', 'Size', 'Qty', 'Updated']].concat(lines) }) });
  }

  /* ---------- sync ---------- */
  g.syncNow = async (opts = {}) => {
    if (!g.signedIn() || syncing) return;
    if (!navigator.onLine) { setState('offline'); return; }
    syncing = true; setState('syncing');
    try {
      await getToken(Boolean(opts.interactive));
      const sheetId = await ensureSheet();
      let remote = await readLedger(sheetId);
      let local = App.store.ledger;

      if (App.meta.linkedSheet !== sheetId && remote.length && local.length) {
        syncing = false;
        const choice = await App.ui.dialog({
          title: 'Which stock do you want to keep?',
          text: `This phone has stock saved, and your Google Sheet also has stock (${remote.length} history entries). Choose one. The other will be replaced.`,
          actions: [
            { label: 'Use the Google Sheet', value: 'sheet', kind: 'primary' },
            { label: 'Keep this phone', value: 'phone', kind: 'secondary' },
            { label: 'Decide later', value: 'cancel', kind: 'secondary' }
          ]
        });
        syncing = true;
        if (choice === 'cancel') { setState('pending'); return; }
        if (choice === 'sheet') {
          App.store.setLedger(remote.map(e => ({ ...e, synced: true })));
          local = App.store.ledger;
        } else {
          await api(rng(sheetId, 'Ledger!A2:J') + ':clear', { method: 'POST', body: '{}' });
          remote = [];
        }
      }

      const remoteIds = new Set(remote.map(e => e.id));
      const localIds = new Set(local.map(e => e.id));
      const toPush = local.filter(e => !remoteIds.has(e.id));
      const toPull = remote.filter(e => !localIds.has(e.id));
      if (toPull.length) App.store.setLedger(local.concat(toPull));
      if (toPush.length) await appendLedger(sheetId, toPush);
      // Mark only what the sheet now has (entries added on the phone while syncing stay "to sync").
      App.store.markSynced(new Set([...remoteIds, ...toPush.map(e => e.id)]));
      await writeStockTab(sheetId);
      for (const run of extraSyncs) {   // designs, customers, ... (see addSync). A failure here must not break stock sync.
        try { await run({ api, rng, sheetId, SHEETS }); } catch (e) { if (e.status === 401) throw e; console.error('extra sync', e); }
      }
      App.meta.linkedSheet = sheetId;
      App.meta.lastSync = new Date().toISOString();
      App.saveMeta();
      setState('synced');
    } catch (e) {
      if (e.status === 404 && App.meta.sheetId) { App.meta.sheetId = null; App.saveMeta(); setState('pending'); }
      else if (e.status === 401 || ['popup_failed', 'timeout', 'access_denied', 'popup_closed', 'popup_failed_to_open', 'immediate_failed'].includes(e.message)) setState('reauth');
      else if (!navigator.onLine || e.message === 'offline' || e instanceof TypeError) setState('offline');
      else { console.error(e); setState('error'); }
    } finally {
      syncing = false;
      App.emit('syncstate', g.status());
    }
  };

  const schedule = (ms = 4000) => {
    clearTimeout(timer);
    if (g.signedIn()) timer = setTimeout(() => g.syncNow(), ms);
  };
  App.on('changed', () => { App.emit('syncstate', g.status()); schedule(); });
  const extraSyncs = [];                          // other files register sync handlers: App.google.addSync(async ctx => {...})
  g.addSync = fn => { extraSyncs.push(fn); };
  App.on('extras-changed', () => schedule());     // designs / customers edited on this phone
  window.addEventListener('online', () => { App.emit('syncstate', g.status()); schedule(500); });
  window.addEventListener('offline', () => App.emit('syncstate', g.status()));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && App.store.unsyncedCount()) schedule(1000); });

  /* ---------- sign in / out ---------- */
  g.signIn = async () => {
    if (!g.configured()) throw new Error('not_configured');
    if (!navigator.onLine) throw new Error('offline');
    await getToken(true, 'select_account');
    const info = await api('https://www.googleapis.com/oauth2/v3/userinfo');
    App.meta.mode = 'google';
    App.meta.user = { name: info.name || info.email, email: info.email };
    App.saveMeta();
    setState('pending');
    App.emit('auth', g.signedIn());
    return g.syncNow({ interactive: true });
  };

  g.signOut = () => {
    try { if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {}); } catch { /* ignore */ }
    token = null; expiry = 0;
    App.meta = { ...App.meta, mode: undefined, user: null, sheetId: null, linkedSheet: null };
    App.saveMeta();
    state = 'local';
    App.emit('auth', false);
  };

  g.reconnect = async () => {
    try { await getToken(true, ''); await g.syncNow({ interactive: true }); } catch { setState('reauth'); }
  };

  g.start = () => { if (g.signedIn()) schedule(1500); };
})();
