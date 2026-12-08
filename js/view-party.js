/* view-party.js - money side of wholesale billing, three screens inside More:
 *   Outstanding   : shops that owe money, the one waiting longest first.
 *   Receive payment: amount, mode (cash / UPI / cheque / bank), reference, match to invoices (oldest first, or pick).
 *   Party statement: invoices, payments, credit notes (returns), running balance and ageing (0-30 / 31-60 / 61+ days).
 * Logic is in billing.js (B.outstanding, B.statement, B.addPayment ...). Opened from Parties, bills and the menu.
 *   App.party.open(partyId)  App.party.receive(partyId, billNumber?) */
(() => {
  'use strict';
  const App = window.App;
  const B = App.billing;
  const { node, icon, button, normalise } = App;
  const ui = App.ui;
  const money = n => App.money(n);
  const num = t => { const s = String(t === undefined || t === null ? '' : t).trim().replace(/,/g, ''); if (!s) return NaN; const n = Number(s); return Number.isFinite(n) ? n : NaN; };
  const prettyDay = iso => (iso ? App.prettyDate(new Date(iso.length === 10 ? iso + 'T00:00:00' : iso)) : '');
  const field = (label, control, hint) => {
    const w = node('div', 'field'); const l = node('label', '', label); if (control.id) l.htmlFor = control.id;
    w.append(l, control); if (hint) w.append(node('small', 'muted-text', hint)); return w;
  };
  App.party = {};
  const shown = el => el && !el.hidden && !el.closest('[hidden]');   // a screen inside a hidden parent is not on show

  /* ======================================================================
   * Outstanding
   * ====================================================================== */
  let oEl, oBody;
  App.registerSubView({
    id: 'outstanding', label: 'Outstanding', icon: 'rupee', order: 12,
    title: 'Outstanding', description: 'Shops that owe you money, oldest due first.',
    mount(el) { oEl = el; oBody = node('div', 'panel'); el.append(oBody); },
    show() { drawOutstanding(); }
  });
  const dirty = () => { if (shown(oEl)) drawOutstanding(); if (shown(sEl)) drawStatement(); };
  App.on('extras-changed', dirty); App.on('records-synced', dirty);

  App.addIcons('<symbol id="i-call" viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></symbol>');
  /** Polite WhatsApp message: shop, pending amount, unpaid bill count. */
  function reminderText(o) {
    const shop = B.settings.get().shopName;
    return `Hello ${o.party.name}, a gentle reminder: ${money(o.balance)} is pending` + (o.bills ? ` across ${o.bills} unpaid ${App.plural(o.bills, 'bill')}` : '') +
      '. Kindly arrange the payment when convenient. Thank you.' + (shop ? ' - ' + shop : '');
  }

  function drawOutstanding() {
    const list = B.outstanding();
    const total = B.r2(list.reduce((s, o) => s + o.balance, 0));
    oBody.replaceChildren();
    const head = node('div', 'party-total');
    head.append(node('span', '', 'Total to collect'), node('strong', '', money(total)), node('small', 'muted-text', `${list.length} ${App.plural(list.length, 'shop')}`));
    oBody.append(head);
    const box = node('div', 'stock-list');
    if (!list.length) {
      const empty = node('div', 'empty'); const sym = node('span', 'empty-icon'); sym.append(icon('rupee'));
      empty.append(sym, node('h3', '', 'Nobody owes you'), node('p', '', 'Shops with unpaid invoices appear here.'));
      box.append(empty);
    }
    list.forEach(o => {
      const wrap = node('div', 'party-card');
      const row = button('history-row customer-row uxm-target', '');
      const main = node('span', 'history-main');
      main.append(node('strong', '', o.party.name));
      main.append(node('span', o.days > 0 ? 'bline-warn' : '', o.since
        ? (o.days > 0 ? `${o.days} ${App.plural(o.days, 'day')} overdue, since ${prettyDay(o.since)}` : `Due ${prettyDay(o.since)}`) + ` · ${o.bills} ${App.plural(o.bills, 'bill')}`
        : 'Earlier balance (no bills in the app)'));
      if (o.party.phone) main.append(node('span', '', 'Phone ' + o.party.phone));
      row.append(main, node('span', 'customer-balance owed', money(o.balance)));
      row.addEventListener('click', () => open(o.party.id));
      const rec = node('button', 'text-button uxm-target party-edit', 'Receive'); rec.type = 'button';
      rec.setAttribute('aria-label', 'Receive payment from ' + o.party.name);
      rec.addEventListener('click', () => receive(o.party.id));
      wrap.append(row, rec);
      const digits = String(o.party.phone || '').replace(/\D/g, '');
      if (digits.length >= 8) {
        const links = node('div', 'party-contact');
        const call = node('a', 'button secondary uxm-target', 'Call'); call.prepend(icon('call'));
        call.href = 'tel:' + digits;
        call.setAttribute('aria-label', 'Call ' + o.party.name);
        const remind = node('a', 'button secondary uxm-target', 'Remind'); remind.prepend(icon('share'));
        const cc = String(B.settings.get().countryCode || '').replace(/\D/g, '');
        const local = digits.length === 11 && digits[0] === '0' ? digits.slice(1) : digits;
        remind.href = 'https://wa.me/' + (local.length === 10 ? cc + local : local) + '?text=' + encodeURIComponent(reminderText(o));
        remind.target = '_blank'; remind.rel = 'noopener';
        remind.setAttribute('aria-label', 'Send a WhatsApp reminder to ' + o.party.name);
        links.append(call, remind);
        wrap.append(links);
      }
      box.append(wrap);
    });
    oBody.append(box);
  }

  /* ======================================================================
   * Receive payment
   * ====================================================================== */
  let rEl, rBody;
  const pay = { partyId: '', amount: '', mode: 'cash', ref: '', note: '', alloc: 'auto', manual: {}, done: null };
  App.registerSubView({
    id: 'receive', label: 'Receive payment', icon: 'rupee', order: 11,
    title: 'Receive payment', description: 'Money received from a shop: amount, how it was paid, which bills.',
    mount(el) { rEl = el; rBody = node('div', 'panel pay-panel'); el.append(rBody); },
    show() {
      // Coming back after a saved payment (e.g. from the menu): start a fresh, empty form, not the old "saved" screen.
      if (pay.done) { pay.done = null; pay.partyId = ''; pay.amount = ''; pay.ref = ''; pay.note = ''; pay.manual = {}; pay.alloc = 'auto'; pay.mode = 'cash'; }
      drawReceive();
    }
  });

  /* ======================================================================
   * Payments received (list of every payment, newest first)
   * ====================================================================== */
  let lEl, lBody, lQuery = '';
  App.registerSubView({
    id: 'payments', label: 'Payments received', icon: 'rupee', order: 12.5,
    title: 'Payments received', description: 'Every payment you have received: amount, date, shop and how it was paid.',
    mount(el) { lEl = el; lBody = node('div', 'panel'); lDetail = node('div', 'panel'); lDetail.hidden = true; el.append(lBody, lDetail); },
    show() { lDetail.hidden = true; lBody.hidden = false; drawPayments(); }
  });
  let lDetail;
  /* A bill opened from a payment shows right here; "Back to payments" returns to the same list. */
  function openBillHere(number) {
    lBody.hidden = true; lDetail.hidden = false;
    App.billUi.renderDetail(lDetail, number, { closeLabel: 'Back to payments', onClose: () => { lDetail.hidden = true; lBody.hidden = false; drawPayments(); } });
  }
  App.on('extras-changed', () => { if (shown(lEl)) drawPayments(); });
  App.on('records-synced', () => { if (shown(lEl)) drawPayments(); });

  function drawPayments() {
    const all = B.payments.list();
    const live = all.filter(p => p.status !== 'void');
    const total = B.r2(live.reduce((s, p) => s + (Number(p.amount) || 0), 0));
    lBody.replaceChildren();
    const head = node('div', 'party-total');
    head.append(node('span', '', 'Total received'), node('strong', '', money(total)), node('small', 'muted-text', `${live.length} ${App.plural(live.length, 'payment')}`));
    const tools = node('div', 'stock-tools tools-even');
    const search = node('div', 'search-field'); const sIcon = node('span'); sIcon.append(icon('search'));
    const q = node('input'); q.type = 'search'; q.placeholder = 'Search by shop, receipt or mode'; q.setAttribute('aria-label', 'Search payments'); q.value = lQuery;
    search.append(sIcon, q);
    const add = button('button primary uxm-target', 'Receive payment', 'plus'); add.addEventListener('click', () => receive(''));
    tools.append(search, add);
    const box = node('div', 'stock-list');
    const fill = () => {
      const t = lQuery.trim().toLowerCase();
      const rows = t ? all.filter(p => [p.partyName, p.number, p.mode, p.ref].some(v => String(v || '').toLowerCase().includes(t))) : all;
      box.replaceChildren();
      if (!rows.length) {
        const empty = node('div', 'empty'); const sym = node('span', 'empty-icon'); sym.append(icon('rupee'));
        empty.append(sym, node('h3', '', all.length ? 'No match' : 'No payments yet'), node('p', '', all.length ? 'Try another word.' : 'Payments you receive will be listed here.'));
        box.append(empty); return;
      }
      let openPanel = null, openRow = null;
      rows.forEach(p => {
        const wrap = node('div', 'pay-item');
        const row = button('history-row bill-row uxm-target', '');
        const main = node('span', 'history-main');
        const modeName = { cash: 'Cash', upi: 'UPI', cheque: 'Cheque', bank: 'Bank' }[p.mode] || p.mode || '';
        main.append(node('strong', '', p.partyName || 'Shop'), node('span', '', [prettyDay(p.date), modeName + (p.ref ? ' ' + p.ref : ''), p.number].filter(Boolean).join(' · ')));
        const alloc = B.payments.alloc(p);
        const keys = Object.keys(alloc);
        if (p.status !== 'void') main.append(node('span', 'muted-text', keys.length ? keys.map(k => `${k} ${money(alloc[k])}`).join(', ') : 'General balance'));
        const side = node('span', 'bill-row-side');
        side.append(node('strong', 'stmt-credit', p.status === 'void' ? 'Cancelled' : money(p.amount)));
        row.append(main, side);
        wrap.append(row);
        box.append(wrap);
        if (p.status === 'void') { row.disabled = true; return; }
        row.setAttribute('aria-expanded', 'false');
        row.addEventListener('click', () => {
          const wasOpen = openRow === row;
          if (openPanel) { openPanel.remove(); openRow.setAttribute('aria-expanded', 'false'); openPanel = openRow = null; }
          if (wasOpen) return;
          const panel = node('div', 'pay-detail');
          if (keys.length) {
            panel.append(node('div', 'pay-detail-title', 'Bills this payment paid'));
            const list = node('div', 'pay-detail-bills');
            keys.forEach(k => {
              const b = button('button secondary uxm-target', `${k} · ${money(alloc[k])}`, 'receipt');
              b.addEventListener('click', () => openBillHere(k));
              list.append(b);
            });
            panel.append(list);
          } else panel.append(node('p', 'muted-text', 'Kept as general balance. It is not matched to any bill yet.'));
          if (p.note) panel.append(node('p', 'muted-text', 'Note: ' + p.note));
          const acts = node('div', 'pay-detail-acts');
          const st = button('button primary uxm-target', 'View statement', 'receipt');
          st.addEventListener('click', () => { sParty = p.partyId; open(p.partyId); });
          const cancel = button('button secondary danger uxm-target', 'Cancel payment');
          cancel.addEventListener('click', () => voidDialog(p.number));
          const receipt = button('button secondary uxm-target pay-receipt', 'Send receipt on WhatsApp', 'share');
          receipt.addEventListener('click', () => sendReceipt(p));
          acts.append(receipt, st, cancel);
          panel.append(acts);
          wrap.append(panel);
          row.setAttribute('aria-expanded', 'true');
          openPanel = panel; openRow = row;
        });
      });
    };
    q.addEventListener('input', () => { lQuery = q.value; fill(); });
    fill();
    lBody.append(head, tools, box);
  }

  function receive(partyId, billNumber) {
    pay.done = null;
    if (partyId) pay.partyId = partyId;
    pay.amount = ''; pay.ref = ''; pay.note = ''; pay.manual = {}; pay.alloc = 'auto'; pay.mode = 'cash';
    if (billNumber) {
      const b = B.get(billNumber);
      if (b) { pay.amount = String(B.due(b)); pay.alloc = 'choose'; pay.manual = { [billNumber]: B.due(b) }; }
    }
    ui.openSub('receive');
    drawReceive();
  }
  App.party.receive = receive;

  function drawReceive() {
    rBody.replaceChildren();
    if (pay.done) { drawPaid(); return; }
    const body = node('div', 'entry-body');
    const p = App.customers.get(pay.partyId);
    const pBtn = button('bill-customer uxm-target' + (p ? '' : ' missing'), '');
    pBtn.append(icon('user'));
    const t = node('span', 'bill-cust-text');
    t.append(node('small', '', 'Received from'), node('strong', '', p ? p.name : 'Tap to choose the shop'));
    pBtn.append(t, node('span', 'design-edit', p ? 'Change' : 'Choose'));
    pBtn.addEventListener('click', async () => {
      const c = await App.billUi.pickParty('Who paid?');
      if (c) { pay.partyId = c.id; pay.manual = {}; drawReceive(); }
    });
    body.append(pBtn);
    if (p) body.append(node('small', 'muted-text', (Number(p.balance) || 0) > 0 ? `${p.name} owes ${money(p.balance)}.` : 'Nothing owed at the moment. The money will stay as general balance.'));

    const amt = node('input'); amt.id = 'pay-amount'; amt.type = 'text'; amt.inputMode = 'decimal'; amt.placeholder = '0'; amt.autocomplete = 'off'; amt.value = pay.amount;
    amt.className = 'pay-amount';
    const preview = node('div', 'pay-preview');
    amt.addEventListener('input', () => { pay.amount = amt.value; drawAlloc(); });
    amt.addEventListener('focus', () => amt.select());
    body.append(field('Amount received (₹)', amt));

    const modes = node('div', 'bill-seg'); modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'How it was paid');
    [['cash', 'Cash'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['bank', 'Bank']].forEach(([k, label]) => {
      const b = button('bill-seg-btn uxm-target', label); b.setAttribute('aria-pressed', pay.mode === k);
      b.addEventListener('click', () => { pay.mode = k; [...modes.children].forEach(x => x.setAttribute('aria-pressed', x === b)); refLab.textContent = refLabel(); });
      modes.append(b);
    });
    const refIn = node('input'); refIn.id = 'pay-ref'; refIn.type = 'text'; refIn.autocomplete = 'off'; refIn.maxLength = 40; refIn.value = pay.ref;
    refIn.addEventListener('input', () => { pay.ref = refIn.value; });
    const refLabel = () => ({ cash: 'Note (optional)', upi: 'UPI reference (optional)', cheque: 'Cheque number (optional)', bank: 'Bank reference (optional)' }[pay.mode]);
    const refField = field(refLabel(), refIn); const refLab = refField.querySelector('label');
    body.append(node('div', 'label', 'How was it paid?'), modes, refField);

    const allocBox = node('div', 'pay-alloc');
    const am = node('div', 'bill-seg'); am.setAttribute('role', 'group'); am.setAttribute('aria-label', 'Match to bills');
    [['choose', 'Choose bills'], ['none', 'General balance']].forEach(([k, label]) => {
      const b = button('bill-seg-btn uxm-target', label); b.dataset.k = k; b.setAttribute('aria-pressed', pay.alloc === k);
      b.addEventListener('click', () => { pay.alloc = k; [...am.children].forEach(x => x.setAttribute('aria-pressed', x.dataset.k === k)); drawAlloc(); });
      am.append(b);
    });
    // Off (everyday case): money goes to the oldest bills first. On: choose the bills, or keep it as general balance.
    const sw = button('pay-switch uxm-target', '');
    sw.setAttribute('role', 'switch');
    const swText = node('span', 'pay-switch-text');
    const swHint = node('small', 'muted-text');
    swText.append(node('strong', '', 'Match to specific bills'), swHint);
    const track = node('span', 'pay-switch-track'); track.setAttribute('aria-hidden', 'true');
    sw.append(swText, track);
    const choices = node('div', 'pay-more');
    choices.append(node('div', 'label', 'Which bills is this for?'), am, allocBox);
    const showSwitch = () => {
      const on = pay.alloc !== 'auto';
      sw.setAttribute('aria-checked', String(on));
      swHint.textContent = on ? 'You choose where this money goes' : 'Off: oldest bills are paid first';
      choices.hidden = !on;
    };
    sw.addEventListener('click', () => {
      pay.alloc = pay.alloc === 'auto' ? 'choose' : 'auto';
      pay.manual = {};
      [...am.children].forEach(x => x.setAttribute('aria-pressed', x.dataset.k === pay.alloc));
      showSwitch(); drawAlloc();
    });
    showSwitch();
    body.append(sw, choices, preview);

    function currentAlloc() {
      const amount = B.r2(num(pay.amount) || 0);
      if (!p || pay.alloc === 'none') return { alloc: {}, onAccount: amount };
      if (pay.alloc === 'auto') return B.autoAlloc(p.id, amount);
      const alloc = {}; let sum = 0;
      for (const k in pay.manual) { const a = B.r2(pay.manual[k]); if (a > 0) { alloc[k] = a; sum = B.r2(sum + a); } }
      return { alloc, onAccount: B.r2(amount - sum) };
    }
    // Money still unmatched for one bill = amount received minus what the OTHER bills already take.
    const rows = [];
    function leftFor(number) {
      const amount = B.r2(num(pay.amount) || 0);
      let others = 0; for (const k in pay.manual) if (k !== number) others = B.r2(others + (Number(pay.manual[k]) || 0));
      return B.r2(amount - others);
    }
    /** What the Full / Part button puts in the box: the whole due, or only what is left of the payment. */
    function fillFor(number, due) {
      if (!(num(pay.amount) > 0)) return due; // no amount typed yet: behave as "Full"
      return Math.min(due, Math.max(0, leftFor(number)));
    }
    function refreshButtons() {
      rows.forEach(r => {
        const left = num(pay.amount) > 0 ? leftFor(r.number) : Infinity;
        if (left >= r.due) { r.btn.textContent = 'Full'; r.btn.disabled = false; }
        else if (left > 0) { r.btn.textContent = 'Part ' + money(left); r.btn.disabled = false; }
        else { r.btn.textContent = 'No money left'; r.btn.disabled = true; }
      });
    }
    function drawAlloc() {
      allocBox.replaceChildren();
      const amount = B.r2(num(pay.amount) || 0);
      const open = p ? B.openInvoices(p.id) : [];
      if (pay.alloc === 'choose') {
        if (!open.length) allocBox.append(node('p', 'muted-text', 'No unpaid invoices for this shop.'));
        rows.length = 0;
        open.forEach(({ bill, due }) => {
          const r = node('div', 'pay-bill');
          const lab = node('label', '', `${bill.number} · due ${prettyDay(B.dueDateOf(bill))}`); lab.append(node('small', 'muted-text', `Still to pay ${money(due)}`));
          const i = node('input'); i.type = 'text'; i.inputMode = 'decimal'; i.autocomplete = 'off'; i.placeholder = '0';
          i.value = pay.manual[bill.number] ? String(pay.manual[bill.number]) : '';
          i.setAttribute('aria-label', 'Amount for ' + bill.number);
          i.addEventListener('input', () => { const n = num(i.value); if (n > 0) pay.manual[bill.number] = Math.min(n, due); else delete pay.manual[bill.number]; drawPreview(); });
          i.addEventListener('focus', () => i.select());
          const full = button('text-button uxm-target', 'Full');
          full.addEventListener('click', () => {
            const v = fillFor(bill.number, due); if (!(v > 0)) return;
            pay.manual[bill.number] = v; i.value = String(v); drawPreview();
          });
          rows.push({ number: bill.number, due, input: i, btn: full });
          r.append(lab, i, full);
          allocBox.append(r);
        });
      }
      drawPreview();
      void amount;
    }
    function drawPreview() {
      const { alloc, onAccount } = currentAlloc();
      preview.replaceChildren();
      const keys = Object.keys(alloc);
      if (keys.length) preview.append(node('div', '', 'Goes to: ' + keys.map(k => `${k} (${money(alloc[k])})`).join(', ')));
      if (onAccount > 0) preview.append(node('div', '', `${money(onAccount)} stays as general balance (reduces what the shop owes, not matched to a bill).`));
      if (onAccount < 0) preview.append(node('div', 'error', 'Matched amounts are more than the money received.'));
      saveB.disabled = !(num(pay.amount) > 0) || !p || onAccount < 0;
      refreshButtons();
    }
    const msg = node('p', 'error'); msg.hidden = true; msg.setAttribute('role', 'alert');
    body.append(msg);
    const foot = node('div', 'entry-foot rc-foot pay-foot');
    const saveB = button('button primary uxm-target', 'Save payment', 'check');
    saveB.addEventListener('click', () => {
      const { alloc } = currentAlloc();
      const r = B.addPayment({ partyId: pay.partyId, amount: num(pay.amount), mode: pay.mode, ref: pay.ref, alloc });
      if (!r.ok) { msg.textContent = r.error; msg.hidden = false; return; }
      pay.done = r.payment; drawReceive();
    });
    foot.append(saveB);
    rBody.append(body, foot);
    drawAlloc();
    if (!p) pBtn.focus(); else if (!pay.amount) amt.focus();
  }

  /** WhatsApp receipt for a saved payment: used right after saving and later from Payments received. */
  function sendReceipt(p) {
    const shop = B.settings.get();
    const c = App.customers.get(p.partyId);
    let phone = String((c && c.phone) || '').replace(/\D/g, '');
    if (phone.length === 11 && phone[0] === '0') phone = phone.slice(1);   // 098765... -> 98765...
    if (phone.length === 10 && shop.countryCode) phone = String(shop.countryCode).replace(/\D/g, '') + phone;
    const txt = `*${shop.shopName || 'Receipt'}*\nPayment received ${money(p.amount)} (${p.mode}${p.ref ? ' ' + p.ref : ''}) on ${App.prettyDate(new Date(p.date))}.\nReceipt ${p.number}.` + (c && Number(c.balance) > 0 ? `\nBalance due today: ${money(c.balance)}` : '\nThank you.');
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(txt), '_blank', 'noopener');
  }

  function drawPaid() {
    const p = pay.done;
    const wrap = node('div', 'bill-detail');
    wrap.append(node('p', 'bill-saved', `Payment ${p.number} saved: ${money(p.amount)} from ${p.partyName}.`));
    const a = B.payments.alloc(p);
    const keys = Object.keys(a);
    wrap.append(node('p', 'muted-text', keys.length ? 'Matched to ' + keys.map(k => `${k} (${money(a[k])})`).join(', ') + '.' : 'Kept as general balance.'));
    const c = App.customers.get(p.partyId);
    wrap.append(node('p', '', c && Number(c.balance) > 0 ? `${c.name} still owes ${money(c.balance)}.` : `${p.partyName} owes nothing now.`));
    const acts = node('div', 'bill-actions');
    const st = button('button primary uxm-target', 'View statement', 'receipt'); st.addEventListener('click', () => open(p.partyId));
    const again = button('button secondary uxm-target', 'Another payment', 'plus'); again.addEventListener('click', () => { pay.done = null; pay.partyId = ''; receive(''); });
    const wa = button('button secondary uxm-target span-2', 'Send receipt on WhatsApp', 'share');
    wa.addEventListener('click', () => sendReceipt(p));
    acts.append(st, again, wa);
    wrap.append(acts);
    rBody.append(wrap);
  }

  /* ======================================================================
   * Party statement
   * ====================================================================== */
  let sEl, sBody, sParty = '', showAll = false, pQuery = '';
  App.registerSubView({
    id: 'statement', label: 'Party statement', icon: 'receipt', order: 13,
    title: 'Party statement', description: 'Invoices, payments, goods returned and what is due.',
    mount(el) { sEl = el; sBody = node('div', 'panel'); el.append(sBody); },
    show() {
      // Opened from the menu: start empty, so the owner searches for a shop. Opened for a shop (open(id)): show that shop.
      if (!keepParty) sParty = '';
      keepParty = false; showAll = false; drawStatement();
    }
  });
  let keepParty = false;
  function open(partyId) { sParty = partyId || sParty; showAll = false; keepParty = true; ui.openSub('statement'); keepParty = false; drawStatement(); }
  App.party.open = open;

  function statementText(st) {
    const shop = B.settings.get();
    const out = [`*${shop.shopName || 'Statement'}*`, `Statement for ${st.party.name}`, App.prettyDate(new Date()), ''];
    st.open.forEach(o => out.push(`${o.bill.number} (${prettyDay(o.bill.date)}, due ${prettyDay(B.dueDateOf(o.bill))}): ${money(o.due)}`));
    out.push('', `*Total due: ${money(st.closing)}*`);
    if (shop.shopPhone) out.push(shop.shopPhone);
    return out.join('\n');
  }

  function drawStatement() {
    sBody.replaceChildren();
    const p = App.customers.get(sParty);
    const pBtn = button('bill-customer uxm-target' + (p ? '' : ' missing'), '');
    pBtn.append(icon('user'));
    const t = node('span', 'bill-cust-text');
    t.append(node('small', '', 'Statement for'), node('strong', '', p ? p.name : 'Tap to choose the shop'));
    pBtn.append(t, node('span', 'design-edit', p ? 'Change' : 'Choose'));
    pBtn.addEventListener('click', async () => { const c = await App.billUi.pickParty('Statement for which shop?'); if (c) { sParty = c.id; showAll = false; drawStatement(); } });
    if (!p) {
      // No shop chosen yet: search box + the whole list of shops to scroll or search.
      const tools = node('div', 'stock-tools tools-even');
      const search = node('div', 'search-field'); const sIcon = node('span'); sIcon.append(icon('search'));
      const q = node('input'); q.type = 'search'; q.placeholder = 'Search shop, contact or phone'; q.setAttribute('aria-label', 'Search shops'); q.value = pQuery;
      search.append(sIcon, q); tools.append(search);
      const box = node('div', 'stock-list customer-list');
      const all = App.customers.list().sort((a, b) => a.name.localeCompare(b.name));
      const fill = () => {
        const t = pQuery.trim().toLowerCase();
        const rows = t ? all.filter(c => [c.name, c.contact, c.phone, c.area].some(v => String(v || '').toLowerCase().includes(t))) : all;
        box.replaceChildren();
        if (!rows.length) { box.append(node('p', 'stock-meta', all.length ? 'No shop matches. Try another word.' : 'No shops yet. Add one in Parties.')); return; }
        rows.forEach(c => {
          const row = button('history-row customer-row uxm-target', '');
          const main = node('span', 'history-main');
          main.append(node('strong', '', c.name), node('span', '', [c.contact, c.phone ? 'Phone ' + c.phone : '', c.area].filter(Boolean).join(' · ')));
          const bal = Number(c.balance) || 0;
          row.append(main, node('span', bal > 0 ? 'customer-balance owed' : 'customer-balance', bal > 0 ? money(bal) : bal < 0 ? 'Credit ' + money(-bal) : 'Clear'));
          row.addEventListener('click', () => { sParty = c.id; pQuery = ''; showAll = false; drawStatement(); });
          box.append(row);
        });
      };
      q.addEventListener('input', () => { pQuery = q.value; fill(); });
      fill();
      sBody.append(tools, box);
      return;
    }
    const top = node('div', 'entry-body'); top.append(pBtn);
    sBody.append(top);
    const st = B.statement(p.id);
    const a = st.ageing;

    const sum = node('div', 'party-summary');
    const big = node('div', 'party-owes');
    big.append(node('span', '', st.closing > 0 ? 'Owes you' : st.closing < 0 ? 'You owe the shop' : 'Nothing owed'), node('strong', st.closing > 0 ? 'owed' : '', money(Math.abs(st.closing))));
    sum.append(big);
    const info = [p.contact, p.phone ? 'Phone ' + p.phone : '', p.gst ? 'GSTIN ' + p.gst : '', B.stateOf(p.state, p.gst), p.credit ? `${p.credit} days credit` : ''].filter(Boolean).join(' · ');
    if (info) sum.append(node('small', 'muted-text', info));
    const age = node('div', 'party-age');
    [['0 to 30 days', a.b0], ['31 to 60 days', a.b31], ['61+ days', a.b61]].forEach(([l, v]) => {
      const c = node('div', v > 0 ? 'age-cell has' : 'age-cell'); c.append(node('small', '', l), node('strong', '', money(v))); age.append(c);
    });
    sum.append(age);
    if (Math.abs(a.other) >= 1) sum.append(node('small', 'muted-text', `Other adjustments: ${a.other < 0 ? '- ' : ''}${money(Math.abs(a.other))}`));
    if (st.onAccount > 0) sum.append(node('small', 'muted-text', `${money(st.onAccount)} was received as general balance and is already taken off the oldest bills in the ageing above.`));
    const acts = node('div', 'bill-actions');
    const rec = button('button primary uxm-target span-2', 'Receive payment', 'rupee'); rec.addEventListener('click', () => receive(p.id));
    const inv = button('button secondary uxm-target', 'New invoice', 'plus'); inv.addEventListener('click', () => { if (App.billUi.newFor) App.billUi.newFor(p.id); });
    const wa = button('button secondary uxm-target', 'Send due list', 'share');
    wa.addEventListener('click', () => {
      const shop = B.settings.get();
      let phone = String(p.phone || '').replace(/\D/g, '');
      if (phone.length === 11 && phone[0] === '0') phone = phone.slice(1);   // 098765... -> 98765...
      if (phone.length === 10 && shop.countryCode) phone = String(shop.countryCode).replace(/\D/g, '') + phone;
      window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(statementText(st)), '_blank', 'noopener');
    });
    const shp = button('button secondary uxm-target', 'Share Statement PDF', 'share');
    shp.addEventListener('click', () => App.statementPdf.share(p.id));
    const exp = button('button secondary uxm-target', 'Export Statement PDF', 'download');
    exp.addEventListener('click', () => App.statementPdf.exportPdf(p.id));
    acts.append(rec, inv, wa, shp, exp);
    sum.append(acts);
    sBody.append(sum);

    // due invoices
    if (st.open.length) {
      sBody.append(node('h3', 'bill-h pad', 'Unpaid invoices'));
      const box = node('div', 'stock-list');
      st.open.forEach(o => {
        const row = button('history-row bill-row uxm-target', '');
        const main = node('span', 'history-main');
        const late = Math.floor((Date.now() - new Date(B.dueDateOf(o.bill) + 'T23:59:59').getTime()) / 86400000);
        main.append(node('strong', '', o.bill.number), node('span', late > 0 ? 'bline-warn' : '', `Due ${prettyDay(B.dueDateOf(o.bill))}` + (late > 0 ? `, ${late} ${App.plural(late, 'day')} overdue` : '')));
        row.append(main, node('span', 'customer-balance owed', money(o.due)));
        row.addEventListener('click', () => App.billUi.openBill(o.bill.number));
        box.append(row);
      });
      sBody.append(box);
    }

    // everything, newest first, with running balance
    sBody.append(node('h3', 'bill-h pad', 'All entries'));
    const box = node('div', 'stock-list');
    const rows = st.rows.slice().reverse();
    if (!rows.length) box.append(node('p', 'stock-meta', 'No bills or payments yet.'));
    (showAll ? rows : rows.slice(0, 60)).forEach(r => {
      const row = button('history-row bill-row uxm-target stmt-row', '');
      const main = node('span', 'history-main');
      main.append(node('strong', '', r.text), node('span', '', [r.time ? prettyDay(r.time) : '', r.ref].filter(Boolean).join(' · ')));
      const side = node('span', 'bill-row-side');
      const amtText = r.debit > 0 ? '+ ' + money(r.debit) : r.credit > 0 ? '- ' + money(r.credit) : '';
      if (amtText) side.append(node('strong', r.debit > 0 ? 'stmt-debit' : 'stmt-credit', amtText));
      side.append(node('span', 'muted-text', 'Balance ' + money(r.balance)));
      row.append(main, side);
      if (r.type === 'payment') row.addEventListener('click', () => voidDialog(r.ref));
      else if (r.ref && r.type !== 'opening') row.addEventListener('click', () => App.billUi.openBill(String(r.ref).replace(/-(R\d+|X)$/, '')));
      else row.disabled = true;
      box.append(row);
    });
    if (!showAll && rows.length > 60) {
      const more = button('button secondary uxm-target', `Show all ${rows.length} entries`);
      more.addEventListener('click', () => { showAll = true; drawStatement(); });
      box.append(more);
    }
    sBody.append(box);
  }

  async function voidDialog(number) {
    const p = B.paymentsCollection.get(number);
    if (!p) return;
    if (!(await ui.confirm(`Cancel payment ${number}?`, `${money(p.amount)} received on ${prettyDay(p.date)} will be taken out and the shop owes it again. Use this only for a mistake.`, 'Cancel payment', true))) return;
    const r = B.voidPayment(number);
    if (!r.ok) ui.notify(r.error, 'error'); else { ui.notify('Payment cancelled.'); if (shown(lEl)) drawPayments(); else drawStatement(); }
  }
})();
