/* view-add.js - "Add stock" screen: design + colour + sizes + quantity. */
(() => {
  'use strict';
  const App = window.App;
  const { $, node, icon, button, normalise, plural, numberText, updateNumber, SIZES, COLOURS } = App;

  const PRESETS = [['1–5', ['1', '2', '3', '4', '5']], ['6–10', ['6', '8', '10']], ['12–16', ['12', '14', '16']]];
  const QUICK_QTY = [2, 5, 6, 10, 12];

  /** Open Add stock with a design and colour already filled in, and the cursor on the size chips (used by "+ Add" in the Stock list). */
  App.addStockFor = (design, colour) => {
    App.ui.show('add');
    $('design').value = design; $('colour').value = colour;
    ['design', 'colour'].forEach(id => $(id).dispatchEvent(new Event('input')));
    ['dsug', 'sug'].forEach(id => { if ($(id)) $(id).hidden = true; });
    const chip = $('chips').querySelector('input, button');
    if (chip) chip.focus({ preventScroll: false });
  };

  App.registerView({
    id: 'add', label: 'Add stock', icon: 'plus', order: 10,
    title: 'Add stock', description: 'Add shirts across multiple sizes.',
    mount(root) {
      root.innerHTML = `
        <form id="add-form" class="panel entry" novalidate>
          <div class="entry-body">
            <div class="pair">
              <div class="field">
                <label for="design">Design number</label>
                <input id="design" placeholder="e.g. 1042" inputmode="numeric" autocomplete="off" enterkeyhint="next" aria-describedby="design-error" required>
                <small class="error" id="design-error" hidden></small>
              </div>
              <div class="field">
                <label for="colour">Colour</label>
                <input id="colour" placeholder="e.g. Navy Blue" autocomplete="off" autocapitalize="words" enterkeyhint="next" aria-describedby="colour-error" required>
                <small class="error" id="colour-error" hidden></small>
              </div>
            </div>
            <div class="suggestions design-sug" id="dsug" role="listbox" aria-label="Design number suggestions" hidden></div>
            <div class="suggestions design-sug" id="sug" aria-label="Colour suggestions" hidden></div>
            <fieldset aria-describedby="sizes-error">
              <legend class="visually-hidden">Sizes</legend>
              <div class="size-head">
                <span class="label" aria-hidden="true">Sizes</span>
                <div class="size-actions">
                  <button type="button" class="text-button uxm-target" id="selAll">Select all</button>
                  <button type="button" class="text-button muted uxm-target" id="selNone">Clear</button>
                </div>
              </div>
              <div class="chips" id="chips"></div>
              <div class="preset-row" id="presets" aria-label="Size groups"></div>
              <small class="error" id="sizes-error" hidden></small>
            </fieldset>
            <div class="field">
              <label for="qty">Quantity per size</label>
              <input id="qty" type="number" inputmode="numeric" min="1" step="1" placeholder="e.g. 6" enterkeyhint="done" aria-describedby="qty-error" required>
              <div class="quick-qty" id="quick" aria-label="Quick quantities"></div>
              <small class="error" id="qty-error" hidden></small>
            </div>
            <p class="add-info" id="add-info" role="status" aria-live="polite" hidden></p>
          </div>
          <footer class="entry-foot">
            <dl class="batch-summary">
              <dt><span id="batch-count">0 sizes selected</span></dt>
              <dd><strong id="batch-total">0</strong><span>pieces</span></dd>
            </dl>
            <button type="submit" id="add" class="button primary uxm-target"></button>
          </footer>
        </form>`;
      $('add').append(icon('plus'), 'Add to stock');

      const sizeInputs = SIZES.map(size => {
        const chip = node('div', 'chip');
        const input = node('input');
        input.type = 'checkbox'; input.name = 'sizes'; input.value = size; input.id = 'size-' + size;
        const label = node('label', '', size);
        label.htmlFor = input.id;
        label.append(icon('check'));
        chip.append(input, label);
        $('chips').append(chip);
        return input;
      });
      const selected = () => sizeInputs.filter(i => i.checked).map(i => i.value);

      const setError = (field, message = '') => {
        const e = $(field + '-error');
        e.textContent = message; e.hidden = !message;
        const input = $(field);
        if (input) { if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
      };
      const updateBatch = () => {
        const count = selected().length;
        const qty = Number($('qty').value);
        const ok = Number.isSafeInteger(qty) && qty > 0;
        $('batch-count').textContent = `${count} ${plural(count, 'size')} selected`;
        updateNumber($('batch-total'), ok && Number.isSafeInteger(count * qty) ? count * qty : 0, true);
      };
      const setSizes = list => {
        sizeInputs.forEach(i => { i.checked = list.includes(i.value); });
        if (selected().length) setError('sizes');
        updateBatch();
      };

      PRESETS.forEach(([label, list]) => {
        const b = button('suggestion uxm-target', label);
        b.addEventListener('click', () => setSizes(list));
        $('presets').append(b);
      });
      QUICK_QTY.forEach(n => {
        const b = button('suggestion uxm-target', String(n));
        b.addEventListener('click', () => { $('qty').value = n; setError('qty'); updateBatch(); });
        $('quick').append(b);
      });

      /* colours */
      const canonicalColour = value => {
        const name = normalise(App.fixColour(value));
        const names = [...Object.values(App.store.items).map(i => i.colour), ...COLOURS];
        return names.find(c => c.toLowerCase() === name.toLowerCase())
          || name.replace(/(^|[\s-])([a-z])/g, (_, p, l) => p + l.toUpperCase());
      };
      /* Design numbers: one sorted list, rebuilt only when stock or Designs changed (never per keystroke).
       * Each entry: { n: number text, colours: Map(lowercase -> name), pieces }. */
      const collator = new Intl.Collator(undefined, { numeric: true });
      let designIdx = [], designMap = new Map(), idxDirty = true;
      const rebuildIdx = () => {
        const m = new Map();
        const get = n => { let e = m.get(n); if (!e) { e = { n, colours: new Map(), pieces: 0 }; m.set(n, e); } return e; };
        const items = App.store.items;
        for (const id in items) {
          const it = items[id], e = get(String(it.design));
          if (it.colour) e.colours.set(it.colour.toLowerCase(), it.colour);
          e.pieces += Number(it.qty) || 0;
        }
        if (App.designs && App.designs.list) App.designs.list().forEach(r => {
          const n = App.designNo(r); if (!n) return;
          const e = get(n), c = App.designColour(r);
          if (c) e.colours.set(c.toLowerCase(), c);
        });
        designIdx = [...m.values()].sort((a, b) => collator.compare(a.n, b.n));
        designMap = m; idxDirty = false;
      };
      const ensureIdx = () => { if (idxDirty) rebuildIdx(); };
      App.on('changed', () => { idxDirty = true; });
      App.on('extras-changed', () => { idxDirty = true; });

      const clearDsug = () => { $('dsug').replaceChildren(); $('dsug').hidden = true; };
      const suggestDesign = () => {
        clearDsug();
        const q = normalise($('design').value);
        if (!q) return;
        ensureIdx();
        const out = [];
        for (let i = 0; i < designIdx.length && out.length < 8; i++) {
          const e = designIdx[i];
          if (e.n !== q && e.n.startsWith(q)) out.push(e);
        }
        out.forEach(e => {
          const b = button('suggestion two-line uxm-target', '');
          b.setAttribute('role', 'option'); b.setAttribute('aria-selected', 'false');
          const bits = [];
          if (e.colours.size) bits.push(`${e.colours.size} ${plural(e.colours.size, 'colour')}`);
          if (e.pieces) bits.push(`${numberText(e.pieces)} pcs`);
          b.append(node('span', '', e.n));
          if (bits.length) b.append(node('small', '', bits.join(' · ')));
          b.setAttribute('aria-label', `Design ${e.n}${bits.length ? ', ' + bits.join(', ') : ''}`);
          b.addEventListener('click', () => { $('design').value = e.n; setError('design'); clearDsug(); $('colour').focus(); suggest(); showInfo(); });
          $('dsug').append(b);
        });
        $('dsug').hidden = !out.length;
        if (out.length) App.ui.announce(`${out.length} design ${plural(out.length, 'suggestion')}`);
      };

      /* Known-design line: shows the saved prices when design + colour match a Designs record */
      const showInfo = () => {
        const info = $('add-info');
        const d = normalise($('design').value), c = normalise($('colour').value);
        let text = '';
        if (d && c && App.designRecord) {
          const r = App.designRecord(d, App.canonColour ? App.canonColour(c) : c);
          if (r) {
            const has = v => v !== null && v !== undefined && v !== '';
            const parts = [];
            if (has(r.price)) parts.push('Selling price ' + App.money(r.price));
            if (has(r.cost)) parts.push('cost ' + App.money(r.cost));
            text = parts.length ? parts.join(' · ') : 'Known design';
          }
        }
        info.textContent = text; info.hidden = !text;
      };

      const clearSug = () => { $('sug').replaceChildren(); $('sug').hidden = true; };
      const suggest = () => {
        clearSug();
        const q = normalise(App.fixColour($('colour').value)).toLowerCase();
        ensureIdx();
        const entry = designMap.get(normalise($('design').value));
        const own = entry ? [...entry.colours.values()].sort((a, b) => a.localeCompare(b)) : [];
        if (!q && !own.length) return;
        const names = new Map();
        [...Object.values(App.store.items).map(i => i.colour), ...COLOURS].forEach(c => { if (!names.has(c.toLowerCase())) names.set(c.toLowerCase(), c); });
        const first = [], starts = [], words = [];
        own.forEach(c => { const k = c.toLowerCase(); if (k !== q && (!q || k.startsWith(q) || k.split(/[\s-]+/).some(w => w.startsWith(q)))) first.push(c); });
        if (q) names.forEach((c, k) => {
          if (k === q || first.some(f => f.toLowerCase() === k)) return;
          if (k.startsWith(q)) starts.push(c);
          else if (k.split(/[\s-]+/).some(w => w.startsWith(q))) words.push(c);
        });
        /* plain colours before their "Checks" variant inside each group; typing "che..." lists every checks colour */
        const isChecks = c => /\bchecks$/i.test(c);
        const plainFirst = list => list.filter(c => !isChecks(c)).concat(list.filter(isChecks));
        const cap = /^che/.test(q) ? 24 : 10;
        first.concat(plainFirst(starts), plainFirst(words)).slice(0, cap).forEach(c => {
          const b = button('suggestion uxm-target', c);
          if (App.colourSwatch) b.prepend(App.colourSwatch(c, 'sm'));
          b.addEventListener('click', () => { $('colour').value = c; setError('colour'); clearSug(); showInfo(); $('qty').focus(); });
          $('sug').append(b);
        });
        $('sug').hidden = !$('sug').childElementCount;
      };

      $('chips').addEventListener('change', () => { if (selected().length) setError('sizes'); updateBatch(); });
      $('selAll').addEventListener('click', () => setSizes(SIZES));
      $('selNone').addEventListener('click', () => setSizes([]));
      $('design').addEventListener('input', () => { setError('design'); suggestDesign(); showInfo(); });
      $('design').addEventListener('focus', () => { idxDirty = true; if ($('design').value) suggestDesign(); });
      $('qty').addEventListener('input', () => { setError('qty'); updateBatch(); });
      $('colour').addEventListener('input', () => { setError('colour'); suggest(); showInfo(); });
      $('colour').addEventListener('focus', () => { clearDsug(); if (!$('colour').value) suggest(); });
      /* Enter moves design -> colour -> quantity -> add */
      $('design').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearDsug(); $('colour').focus(); } });
      $('colour').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearSug(); showInfo(); $('qty').focus(); } });
      $('add-form').addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (!$('dsug').hidden) { clearDsug(); $('design').focus(); }
        else if (!$('sug').hidden) { $('colour').focus(); clearSug(); }
      });

      $('add-form').addEventListener('submit', e => {
        e.preventDefault();
        const design = normalise($('design').value);
        const colour = canonicalColour($('colour').value);
        const qty = Number($('qty').value);
        const sizes = selected();
        const errors = [
          ['design', design ? '' : 'Enter a design number.', $('design')],
          ['colour', colour ? '' : 'Enter a colour.', $('colour')],
          ['sizes', sizes.length ? '' : 'Select at least one size.', sizeInputs[0]],
          ['qty', Number.isSafeInteger(qty) && qty > 0 && Number.isSafeInteger(qty * sizes.length) ? '' : 'Enter a whole quantity greater than zero.', $('qty')]
        ];
        errors.forEach(([f, m]) => setError(f, m));
        const first = errors.find(x => x[1]);
        if (first) { first[2].focus(); App.ui.announce(first[1]); return; }
        const res = App.store.apply(sizes.map(size => ({ design, colour, size, change: qty })), 'Production added');
        if (!res.ok) { setError('qty', res.error); $('qty').focus(); return; }
        const total = qty * sizes.length;
        $('qty').value = ''; $('colour').value = '';
        clearSug(); clearDsug(); showInfo(); setSizes([]);
        $('colour').focus();   // design stays for the next colour
        App.ui.notify(`Added ${numberText(total)} ${plural(total, 'piece')} to ${design} / ${colour} across ${sizes.length} ${plural(sizes.length, 'size')}.`);
      });
      updateBatch();
    },
    show() { /* nothing to refresh */ }
  });
})();
