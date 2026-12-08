/* view-home.js - the HOME dashboard (first tab, default screen).
 * All numbers come from js/reports.js (App.reports.sales / sellers / owed / stockValue / makeMore); nothing is
 * calculated here except "change vs last month".
 *
 * SPEED: mount() builds only empty tiles. Numbers are filled in the frame AFTER the screen is shown, and only when
 * the data changed since the last fill (a dirty flag set by 'changed', 'extras-changed', 'records-synced', or a new day).
 * While Home is hidden, events only set the flag; nothing is computed in the background.
 */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button } = App;
  const R = App.reports;
  const money = n => App.money(n);
  const pcs = n => `${App.numberText(n)} ${App.plural(n, 'piece')}`;

  App.addIcons('<symbol id="i-home" viewBox="0 0 24 24"><path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/></symbol>' +
    '<symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></symbol>' +
    '<symbol id="i-star" viewBox="0 0 24 24"><path d="m12 4 2.4 5 5.4.7-4 3.800 1 5.400L12 16.300 7.200 18.900l1-5.400-4-3.800 5.400-.7z"/></symbol>');

  let root, dirty = true, drawnDay = '', month = 0; // month: 0 = this month, -1 = last month, ...
  const tiles = {};
  let remindBox, monthLabel, prevBtn, nextBtn, timer = 0, token = 0;

  App.registerView({
    id: 'home', label: 'Home', icon: 'home', order: 1,
    title: 'Home', description: 'How the business is doing.',
    mount(el) { root = el; build(); },
    show() { refresh(); }
  });

  const mark = () => { dirty = true; if (root && !root.hidden) { clearTimeout(timer); timer = setTimeout(refresh, 250); } };
  ['changed', 'extras-changed', 'records-synced'].forEach(e => App.on(e, mark));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && root && !root.hidden) refresh(); });

  /* ---------- layout ---------- */
  const TILES = [
    // key, label, icon, tint, where it goes, group
    ['month', 'Sales this month', 'rupee', 'violet', () => App.ui.openSub('reports'), 'sales'],
    ['bills', 'Bills this month', 'receipt', 'mint', () => App.ui.openSub('bills'), 'sales'],
    ['sold', 'Pieces sold', 'shirt', 'violet', () => App.ui.openSub('reports'), 'sales'],
    ['avg', 'Average bill', 'receipt', 'amber', () => App.ui.openSub('reports'), 'sales'],
    ['today', 'Sales today', 'rupee', 'mint', () => App.ui.openSub('reports'), 'money'],
    ['received', 'Payments received', 'rupee', 'violet', () => App.ui.openSub('payments'), 'money'],
    ['owed', 'Money owed to you', 'user', 'amber', () => App.ui.openSub('outstanding'), 'money'],
    ['overdue', 'Overdue', 'alert', 'amber', () => App.ui.openSub('outstanding'), 'money'],
    ['low', 'Low-stock sizes', 'alert', 'amber', () => { App.emit('filter-low'); App.ui.show('stock'); }, 'stock'],
    ['value', 'Stock value', 'box', 'mint', () => App.ui.openSub('reports'), 'stock'],
    ['pieces', 'Total pieces', 'shirt', 'violet', () => App.ui.show('stock'), 'stock'],
    ['best', 'Best seller', 'star', 'mint', () => App.ui.openSub('reports'), 'stock'],
    ['designs', 'Designs', 'box', 'violet', () => App.ui.openSub('designs'), 'stock'],
    ['shops', 'Shops', 'user', 'mint', () => App.ui.show('customers'), 'stock']
  ];
  const GROUPS = { sales: ['Sales', ''], money: ['Money', ''], stock: ['Stock', ''] };
  let lists = {};
  /** A white card with a round icon, a title and a list area. */
  function listCard(ic, title, hint, more) {
    const c = node('section', 'panel home-list');
    const h = node('div', 'panel-head');
    const i = node('span', 'panel-icon'); i.append(icon(ic));
    const t = node('div'); t.append(node('h2', '', title), node('p', '', hint));
    h.append(i, t);
    if (more) { const m = button('text-button uxm-target home-more', 'See all'); m.addEventListener('click', more); h.append(m); }
    const box = node('div', 'home-make-list');
    c.append(h, box);
    return { el: c, box };
  }

  function build() {
    const wrap = node('div', 'home');

    const bar = node('div', 'home-month');
    prevBtn = button('icon-button uxm-hit-area', '', 'back'); prevBtn.setAttribute('aria-label', 'Previous month');
    nextBtn = button('icon-button uxm-hit-area home-next', '', 'back'); nextBtn.setAttribute('aria-label', 'Next month');
    monthLabel = node('strong', '', ''); monthLabel.setAttribute('aria-live', 'polite');
    bar.append(prevBtn, monthLabel, nextBtn);
    prevBtn.addEventListener('click', () => { if (month > -23) { month--; draw(); } });
    nextBtn.addEventListener('click', () => { if (month < 0) { month++; draw(); } });

    const groups = node('div', 'home-groups');
    Object.keys(GROUPS).forEach(g => {
      const sec = node('section', 'home-group');
      const h = node('h2', 'home-group-title', GROUPS[g][0]); const p = node('span', '', GROUPS[g][1]); h.append(p);
      const grid = node('div', 'home-grid');
      TILES.filter(t => t[5] === g).forEach(([key, label, ic, tint, go]) => {
        const t = button('home-tile uxm-target', '');
        t.dataset.tint = tint;
        const head = node('span', 'home-tile-head');
        const sym = node('span', 'stat-icon ' + tint); sym.append(icon(ic));
        head.append(sym, node('span', 'home-tile-label', label));
        const val = node('strong', 'home-val', '–');
        const sub = node('span', 'home-sub', '');
        t.append(head, val, sub);
        t.addEventListener('click', go);
        tiles[key] = { el: t, val, sub };
        grid.append(t);
      });
      sec.append(h, grid); groups.append(sec);
    });

    lists.designs = listCard('star', 'Top designs', 'Most pieces sold this month', () => App.ui.openSub('reports'));
    remindBox = node('div', 'home-remind'); remindBox.hidden = true;
    const rt = node('span', '', 'Time to back up your business data.');
    const rb = button('button primary uxm-target', 'Back up now', 'download');
    rb.addEventListener('click', () => App.backup.fullBackup(true));
    remindBox.append(rt, rb);
    wrap.append(remindBox, bar, groups, lists.designs.el);
    root.append(wrap);
  }

  /* ---------- fill (after paint, only when needed) ---------- */
  function refresh() {
    if (!root || root.hidden) return;
    remind();
    if (drawnDay !== App.dateStamp()) { dirty = true; month = 0; }
    if (!dirty) return;
    const me = ++token;
    // Let the screen paint first, then do the sums.
    requestAnimationFrame(() => setTimeout(() => { if (me === token && !root.hidden) draw(); }, 0));
  }

  const monthRange = offset => {
    if (offset === 0) { const r = R.range('month'); return { from: r.from, to: r.to }; }
    const t = new Date(); const y = t.getFullYear(), m = t.getMonth() + offset;
    return { from: +new Date(y, m, 1), to: +new Date(y, m + 1, 1) };
  };
  /** The same stretch of the month before: for this month only the days so far, so the comparison is fair. */
  const before = (offset, cur) => {
    const t = new Date(); const y = t.getFullYear(), m = t.getMonth() + offset - 1;
    const from = +new Date(y, m, 1), full = +new Date(y, m + 1, 1);
    if (offset !== 0) return { from, to: full };
    const days = Math.round((cur.to - cur.from) / 86400000);
    return { from, to: Math.min(full, +new Date(y, m, 1 + days)) };
  };

  function change(now, was) {
    if (!(was > 0)) return now > 0 ? { text: 'New this month', dir: 'up' } : null;
    const p = Math.round((now - was) / was * 100);
    if (p === 0) return { text: 'Same as last month', dir: 'flat' };
    return { text: `${p > 0 ? '▲' : '▼'} ${Math.abs(p)}% vs last month`, dir: p > 0 ? 'up' : 'down' };
  }

  function draw() {
    dirty = false; drawnDay = App.dateStamp();
    const B = App.billing;
    const cur = monthRange(month), prev = before(month, cur);
    const s = R.sales(cur.from, cur.to), p = R.sales(prev.from, prev.to);
    const name = new Date(cur.from).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    monthLabel.textContent = month === 0 ? 'This month · ' + name : name;
    prevBtn.disabled = month <= -23; nextBtn.disabled = month >= 0;
    const label = month === 0 ? 'this month' : 'in ' + new Date(cur.from).toLocaleDateString(undefined, { month: 'short' });

    /* sales (follow the month bar) */
    set('month', money(s.amount), change(s.amount, p.amount) || { text: 'No sales ' + label, dir: 'flat' });
    set('bills', App.numberText(s.bills), change(s.bills, p.bills) || { text: 'No bills ' + label, dir: 'flat' });
    set('sold', App.numberText(s.pieces), change(s.pieces, p.pieces) || { text: 'None ' + label, dir: 'flat' });
    set('avg', s.bills ? money(Math.round(s.amount / s.bills)) : '–', { text: s.bills ? 'Per bill ' + label : 'No bills ' + label, dir: 'flat' });

    /* money */
    const td = R.range('today'); const t = R.sales(td.from, td.to);
    set('today', money(t.amount), { text: `${App.numberText(t.bills)} ${App.plural(t.bills, 'bill')} today`, dir: 'flat' });
    let got = 0, gotN = 0;
    if (B && B.payments) B.payments.list().forEach(x => { if (x.status === 'void') return; const w = +new Date(x.date); if (w >= cur.from && w < cur.to) { got += Number(x.amount) || 0; gotN++; } });
    set('received', money(got), { text: gotN ? `${gotN} ${App.plural(gotN, 'payment')} ${label}` : 'None ' + label, dir: 'flat' });
    const o = R.owed();
    set('owed', money(o.total), { text: o.list.length ? `${o.list.length} ${App.plural(o.list.length, 'shop')}` : 'Nobody owes you', dir: 'flat' });
    let late = 0, lateN = 0; const today = App.dateStamp();
    if (B) B.list().forEach(b => { if (b.kind !== 'invoice' || b.status === 'cancelled') return; const d = B.due(b); if (d > 0 && B.dueDateOf(b) < today) { late += d; lateN++; } });
    set('overdue', money(Math.round(late * 100) / 100), { text: lateN ? `${lateN} ${App.plural(lateN, 'bill')} past due date` : 'Nothing late', dir: lateN ? 'down' : 'up' });

    /* stock */
    const tot = App.store.totals();
    set('low', App.numberText(tot.low), { text: tot.low ? 'Tap to see them' : 'All good', dir: tot.low ? 'down' : 'up' });
    set('pieces', App.numberText(tot.pieces), { text: `${App.numberText(tot.designs)} ${App.plural(tot.designs, 'design')}`, dir: 'flat' });
    const v = R.stockValue();
    set('value', money(v.total), v.none.designs.length ? { text: `${v.none.designs.length} without a price`, dir: 'flat' } : { text: 'At cost price', dir: 'flat' });
    const sell = R.sellers(cur.from, cur.to);
    const best = sell.designs[0];
    set('best', best ? 'Design ' + best.design : 'None yet', best ? { text: `${pcs(best.pieces)} sold ${label}`, dir: 'flat' } : { text: 'No sales ' + label, dir: 'flat' });
    const dn = App.designs ? App.designs.list() : [];
    const dnos = new Set(dn.map(d => App.designNo(d)));
    set('designs', App.numberText(dnos.size), { text: `${App.numberText(dn.length)} ${App.plural(dn.length, 'colour')}`, dir: 'flat' });
    const shops = App.customers ? App.customers.list().length : 0;
    set('shops', App.numberText(shops), { text: o.list.length ? `${o.list.length} owe you money` : 'All clear', dir: 'flat' });

    drawLists(sell);
  }

  function row(main, sub, side, go, extra) {
    const r = button('home-make-row uxm-target', '');
    const m = node('span', 'home-make-main'); m.append(node('strong', '', main), node('span', '', sub));
    if (extra) m.append(extra);
    r.append(m, node('span', 'home-row-side', side));
    r.addEventListener('click', go);
    return r;
  }

  /** Top designs this month, with a bar showing each one's share of the best seller. */
  function drawLists(sell) {
    const box = lists.designs.box; box.replaceChildren();
    const top = sell.designs.slice(0, 5);
    if (!top.length) box.append(node('p', 'home-make-empty', 'No sales in this month yet.'));
    top.forEach(d => {
      const track = node('span', 'home-track'); const fill = node('i'); fill.style.width = Math.max(6, Math.round(d.pieces / top[0].pieces * 100)) + '%'; track.append(fill);
      box.append(row('Design ' + d.design, pcs(d.pieces) + ' sold', money(d.amount), () => App.ui.openSub('reports'), track));
    });
  }
  // Backup reminder (Settings > Backup and restore). Cheap: one date compare.
  const remind = () => { if (remindBox) remindBox.hidden = !(App.backupDue && App.backupDue()); };
  App.on('backup-done', remind); App.on('settings-changed', remind);

  function set(key, value, ch, extraLabel) {
    const t = tiles[key];
    if (t.val.textContent !== value) t.val.textContent = value;
    t.sub.textContent = ch ? ch.text : '';
    t.sub.dataset.dir = ch ? ch.dir : 'flat';
    const label = t.el.querySelector('.home-tile-label').textContent;
    t.el.setAttribute('aria-label', `${label}: ${value}${ch ? ', ' + ch.text : ''}`);
  }
})();
