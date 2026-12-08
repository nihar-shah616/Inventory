/* fabnav.js - TRIAL: one round floating button that opens four choices (Home, Stock, New bill, Parties).
 * It replaces the bottom bar (bottomnav.js, kept in the project). TO GO BACK to the bottom bar: in index.html and sw.js
 * change "js/fabnav.js" to "js/bottomnav.js" and bump CACHE. The css for both lives in home.css; this file's rules
 * only apply because it puts the class "fabnav" on <html>.
 * Inside #shell, so it is hidden on the sign-in screen and inert while the side menu is open. */
(() => {
  'use strict';
  const App = window.App;
  const { $, node, icon } = App;
  const ui = App.ui;
  const root = document.documentElement;
  root.classList.add('fabnav');

  const ITEMS = [
    { id: 'home', label: 'Home', icon: 'home', go: () => ui.show('home') },
    { id: 'stock', label: 'Stock', icon: 'grid', go: () => ui.show('stock') },
    { id: 'bill', label: 'New bill', icon: 'receipt', go: () => (App.billUi && App.billUi.open ? App.billUi.open(App.billUi.mode()) : ui.show('bill')) },   // keeps a half-made challan a challan
    { id: 'customers', label: 'Parties', icon: 'user', go: () => ui.show('customers') }
  ];

  const shade = node('div', 'fab-shade'); shade.hidden = true;
  const wrap = node('div', 'fab-nav');
  const list = node('nav', 'fab-list'); list.id = 'fabList'; list.setAttribute('aria-label', 'Main'); list.hidden = true;
  const buttons = ITEMS.map(it => {
    const b = node('button', 'fab-item uxm-target');
    b.type = 'button';
    const round = node('span', 'fab-round'); round.append(icon(it.icon));
    b.append(node('span', 'fab-label', it.label), round);
    b.addEventListener('click', () => { set(false); it.go(); });
    list.append(b);
    return [it.id, b];
  });
  const main = node('button', 'fab-main');
  main.type = 'button';
  main.setAttribute('aria-controls', 'fabList');
  main.append(icon('plus'));
  wrap.append(list, main);
  $('shell').append(shade, wrap);

  function set(open) {
    list.hidden = !open; shade.hidden = !open;
    wrap.classList.toggle('open', open);
    main.setAttribute('aria-expanded', String(open));
    main.setAttribute('aria-label', open ? 'Close quick menu' : 'Open quick menu');
    if (!open) return;
    const cur = ui.activeView ? ui.activeView() : '';
    buttons.forEach(([id, b]) => { if (id === cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  }
  set(false);
  main.addEventListener('click', () => set(list.hidden));
  shade.addEventListener('click', () => set(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !list.hidden) { set(false); main.focus(); } });
  window.addEventListener('popstate', () => set(false));

  // A focused box that is removed (screen change, dialog closing) never sends focusout: bring the button back.
  const untype = () => root.classList.remove('typing');
  ['show', 'openSub'].forEach(name => {
    const original = ui[name];
    if (typeof original === 'function') ui[name] = (...args) => { const r = original(...args); const el = document.activeElement; if (!(typing(el) && el.offsetParent)) untype(); return r; };
  });
  $('dialog').addEventListener('close', untype);

  const typing = el => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|file)$/.test(el.type || '');
  document.addEventListener('focusin', e => { if (typing(e.target)) { root.classList.add('typing'); set(false); } });
  document.addEventListener('focusout', () => setTimeout(() => { if (!typing(document.activeElement)) root.classList.remove('typing'); }, 60));
})();
