/* view-stock.js - "Stock list" screen: search, sort, low-stock filter, size editor (draft + confirm). Backup/restore live in Settings. */
(() => {
  'use strict';
  const App = window.App;
  const { $, node, icon, button, normalise, plural, numberText, replay, makeId, SIZES } = App;
  const store = App.store;

  const state = { sort: 'az', lowOnly: false };
  let closeEditor = null;
  let root;

  /* Speed notes: groups are built once per stock change (not per keystroke), sorted lists are cached, only CHUNK
   * groups are drawn at a time (more as you scroll), cells use ONE click handler on the list, search waits 150 ms. */
  const CHUNK = 30;
  const collator = new Intl.Collator(undefined, { numeric: true });
  let version = 0, built = -1, allGroups = [], sortedCache = null, sortedKey = '';
  let shown = [], drawn = 0, sentinel = null, observer = null, renderedVersion = -1, searchTimer = 0;

  const SORTS = [['az', 'A–Z'], ['most', 'Most'], ['least', 'Lowest']];

  App.registerView({
    id: 'stock', label: 'Stock list', icon: 'grid', order: 20,
    title: 'Stock list', description: 'Find designs and update quantities.',
    mount(el) {
      root = el;
      el.innerHTML = `
        <div class="panel stock">
          <div class="panel-head stock-head">
            <span class="panel-icon"><svg class="icon" aria-hidden="true"><use href="#i-grid"/></svg></span>
            <div><h2>Current stock</h2><p>Select a size to adjust its quantity.</p></div>
          </div>
          <div class="stock-tools">
            <label class="search-field">
              <svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>
              <input id="search" type="search" autocomplete="off" aria-label="Search by design or colour" placeholder="Search design or colour">
              <button type="button" id="search-clear" class="search-clear" aria-label="Clear search" hidden><svg class="icon" aria-hidden="true"><use href="#i-x"/></svg></button>
            </label>
            <div class="tool-rows" id="filters"></div>
          </div>
          <div id="list" class="stock-list"></div>
        </div>`;
      $('search').addEventListener('input', () => { $('search-clear').hidden = !$('search').value; clearTimeout(searchTimer); searchTimer = setTimeout(() => render(), 150); });
      $('search-clear').addEventListener('click', () => { $('search').value = ''; $('search-clear').hidden = true; render(); $('search').focus(); });
      $('list').addEventListener('click', onListClick);
      buildFilters();
    },
    show() { if (renderedVersion !== version || !$('list').firstChild) render(); }
  });

  App.on('filter-low', () => { state.lowOnly = true; if (root) { buildFilters(); render(); } });
  App.on('changed', d => {
    version++;
    if (d && d.rebuilt && root && !root.hidden) render();
  });

  const tick = () => { const i = icon('check'); i.classList.add('ck'); return i; };

  /* Colour name -> swatch colour (same list as App.COLOURS). A name that is not on the list gets a rainbow "unknown" swatch. */
  const HEX = {
    'white': '#ffffff', 'off white': '#f6f1e7', 'cream': '#f3e5c0', 'beige': '#d9c3a0', 'khaki': '#b8a676', 'yellow': '#f6d32d',
    'lemon yellow': '#f4ee6c', 'mustard': '#d0a227', 'gold': '#d4af37', 'orange': '#f08a24', 'peach': '#f6b99a', 'coral': '#f2726b',
    'rust': '#b5532b', 'red': '#d7263d', 'maroon': '#7a1f2b', 'wine': '#6b1d3a', 'pink': '#f29bb8', 'baby pink': '#f8c8d6',
    'light pink': '#f6b5c9', 'hot pink': '#e8479a', 'magenta': '#c22f9b', 'purple': '#7b3fb0', 'lavender': '#b9a7e3', 'blue': '#2f6fd6',
    'navy blue': '#1f2b5c', 'royal blue': '#2a4fc2', 'sky blue': '#77bdf0', 'light blue': '#a9d2f2', 'dark blue': '#1b3576',
    'light denim': '#8fa9c9', 'dark denim': '#3b4f70', 'denim blue': '#5a78a3', 'teal': '#1f8a8a', 'turquoise': '#36c2c2', 'green': '#2f9e4f',
    'light green': '#9bd88f', 'dark green': '#1f5b35', 'bottle green': '#0f4d36', 'olive green': '#6f7a33', 'mint': '#a8e6cf',
    'grey': '#8f8f99', 'light grey': '#c9c9d1', 'dark grey': '#4b4b55', 'silver': '#c0c3cc', 'brown': '#7a4e2d', 'black': '#1c1c1f'
  };
  App.colourHex = name => {
    const n = normalise(name).toLowerCase();
    if (HEX[n]) return HEX[n];
    const w = n.split(' ');
    for (let i = 1; i < w.length; i++) { const tail = w.slice(i).join(' '); if (HEX[tail]) return HEX[tail]; }
    return null;
  };
  /** Swatch look for a colour name: { checks: bool, c1, c2 } for "... Checks" names (one or two base colours, "Red & Black Checks"),
   * or { checks: false, hex } / { unknown: true } otherwise. One place for every screen. */
  App.colourSwatchStyle = name => {
    const n = normalise(App.fixColour ? App.fixColour(name) : name);
    const m = /^(.*?)\s*checks$/i.exec(n);
    if (m) {
      const parts = m[1].split(/\s*(?:&|and)\s*/i).map(p => App.colourHex(p)).filter(Boolean);
      const c1 = parts[0] || '#9a9aa6';
      return { checks: true, c1, c2: parts[1] || c1 };
    }
    const hex = App.colourHex(n);
    return hex ? { hex } : { unknown: true };
  };
  const luma = h => { const v = parseInt(h.slice(1), 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255; };
  /** The swatch element (a flat colour, a check pattern, or the rainbow "unknown"). cls e.g. 'sm' for the small chip size. */
  App.colourSwatch = (name, cls = '') => {
    const s = node('span', 'swatch' + (cls ? ' ' + cls : ''));
    const st = App.colourSwatchStyle(name);
    if (st.checks) {
      s.classList.add('checks');
      /* stripes use the first colour (or a soft grey if it is almost white, so white checks stay visible); the squares between use the second */
      s.style.setProperty('--c1', luma(st.c1) > 0.8 ? '#a9a6b8' : st.c1);
      s.style.setProperty('--c2', luma(st.c2) > 0.8 ? 'var(--c1)' : st.c2);   // a white second colour is the cloth, so both stripe layers use the first colour
      s.style.setProperty('--ct', st.c2);                                      // the tint underneath comes from the second colour
    } else if (st.hex) s.style.setProperty('--sw', st.hex);
    else s.classList.add('unknown');
    s.setAttribute('aria-hidden', 'true');
    return s;
  };

  /* Two clearly different controls: SORT = one-of-three segmented radio group, FILTER = on/off switch chip. Built once, then only synced. */
  function buildFilters() {
    const bar = $('filters');
    if (!bar.firstChild) {
      /* sort row */
      const sortRow = node('div', 'tool-row');
      sortRow.append(node('span', 'tool-label', 'Sort by'));
      const seg = node('div', 'sort-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Sort by');
      SORTS.forEach(([key, label]) => {
        const b = button('sort-opt uxm-target', label); b.dataset.key = key; b.setAttribute('role', 'radio');
        b.addEventListener('click', () => { state.sort = key; syncFilters(); render(); });
        b.addEventListener('keydown', e => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          e.preventDefault();
          const i = SORTS.findIndex(s => s[0] === state.sort) + (e.key === 'ArrowRight' ? 1 : -1);
          state.sort = SORTS[(i + SORTS.length) % SORTS.length][0]; syncFilters(); render();
          seg.querySelector('[aria-checked="true"]').focus();
        });
        seg.append(b);
      });
      sortRow.append(seg);
      /* filter row */
      const filterRow = node('div', 'tool-row');
      filterRow.append(node('span', 'tool-label', 'Filter'));
      const low = button('low-switch uxm-target', '');
      low.id = 'low-switch';
      low.append(icon('alert'), node('span', 'low-text', 'Only low stock'), node('span', 'low-badge', '0'), node('span', 'low-track'));
      low.addEventListener('click', () => { state.lowOnly = !state.lowOnly; syncFilters(); render(); });
      filterRow.append(low);
      bar.append(sortRow, filterRow);
    }
    syncFilters();
  }
  function syncFilters() {
    const idx = Math.max(0, SORTS.findIndex(s => s[0] === state.sort));
    const seg = $('filters').querySelector('.sort-seg');
    seg.style.setProperty('--i', idx);
    seg.querySelectorAll('.sort-opt').forEach(b => { const on = b.dataset.key === state.sort; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    const low = $('low-switch');
    low.setAttribute('aria-pressed', String(state.lowOnly));
    updateLowBadge();
  }
  function updateLowBadge() {
    const low = $('low-switch');
    if (!low) return;
    buildGroups();
    const n = allGroups.reduce((s, g) => s + (g.low ? 1 : 0), 0);
    low.querySelector('.low-badge').textContent = String(n);
    low.setAttribute('aria-label', `Show only low stock, ${n} ${plural(n, 'group')} low, ${state.lowOnly ? 'on' : 'off'}`);
  }

  /** One pass over the stock: a "group" is design + colour. Rebuilt only after stock changed. */
  function buildGroups() {
    if (built === version) return;
    const map = new Map();
    for (const id in store.items) {
      const item = store.items[id];
      const key = item.design + '\u0001' + item.colour;
      let g = map.get(key);
      if (!g) { g = { design: item.design, colour: item.colour, hay: (item.design + ' ' + item.colour).toLowerCase(), sizes: new Map(), total: 0, low: false }; map.set(key, g); }
      g.sizes.set(item.size, id);
      g.total += item.qty;
      if (item.qty <= App.LOW) g.low = true;
    }
    allGroups = [...map.values()];
    sortedCache = {}; sortedKey = '';
    built = version;
  }
  function sortedGroups() {
    buildGroups();
    if (!sortedCache[state.sort]) {
      const byName = (a, b) => collator.compare(a.design, b.design) || collator.compare(a.colour, b.colour);
      const list = allGroups.slice();
      list.sort(state.sort === 'most' ? (a, b) => b.total - a.total || byName(a, b)
        : state.sort === 'least' ? (a, b) => a.total - b.total || byName(a, b) : byName);
      sortedCache[state.sort] = list;
    }
    return sortedCache[state.sort];
  }

  /** keepCount: after an edit, redraw the same number of groups instead of starting again from the top. */
  function render(keepCount) {
    const want = keepCount ? Math.max(CHUNK, drawn) : CHUNK;
    closeEditor = null;
    clearTimeout(searchTimer);
    if (observer) observer.disconnect();
    sentinel = null;
    const list = $('list');
    const query = normalise($('search').value).toLowerCase();
    const sorted = sortedGroups();
    shown = (query || state.lowOnly) ? sorted.filter(g => (!query || g.hay.includes(query)) && (!state.lowOnly || g.low)) : sorted;
    renderedVersion = version;

    list.replaceChildren();
    if (!shown.length) {
      const empty = node('div', 'empty');
      const symbol = node('span', 'empty-icon');
      const filtered = query || state.lowOnly;
      symbol.append(icon(filtered ? 'search' : 'box'));
      empty.append(symbol, node('h3', '', filtered ? 'No matching stock' : 'No stock yet'));
      empty.append(node('p', '', filtered ? 'Try another search, or clear the filters.' : 'Add your first batch of shirts to get started.'));
      const action = button('button secondary uxm-target', filtered ? 'Clear filters' : 'Add stock', filtered ? 'x' : 'plus');
      action.addEventListener('click', () => {
        if (filtered) { $('search').value = ''; $('search-clear').hidden = true; state.lowOnly = false; syncFilters(); render(); $('search').focus(); }
        else { App.ui.show('add'); $('design').focus(); }
      });
      empty.append(action);
      list.append(empty);
      drawn = 0;
      return;
    }
    updateLowBadge();
    if (state.lowOnly) {
      const meta = node('p', 'stock-meta filter-on');
      const clear = button('text-button uxm-target', 'Clear');
      clear.addEventListener('click', () => { state.lowOnly = false; syncFilters(); render(); });
      meta.append(node('span', '', `Showing only low stock (${shown.length}) · ${App.LOW} or fewer pieces`), clear);
      list.append(meta);
    } else list.append(node('p', 'stock-meta', `${shown.length} design/colour ${plural(shown.length, 'group')} · Low stock: ${App.LOW} or fewer pieces`));
    drawn = 0;
    drawMore(want);
  }

  function drawMore(count) {
    const list = $('list');
    const end = Math.min(shown.length, drawn + count);
    const frag = document.createDocumentFragment();
    for (let i = drawn; i < end; i++) frag.append(renderGroup(shown[i], i));
    drawn = end;
    if (sentinel) sentinel.before(frag); else list.append(frag);
    if (drawn >= shown.length) {
      if (sentinel) { observer.disconnect(); sentinel.remove(); sentinel = null; }
    } else if (!sentinel) {
      if ('IntersectionObserver' in window) {
        sentinel = node('div', 'list-more');
        sentinel.style.height = '1px';
        list.append(sentinel);
        if (!observer) observer = new IntersectionObserver(hits => {
          if (hits[0].isIntersecting && sentinel) { drawMore(CHUNK); if (sentinel) { observer.unobserve(sentinel); observer.observe(sentinel); } }
        }, { rootMargin: '900px 0px' });
        observer.observe(sentinel);
      } else drawMore(shown.length);                    // very old browser: draw everything
    }
  }

  function renderGroup(group, index) {
    const { design, colour } = group;
    const card = node('article', 'group');
    const head = node('div', 'group-head');
    const emblem = App.colourSwatch(colour);
    const name = node('div', 'group-name');
    const sub = node('span', 'group-sub'); sub.append(node('span', 'group-colour', colour));
    name.append(node('strong', '', 'Design ' + design), sub);
    const totalBox = node('span', 'group-total');
    const total = node('strong', '', numberText(group.total));
    totalBox.append(total, node('span', '', 'pcs'));
    const addBtn = button('group-add uxm-target', 'Add', 'plus');
    addBtn.setAttribute('aria-label', `Add stock to design ${design}, ${colour}`);
    addBtn.addEventListener('click', () => App.addStockFor(design, colour));
    head.append(emblem, name, totalBox, addBtn);
    const cells = node('div', 'cells');
    const extra = [];
    for (const s of group.sizes.keys()) if (!SIZES.includes(s)) extra.push(s);
    const slot = node('div'); slot.id = 'stock-editor-' + index;
    card.append(head, cells, slot);
    card._g = { group, total, slot, sub };
    const sizeList = extra.length ? SIZES.concat(extra) : SIZES;

    for (const size of sizeList) {
      const id = group.sizes.get(size) || makeId(design, colour, size);
      const cell = button('cell', '');
      cell.append(node('span', 'size', size), node('span', 'count'));
      cell.setAttribute('aria-expanded', 'false');
      cell.setAttribute('aria-controls', slot.id);
      cell._id = id; cell._size = size;
      syncCell(cell, group, false);
      cells.append(cell);
    }
    syncTags(card);
    return card;
  }

  /** "Low" / "Out" tags next to the colour: Low = a stocked size at LOW or fewer (not zero), Out = a stocked size at zero. */
  function syncTags(card) {
    const { group, sub } = card._g;
    let low = false, out = false;
    const ids = new Set(group.sizes.values());
    card.querySelectorAll('.cell').forEach(c => ids.add(c._id));
    ids.forEach(id => {
      const it = store.items[id];
      if (!it) return;
      if (it.qty === 0) out = true; else if (it.qty <= App.LOW) low = true;
    });
    sub.querySelectorAll('.tag').forEach(t => t.remove());
    if (low) sub.append(node('span', 'tag', 'Low'));
    if (out) sub.append(node('span', 'tag out', 'Out'));
  }
  const short = n => (n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1).replace('.0', '') + 'k' : String(n));

  function syncCell(cell, group, animate) {
    const cur = store.items[cell._id];
    const qty = cur ? cur.qty : 0;
    const low = Boolean(cur && qty <= App.LOW);
    const count = cell.lastChild;
    cell.classList.toggle('low', Boolean(cur && qty > 0 && qty <= App.LOW));
    cell.classList.toggle('out', Boolean(cur && qty === 0));
    cell.classList.toggle('missing', !cur);
    cell.setAttribute('aria-label', `Design ${group.design}, ${group.colour}, size ${cell._size}, ${qty} ${plural(qty, 'piece')}${low ? ', low stock' : ''}`);
    count.textContent = cur ? short(qty) : '–';
    if (animate) replay(count, 'uxm-frequent');
  }

  /** One handler for every size cell in the list (instead of one per cell). */
  function onListClick(ev) {
    const cell = ev.target.closest && ev.target.closest('.cell');
    if (!cell || !cell._id) return;
    const card = cell.closest('.group');
    const { group, total, slot } = card._g;
    const { _id: id, _size: size } = cell;
    const wasOpen = cell.getAttribute('aria-expanded') === 'true';
    if (closeEditor) closeEditor();
    if (wasOpen) return;
    cell.setAttribute('aria-expanded', 'true');
    closeEditor = () => { cell.setAttribute('aria-expanded', 'false'); slot.replaceChildren(); closeEditor = null; };
    const onSaved = change => { group.total += change; total.textContent = numberText(group.total); syncCell(cell, group, true); syncTags(card); };
    const editor = buildEditor({ id, design: group.design, colour: group.colour, size, cell, onSaved, afterRemove: () => render(true) });
    slot.append(editor);
    if (ev.detail === 0) editor.querySelector('input').focus();
    else editor.scrollIntoView({ block: 'nearest' });
  }


  function buildEditor({ id, design, colour, size, cell, onSaved, afterRemove }) {
    const editor = node('div', 'editor editor-enter');
    const input = node('input');
    input.type = 'number'; input.inputMode = 'numeric'; input.min = '0'; input.step = '1';
    input.setAttribute('aria-label', 'Quantity for size ' + size);
    const minus = button('icon-button uxm-hit-area', '', 'minus');
    const plus = button('icon-button uxm-hit-area', '', 'plus');
    minus.setAttribute('aria-label', 'Decrease quantity');
    plus.setAttribute('aria-label', 'Increase quantity');
    const hist = button('button secondary uxm-target', 'History', 'clock');
    const remove = button('button secondary danger uxm-target', 'Remove size');
    const cancel = button('button secondary uxm-target', 'Cancel');
    const save = button('button primary uxm-target', 'Save');
    const cur = () => (store.items[id] ? store.items[id].qty : 0);
    /* The -, + buttons and typing only change this DRAFT. Nothing is saved until Save is tapped and the change is confirmed. */
    let draft = cur();
    const draftValue = () => (input.value.trim() === '' ? NaN : Number(input.value));
    const valid = q => Number.isSafeInteger(q) && q >= 0;
    const refreshButtons = () => {
      const q = draftValue();
      minus.setAttribute('aria-disabled', String(!(valid(q) && q > 0)));
      save.disabled = !(valid(q) && q !== cur());
      remove.hidden = !store.items[id];
    };
    const showDraft = () => { input.value = String(draft); refreshButtons(); };
    const sync = () => { draft = cur(); showDraft(); };
    async function askSave() {
      const q = draftValue(), prev = cur();
      if (!valid(q)) { App.ui.notify('Enter a whole quantity of zero or more.', 'error'); return; }
      if (q === prev) return;
      const diff = q - prev;
      const ok = await App.ui.confirm('Change quantity?',
        `Design ${design} · ${colour} · size ${size}: ${numberText(prev)} → ${numberText(q)} (${diff > 0 ? '+' : '−'}${numberText(Math.abs(diff))} ${plural(Math.abs(diff), 'piece')})`,
        'Yes, change');
      if (!ok) return;
      const now = cur();
      const res = store.apply([{ design, colour, size, change: q - now }], 'Corrected by hand');
      if (!res.ok) { App.ui.notify(res.error, 'error'); sync(); return; }
      onSaved(q - now);
      App.ui.announce(`Size ${size} updated to ${q} ${plural(q, 'piece')}.`);
      App.ui.notify(`Size ${size} changed to ${numberText(q)} ${plural(q, 'piece')}.`);
      sync();
    }
    minus.addEventListener('click', () => { const q = draftValue(); draft = valid(q) ? Math.max(0, q - 1) : 0; showDraft(); });
    plus.addEventListener('click', () => { const q = draftValue(); draft = valid(q) ? q + 1 : cur() + 1; showDraft(); });
    input.addEventListener('input', refreshButtons);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); askSave(); } });
    save.addEventListener('click', askSave);
    cancel.addEventListener('click', () => { cell.focus(); if (closeEditor) closeEditor(); });
    editor.addEventListener('keydown', e => { if (e.key === 'Escape') { cell.focus(); if (closeEditor) closeEditor(); } });

    hist.addEventListener('click', () => {
      const rows = store.history(id);
      App.ui.dialog({
        title: `Size ${size} history`, text: `Design ${design} / ${colour}. Newest first.`,
        content: () => historyList(rows),
        actions: [{ label: 'Close', value: 'cancel' }]
      });
    });
    remove.addEventListener('click', async () => {
      const had = cur();
      const sure = await App.ui.confirm('Remove this size?', `Design ${design} · ${colour} · size ${size} has ${numberText(had)} ${plural(had, 'piece')}. It will be taken off the list (you can undo right after).`, 'Yes, remove', true);
      if (!sure) return;
      const res = store.apply([{ design, colour, size, kind: 'remove' }], 'Size removed');
      if (!res.ok) { App.ui.notify(res.error, 'error'); return; }
      afterRemove();
      App.ui.notify(`Removed size ${size} from ${design} / ${colour}.`, 'success', {
        actionLabel: 'Undo', duration: 6000,
        onAction: () => {
          const back = store.apply([{ design, colour, size, change: had }], 'Undo remove');
          if (back.ok) { render(true); App.ui.notify('Size put back.'); }
        }
      });
    });
    sync();
    editor.append(node('span', 'editor-title', 'Size ' + size), minus, input, plus, cancel, save, hist, remove);
    return editor;
  }

  /** Shared with the History screen: draws ledger rows. */
  App.historyList = historyList;
  function historyList(rows) {
    const wrap = node('div', 'history-list');
    if (!rows.length) wrap.append(node('p', 'muted-text', 'No history yet.'));
    rows.forEach(e => {
      const row = node('div', 'history-row');
      const left = node('div', 'history-main');
      left.append(node('strong', '', e.reason || 'Change'), node('span', '', App.prettyDateTime(new Date(e.time))));
      const n = Number(e.change);
      const amount = node('span', 'history-change ' + (n < 0 ? 'neg' : 'pos'), e.kind === 'remove' ? 'removed' : (n > 0 ? '+' : '') + numberText(n));
      row.append(left, amount);
      wrap.append(row);
    });
    return wrap;
  }
})();