/* customers.js - "Customers" screen: name, phone, optional GST number and balance owed.
 * Stored in localStorage key shirt-inv-customers, synced to the sheet tab "Customers".
 * Billing (later) must change balances ONLY through App.customers.addBalance(), so every change is recorded
 * the same way. Stock is not touched here. */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button, normalise, $ } = App;
  const ui = App.ui;
  App.addIcons('<symbol id="i-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></symbol>');

  const customers = App.customers = App.makeCollection({
    key: 'shirt-inv-customers', tab: 'Customers',
    // New columns are added at the END so old sheet rows and old phones keep working (missing = empty).
    fields: [{ k: 'name', label: 'Name' }, { k: 'phone', label: 'Phone' }, { k: 'gst', label: 'GST number' }, { k: 'balance', label: 'Balance owed', num: true },
      { k: 'address', label: 'Address' }, { k: 'area', label: 'City / area' }, { k: 'pincode', label: 'Pincode' },
      // Wholesale (added at the END again): contact person, state, credit days, default discount %, own rates ("5678=150" lines as JSON).
      { k: 'contact', label: 'Contact person' }, { k: 'state', label: 'State' }, { k: 'credit', label: 'Credit days', num: true },
      { k: 'disc', label: 'Default discount %', num: true }, { k: 'rates', label: 'Own rates' }]
  });

  /** A party's own rate per design: { '5678': 150 }. Empty object when none. */
  customers.ratesOf = c => {
    try { const o = JSON.parse(c && c.rates ? c.rates : '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
  };

  /** Address as printable lines: the typed address lines, then "City - 380001". Works for old customers (no address = []). */
  customers.addressLines = c => {
    if (!c) return [];
    const out = String(c.address || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const area = String(c.area || '').trim(), pin = String(c.pincode || '').trim();
    const last = [area, pin].filter(Boolean).join(' - ');
    if (last) out.push(last);
    return out;
  };
  customers.addressText = c => customers.addressLines(c).join('\n');

  /** Billing hook: add (or with a negative number, take off) money owed by a customer. Returns false if not found. */
  customers.addBalance = (id, delta) => {
    const c = customers.get(id);
    const n = Number(delta);
    if (!c || !Number.isFinite(n)) return false;
    return customers.put({ id, balance: Math.round(((Number(c.balance) || 0) + n) * 100) / 100 });
  };

  customers.edit = c => editor(c || null); // used by the party statement (view-party.js)

  let root, listEl = null, query = '';
  App.registerView({
    id: 'customers', label: 'Parties', icon: 'user', order: 50,
    title: 'Parties (shops)', description: 'The shops you sell to. Tap one for its statement.',
    mount(el) { root = el; },
    show() { render(); }
  });
  App.on('extras-changed', () => { if (root && !root.hidden) render(); });
  App.on('records-synced', () => { if (root && !root.hidden) render(); });

  function render() {
    const all = customers.list().sort((a, b) => a.name.localeCompare(b.name));
    const panel = node('div', 'panel');
    const tools = node('div', 'stock-tools tools-even');
    const search = node('div', 'search-field');
    const sIcon = node('span'); sIcon.append(icon('search'));
    const input = node('input');
    input.type = 'search'; input.placeholder = 'Search by shop, contact, phone, GSTIN or address'; input.setAttribute('aria-label', 'Search parties');
    input.value = query;
    input.addEventListener('input', () => { query = input.value; renderList(all); });
    search.append(sIcon, input);
    const add = button('button primary uxm-target', 'Add a party (shop)', 'plus');
    add.addEventListener('click', () => editor(null));
    tools.append(search, add);
    listEl = node('div', 'stock-list customer-list');
    panel.append(tools, listEl);
    root.replaceChildren(panel);
    renderList(all);
  }

  function renderList(all) {
    const q = query.trim().toLowerCase();
    const rows = q ? all.filter(c => c.name.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q)
      || (c.contact || '').toLowerCase().includes(q) || (c.gst || '').toLowerCase().includes(q)
      || customers.addressText(c).toLowerCase().includes(q)) : all;
    listEl.replaceChildren();
    if (!all.length) {
      const empty = node('div', 'empty');
      const sym = node('span', 'empty-icon'); sym.append(icon('user'));
      const add = button('button primary uxm-target', 'Add the first party', 'plus');
      add.addEventListener('click', () => editor(null));
      empty.append(sym, node('h3', '', 'No parties yet'), node('p', '', 'Add a shop you sell to, with its GSTIN and phone.'), add);
      listEl.append(empty);
      return;
    }
    if (!rows.length) { listEl.append(node('p', 'stock-meta', 'No party matches that search.')); return; }
    rows.forEach(c => {
      const wrap = node('div', 'party-card');
      const row = node('button', 'history-row customer-row uxm-target');
      row.type = 'button';
      const main = node('span', 'history-main');
      main.append(node('strong', '', c.name));
      const who = [c.contact, c.phone ? 'Phone ' + c.phone : ''].filter(Boolean).join(' · ');
      main.append(node('span', '', who || 'No contact yet'));
      if (c.gst) main.append(node('span', 'party-gstin', 'GSTIN ' + c.gst));
      const addr = customers.addressLines(c).join(', ');
      if (addr) main.append(node('span', 'customer-addr', addr));
      const owed = Number(c.balance) || 0;
      const bal = node('span', 'customer-balance ' + (owed > 0 ? 'owed' : 'clear'),
        owed > 0 ? `Owes ${App.money(owed)}` : 'Nothing owed');
      row.append(main, bal);
      // Tap the party for its statement (invoices, payments, ageing); the small Edit button changes its details.
      row.addEventListener('click', () => { if (App.party && App.party.open) App.party.open(c.id); else editor(c); });
      const edit = node('button', 'text-button uxm-target party-edit', 'Edit'); edit.type = 'button';
      edit.setAttribute('aria-label', 'Edit ' + c.name);
      edit.addEventListener('click', () => editor(c));
      wrap.append(row, edit);
      listEl.append(wrap);
    });
  }

  /* ---------- State picker: type 2 letters (name or short code such as GJ, MH) or tap the arrow ---------- */
  const SHORT = {
    'Jammu and Kashmir': 'jk', 'Himachal Pradesh': 'hp', 'Punjab': 'pb', 'Chandigarh': 'ch', 'Uttarakhand': 'uk', 'Haryana': 'hr', 'Delhi': 'dl',
    'Rajasthan': 'rj', 'Uttar Pradesh': 'up', 'Bihar': 'br', 'Sikkim': 'sk', 'Arunachal Pradesh': 'ar', 'Nagaland': 'nl', 'Manipur': 'mn',
    'Mizoram': 'mz', 'Tripura': 'tr', 'Meghalaya': 'ml', 'Assam': 'as', 'West Bengal': 'wb', 'Jharkhand': 'jh', 'Odisha': 'od',
    'Chhattisgarh': 'cg', 'Madhya Pradesh': 'mp', 'Gujarat': 'gj', 'Dadra and Nagar Haveli and Daman and Diu': 'dd', 'Maharashtra': 'mh',
    'Karnataka': 'ka', 'Goa': 'ga', 'Lakshadweep': 'ld', 'Kerala': 'kl', 'Tamil Nadu': 'tn', 'Puducherry': 'py',
    'Andaman and Nicobar Islands': 'an', 'Telangana': 'ts', 'Andhra Pradesh': 'ap', 'Ladakh': 'la'
  };
  const stateNames = () => Object.values(App.billing.STATES).sort();
  const letters = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const byCode = k => stateNames().filter(n => SHORT[n] === k);
  const byStart = k => stateNames().filter(n => letters(n).startsWith(k));
  const byWord = k => stateNames().filter(n => n.toLowerCase().split(' ').some(w => w !== 'and' && w.startsWith(k)));
  const stateMatches = q => { const k = letters(q); return k ? [...new Set([...byCode(k), ...byStart(k), ...byWord(k)])] : stateNames(); };

  /** Full state name for what was typed; '' for an empty box; null when it is not clear which state is meant. */
  App.stateName = q => {
    const t = String(q || '').trim();
    if (!t) return '';
    if (/^\d{2}$/.test(t)) return App.billing.STATES[t] || null;
    const k = letters(t);
    if (!k) return null;
    const exact = stateNames().find(n => letters(n) === k);
    if (exact) return exact;
    let found = [...new Set([...byCode(k), ...byStart(k)])];
    if (!found.length) found = byWord(k);
    return found.length === 1 ? found[0] : null;
  };

  /** Turns a text box that is already on the form into the state picker. */
  App.stateField = box => {
    const wrap = node('div', 'state-pick'), row = node('div', 'state-row'), list = node('div', 'state-list');
    const arrow = node('button', 'state-arrow uxm-target'); arrow.type = 'button'; arrow.append(App.icon('chevron'));
    arrow.setAttribute('aria-label', 'Show all states');
    const hint = node('small', 'error', 'Pick the state from the list.'); hint.hidden = true;
    list.setAttribute('role', 'listbox'); list.hidden = true;
    box.autocomplete = 'off'; box.placeholder = 'e.g. GJ or Guj';
    box.replaceWith(wrap); row.append(box, arrow); wrap.append(row, list, hint);

    let found = [], at = -1;
    const close = () => { list.hidden = true; at = -1; };
    const pick = name => { box.value = name; hint.hidden = true; close(); box.dispatchEvent(new Event('change', { bubbles: true })); };
    const mark = () => [...list.children].forEach((o, i) => { o.classList.toggle('active', i === at); if (i === at) o.scrollIntoView({ block: 'nearest' }); });
    const show = names => {
      found = names; at = -1;
      list.replaceChildren(...names.map(n => {
        const o = node('button', 'state-option', n); o.type = 'button'; o.setAttribute('role', 'option');
        o.addEventListener('click', () => pick(n));
        return o;
      }));
      list.hidden = !names.length;
    };
    list.addEventListener('mousedown', e => e.preventDefault());   // keep the cursor where it is while choosing
    arrow.addEventListener('click', () => (list.hidden ? show(stateNames()) : close()));
    box.addEventListener('input', () => { hint.hidden = true; if (box.value.trim()) show(stateMatches(box.value)); else close(); });
    wrap.addEventListener('keydown', e => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') at = Math.max(0, Math.min(found.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      else if (e.key === 'Enter' && (at >= 0 || found.length)) { e.preventDefault(); e.stopPropagation(); pick(found[Math.max(0, at)]); return; }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      else return;
      e.preventDefault(); mark();
    });
    wrap.addEventListener('focusout', e => {
      if (wrap.contains(e.relatedTarget)) return;
      close();
      const name = App.stateName(box.value);
      hint.hidden = name !== null;
      if (name !== null && name !== box.value) pick(name);
    });
  };

  function editor(existing) {
    const isNew = !existing;
    const form = node('div', 'customer-form');
    const input = (id, opts = {}) => {
      const i = node('input'); i.id = id;
      i.autocomplete = 'off';
      Object.assign(i, opts);
      return i;
    };
    const f = (label, hint, control) => {
      const wrap = node('div', 'field');
      const l = node('label', '', label); l.htmlFor = control.id;
      wrap.append(l, control);
      if (hint) wrap.append(node('small', 'muted-text', hint));
      return wrap;
    };
    const nameIn = input('c-name', { value: existing ? existing.name : '', placeholder: 'e.g. Sharma Kids Shop', maxLength: 80 });
    const contactIn = input('c-contact', { value: existing ? existing.contact || '' : '', placeholder: 'Person you deal with', maxLength: 60 });
    const stateIn = input('c-state', { value: existing ? existing.state || '' : '', maxLength: 40 });
    const creditIn = input('c-credit', { value: existing && existing.credit ? existing.credit : '', placeholder: 'e.g. 30', inputMode: 'numeric', maxLength: 3 });
    const discIn = input('c-disc', { value: existing && existing.disc ? existing.disc : '', placeholder: 'e.g. 5', inputMode: 'decimal', maxLength: 5 });
    const phoneIn = input('c-phone', { value: existing ? existing.phone || '' : '', placeholder: 'e.g. 98765 43210', inputMode: 'tel', maxLength: 20 });
    const gstIn = input('c-gst', { value: existing ? existing.gst || '' : '', placeholder: 'Optional, 15 characters', maxLength: 15 });
    gstIn.style.textTransform = 'uppercase';
    const addrIn = node('textarea'); addrIn.id = 'c-address'; addrIn.rows = 3; addrIn.maxLength = 200; addrIn.autocomplete = 'off';
    addrIn.value = existing ? existing.address || '' : ''; addrIn.placeholder = 'Shop or house number, street';
    const areaIn = input('c-area', { value: existing ? existing.area || '' : '', placeholder: 'e.g. Surat', maxLength: 60 });
    const pinIn = input('c-pincode', { value: existing ? existing.pincode || '' : '', placeholder: '6 digits', inputMode: 'numeric', maxLength: 6 });
    pinIn.addEventListener('input', () => { const v = pinIn.value.replace(/\D/g, ''); if (v !== pinIn.value) pinIn.value = v; });
    const balIn = input('c-balance', {
      type: 'number', inputMode: 'decimal', step: 'any',
      value: existing && Number(existing.balance) ? existing.balance : '', placeholder: '0'
    });
    form.append(
      f('Shop name', '', nameIn),
      f('Contact person · optional', '', contactIn),
      f('Phone', '', phoneIn),
      f('GSTIN · optional', 'The shop\'s 15-character GST number. It is printed on the bill.', gstIn),
      f('Address', 'Shown on the shop\'s bills.', addrIn),
      (() => { const p = node('div', 'pair'); p.append(f('City / area', '', areaIn), f('Pincode', '', pinIn)); return p; })(),
      f('State · optional', 'Decides CGST + SGST or IGST on the bill. If empty, it is taken from the GSTIN.', stateIn),
      (() => { const p = node('div', 'pair'); p.append(f('Credit days', '', creditIn), f('Usual discount %', '', discIn)); return p; })(),
      f('Balance owed (₹)', 'Opening balance: money this shop owed before using the app. Bills and payments change it.', balIn)
    );
    App.stateField(stateIn);
    const msg = node('p', 'error'); msg.hidden = true; msg.setAttribute('role', 'alert');
    form.append(msg);
    const setMsg = t => { msg.textContent = t; msg.hidden = !t; };

    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      e.preventDefault();
      const fields = [...form.querySelectorAll('input')];
      const idx = fields.indexOf(e.target);
      if (idx < fields.length - 1) fields[idx + 1].focus();
      else { const save = $('dialog-actions').querySelector('[value="save"]'); if (save) save.click(); }
    });

    const read = () => {
      const name = normalise(nameIn.value);
      if (!name) return { error: 'Enter the shop name.' };
      const phone = normalise(phoneIn.value);
      if (phone && !/^[0-9+() -]{6,20}$/.test(phone)) return { error: 'The phone number should only have digits, spaces, + or brackets.' };
      const gst = normalise(gstIn.value).toUpperCase();
      if (gst && !/^[0-9A-Z]{15}$/.test(gst)) return { error: 'A GST number has 15 letters and numbers. Check it, or leave it empty.' };
      const state = App.stateName(stateIn.value);
      if (state === null) return { error: 'Pick the state from the list, or leave it empty.' };
      const address = addrIn.value.split(/\r?\n/).map(normalise).filter(Boolean).join('\n');
      const area = normalise(areaIn.value);
      const pincode = pinIn.value.trim();
      if (pincode && !/^\d{6}$/.test(pincode)) return { error: 'A pincode has 6 digits. Check it, or leave it empty.' };
      const raw = String(balIn.value || '').trim().replace(/,/g, '');
      let balance = 0;
      if (raw) {
        balance = Number(raw);
        if (!Number.isFinite(balance) || balance < 0 || balance > 10000000) return { error: 'Balance owed must be a number, 0 or more.' };
        balance = Math.round(balance * 100) / 100;
      }
      const creditRaw = creditIn.value.trim(), discRaw = discIn.value.trim().replace(/,/g, '');
      const credit = creditRaw ? Math.floor(Number(creditRaw)) : null;
      if (creditRaw && !(credit >= 0 && credit <= 365)) return { error: 'Credit days must be a number from 0 to 365.' };
      const disc = discRaw ? Number(discRaw) : null;
      if (discRaw && !(disc >= 0 && disc <= 100)) return { error: 'Usual discount must be from 0 to 100.' };
      return { value: { id: existing ? existing.id : newId(), name, contact: normalise(contactIn.value), phone, gst, address, area, pincode,
        state, credit, disc, rates: existing && existing.rates ? existing.rates : '', balance } };
    };

    const actions = [{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'save', kind: 'primary' }];
    if (!isNew) actions.splice(1, 0, { label: 'Delete', value: 'delete', kind: 'danger' });

    (async () => {
      for (;;) {
        const v = await ui.dialog({ title: isNew ? 'New party (shop)' : existing.name, content: form, actions });
        if (v === 'save') {
          const r = read();
          if (r.error) { setMsg(r.error); continue; }
          if (!customers.put(r.value)) { setMsg('Could not save. Check that phone storage is not full.'); continue; }
          ui.notify(isNew ? `${r.value.name} saved.` : `${r.value.name} updated.`);
          return;
        }
        if (v === 'delete') {
          const before = customers.get(existing.id);
          if (!customers.remove(existing.id)) { ui.notify('Could not delete. Try again.', 'error'); return; }
          ui.notify(`${existing.name} deleted.`, 'success', {
            actionLabel: 'Undo', onAction: () => { customers.put(before); ui.notify(`${before.name} is back.`); }
          });
        }
        return;
      }
    })();
  }

  function newId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
})();
