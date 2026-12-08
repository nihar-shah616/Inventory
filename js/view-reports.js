/* view-reports.js - "Reports" screen inside More. Numbers come from js/reports.js (cached, computed when a tab is opened).
 * Three tabs: Sales, Best sellers, Stock and money. One date range (Today / 7 days / This month / Pick dates) is shared by the first two. */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button } = App;
  const R = App.reports;
  const money = n => App.money(n);
  const pcs = n => `${App.numberText(n)} ${App.plural(n, 'piece')}`;

  App.addIcons('<symbol id="i-chart" viewBox="0 0 24 24"><path d="M4 20V4m0 16h16M8 16v-5m4 5V8m4 8v-3"/></symbol>');

  let root, body;
  const state = { range: '7d', from: '', to: '', tab: 'sales', mode: 'daily' };

  App.registerSubView({
    id: 'reports', label: 'Reports', icon: 'chart', order: 30,
    title: 'Reports', description: 'Sales, best sellers, stock value and what to make next.',
    mount(el) { root = el; build(); },
    show() { draw(); }
  });
  const live = () => root && !root.hidden && !root.closest('[hidden]');
  let stale = false;
  // Never redraw in the background: mark stale and redraw when the screen is next opened or visible.
  const markStale = () => { if (live()) draw(); else stale = true; };
  App.on('extras-changed', markStale);
  App.on('records-synced', markStale);
  App.on('changed', markStale);

  /* ---------- skeleton ---------- */
  let rangeBox, customBox, tabsBox, fromIn, toIn;
  function build() {
    const panel = node('div', 'panel rp-panel');
    const top = node('div', 'rp-top');

    tabsBox = node('div', 'rp-tabs');
    [['sales', 'Sales'], ['best', 'Best sellers'], ['stock', 'Stock and money']].forEach(([k, t]) => {
      const b = button('rp-tab uxm-target', t); b.dataset.k = k;
      b.addEventListener('click', () => { state.tab = k; draw(); });
      tabsBox.append(b);
    });

    rangeBox = node('div', 'filter-row rp-range');
    [['today', 'Today'], ['7d', 'Last 7 days'], ['month', 'This month'], ['3m', '3 months'], ['6m', '6 months'], ['year', 'This year'], ['custom', 'Pick dates']].forEach(([k, t]) => {
      const b = button('filter-chip uxm-target', t); b.dataset.k = k;
      // Long ranges open month by month; short ones are always day by day.
      b.addEventListener('click', () => { state.range = k; state.mode = ['3m', '6m', 'year'].includes(k) ? 'monthly' : 'daily'; draw(); });
      rangeBox.append(b);
    });

    customBox = node('div', 'rp-custom'); customBox.hidden = true;
    const mk = (label, id) => {
      const f = node('div', 'field'); const l = node('label', '', label); l.htmlFor = id;
      const i = node('input'); i.type = 'date'; i.id = id;
      i.addEventListener('change', () => { state.from = fromIn.value; state.to = toIn.value; draw(); });
      f.append(l, i); return [f, i];
    };
    const [f1, i1] = mk('From', 'rp-from'); const [f2, i2] = mk('To', 'rp-to');
    fromIn = i1; toIn = i2;
    customBox.append(f1, f2);

    top.append(tabsBox, rangeBox, customBox);
    body = node('div', 'rp-body');
    panel.append(top, body);
    root.append(panel);
  }

  function draw() {
    stale = false;
    if (!body) return;
    tabsBox.querySelectorAll('.rp-tab').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === state.tab)));
    const needsRange = state.tab !== 'stock';
    rangeBox.hidden = !needsRange;
    customBox.hidden = !needsRange || state.range !== 'custom';
    rangeBox.querySelectorAll('.filter-chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === state.range)));
    if (!customBox.hidden) {
      if (!state.from) { state.from = state.to = App.dateStamp(); }
      fromIn.value = state.from; toIn.value = state.to;
    }
    const rg = R.range(state.range, state.from, state.to);
    const frag = document.createDocumentFragment();
    if (state.tab === 'sales') drawSales(frag, rg);
    else if (state.tab === 'best') drawBest(frag, rg);
    else drawStock(frag);
    body.replaceChildren(frag);
  }

  /* ---------- small pieces ---------- */
  function tile(label, value) {
    const t = node('div', 'rp-tile');
    t.append(node('span', '', label), node('strong', '', value));
    return t;
  }
  function bars(items) {            // items: [{label, sub?, value, text}]
    const max = Math.max(1, ...items.map(i => i.value));
    const list = node('div', 'rp-bars');
    items.forEach(i => {
      const row = node('div', 'rp-bar');
      const name = node('span', 'rp-bar-name'); name.append(node('span', '', i.label)); if (i.sub) name.append(node('small', '', i.sub));
      const track = node('span', 'rp-bar-track'); track.setAttribute('aria-hidden', 'true');
      const fill = node('span', 'rp-bar-fill'); fill.style.width = (i.value > 0 ? Math.max(2, Math.round(i.value / max * 100)) : 0) + '%';
      track.append(fill);
      row.append(name, node('span', 'rp-bar-val', i.text), track);
      list.append(row);
    });
    return list;
  }
  function section(title, hint) {
    const s = node('section', 'rp-section');
    s.append(node('h3', '', title));
    if (hint) s.append(node('p', 'muted-text', hint));
    return s;
  }
  const empty = text => node('p', 'rp-empty', text);

  /* ---------- Sales ---------- */
  function drawSales(into, rg) {
    const wrap = node('div', 'rp-wrap');
    wrap.append(node('p', 'rp-range-label', rg.label));
    if (rg.error) { wrap.append(node('p', 'error', rg.error)); into.append(wrap); return; }
    const s = R.sales(rg.from, rg.to);
    const tiles = node('div', 'rp-tiles');
    tiles.append(tile('Bills', App.numberText(s.bills)), tile('Pieces sold', App.numberText(s.pieces)), tile('Sales', money(s.amount)));
    wrap.append(tiles);
    wrap.append(node('p', 'muted-text rp-note', 'Bill totals after returns (GST included if the bills had it). ' + (s.cancelled ? `${s.cancelled} cancelled ${App.plural(s.cancelled, 'bill')} left out. ` : '') + 'Delivery challans are not sales.'));

    const days = Math.round((rg.to - rg.from) / 86400000);
    // Month by month only makes sense for more than a month; a very long range is only shown by month.
    const canMonthly = days > 31, forceMonthly = days > 92;
    const monthly = canMonthly && (state.mode === 'monthly' || forceMonthly);
    const seg = node('div', 'bill-seg rp-seg');
    [['daily', 'Day by day'], ['monthly', 'Month by month']].forEach(([k, t]) => {
      const b = button('bill-seg-btn uxm-target', t); b.setAttribute('aria-pressed', String(monthly ? k === 'monthly' : k === 'daily'));
      const off = k === 'monthly' ? !canMonthly : forceMonthly;
      if (off) { b.disabled = true; b.title = k === 'monthly' ? 'Only for a period longer than a month' : 'Too many days. Shown by month.'; }
      b.addEventListener('click', () => { state.mode = k; draw(); });
      seg.append(b);
    });
    wrap.append(seg);
    if (!canMonthly) wrap.append(node('p', 'muted-text rp-note', 'Month by month is for periods longer than a month. Try 3 months, 6 months, This year or Pick dates.'));
    else if (forceMonthly) wrap.append(node('p', 'muted-text rp-note', 'That is a long period, so months are shown.'));

    const sec = section(monthly ? 'Sales each month' : 'Sales each day');
    if (!s.bills) { sec.append(empty('No sales in this period.')); wrap.append(sec); into.append(wrap); return; }
    const items = [];
    if (monthly) {
      Object.keys(s.byMonth).sort().forEach(k => {
        const m = s.byMonth[k];
        items.push({ label: R.monthName(k), sub: `${m.bills} ${App.plural(m.bills, 'bill')} · ${pcs(m.pieces)}`, value: m.amount, text: money(m.amount) });
      });
    } else {
      for (let t = rg.from; t < rg.to; ) {
        const d = new Date(t), k = App.dateStamp(d), m = s.byDay[k];
        items.push({ label: R.dayName(k), sub: m ? `${m.bills} ${App.plural(m.bills, 'bill')} · ${pcs(m.pieces)}` : '', value: m ? m.amount : 0, text: m ? money(m.amount) : '' });
        t = +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      }
      items.reverse();
    }
    // Graph first (oldest on the left), then the list underneath.
    const chrono = monthly ? items : items.slice().reverse();
    const gmax = Math.max(1, ...chrono.map(i => i.value));
    const graph = node('div', 'rp-chart'); graph.setAttribute('role', 'img');
    graph.setAttribute('aria-label', `Graph of sales ${monthly ? 'each month' : 'each day'}, highest ${money(gmax)}`);
    const gbars = node('div', 'rp-chart-bars');
    chrono.forEach(i => { const b = node('i'); b.style.height = Math.max(3, Math.round(i.value / gmax * 100)) + '%'; if (!i.value) b.className = 'zero'; b.title = `${i.label}: ${money(i.value)}`; gbars.append(b); });
    const gaxis = node('div', 'rp-chart-axis'); gaxis.append(node('span', '', chrono[0].label), node('span', '', money(gmax) + ' highest'), node('span', '', chrono[chrono.length - 1].label));
    graph.append(gbars, gaxis);
    wrap.append(section(monthly ? 'Graph by month' : 'Graph by day'), graph);
    sec.append(bars(items));
    wrap.append(sec);
    into.append(wrap);
  }

  /* ---------- Best sellers ---------- */
  function drawBest(into, rg) {
    const wrap = node('div', 'rp-wrap');
    wrap.append(node('p', 'rp-range-label', rg.label));
    if (rg.error) { wrap.append(node('p', 'error', rg.error)); into.append(wrap); return; }
    const r = R.sellers(rg.from, rg.to);

    const dsec = section('Best-selling designs', 'Most pieces sold first. Top 10.');
    if (!r.designs.length) dsec.append(empty('No sales in this period.'));
    else dsec.append(bars(r.designs.slice(0, 10).map(d => {
      return { label: `Design ${d.design}`, sub: '', value: d.pieces, text: pcs(d.pieces) + ' · ' + money(d.amount) };
    })));
    wrap.append(dsec);

    const ssec = section('Sizes that sell fastest', 'Which sizes go out the most. Make more of the top ones.');
    if (!r.sizes.length) ssec.append(empty('No sales in this period.'));
    else ssec.append(bars(r.sizes.map(s => ({ label: `Size ${s.size}`, value: s.pieces, text: pcs(s.pieces) }))));
    wrap.append(ssec);
    into.append(wrap);
  }

  /* ---------- Stock and money ---------- */
  function drawStock(into) {
    const wrap = node('div', 'rp-wrap');

    // Make more of these
    const msec = section('Make more of these', 'Designs with fewer pieces in stock than the limit you set.');
    const more = R.makeMore();
    if (!more.length) msec.append(empty(R.limits.list().length ? 'Nothing is below its limit. Good.' : 'No limits set yet. Set one to get a list.'));
    else {
      const list = node('div', 'rp-more');
      more.forEach(m => {
        const row = node('button', 'rp-more-row uxm-target'); row.type = 'button';
        const main = node('span', 'rp-more-main');
        main.append(node('strong', '', `Design ${m.design}`),
          node('span', '', `${App.numberText(m.pieces)} in stock · limit ${App.numberText(m.limit)}`));
        row.append(main, node('span', 'rp-more-need', `Make ${App.numberText(m.short)}`));
        row.addEventListener('click', () => limitDialog(m.design));
        list.append(row);
      });
      msec.append(list);
    }
    const setBtn = button('button secondary uxm-target rp-set', 'Set a limit', 'plus');
    setBtn.addEventListener('click', () => limitDialog(''));
    msec.append(setBtn);
    wrap.append(msec);

    // Stock value
    const v = R.stockValue();
    const vsec = section('Stock value', 'Each design is counted at its cost price. If a design has no cost price, its selling price is used.');
    vsec.append(tile('Stock is worth', money(v.total)));
    const parts = node('div', 'rp-parts');
    const part = (label, p, val) => { const d = node('div'); d.append(node('span', '', label), node('strong', '', money(val)), node('small', '', pcs(p))); parts.append(d); };
    if (v.cost.pieces) part('At cost price', v.cost.pieces, v.cost.value);
    if (v.sell.pieces) part('At selling price (no cost saved)', v.sell.pieces, v.sell.value);
    if (parts.childElementCount) vsec.append(parts);
    if (v.none.pieces) {
      const shown = v.none.designs.slice(0, 8).join(', ') + (v.none.designs.length > 8 ? ` and ${v.none.designs.length - 8} more` : '');
      vsec.append(node('p', 'rp-warn', `${pcs(v.none.pieces)} are not counted: no price saved for design ${shown}. Add a price in Designs.`));
    }
    if (!v.total && !v.none.pieces) vsec.append(empty('No stock yet.'));
    wrap.append(vsec);

    // Money owed
    const o = R.owed();
    const osec = section('Money owed to you', 'Parties whose balance is more than zero.');
    osec.append(tile('Total owed', money(o.total)));
    if (!o.list.length) osec.append(empty('Nobody owes you anything.'));
    else {
      const max = o.list.slice(0, 10);
      osec.append(bars(max.map(c => ({ label: c.name, sub: c.phone || '', value: c.balance, text: money(c.balance) }))));
      if (o.list.length > max.length) osec.append(node('p', 'muted-text rp-note', `and ${o.list.length - max.length} more. See all in Parties.`));
    }
    wrap.append(osec);
    into.append(wrap);
  }

  /* ---------- set / change a limit ---------- */
  function limitDialog(design) {
    const form = node('div', 'rp-form');
    const f1 = node('div', 'field'), l1 = node('label', '', 'Design number'); l1.htmlFor = 'rp-ld';
    const dIn = node('input'); dIn.id = 'rp-ld'; dIn.value = design; dIn.disabled = Boolean(design); dIn.inputMode = 'numeric'; dIn.autocomplete = 'off'; dIn.placeholder = 'e.g. 5678';
    f1.append(l1, dIn);
    const f2 = node('div', 'field'), l2 = node('label', '', 'Make more when stock falls below (pieces)'); l2.htmlFor = 'rp-ll';
    const lIn = node('input'); lIn.id = 'rp-ll'; lIn.type = 'number'; lIn.inputMode = 'numeric'; lIn.step = '1';
    const cur = design ? R.limitOf(design) : null; lIn.value = cur === null ? '' : cur; lIn.placeholder = 'e.g. 50';
    f2.append(l2, lIn, node('small', 'muted-text', 'Counts all colours and sizes of the design together. Clear the box to remove the limit.'));
    const msg = node('p', 'error'); msg.hidden = true; msg.setAttribute('role', 'alert');
    form.append(f1, f2, msg);
    const actions = [{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'save', kind: 'primary' }];
    (async () => {
      for (;;) {
        const v = await App.ui.dialog({ title: design ? `Limit for design ${design}` : 'Set a limit', content: form, actions });
        if (v !== 'save') return;
        const d = App.normalise(dIn.value);
        if (!d) { msg.textContent = 'Enter the design number.'; msg.hidden = false; continue; }
        if (!/^[A-Za-z0-9-]{1,20}$/.test(d)) { msg.textContent = 'The design number can only use letters, numbers and dashes.'; msg.hidden = false; continue; }
        const raw = lIn.value.trim();
        if (raw && !(Number(raw) > 0 && Number.isFinite(Number(raw)))) { msg.textContent = 'The limit must be a number above 0.'; msg.hidden = false; continue; }
        if (!R.setLimit(d, raw)) { msg.textContent = 'Could not save. Check that phone storage is not full.'; msg.hidden = false; continue; }
        App.ui.notify(raw ? `Limit saved for design ${d}.` : `Limit removed for design ${d}.`);
        return;
      }
    })();
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden && stale && live()) draw(); });
})();
