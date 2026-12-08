/* drawer.js - the left slide-in menu (hamburger button in the header). Lists every screen, plus Backup, Restore and Account.
 *
 * It reads the screen lists when it OPENS, so any screen registered with App.registerView / App.registerSubView shows up
 * with no edit here. Top level: Home, Add stock, Stock list, Bill, Parties. One 'More' accordion holds the rest in groups (Money, Records, Stock tools, Insights, Other).
 * Back gesture: opening pushes one history entry, so Android back (popstate) closes the menu instead of leaving the app.
 * Focus: while open, #shell is `inert` (nothing behind can be focused), Tab wraps inside, Escape and backdrop tap close it,
 * focus goes back to the hamburger button.
 */
(() => {
  'use strict';
  const App = window.App;
  const { $, node, icon, button } = App;
  
  App.addIcons('<symbol id="i-chevron" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>');
  let wrap, panel, list, opener, isOpen = false, pushed = false;

  function build() {
    wrap = node('div', 'drawer'); wrap.id = 'drawer';
    const back = node('div', 'drawer-backdrop'); back.addEventListener('click', () => close());
    panel = node('aside', 'drawer-panel');
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Menu');
    const head = node('div', 'drawer-head');
    const brand = node('span', 'brand-mark'); brand.append(icon('shirt'));
    const t = node('div'); t.append(node('strong', '', 'Shirt Inventory'), node('span', '', 'All screens'));
    const x = button('icon-button uxm-hit-area', '', 'x'); x.setAttribute('aria-label', 'Close menu');
    x.addEventListener('click', () => close());
    head.append(brand, t, x);
    list = node('nav', 'drawer-list'); list.setAttribute('aria-label', 'Screens');
    panel.append(head, list);
    wrap.append(back, panel);
    document.body.append(wrap);
    panel.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const f = [...panel.querySelectorAll('button:not([disabled])')].filter(b => !b.closest('[inert]'));
      if (!f.length) return;
      const a = document.activeElement;
      if (e.shiftKey && (a === f[0] || !panel.contains(a))) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (a === f[f.length - 1] || !panel.contains(a))) { e.preventDefault(); f[0].focus(); }
    });
  }

  const row = (label, ic, onGo, id) => {
    const b = button('drawer-item uxm-target', label, ic);
    if (id) b.dataset.id = id;
    b.addEventListener('click', () => close(true, onGo));
    return b;
  };

  // Everyday screens stay on top; everything else lives under ONE "More" item, in plain groups.
  const TOP = ['home', 'business', 'add', 'stock', 'bill', 'customers'];
  const GROUPS = [
    ['Money', ['receive', 'payments', 'outstanding', 'statement']],
    ['Records', ['bills', 'history']],
    ['Stock tools', ['designs', 'count']],
    ['Insights', ['reports']]
  ];
  const openState = { more: false, bill: false }; // accordion open/closed, remembered for this visit only (not saved)

  function setMore(key, on, toggleBtn, body) {
    openState[key] = on;
    toggleBtn.setAttribute('aria-expanded', String(on));
    body.classList.toggle('open', on);
    body.inert = !on;
  }

  /** "Bill" is a dropdown with two choices that open the same composer in a mode (App.billUi.open in view-bill.js). */
  function billMenu(into, cur) {
    const mode = cur === 'bill' && App.billUi.mode ? App.billUi.mode() : '';
    const toggle = button('drawer-item drawer-more uxm-target', 'Bill', 'receipt');
    toggle.setAttribute('aria-controls', 'drawer-bill-body');
    toggle.append(icon('chevron'));
    const body = node('div', 'drawer-more-body'); body.id = 'drawer-bill-body';
    const inner = node('div', 'drawer-more-inner');
    [['invoice', 'Invoice', 'receipt'], ['challan', 'Challan (delivery note)', 'box']].forEach(([m, label, ic]) => {
      const b = row(label, ic, () => App.billUi.open(m), 'bill-' + m);
      if (mode === m) b.setAttribute('aria-current', 'page');
      inner.append(b);
    });
    body.append(inner);
    if (mode) toggle.classList.add('has-current');
    setMore('bill', openState.bill || !!mode, toggle, body);
    toggle.addEventListener('click', () => setMore('bill', !openState.bill, toggle, body));
    into.append(toggle, body);
  }

  function fill() {
    const items = new Map();
    App.views.filter(v => !v.hideTab).forEach(v => items.set(v.id, { label: v.label, icon: v.icon, go: () => App.ui.show(v.id) }));
    (App.subViews ? App.subViews() : []).forEach(s => items.set(s.id, { label: s.label, icon: s.icon, go: () => App.ui.openSub(s.id) }));
    const cur = App.ui.currentId ? App.ui.currentId() : '';
    const add = (id, into) => {
      const it = items.get(id);
      if (!it) return false;
      const b = row(it.label, it.icon || 'grid', it.go, id);
      if (id === cur) b.setAttribute('aria-current', 'page');
      into.append(b);
      return true;
    };
    list.replaceChildren();
    TOP.forEach(id => { if (id === 'bill' && items.has('bill') && App.billUi && App.billUi.open) billMenu(list, cur); else add(id, list); });

    // Anything registered later that is not named above goes into "Other" so it is never lost.
    const named = new Set([...TOP, 'settings', ...GROUPS.flatMap(g => g[1])]);
    const groups = GROUPS.concat([['Other', [...items.keys()].filter(id => !named.has(id))]]);
    const toggle = button('drawer-item drawer-more uxm-target', 'More', 'more');
    toggle.setAttribute('aria-controls', 'drawer-more-body');
    toggle.append(icon('chevron'));
    const body = node('div', 'drawer-more-body'); body.id = 'drawer-more-body';
    const inner = node('div', 'drawer-more-inner');
    let any = false;
    groups.forEach(([title, ids]) => {
      const have = ids.filter(id => items.has(id));
      if (!have.length) return;
      const g = node('div', 'drawer-group');
      g.setAttribute('role', 'group');
      const h = node('div', 'drawer-heading', title); h.id = 'dh-' + title.replace(/\W/g, '');
      g.setAttribute('aria-labelledby', h.id);
      g.append(h);
      have.forEach(id => { add(id, g); any = true; });
      inner.append(g);
    });
    body.append(inner);
    if (any) {
      const inMore = !!inner.querySelector('[aria-current]');
      if (inMore) toggle.classList.add('has-current');
      setMore('more', openState.more || inMore, toggle, body);
      toggle.addEventListener('click', () => setMore('more', !openState.more, toggle, body));
      list.append(toggle, body);
    }

    list.append(node('div', 'drawer-sep'));
    add('settings', list); // Settings (gear): backup, restore, theme, business details...
    const s = App.google.status();
    const acct = row(App.google.signedIn() ? 'Account and sync' : 'Sign in and sync', 'cloud', () => App.ui.openAccount());
    acct.append(node('small', '', s.label));
    list.append(acct);
  }
  function open() {
    if (isOpen) return;
    if (!wrap) build();
    fill();
    isOpen = true;
    opener = document.activeElement;
    try { history.pushState({ drawer: 1 }, ''); pushed = true; } catch (e) { pushed = false; }
    $('shell').inert = true; $('homeFab').inert = true;
    wrap.classList.add('open');
    $('menuBtn').setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKey, true);
    (list.querySelector('[aria-current]') || list.firstElementChild).focus({ preventScroll: true });
  }

  /** close(toTarget, then): toTarget = true when an item was tapped (focus then belongs to the screen, not the button).
   *  then() runs after the menu's history entry is gone, so the new screen or pop-up can add its own safely. */
  function close(toTarget, then) {
    if (!isOpen) return;
    isOpen = false;
    wrap.classList.remove('open');
    $('shell').inert = false; $('homeFab').inert = false;
    $('menuBtn').setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey, true);
    if (pushed) {
      pushed = false;
      App.ui.popIgnore = (App.ui.popIgnore || 0) + 1;   // popIgnore: backnav.js must not treat this back as the user's
      if (then) {
        let done = false;
        const run = () => { if (done) return; done = true; window.removeEventListener('popstate', run); then(); };
        window.addEventListener('popstate', run);
        setTimeout(run, 500);   // in case the browser never reports the step back
      }
      history.back();
    } else if (then) then();
    if (!toTarget && opener && opener.focus) opener.focus({ preventScroll: true });
  }

  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
  // Android back / browser back: the pushed entry is already gone, so only close the menu.
  window.addEventListener('popstate', () => { if (isOpen) { pushed = false; close(); } });

  App.ui.isDrawerOpen = () => isOpen;
  App.ui.openDrawer = open;
  App.ui.closeDrawer = close;
  $('menuBtn').addEventListener('click', () => (isOpen ? close() : open()));
})();
