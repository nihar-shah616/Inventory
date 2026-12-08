/* billing.js - billing LOGIC only (no screens). Screens: view-bill.js, view-party.js. Layout: bill-template.js.
 *
 * WHOLESALE model: every bill / challan is for a PARTY (a retail shop, saved in App.customers). No cash or walk-in sales.
 *
 * Data: bills are saved with App.makeCollection (key shirt-inv-bills, sheet tab "Bills"), so they sync append-only like Designs.
 * Each record has flat columns (Number, Date, Kind, Customer, Total, Paid, Status) plus "Data": the whole bill as JSON.
 * Payments received are a second collection (key shirt-inv-payments, sheet tab "Payments").
 *
 * BILL SHAPE (parsed):
 *  { id, number, kind:'invoice'|'challan', date(ISO), device,
 *    customerId, customerName, customerPhone, customerGst (GSTIN), customerAddress, customerContact, customerState,
 *    lines:[{design, name, colour, size, qty, rate}],      // a challan keeps the intended rate (not printed) so it can become an invoice
 *    subtotal, discType:'amt'|'pct', discValue, discount,
 *    gstRate, supply:'cgst'|'igst'|'none', cgst, sgst, igst, gst (total tax), roundOff, total, paid, note,
 *    hsn, shopState, placeOfSupply, transport, lr, vehicle, bundles, pcsPerBundle, agent, creditDays, dueDate ('YYYY-MM-DD'),
 *    fromChallan (invoice made from a challan), invoicedAs (challan that was turned into an invoice),
 *    status:'active'|'cancelled',
 *    returns:[{ref, time, kind:'return'|'cancel', lines:[{design,colour,size,qty}], value, balDelta, stockDone, balDone}],   // a 'return' is the party's CREDIT NOTE
 *    done:{stock, bal}, problem? }
 *
 * NUMBERS: invoice <prefix>-0001, challan <prefix>-C0001, payment receipt <prefix>-P0001. The prefix is a per-phone setting
 * (default "A"; use "B" on a second phone) so phones working offline never clash. Next number = highest saved with that prefix + 1.
 *
 * STOCK: deducted ONCE. Direct invoice: at invoice time. Challan first: at challan time; turning it into an invoice (create with
 * fromChallan) does NOT deduct again. Cancelling the challan, or the invoice made from it, returns stock once (ref <number>-X);
 * a challan that was already invoiced cannot be cancelled on its own.
 *
 * SAFETY ORDER (a crash must never lose stock changes): 1) save the record, 2) App.store.apply (never allowNegative),
 * 3) party balance (App.customers.addBalance), 4) mark steps done. reconcile() finishes unfinished work of THIS phone on start,
 * checking the ledger for the ref first so stock is never applied twice.
 * Ledger refs: sale = <number>, return = <number>-R1.., cancel = <number>-X. Reasons: Sale, Delivery challan, Return, Cancelled bill.
 *
 * PARTY BALANCE = what the party owes. Invoice: += total - paid at billing. Payment: -= amount. Credit note / cancel: reduces it.
 * GST: tax-exclusive prices. Rate, HSN and the shop's state are SETTINGS (nothing hard-coded). If both states are known the tax is
 * split CGST+SGST (same state) or IGST (different); otherwise one "GST" line. Optional round-off to the whole rupee.
 */
(() => {
  'use strict';
  const App = window.App;
  const SKEY = 'shirt-inv-bill-settings';
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const B = App.billing = { r2 };

  /* ---------- settings (kept on this phone only) ---------- */
  const defaults = {
    prefix: 'A', gstRate: 0, shopName: '', shopAddress: '', shopPhone: '', shopGst: '', shopState: '',
    hsn: '', roundOff: true, defaultCreditDays: 0, countryCode: '91'
  };
  let settings = { ...defaults, ...(App.read(SKEY, {}) || {}) };
  B.settings = {
    get: () => ({ ...settings }),
    /** Returns false if phone storage is full. */
    /** Error text for a patch that should not be saved ('' = fine). Used by Settings (view-settings.js) so every screen validates the same way. */
    validate: patch => {
      if ('shopGst' in patch) { const g = String(patch.shopGst || '').trim().toUpperCase(); if (g && !/^[0-9A-Z]{15}$/.test(g)) return 'A GSTIN has 15 letters and numbers. Check it, or leave it empty.'; }
      if ('gstRate' in patch) { const r = Number(patch.gstRate); if (!(Number.isFinite(r) && r >= 0 && r <= 100)) return 'GST rate must be a number from 0 to 100.'; }
      if ('prefix' in patch && !String(patch.prefix || '').replace(/[^A-Za-z0-9]/g, '')) return 'Enter a bill number letter, e.g. A.';
      if ('defaultCreditDays' in patch) { const c = Number(patch.defaultCreditDays); if (!(Number.isInteger(c) && c >= 0 && c <= 365)) return 'Credit days must be a whole number from 0 to 365.'; }
      if ('countryCode' in patch && !/^\d{0,4}$/.test(String(patch.countryCode || '').trim())) return 'The country code should be digits only, e.g. 91.';
      return '';
    },
    set: patch => {
      const next = { ...settings, ...patch };
      next.prefix = String(next.prefix || 'A').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'A';
      const g = Number(next.gstRate);
      next.gstRate = Number.isFinite(g) && g >= 0 && g <= 100 ? g : 0;
      const c = Math.floor(Number(next.defaultCreditDays));
      next.defaultCreditDays = Number.isFinite(c) && c >= 0 && c <= 365 ? c : 0;
      next.roundOff = !!next.roundOff;
      if (!App.write(SKEY, next)) return false;
      settings = next;
      pushSettings(patch);
      return true;
    }
  };

  /* ---------- business details follow the owner to a new phone (sheet tab "Settings") ----------
   * One row per setting (ID = setting name, Value = JSON). Same append-only rules as Designs / Customers.
   * "prefix" stays on each phone so two phones never clash on bill numbers. Pictures bigger than 40 KB stay on this phone. */
  const SYNC_MAX = 40000;
  const settingRows = App.makeCollection({ key: 'shirt-inv-bill-settings-sync', tab: 'Settings', fields: [{ k: 'value', label: 'Value' }] });
  const syncable = k => k !== 'prefix';
  /** Business details from a backup file, dated when the backup was made: a setting changed since then is left alone. */
  B.settings.restore = (values, made) => {
    const when = String(made || '1970-01-01T00:00:00.000Z');
    const next = { ...settings };
    const rows = [];
    for (const k of Object.keys(values || {})) {
      if (!syncable(k)) continue;
      const row = settingRows.get(k);
      if (row && String(row.updated) >= when) continue;
      next[k] = values[k];
      const text = JSON.stringify(values[k] === undefined ? '' : values[k]);
      if (text.length <= SYNC_MAX) rows.push({ id: k, value: text, updated: when });
    }
    if (!App.write(SKEY, next)) return false;
    settings = next;
    rows.forEach(r => settingRows.restore(r));
    return true;
  };
  // Details saved before this existed: add a row for every non-default value that has none yet (never overwrites a row).
  for (const k of Object.keys(settings)) {
    if (!syncable(k) || settingRows.get(k) || JSON.stringify(settings[k]) === JSON.stringify(defaults[k] === undefined ? '' : defaults[k])) continue;
    const text = JSON.stringify(settings[k]);
    if (text.length <= 40000) settingRows.put({ id: k, value: text });
  }
  function pushSettings(patch) {
    for (const k of Object.keys(patch || {})) {
      if (k === 'prefix') continue;
      const text = JSON.stringify(settings[k] === undefined ? '' : settings[k]);
      if (text.length > SYNC_MAX) continue;
      const cur = settingRows.get(k);
      if (!cur || cur.value !== text) settingRows.put({ id: k, value: text });
    }
  }
  App.on('records-synced', d => {
    if (!d || d.tab !== 'Settings') return;
    const patch = {};
    for (const r of settingRows.list()) {
      if (!syncable(r.id)) continue;
      try { const v = JSON.parse(r.value); if (JSON.stringify(settings[r.id] === undefined ? '' : settings[r.id]) !== r.value) patch[r.id] = v; } catch { /* skip */ }
    }
    if (!Object.keys(patch).length) return;
    const next = { ...settings, ...patch };
    if (App.write(SKEY, next)) { settings = next; App.emit('settings-synced', patch); }
  });

  /* ---------- states (names for the 2-digit GSTIN prefix; reference data only, no rates) ---------- */
  const STATES = {
    '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
    '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
    '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
    '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
    '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
    '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh'
  };
  B.STATES = STATES;
  const stateKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  /** State name for typed text and/or a GSTIN ('' when unknown). Typed text wins; a 2-digit code is turned into the name. */
  B.stateOf = (text, gstin) => {
    const t = String(text || '').trim();
    if (/^\d{2}$/.test(t) && STATES[t]) return STATES[t];
    if (t) { const hit = Object.values(STATES).find(n => stateKey(n) === stateKey(t)); return hit || t; }
    const g = String(gstin || '').trim();
    return /^\d{2}/.test(g) && STATES[g.slice(0, 2)] ? STATES[g.slice(0, 2)] : '';
  };
  /** 'cgst' (same state), 'igst' (different state) or 'none' (a state is unknown). */
  B.supplyType = (shopState, partyState) => {
    const a = stateKey(shopState), b = stateKey(partyState);
    if (!a || !b) return 'none';
    return a === b ? 'cgst' : 'igst';
  };

  /* ---------- saved bills ---------- */
  const coll = B.collection = App.makeCollection({
    key: 'shirt-inv-bills', tab: 'Bills',
    fields: [
      { k: 'number', label: 'Number' }, { k: 'date', label: 'Date' }, { k: 'kind', label: 'Kind' },
      { k: 'customerName', label: 'Customer' }, { k: 'total', label: 'Total', num: true }, { k: 'paid', label: 'Paid', num: true },
      { k: 'status', label: 'Status' }, { k: 'data', label: 'Data' }
    ]
  });

  const parse = rec => {
    let d = {};
    try { d = JSON.parse(rec.data || '{}') || {}; } catch { d = {}; }
    return { returns: [], lines: [], done: {}, ...d, id: rec.id, number: rec.number || rec.id };
  };
  B.get = number => { const r = coll.get(number); return r ? parse(r) : null; };
  B.list = () => coll.list().map(parse).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  /** Change ONLY the dispatch details of a saved, non-cancelled bill or challan. Stock, totals, GST and balances are never touched. */
  const DISPATCH = ['transport', 'lr', 'vehicle', 'agent', 'note'];
  B.updateDispatch = (number, input) => {
    const bill = B.get(number);
    if (!bill) return { ok: false, error: 'That bill could not be found.' };
    if (bill.status === 'cancelled') return { ok: false, error: 'A cancelled bill cannot be changed.' };
    const clean = v => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, 200);
    const whole = v => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
    DISPATCH.forEach(k => { if (k in input) bill[k] = clean(input[k]); });
    if ('pcsPerBundle' in input) bill.pcsPerBundle = whole(input.pcsPerBundle) || '';
    if ('bundles' in input) bill.bundles = whole(input.bundles);
    if (!bill.bundles && bill.pcsPerBundle) { const pcs = (bill.lines || []).reduce((s, l) => s + (Number(l.qty) || 0), 0); bill.bundles = pcs ? Math.ceil(pcs / bill.pcsPerBundle) : 0; }
    return store(bill) ? { ok: true } : { ok: false, error: 'Could not save. Free some space and try again.' };
  };

  function store(bill) {
    return coll.put({
      id: bill.number, number: bill.number, date: bill.date, kind: bill.kind, customerName: bill.customerName || '',
      total: bill.total, paid: bill.paid, status: bill.status, data: JSON.stringify(bill)
    });
  }

  const numberFor = (rec, tag, ids) => {
    const re = new RegExp('^' + settings.prefix + '-' + tag + '(\\d+)$');
    let max = 0;
    ids.forEach(id => { const m = re.exec(id); if (m) max = Math.max(max, Number(m[1])); });
    return settings.prefix + '-' + tag + String(max + 1).padStart(4, '0');
  };
  B.nextNumber = kind => numberFor(null, kind === 'challan' ? 'C' : '', coll.list().map(r => r.id));

  /* ---------- payments received ---------- */
  const pays = B.paymentsCollection = App.makeCollection({
    key: 'shirt-inv-payments', tab: 'Payments',
    fields: [
      { k: 'number', label: 'Receipt' }, { k: 'date', label: 'Date' }, { k: 'partyId', label: 'Party ID' }, { k: 'partyName', label: 'Party' },
      { k: 'amount', label: 'Amount', num: true }, { k: 'mode', label: 'Mode' }, { k: 'ref', label: 'Reference' }, { k: 'note', label: 'Note' },
      { k: 'alloc', label: 'Matched to bills' }, { k: 'status', label: 'Status' }, { k: 'device', label: 'Device' },
      { k: 'balDone', label: 'Balance applied' }, { k: 'voidDone', label: 'Void applied' }
    ]
  });
  const payAlloc = p => { try { const a = JSON.parse(p.alloc || '{}'); return a && typeof a === 'object' ? a : {}; } catch { return {}; } };
  let allocCache = null;
  const dropAlloc = () => { allocCache = null; };
  App.on('extras-changed', dropAlloc); App.on('records-synced', dropAlloc);
  /** Money matched to a bill by payments received later. */
  B.allocFor = number => {
    if (!allocCache) {
      allocCache = {};
      pays.list().filter(p => p.status !== 'void').forEach(p => { const a = payAlloc(p); for (const k in a) allocCache[k] = r2((allocCache[k] || 0) + Number(a[k] || 0)); });
    }
    return allocCache[number] || 0;
  };
  B.payments = {
    list: partyId => pays.list().filter(p => !partyId || p.partyId === partyId).sort((a, b) => (a.date < b.date ? 1 : -1)),
    get: id => pays.get(id),
    alloc: payAlloc,
    nextNumber: () => numberFor(null, 'P', pays.list().map(r => r.id))
  };

  /* ---------- money ---------- */
  /** compute(lines, {discType, discValue, gstRate, supply:'cgst'|'igst'|'none', roundOff}) -> {subtotal, discount, cgst, sgst, igst, gst, roundOff, total} */
  B.compute = (lines, o = {}) => {
    const subtotal = r2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0));
    let discount = Number(o.discValue) || 0;
    if (o.discType === 'pct') discount = subtotal * Math.min(Math.max(discount, 0), 100) / 100;
    discount = r2(Math.min(Math.max(discount, 0), subtotal));
    const gstRate = Number(o.gstRate) || 0;
    const gst = r2((subtotal - discount) * gstRate / 100);
    let cgst = 0, sgst = 0, igst = 0;
    if (o.supply === 'cgst') { cgst = r2(gst / 2); sgst = r2(gst - cgst); } else if (o.supply === 'igst') igst = gst;
    const raw = r2(subtotal - discount + gst);
    const total = o.roundOff ? Math.round(raw) : raw;
    return { subtotal, discount, cgst, sgst, igst, gst, roundOff: r2(total - raw), total };
  };

  /* ---------- party prices ---------- */
  /** Wholesale rate for a design + colour for this party: the party's own rate, else the design's rate, else null.
   *  (The colour only picks which Designs record gives the wholesale rate; the party's own rates are per design number.) */
  B.rateFor = (party, design, colour) => {
    const own = party && App.customers && App.customers.ratesOf ? App.customers.ratesOf(party)[String(design)] : undefined;
    if (own !== undefined && own !== null && Number.isFinite(Number(own))) return { rate: Number(own), own: true };
    const d = App.designPrice ? App.designPrice(design, colour) : null;
    return d && d.price !== null && d.price !== undefined && d.price !== '' ? { rate: Number(d.price), own: false } : null;
  };

  /* ---------- stock helpers ---------- */
  B.stockOf = (design, colour, size) => {
    const l = App.store.items[App.makeId(design, colour, size)];
    return l ? l.qty : 0;
  };
  /** Lines asking for more than is in stock: [{design,colour,size,need,have}] (same line counted once). */
  B.shortages = lines => {
    const need = {};
    lines.forEach(l => { const id = App.makeId(l.design, l.colour, l.size); need[id] = need[id] || { design: l.design, colour: l.colour, size: l.size, need: 0 }; need[id].need += Number(l.qty) || 0; });
    return Object.values(need).map(n => ({ ...n, have: B.stockOf(n.design, n.colour, n.size) })).filter(n => n.need > n.have);
  };

  /* ---------- returns helpers ---------- */
  const keyOf = l => App.makeId(l.design, l.colour, l.size);
  B.returnedQty = bill => {
    const out = {};
    bill.returns.forEach(r => r.lines.forEach(l => { out[keyOf(l)] = (out[keyOf(l)] || 0) + l.qty; }));
    return out;
  };
  B.remainingLines = bill => {
    const ret = B.returnedQty(bill);
    return bill.lines.map(l => ({ ...l, qty: l.qty - (ret[keyOf(l)] || 0) })).filter(l => l.qty > 0);
  };
  B.returnedValue = bill => r2(bill.returns.filter(r => r.kind === 'return').reduce((s, r) => s + r.value, 0));
  /** Money paid on a bill: at billing time plus payments matched to it later. */
  B.paidTotal = bill => r2((Number(bill.paid) || 0) + B.allocFor(bill.number));
  /** Money the party still owes on this bill. */
  B.due = bill => (bill.kind !== 'invoice' || bill.status === 'cancelled') ? 0 : Math.max(0, r2(bill.total - B.paidTotal(bill) - B.returnedValue(bill)));
  B.statusOf = bill => {
    if (bill.status === 'cancelled') return 'cancelled';
    if (bill.kind === 'challan') return bill.invoicedAs ? 'invoiced' : 'challan';
    if (!B.remainingLines(bill).length) return 'returned';
    return B.due(bill) > 0 ? 'owing' : 'paid';
  };
  const addDays = (iso, days) => App.dateStamp(new Date(new Date(iso).getTime() + days * 86400000));
  /** Day the money is due: the bill's dueDate, else the bill date. */
  B.dueDateOf = bill => bill.dueDate || App.dateStamp(new Date(bill.date));

  /* ---------- finish a bill: stock, balance, returns. Safe to call again and again. ---------- */
  function finish(bill) {
    const refs = new Set(App.store.ledger.map(e => e.ref).filter(Boolean));
    const d = bill.done = bill.done || {};
    const fail = msg => { bill.problem = msg; store(bill); return { ok: false, error: msg }; };
    const has = bill.customerId && bill.kind === 'invoice';
    const money = delta => { if (has && delta) App.customers.addBalance(bill.customerId, delta); };

    if (!d.stock) {
      const sold = refs.has(bill.number);
      if (!sold && !bill.returns.length && bill.status !== 'cancelled') {
        const r = App.store.apply(bill.lines.map(l => ({ design: l.design, colour: l.colour, size: l.size, change: -l.qty })),
          bill.kind === 'challan' ? 'Delivery challan' : 'Sale', { ref: bill.number });
        if (!r.ok) return fail(r.error);
      } else if (!sold) {
        bill.returns.forEach(x => { x.stockDone = true; }); // cancelled before the shirts ever left stock
      }
      d.stock = true; delete bill.problem; store(bill);
    }
    if (!d.bal) { money(r2(bill.total - bill.paid)); d.bal = true; store(bill); }
    for (const x of bill.returns) {
      if (!x.stockDone) {
        if (!refs.has(x.ref)) {
          const r = App.store.apply(x.lines.map(l => ({ design: l.design, colour: l.colour, size: l.size, change: l.qty })),
            x.kind === 'cancel' ? 'Cancelled bill' : 'Return', { ref: x.ref });
          if (!r.ok) return fail(r.error);
        }
        x.stockDone = true; store(bill);
      }
      if (!x.balDone) { money(x.balDelta); x.balDone = true; store(bill); }
    }
    return { ok: true, bill };
  }
  B.finish = finish;

  const text = v => String(v === undefined || v === null ? '' : v).trim();

  /**
   * Create a bill or challan for a party.
   * input: {kind, customer (required), lines:[{design,name?,colour,size,qty,rate}], discType, discValue, paid (null = in full),
   *         note, transport, lr, vehicle, bundles, pcsPerBundle, agent, creditDays, fromChallan}
   * fromChallan: the challan number; the invoice then takes the challan's remaining lines and does NOT touch stock again.
   */
  B.create = input => {
    const kind = input.kind === 'challan' ? 'challan' : 'invoice';
    const cust = input.customer || null;
    if (!cust) return { ok: false, error: 'Pick the party (shop) this is for.' };
    let ch = null;
    if (input.fromChallan) {
      if (kind !== 'invoice') return { ok: false, error: 'Only an invoice can be made from a challan.' };
      ch = B.get(input.fromChallan);
      if (!ch || ch.kind !== 'challan' || ch.status === 'cancelled') return { ok: false, error: 'That challan is not available.' };
      if (ch.invoicedAs) return { ok: false, error: `That challan is already invoiced as ${ch.invoicedAs}.` };
      if (ch.customerId !== cust.id) return { ok: false, error: 'The party must be the same as on the challan.' };
    }
    const wanted = {};
    (input.lines || []).forEach(l => { wanted[keyOf(l)] = l; });
    const src = ch ? B.remainingLines(ch).map(l => ({ ...l, rate: wanted[keyOf(l)] ? wanted[keyOf(l)].rate : l.rate })) : (input.lines || []);
    const lines = src.map(l => ({
      design: l.design, name: l.name || '', colour: l.colour, size: String(l.size),
      qty: Math.floor(Number(l.qty)), rate: Number.isFinite(Number(l.rate)) ? r2(l.rate) : 0
    }));
    if (!lines.length) return { ok: false, error: 'Add at least one shirt.' };
    if (lines.some(l => !(l.qty > 0) || !Number.isSafeInteger(l.qty))) return { ok: false, error: 'Every quantity must be 1 or more.' };
    if (lines.some(l => !(l.rate >= 0))) return { ok: false, error: 'Check the rates.' };
    if (kind === 'invoice' && lines.some(l => !(l.rate > 0)) && !input.allowZeroRate) return { ok: false, error: 'Every line needs a rate. Check the rates.' };
    if (!ch) {
      const short = B.shortages(lines);
      if (short.length) { const s = short[0]; return { ok: false, error: `Only ${s.have} left of design ${s.design}, ${s.colour}, size ${s.size}.` }; }
    }
    const gstRate = kind === 'challan' ? 0 : Number(settings.gstRate) || 0;
    const shopState = B.stateOf(settings.shopState, settings.shopGst);
    const partyState = B.stateOf(cust.state, cust.gst);
    const supply = gstRate > 0 ? B.supplyType(shopState, partyState) : 'none';
    const t = kind === 'challan' ? { subtotal: 0, discount: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, roundOff: 0, total: 0 }
      : B.compute(lines, { discType: input.discType, discValue: input.discValue, gstRate, supply, roundOff: settings.roundOff });
    const paid = kind === 'challan' ? 0 : (input.paid === null || input.paid === undefined ? t.total : r2(input.paid));
    if (paid < 0 || paid > t.total) return { ok: false, error: 'Paid cannot be more than the bill total.' };
    const now = new Date().toISOString();
    let creditDays = Math.floor(Number(input.creditDays));
    if (!(creditDays >= 0)) { creditDays = Math.floor(Number(cust.credit)); if (!(creditDays >= 0)) creditDays = settings.defaultCreditDays || 0; }
    const pieces = lines.reduce((s, l) => s + l.qty, 0);
    const ppb = Math.floor(Number(input.pcsPerBundle)) > 0 ? Math.floor(Number(input.pcsPerBundle)) : 0;
    let bundles = Math.floor(Number(input.bundles)) > 0 ? Math.floor(Number(input.bundles)) : 0;
    if (!bundles && ppb) bundles = Math.ceil(pieces / ppb);
    const bill = {
      number: B.nextNumber(kind), kind, date: now, device: App.deviceId,
      customerId: cust.id, customerName: cust.name, customerPhone: cust.phone || '', customerGst: cust.gst || '',
      customerAddress: App.customers && App.customers.addressText ? App.customers.addressText(cust) : '',
      customerContact: cust.contact || '', customerState: partyState,
      lines, subtotal: t.subtotal, discType: input.discType === 'pct' ? 'pct' : 'amt', discValue: Number(input.discValue) || 0,
      discount: t.discount, gstRate, supply, cgst: t.cgst, sgst: t.sgst, igst: t.igst, gst: t.gst, roundOff: t.roundOff, total: t.total, paid,
      note: text(input.note), hsn: kind === 'invoice' ? text(settings.hsn) : '', shopState, placeOfSupply: partyState,
      transport: text(input.transport), lr: text(input.lr), vehicle: text(input.vehicle), bundles, pcsPerBundle: ppb, agent: text(input.agent),
      creditDays: kind === 'invoice' ? creditDays : 0, dueDate: kind === 'invoice' ? addDays(now, creditDays) : '',
      fromChallan: ch ? ch.number : '',
      status: 'active', returns: [], done: ch ? { stock: true } : {}
    };
    bill.id = bill.number;
    if (!store(bill)) return { ok: false, error: 'Could not save. Check that phone storage is not full.' };
    const r = finish(bill);
    if (!r.ok) { coll.remove(bill.number); return { ok: false, error: r.error }; }
    if (ch) { ch.invoicedAs = bill.number; store(ch); }
    return { ok: true, bill: B.get(bill.number) };
  };

  /** Return some shirts (a credit note for the party): quantities = { lineId: qty }. */
  B.addReturn = (number, quantities) => {
    const bill = B.get(number);
    if (!bill || bill.status === 'cancelled') return { ok: false, error: 'This bill is cancelled.' };
    if (bill.invoicedAs) return { ok: false, error: `This challan became invoice ${bill.invoicedAs}. Return the shirts on that invoice.` };
    const left = B.remainingLines(bill);
    const lines = [];
    for (const l of left) {
      const q = Math.floor(Number(quantities[keyOf(l)]) || 0);
      if (q < 0 || q > l.qty) return { ok: false, error: `Design ${l.design} ${l.colour} size ${l.size}: you can return at most ${l.qty}.` };
      if (q > 0) lines.push({ design: l.design, colour: l.colour, size: l.size, qty: q });
    }
    if (!lines.length) return { ok: false, error: 'Enter how many to return.' };
    const f = bill.subtotal > 0 ? bill.total / bill.subtotal : 0;
    const rateOf = l => (bill.lines.find(x => keyOf(x) === keyOf(l)) || {}).rate || 0;
    const value = bill.kind === 'invoice' ? r2(lines.reduce((s, l) => s + l.qty * rateOf(l), 0) * f) : 0;
    const n = bill.returns.filter(x => x.kind === 'return').length + 1;
    bill.returns.push({ ref: `${bill.number}-R${n}`, time: new Date().toISOString(), kind: 'return', lines, value, balDelta: -value, stockDone: false, balDone: false });
    if (!store(bill)) return { ok: false, error: 'Could not save. Check that phone storage is not full.' };
    const r = finish(bill);
    return r.ok ? { ok: true, bill: B.get(number), value, ref: `${bill.number}-R${n}` } : r;
  };

  /** Cancel the whole bill or challan: puts every shirt not already returned back in stock (once). */
  B.cancel = number => {
    const bill = B.get(number);
    if (!bill || bill.status === 'cancelled') return { ok: false, error: 'This bill is already cancelled.' };
    if (bill.invoicedAs) return { ok: false, error: `This challan became invoice ${bill.invoicedAs}. Cancel that invoice instead.` };
    const lines = B.remainingLines(bill).map(l => ({ design: l.design, colour: l.colour, size: l.size, qty: l.qty }));
    const retVal = B.returnedValue(bill);
    const balDelta = bill.kind === 'invoice' ? -r2(bill.total - bill.paid - retVal) : 0;
    bill.returns.push({ ref: `${bill.number}-X`, time: new Date().toISOString(), kind: 'cancel', lines, value: r2(bill.total - retVal), balDelta, stockDone: !lines.length, balDone: false });
    bill.status = 'cancelled';
    if (!store(bill)) return { ok: false, error: 'Could not save. Check that phone storage is not full.' };
    const r = finish(bill);
    return r.ok ? { ok: true, bill: B.get(number) } : r;
  };

  /* ---------- payments received ---------- */
  function finishPayment(p) {
    const put = patch => pays.put({ ...p, ...patch });
    if (!p.balDone) {
      if (p.status !== 'void') App.customers.addBalance(p.partyId, -Number(p.amount));
      p = { ...p, balDone: '1', voidDone: p.status === 'void' ? '1' : '' };
      put({});
    }
    if (p.status === 'void' && !p.voidDone) {
      App.customers.addBalance(p.partyId, Number(p.amount));
      p = { ...p, voidDone: '1' };
      put({});
    }
  }
  /** Oldest unpaid invoices of a party first: [{bill, due}] */
  B.openInvoices = partyId => B.list().filter(b => b.customerId === partyId && b.kind === 'invoice' && b.status !== 'cancelled' && B.due(b) > 0)
    .sort((a, b) => (B.dueDateOf(a) < B.dueDateOf(b) ? -1 : B.dueDateOf(a) > B.dueDateOf(b) ? 1 : a.date < b.date ? -1 : 1))
    .map(b => ({ bill: b, due: B.due(b) }));
  /** Split an amount over the oldest unpaid invoices: { alloc:{number:amount}, onAccount } */
  B.autoAlloc = (partyId, amount) => {
    let left = r2(amount); const alloc = {};
    for (const { bill, due } of B.openInvoices(partyId)) {
      if (left <= 0) break;
      const a = Math.min(left, due); alloc[bill.number] = r2(a); left = r2(left - a);
    }
    return { alloc, onAccount: left };
  };
  /** Record a payment. input: {partyId, amount, mode:'cash'|'upi'|'cheque'|'bank', ref, note, alloc:{number:amount}} */
  B.addPayment = input => {
    const party = App.customers.get(input.partyId);
    if (!party) return { ok: false, error: 'Pick the party.' };
    const amount = r2(input.amount);
    if (!(amount > 0)) return { ok: false, error: 'Enter the amount received.' };
    const alloc = {}; let sum = 0;
    for (const k in (input.alloc || {})) {
      const a = r2(input.alloc[k]); if (!(a > 0)) continue;
      const b = B.get(k);
      if (!b || b.customerId !== party.id) return { ok: false, error: `Bill ${k} is not this party's.` };
      if (a > B.due(b) + 0.004) return { ok: false, error: `Bill ${k}: only ${App.money(B.due(b))} is due.` };
      alloc[k] = a; sum = r2(sum + a);
    }
    if (sum > amount + 0.004) return { ok: false, error: 'Matched amounts are more than the money received.' };
    const number = B.payments.nextNumber();
    const rec = {
      id: number, number, date: new Date().toISOString(), partyId: party.id, partyName: party.name, amount, mode: ['cash', 'upi', 'cheque', 'bank'].includes(input.mode) ? input.mode : 'cash',
      ref: text(input.ref), note: text(input.note), alloc: JSON.stringify(alloc), status: 'active', device: App.deviceId, balDone: '', voidDone: ''
    };
    if (!pays.put(rec)) return { ok: false, error: 'Could not save. Check that phone storage is not full.' };
    finishPayment(pays.get(number));
    return { ok: true, payment: pays.get(number) };
  };
  /** Undo a payment entered by mistake (kept in the list as void). */
  B.voidPayment = id => {
    const p = pays.get(id);
    if (!p || p.status === 'void') return { ok: false, error: 'Already cancelled.' };
    if (!pays.put({ ...p, status: 'void' })) return { ok: false, error: 'Could not save.' };
    finishPayment(pays.get(id));
    return { ok: true };
  };

  /* ---------- party statement, ageing, outstanding ---------- */
  /**
   * Everything for one party, oldest first, with a running balance.
   * -> { rows:[{time, type, ref, text, debit, credit, balance}], opening, closing, ageing:{b0,b31,b61,other}, open:[{bill,due}], onAccount }
   * type: 'opening' | 'invoice' | 'paid' | 'payment' | 'credit' | 'cancel' | 'challan'
   */
  B.statement = partyId => {
    const party = App.customers.get(partyId);
    const ev = [];
    B.list().filter(b => b.customerId === partyId).forEach(b => {
      if (b.kind === 'challan') {
        ev.push({ time: b.date, type: 'challan', ref: b.number, text: b.status === 'cancelled' ? 'Challan (cancelled)' : b.invoicedAs ? `Challan, invoiced as ${b.invoicedAs}` : 'Challan: goods sent, not invoiced yet', debit: 0, credit: 0 });
        return;
      }
      ev.push({ time: b.date, type: 'invoice', ref: b.number, text: 'Invoice' + (b.fromChallan ? ` (from ${b.fromChallan})` : '') + (b.dueDate ? `, due ${b.dueDate}` : ''), debit: b.total, credit: 0 });
      if (b.paid > 0) ev.push({ time: b.date, type: 'paid', ref: b.number, text: 'Paid when billed', debit: 0, credit: b.paid });
      b.returns.forEach(x => ev.push({
        time: x.time, type: x.kind === 'cancel' ? 'cancel' : 'credit', ref: x.ref,
        text: x.kind === 'cancel' ? `Invoice ${b.number} cancelled` : `Credit note (return) on ${b.number}`, debit: 0, credit: r2(-x.balDelta)
      }));
    });
    B.payments.list(partyId).filter(p => p.status !== 'void').forEach(p => ev.push({
      time: p.date, type: 'payment', ref: p.number, text: `Payment received (${p.mode}${p.ref ? ' ' + p.ref : ''})`, debit: 0, credit: p.amount
    }));
    ev.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const net = ev.reduce((s, e) => s + e.debit - e.credit, 0);
    const closing = party ? r2(Number(party.balance) || 0) : r2(net);
    const opening = r2(closing - net);
    let run = opening;
    const rows = [];
    if (Math.abs(opening) >= 0.005) rows.push({ time: '', type: 'opening', ref: '', text: 'Balance brought forward / adjustments', debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0, balance: opening });
    ev.forEach(e => { run = r2(run + e.debit - e.credit); rows.push({ ...e, balance: run }); });

    // ageing: unmatched payments are applied to the oldest bills first
    const open = B.openInvoices(partyId);
    const matched = B.payments.list(partyId).filter(p => p.status !== 'void').reduce((s, p) => s + p.amount - Object.values(payAlloc(p)).reduce((a, v) => a + Number(v), 0), 0);
    let credit = r2(matched + (opening < 0 ? -opening : 0));
    const today = Date.now();
    const ageing = { b0: 0, b31: 0, b61: opening > 0 ? opening : 0, other: 0 };
    open.slice().sort((a, b) => (a.bill.date < b.bill.date ? -1 : 1)).forEach(o => {
      let due = o.due;
      const use = Math.min(credit, due); credit = r2(credit - use); due = r2(due - use);
      const days = Math.floor((today - new Date(o.bill.date).getTime()) / 86400000);
      if (days <= 30) ageing.b0 += due; else if (days <= 60) ageing.b31 += due; else ageing.b61 += due;
    });
    ageing.b0 = r2(ageing.b0); ageing.b31 = r2(ageing.b31); ageing.b61 = r2(ageing.b61);
    ageing.other = r2(closing - ageing.b0 - ageing.b31 - ageing.b61);
    return { party, rows, opening, closing, ageing, open, onAccount: credit };
  };

  /** Parties that owe money, the one waiting longest first -> [{party, balance, since (YYYY-MM-DD), days, bills}] */
  B.outstanding = () => {
    const open = {};
    B.list().forEach(b => {
      if (b.kind !== 'invoice' || b.status === 'cancelled' || !b.customerId) return;
      if (B.due(b) <= 0) return;
      const o = open[b.customerId] || (open[b.customerId] = { since: '9999', bills: 0 });
      o.bills++; const d = B.dueDateOf(b); if (d < o.since) o.since = d;
    });
    const today = App.dateStamp(new Date());
    return App.customers.list().filter(c => (Number(c.balance) || 0) > 0).map(c => {
      const o = open[c.id];
      const since = o ? o.since : '';
      const days = since ? Math.floor((new Date(today) - new Date(since)) / 86400000) : 0;
      return { party: c, balance: r2(c.balance), since, days, bills: o ? o.bills : 0 };
    }).sort((a, b) => (a.since || '9999') < (b.since || '9999') ? -1 : (a.since || '9999') > (b.since || '9999') ? 1 : b.balance - a.balance);
  };

  /** Finish any work of this phone that was interrupted (crash, closed app). Called when the Bill screen mounts. */
  B.reconcile = () => {
    let fixed = 0;
    coll.list().forEach(rec => {
      const bill = parse(rec);
      if (bill.device !== App.deviceId) return;
      if (bill.fromChallan) { // invoice saved but the challan was not marked yet
        const ch = B.get(bill.fromChallan);
        if (ch && !ch.invoicedAs && bill.status !== 'cancelled') { ch.invoicedAs = bill.number; store(ch); fixed++; }
      }
      const pending = !bill.done.stock || !bill.done.bal || bill.returns.some(x => !x.stockDone || !x.balDone);
      if (!pending) return;
      const r = finish(bill);
      if (r.ok) fixed++;
    });
    pays.list().forEach(p => {
      if (p.device !== App.deviceId) return;
      if (!p.balDone || (p.status === 'void' && !p.voidDone)) { finishPayment(p); fixed++; }
    });
    if (fixed && App.ui.notify) App.ui.notify(`${fixed} unfinished ${App.plural(fixed, 'item')} completed after the app was closed.`);
    return fixed;
  };
})();
