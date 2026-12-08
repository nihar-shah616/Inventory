/* view-settings.js - the Settings screen (side menu > Settings). Registered with App.registerSubView; drawer.js shows it
 * in the bottom group. Styles: css/settings.css.
 *
 * WHERE EACH SETTING LIVES
 *  - App.settings (core.js, key shirt-inv-settings, this phone only): low (low-stock level), theme, text, remind (days, 0 = off),
 *    lastBackup (ms), remindSince, vibrate, numFmt, colHidden[], colCustom[], demo {lines[], designs[]}.
 *  - App.billing.settings (billing.js, key shirt-inv-bill-settings): business details (shopName, shopAddress, shopPhone, shopGst,
 *    shopState) and billing (prefix, gstRate, hsn, defaultCreditDays, roundOff). The Bill screen's own settings dialog edits the SAME
 *    values. This screen adds shopEmail, shopBank, shopTerms, shopLogo to that same object (bill-template.js prints them).
 *  - Colours: App.COLOURS is edited IN PLACE (so every file that kept a reference sees it): original list minus hidden plus custom.
 *    App.colourList() returns a copy. Screens that build their colour list once at start (Bill, Stock count) pick changes up on reload.
 */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button, numberText, plural } = App;
  const S = App.settings;
  const B = App.billing;
  const DAY = 86400000;

  App.addIcons('<symbol id="i-gear" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800"/></symbol>' +
    '<symbol id="i-trash" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></symbol>' +
    '<symbol id="i-spark" viewBox="0 0 24 24"><path d="M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM18 16l.8 2.200L21 19l-2.200.8L18 22l-.8-2.200L15 19l2.200-.8z"/></symbol>' +
    '<symbol id="i-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M5.600 18.400 7 17M17 7l1.400-1.400"/></symbol>' +
    '<symbol id="i-phone" viewBox="0 0 24 24"><rect x="6.500" y="2.500" width="11" height="19" rx="2.500"/><path d="M11 18.500h2"/></symbol>' +
    '<symbol id="i-db" viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12v6c0 1.700 3.100 3 7 3s7-1.300 7-3v-6"/></symbol>');

  /* ---------- colours (applied at load, before the other screens read App.COLOURS) ---------- */
  const BASE_COLOURS = App.COLOURS.slice();
  const cleanName = v => App.normalise(v).replace(/(^|[\s-])([a-z])/g, (_, p, l) => p + l.toUpperCase());
  function applyColours() {
    const hidden = new Set((S.get('colHidden', []) || []).map(c => c.toLowerCase()));
    const out = BASE_COLOURS.filter(c => !hidden.has(c.toLowerCase()));
    (S.get('colCustom', []) || []).forEach(c => { if (!out.some(x => x.toLowerCase() === c.toLowerCase())) out.push(c); });
    App.COLOURS.length = 0; App.COLOURS.push(...out);
  }
  applyColours();
  /** The colour names offered as suggestions (copy). */
  App.colourList = () => App.COLOURS.slice();

  /* ---------- backup reminder (Home shows a banner when this is true) ---------- */
  App.backupDue = () => {
    const days = Number(S.get('remind', 0)) || 0;
    if (!days || !Object.keys(App.store.items).length) return false;
    const since = Number(S.get('lastBackup', 0)) || Number(S.get('remindSince', 0)) || Date.now();
    return Date.now() - since > days * DAY;
  };

  /* ---------- small UI builders ---------- */
  let root;
  const group = (title, hint) => {
    const g = node('section', 'st-group');
    const h = node('h2', 'st-title', title); g.append(h);
    const card = node('div', 'st-card'); g.append(card);
    if (hint) g.append(node('p', 'st-hint', hint));
    return { g, card };
  };
  /** A tappable row: icon, title, subtitle, optional trailing node. */
  const srow = (ic, title, sub, onClick, opts = {}) => {
    const r = button('st-row uxm-target' + (opts.danger ? ' danger' : ''), '');
    const lead = node('span', 'st-lead'); lead.append(icon(ic));
    const txt = node('span', 'st-txt'); const t = node('strong', '', title); const s = node('span', '', sub || ''); txt.append(t, s);
    r.append(lead, txt);
    if (onClick) { r.append(icon('chevron')); r.lastChild.classList.add('st-chev'); r.addEventListener('click', onClick); }
    r._sub = s;
    return r;
  };
  /** A non-tappable row with a control on the right. */
  const crow = (ic, title, sub, control) => {
    const r = node('div', 'st-row static');
    const lead = node('span', 'st-lead'); lead.append(icon(ic));
    const txt = node('span', 'st-txt'); txt.append(node('strong', '', title), node('span', '', sub || ''));
    r.append(lead, txt, control);
    return r;
  };
  const seg = (label, options, value, onPick) => {
    const w = node('div', 'st-seg'); w.setAttribute('role', 'group'); w.setAttribute('aria-label', label);
    options.forEach(([v, text]) => {
      const b = button('uxm-target', text); b.dataset.v = String(v);
      b.setAttribute('aria-pressed', String(String(v) === String(value)));
      b.addEventListener('click', () => {
        w.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        onPick(v);
      });
      w.append(b);
    });
    return w;
  };
  const field = (label, value, onSave, opts = {}) => {
    const f = node('div', 'field st-field');
    const l = node('label', '', label); const id = 'st-' + Math.random().toString(36).slice(2, 8); l.htmlFor = id;
    const i = opts.multi ? node('textarea') : node('input');
    i.id = id; i.value = value == null ? '' : value;
    if (opts.multi) i.rows = opts.rows || 3; else i.type = opts.type || 'text';
    if (opts.inputmode) i.inputMode = opts.inputmode;
    if (opts.placeholder) i.placeholder = opts.placeholder;
    if (opts.max) i.maxLength = opts.max;
    i.addEventListener('change', () => onSave(i.value.trim(), i));
    f.append(l, i);
    return f;
  };
  const say = m => App.ui.notify(m);
  /** A row that opens a bottom sheet (a dialog) holding a form. The row's subtitle is re-read when the sheet closes. */
  const sheetRow = (ic, title, subFn, build, text) => {
    const r = srow(ic, title, subFn(), async () => {
      await App.ui.dialog({ title, text: text || '', content: () => build(), actions: [{ label: 'Done', value: 'cancel', kind: 'primary' }] });
      r._sub.textContent = subFn();
    });
    r.refreshSub = () => { r._sub.textContent = subFn(); };
    return r;
  };

  /* ---------- sections ---------- */
  function backupSection() {
    const { g, card } = group('Backup & restore');
    const rows = () => Object.keys(App.store.items).length;
    const bk = srow('download', 'Back up stock only (Excel/CSV)', '', () => App.backup.download());
    const rs = srow('upload', 'Restore from CSV or an automatic copy', 'Pick a file, or a daily copy from the last 10 days', () => App.backup.openRestore());
    const last = node('div', 'st-row static st-last');
    const lastLead = node('span', 'st-lead'); lastLead.append(icon('shield'));
    const lastTxt = node('span', 'st-txt'); last.append(lastLead, lastTxt);
    const remindSeg = seg('Backup reminder', [[0, 'Off'], [1, 'Every day'], [7, 'Every 7 days']], S.get('remind', 0), v => {
      S.set({ remind: Number(v), remindSince: S.get('remindSince', 0) || Date.now() });
      App.emit('settings-changed', { key: 'remind' });
      say(Number(v) ? `Reminder on: every ${Number(v) === 1 ? 'day' : '7 days'}.` : 'Reminder is off.');
    });
    const rem = crow('clock', 'Backup reminder', 'Shows a note on Home when a backup is due', remindSeg);
    rem.classList.add('wrap');
    const fb = srow('share', 'Full backup (everything)', 'Stock, bills, payments, parties, designs and business details in one file. Send it to WhatsApp to keep it safe.', () => App.backup.fullBackup(true));
    const fr = srow('upload', 'Restore from a full backup', 'Choose a full backup file from your phone', () => App.backup.pickFull());
    card.append(fb, fr, bk, rs, last, rem);
    const refresh = () => {
      const n = rows();
      bk._sub.textContent = `Saves ${numberText(n)} stock ${plural(n, 'row')} as a spreadsheet file`;
      const lb = Number(S.get('lastBackup', 0));
      lastTxt.replaceChildren(node('strong', '', 'Last backup'), node('span', '', lb ? App.prettyDateTime(new Date(lb)) : 'Not yet on this phone'));
      bk._sub.title = App.backup.fileName();
    };
    App.on('backup-done', refresh);
    return { g, refresh };
  }

  function alertsSection() {
    const { g, card } = group('Alerts');
    const out = node('output', 'st-num'); out.setAttribute('aria-live', 'polite');
    const minus = button('icon-button uxm-hit-area', '', 'minus'); minus.setAttribute('aria-label', 'Lower the low-stock level');
    const plus = button('icon-button uxm-hit-area', '', 'plus'); plus.setAttribute('aria-label', 'Raise the low-stock level');
    const step = node('span', 'st-stepper'); step.append(minus, out, plus);
    let timer = 0;
    const set = n => {
      n = Math.max(0, Math.min(50, n));
      out.textContent = String(n);
      minus.disabled = n <= 0; plus.disabled = n >= 50;
      if (n === App.LOW) return;
      App.LOW = n; S.set({ low: n });
      clearTimeout(timer);
      timer = setTimeout(() => { // recount once, after the owner stops tapping
        App.store.recountLow();
        App.emit('changed', { entries: [], reason: 'Low stock level', rebuilt: true });
        App.emit('settings-changed', { key: 'low' });
      }, 350);
    };
    out.textContent = String(App.LOW); minus.disabled = App.LOW <= 0;
    minus.addEventListener('click', () => set(App.LOW - 1));
    plus.addEventListener('click', () => set(App.LOW + 1));
    card.append(crow('alert', 'Low stock level', 'Warn when a size has this many pieces or fewer', step));
    return { g, refresh() { out.textContent = String(App.LOW); } };
  }

  function appearanceSection() {
    const { g, card } = group('Appearance');
    const applyTheme = v => {
      if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v); else document.documentElement.removeAttribute('data-theme');
      S.set({ theme: v });
    };
    card.append(crow('sun', 'Theme', 'Auto follows your phone', seg('Theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], S.get('theme', 'auto'), applyTheme)));
    card.lastChild.classList.add('wrap');
    const size = seg('Text size', [['normal', 'Normal'], ['large', 'Large']], S.get('text', 'normal'), v => {
      document.documentElement.style.fontSize = v === 'large' ? '18px' : '';
      S.set({ text: v });
    });
    card.append(crow('search', 'Text size', 'Large makes the writing bigger', size));
    card.lastChild.classList.add('wrap');
    return { g };
  }

  /** The business details screen body (side menu > Business details). Sections: Shop, Address and tax, Bank and bill footer, Logo, Your bill style. */
  const SAMPLE_KEY = 'shirt-inv-bill-sample';
  function businessForm() {
    const get = () => B.settings.get();
    const save = key => (val) => { if (!B.settings.set({ [key]: val })) App.ui.notify('Could not save. Phone storage may be full.', 'error'); };
    const s = get();
    const body = node('div', 'biz');
    /** One card: round icon + title, optional hint, then the content. */
    const section = (ic, title, hint, ...kids) => {
      const c = node('section', 'biz-card');
      const h = node('div', 'biz-head'); const lead = node('span', 'biz-ic'); lead.append(icon(ic));
      const t = node('div'); t.append(node('h3', '', title)); if (hint) t.append(node('p', '', hint));
      h.append(lead, t); c.append(h, ...kids); return c;
    };
    const pair = (...kids) => { const p = node('div', 'biz-pair'); p.append(...kids); return p; };

    const gst = field('GSTIN', s.shopGst, (v, inp) => { const u = v.toUpperCase(); const err = B.settings.validate({ shopGst: u });
      if (err) { App.ui.notify(err, 'error'); if (inp) inp.value = B.settings.get().shopGst || ''; return; } save('shopGst')(u); }, { max: 15, placeholder: 'Optional, 15 characters' });
    gst.querySelector('input').style.textTransform = 'uppercase';
    // The state is saved only when it is a real state name (an unclear half-typed word is not kept).
    const stateF = field('State', s.shopState, v => { const name = App.stateName(v); if (name !== null) save('shopState')(name); }, { max: 40 });
    App.stateField(stateF.querySelector('input'));

    body.append(
      section('box', 'Your shop', 'The name and contact printed at the top of every bill.',
        field('Business name', s.shopName, save('shopName'), { max: 80, placeholder: 'e.g. Shah Kids Wear' }),
        field('Phone', s.shopPhone, save('shopPhone'), { type: 'tel', inputmode: 'tel', max: 20, placeholder: 'e.g. 98765 43210' }),
        field('Email · optional', s.shopEmail, save('shopEmail'), { type: 'email', inputmode: 'email', max: 80 })),
      section('user', 'Address and tax', 'GSTIN is optional. The state decides CGST and SGST or IGST.',
        field('Address', s.shopAddress, save('shopAddress'), { multi: true, rows: 3, max: 200, placeholder: 'Shop number, street, city, pincode' }),
        pair(gst, stateF)),
      section('receipt', 'Bank and bill footer', 'Printed at the bottom of invoices.',
        field('Bank details · optional', s.shopBank, save('shopBank'), { multi: true, rows: 2, max: 200, placeholder: 'Bank, account number, IFSC' }),
        field('Terms · optional', s.shopTerms, save('shopTerms'), { multi: true, rows: 3, max: 400, placeholder: 'e.g. Goods once sold will not be taken back.' }))
    );

    /* logo */
    const logoRow = node('div', 'biz-upload');
    const prev = node('img', 'biz-thumb'); prev.alt = 'Your logo'; prev.hidden = !s.shopLogo; if (s.shopLogo) prev.src = s.shopLogo;
    const none = node('span', 'biz-thumb biz-none', 'No logo'); none.hidden = !!s.shopLogo;
    const pick = node('input'); pick.type = 'file'; pick.accept = 'image/*'; pick.hidden = true;
    const choose = button('button secondary uxm-target', s.shopLogo ? 'Change logo' : 'Choose logo', 'upload');
    const remove = button('button secondary uxm-target', 'Remove', 'x'); remove.hidden = !s.shopLogo;
    choose.addEventListener('click', () => pick.click());
    remove.addEventListener('click', () => { B.settings.set({ shopLogo: '' }); prev.hidden = true; none.hidden = false; remove.hidden = true; choose.lastChild.textContent = 'Choose logo'; say('Logo removed.'); });
    pick.addEventListener('change', async () => {
      const f = pick.files[0]; pick.value = '';
      if (!f) return;
      try {
        const url = await shrinkToSync(f, 240);
        if (!B.settings.set({ shopLogo: url })) throw new Error('full');
        prev.src = url; prev.hidden = false; none.hidden = true; remove.hidden = false; choose.lastChild.textContent = 'Change logo'; say('Logo saved. It prints on bills and PDFs.');
      } catch { App.ui.notify('That picture could not be used. Try another one.', 'error'); }
    });
    const lb = node('div', 'biz-btns'); lb.append(choose, remove);
    logoRow.append(prev, none, lb, pick);
    body.append(section('shirt', 'Logo', 'Printed on bills, challans and PDFs.', logoRow));

    /* UPI QR code (printed on invoices only) */
    const qrRow = node('div', 'biz-upload');
    const qPrev = node('img', 'biz-thumb'); qPrev.alt = 'Your UPI QR code'; qPrev.hidden = !s.shopQr; if (s.shopQr) qPrev.src = s.shopQr;
    const qNone = node('span', 'biz-thumb biz-none', 'No QR'); qNone.hidden = !!s.shopQr;
    const qPick = node('input'); qPick.type = 'file'; qPick.accept = 'image/*'; qPick.hidden = true;
    const qChoose = button('button secondary uxm-target', s.shopQr ? 'Change QR code' : 'Choose QR code', 'upload');
    const qRemove = button('button secondary uxm-target', 'Remove', 'x'); qRemove.hidden = !s.shopQr;
    qChoose.addEventListener('click', () => qPick.click());
    qRemove.addEventListener('click', () => { B.settings.set({ shopQr: '' }); qPrev.hidden = true; qNone.hidden = false; qRemove.hidden = true; qChoose.lastChild.textContent = 'Choose QR code'; say('QR code removed.'); });
    qPick.addEventListener('change', async () => {
      const f = qPick.files[0]; qPick.value = '';
      if (!f) return;
      try {
        const url = await shrinkToSync(f, 360);
        if (!B.settings.set({ shopQr: url })) throw new Error('full');
        qPrev.src = url; qPrev.hidden = false; qNone.hidden = true; qRemove.hidden = false; qChoose.lastChild.textContent = 'Change QR code'; say('QR code saved. It prints on invoices.');
      } catch { App.ui.notify('That picture could not be used. Try another one.', 'error'); }
    });
    const qb = node('div', 'biz-btns'); qb.append(qChoose, qRemove);
    qrRow.append(qPrev, qNone, qb, qPick);
    body.append(section('receipt', 'UPI QR code', 'Optional. A picture of your UPI QR, printed on invoices so shops can pay by scanning.', qrRow));

    /* your current bill (reference copy) */
    const sampleBox = node('div', 'biz-sample');
    const drawSample = () => {
      sampleBox.replaceChildren();
      const cur = App.read(SAMPLE_KEY, null);
      const pickS = node('input'); pickS.type = 'file'; pickS.accept = 'image/*,application/pdf'; pickS.hidden = true;
      pickS.addEventListener('change', async () => {
        const f = pickS.files[0]; pickS.value = '';
        if (!f) return;
        try {
          let data;
          if (f.type === 'application/pdf') {
            if (f.size > 1500000) { App.ui.notify('That PDF is too big (over 1.5 MB). Send a photo of the bill instead.', 'error'); return; }
            data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
          } else if (/^image\//.test(f.type)) data = await shrink(f, 1600, 'image/jpeg', 0.82);
          else { App.ui.notify('Choose a photo or a PDF of your bill.', 'error'); return; }
          if (!App.write(SAMPLE_KEY, { name: f.name, type: f.type === 'application/pdf' ? 'pdf' : 'image', data, time: new Date().toISOString() })) { App.ui.notify('Could not save. Phone storage may be full.', 'error'); return; }
          say('Your bill style is saved.'); drawSample();
        } catch { App.ui.notify('That file could not be used. Try another one.', 'error'); }
      });
      if (!cur) {
        const empty = button('biz-drop uxm-target', '', 'upload');
        const tx = node('span'); tx.append(node('strong', '', 'Add your current bill'), node('small', '', 'A photo, screenshot or PDF of the bill you use now'));
        empty.append(tx); empty.addEventListener('click', () => pickS.click());
        sampleBox.append(empty, pickS); return;
      }
      const row = node('div', 'biz-upload');
      let thumb;
      if (cur.type === 'image') { thumb = node('img', 'biz-thumb biz-wide'); thumb.src = cur.data; thumb.alt = 'Your bill'; }
      else { thumb = node('span', 'biz-thumb biz-wide biz-none'); thumb.append(icon('receipt')); }
      const meta = node('div', 'biz-meta'); meta.append(node('strong', '', cur.name || 'Your bill'), node('small', '', 'Saved ' + App.prettyDate(new Date(cur.time))));
      const view = button('button secondary uxm-target', 'View', 'search');
      view.addEventListener('click', () => {
        if (cur.type === 'pdf') {
          const bin = atob(cur.data.split(',')[1] || ''); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          window.open(URL.createObjectURL(new Blob([arr], { type: 'application/pdf' })), '_blank', 'noopener'); return;
        }
        const img = node('img', 'biz-full'); img.src = cur.data; img.alt = 'Your bill';
        App.ui.dialog({ title: 'Your bill style', content: () => img, actions: [{ label: 'Close', value: 'cancel', kind: 'primary' }] });
      });
      const swap = button('button secondary uxm-target', 'Replace', 'upload'); swap.addEventListener('click', () => pickS.click());
      const del = button('button secondary uxm-target', 'Remove', 'x');
      del.addEventListener('click', async () => {
        if (!(await App.ui.confirm('Remove your bill style?', 'The saved copy is deleted from this phone. Your bills are not affected.', 'Remove', true))) return;
        try { localStorage.removeItem(SAMPLE_KEY); } catch { /* ignore */ }
        say('Removed.'); drawSample();
      });
      const btns = node('div', 'biz-btns'); btns.append(view, swap, del);
      row.append(thumb, meta); sampleBox.append(row, btns, pickS);
    };
    drawSample();
    const note = node('p', 'biz-note', 'This keeps your current bill on the phone for reference. The app prints bills in its own layout. Send this copy to whoever sets up the app to match your style.');
    body.append(section('receipt', 'Your bill style', 'Different shops use different bills. Save yours here.', sampleBox, note));

    /* Save button: saves every typed box again, checks GSTIN and state, and says so. */
    const keys = ['shopName', 'shopPhone', 'shopEmail', 'shopAddress', 'shopGst', 'shopState', 'shopBank', 'shopTerms'];
    const boxes = [...body.querySelectorAll('.st-field input, .st-field textarea')];   // same order as keys
    const done = button('button primary uxm-target biz-save', 'Save', 'check');
    done.addEventListener('click', () => {
      const patch = {};
      keys.forEach((k, i) => { patch[k] = boxes[i].value.trim(); });
      patch.shopGst = patch.shopGst.toUpperCase();
      const state = App.stateName(patch.shopState);
      const err = B.settings.validate(patch) || (state === null ? 'Pick the state from the list, or leave it empty.' : '');
      if (err) { App.ui.notify(err, 'error'); return; }
      patch.shopState = state;
      if (!B.settings.set(patch)) { App.ui.notify('Could not save. Phone storage may be full.', 'error'); return; }
      say('Business details saved.');
    });
    body.append(done);
    return body;
  }

  let bizCard;
  App.registerSubView({
    id: 'business', label: 'Business details', icon: 'box', order: 5,
    title: 'Business details', description: 'Your shop name, address, GST, bank details and logo. Printed on every bill.',
    mount(el) {
      bizCard = node('div', 'biz-wrap');
      bizCard.append(node('p', 'biz-intro', 'Fill this in first, then tap Save at the bottom. It is printed on every bill, challan and PDF.'), businessForm());
      el.append(bizCard);
    },
    show() { if (bizCard) bizCard.replaceChildren(node('p', 'biz-intro', 'Fill this in first, then tap Save at the bottom. It is printed on every bill, challan and PDF.'), businessForm()); }
  });

  /** Logo / UPI QR: a JPEG on a white background whose data URL is at most 35,000 characters, so it always syncs to the
   *  "Settings" sheet tab (billing.js SYNC_MAX is 40,000). Lowers the quality first, then the size. */
  async function shrinkToSync(file, max) {
    for (let size = max; size >= 60; size = Math.round(size * 0.8)) {
      for (const quality of [0.92, 0.8, 0.65]) {
        const url = await shrink(file, size, 'image/jpeg', quality);
        if (JSON.stringify(url).length <= 35000) return url;   // the synced form: the URL plus two quote marks
      }
    }
    throw new Error('picture too detailed');
  }

  /** Picture file -> small data URL (longest side `max` px; PNG unless a type is given). */
  function shrink(file, max, type, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = node('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        const cx = c.getContext('2d'); if (type === 'image/jpeg') { cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); }
        cx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); resolve(c.toDataURL(type || 'image/png', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  function billingSection() {
    const { g, card } = group('Billing');
    const save = (key, fn) => (v, inp) => {
      const val = fn ? fn(v) : v;
      const err = B.settings.validate({ [key]: val });
      if (err) { App.ui.notify(err, 'error'); if (inp) inp.value = B.settings.get()[key] || ''; return; }
      if (!B.settings.set({ [key]: val })) App.ui.notify('Could not save. Phone storage may be full.', 'error');
    };
    const sub = () => { const x = B.settings.get(); return `Bill letter ${x.prefix || '-'} · GST ${x.gstRate || 0}% · ${x.defaultCreditDays || 0} credit days`; };
    const row = sheetRow('receipt', 'Billing', sub, () => {
    const s = B.settings.get();
    const body = node('div', 'st-form st-sheet');
    const round = seg('Round off the bill total', [['yes', 'Yes'], ['no', 'No']], s.roundOff ? 'yes' : 'no', v => B.settings.set({ roundOff: v === 'yes' }));
    body.append(
      field('Bill number letter', s.prefix, save('prefix'), { max: 3, placeholder: 'A (use a different letter on each phone)' }),
      field('GST rate (%)', s.gstRate, save('gstRate', Number), { type: 'number', inputmode: 'decimal' }),
      field('HSN code', s.hsn, save('hsn'), { max: 12 }),
      field('Default credit days', s.defaultCreditDays, save('defaultCreditDays', Number), { type: 'number', inputmode: 'numeric' }),
      field('Phone country code for WhatsApp', s.countryCode, save('countryCode', v => v.replace(/\D/g, '')), { type: 'text', inputmode: 'numeric', max: 4, placeholder: 'e.g. 91 (added in front of 10-digit numbers)' })
    );
    const rf = node('div', 'field st-field'); rf.append(node('label', '', 'Round off the total to the nearest whole rupee'), round);
    body.append(rf);
    return body;
    }, 'GST is added on top of the price after discount. Ask your accountant for the rate and HSN code. Use a different bill letter on each phone.');
    card.append(row);
    return { g, refresh() { row.refreshSub(); } };
  }

  function coloursSection() {
    const { g, card } = group('Colours');
    const sub = () => { const hidden = (S.get('colHidden', []) || []).length; return `${App.COLOURS.length} colours suggested${hidden ? ` · ${hidden} hidden` : ''}`; };
    const row = sheetRow('shirt', 'Colour names', sub, () => {
    const body = node('div', 'st-form st-sheet');
    const chips = node('div', 'st-chips');
    const draw = () => {
      chips.replaceChildren();
      const hidden = new Set((S.get('colHidden', []) || []).map(c => c.toLowerCase()));
      const custom = S.get('colCustom', []) || [];
      [...BASE_COLOURS, ...custom.filter(c => !BASE_COLOURS.some(b => b.toLowerCase() === c.toLowerCase()))].forEach(c => {
        const on = !hidden.has(c.toLowerCase());
        const b = button('st-chip uxm-target', c); b.setAttribute('aria-pressed', String(on));
        if (App.colourSwatch) b.prepend(App.colourSwatch(c, 'sm'));
        b.title = on ? 'Tap to hide this colour' : 'Tap to show this colour again';
        b.addEventListener('click', () => {
          const h = new Set((S.get('colHidden', []) || []));
          const found = [...h].find(x => x.toLowerCase() === c.toLowerCase());
          if (found) h.delete(found); else h.add(c);
          S.set({ colHidden: [...h] }); applyColours(); draw();
        });
        chips.append(b);
      });
    };
    const add = node('div', 'st-add');
    const inp = node('input'); inp.type = 'text'; inp.placeholder = 'Add your own colour'; inp.maxLength = 30; inp.setAttribute('aria-label', 'New colour name');
    const addBtn = button('button primary uxm-target', 'Add', 'plus');
    const doAdd = () => {
      const name = cleanName(inp.value);
      if (!name) return;
      const custom = S.get('colCustom', []) || [];
      if ([...BASE_COLOURS, ...custom].some(c => c.toLowerCase() === name.toLowerCase())) { App.ui.notify(name + ' is already in the list.', 'error'); return; }
      S.set({ colCustom: [...custom, name], colHidden: (S.get('colHidden', []) || []).filter(c => c.toLowerCase() !== name.toLowerCase()) });
      applyColours(); inp.value = ''; draw(); say(name + ' added.');
    };
    addBtn.addEventListener('click', doAdd);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    add.append(inp, addBtn);
    body.append(add, node('p', 'st-hint', 'Tap a colour to hide it from the suggestions, tap again to show it.'), chips);
    draw();
    return body;
    }, 'These names are suggested when you type a colour.');
    card.append(row);
    return { g, refresh() { row.refreshSub(); } };
  }

  /* ---------- data ---------- */
  const DEMO = [['9901', 'Red', [6, 8, 8, 5, 4]], ['9901', 'Blue', [5, 6, 2, 0, 3]], ['9902', 'Yellow', [10, 10, 8, 6, 6]], ['9903', 'Navy Blue', [4, 0, 1, 7, 5]]];
  const DEMO_SIZES = ['2', '4', '6', '8', '10'];
  const DEMO_PRICE = { 9901: [220, 140], 9902: [260, 170], 9903: [300, 200] };

  let aboutRow = null;
  function aboutSection() {
    const { g, card } = group('About');
    card.append(aboutRow);
    return { g };
  }

  function dataSection() {
    const { g, card } = group('Data');
    const demoRow = srow('spark', '', '', null);
    const setDemoRow = () => {
      const dm = S.get('demo'); const has = !!(dm && ((dm.lines || []).length || (dm.designs || []).length));
      demoRow.querySelector('strong').textContent = has ? 'Remove demo data' : 'Load demo stock';
      demoRow._sub.textContent = has ? 'Removes only the sample designs added here' : 'Adds a few sample designs to try the app';
    };
    demoRow.append(icon('chevron')); demoRow.lastChild.classList.add('st-chev');
    demoRow.addEventListener('click', async () => {
      const demo = S.get('demo');
      if (demo && ((demo.lines || []).length || (demo.designs || []).length)) {
        if (!(await App.ui.confirm('Remove demo data?', 'This removes only the sample designs (9901, 9902, 9903) that were added from here. Your own stock stays.', 'Remove demo data', true))) return;
        const changes = demo.lines.filter(id => App.store.items[id]).map(id => ({ ...App.store.items[id], kind: 'remove' }));
        if (changes.length) { const r = App.store.apply(changes, 'Removed demo data', { allowNegative: true, rebuilt: true }); if (!r.ok) { App.ui.notify(r.error, 'error'); return; } }
        (demo.designs || []).forEach(id => { try { App.designs.remove(id); } catch { /* ignore */ } });
        S.set({ demo: null }); setDemoRow(); stats(); say('Demo data removed.');
      } else {
        const changes = [], ids = [];
        DEMO.forEach(([design, colour, qs]) => qs.forEach((q, i) => {
          const id = App.makeId(design, colour, DEMO_SIZES[i]);
          if (q > 0 && !App.store.items[id]) { changes.push({ design, colour, size: DEMO_SIZES[i], change: q }); ids.push(id); }
        }));
        if (!changes.length) { App.ui.notify('The demo designs are already in your stock.', 'error'); return; }
        const r = App.store.apply(changes, 'Demo stock', { ref: 'DEMO' });
        if (!r.ok) { App.ui.notify(r.error, 'error'); return; }
        const dIds = [];
        DEMO.forEach(([design, colour]) => {   // one record per design number + colour, the same ids the Designs screen uses
          const id = App.designId(design, colour), price = DEMO_PRICE[design];
          if (price && !App.designs.get(id)) { App.designs.put({ id, design, colour, price: price[0], cost: price[1] }); dIds.push(id); }
        });
        S.set({ demo: { lines: ids, designs: dIds } }); setDemoRow(); stats(); say('Demo stock added.');
      }
    });
    setDemoRow();

    const wipe = srow('trash', 'Clear all stock', 'Removes everything from this phone', clearAll, { danger: true });
    const info = node('div', 'st-row static st-info');
    const infoLead = node('span', 'st-lead'); infoLead.append(icon('db'));
    const infoTxt = node('span', 'st-txt'); info.append(infoLead, infoTxt);
    aboutRow = info;
    card.append(demoRow, wipe);
    let stats = async () => {
      const lines = Object.keys(App.store.items).length;
      const parts = [`${numberText(lines)} stock ${plural(lines, 'line')}`, `${numberText(App.store.ledger.length)} history ${App.store.ledger.length === 1 ? 'entry' : 'entries'}`];
      let used = '';
      try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); used = `${(e.usage / 1048576).toFixed(1)} MB used` + (e.quota ? ` of ${Math.round(e.quota / 1048576)} MB` : ''); } } catch { /* ignore */ }
      infoTxt.replaceChildren(node('strong', '', 'Storage and version'), node('span', '', [used, ...parts].filter(Boolean).join(' · ')), node('span', '', `App version ${App.version} · stock saved by ${App.store.storage === 'idb' ? 'IndexedDB' : 'localStorage'}`));
    };
    return { g, refresh: () => { setDemoRow(); stats(); } };
  }

  async function clearAll() {
    const lines = Object.values(App.store.items);
    if (!lines.length) { App.ui.notify('There is no stock to clear.', 'error'); return; }
    let backedUp = false;
    const WORD = 'CLEAR';
    const v = await App.ui.dialog({
      title: 'Clear all stock?',
      text: `This removes all ${numberText(lines.length)} stock ${plural(lines.length, 'line')} from this phone. It is saved in History, and you can bring it back with Restore if you have a backup.`,
      content: close => {
        const wrap = node('div', 'st-clear');
        const bk = button('button secondary uxm-target', 'Back up first (required)', 'download');
        const typed = node('input'); typed.type = 'text'; typed.autocomplete = 'off'; typed.setAttribute('aria-label', `Type ${WORD} to confirm`); typed.placeholder = `Type ${WORD}`;
        const go = button('button secondary danger uxm-target', 'Clear all stock', 'trash'); go.disabled = true;
        const check = () => { go.disabled = !(backedUp && typed.value.trim().toUpperCase() === WORD); };
        bk.addEventListener('click', () => { App.backup.download(); backedUp = true; bk.textContent = 'Backup saved'; check(); });
        typed.addEventListener('input', check);
        go.addEventListener('click', () => close('confirm'));
        wrap.append(bk, node('p', 'st-hint', `Then type ${WORD} to confirm.`), typed, go);
        return wrap;
      },
      actions: [{ label: 'Cancel', value: 'cancel' }]
    });
    if (v !== 'confirm') return;
    const r = App.store.apply(lines.map(l => ({ ...l, kind: 'remove' })), 'Cleared all stock (confirmed by typing CLEAR)', { allowNegative: true, rebuilt: true });
    if (!r.ok) { App.ui.notify(r.error, 'error'); return; }
    { const dm = S.get('demo'); S.set({ demo: dm && dm.designs && dm.designs.length ? { lines: [], designs: dm.designs } : null }); } // demo designs stay removable
    App.ui.notify('All stock cleared. See History to undo it with a backup.');
  }

  function moreSection() {
    const { g, card } = group('More options');
    card.append(
      crow('clock', 'Vibrate when something is saved', 'A short buzz on phones that support it', seg('Vibrate on save', [['on', 'On'], ['off', 'Off']], S.get('vibrate') ? 'on' : 'off', v => { S.set({ vibrate: v === 'on' }); if (v === 'on' && navigator.vibrate) navigator.vibrate(25); }))
    );
    card.lastChild.classList.add('wrap');
    return { g };
  }

  /* ---------- screen ---------- */
  const sections = [];
  App.registerSubView({
    id: 'settings', label: 'Settings', icon: 'gear', order: 99,
    title: 'Settings', description: 'Backup, alerts, look of the app and your business details.',
    mount(el) {
      root = node('div', 'st');
      [backupSection(), alertsSection(), appearanceSection(), billingSection(), coloursSection(), dataSection(), moreSection(), aboutSection()]
        .forEach(s => { sections.push(s); root.append(s.g); });
      const foot = node('p', 'st-foot'); foot.append(icon('phone'), 'Stored on this device. Works without internet.');
      root.append(foot);
      el.append(root);
    },
    show() { sections.forEach(s => s.refresh && s.refresh()); }
  });
})();
