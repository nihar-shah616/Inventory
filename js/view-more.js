/* view-more.js - the "More" tab: a simple menu that holds the screens that do not get their own tab.
 * Load this BEFORE the screens that use it (right after app.js).
 *
 *   App.registerSubView({ id, label, icon, order, title, description, mount(el), show() })
 *     same shape as App.registerView, but the screen lives inside More instead of the tab bar.
 *   App.ui.openSub(id)   jump straight to a screen inside More (e.g. 'bills').
 * A sub screen's root element gets `hidden` while not open, so "if (root && !root.hidden)" checks keep working.
 */
(() => {
  'use strict';
  const App = window.App;
  const { node, icon, button, $ } = App;
  App.addIcons('<symbol id="i-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></symbol>' +
    '<symbol id="i-back" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></symbol>');
  const subs = [];
  let menuEl, holder, backBar, backTitle, backLabel, current = null, viaMenu = false;

  App.subViews = () => subs; // read by the side menu (drawer.js)
  App.ui.currentSub = () => (current ? current.id : '');
  App.registerSubView = v => { subs.push(v); subs.sort((a, b) => (a.order || 50) - (b.order || 50)); if (menuEl) renderMenu(); };

  function renderMenu() {
    menuEl.replaceChildren();
    subs.forEach(s => {
      const row = button('more-row uxm-target', '');
      const sym = node('span', 'more-icon'); sym.append(icon(s.icon || 'grid'));
      const main = node('span', 'more-main');
      main.append(node('strong', '', s.label), node('span', '', s.description || ''));
      row.append(sym, main);
      row.addEventListener('click', () => open(s.id));
      menuEl.append(row);
    });
  }

  function open(id, direct) {
    const s = subs.find(x => x.id === id);
    if (!s) return;
    if (!s._el) { s._el = node('section', 'more-sub'); s._el.hidden = true; holder.append(s._el); if (s.mount) s.mount(s._el); }
    subs.forEach(x => { if (x._el) x._el.hidden = x !== s; });
    current = s; viaMenu = !!direct;
    menuEl.hidden = true;
    backBar.hidden = false;
    backTitle.textContent = s.label;
    backLabel.textContent = viaMenu ? 'Home' : 'More'; // opened from the side menu: Back goes Home, not to a list the user never saw
    $('page-title').textContent = s.title || s.label;
    $('page-description').textContent = s.description || '';
    if (s.show) s.show();
    window.scrollTo(0, 0);
  }

  function menu() {
    current = null;
    subs.forEach(x => { if (x._el) x._el.hidden = true; });
    backBar.hidden = true;
    menuEl.hidden = false;
    $('page-title').textContent = 'More';
    $('page-description').textContent = 'History, designs and all your bills.';
  }

  App.registerView({
    id: 'more', label: 'More', icon: 'more', order: 90, hideTab: true, // no tab: opened from the side menu
    title: 'More', description: 'History, designs and all your bills.',
    mount(el) {
      const panel = node('div', 'panel more-panel');
      menuEl = node('div', 'more-menu');
      backBar = node('div', 'more-back'); backBar.hidden = true;
      const back = button('button secondary uxm-target', '', 'back');
      backLabel = node('span', '', 'More'); back.append(backLabel);
      back.addEventListener('click', () => { if (viaMenu) App.ui.show('home'); else menu(); });
      backTitle = node('strong', '', '');
      backBar.append(back, backTitle);
      holder = node('div', 'more-holder');
      panel.append(menuEl, backBar, holder);
      el.append(panel);
      renderMenu();
    },
    show() { menu(); }
  });

  App.ui.openSub = id => {
    App.ui.show('more');
    open(id, true);
  };
})();
