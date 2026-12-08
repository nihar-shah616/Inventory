/* backnav.js - the phone's Back button / swipe-back (popstate) must never close the whole app by accident.
 *   - Side menu: handled in drawer.js (it pushes its own history entry). This file only steps aside for it.
 *   - Dialogs (<dialog id="dialog">): opening one pushes an entry; Back closes the dialog, nothing else.
 *   - Any screen other than Home: the first move away from Home pushes one entry; Back returns to Home. Back on Home leaves the app.
 * Our own history.back() calls are counted in App.ui.popIgnore so they are not mistaken for the user's Back.
 * Everything history-related for Android lives here, so a native wrapper (Capacitor "backButton") can call App.ui.hardwareBack() instead. */
(() => {
  'use strict';
  const App = window.App;
  const { $ } = App;
  const ui = App.ui;
  const dlg = $('dialog');
  let viewPushed = false, dialogPushed = false;
  ui.popIgnore = ui.popIgnore || 0;

  const back = () => { ui.popIgnore++; try { history.back(); } catch { ui.popIgnore--; } };

  /* ----- screens ----- */
  ['show', 'openSub'].forEach(name => {
    const original = ui[name];
    if (typeof original !== 'function') return;
    ui[name] = (...args) => {
      const r = original(...args);
      const home = ui.activeView && ui.activeView() === 'home';
      if (home && viewPushed) { viewPushed = false; back(); }
      else if (!home && !viewPushed) {
        // Slight delay: a side-menu tap closes the menu (one history step back) first.
        setTimeout(() => {
          if (viewPushed || (ui.isDrawerOpen && ui.isDrawerOpen()) || !(ui.activeView && ui.activeView() !== 'home')) return;
          try { history.pushState({ view: 1 }, ''); viewPushed = true; } catch { /* ignore */ }
        }, 250);
      }
      return r;
    };
  });

  /* ----- dialogs ----- */
  new MutationObserver(() => {
    if (dlg.open && !dialogPushed) { try { history.pushState({ dialog: 1 }, ''); dialogPushed = true; } catch { /* ignore */ } }
  }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
  dlg.addEventListener('close', () => { if (dialogPushed) { dialogPushed = false; back(); } });

  /* ----- the Back button ----- */
  window.addEventListener('popstate', () => {
    if (ui.popIgnore > 0) { ui.popIgnore--; return; }
    if (ui.isDrawerOpen && ui.isDrawerOpen()) return;                 // drawer.js closes the menu
    if (dlg.open) { dialogPushed = false; dlg.close('cancel'); return; }
    if (viewPushed) { viewPushed = false; if (ui.activeView && ui.activeView() !== 'home') ui.show('home'); }
  }, true);

  /** For a native wrapper: call this from its Back-button event. */
  ui.hardwareBack = () => history.back();
})();
