/* view-count.js - "Stock count" screen inside More.
 * Walk along the shelf, type what you really have per colour and size, see the difference against the app, then apply.
 *
 * The count lives in memory only (a Map of line id -> shelf quantity) until you apply it or start again.
 * A box left empty means "not counted": that line is NOT changed. Differences are worked out against the stock at the
 * moment you review/apply, so a sale made while you were counting is not overwritten wrongly... it is compared fresh.
 * Applying makes ONE App.store.apply call, reason 'Stock count', one ref (COUNT-...) so History shows it as one group. */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button } = App;
  const R = App.reports;
  const plus = n => (n > 0 ? '+' : n < 0 ? '−' : '') + App.numberText(Math.abs(n));

  App.addIcons('<symbol id="i-count" viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></symbol>');

  const counts = new Map();        // lineId -> {design, colour, size, qty}
  const extraColours = new Map();  // design -> [colour added during this count]
  let root, view = 'home', openDesign = '', query = '', shown = 30;

  App.registerSubView({
    id: 'count', label: 'Stock count', icon: 'count', order: 35,
    title: 'Stock count', description: 'Count the shelf and fix the stock if it is different.',
    mount(el) { root = el; },
    show() { draw(); }
  });

  const lineId = (d, c, s) => App.makeId(d, c, s);
  const countedIn = design => { let n = 0; counts.forEach(c => { if (c.design === design) n++; }); return n; };
  const reset = () => { counts.clear(); extraColours.clear(); view = 'home'; openDesign = ''; query = ''; shown = 30; };

  function draw() {
    if (!root) return;
    if (view === 'design') drawDesign();
    else if (view === 'review') drawReview();
    else drawHome();
  }

  /* ---------- footer shared by home and design: how many counted, Review ---------- */
  function foot() {
    const f = node('div', 'entry-foot rc-foot');
    const sum = node('div', 'rc-foot-sum');
    sum.append(node('strong', '', App.numberText(counts.size)), node('span', '', ` ${App.plural(counts.size, 'line')} counted`));
    const go = button('button primary uxm-target', 'Review counts');
    go.disabled = !counts.size;
    go.addEventListener('click', () => { view = 'review'; draw(); window.scrollTo(0, 0); });
    f.append(sum, go);
    return f;
  }

  /* ---------- home: pick a design ---------- */
  function drawHome() {
    const idx = R.designIndex();
    const panel = node('div', 'panel');
    const tools = node('div', 'stock-tools');
    tools.append(node('p', 'muted-text', 'Pick a design, then type how many you really have for each colour and size. Leave a box empty if you did not count it.'));
    const sf = node('div', 'search-field');
    const si = node('span'); si.append(icon('search'));
    const input = node('input'); input.type = 'search'; input.value = query; input.placeholder = 'Design number'; input.setAttribute('aria-label', 'Find a design to count');
    let timer = 0;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { query = input.value; shown = 30; drawList(); }, 150); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const q = App.normalise(input.value); if (q) { const one = idx.get(q); open(one ? one.design : q); } } });
    sf.append(si, input);
    tools.append(sf);
    const list = node('div', 'stock-list rc-list');
    panel.append(tools, list);
    root.replaceChildren(panel, foot());

    function drawList() {
      const q = query.trim().toLowerCase();
      const all = q ? idx.sorted.filter(g => String(g.design).toLowerCase().includes(q)) : idx.sorted;
      const frag = document.createDocumentFragment();
      if (!idx.sorted.length) frag.append(node('p', 'rp-empty', 'There is no stock yet. Add stock first, then count it here.'));
      all.slice(0, shown).forEach(g => {
        const row = node('button', 'history-row rc-row uxm-target'); row.type = 'button';
        const main = node('span', 'history-main');
        const done = countedIn(g.design);
        main.append(node('strong', '', `Design ${g.design}`),
          node('span', '', `${App.numberText(g.pieces)} in the app · ${done ? done + ' of ' + g.lines.length + ' ' + App.plural(g.lines.length, 'line') + ' counted' : g.lines.length + ' ' + App.plural(g.lines.length, 'line')}`));
        row.append(main, node('span', 'design-edit', done ? 'Continue' : 'Count'));
        row.addEventListener('click', () => open(g.design));
        frag.append(row);
      });
      if (all.length > shown) {
        const more = button('button secondary uxm-target rc-more', `Show more (${all.length - shown} left)`);
        more.addEventListener('click', () => { shown += 60; drawList(); });
        frag.append(more);
      }
      if (q && !idx.has(App.normalise(query))) {
        const nd = button('button secondary uxm-target rc-more', `Count design ${App.normalise(query)} (not in stock yet)`);
        nd.addEventListener('click', () => open(App.normalise(query)));
        if (/^[A-Za-z0-9-]{1,20}$/.test(App.normalise(query))) frag.append(nd);
      }
      if (counts.size) {
        const clear = button('text-button muted uxm-target', 'Start again (clear all counts)');
        clear.addEventListener('click', async () => { if (await App.ui.confirm('Clear the count?', 'Everything you typed so far is thrown away. Stock is not changed.', 'Clear', true)) { reset(); draw(); } });
        frag.append(clear);
      }
      list.replaceChildren(frag);
    }
    drawList();
  }
  function open(design) { openDesign = design; view = 'design'; draw(); window.scrollTo(0, 0); }

  /* ---------- one design: grid of colours x sizes ---------- */
  function drawDesign() {
    const g = R.designIndex().get(openDesign);
    const colours = [];
    const seen = new Set();
    (g ? g.lines : []).forEach(l => { if (!seen.has(l.colour)) { seen.add(l.colour); colours.push(l.colour); } });
    (extraColours.get(openDesign) || []).forEach(c => { if (!seen.has(c)) { seen.add(c); colours.push(c); } });
    counts.forEach(c => { if (c.design === openDesign && !seen.has(c.colour)) { seen.add(c.colour); colours.push(c.colour); } });
    colours.sort((a, b) => a.localeCompare(b));

    const panel = node('div', 'panel');
    const top = node('div', 'more-back');
    const back = button('button secondary uxm-target', 'Designs', 'back');
    back.addEventListener('click', () => { view = 'home'; draw(); });
    top.append(back, node('strong', '', `Design ${openDesign}`));
    panel.append(top);

    const body = node('div', 'rc-body');
    if (!colours.length) body.append(node('p', 'rp-empty', 'No stock for this design yet. Add a colour below to count it.'));
    colours.forEach(colour => body.append(colourCard(colour)));

    // add a colour that the app does not have yet
    const add = node('div', 'rc-add');
    const cin = node('input'); cin.setAttribute('list', 'rc-colours'); cin.placeholder = 'Add a colour to count'; cin.setAttribute('aria-label', 'Add a colour'); cin.autocomplete = 'off';
    const dl = node('datalist'); dl.id = 'rc-colours';
    App.COLOURS.forEach(c => { const o = node('option'); o.value = c; dl.append(o); });
    const addBtn = button('button secondary uxm-target', 'Add colour', 'plus');
    const doAdd = () => {
      const typed = App.normalise(App.fixColour(cin.value));
      if (!typed) return;
      const canon = App.COLOURS.find(c => c.toLowerCase() === typed.toLowerCase()) || typed.replace(/\b\w/g, m => m.toUpperCase());
      const list = extraColours.get(openDesign) || [];
      if (!list.includes(canon)) list.push(canon);
      extraColours.set(openDesign, list);
      draw();
    };
    addBtn.addEventListener('click', doAdd);
    cin.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    add.append(cin, dl, addBtn);
    body.append(add);
    panel.append(body);
    root.replaceChildren(panel, foot());
  }

  function colourCard(colour) {
    const card = node('section', 'rc-colour');
    const head = node('div', 'rc-colour-head');
    const cName = node('strong', '', colour);
    if (App.colourSwatch) cName.prepend(App.colourSwatch(colour, 'sm in'));
    head.append(cName);
    const same = button('text-button uxm-target', 'All match the app');
    head.append(same);
    card.append(head);
    const grid = node('div', 'rc-sizes');
    const cells = [];
    App.SIZES.forEach(size => {
      const id = lineId(openDesign, colour, size);
      const line = App.store.items[id];
      const have = line ? line.qty : 0;
      const cell = node('label', 'rc-cell');
      const sl = node('span', 'rc-size', size);
      const inp = node('input'); inp.type = 'text'; inp.inputMode = 'numeric'; inp.autocomplete = 'off'; inp.maxLength = 6;
      inp.setAttribute('aria-label', `Design ${openDesign}, ${colour}, size ${size}: how many on the shelf`);
      const cap = node('span', 'rc-cap');
      const paint = () => {
        const c = counts.get(id);
        inp.value = c ? String(c.qty) : '';
        cell.classList.toggle('counted', Boolean(c));
        cell.classList.toggle('diff', Boolean(c) && c.qty !== have);
        cap.textContent = c ? (c.qty === have ? 'same' : plus(c.qty - have)) : `app ${App.numberText(have)}`;
      };
      inp.addEventListener('input', () => {
        const t = inp.value.replace(/[^\d]/g, '');
        if (t !== inp.value) inp.value = t;
        if (t === '') counts.delete(id); else counts.set(id, { design: openDesign, colour, size, qty: Math.min(parseInt(t, 10), 999999) });
        cell.classList.toggle('counted', t !== '');
        const c = counts.get(id);
        cell.classList.toggle('diff', Boolean(c) && c.qty !== have);
        cap.textContent = c ? (c.qty === have ? 'same' : plus(c.qty - have)) : `app ${App.numberText(have)}`;
        updateFoot();
      });
      inp.addEventListener('focus', () => inp.select());
      cell.append(sl, inp, cap);
      grid.append(cell);
      cells.push(paint);
      paint();
    });
    same.addEventListener('click', () => {
      App.SIZES.forEach(size => {
        const id = lineId(openDesign, colour, size), line = App.store.items[id];
        counts.set(id, { design: openDesign, colour, size, qty: line ? line.qty : 0 });
      });
      cells.forEach(p => p()); updateFoot();
    });
    card.append(grid);
    return card;
  }
  function updateFoot() {
    const f = root.querySelector('.rc-foot');
    if (!f) return;
    f.querySelector('strong').textContent = App.numberText(counts.size);
    f.querySelector('span').textContent = ` ${App.plural(counts.size, 'line')} counted`;
    f.querySelector('button').disabled = !counts.size;
  }

  /* ---------- review and apply ---------- */
  function drawReview() {
    const diffs = R.differences(counts);
    const panel = node('div', 'panel');
    const top = node('div', 'more-back');
    const back = button('button secondary uxm-target', 'Keep counting', 'back');
    back.addEventListener('click', () => { view = openDesign ? 'design' : 'home'; draw(); });
    top.append(back, node('strong', '', 'Check the differences'));
    panel.append(top);
    const body = node('div', 'rc-body');

    const matched = counts.size - diffs.length;
    const net = diffs.reduce((s, d) => s + d.change, 0);
    body.append(node('p', 'rc-summary', diffs.length
      ? `${diffs.length} ${App.plural(diffs.length, 'line')} different (net ${plus(net)} ${App.plural(Math.abs(net), 'piece')}). ${matched} ${App.plural(matched, 'line')} matched. Lines you left empty are not changed.`
      : `Everything you counted matches the app (${counts.size} ${App.plural(counts.size, 'line')}). Nothing to change.`));

    const list = node('div', 'rc-diffs');
    let lastDesign = null;
    diffs.slice(0, 400).forEach(d => {
      if (d.design !== lastDesign) { lastDesign = d.design; list.append(node('h3', 'rc-diff-head', `Design ${d.design}`)); }
      const row = node('div', 'rc-diff');
      row.append(node('span', 'rc-diff-name', `${d.colour} · size ${d.size}`),
        node('span', 'rc-diff-nums', `app ${App.numberText(d.have)} → shelf ${App.numberText(d.counted)}`),
        node('strong', 'rc-diff-ch ' + (d.change > 0 ? 'up' : 'down'), plus(d.change)));
      list.append(row);
    });
    if (diffs.length > 400) list.append(node('p', 'muted-text', `and ${diffs.length - 400} more lines. All ${diffs.length} will be applied.`));
    body.append(list);

    const actions = node('div', 'rc-actions');
    if (diffs.length) {
      const ok = button('button primary uxm-target', `Apply ${diffs.length} ${App.plural(diffs.length, 'correction')}`, 'check');
      ok.addEventListener('click', async () => {
        const res = await App.ui.confirm('Change the stock?', `Stock will be changed to match your count for ${diffs.length} ${App.plural(diffs.length, 'line')}. This is saved in History as "Stock count".`, 'Apply');
        if (!res) return;
        const r = R.applyCount(counts);          // worked out again against the stock right now
        if (!r.ok) { App.ui.notify(r.error || 'Could not change the stock.', 'error'); return; }
        App.ui.notify(`Stock corrected on ${r.applied} ${App.plural(r.applied, 'line')}. See History.`);
        reset(); draw();
      });
      actions.append(ok);
    } else {
      const done = button('button primary uxm-target', 'Done');
      done.addEventListener('click', () => { reset(); draw(); });
      actions.append(done);
    }
    body.append(actions);
    panel.append(body);
    root.replaceChildren(panel);
  }
})();
