/* view-history.js - "History" screen: every stock change, newest first, grouped by day.
 * Only the newest rows are drawn (CHUNK at a time); older rows are added as you scroll near the end,
 * so 20,000 entries cost no more than 60. */
(() => {
  'use strict';
  const App = window.App;
  const { node, numberText } = App;
  const CHUNK = 60;
  const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  let root, body, sentinel, observer, shown = 0, lastDay = -1, stale = true;

  App.registerSubView({ // lives inside the More tab (see view-more.js)
    id: 'history', label: 'History', icon: 'clock', order: 30,
    title: 'History', description: 'Every change to your stock, newest first.',
    mount(el) { root = el; },
    show() { if (stale) render(); }
  });
  const visible = () => root && !root.hidden && !root.closest('[hidden]');
  App.on('changed', () => { stale = true; if (visible()) render(); });

  function addRows(count) {
    const ledger = App.store.ledger;
    const end = Math.max(0, ledger.length - shown - count);
    const frag = document.createDocumentFragment();
    for (let i = ledger.length - shown - 1; i >= end; i--) {
      const e = ledger[i];
      const d = new Date(e.time);
      const dayKey = d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate();
      if (dayKey !== lastDay) { lastDay = dayKey; frag.append(node('h3', 'history-day', dayFmt.format(d))); }
      const row = node('div', 'history-row');
      const main = node('div', 'history-main');
      main.append(
        node('strong', '', `Design ${e.design} · ${e.colour} · size ${e.size}`),
        node('span', '', `${e.reason || 'Change'} · ${timeFmt.format(d)}`)
      );
      const n = Number(e.change);
      const rec = App.designRecord ? App.designRecord(e.design, e.colour) : null;
      let thumb;
      if (rec && rec.photo) { thumb = node('span', 'design-thumb'); const img = node('img'); img.src = rec.photo; img.alt = ''; img.loading = 'lazy'; thumb.append(img); }
      else thumb = App.colourSwatch ? App.colourSwatch(e.colour, '') : node('span', 'design-thumb');
      row.append(thumb, main, node('span', 'history-change ' + (n < 0 ? 'neg' : 'pos'), e.kind === 'remove' ? 'removed' : (n > 0 ? '+' : '') + numberText(n)));
      frag.append(row);
    }
    shown = ledger.length - end;
    if (sentinel) sentinel.before(frag); else body.append(frag);
    if (sentinel && shown >= ledger.length) { observer.disconnect(); sentinel.remove(); sentinel = null; }
  }

  function render() {
    stale = false;
    if (observer) observer.disconnect();
    const ledger = App.store.ledger;
    const panel = node('div', 'panel');
    body = node('div', 'stock-list');
    shown = 0; lastDay = -1; sentinel = null;
    if (!ledger.length) {
      const empty = node('div', 'empty');
      const sym = node('span', 'empty-icon'); sym.append(App.icon('clock'));
      empty.append(sym, node('h3', '', 'No history yet'), node('p', '', 'Changes appear here as you add and adjust stock.'));
      body.append(empty);
    } else {
      addRows(CHUNK);
      if (shown < ledger.length && 'IntersectionObserver' in window) {
        sentinel = node('div', 'list-more');
        sentinel.style.height = '1px';
        body.append(sentinel);
        observer = new IntersectionObserver(hits => { if (hits[0].isIntersecting) { addRows(CHUNK); if (sentinel) { observer.unobserve(sentinel); observer.observe(sentinel); } } }, { rootMargin: '700px 0px' });
        observer.observe(sentinel);
      } else if (shown < ledger.length) addRows(ledger.length);   // very old browser: no lazy loading
    }
    panel.append(body);
    root.replaceChildren(panel);
  }
})();
