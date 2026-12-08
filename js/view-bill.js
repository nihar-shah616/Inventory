/* view-bill.js - billing screens: the "Bill" screen (wholesale entry for a party) and the "Bills" list (inside More).
 * Logic is in billing.js, the paper layout in bill-template.js, party statement / payments in view-party.js.
 * Styles are in css/billing.css. */
(() => {
  'use strict';
  const App = window.App;
  const B = App.billing;
  const { node, icon, button, normalise, $ } = App;
  const ui = App.ui;
  const money = n => App.money(n);

  App.addIcons(
    '<symbol id="i-receipt" viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/></symbol>' +
    '<symbol id="i-share" viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/></symbol>' +
    '<symbol id="i-printer" viewBox="0 0 24 24"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/></symbol>' +
    '<symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></symbol>' +
    '<symbol id="i-rupee" viewBox="0 0 24 24"><path d="M7 5h10M7 9h10M7 5c6 0 6 8 0 8h-1l8 6"/></symbol>'
  );
  App.billUi = {}; // small hooks other files use (view-party.js)

  /* ---------- small helpers ---------- */
  const num = t => { const s = String(t === undefined || t === null ? '' : t).trim().replace(/,/g, ''); if (!s) return NaN; const n = Number(s); return Number.isFinite(n) ? n : NaN; };
  const digitsOnly = i => { const v = i.value.replace(/\D/g, ''); if (v !== i.value) i.value = v; return v; };
  const lineKey = l => App.makeId(l.design, l.colour, l.size);
  const groupKey = l => App.makeId(l.design, l.colour, '');
  function canonColour(text) {
    const t = normalise(App.fixColour(text));
    if (!t) return '';
    const low = t.toLowerCase();
    const pool = Object.values(App.store.items).map(i => i.colour).concat(App.COLOURS);
    const hit = pool.find(c => c.toLowerCase() === low);
    return hit || t.replace(/\w\S*/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
  }
  const field = (label, control, hint) => {
    const w = node('div', 'field'); const l = node('label', '', label); if (control.id) l.htmlFor = control.id;
    w.append(l, control); if (hint) w.append(node('small', 'muted-text', hint)); return w;
  };
  const input = (id, o = {}) => { const i = node('input'); i.id = id; i.autocomplete = 'off'; Object.assign(i, o); return i; };
  const newCustomerId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sizeSort = (a, b) => App.SIZES.indexOf(String(a.size)) - App.SIZES.indexOf(String(b.size));

  /* ---------- draft (kept on the phone so a refresh never loses a half-made bill) ---------- */
  const DKEY = 'shirt-inv-bill-draft';
  const blank = () => ({
    kind: 'invoice', customerId: '', lines: [], discType: 'pct', discValue: '', discTouched: false, paid: 0,
    transport: '', lr: '', vehicle: '', bundles: '', pcsPerBundle: '', agent: '', creditDays: '', note: '', fromChallan: ''
  });
  let draft = { ...blank(), ...(App.read(DKEY, {}) || {}) };
  if (!Array.isArray(draft.lines)) draft.lines = [];
  draft.lines = draft.lines.filter(l => l && l.design && l.colour && l.size && l.qty > 0);
  const saveDraft = () => App.write(DKEY, draft);
  const isInv = () => draft.kind === 'invoice';
  const locked = () => !!draft.fromChallan; // invoice made from a challan: the shirts are fixed, stock already taken
  const party = () => App.customers.get(draft.customerId) || null;

  /* ======================================================================
   * Print, WhatsApp and the bill detail (used by the Bill screen and the Bills list)
   * ====================================================================== */
  function printBill(bill) {
    let host = $('bill-print');
    if (!host) { host = node('div'); host.id = 'bill-print'; document.body.append(host); }
    host.replaceChildren(App.billTemplate.element(bill, B.settings.get()));
    document.body.classList.add('printing-bill');
    const done = () => { document.body.classList.remove('printing-bill'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.addEventListener('pointerdown', done, { once: true, capture: true });
    window.print();
  }
  function whatsapp(bill) {
    const shop = B.settings.get();
    let phone = String(bill.customerPhone || '').replace(/\D/g, '');
    if (phone.length === 11 && phone[0] === '0') phone = phone.slice(1);   // 098765... -> 98765...
    if (phone.length === 10 && shop.countryCode) phone = String(shop.countryCode).replace(/\D/g, '') + phone;
    const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(App.billTemplate.text(bill, shop));
    window.open(url, '_blank', 'noopener');
  }

  const STATUS = {
    paid: ['Paid', 'ok'], owing: ['Owes', 'warn'], cancelled: ['Cancelled', 'bad'], challan: ['Challan', 'info'],
    invoiced: ['Invoiced', 'ok'], returned: ['Returned', 'info']
  };
  function badge(bill) {
    const s = B.statusOf(bill);
    const text = s === 'owing' ? 'Owes ' + money(B.due(bill)) : STATUS[s][0];
    return node('span', 'bill-badge ' + STATUS[s][1], text);
  }
  App.billUi.badge = badge;

  function renderDetail(el, number, opts) {
    const bill = B.get(number);
    if (!bill) { el.replaceChildren(node('p', 'stock-meta', 'That bill could not be found.')); return; }
    const wrap = node('div', 'bill-detail');
    const top = node('div', 'bill-detail-top');
    const back = button('button secondary uxm-target', opts.closeLabel, opts.closeIcon || 'back');
    back.addEventListener('click', opts.onClose);
    top.append(back, badge(bill));
    wrap.append(top);
    if (opts.saved) wrap.append(node('p', 'bill-saved', `${bill.kind === 'challan' ? 'Challan' : 'Invoice'} ${bill.number} saved. ${bill.fromChallan ? 'Stock was already taken off by the challan.' : 'Stock updated.'}`));
    if (bill.problem) wrap.append(node('p', 'error', 'Stock was not updated: ' + bill.problem + ' Cancel this bill, or add stock and reopen the app.'));
    wrap.append(App.billTemplate.element(bill, B.settings.get()));

    const acts = node('div', 'bill-actions');
    const share = button('button primary uxm-target span-2', 'Share (WhatsApp, Gmail...)', 'share');
    share.addEventListener('click', () => App.billShare.share(bill));
    if (bill.kind === 'challan' && bill.status !== 'cancelled' && !bill.invoicedAs && B.remainingLines(bill).length) {
      const conv = button('button primary uxm-target span-2', 'Make invoice from this challan', 'receipt');
      conv.addEventListener('click', () => startInvoiceFromChallan(bill.number));
      acts.append(conv);
    }
    const pdf = button('button secondary uxm-target', 'Export as PDF', 'download');
    pdf.addEventListener('click', () => App.billShare.exportPdf(bill));
    const print = button('button secondary uxm-target', 'Print', 'printer');
    print.addEventListener('click', () => printBill(bill));
    const wa = button('button secondary uxm-target span-2', 'WhatsApp message (text only)', 'share');
    wa.addEventListener('click', () => whatsapp(bill));
    acts.prepend(share);
    acts.append(pdf, print, wa);
    const copy = button('button secondary uxm-target', 'Copy to new bill', 'plus');
    copy.addEventListener('click', () => copyToNewBill(bill.number));
    acts.append(copy);
    if (bill.status !== 'cancelled') {
      const dsp = button('button secondary uxm-target', 'Edit transport / bundles', 'box');
      dsp.addEventListener('click', async () => { if (await editDispatch(bill)) renderDetail(el, number, opts); });
      acts.append(dsp);
      if (!bill.invoicedAs) {
        const ret = button('button secondary uxm-target', bill.kind === 'invoice' ? 'Goods returned' : 'Return shirts', 'undo');
        ret.disabled = !B.remainingLines(bill).length;
        ret.addEventListener('click', async () => { if (await returnDialog(bill)) renderDetail(el, number, opts); });
        acts.append(ret);
      }
      const cancel = button('button secondary danger uxm-target', bill.kind === 'challan' ? 'Cancel challan' : 'Cancel invoice', 'x');
      cancel.disabled = !!bill.invoicedAs;
      cancel.addEventListener('click', async () => { if (await cancelDialog(bill)) renderDetail(el, number, opts); });
      acts.append(cancel);
      if (bill.invoicedAs) acts.append(node('p', 'muted-text span-2', `This challan became invoice ${bill.invoicedAs}. Return or cancel on that invoice.`));
    }
    wrap.append(acts);
    el.replaceChildren(wrap);
    window.scrollTo(0, 0);
  }
  App.billUi.renderDetail = renderDetail;

  async function returnDialog(bill) {
    const left = B.remainingLines(bill);
    const form = node('div', 'return-form');
    const inputs = {};
    left.forEach(l => {
      const row = node('div', 'return-row');
      const lab = node('label', '', `Design ${l.design} · ${l.colour} · size ${l.size}`);
      const sub = node('small', 'muted-text', `${l.qty} on this bill`);
      const i = input('ret-' + lineKey(l), { type: 'text', inputMode: 'numeric', placeholder: '0' });
      lab.htmlFor = i.id;
      i.addEventListener('input', () => digitsOnly(i));
      inputs[lineKey(l)] = i;
      const text = node('div'); text.append(lab, sub);
      row.append(text, i);
      form.append(row);
    });
    const msg = node('p', 'error'); msg.hidden = true; msg.setAttribute('role', 'alert');
    form.append(msg);
    for (;;) {
      const v = await ui.dialog({
        title: bill.kind === 'invoice' ? 'Goods returned' : 'Return shirts',
        text: 'Enter how many come back. They go back into stock' + (bill.kind === 'invoice' ? ' and the shop gets credit.' : '.'), content: form,
        actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save return', value: 'ok', kind: 'primary' }]
      });
      if (v !== 'ok') return false;
      const q = {}; Object.keys(inputs).forEach(k => { q[k] = inputs[k].value; });
      const r = B.addReturn(bill.number, q);
      if (!r.ok) { msg.textContent = r.error; msg.hidden = false; continue; }
      ui.notify(bill.kind === 'invoice' ? `Goods returned ${r.ref}: ${money(r.value)}. Shirts back in stock.` : 'Shirts back in stock.');
      return true;
    }
  }

  async function cancelDialog(bill) {
    const due = bill.kind === 'invoice' ? Math.max(0, B.r2(bill.total - bill.paid - B.returnedValue(bill))) : 0;
    let text = 'The shirts go back into stock (once) and it is marked cancelled.';
    if (bill.customerId && due > 0) text += ` ${money(due)} is taken off what the shop owes.`;
    if (bill.paid > 0) text += ` The ${money(bill.paid)} paid at billing is not paid back by the app. Do that yourself.`;
    if (B.allocFor(bill.number) > 0) text += ' Payments matched to this bill stay on the shop\'s account; cancel them from its statement if they were a mistake.';
    if (!(await ui.confirm(`Cancel ${bill.number}?`, text, 'Cancel it', true))) return false;
    const r = B.cancel(bill.number);
    if (!r.ok) { ui.notify(r.error, 'error'); return false; }
    ui.notify('Cancelled. Shirts are back in stock.');
    return true;
  }

  /* ======================================================================
   * Party picker with quick add (a party is always required)
   * ====================================================================== */
  /** Returns the chosen party (a customers record) or undefined when cancelled. title/hint can be changed by callers. */
  async function pickParty(title) {
    let chosen;
    await ui.dialog({
      title: title || 'Which shop is this for?',
      content: close => {
        const wrap = node('div', 'bill-form');
        const q = input('pk-q', { type: 'search', placeholder: 'Search shop, contact, phone or GSTIN' });
        const list = node('div', 'pick-list');
        const pick = c => { chosen = c; close('picked'); };
        const draw = () => {
          const t = q.value.trim().toLowerCase();
          const all = App.customers.list().sort((a, b) => a.name.localeCompare(b.name))
            .filter(c => !t || c.name.toLowerCase().includes(t) || (c.phone || '').includes(t) || (c.contact || '').toLowerCase().includes(t)
              || (c.gst || '').toLowerCase().includes(t) || App.customers.addressText(c).toLowerCase().includes(t));
          list.replaceChildren();
          all.slice(0, 30).forEach(c => {
            const r = button('pick-row uxm-target', '');
            const owes = Number(c.balance) || 0;
            r.append(node('strong', '', c.name), node('span', '', [c.contact, c.phone, owes > 0 ? 'owes ' + money(owes) : ''].filter(Boolean).join(' · ') || 'No phone'));
            const ad = [c.gst ? 'GSTIN ' + c.gst : '', App.customers.addressLines(c).join(', ')].filter(Boolean).join(' · ');
            if (ad) r.append(node('span', '', ad));
            r.addEventListener('click', () => pick(c));
            list.append(r);
          });
          if (!all.length) list.append(node('p', 'muted-text', App.customers.list().length ? 'No shop matches. Add it below.' : 'No shops yet. Add the first one below.'));
          if (all.length > 30) list.append(node('p', 'muted-text', 'Type to narrow the list.'));
        };
        q.addEventListener('input', draw);
        q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const first = list.querySelector('.pick-row'); if (first) first.click(); } });
        draw();

        const add = node('div', 'quick-add');
        add.append(node('strong', '', 'Quick add a new shop'));
        const nm = input('qa-name', { placeholder: 'Shop name', maxLength: 80 });
        const ct = input('qa-contact', { placeholder: 'Contact person (optional)', maxLength: 60 });
        const ph = input('qa-phone', { placeholder: 'Phone', inputMode: 'tel', maxLength: 20 });
        const gs = input('qa-gst', { placeholder: 'GSTIN (optional)', maxLength: 15 }); gs.style.textTransform = 'uppercase';
        const ad = node('textarea'); ad.id = 'qa-address'; ad.rows = 2; ad.maxLength = 200; ad.placeholder = 'Address (optional)'; ad.setAttribute('aria-label', 'Address');
        const qp = node('div', 'pair');
        const ar = input('qa-area', { placeholder: 'City / area', maxLength: 60 });
        const pn = input('qa-pin', { placeholder: 'Pincode', inputMode: 'numeric', maxLength: 6 });
        pn.addEventListener('input', () => digitsOnly(pn));
        qp.append(ar, pn);
        const err = node('p', 'error'); err.hidden = true;
        const go = button('button primary uxm-target', 'Add and use', 'plus');
        const doAdd = () => {
          const name = normalise(nm.value), phone = normalise(ph.value), gst = normalise(gs.value).toUpperCase();
          if (!name) { err.textContent = 'Enter the shop name.'; err.hidden = false; nm.focus(); return; }
          if (phone && !/^[0-9+() -]{6,20}$/.test(phone)) { err.textContent = 'The phone number should only have digits, spaces, + or brackets.'; err.hidden = false; return; }
          if (gst && !/^[0-9A-Z]{15}$/.test(gst)) { err.textContent = 'A GSTIN has 15 letters and numbers.'; err.hidden = false; gs.focus(); return; }
          const pincode = pn.value.trim();
          if (pincode && !/^\d{6}$/.test(pincode)) { err.textContent = 'A pincode has 6 digits.'; err.hidden = false; pn.focus(); return; }
          const address = ad.value.split(/\r?\n/).map(normalise).filter(Boolean).join('\n');
          const c = { id: newCustomerId(), name, contact: normalise(ct.value), phone, gst, address, area: normalise(ar.value), pincode, balance: 0 };
          if (!App.customers.put(c)) { err.textContent = 'Could not save. Check that phone storage is not full.'; err.hidden = false; return; }
          pick(App.customers.get(c.id));
        };
        go.addEventListener('click', doAdd);
        [[nm, ct], [ct, ph], [ph, gs], [gs, ad], [ar, pn]].forEach(([a, b]) => a.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); b.focus(); } }));
        pn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
        add.append(nm, ct, ph, gs, ad, qp, err, go);
        wrap.append(q, list, add);
        return wrap;
      },
      actions: [{ label: 'Cancel', value: 'cancel' }]
    });
    return chosen;
  }
  App.billUi.pickParty = pickParty;

  /* ======================================================================
   * The Bill screen
   * ====================================================================== */
  let root, formEl, savedEl;
  let designIn, colourIn, rateIn, eachIn, designHint, rateHint, colourChips, sizeBox, compMsg, colourList, compEl, sugPanel, sugList, sugStatus;
  let linesEl, totalsEl, barPieces, barTotal, saveBtn, custBtn, custInfo, discIn, discKind, paidIn, formMsg, banner, details, detailIns = {};
  const sizeCells = {};
  let rateTouched = false, expanded = '';

  App.registerView({
    id: 'bill', label: 'Bill', icon: 'receipt', order: 25,
    title: 'New bill', description: 'Pick the shop, add the shirts, save.',
    mount(el) {
      root = el;
      B.reconcile();
      formEl = buildForm();
      savedEl = node('div', 'panel bill-saved-panel'); savedEl.hidden = true;
      el.append(formEl, savedEl);
      refreshAll();
    },
    show() { if (!savedEl.hidden) return; refreshAll(); }
  });
  App.billRefresh = () => { if (root && formEl) refreshAll(); };
  const visible = () => root && !root.hidden && !formEl.hidden;
  App.on('changed', () => { if (visible()) { updateComposer(); renderLines(); recalc(); } });
  App.on('records-synced', () => { if (visible()) updateParty(); });

  /** Start an invoice from a challan: the shirts are fixed (stock was taken at challan time). */
  function startInvoiceFromChallan(number) {
    const ch = B.get(number);
    if (!ch) return;
    const p = App.customers.get(ch.customerId);
    if (!p) { ui.notify('The shop on this challan is no longer saved.', 'error'); return; }
    draft = { ...blank(), kind: 'invoice', customerId: p.id, fromChallan: number,
      lines: B.remainingLines(ch).map(l => ({ design: l.design, name: l.name || '', colour: l.colour, size: l.size, qty: l.qty, rate: l.rate, auto: false })),
      transport: ch.transport || '', lr: ch.lr || '', vehicle: ch.vehicle || '', bundles: ch.bundles || '', pcsPerBundle: ch.pcsPerBundle || '', agent: ch.agent || '' };
    applyPartyDefaults(true);
    saveDraft();
    if (savedEl && !savedEl.hidden) { savedEl.hidden = true; formEl.hidden = false; }
    ui.show('bill');
    refreshAll();
  }

  /** "Copy to new bill": same shop, shirts and rates go into a fresh draft (works on active and cancelled bills).
   *  Live stock is checked; sizes that are short are named so they can be changed before saving. */
  async function copyToNewBill(number) {
    const src = B.get(number);
    if (!src) return;
    if (draft.lines.length > 0 && !(await App.ui.confirm('Replace current draft?', 'You have an unsaved bill open. Replace it with a copy of this bill?', 'Replace'))) return;
    const p = App.customers.get(src.customerId);
    draft = { ...blank(), kind: src.kind === 'challan' ? 'challan' : 'invoice', customerId: p ? p.id : '',
      ...(src.kind === 'challan' ? {} : { discType: src.discType || 'pct', discValue: src.discValue ? String(src.discValue) : '', discTouched: !!src.discValue }),
      lines: (src.lines || []).filter(l => l && l.qty > 0).map(l => ({ design: l.design, name: l.name || '', colour: l.colour, size: l.size, qty: l.qty, rate: l.rate, auto: false })) };
    saveDraft();
    if (savedEl && !savedEl.hidden) { savedEl.hidden = true; formEl.hidden = false; }
    ui.show('bill'); refreshAll();
    const short = draft.lines.filter(l => { const it = App.store.items[App.makeId(l.design, l.colour, l.size)]; return !it || it.qty < l.qty; });
    const problems = [];                          // one message only, so one warning never hides the other
    if (!p) problems.push('The shop on that bill is no longer saved. Choose a shop.');
    if (short.length) {
      const names = short.slice(0, 3).map(l => `${l.design} ${l.colour} size ${l.size}`).join(', ') + (short.length > 3 ? ` and ${short.length - 3} more` : '');
      problems.push(`Not enough stock for: ${names}. Change those before saving.`);
    }
    if (problems.length) ui.notify('Copied. ' + problems.join(' '), 'error', { duration: 9000 });
    else ui.notify('Copied to a new bill. Check it and save.');
  }

  /** Small dialog to change transport, bundles and notes on a saved bill. Money and stock are never touched. */
  async function editDispatch(bill) {
    const defs = [['transport', 'Transport name'], ['lr', 'LR / lorry receipt no.'], ['vehicle', 'Vehicle no.'], ['agent', 'Agent / broker'],
      ['pcsPerBundle', 'Pieces per bundle'], ['bundles', 'Total bundles / cartons'], ['note', 'Notes']];
    const ins = {};
    const answer = await ui.dialog({
      title: 'Edit transport / bundles',
      text: 'Only these details change. Shirts, stock, totals and what the shop owes stay the same.',
      content: () => {
        const w = node('div', 'dispatch-form');
        defs.forEach(([k, label]) => {
          const i = node('input'); i.id = 'dsp-' + k; i.autocomplete = 'off'; i.maxLength = k === 'note' ? 200 : 60; i.value = bill[k] ? String(bill[k]) : '';
          if (k === 'pcsPerBundle' || k === 'bundles') i.inputMode = 'numeric';
          ins[k] = i; w.append(field(label, i));
        });
        return w;
      },
      actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Save', value: 'save', kind: 'primary' }]
    });
    if (answer !== 'save') return false;
    const vals = {}; defs.forEach(([k]) => { vals[k] = ins[k].value; });
    const r = B.updateDispatch(bill.number, vals);
    if (!r.ok) { ui.notify(r.error, 'error'); return false; }
    ui.notify('Details saved.');
    return true;
  }

  /** Open the Bill screen in a mode. The side menu (Bill > Invoice / Challan), Home and the Bills list all use this.
   *  mode: 'invoice' | 'challan'. Same composer and logic; only draft.kind changes. A half-made invoice-from-challan is dropped if
   *  the user asks for a challan; asking for an invoice keeps it. App.billUi.mode() tells which one is open. */
  App.billUi.open = mode => {
    mode = mode === 'challan' ? 'challan' : 'invoice';
    if (locked() && mode === 'challan') draft = { ...blank(), kind: 'challan' };
    else if (!locked()) draft.kind = mode;
    saveDraft();
    if (savedEl && !savedEl.hidden) { savedEl.hidden = true; formEl.hidden = false; }
    ui.show('bill'); refreshAll();
  };
  App.billUi.mode = () => draft.kind;

  /** Start a new invoice for a party (from the party statement). */
  App.billUi.newFor = partyId => {
    if (!locked() && !draft.lines.length) { draft = { ...blank(), kind: 'invoice', customerId: partyId }; applyPartyDefaults(true); saveDraft(); }
    else if (!draft.customerId) { draft.customerId = partyId; applyPartyDefaults(false); saveDraft(); }
    if (savedEl && !savedEl.hidden) { savedEl.hidden = true; formEl.hidden = false; }
    ui.show('bill'); refreshAll();
  };

  function buildForm() {
    const panel = node('div', 'panel bill-panel');

    // No header row: the Invoice / Challan choice is in the side menu (drawer.js), All bills is More > Bills in that menu,
    // and the business / billing details are in Settings.
    banner = node('div', 'bill-banner'); banner.hidden = true;

    /* party */
    custBtn = button('bill-customer uxm-target', '');
    custBtn.addEventListener('click', async () => {
      const c = await pickParty();
      if (!c) return;
      const changed = draft.customerId !== c.id;
      draft.customerId = c.id;
      if (changed) applyPartyDefaults(false);
      saveDraft(); updateParty(); onDesign(); renderLines(); recalc();
    });
    custInfo = node('small', 'muted-text bill-custinfo');

    /* composer */
    compEl = node('div', 'bill-comp');
    designIn = input('b-design', { type: 'text', inputMode: 'numeric', placeholder: 'e.g. 5678', maxLength: 20 });
    designIn.setAttribute('role', 'combobox'); designIn.setAttribute('aria-autocomplete', 'list'); designIn.setAttribute('aria-controls', 'b-sug'); designIn.setAttribute('aria-expanded', 'false');
    // Suggestions: designs that are IN STOCK and start with what was typed, each with its stock colours (tap a colour = design + colour).
    sugPanel = node('div', 'dsug-panel'); sugPanel.id = 'b-sug'; sugPanel.hidden = true; sugPanel.setAttribute('role', 'group'); sugPanel.setAttribute('aria-label', 'Designs in stock');
    sugStatus = node('p', 'dsug-status'); sugStatus.setAttribute('role', 'status'); sugStatus.setAttribute('aria-live', 'polite');
    sugList = node('div', 'dsug-list');
    sugPanel.append(sugStatus, sugList);
    sugPanel.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keep the keyboard open while tapping
    designHint = node('small', 'muted-text bill-hint');
    colourIn = input('b-colour', { type: 'text', placeholder: 'e.g. Red', maxLength: 30 });
    colourList = node('datalist'); colourList.id = 'bill-colours';
    fillColourList('');
    colourIn.setAttribute('list', 'bill-colours');
    colourChips = node('div', 'bill-chips');
    rateIn = input('b-rate', { type: 'text', inputMode: 'decimal', placeholder: 'Rate ₹' });
    rateHint = node('small', 'muted-text');
    const pair = node('div', 'pair');
    pair.append(field('Design', designIn), field('Colour', colourIn));
    const rateField = field('Wholesale rate (₹)', rateIn); rateField.append(rateHint);

    /* size run: same qty across sizes */
    eachIn = input('b-each', { type: 'text', inputMode: 'numeric', value: '1', maxLength: 4 });
    eachIn.setAttribute('aria-label', 'Pieces per size');
    eachIn.addEventListener('input', () => digitsOnly(eachIn));
    eachIn.addEventListener('focus', () => eachIn.select());
    const runRow = node('div', 'bill-run');
    const runLab = node('label', '', 'Pieces in each size'); runLab.htmlFor = 'b-each';
    const runTop = node('div', 'bill-run-top'); runTop.append(runLab, eachIn);
    const runChips = node('div', 'bill-chips');
    [['All sizes', App.SIZES], ['2 to 12', ['2', '3', '4', '5', '6', '8', '10', '12']], ['1 to 6', ['1', '2', '3', '4', '5', '6']], ['8 to 16', ['8', '10', '12', '14', '16']]].forEach(([t, sizes]) => {
      const b = button('suggestion uxm-target', t);
      b.addEventListener('click', () => fillRun(sizes));
      runChips.append(b);
    });
    const clr = button('suggestion uxm-target', 'Clear');
    clr.addEventListener('click', () => { App.SIZES.forEach(s => { sizeCells[s].qty.value = ''; }); updateComposer(); });
    runChips.append(clr);
    runRow.append(runTop, runChips);

    sizeBox = node('div', 'bill-sizes');
    App.SIZES.forEach(sz => {
      const cell = node('div', 'bsize');
      const lab = button('bsize-label', sz); lab.setAttribute('aria-label', `Size ${sz}: tap to set the quantity above, tap again to clear`);
      const qty = node('input'); qty.type = 'text'; qty.inputMode = 'numeric'; qty.autocomplete = 'off'; qty.placeholder = '0';
      qty.setAttribute('aria-label', 'Quantity for size ' + sz);
      const cap = node('span', 'bsize-cap', '');
      qty.addEventListener('input', () => { digitsOnly(qty); updateComposer(); });
      qty.addEventListener('focus', () => qty.select());
      lab.addEventListener('click', () => {
        const each = Math.floor(num(eachIn.value)) || 1;
        qty.value = Number(qty.value) === each ? '' : String(each); updateComposer();
      });
      cell.append(lab, qty, cap);
      sizeBox.append(cell);
      sizeCells[sz] = { cell, qty, cap };
    });
    compMsg = node('p', 'error bill-warn'); compMsg.hidden = true; compMsg.setAttribute('role', 'alert');
    const addBtn = button('button primary uxm-target bill-add', 'Add to bill', 'plus');
    addBtn.addEventListener('click', addLine);
    compEl.append(colourList, pair, sugPanel, designHint, colourChips, rateField,
      node('div', 'label bill-sizes-label', 'Sizes: tap a size for the quantity above, or type'), runRow, sizeBox, compMsg, addBtn);

    designIn.addEventListener('input', () => { digitsOnlyLoose(designIn); showSuggestions(); onDesign(); });
    designIn.addEventListener('change', onDesign);
    designIn.addEventListener('focus', () => { designIn.select(); });
    designIn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== designIn) hideSuggestions(); }, 150));
    designIn.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !sugPanel.hidden) { e.preventDefault(); e.stopPropagation(); hideSuggestions(); return; }
      if (sugPanel.hidden) return;
      const heads = [...sugList.querySelectorAll('.dsug')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!heads.length) return;
        e.preventDefault();
        sugHi = e.key === 'ArrowDown' ? Math.min(heads.length - 1, sugHi + 1) : Math.max(0, sugHi - 1);
        heads.forEach((h, i) => h.classList.toggle('hi', i === sugHi));
        heads[sugHi].scrollIntoView({ block: 'nearest' });
        sugStatus.textContent = `Design ${heads[sugHi].dataset.design} selected. Press Enter to use it.`;
      } else if (e.key === 'Enter' && sugHi >= 0 && heads[sugHi]) {
        e.preventDefault(); e.stopPropagation(); pickDesign(heads[sugHi].dataset.design);
      }
    });
    colourIn.addEventListener('input', updateComposer);
    colourIn.addEventListener('change', () => { colourIn.value = canonColour(colourIn.value); refreshRate(); onDesign(); });
    colourIn.addEventListener('focus', () => colourIn.select());
    rateIn.addEventListener('input', () => { rateTouched = true; });
    rateIn.addEventListener('focus', () => rateIn.select());
    compEl.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target === eachIn) return;
      e.preventDefault();
      if (e.target === colourIn) colourIn.value = canonColour(colourIn.value);
      const order = [designIn, colourIn, rateIn, ...App.SIZES.map(s => sizeCells[s].qty)].filter(i => !i.closest('[hidden]'));
      const idx = order.indexOf(e.target);
      if (idx >= 0 && idx < order.length - 1) order[idx + 1].focus(); else addLine();
    });

    /* lines */
    linesEl = node('div', 'bill-lines');

    /* extra details (transport etc.) */
    details = node('details', 'bill-more');
    details.append(node('summary', '', 'Transport, bundles, agent and notes'));
    const dbox = node('div', 'bill-details');
    const mk = (key, label, o = {}) => {
      const i = input('bd-' + key, { maxLength: 80, ...o });
      i.addEventListener('input', () => { if (o.inputMode === 'numeric') digitsOnly(i); draft[key] = i.value; saveDraft(); recalc(); });
      detailIns[key] = i; return field(label, i);
    };
    const p1 = node('div', 'pair'); p1.append(mk('transport', 'Transport name'), mk('lr', 'LR / lorry receipt no.'));
    const p2 = node('div', 'pair'); p2.append(mk('vehicle', 'Vehicle no.'), mk('agent', 'Agent / broker'));
    const p3 = node('div', 'pair'); p3.append(mk('pcsPerBundle', 'Pieces per bundle', { inputMode: 'numeric', maxLength: 5 }), mk('bundles', 'Total bundles / cartons', { inputMode: 'numeric', maxLength: 5 }));
    const p4 = node('div', 'pair'); p4.append(mk('creditDays', 'Credit days (this bill)', { inputMode: 'numeric', maxLength: 3 }));
    dbox.append(p1, p2, p3, p4, mk('note', 'Notes', { maxLength: 200 }));
    details.append(dbox);

    /* totals */
    totalsEl = node('div', 'bill-totals');
    discKind = node('div', 'bill-seg bill-seg-small'); discKind.setAttribute('role', 'group'); discKind.setAttribute('aria-label', 'Discount type');
    [['pct', '%'], ['amt', '₹']].forEach(([k, t]) => {
      const b = button('bill-seg-btn uxm-target', t); b.dataset.k = k;
      b.addEventListener('click', () => { draft.discType = k; draft.discTouched = true; saveDraft(); recalc(); });
      discKind.append(b);
    });
    discIn = input('b-disc', { type: 'text', inputMode: 'decimal', placeholder: '0' });
    discIn.addEventListener('input', () => { draft.discValue = discIn.value; draft.discTouched = true; saveDraft(); recalc(); });
    // Wholesale: no advance and no payment at billing. Every invoice is on credit; payments are recorded later from the party statement.
    paidIn = input('b-paid', { type: 'text' }); // not shown; kept so older code paths still work
    const payBox = node('div', 'inv-only bill-pay');
    const dr = node('div', 'bill-disc'); dr.append(field('Discount', discIn), discKind);
    payBox.append(dr);
    const summary = node('div', 'bill-summary');
    totalsEl.append(payBox, summary);
    totalsEl.summary = summary;

    formMsg = node('p', 'error bill-warn'); formMsg.hidden = true; formMsg.setAttribute('role', 'alert');

    /* sticky save bar */
    const foot = node('div', 'entry-foot bill-foot');
    const sum = node('dl', 'batch-summary');
    const dt = node('dt'); barPieces = node('span', '', '0 pcs'); dt.append(barPieces);
    const dd = node('dd'); barTotal = node('strong', '', '₹0'); dd.append(barTotal);
    sum.append(dt, dd);
    saveBtn = button('button primary uxm-target', 'Save invoice', 'check');
    saveBtn.addEventListener('click', save);
    foot.append(sum, saveBtn);

    const body = node('div', 'entry-body bill-body');
    body.append(banner, custBtn, custInfo, compEl, node('h3', 'bill-h', 'On this bill'), linesEl, details, totalsEl, formMsg);
    panel.append(body, foot);
    return panel;
  }

  function digitsOnlyLoose(i) { const v = i.value.replace(/[^A-Za-z0-9-]/g, ''); if (v !== i.value) i.value = v; }

  /** Discount and rates that come with a party. fresh = replace what was there. */
  function applyPartyDefaults(fresh) {
    const p = party();
    if (!p) return;
    if (fresh || !draft.discTouched) {
      if (Number(p.disc) > 0) { draft.discType = 'pct'; draft.discValue = String(p.disc); }
      else if (!draft.discTouched) draft.discValue = '';
    }
    if (!draft.creditDays && p.credit) draft.creditDays = '';
    // lines whose rate was filled in automatically follow the new party's rate
    draft.lines.forEach(l => {
      if (l.auto === false) return;
      const r = B.rateFor(p, l.design, l.colour);
      if (r) { l.rate = r.rate; l.auto = true; }
    });
  }

  function refreshAll() {
    formEl.querySelectorAll('.inv-only').forEach(e => { e.hidden = !isInv(); });
    compEl.hidden = locked();
    saveBtn.lastChild.textContent = isInv() ? 'Save invoice' : 'Save challan';
    if (ui.activeView() === 'bill') {
      $('page-title').textContent = locked() ? 'Invoice from challan' : isInv() ? 'New invoice' : 'New challan';
      $('page-description').textContent = isInv() ? 'Pick the shop, add the shirts, save. Stock goes down now.' : 'Shirts going out first, bill later. Stock goes down now.';
    }
    banner.hidden = !locked();
    if (locked()) {
      banner.replaceChildren(node('span', '', `Invoice for challan ${draft.fromChallan}. The shirts left stock when the challan was made, so they are not taken off again. You can change rates, discount and details.`));
      const drop = button('text-button uxm-target', 'Do not convert');
      drop.addEventListener('click', () => { draft = { ...blank() }; saveDraft(); refreshAll(); });
      banner.append(drop);
    }
    hideSuggestions();
    Object.keys(detailIns).forEach(k => { if (document.activeElement !== detailIns[k]) detailIns[k].value = draft[k] || ''; });
    discIn.value = draft.discValue || '';
    updateParty(); onDesign(); renderLines(); recalc();
  }

  function updateParty() {
    const c = party();
    if (!c && draft.customerId) draft.customerId = '';
    custBtn.replaceChildren(icon('user'));
    custBtn.classList.toggle('missing', !c);
    const t = node('span', 'bill-cust-text');
    t.append(node('small', '', isInv() ? 'Invoice to (party)' : 'Deliver to (party)'), node('strong', '', c ? c.name : 'Tap to choose the shop'));
    custBtn.append(t, node('span', 'design-edit', c ? 'Change' : 'Choose'));
    if (!c) { custInfo.textContent = ''; custInfo.hidden = true; return; }
    const owes = Number(c.balance) || 0;
    const bits = [owes > 0 ? `Already owes ${money(owes)}` : 'Nothing owed so far'];
    if (c.contact) bits.push(c.contact);
    if (c.gst) bits.push('GSTIN ' + c.gst);
    const st = B.stateOf(c.state, c.gst); if (st) bits.push(st);
    if (c.credit) bits.push(`${c.credit} days credit`);
    if (Number(c.disc) > 0) bits.push(`usual discount ${c.disc}%`);
    if (Object.keys(App.customers.ratesOf(c)).length) bits.push('has own rates');
    custInfo.textContent = bits.join(' · ');
    custInfo.hidden = false;
  }

  /* ----- composer ----- */
  function defaultRate(design, colour) {
    const r = B.rateFor(party(), design, colour);
    return r;
  }
  /** Rate for the current design + colour (the colour decides which wholesale rate applies). */
  function refreshRate() {
    const design = normalise(designIn.value), colour = canonColour(colourIn.value);
    const r = design ? defaultRate(design, colour) : null;
    if (!rateTouched || !design) { rateIn.value = r ? r.rate : ''; rateTouched = false; }
    const wr = design ? App.designRecord(design, colour) : null;
    rateHint.textContent = r ? (r.own ? `This shop's own rate. Wholesale rate: ${wr && wr.price != null ? money(wr.price) : 'not set'}` : 'Wholesale rate from Designs') : (design ? 'No rate saved. Type it.' : '');
  }
  /* ----- design suggestions (in stock only) ----- */
  let sugIdx = null, sugHi = -1, sugOn = false;
  const dirtySug = () => { sugIdx = null; };
  App.on('changed', dirtySug); App.on('extras-changed', dirtySug); App.on('records-synced', dirtySug);
  /** Built once per change, not per key: { nums: sorted design numbers with stock, by: Map design -> {total, colours: Map colour -> pieces} } */
  function stockIndex() {
    if (sugIdx) return sugIdx;
    const by = new Map();
    for (const i of Object.values(App.store.items)) {
      if (!(i.qty > 0)) continue;
      let d = by.get(i.design);
      if (!d) { d = { total: 0, colours: new Map() }; by.set(i.design, d); }
      d.total += i.qty; d.colours.set(i.colour, (d.colours.get(i.colour) || 0) + i.qty);
    }
    const nums = [...by.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return (sugIdx = { nums, by });
  }
  function hideSuggestions() { sugPanel.hidden = true; designIn.setAttribute('aria-expanded', 'false'); sugHi = -1; sugOn = false; }
  function rateText(design) {
    const ps = [...new Set(App.designColours(design).map(r => r.price).filter(p => p !== null && p !== undefined && p !== '').map(Number))].sort((a, b) => a - b);
    return !ps.length ? '' : ps.length === 1 ? money(ps[0]) : `${money(ps[0])} to ${money(ps[ps.length - 1])}`;
  }
  function showSuggestions() {
    const q = normalise(designIn.value).toLowerCase();
    if (!q) { hideSuggestions(); return; }
    const ix = stockIndex();
    const hits = [];
    for (const n of ix.nums) { if (n.toLowerCase().startsWith(q)) { hits.push(n); if (hits.length >= 8) break; } }
    sugList.replaceChildren(); sugHi = -1; sugOn = true;
    sugPanel.hidden = false; designIn.setAttribute('aria-expanded', 'true');
    if (!hits.length) {
      sugStatus.textContent = `Nothing in stock starts with ${designIn.value.trim()}`;
      sugList.append(node('p', 'muted-text dsug-none', 'You can still type the design and colour yourself.'));
      return;
    }
    sugStatus.textContent = `${hits.length} ${App.plural(hits.length, 'design')} in stock that ${hits.length === 1 ? 'starts' : 'start'} with ${designIn.value.trim()}`;
    hits.forEach(n => {
      const d = ix.by.get(n);
      const row = node('div', 'dsug'); row.dataset.design = n;
      const head = button('dsug-head uxm-target', '');
      const rt = rateText(n);
      head.append(node('strong', '', 'Design ' + n), node('span', 'dsug-meta', `${d.total} in stock` + (rt ? ' · ' + rt : '')));
      head.addEventListener('click', () => pickDesign(n));
      const chips = node('div', 'dsug-chips');
      [...d.colours.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([c, pcs]) => {
        const b = button('suggestion colour-chip uxm-target', '');
        if (App.colourSwatch) b.append(App.colourSwatch(c, 'sm'));
        b.append(node('span', '', `${c} · ${pcs}`));
        b.addEventListener('click', () => pickDesign(n, c));
        chips.append(b);
      });
      row.append(head, chips);
      sugList.append(row);
    });
  }
  /** Tap a design = fill Design, go to Colour. Tap a colour chip = fill both, load the rate, go to the sizes. */
  function pickDesign(n, colour) {
    designIn.value = n; hideSuggestions();
    colourIn.value = colour || '';
    rateTouched = false;
    onDesign();
    if (colour) { colourIn.value = colour; refreshRate(); updateHint(n, App.designColours(n), null); updateComposer(); sizeCells[App.SIZES[0]].qty.focus(); }
    else if (!normalise(colourIn.value)) colourIn.focus(); else { sizeCells[App.SIZES[0]].qty.focus(); }
  }
  /** Colour box suggestions: this design's in-stock colours first, then every other colour. */
  function fillColourList(design) {
    colourList.replaceChildren();
    const first = design && stockIndex().by.get(design) ? [...stockIndex().by.get(design).colours.keys()] : [];
    const seen = new Set();
    [...first, ...(App.colourPool ? App.colourPool() : App.COLOURS)].forEach(c => {
      if (!c || seen.has(c.toLowerCase())) return; seen.add(c.toLowerCase());
      const o = node('option'); o.value = c; colourList.append(o);
    });
  }
  /** Plain-words hint under the design box. */
  function updateHint(design, recs, cols) {
    if (!design) { designHint.textContent = ''; return; }
    const colour = canonColour(colourIn.value);
    const inStock = stockIndex().by.has(design);
    const rec = colour ? App.designRecord(design, colour) : null;
    const count = cols ? cols.length : 0;
    if (!sugPanel.hidden && !inStock && !recs.length) { designHint.textContent = ''; return; } // still typing: the list above helps
    if (colour ? rec : recs.length) {
      designHint.textContent = colour ? App.designLabel(design, colour)
        : `${App.designLabel(design)} · ${count ? count + (count === 1 ? ' colour' : ' colours') + ', tap one below' : 'Colour not set, type one below'}`;
    } else if (inStock) designHint.textContent = 'In stock, no rate saved. Type the rate.';
    else designHint.textContent = 'Not in your Designs list. Type the rate yourself.';
  }

  function onDesign() {
    const design = normalise(designIn.value);
    const recs = design ? App.designColours(design) : [];
    // Colours: the ones in stock for this number, plus the colours saved in Designs. Tap one; each shows its photo and rate.
    const cols = [...new Set([
      ...Object.values(App.store.items).filter(i => i.design === design && i.qty > 0).map(i => i.colour),
      ...recs.map(r => App.designColour(r))
    ].filter(Boolean))];
    updateHint(design, recs, cols);
    fillColourList(design);
    colourChips.replaceChildren();
    cols.forEach(c => {
      const b = button('suggestion colour-chip uxm-target', '');
      const rec = App.designRecord(design, c);
      if (App.colourSwatch) b.append(App.colourSwatch(c, 'sm'));
      if (rec && rec.photo) { const im = node('img'); im.src = rec.photo; im.alt = ''; b.append(im); }
      const r = B.rateFor(party(), design, c);
      b.append(node('span', '', c + (r ? ' · ' + money(r.rate) : '')));
      b.addEventListener('click', () => { colourIn.value = c; refreshRate(); updateHint(design, recs, cols); updateComposer(); (sizeCells[App.SIZES[0]].qty).focus(); });
      colourChips.append(b);
    });
    if (cols.length === 1 && document.activeElement === designIn && !normalise(colourIn.value)) colourIn.value = cols[0];
    refreshRate();
    updateComposer();
  }

  function draftQty(design, colour, size) {
    const k = App.makeId(design, colour, size);
    return draft.lines.filter(l => lineKey(l) === k).reduce((s, l) => s + l.qty, 0);
  }

  function availOf(design, colour, sz) { return B.stockOf(design, colour, sz) - draftQty(design, colour, sz); }

  function updateComposer() {
    if (locked()) return [];
    const design = normalise(designIn.value), colour = canonColour(colourIn.value);
    const warns = [];
    App.SIZES.forEach(sz => {
      const c = sizeCells[sz];
      const q = Number(c.qty.value) || 0;
      let text = '';
      let short = false;
      if (design && colour) {
        const avail = availOf(design, colour, sz);
        text = avail > 0 ? (draftQty(design, colour, sz) > 0 ? avail + ' left' : avail + ' in stock') : 'none';
        if (q > avail) { short = true; warns.push(avail > 0 ? `Size ${sz}: only ${avail} left.` : `Size ${sz}: none in stock.`); }
        c.cell.classList.toggle('empty', avail <= 0);
      } else c.cell.classList.remove('empty');
      c.cap.textContent = text;
      c.cell.classList.toggle('short', short);
      c.cell.classList.toggle('has', q > 0);
    });
    compMsg.textContent = warns.join(' ');
    compMsg.hidden = !warns.length;
    return warns;
  }

  /** Put the "pieces in each size" number into every size of the run that has enough stock. */
  function fillRun(sizes) {
    const design = normalise(designIn.value), colour = canonColour(colourIn.value);
    if (!design || !colour) { compMsg.textContent = 'Choose the design and colour first, then fill the sizes.'; compMsg.hidden = false; return; }
    const each = Math.floor(num(eachIn.value)) || 1;
    const skipped = [];
    sizes.forEach(sz => {
      if (availOf(design, colour, sz) >= each) sizeCells[sz].qty.value = String(each); else { sizeCells[sz].qty.value = ''; skipped.push(sz); }
    });
    updateComposer();
    if (skipped.length) { compMsg.textContent = `Left out (less than ${each} in stock): size ${skipped.join(', ')}.`; compMsg.hidden = false; }
  }

  function addLine() {
    if (locked()) return;
    const design = normalise(designIn.value);
    const colour = canonColour(colourIn.value);
    const fail = t => { compMsg.textContent = t; compMsg.hidden = false; };
    if (!design) { fail('Enter the design number.'); designIn.focus(); return; }
    if (!/^[A-Za-z0-9-]{1,20}$/.test(design)) { fail('The design number can only use letters, numbers and dashes.'); return; }
    if (!colour) { fail('Enter the colour.'); colourIn.focus(); return; }
    let rate = num(rateIn.value);
    if (isInv() && !(rate > 0)) { fail('Enter the rate for this design.'); rateIn.focus(); return; }
    rate = rate >= 0 ? B.r2(rate) : 0;
    const picks = App.SIZES.map(s => ({ size: s, qty: Number(sizeCells[s].qty.value) || 0 })).filter(p => p.qty > 0);
    if (!picks.length) { fail('Type how many in at least one size, or tap a size.'); sizeCells[App.SIZES[0]].qty.focus(); return; }
    const warns = updateComposer();
    if (warns.length) return; // never sell more than is in stock
    const dr = defaultRate(design, colour);
    const auto = !!dr && dr.rate === rate;
    let kept = null;
    picks.forEach(p => {
      const ex = draft.lines.find(l => lineKey(l) === App.makeId(design, colour, p.size));
      if (ex) { ex.qty += p.qty; if (ex.rate !== rate) kept = ex.rate; }
      else draft.lines.push({ design, name: '', colour, size: p.size, qty: p.qty, rate, auto });
    });
    saveDraft();
    App.SIZES.forEach(s => { sizeCells[s].qty.value = ''; });
    colourIn.value = '';
    compMsg.hidden = true;
    renderLines(); recalc(); onDesign();
    if (kept !== null) ui.notify(`Added to the line already on the bill. Its rate ${money(kept)} was kept.`);
    colourIn.focus();
  }

  /** "Same sizes, other colour": copy a line group's design, rate and size run into the composer. */
  function repeatGroup(g) {
    designIn.value = g.design; rateTouched = true; rateIn.value = g.rate;
    colourIn.value = '';
    App.SIZES.forEach(s => { const l = g.lines.find(x => x.size === s); sizeCells[s].qty.value = l ? String(l.qty) : ''; });
    onDesign(); rateIn.value = g.rate;
    colourChips.querySelectorAll('button').forEach(b => { if (b.textContent === g.colour) b.remove(); });
    compEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
    colourIn.focus();
  }

  /* ----- lines (grouped per design + colour, compact; tap a row to edit) ----- */
  function groupsOf() {
    const map = new Map();
    draft.lines.forEach(l => {
      const k = groupKey(l);
      let g = map.get(k);
      if (!g) { g = { key: k, design: l.design, name: l.name || '', colour: l.colour, rate: l.rate, lines: [], qty: 0 }; map.set(k, g); }
      g.lines.push(l); g.qty += l.qty;
    });
    const out = [...map.values()];
    out.forEach(g => { g.lines.sort(sizeSort); });
    return out;
  }

  function renderLines() {
    linesEl.replaceChildren();
    if (!draft.lines.length) { linesEl.append(node('p', 'stock-meta', 'Nothing added yet. Pick a design, colour and sizes above.')); return; }
    groupsOf().forEach(g => {
      const open = expanded === g.key;
      const card = node('div', 'bgroup' + (open ? ' open' : ''));
      const short = !locked() && g.lines.some(l => l.qty > B.stockOf(l.design, l.colour, l.size));
      const head = button('bgroup-head uxm-target', '');
      head.setAttribute('aria-expanded', open);
      const main = node('span', 'bgroup-main');
      const gName = node('strong', '', `Design ${g.design} · ${g.colour}`);
      if (App.colourSwatch) gName.prepend(App.colourSwatch(g.colour, 'sm in'));
      main.append(gName,
        node('span', short ? 'bline-warn' : '', short ? 'Not enough stock in some sizes. Tap to fix.' : g.lines.map(l => `${l.size}x${l.qty}`).join('  ')));
      const side = node('span', 'bgroup-side');
      side.append(node('strong', '', `${g.qty} pcs`), node('span', '', isInv() ? money(g.lines.reduce((s, l) => s + l.qty * l.rate, 0)) : ''));
      head.append(main, side);
      head.addEventListener('click', () => { expanded = open ? '' : g.key; renderLines(); });
      card.append(head);
      if (open) card.append(groupEditor(g));
      linesEl.append(card);
    });
  }

  function groupEditor(g) {
    const ed = node('div', 'bgroup-edit');
    const grid = node('div', 'bgroup-sizes');
    g.lines.forEach(l => {
      const have = B.stockOf(l.design, l.colour, l.size);
      const cell = node('div', 'bgs');
      cell.append(node('span', 'bgs-size', 'Size ' + l.size));
      const step = node('div', 'bgs-step');
      const minus = button('icon-button uxm-hit-area', '', 'minus'); minus.setAttribute('aria-label', `One less in size ${l.size}`);
      const plus = button('icon-button uxm-hit-area', '', 'plus'); plus.setAttribute('aria-label', `One more in size ${l.size}`);
      const q = node('input'); q.type = 'text'; q.inputMode = 'numeric'; q.value = l.qty; q.setAttribute('aria-label', `Quantity, size ${l.size}`);
      const setQty = n => {
        if (locked() && n > l.qty) { ui.notify('This invoice is for the shirts on the challan. You can only lower the rate or details.', 'error'); renderLines(); return; }
        if (locked() && n !== l.qty) { ui.notify('To send fewer shirts, return them on the challan first.', 'error'); renderLines(); return; }
        if (!(n >= 1)) { draft.lines.splice(draft.lines.indexOf(l), 1); }
        else if (n > have) { ui.notify(have > 0 ? `Only ${have} in stock for size ${l.size}.` : `None left in stock for size ${l.size}.`, 'error'); if (l.qty > have) l.qty = Math.max(have, 0) || 1; if (have < 1) draft.lines.splice(draft.lines.indexOf(l), 1); }
        else l.qty = n;
        saveDraft(); renderLines(); recalc(); updateComposer();
      };
      minus.addEventListener('click', () => setQty(l.qty - 1));
      plus.addEventListener('click', () => setQty(l.qty + 1));
      q.addEventListener('change', () => setQty(Math.floor(num(q.value)) || 0));
      q.addEventListener('focus', () => q.select());
      step.append(minus, q, plus);
      cell.append(step);
      if (!locked() && l.qty > have) cell.append(node('span', 'bline-warn', have > 0 ? `only ${have} left` : 'none left'));
      grid.append(cell);
    });
    ed.append(grid);
    const tail = node('div', 'bgroup-tail');
    const r = node('input'); r.type = 'text'; r.inputMode = 'decimal'; r.value = g.rate; r.setAttribute('aria-label', 'Rate for this design and colour');
    r.addEventListener('change', () => {
      const n = num(r.value);
      if (n >= 0) { g.lines.forEach(l => { l.rate = B.r2(n); l.auto = false; }); saveDraft(); }
      renderLines(); recalc();
    });
    r.addEventListener('focus', () => r.select());
    const rl = node('label', '', 'Rate ₹'); rl.append(r);
    tail.append(rl);
    if (!locked()) {
      const rep = button('button secondary uxm-target', 'Same sizes, other colour', 'copy');
      rep.addEventListener('click', () => repeatGroup(g));
      const del = button('button secondary danger uxm-target', 'Remove', 'x');
      del.addEventListener('click', () => {
        const idx = draft.lines.filter(l => !g.lines.includes(l));
        const gone = g.lines.slice(); const before = draft.lines.slice();
        draft.lines = idx; expanded = ''; saveDraft(); renderLines(); recalc(); updateComposer();
        ui.notify('Removed from the bill.', 'success', { actionLabel: 'Undo', onAction: () => { draft.lines = before; saveDraft(); renderLines(); recalc(); updateComposer(); void gone; } });
      });
      tail.append(rep, del);
    }
    ed.append(tail);
    return ed;
  }

  /* ----- totals ----- */
  function calc() {
    const s = B.settings.get();
    const p = party();
    const gstRate = isInv() ? s.gstRate : 0;
    const supply = gstRate > 0 ? B.supplyType(B.stateOf(s.shopState, s.shopGst), p ? B.stateOf(p.state, p.gst) : '') : 'none';
    const pieces = draft.lines.reduce((a, l) => a + l.qty, 0);
    const t = isInv() ? B.compute(draft.lines, { discType: draft.discType, discValue: num(draft.discValue) || 0, gstRate, supply, roundOff: s.roundOff })
      : { subtotal: 0, discount: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, roundOff: 0, total: 0 };
    const ppb = Math.floor(num(draft.pcsPerBundle)) || 0;
    const bundles = Math.floor(num(draft.bundles)) || (ppb ? Math.ceil(pieces / ppb) : 0);
    return { s, p, gstRate, supply, pieces, t, bundles };
  }

  function recalc(keepPaid) {
    const { s, p, gstRate, supply, pieces, t, bundles } = calc();
    [...discKind.children].forEach(b => b.setAttribute('aria-pressed', b.dataset.k === draft.discType));
    draft.paid = 0; // no advance in this business: nothing is paid at billing (also fixes old saved drafts)
    const paid = 0;
    const due = Math.max(0, B.r2(t.total - paid));
    const sm = totalsEl.summary; sm.replaceChildren();
    const row = (a, b, cls) => { const d = node('div', cls || ''); d.append(node('span', '', a), node('span', '', b)); sm.append(d); };
    row('Pieces', String(pieces));
    if (bundles) row('Bundles / cartons', String(bundles));
    if (isInv()) {
      row('Subtotal', money(t.subtotal));
      if (t.discount > 0) row('Discount', '- ' + money(t.discount));
      if (supply === 'cgst') { row(`CGST ${gstRate / 2}%`, money(t.cgst)); row(`SGST ${gstRate / 2}%`, money(t.sgst)); }
      else if (supply === 'igst') row(`IGST ${gstRate}%`, money(t.igst));
      else if (gstRate > 0) row(`GST ${gstRate}%`, money(t.gst));
      if (t.roundOff) row('Round off', (t.roundOff < 0 ? '- ' : '') + money(Math.abs(t.roundOff)));
      row('Total', money(t.total), 'big');
      if (due > 0) row('Goes on credit', money(due), 'due');
      const cd = Math.floor(num(draft.creditDays)); const days = cd >= 0 ? cd : (p && p.credit ? Number(p.credit) : s.defaultCreditDays || 0);
      row('Due on', App.prettyDate(new Date(Date.now() + days * 86400000)) + (days ? ` (${days} days)` : ''));
      if (gstRate > 0 && p && supply === 'none') row('Tip', 'Set the state of both shops to split GST', 'tip');
    }
    barPieces.textContent = `${pieces} pcs` + (bundles ? ` · ${bundles} bundles` : '');
    App.updateNumber(barTotal, isInv() ? money(t.total) : String(pieces));
    saveBtn.disabled = !draft.lines.length;
    formMsg.hidden = true;
  }

  /* ----- save ----- */
  function save() {
    if (saveBtn.dataset.busy) return;
    const p = party();
    if (!p) { formMsg.textContent = 'Choose the shop (party) first.'; formMsg.hidden = false; custBtn.focus(); ui.notify('Choose the shop (party) first.', 'error'); return; }
    saveBtn.dataset.busy = '1';
    try {
      const r = B.create({
        kind: draft.kind, customer: p, lines: draft.lines, discType: draft.discType, discValue: num(draft.discValue) || 0, paid: draft.paid,
        note: draft.note, transport: draft.transport, lr: draft.lr, vehicle: draft.vehicle, bundles: draft.bundles, pcsPerBundle: draft.pcsPerBundle,
        agent: draft.agent, creditDays: draft.creditDays === '' ? NaN : draft.creditDays, fromChallan: draft.fromChallan
      });
      if (!r.ok) { formMsg.textContent = r.error; formMsg.hidden = false; ui.notify(r.error, 'error'); renderLines(); return; }
      const kind = draft.kind;
      ui.hideToast();
      draft = { ...blank(), kind }; saveDraft(); rateTouched = false; expanded = '';
      designIn.value = ''; colourIn.value = ''; discIn.value = '';
      showSaved(r.bill.number);
    } finally { delete saveBtn.dataset.busy; }
  }

  function showSaved(number) {
    formEl.hidden = true; savedEl.hidden = false;
    renderDetail(savedEl, number, {
      saved: true, closeLabel: 'New bill', closeIcon: 'plus',
      onClose: () => { savedEl.hidden = true; formEl.hidden = false; refreshAll(); designIn.focus(); }
    });
  }

  /* ======================================================================
   * The Bills list (inside More)
   * ====================================================================== */
  let lEl, lList, lDetail, lSearch, lFilter = 'all', lQuery = '';
  App.registerSubView({
    id: 'bills', label: 'Bills', icon: 'receipt', order: 20,
    title: 'Bills', description: 'Every invoice and challan. Search by number, shop or date.',
    mount(el) {
      lEl = el;
      const panel = node('div', 'bill-list-panel');
      const tools = node('div', 'stock-tools');
      const sf = node('div', 'search-field');
      const si = node('span'); si.append(icon('search'));
      lSearch = node('input'); lSearch.type = 'search'; lSearch.placeholder = 'Number, shop, GSTIN or date'; lSearch.setAttribute('aria-label', 'Search bills');
      lSearch.addEventListener('input', () => { lQuery = lSearch.value; drawList(); });
      sf.append(si, lSearch);
      const chips = node('div', 'filter-row');
      [['all', 'All'], ['owing', 'Owing'], ['challan', 'Challans to invoice'], ['cancelled', 'Cancelled']].forEach(([k, t]) => {
        const b = button('filter-chip uxm-target', t); b.dataset.k = k;
        b.addEventListener('click', () => { lFilter = k; drawList(); });
        chips.append(b);
      });
      const csvBtn = button('button secondary uxm-target', 'Export Month CSV (for CA)', 'download');
      csvBtn.addEventListener('click', () => App.backup.exportMonthCsv());
      tools.append(sf, chips, csvBtn);
      lList = node('div', 'stock-list bill-rows');
      lDetail = node('div', 'bill-list-detail'); lDetail.hidden = true;
      panel.append(tools, lList);
      el.append(panel, lDetail);
      lEl.panel = panel;
    },
    show() { lDetail.hidden = true; lEl.panel.hidden = false; drawList(); }
  });
  App.on('extras-changed', () => { if (lEl && !lEl.hidden && !lEl.closest('[hidden]') && !lEl.panel.hidden) drawList(); });
  App.billUi.openBill = number => { ui.openSub('bills'); openDetail(number); };

  function drawList() {
    [...lEl.panel.querySelectorAll('.filter-chip')].forEach(b => b.setAttribute('aria-pressed', b.dataset.k === lFilter));
    const q = lQuery.trim().toLowerCase();
    let rows = B.list();
    const total = rows.length;
    if (lFilter === 'owing') rows = rows.filter(b => B.statusOf(b) === 'owing');
    if (lFilter === 'challan') rows = rows.filter(b => B.statusOf(b) === 'challan');
    if (lFilter === 'cancelled') rows = rows.filter(b => b.status === 'cancelled');
    if (q) rows = rows.filter(b => {
      const d = new Date(b.date);
      return (b.number + ' ' + (b.customerName || '') + ' ' + (b.customerPhone || '') + ' ' + (b.customerGst || '') + ' ' + (b.customerAddress || '').replace(/\n/g, ' ') + ' ' + App.dateStamp(d) + ' ' + App.prettyDate(d)).toLowerCase().includes(q);
    });
    lList.replaceChildren();
    if (!total) {
      const empty = node('div', 'empty'); const sym = node('span', 'empty-icon'); sym.append(icon('receipt'));
      const go = button('button primary uxm-target', 'Make an invoice', 'plus'); go.addEventListener('click', () => App.billUi.open('invoice'));
      empty.append(sym, node('h3', '', 'No bills yet'), node('p', '', 'Invoices and challans you save appear here.'), go);
      lList.append(empty); return;
    }
    if (!rows.length) { lList.append(node('p', 'stock-meta', 'No bill matches.')); return; }
    rows.slice(0, 100).forEach(b => {
      const row = button('history-row bill-row uxm-target', '');
      const main = node('span', 'history-main');
      const pcs = b.lines.reduce((s, l) => s + l.qty, 0);
      main.append(node('strong', '', `${b.number} · ${b.customerName || 'Cash sale (old bill)'}`), node('span', '', `${App.prettyDateTime(new Date(b.date))} · ${pcs} pcs`));
      const side = node('span', 'bill-row-side');
      if (b.kind === 'invoice') side.append(node('strong', '', money(b.total)));
      side.append(badge(b));
      row.append(main, side);
      row.addEventListener('click', () => openDetail(b.number));
      lList.append(row);
    });
    if (rows.length > 100) lList.append(node('p', 'stock-meta', `Showing the latest 100 of ${rows.length}. Search to find older ones.`));
  }

  function openDetail(number) {
    lEl.panel.hidden = true; lDetail.hidden = false;
    renderDetail(lDetail, number, { closeLabel: 'All bills', onClose: () => { lDetail.hidden = true; lEl.panel.hidden = false; drawList(); } });
  }
})();
