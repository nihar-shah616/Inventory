/* designs.js - "Designs" screen. A design record = design number + colour: selling price, optional cost price,
 * optional photo (per colour). No names any more.
 *
 * Record ids: new records "1042__navy-blue" (number + slugged colour). OLD records (they had a name, no colour) keep
 * their id "1042" and stay readable: they show as "Colour not set". Their name is kept in the data (not shown).
 * A legacy record moves to its new id only when the owner sets its colour (the new record is written, the old one
 * is marked deleted, so the sync carries the move).
 * Sheet tab "Designs" columns: ID, Updated, Deleted, Name (old, kept), Selling price, Cost price, Design, Colour.
 * Stock is NOT changed here. Billing reads App.designPrice(number, colour) for rates. */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button, normalise, $ } = App;
  const ui = App.ui;

  const designs = App.designs = App.makeCollection({
    key: 'shirt-inv-designs', tab: 'Designs',
    fields: [
      { k: 'name', label: 'Name' }, { k: 'price', label: 'Selling price', num: true }, { k: 'cost', label: 'Cost price', num: true },
      { k: 'design', label: 'Design' }, { k: 'colour', label: 'Colour' }
    ],
    localFields: ['photo'], blobFields: ['photo']
  });

  /* ---------- ids, labels and lookups (used by billing, reports, bills, home) ---------- */
  const slug = c => normalise(c).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  App.designId = (number, colour) => { const n = normalise(number), c = normalise(colour); return c ? n + '__' + slug(c) : n; };
  App.designNo = rec => normalise(rec.design || String(rec.id).split('__')[0]);
  App.designColour = rec => normalise(rec.colour || '');
  /** "Design 1042 · Navy Blue", or "Design 1042" when there is no colour. */
  App.designLabel = (number, colour) => `Design ${normalise(number)}${normalise(colour) ? ' · ' + normalise(colour) : ''}`;
  /** All saved records for a design number (coloured ones first, then any without a colour). */
  App.designColours = number => {
    const n = normalise(number);
    return designs.list().filter(r => App.designNo(r) === n)
      .sort((a, b) => (App.designColour(a) ? 0 : 1) - (App.designColour(b) ? 0 : 1) || App.designColour(a).localeCompare(App.designColour(b)));
  };
  /** The record for number + colour. An old record without a colour applies to any colour until one is set. */
  App.designRecord = (number, colour) => {
    const n = normalise(number), c = normalise(colour);
    if (c) { const r = designs.get(App.designId(n, c)); if (r) return r; }
    const legacy = designs.get(n);
    if (legacy) return legacy;
    if (!c) { const all = App.designColours(n); if (all.length === 1) return all[0]; }
    return null;
  };
  /** Prices for number + colour (null if not saved). Billing uses this. */
  App.designPrice = (number, colour) => { const d = App.designRecord(number, colour); return d ? { price: d.price, cost: d.cost } : null; };
  /** Colour spelling as in App.COLOURS, else as already used in stock or Designs, else Title Case. */
  App.canonColour = text => {
    const t = normalise(App.fixColour(text));
    if (!t) return '';
    const low = t.toLowerCase();
    const pool = [...App.COLOURS, ...Object.values(App.store.items).map(i => i.colour), ...designs.list().map(d => App.designColour(d))];
    return pool.find(c => c && c.toLowerCase() === low) || t.replace(/\b\w/g, m => m.toUpperCase());
  };
  App.colourPool = () => [...new Map([...App.COLOURS, ...Object.values(App.store.items).map(i => i.colour), ...designs.list().map(d => App.designColour(d))]
    .filter(Boolean).map(c => [c.toLowerCase(), c])).values()];

  let root;
  App.registerSubView({ // lives inside the More tab (see view-more.js)
    id: 'designs', label: 'Designs', icon: 'grid', order: 40,
    title: 'Designs', description: 'Design number, colour, price and photo.',
    mount(el) { root = el; },
    show() { render(); }
  });
  App.on('extras-changed', () => { if (root && !root.hidden) render(); });
  App.on('records-synced', () => { if (root && !root.hidden) render(); });

  if (!document.getElementById('i-camera')) App.addIcons('<symbol id="i-camera" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></symbol>');

  /* ---------- list: grouped by design number, colours underneath ---------- */
  let query = '';
  const numeric = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
  function render() {
    const tools = node('div', 'stock-tools');
    const search = node('div', 'search-field');
    const sIcon = node('span'); sIcon.append(icon('search'));
    const input = node('input');
    input.type = 'search'; input.placeholder = 'Search by number or colour'; input.setAttribute('aria-label', 'Search designs');
    input.value = query;
    input.addEventListener('input', () => { query = input.value; renderList(); });
    search.append(sIcon, input);
    const add = button('button primary uxm-target', 'Add a design', 'plus');
    add.addEventListener('click', () => editor(null));
    tools.append(search, add);

    const panel = node('div', 'panel');
    const list = node('div', 'stock-list design-list');
    panel.append(tools, list);
    root.replaceChildren(panel);
    listEl = list;
    renderList();
  }
  let listEl = null;

  function renderList() {
    const all = designs.list();
    listEl.replaceChildren();
    if (!all.length) {
      const empty = node('div', 'empty');
      const sym = node('span', 'empty-icon'); sym.append(icon('grid'));
      const add = button('button primary uxm-target', 'Add the first design', 'plus');
      add.addEventListener('click', () => editor(null));
      empty.append(sym, node('h3', '', 'No designs yet'), node('p', '', 'Add a design number with its colour and selling price.'), add);
      listEl.append(empty);
      return;
    }
    const noColour = all.filter(r => !App.designColour(r)).length;
    if (noColour) listEl.append(node('p', 'design-note', `${noColour} ${noColour === 1 ? 'entry has' : 'entries have'} Colour not set. Tap Edit and choose a colour. Nothing is lost.`));

    const q = query.trim().toLowerCase();
    const byNo = new Map();
    all.forEach(r => { const n = App.designNo(r); if (!byNo.has(n)) byNo.set(n, []); byNo.get(n).push(r); });
    const numbers = [...byNo.keys()].sort(numeric);
    let shown = 0;
    numbers.forEach(n => {
      const recs = App.designColours(n);
      const numMatch = !q || n.toLowerCase().includes(q);
      const rows = numMatch ? recs : recs.filter(r => App.designColour(r).toLowerCase().includes(q));
      if (!rows.length) return;
      shown++;
      const g = node('div', 'group design-group');
      const head = node('div', 'group-head');
      const title = node('div', 'group-name');
      // Count only entries that have a colour. Entries without one are "Colour not set" (never counted as a colour).
      const coloured = recs.filter(r => App.designColour(r)).length;
      const missing = recs.length - coloured;
      const status = node('p', '');
      if (!coloured) status.append(node('span', 'design-status', 'Colour not set'));
      else {
        status.append(`${coloured} ${coloured === 1 ? 'colour' : 'colours'}`);
        if (missing) status.append(' · ', node('span', 'design-status', `${missing} not set`));
      }
      title.append(node('h3', '', `Design ${n}`), status);
      const more = button('text-button uxm-target', 'Add another colour', 'plus');
      more.addEventListener('click', () => editor(null, { number: n }));
      head.append(title, more);
      g.append(head);
      rows.forEach(d => g.append(designRow(d)));
      listEl.append(g);
    });
    if (!shown) listEl.append(node('p', 'stock-meta', 'No design matches that search.'));
  }

  function designRow(d) {
    const row = node('button', 'history-row design-row uxm-target');
    row.type = 'button';
    const thumb = node('span', 'design-thumb');
    if (d.photo) { const img = node('img'); img.src = d.photo; img.alt = ''; thumb.append(img); }
    else thumb.append(icon('shirt'));
    const colour = App.designColour(d);
    const main = node('span', 'history-main');
    const nameEl = node('strong', colour ? '' : 'design-status', colour || 'Colour not set');
    if (colour && App.colourSwatch) nameEl.prepend(App.colourSwatch(colour, 'sm in'));
    main.append(nameEl);
    if (!colour) main.append(node('span', 'muted-text', 'Tap Edit and choose a colour'));
    main.append(node('span', '', `Sell ${App.money(d.price)}${d.cost !== null && d.cost !== undefined && d.cost !== '' ? ' · Cost ' + App.money(d.cost) : ''}`));
    row.append(thumb, main, node('span', 'design-edit', 'Edit'));
    row.addEventListener('click', () => editor(d));
    return row;
  }

  /* ---------- photo: shrink to ~600px JPEG so it stays small in storage ---------- */
  /* ---------- add / edit ---------- */
  function parseMoney(text, label, required) {
    const t = String(text || '').trim().replace(/,/g, '');
    if (!t) return required ? { error: `Enter the ${label.toLowerCase()}.` } : { value: null };
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0 || n > 10000000) return { error: `${label} must be a number, 0 or more.` };
    return { value: Math.round(n * 100) / 100 };
  }

  /** opts.number: start a new colour for this design number (the number stays). */
  function editor(existing, opts = {}) {
    const isNew = !existing;
    const number = existing ? App.designNo(existing) : normalise(opts.number || '');
    const colourNow = existing ? App.designColour(existing) : '';
    let photo = existing && existing.photo ? existing.photo : '';
    const form = node('div', 'design-form');

    const numIn = node('input'); numIn.id = 'd-num'; numIn.value = number; numIn.placeholder = 'e.g. 1042';
    numIn.inputMode = 'numeric'; numIn.autocomplete = 'off'; numIn.maxLength = 20;
    numIn.disabled = !isNew || Boolean(opts.number);   // the number is fixed when it is an existing design
    const colIn = node('input'); colIn.id = 'd-colour'; colIn.value = colourNow; colIn.placeholder = 'e.g. Navy Blue';
    colIn.autocomplete = 'off'; colIn.autocapitalize = 'words'; colIn.maxLength = 40;
    const sug = node('div', 'suggestions'); sug.hidden = true; sug.setAttribute('aria-label', 'Colour suggestions');
    const priceIn = node('input'); priceIn.id = 'd-price'; priceIn.type = 'number'; priceIn.inputMode = 'decimal'; priceIn.step = 'any';
    priceIn.value = existing && existing.price !== null && existing.price !== undefined ? existing.price : ''; priceIn.placeholder = 'e.g. 180';
    const costIn = node('input'); costIn.id = 'd-cost'; costIn.type = 'number'; costIn.inputMode = 'decimal'; costIn.step = 'any';
    costIn.value = existing && existing.cost !== null && existing.cost !== undefined ? existing.cost : ''; costIn.placeholder = 'Optional';

    form.append(
      field('Design number', 'Use the number on the label, e.g. 1042.', numIn),
      (() => { const w = field('Colour', 'Start typing, then pick a colour from the list.', colIn); w.append(sug); return w; })(),
      field('Selling price (₹)', '', priceIn),
      field('Cost price (₹) · optional', 'Leave empty if you do not want to track it.', costIn)
    );
    if (existing && !colourNow) form.append(node('p', 'design-note', 'Colour not set. Choose one, so bills and stock can tell colours apart.'));

    const msg = node('p', 'error'); msg.hidden = true; msg.setAttribute('role', 'alert');
    const setMsg = t => { msg.textContent = t; msg.hidden = !t; };

    const clearSug = () => { sug.replaceChildren(); sug.hidden = true; };
    // all = true lists every colour (used when an entry has no colour yet, so the choices are visible at once).
    const suggest = (all = false) => {
      clearSug();
      const q = normalise(colIn.value).toLowerCase();
      if (!q && !all) return;
      let list;
      if (!q) list = App.colourPool();
      else {
        const starts = [], words = [];
        App.colourPool().forEach(c => {
          const k = c.toLowerCase();
          if (k === q) return;
          if (k.startsWith(q)) starts.push(c);
          else if (k.split(/[\s-]+/).some(w => w.startsWith(q))) words.push(c);
        });
        list = starts.concat(words).slice(0, 8);
      }
      list.forEach(c => {
        const b = button('suggestion uxm-target', c);
        if (App.colourSwatch) b.prepend(App.colourSwatch(c, 'sm'));
        b.addEventListener('click', () => { colIn.value = c; clearSug(); priceIn.focus(); });
        sug.append(b);
      });
      sug.hidden = !sug.childElementCount;
    };
    colIn.addEventListener('input', () => { setMsg(''); suggest(); });
    colIn.addEventListener('blur', () => { setTimeout(clearSug, 150); colIn.value = App.canonColour(colIn.value); });

    /* ----- photo (optional): take a picture or choose one, check the clean-up, then use it.
     * Three views share one box: idle (current photo), cam (live camera with a guide frame), rev (before / after). ----- */
    let stream = null, src = null, prep = null, cur = null, raf = 0;
    let resetPhoto = () => {};
    const photoBox = node('div', 'photo-box');

    const idle = node('div', 'photo-idle');
    const preview = node('span', 'photo-preview');
    const btnCam = button('button primary uxm-target', 'Take photo', 'camera');
    const btnGallery = button('button secondary uxm-target', 'Choose from gallery', 'upload');
    const btnAgain = button('text-button uxm-target', 'Clean up this photo again');
    const btnRemove = button('text-button muted uxm-target', 'Remove photo');
    const idleActions = node('div', 'photo-actions');
    idleActions.append(btnCam, btnGallery, btnAgain, btnRemove);
    idle.append(preview, idleActions);

    const cam = node('div', 'photo-cam'); cam.hidden = true;
    const stage = node('div', 'photo-stage');
    const video = node('video'); video.muted = true; video.autoplay = true; video.playsInline = true; video.setAttribute('playsinline', '');
    const frame = node('div', 'photo-frame'); frame.setAttribute('aria-hidden', 'true');
    stage.append(video, frame);
    const tip = node('p', 'photo-tip', 'Lay the shirt flat, front side up, on a plain surface that is a different colour from the shirt. Fill the square. Hold the phone straight above it.');
    const btnShot = button('button primary uxm-target', 'Take the picture', 'camera');
    const btnBack = button('button secondary uxm-target', 'Back');
    const camActions = node('div', 'photo-actions'); camActions.append(btnShot, btnBack);
    cam.append(tip, stage, camActions);

    const rev = node('div', 'photo-review'); rev.hidden = true;
    const pair = node('div', 'photo-pair');
    const beforeBox = node('figure', 'photo-side'), afterBox = node('figure', 'photo-side');
    const cap1 = node('figcaption', '', 'Before'), cap2 = node('figcaption', '', 'After');
    beforeBox.append(cap1); afterBox.append(cap2);
    pair.append(beforeBox, afterBox);
    const slider = node('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = '50';
    slider.id = 'd-strength'; slider.setAttribute('aria-label', 'Cut-out strength');
    const sliderLabel = field('Tweak the cut-out', 'Move right if too much background is left. Move left if parts of the shirt are cut off.', slider);
    sliderLabel.classList.add('photo-tweak');
    const note = node('p', 'photo-note');
    const btnRetake = button('button secondary uxm-target', 'Retake');
    const btnUse = button('button primary uxm-target', 'Use this photo', 'check');
    const revActions = node('div', 'photo-actions'); revActions.append(btnRetake, btnUse);
    rev.append(pair, note, sliderLabel, revActions);

    photoBox.append(idle, cam, rev);
    const filePick = node('input'); filePick.type = 'file'; filePick.accept = 'image/*'; filePick.className = 'visually-hidden';
    const fileCam = node('input'); fileCam.type = 'file'; fileCam.accept = 'image/*'; fileCam.capture = 'environment'; fileCam.className = 'visually-hidden';
    photoBox.append(filePick, fileCam);
    form.append(field('Photo · optional', 'A small photo helps you find the design. It is cut out and put on white.', photoBox));
    form.append(msg);

    const show = which => { idle.hidden = which !== 'idle'; cam.hidden = which !== 'cam'; rev.hidden = which !== 'rev'; };
    const stopCam = () => {
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      video.srcObject = null;
    };
    const drawPreview = () => {
      preview.replaceChildren();
      if (photo) { const img = node('img'); img.src = photo; img.alt = 'Design photo'; preview.append(img); }
      else preview.append(icon('shirt'));
      btnRemove.hidden = !photo; btnAgain.hidden = !photo;
    };
    const showIdle = () => { stopCam(); cancelAnimationFrame(raf); show('idle'); drawPreview(); };
    // Called after every dialog return, so a camera or review never stays open behind the dialog.
    resetPhoto = showIdle;

    const useFromCamera = () => {
      setMsg('');
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return startCam();
      fileCam.click();   // no live camera here: the phone's own camera app
    };
    async function startCam() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        video.srcObject = stream;
        show('cam');
        video.play().catch(() => {});
      } catch {
        stopCam();
        setMsg('The camera could not be opened. Use "Choose from gallery" instead, or allow camera use for this site.');
      }
    }
    const review = source => {
      src = source;
      prep = App.photo.prepare(src);
      slider.value = '50';
      beforeBox.replaceChildren(cap1, src);
      show('rev');
      update();
    };
    function update() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        cur = App.photo.process(prep, src, Number(slider.value) / 100);
        afterBox.replaceChildren(cap2, cur.canvas);
        note.textContent = cur.message || (cur.mode === 'cutout' ? 'Background removed. Shirt centred on white.' : '');
        note.classList.toggle('warn', cur.mode === 'original');
      });
    }
    const readFile = input => {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      App.photo.fromFile(f).then(review).catch(() => setMsg('That photo could not be read. Try a JPEG or PNG picture.'));
    };

    btnCam.addEventListener('click', useFromCamera);
    btnGallery.addEventListener('click', () => filePick.click());
    filePick.addEventListener('change', () => readFile(filePick));
    fileCam.addEventListener('change', () => readFile(fileCam));
    btnAgain.addEventListener('click', () => {
      if (!photo) return;
      App.photo.fromDataUrl(photo).then(review).catch(() => setMsg('The saved photo could not be read.'));
    });
    btnRemove.addEventListener('click', () => { photo = ''; drawPreview(); });
    btnShot.addEventListener('click', () => {
      if (!video.videoWidth) { setMsg('Wait a moment for the camera to start.'); return; }
      const shot = App.photo.fromVideo(video);
      stopCam();
      review(shot);
    });
    btnBack.addEventListener('click', showIdle);
    slider.addEventListener('input', update);
    btnRetake.addEventListener('click', useFromCamera);
    btnUse.addEventListener('click', () => {
      if (!cur) return;
      photo = App.photo.toJpeg(cur.canvas);
      setMsg('');
      showIdle();
    });
    drawPreview();
    show('idle');

    // Enter in a field moves on (number -> colour -> price -> cost -> save) instead of closing the dialog.
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.type === 'file' || e.target.type === 'range') return;
      e.preventDefault();
      const fields = [...form.querySelectorAll('input:not(:disabled)')].filter(i => i.type !== 'file' && i.type !== 'range');
      const idx = fields.indexOf(e.target);
      if (idx >= 0 && idx < fields.length - 1) fields[idx + 1].focus();
      else { const save = $('dialog-actions').querySelector('[value="save"]'); if (save) save.click(); }
    });

    const read = () => {
      const num = normalise(numIn.value);
      if (!num) return { error: 'Enter the design number.' };
      if (!/^[A-Za-z0-9-]{1,20}$/.test(num)) return { error: 'The design number can only use letters, numbers and dashes.' };
      const colour = App.canonColour(colIn.value);
      if (!colour && (isNew || colourNow)) return { error: 'Enter the colour, e.g. Navy Blue.' };
      const price = parseMoney(priceIn.value, 'Selling price', true);
      if (price.error) return price;
      const cost = parseMoney(costIn.value, 'Cost price', false);
      if (cost.error) return cost;
      const id = App.designId(num, colour);
      const clash = designs.get(id);
      if (clash && (!existing || clash.id !== existing.id)) {
        return { error: `${App.designLabel(num, colour)} is already saved. Open it from the list to change it.` };
      }
      return { value: { id, design: num, colour, price: price.value, cost: cost.value, photo } };
    };

    const actions = [{ label: 'Cancel', value: 'cancel' }];
    if (!isNew) actions.push({ label: 'Delete', value: 'delete', kind: 'danger' });
    if (isNew) actions.push({ label: 'Save, add another colour', value: 'more' });
    actions.push({ label: 'Save', value: 'save', kind: 'primary' });

    // An entry with no colour yet opens on the Colour field, with every colour listed, ready to tap.
    let focusColour = Boolean(existing && !colourNow);
    if (focusColour) suggest(true);

    (async () => {
      for (;;) {
        const title = isNew ? (opts.number ? `Design ${number}: new colour` : 'New design') : App.designLabel(number, colourNow);
        const pending = ui.dialog({ title, content: form, actions });
        if (focusColour) colIn.focus();   // after showModal, so the dialog's own first-button focus does not win
        focusColour = false;
        const v = await pending;
        resetPhoto();
        if (v === 'save' || v === 'more') {
          const r = read();
          if (r.error) { setMsg(r.error); continue; }
          const rec = { ...r.value };
          if (existing && existing.name) rec.name = existing.name;   // old name is kept in the data, not shown
          if (!designs.put(rec)) { setMsg('Could not save. Check that phone storage is not full.'); continue; }
          // Old record moved to its new id (its colour was just set): mark the old one deleted.
          if (existing && existing.id !== rec.id) designs.remove(existing.id);
          ui.notify(`${App.designLabel(rec.design, rec.colour)} saved.`);
          if (v === 'more') editor(null, { number: rec.design });
          return;
        }
        if (v === 'delete') {
          const before = designs.get(existing.id);
          if (!designs.remove(existing.id)) { ui.notify('Could not delete. Try again.', 'error'); return; }
          ui.notify(`${App.designLabel(number, colourNow)} deleted.`, 'success', {
            actionLabel: 'Undo', onAction: () => { designs.put(before); ui.notify(`${App.designLabel(number, colourNow)} is back.`); }
          });
        }
        return;
      }
    })();
  }

  function field(label, hint, control) {
    const wrap = node('div', 'field');
    const l = node('label', '', label);
    if (control.id) l.htmlFor = control.id;
    wrap.append(l, control);
    if (hint) wrap.append(node('small', 'muted-text', hint));
    return wrap;
  }
})();
