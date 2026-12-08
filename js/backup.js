/* backup.js - dated CSV backup, restore from a file, and automatic daily restore points.
 * Backup file name: shirt-stock-YYYY-MM-DD_HH-MM.csv (phone's local clock). */
(() => {
  'use strict';
  const App = window.App;
  const { node, normalise, plural, numberText } = App;

  function toCsv() {
    const rows = ['Design,Colour,Size,Qty'];
    Object.values(App.store.items).forEach(({ design, colour, size, qty }) => {
      rows.push([design, colour, size, qty].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','));
    });
    return rows.join('\r\n');
  }

  function download() {
    const now = new Date();
    const name = `shirt-stock-${App.dateStamp(now)}_${App.timeStamp(now)}.csv`;
    const url = URL.createObjectURL(new Blob(['﻿' + toCsv()], { type: 'text/csv;charset=utf-8' }));
    const a = node('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    App.settings.set({ lastBackup: Date.now() }); // Settings shows it and the Home reminder uses it
    App.emit('backup-done');
    App.ui.notify('Backup saved as ' + name);
  }

  /** Parse a backup CSV into [{design, colour, size, qty}]. Throws an Error with a plain-English message. */
  function parseCsv(source) {
    const csv = source.replace(/^﻿/, '');
    const record = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/gy;
    const rows = [];
    let row = [], position = 0;
    while (position < csv.length) {
      const m = record.exec(csv);
      if (!m || !m[0].length) throw new Error('Check that the file is a valid CSV backup.');
      row.push(m[1] === undefined ? m[2] : m[1].replace(/""/g, '"'));
      position = record.lastIndex;
      if (m[3] !== ',') {
        if (row.length !== 1 || row[0] !== '') rows.push(row);
        row = [];
      }
    }
    if (row.length) rows.push(row);
    const header = rows.shift()?.map(v => v.trim().toLowerCase());
    if (header?.join(',') !== 'design,colour,size,qty') throw new Error('Use a backup with Design, Colour, Size and Qty columns.');
    const out = new Map();
    rows.forEach((values, i) => {
      const [design, colour, size, amount] = values.map(normalise);
      if (values.length !== 4 || !design || !colour || !size || !/^\d+$/.test(amount) || !Number.isSafeInteger(Number(amount))) {
        throw new Error(`Check row ${i + 2}. It needs a design, colour, size and a whole quantity of zero or more.`);
      }
      out.set(App.makeId(design, colour, size), { design, colour, size, qty: Number(amount) });
    });
    return [...out.values()];
  }

  /** Make current stock equal `lines`. History is kept: the restore is logged as changes. */
  function restoreLines(lines, label) {
    const target = new Map(lines.map(l => [App.makeId(l.design, l.colour, l.size), l]));
    const changes = [];
    for (const [id, cur] of Object.entries(App.store.items)) {
      if (!target.has(id)) changes.push({ ...cur, kind: 'remove' });
    }
    for (const [id, l] of target) {
      const cur = App.store.items[id];
      if (!cur || cur.qty !== l.qty) changes.push({ design: l.design, colour: l.colour, size: l.size, change: l.qty - (cur ? cur.qty : 0) });
    }
    const res = App.store.apply(changes, 'Restored from backup ' + label, { allowNegative: true, rebuilt: true });
    if (!res.ok) { App.ui.notify(res.error, 'error'); return false; }
    App.ui.notify(`Restored ${lines.length} stock ${plural(lines.length, 'line')} from ${label}.`);
    return true;
  }

  async function confirmRestore(lines, label) {
    const pieces = lines.reduce((s, l) => s + l.qty, 0);
    const now = App.store.totals().pieces;
    const answer = await App.ui.dialog({
      title: 'Restore this backup?',
      text: `Backup: ${label}. It has ${numberText(pieces)} pieces in ${lines.length} ${plural(lines.length, 'line')}. Your stock now has ${numberText(now)} pieces. Restoring replaces the current stock. Your history is kept.`,
      actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Restore', value: 'confirm', kind: 'primary' }]
    });
    if (answer === 'confirm') restoreLines(lines, label);
  }

  function dateFromName(name, fallbackMs) {
    const m = /(\d{4})-(\d{2})-(\d{2})(?:_(\d{2})-(\d{2}))?/.exec(name);
    if (m) return App.prettyDate(new Date(+m[1], +m[2] - 1, +m[3])) + (m[4] ? `, ${m[4]}:${m[5]}` : '');
    return App.prettyDateTime(new Date(fallbackMs));
  }

  async function restoreFromFile(file) {
    try {
      const lines = parseCsv(await file.text());
      if (!lines.length) { App.ui.notify('This backup has no stock rows.', 'error'); return; }
      await confirmRestore(lines, dateFromName(file.name, file.lastModified));
    } catch (e) {
      App.ui.notify(e.message || 'This backup could not be read.', 'error');
    }
  }

  /** Dialog: pick an automatic daily copy by date, or choose a backup file. */
  async function openRestore() {
    const snaps = await App.store.loadSnapshots();
    const dates = Object.keys(snaps).sort().reverse();
    const picker = node('input'); picker.type = 'file'; picker.accept = '.csv,text/csv'; picker.hidden = true;
    picker.addEventListener('change', () => { const f = picker.files[0]; if (f) { App.ui.closeDialog('file'); restoreFromFile(f); } });
    const answer = await App.ui.dialog({
      title: 'Restore stock',
      text: 'Pick a saved copy by date, or choose a backup file from your phone.',
      content: close => {
        const wrap = node('div', 'restore-list');
        if (!dates.length) wrap.append(node('p', 'muted-text', 'No automatic copies yet. They appear after your first stock change.'));
        dates.forEach(d => {
          const s = snaps[d];
          const pieces = s.rows.reduce((sum, r) => sum + r[3], 0);
          const b = node('button', 'restore-item');
          b.type = 'button';
          b.append(node('strong', '', App.prettyDate(new Date(s.time))), node('span', '', `Last saved ${new Date(s.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · ${numberText(pieces)} pieces`));
          b.addEventListener('click', () => close('snap:' + d));
          wrap.append(b);
        });
        const choose = App.button('button secondary uxm-target', 'Choose a backup file…', 'upload');
        choose.addEventListener('click', () => picker.click());
        wrap.append(choose, picker);
        return wrap;
      },
      actions: [{ label: 'Close', value: 'cancel', kind: 'secondary' }]
    });
    if (answer.startsWith('snap:')) {
      const d = answer.slice(5);
      const lines = snaps[d].rows.map(([design, colour, size, qty]) => ({ design, colour, size, qty }));
      await confirmRestore(lines, App.prettyDate(new Date(snaps[d].time)) + ' (automatic copy)');
    }
  }

  /* ---------- Month CSV for the accountant: one row per non-cancelled invoice ---------- */
  function monthCsv(ym) {   // ym = 'YYYY-MM'
    const B = App.billing;
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['Bill No', 'Date', 'Party Name', 'Party GSTIN', 'Place of Supply', 'HSN', 'Total Pieces', 'Taxable Value', 'Discount', 'CGST', 'SGST', 'IGST', 'Round Off', 'Invoice Total', 'Status']];
    const list = B.list().filter(b => b.kind === 'invoice' && b.status !== 'cancelled' && b.date && App.dateStamp(new Date(b.date)).slice(0, 7) === ym)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.number < b.number ? -1 : 1));
    list.forEach(b => {
      const pcs = (b.lines || []).reduce((s, l) => s + (Number(l.qty) || 0), 0);
      const taxable = B.r2((Number(b.subtotal) || 0) - (Number(b.discount) || 0));
      rows.push([b.number, App.dateStamp(new Date(b.date)), b.customerName, b.customerGst, b.placeOfSupply, b.hsn, pcs, taxable, Number(b.discount) || 0,
        Number(b.cgst) || 0, Number(b.sgst) || 0, Number(b.igst) || 0, Number(b.roundOff) || 0, Number(b.total) || 0, B.statusOf(b)]);
    });
    return { csv: rows.map(r => r.map(q).join(',')).join('\r\n'), count: list.length };
  }
  async function exportMonthCsv() {
    const now = new Date();
    const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const pick = node('input'); pick.type = 'month'; pick.value = cur; pick.max = cur; pick.setAttribute('aria-label', 'Month');
    pick.className = 'month-pick';
    const answer = await App.ui.dialog({
      title: 'Export month for your accountant',
      text: 'Choose the month. You get one line for every invoice made in that month (cancelled invoices are left out).',
      content: () => pick,
      actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Export', value: 'go', kind: 'primary' }]
    });
    if (answer !== 'go') return;
    const ym = /^\d{4}-\d{2}$/.test(pick.value) ? pick.value : cur;
    const { csv, count } = monthCsv(ym);
    if (!count) { App.ui.notify('No invoices in that month.', 'error'); return; }
    const name = `invoices-${ym}.csv`;
    const r = await saveOrShare(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), name, false);
    if (r !== 'cancelled') App.ui.notify(`Saved ${name} (${count} ${plural(count, 'invoice')}).`, 'success');
  }

  /* ---------- Full backup (JSON): stock, history, designs (not photos), customers, bills, payments, business details ---------- */
  const fullName = (d = new Date()) => `shirt-full-backup-${App.dateStamp(d)}_${App.timeStamp(d)}.json`;
  function fullData() {
    const B = App.billing;
    const strip = r => { const c = { ...r }; delete c.photo; return c; };
    return {
      app: 'shirt-inventory', kind: 'full-backup', version: 1, made: new Date().toISOString(),
      stock: Object.values(App.store.items), ledger: App.store.ledger,
      designs: App.designs ? App.designs.list().map(strip) : [], customers: App.customers ? App.customers.list() : [],
      bills: B ? B.collection.list() : [], payments: B ? B.paymentsCollection.list() : [], settings: B ? B.settings.get() : {}
    };
  }
  /** One place that saves or shares a file (so a native wrapper can replace just this). */
  async function saveOrShare(blob, name, share) {
    if (share && navigator.canShare && navigator.share) {
      try {
        const file = new File([blob], name, { type: blob.type });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return 'shared'; }
      } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    const url = URL.createObjectURL(blob);
    const a = node('a'); a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'saved';
  }
  async function fullBackup(share) {
    const name = fullName();
    const r = await saveOrShare(new Blob([JSON.stringify(fullData())], { type: 'application/json' }), name, share);
    if (r === 'cancelled') return;
    App.settings.set({ lastBackup: Date.now() });
    App.emit('backup-done');
    App.ui.notify(r === 'shared' ? 'Full backup shared.' : 'Full backup saved as ' + name);
  }
  async function restoreFull(file) {
    let d;
    try { d = JSON.parse(await file.text()); } catch { d = null; }
    if (!d || d.kind !== 'full-backup' || !Array.isArray(d.stock)) { App.ui.notify('This is not a full backup file.', 'error'); return; }
    const answer = await App.ui.dialog({
      title: 'Restore full backup?',
      text: `Backup made ${App.prettyDateTime(new Date(d.made))}: ${d.stock.length} stock lines, ${(d.bills || []).length} bills, ${(d.payments || []).length} payments, ${(d.customers || []).length} parties, ${(d.designs || []).length} designs. Stock is replaced by the backup (history is kept). Bills, payments, parties, designs and business details are added from the backup; anything changed more recently on this phone is kept.`,
      actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Restore', value: 'confirm', kind: 'primary' }]
    });
    if (answer !== 'confirm') return;
    const B = App.billing;
    const put = (c, list) => (list || []).forEach(r => { if (r && r.id) c.restore(r); });   // keeps newer versions
    put(App.designs, d.designs); put(App.customers, d.customers); put(B.collection, d.bills); put(B.paymentsCollection, d.payments);
    if (d.settings) B.settings.restore(d.settings, d.made);
    restoreLines(d.stock.map(l => ({ design: l.design, colour: l.colour, size: l.size, qty: Number(l.qty) || 0 })), 'full backup');
    App.emit('records-synced', {});
  }
  function pickFull() {
    const p = node('input'); p.type = 'file'; p.accept = '.json,application/json'; p.hidden = true;
    p.addEventListener('change', () => { if (p.files[0]) restoreFull(p.files[0]); p.remove(); });
    document.body.append(p); p.click();
  }

  App.backup = { fullBackup, pickFull, saveOrShare, exportMonthCsv, monthCsv, fileName: (d = new Date()) => `shirt-stock-${App.dateStamp(d)}_${App.timeStamp(d)}.csv`, toCsv, parseCsv, download, openRestore, restoreFromFile };
})();
