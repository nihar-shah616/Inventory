/* app.js - the app shell: login screen, tabs, header status, toast, dialogs, account panel.
 * Screens register themselves with App.registerView() (see core.js) and never touch this file. */
(() => {
  'use strict';
  const App = window.App;
  const { $, node, icon, button, plural, numberText, replay, updateNumber } = App;
  const ui = App.ui;

  /* ---------- announcements and toast ---------- */
  ui.announce = m => { $('announcement').textContent = m; };
  let toastTimer, toastAction = null;
  ui.hideToast = () => {
    clearTimeout(toastTimer);
    if ($('toast').contains(document.activeElement)) document.activeElement.blur();
    $('toast').hidden = true;
    toastAction = null;
  };
  /** notify(message, 'success'|'error', { actionLabel, onAction, duration }) */
  ui.notify = (message, kind = 'success', opts = {}) => {
    const toast = $('toast');
    toast.dataset.kind = kind;
    $('toast-message').textContent = message;
    $('toast-icon').replaceChildren(icon(kind === 'success' ? 'check' : 'alert'));
    const act = $('toast-action');
    act.hidden = !opts.actionLabel;
    act.textContent = opts.actionLabel || '';
    toastAction = opts.onAction || null;
    toast.hidden = false;
    replay($('toast-icon'), 'uxm-secondary');
    ui.announce(message);
    if (kind === 'success' && App.settings.get('vibrate') && navigator.vibrate) navigator.vibrate(25); // Settings > More options
    clearTimeout(toastTimer);
    if (kind === 'success' || opts.duration) {
      toastTimer = setTimeout(() => { if (!toast.matches(':hover')) ui.hideToast(); }, opts.duration || 6500);
    }
  };
  $('toast-close').addEventListener('click', ui.hideToast);
  $('toast-action').addEventListener('click', () => { const fn = toastAction; ui.hideToast(); if (fn) fn(); });

  /* ---------- the one reusable dialog ---------- */
  const dlg = $('dialog');
  let dialogResolve = null;
  ui.closeDialog = value => dlg.close(value);
  /** dialog({ title, text, content: node | close => node, actions: [{label, value, kind}] }) -> Promise<value> */
  ui.dialog = ({ title, text = '', content = null, actions = [] }) => new Promise(resolve => {
    if (dlg.open) { resolve('cancel'); return; }
    $('dialog-title').textContent = title;
    $('dialog-text').textContent = text;
    $('dialog-text').hidden = !text;
    const slot = $('dialog-content');
    const body = typeof content === 'function' ? content(v => dlg.close(v)) : content;
    slot.replaceChildren(...(body ? [body] : []));
    const bar = $('dialog-actions');
    bar.replaceChildren();
    actions.forEach((a, i) => {
      const b = node('button', 'button uxm-target ' + (a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'secondary danger' : 'secondary'), a.label);
      b.value = a.value;
      if (i === 0 && a.kind !== 'primary') b.autofocus = true;
      bar.append(b);
    });
    dlg.returnValue = '';
    dialogResolve = resolve;
    dlg.showModal();
  });
  dlg.addEventListener('close', () => {
    const r = dialogResolve; dialogResolve = null;
    if (r) r(dlg.returnValue || 'cancel');
  });
  ui.confirm = (title, text, label, danger) => ui.dialog({
    title, text,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label, value: 'confirm', kind: danger ? 'danger' : 'primary' }]
  }).then(v => v === 'confirm');

  /* The three totals (pieces, designs, low-stock sizes) now live only on the Home dashboard (view-home.js), which draws them
   * from App.store.totals() each time Home opens or stock changes. Nothing else needs them here. */

  /* ---------- screens (no tab bar: the side menu in drawer.js and the round Home button are the navigation) ---------- */
  let active = null;
  const panels = {};
  ui.show = (id, focus = false) => {
    const view = App.views.find(v => v.id === id);
    if (!view) return;
    if (active !== id) {
      ui.hideToast();
      const first = active === null;
      active = id;
      App.views.forEach(v => { panels[v.id].hidden = v.id !== id; });
      $('shell').dataset.view = id; // lets css hide the totals strip on Home
      $('homeFab').hidden = id === 'home' || $('shell').hidden;
      $('page-title').textContent = view.title || view.label;
      $('page-description').textContent = view.description || '';
      if (view.show) view.show();
      window.scrollTo(0, 0);
      replay(panels[id], 'view-enter');
      if (ui.syncBar) ui.syncBar();
      // The control that was tapped may now be hidden: keep keyboard and screen reader position sensible.
      if (!first) $('page-title').focus({ preventScroll: true });
    }
    if (focus) $('page-title').focus({ preventScroll: true });
  };
  ui.activeView = () => active;
  ui.currentId = () => (active === 'more' && ui.currentSub ? ui.currentSub() || 'more' : active);

  function buildViews() {
    App.views.forEach(view => {
      const panel = node('section', 'view');
      panel.id = 'pg-' + view.id;
      panel.setAttribute('aria-label', view.label);
      panel.hidden = true;
      $('views').append(panel);
      panels[view.id] = panel;
      view.mount(panel);
    });
  }
  $('homeFab').addEventListener('click', () => ui.show('home'));

  /* ---------- keep the Home button (and toasts) clear of a sticky bottom bar ----------
   * Every sticky action bar (Add stock, Bill, Stock count, Receive payment) has the class .entry-foot. We measure how much of the
   * screen the visible bar covers and publish it as --sticky-bar-h on <html>; home.css lifts the Home button and toast by that much.
   * Measured again on scroll, resize, screen change and when a screen redraws its bar (coalesced with a short timer, one rect read per bar). */
  let barQueued = false;
  function syncBar() {
    barQueued = false;
    let h = 0;
    if (active) {
      for (const b of panels[active].querySelectorAll('.entry-foot')) {
        const r = b.getBoundingClientRect();
        // Only lift when the bar really reaches the Home button's resting spot; a bar that sits higher up (short page) needs no lift.
        const rest = 16 + 60;   // the floating button: 16px from the bottom, 60px tall
        if (r.height > 0 && window.innerHeight - r.bottom < rest) { h = Math.max(h, Math.round(window.innerHeight - r.top)); }
      }
    }
    document.documentElement.style.setProperty('--sticky-bar-h', Math.max(0, h) + 'px');
  }
  const queueBar = () => { if (!barQueued) { barQueued = true; setTimeout(syncBar, 30); } };
  window.addEventListener('scroll', queueBar, { passive: true });
  window.addEventListener('resize', queueBar);
  new MutationObserver(queueBar).observe($('views'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  ui.syncBar = queueBar;

  /* ---------- header sync chip and account panel ---------- */
  function renderChip() {
    const s = App.google.status();
    $('syncChip').dataset.state = s.state;
    $('syncLabel').textContent = s.label;
  }
  App.on('syncstate', renderChip);
  setInterval(renderChip, 30000);

  ui.openAccount = async () => {
    const g = App.google;
    const signed = g.signedIn();
    const s = g.status();
    const last = App.meta.lastSync ? App.prettyDateTime(new Date(App.meta.lastSync)) : 'not yet';
    const text = signed
      ? `Signed in as ${App.meta.user.email}. Status: ${s.label}. Last synced: ${last}.`
      : 'You are not signed in. Stock is saved on this phone only. Sign in to keep a copy in your Google account.';
    const actions = signed
      ? [{ label: 'Sync now', value: 'sync', kind: 'primary' }, { label: 'Open Google Sheet', value: 'open' }, { label: 'Sign out', value: 'out', kind: 'danger' }, { label: 'Close', value: 'cancel' }]
      : [{ label: 'Sign in with Google', value: 'in', kind: 'primary' }, { label: 'Close', value: 'cancel' }];
    const v = await ui.dialog({ title: signed ? 'Google account' : 'Save to Google', text, actions });
    if (v === 'sync') g.syncNow({ interactive: true });
    else if (v === 'open') { if (g.sheetUrl()) window.open(g.sheetUrl(), '_blank', 'noopener'); else ui.notify('Sync once to create the sheet.', 'error'); }
    else if (v === 'in') signInFlow();
    else if (v === 'out') {
      if (await ui.confirm('Sign out?', 'Your stock stays on this phone. It will stop syncing until you sign in again.', 'Sign out', true)) { g.signOut(); showLogin(); }
    }
  };
  $('syncChip').addEventListener('click', () => {
    if (App.google.status().state === 'reauth') App.google.reconnect();
    else ui.openAccount();
  });

  /* ---------- login ---------- */
  function loginMessage(text) { const m = $('login-msg'); m.textContent = text; m.hidden = !text; }
  async function signInFlow() {
    loginMessage('');
    try {
      await App.google.signIn();
      enterApp();
    } catch (e) {
      const text = {
        not_configured: 'Google sign-in is not set up yet. Add your Client ID in js/config.js (see PROJECT.md, section 5). You can continue without signing in.',
        offline: 'You need signal to sign in. Continue without signing in for now, and sign in later from the top bar.',
        popup_failed: 'The Google window was blocked. Allow pop-ups for this app and try again.',
        access_denied: 'Sign-in was cancelled.'
      }[e.message] || 'Could not sign in. Check your signal and try again.';
      if ($('login').hidden) ui.notify(text, 'error'); else loginMessage(text);
    }
  }
  function showLogin() { $('shell').hidden = true; $('homeFab').hidden = true; $('login').hidden = false; loginMessage(''); }
  $('login-google').addEventListener('click', signInFlow);
  $('login-local').addEventListener('click', () => { App.meta.mode = 'local'; App.saveMeta(); enterApp(); });

  function enterApp() {
    $('login').hidden = true;
    $('shell').hidden = false;
    $('homeFab').hidden = active === 'home';
    renderChip();
    if (!active) ui.show(App.views[0].id);
  }

  /* ---------- start ---------- */
  App.start = () => {
    App.store.load();
    buildViews();
    if (App.store.repaired) ui.notify('Some stock had changed outside the app. It was corrected in History.', 'error', { duration: 9000 });
    if (App.meta.mode === 'google' || App.meta.mode === 'local') enterApp(); else showLogin();
    App.google.start();
  };
})();
