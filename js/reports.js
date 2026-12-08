/* reports.js - report NUMBERS only (no screens). Screens: view-reports.js and view-count.js.
 *
 * Reads sales from the bills collection (App.billing) and stock from App.store; it never changes either,
 * except applyCount() which goes through App.store.apply like everything else.
 *
 * SPEED: nothing is computed until a report is opened. Results are cached and thrown away only when the data they
 * come from changes (bills: 'extras-changed' / 'records-synced' for tab Bills; stock: 'changed'; designs/limits/customers: 'extras-changed').
 *  - bill digest: one small row per bill (day, pieces, amount, lines). Built once from the bills, so changing the date
 *    range later only filters this list and never re-reads the bill JSON.
 *  - stock index: one pass over App.store.items, shared by Stock value, the Make-more list and Stock count.
 *
 * WHAT "SALES" MEANS: invoices only (challans carry no price). A cancelled bill counts as nothing (it is listed separately).
 * Returns are taken off the bill and shown on the DATE OF THE BILL (not the date of the return). Pieces and amount are
 * both net of returns, so a return made later lowers the figure of the day the shirts were sold.
 *
 * LOW-STOCK LIMITS: collection key shirt-inv-limits, sheet tab "Limits" (Low-stock limit), one record per design number,
 * synced append-only like Designs. A design is on the "Make more" list when ALL its colours and sizes together hold
 * fewer pieces than its limit.
 */
(() => {
  'use strict';
  const App = window.App;
  const R = App.reports = {};
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const DAY = 86400000;

  /* ---------- low-stock limits (saved + synced like Designs) ---------- */
  R.limits = App.makeCollection({
    key: 'shirt-inv-limits', tab: 'Limits',
    fields: [{ k: 'limit', label: 'Low-stock limit', num: true }]
  });
  R.limitOf = design => { const r = R.limits.get(String(design)); return r ? num(r.limit) : null; };
  /** Save a limit (whole number, 1 or more). Empty/0 clears it. Returns false if phone storage is full. */
  R.setLimit = (design, limit) => {
    const n = Math.floor(Number(limit));
    if (!(n > 0)) return R.limits.remove(String(design));
    return R.limits.put({ id: String(design), limit: n });
  };

  /* ---------- caches ---------- */
  let digest = null;           // bills -> small rows
  let salesCache = new Map();  // range -> totals
  let sellCache = new Map();   // range -> designs and sizes
  let index = null;            // stock grouped by design
  let valueCache = null;
  const dropBills = () => { digest = null; salesCache = new Map(); sellCache = new Map(); };
  const dropStock = () => { index = null; valueCache = null; };
  App.on('extras-changed', d => { if (!d || d.tab === 'Bills') dropBills(); valueCache = null; });
  App.on('records-synced', d => { if (!d || d.tab === 'Bills') dropBills(); valueCache = null; });
  App.on('changed', dropStock);

  /* ---------- sales ---------- */
  const monthKey = d => App.dateStamp(d).slice(0, 7);
  function buildDigest() {
    const B = App.billing, out = [];
    B.collection.list().forEach(rec => {
      if (rec.kind === 'challan') return;
      const when = new Date(rec.date);
      if (isNaN(when)) return;
      const t = when.getTime();
      if (rec.status === 'cancelled') { out.push({ t, cancelled: true }); return; }
      const bill = B.get(rec.id);
      if (!bill) return;
      const left = B.remainingLines(bill);
      const f = bill.subtotal > 0 ? bill.total / bill.subtotal : 0;
      let pieces = 0;
      const lines = left.map(l => { pieces += l.qty; return [l.design, String(l.size), l.qty, l.qty * (Number(l.rate) || 0) * f]; });
      out.push({ t, pieces, amount: r2(bill.total - B.returnedValue(bill)), lines });
    });
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  const rows = (from, to) => {
    if (!digest) digest = buildDigest();
    const out = [];
    for (const d of digest) { if (d.t >= from && d.t < to) out.push(d); else if (d.t >= to) break; }
    return out;
  };

  /** Sales between two times (from inclusive, to exclusive, in ms).
   *  -> { bills, pieces, amount, cancelled, byDay:{'2026-12-01':{bills,pieces,amount}}, byMonth:{'2026-12':{...}} } */
  R.sales = (from, to) => {
    const key = from + '|' + to;
    let r = salesCache.get(key);
    if (r) return r;
    r = { bills: 0, pieces: 0, amount: 0, cancelled: 0, byDay: {}, byMonth: {} };
    for (const d of rows(from, to)) {
      if (d.cancelled) { r.cancelled++; continue; }
      const when = new Date(d.t);
      const dk = App.dateStamp(when), mk = dk.slice(0, 7);
      const day = r.byDay[dk] || (r.byDay[dk] = { bills: 0, pieces: 0, amount: 0 });
      const mon = r.byMonth[mk] || (r.byMonth[mk] = { bills: 0, pieces: 0, amount: 0 });
      for (const o of [r, day, mon]) { o.bills++; o.pieces += d.pieces; o.amount += d.amount; }
    }
    r.amount = r2(r.amount);
    for (const g of [r.byDay, r.byMonth]) for (const k in g) g[k].amount = r2(g[k].amount);
    if (salesCache.size > 20) salesCache.clear();
    salesCache.set(key, r);
    return r;
  };

  /** Best designs and fastest sizes in a period -> { designs:[{design,pieces,amount}], sizes:[{size,pieces,amount}] } (most pieces first) */
  R.sellers = (from, to) => {
    const key = from + '|' + to;
    let r = sellCache.get(key);
    if (r) return r;
    const des = new Map(), siz = new Map();
    for (const d of rows(from, to)) {
      if (d.cancelled) continue;
      for (const [design, size, qty, amt] of d.lines) {
        const a = des.get(design) || { design, pieces: 0, amount: 0 }; a.pieces += qty; a.amount += amt; des.set(design, a);
        const s = siz.get(size) || { size, pieces: 0, amount: 0 }; s.pieces += qty; s.amount += amt; siz.set(size, s);
      }
    }
    const order = (a, b) => b.pieces - a.pieces || b.amount - a.amount;
    r = { designs: [...des.values()].sort(order), sizes: [...siz.values()].sort(order) };
    r.designs.forEach(x => { x.amount = r2(x.amount); }); r.sizes.forEach(x => { x.amount = r2(x.amount); });
    if (sellCache.size > 20) sellCache.clear();
    sellCache.set(key, r);
    return r;
  };

  /* ---------- money owed ---------- */
  /** Customers who owe money, biggest first -> { total, list:[customer] } */
  R.owed = () => {
    const list = (App.customers ? App.customers.list() : []).filter(c => (Number(c.balance) || 0) > 0)
      .sort((a, b) => b.balance - a.balance);
    return { total: r2(list.reduce((s, c) => s + c.balance, 0)), list };
  };

  /* ---------- stock index and value ---------- */
  /** All designs in stock -> Map design -> { design, pieces, lines:[{design,colour,size,qty}] }, plus .sorted (numeric order) */
  R.designIndex = () => {
    if (index) return index;
    const m = new Map();
    for (const k in App.store.items) {
      const l = App.store.items[k];
      let g = m.get(l.design);
      if (!g) m.set(l.design, g = { design: l.design, pieces: 0, lines: [] });
      g.pieces += l.qty; g.lines.push(l);
    }
    m.sorted = [...m.values()].sort((a, b) => String(a.design).localeCompare(String(b.design), undefined, { numeric: true }));
    return (index = m);
  };

  /** What the stock is worth. Uses the design's COST price; if a design has none, its SELLING price; if neither, it
   *  is left out and listed. -> { total, cost:{pieces,value}, sell:{pieces,value}, none:{pieces, designs:[]} } */
  R.stockValue = () => {
    if (valueCache) return valueCache;
    const v = { total: 0, cost: { pieces: 0, value: 0 }, sell: { pieces: 0, value: 0 }, none: { pieces: 0, designs: [] } };
    // Per design + colour: each colour can have its own cost and selling price.
    const per = new Map();
    for (const it of Object.values(App.store.items)) {
      if (!(it.qty > 0)) continue;
      const k = it.design + '\u0001' + it.colour;
      let g = per.get(k);
      if (!g) per.set(k, g = { design: it.design, colour: it.colour, pieces: 0 });
      g.pieces += it.qty;
    }
    for (const g of per.values()) {
      const d = App.designRecord ? App.designRecord(g.design, g.colour) : null;
      const c = d ? num(d.cost) : null, p = d ? num(d.price) : null;
      if (c !== null) { v.cost.pieces += g.pieces; v.cost.value += g.pieces * c; }
      else if (p !== null) { v.sell.pieces += g.pieces; v.sell.value += g.pieces * p; }
      else { v.none.pieces += g.pieces; v.none.designs.push(App.designLabel(g.design, g.colour)); }
    }
    v.cost.value = r2(v.cost.value); v.sell.value = r2(v.sell.value);
    v.total = r2(v.cost.value + v.sell.value);
    return (valueCache = v);
  };

  /** Designs holding fewer pieces than their limit -> [{design, name, pieces, limit, short}] (most short first) */
  R.makeMore = () => {
    const idx = R.designIndex(), out = [];
    for (const rec of R.limits.list()) {
      const limit = num(rec.limit);
      if (!(limit > 0)) continue;
      const g = idx.get(rec.id), pieces = g ? g.pieces : 0;
      if (pieces < limit) {
        out.push({ design: rec.id, pieces, limit, short: limit - pieces });
      }
    }
    return out.sort((a, b) => b.short - a.short);
  };

  /* ---------- stock count ---------- */
  /** counts: Map lineId -> {design, colour, size, qty (what is on the shelf)}.
   *  -> list of differences against the stock RIGHT NOW: [{design,colour,size,have,counted,change}] (zero differences left out) */
  R.differences = counts => {
    const out = [];
    counts.forEach(c => {
      const line = App.store.items[App.makeId(c.design, c.colour, c.size)];
      const have = line ? line.qty : 0;
      if (c.qty !== have) out.push({ design: c.design, colour: c.colour, size: c.size, have, counted: c.qty, change: c.qty - have });
    });
    return out.sort((a, b) => String(a.design).localeCompare(String(b.design), undefined, { numeric: true })
      || a.colour.localeCompare(b.colour) || App.SIZES.indexOf(a.size) - App.SIZES.indexOf(b.size));
  };
  /** Apply a stock count as ONE ref, reason 'Stock count'. Never allows negative stock (counts are 0 or more). */
  R.applyCount = counts => {
    const diffs = R.differences(counts);
    if (!diffs.length) return { ok: true, applied: 0, ref: '' };
    const ref = 'COUNT-' + App.dateStamp().replace(/-/g, '') + '-' + App.timeStamp().replace('-', '') + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
    const r = App.store.apply(diffs.map(d => ({ design: d.design, colour: d.colour, size: d.size, change: d.change })), 'Stock count', { ref });
    return r.ok ? { ok: true, applied: diffs.length, ref } : r;
  };

  /* ---------- date ranges ---------- */
  const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  /** kind: 'today' | '7d' | 'month' | 'custom' (fromText/toText 'YYYY-MM-DD') -> {from, to (ms, to exclusive), label, error?} */
  R.range = (kind, fromText, toText) => {
    const today = startOfDay(new Date());
    const next = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    if (kind === 'today') return { from: +today, to: +next(today), label: 'Today' };
    if (kind === '7d') return { from: +new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6), to: +next(today), label: 'Last 7 days' };
    if (kind === 'month') return { from: +new Date(today.getFullYear(), today.getMonth(), 1), to: +next(today), label: 'This month' };
    // Whole calendar months: this month plus the 2 (or 5) before it. The year runs January to December, up to today.
    if (kind === '3m') return { from: +new Date(today.getFullYear(), today.getMonth() - 2, 1), to: +next(today), label: 'Last 3 months' };
    if (kind === '6m') return { from: +new Date(today.getFullYear(), today.getMonth() - 5, 1), to: +next(today), label: 'Last 6 months' };
    if (kind === 'year') return { from: +new Date(today.getFullYear(), 0, 1), to: +next(today), label: 'This year (Jan to Dec ' + today.getFullYear() + ')' };
    const parse = t => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
    let a = parse(fromText), b = parse(toText);
    if (!a || !b) return { from: +today, to: +next(today), label: 'Pick both dates', error: 'Pick a start date and an end date.' };
    if (a > b) [a, b] = [b, a];
    const end = next(b);
    if ((end - a) / DAY > 366) return { from: +today, to: +next(today), label: 'Too long', error: 'Pick a range of one year or less.' };
    const pretty = App.prettyDate;
    return { from: +a, to: +end, label: a.getTime() === b.getTime() ? pretty(a) : pretty(a) + ' to ' + pretty(b) };
  };
  R.monthName = key => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }); };
  R.dayName = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
})();
