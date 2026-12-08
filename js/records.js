/* records.js - small saved lists (designs, customers) kept on the phone and synced to extra Google Sheet tabs.
 *
 * Each record: { id, updated (ISO time), deleted?, ...fields }.
 * Sync is APPEND-ONLY, like the ledger: a phone only appends a row when the sheet does not have that
 * version yet. When a record appears more than once, the row with the newest "updated" wins.
 * Nothing is ever rewritten or cleared, so two phones cannot erase each other's rows.
 * Deleting leaves a marker (deleted: true) so the delete syncs too.
 * Fields listed in localFields (e.g. a photo) stay on the phone only and are never sent to the sheet.
 *
 * App.makeCollection({ key, tab, fields:[{k,label,num?}], localFields?:[] }) -> collection
 *   .list()  .get(id)  .put(record)  .remove(id)  .sync() (called by google.js)
 */
(() => {
  'use strict';
  const App = window.App;
  const moneyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  App.money = n => '₹' + moneyFmt.format(Number(n) || 0);

  const tabsReady = new Set();
  /** Create the sheet tab with a header row, once per sheet per page load. */
  async function ensureTab(ctx, title, header) {
    const tag = ctx.sheetId + '|' + title;
    if (tabsReady.has(tag)) return;
    const meta = await ctx.api(ctx.SHEETS + ctx.sheetId + '?fields=sheets.properties.title');
    const exists = (meta.sheets || []).some(s => s.properties && s.properties.title === title);
    if (!exists) {
      await ctx.api(ctx.SHEETS + ctx.sheetId + ':batchUpdate', {
        method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] })
      });
    }
    // Always refresh the header row (once per session): new columns added at the END of a tab get their titles.
    // Only row 1 is written; data rows are never touched.
    await ctx.api(ctx.rng(ctx.sheetId, title + '!A1') + '?valueInputOption=RAW', {
      method: 'PUT', body: JSON.stringify({ values: [header] })
    });
    tabsReady.add(tag);
  }

  App.makeCollection = ({ key, tab, fields, localFields = [], blobFields = [] }) => {
    let data = App.read(key, {});
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
    const c = { tab, fields };
    /* blobFields (e.g. 'photo') are big, phone-only values. They live in IndexedDB and in memory (data[id][k]) and are
     * left out of localStorage. The only exceptions are listed in keepLocal: old photos not yet moved to IndexedDB,
     * photos saved before the database opened, and a photo the database refused. */
    const keepLocal = new Set();                   // "id|k" that localStorage must still hold
    const bkey = (id, k) => key + '|' + id + '|' + k;
    for (const id in data) blobFields.forEach(k => { if (data[id][k]) keepLocal.add(id + '|' + k); });
    const persist = () => {
      if (!blobFields.length || !App.blobStore.ok()) return App.write(key, data);
      const slim = {};
      for (const id in data) {
        const r = data[id];
        const drop = blobFields.filter(k => r[k] && !keepLocal.has(id + '|' + k));
        if (drop.length) { const copy = { ...r }; drop.forEach(k => delete copy[k]); slim[id] = copy; }
        else slim[id] = r;
      }
      return App.write(key, slim);
    };
    const storeBlob = (id, k, value) => App.blobStore.put(bkey(id, k), value || '').then(ok => {
      if (ok) keepLocal.delete(id + '|' + k); else keepLocal.add(id + '|' + k);
      if (!persist() && !ok && App.ui && App.ui.notify) App.ui.notify('The photo could not be saved on this phone. Free some space and try again.', 'error');
      return ok;
    });
    if (blobFields.length) {
      // After the database is open: move old photos out of localStorage, and bring stored photos into memory.
      App.store.init().then(async () => {
        if (!App.blobStore.ok()) return;
        const have = await App.blobStore.all(key + '|');
        let changed = false;
        for (const id in data) for (const k of blobFields) {
          const r = data[id], bk = bkey(id, k);
          if (r.deleted) continue;
          if (r[k]) { if (have[bk] === r[k]) keepLocal.delete(id + '|' + k); else await storeBlob(id, k, r[k]); }
          else if (have[bk]) { r[k] = have[bk]; changed = true; }
        }
        persist();
        if (changed) App.emit('extras-changed', { tab });
      }).catch(e => console.error('photo storage', e));
    }

    c.get = id => (data[id] && !data[id].deleted ? data[id] : null);
    c.list = () => Object.values(data).filter(r => !r.deleted);

    /** Add or change a record. Returns false if phone storage is full. */
    c.put = rec => {
      const prev = data[rec.id];
      data[rec.id] = { ...prev, ...rec, deleted: false, updated: new Date().toISOString() };
      const changedBlobs = blobFields.filter(k => rec[k] !== undefined && (!prev || prev[k] !== rec[k]));
      // Database not open yet: this write has to carry the photo.
      changedBlobs.forEach(k => { if (App.blobStore.ok()) keepLocal.delete(rec.id + '|' + k); else keepLocal.add(rec.id + '|' + k); });
      if (!persist()) { if (prev) data[rec.id] = prev; else delete data[rec.id]; return false; }
      changedBlobs.forEach(k => storeBlob(rec.id, k, rec[k]));
      App.emit('extras-changed', { tab });
      return true;
    };
    /** Put back a record from a backup file with its ORIGINAL "updated" time. Skipped when this phone already has the
     *  same or a newer version (or a newer delete), so a restore never overrides newer sheet entries at the next sync. */
    c.restore = rec => {
      const prev = data[rec.id];
      const updated = String(rec.updated || '1970-01-01T00:00:00.000Z');
      if (prev && String(prev.updated) >= updated) return false;
      data[rec.id] = { ...prev, ...rec, deleted: !!rec.deleted, updated };
      if (!persist()) { if (prev) data[rec.id] = prev; else delete data[rec.id]; return false; }
      App.emit('extras-changed', { tab });
      return true;
    };
    /** Mark a record deleted (kept as a marker so the delete syncs). */
    c.remove = id => {
      const prev = data[id];
      if (!prev || prev.deleted) return true;
      data[id] = { id, updated: new Date().toISOString(), deleted: true };
      if (!persist()) { data[id] = prev; return false; }
      blobFields.forEach(k => { keepLocal.delete(id + '|' + k); if (prev[k]) App.blobStore.put(bkey(id, k), ''); });
      App.emit('extras-changed', { tab });
      return true;
    };

    const header = ['ID', 'Updated', 'Deleted'].concat(fields.map(f => f.label));
    const toRow = r => [r.id, r.updated, r.deleted ? '1' : ''].concat(
      fields.map(f => (r[f.k] === undefined || r[f.k] === null ? '' : r[f.k])));
    const fromRow = row => {
      if (!row || !row[0] || !row[1]) return null;
      const r = { id: String(row[0]), updated: String(row[1]), deleted: String(row[2] || '') === '1' };
      fields.forEach((f, i) => {
        const v = row[3 + i];
        r[f.k] = f.num ? (v === undefined || v === '' ? null : Number(v)) : (v === undefined ? '' : String(v));
      });
      return r;
    };

    /** Called by google.js after each stock sync. ctx = { api, rng, sheetId, SHEETS } */
    c.sync = async ctx => {
      await ensureTab(ctx, tab, header);
      const res = await ctx.api(ctx.rng(ctx.sheetId, tab + '!A2:Z'));
      // Newest row per id wins.
      const remote = {};
      (res.values || []).map(fromRow).filter(Boolean).forEach(r => {
        if (!remote[r.id] || r.updated >= remote[r.id].updated) remote[r.id] = r;
      });
      // Pull: take newer remote versions, keep phone-only fields.
      let changed = false;
      for (const r of Object.values(remote)) {
        const mine = data[r.id];
        if (mine && mine.updated >= r.updated) continue;
        const keep = {};
        localFields.forEach(k => { if (mine && mine[k] !== undefined) keep[k] = mine[k]; });
        data[r.id] = { ...r, ...keep };
        changed = true;
      }
      if (changed) { persist(); App.emit('records-synced', { tab }); }
      // Push: append only the versions the sheet does not have yet.
      const toPush = Object.values(data).filter(r => !remote[r.id] || r.updated > remote[r.id].updated);
      if (toPush.length) {
        await ctx.api(ctx.rng(ctx.sheetId, tab + '!A:Z') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', {
          method: 'POST', body: JSON.stringify({ values: toPush.map(toRow) })
        });
      }
    };

    if (App.google && App.google.addSync) App.google.addSync(c.sync);
    return c;
  };
})();
