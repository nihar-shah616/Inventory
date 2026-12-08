/* motion.js - small helpers that CSS cannot do alone. Owned by the Animation session.
 * Touches no other file: it only watches the DOM and App events. Everything is skipped under prefers-reduced-motion. */
(() => {
  'use strict';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const $ = id => document.getElementById(id);
  const num = t => Number(String(t).replace(/[^\d.-]/g, '')) || 0;
  const restart = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
  const later = (el, cls, ms) => setTimeout(() => el.classList.remove(cls), ms);

  /* Stat tiles: tell CSS if the number went up or down so it rolls in from the right side. */
  function watchStats() {
    ['tPieces', 'tDesigns', 'tLow'].forEach(id => {
      const el = $(id);
      if (!el) return;
      let last = num(el.textContent);
      new MutationObserver(() => {
        const now = num(el.textContent);
        el.dataset.dir = now < last ? 'down' : 'up';
        last = now;
      }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  /* Stock list: a group's "N pcs" total pulses when edited; groups stagger in when the tab opens. */
  function watchViews() {
    const views = $('views');
    if (!views) return;
    let staggerTimer = 0;
    new MutationObserver(list => {
      if (reduce.matches) return;
      for (const m of list) {
        if (m.type === 'childList' && m.target.classList && m.target.classList.contains('group-total')) {
          restart(m.target, 'pulse'); later(m.target, 'pulse', 200);
        } else if (m.type === 'attributes' && m.target.classList.contains('view-enter') && m.target.id === 'pg-stock'
                   && !(m.oldValue || '').includes('view-enter')) {
          const groups = m.target.querySelectorAll('.group');
          if (!groups.length || m.target.classList.contains('stagger')) continue;
          groups.forEach((g, i) => g.style.setProperty('--i', Math.min(i, 8)));
          m.target.classList.add('stagger');
          clearTimeout(staggerTimer);
          // Remove after the last animation so later searches do not re-animate every card.
          staggerTimer = setTimeout(() => {
            m.target.classList.remove('stagger');
            groups.forEach(g => g.style.removeProperty('--i'));
          }, 520);
        }
      }
    }).observe(views, { attributes: true, attributeOldValue: true, attributeFilter: ['class'], childList: true, subtree: true });
  }

  /* Size cell pulse when its quantity changes by the +/- buttons or typing. */
  function watchCells() {
    const views = $('views');
    if (!views) return;
    new MutationObserver(list => {
      if (reduce.matches) return;
      for (const m of list) {
        const t = m.target.nodeType === 3 ? m.target.parentNode : m.target;
        const cell = t && t.closest && t.closest('.cell');
        if (cell && t.classList.contains('count')) { restart(cell, 'pulse'); later(cell, 'pulse', 240); }
      }
    }).observe(views, { characterData: true, childList: true, subtree: true });
  }

  /* Header chip: small pop when the state label changes (e.g. Syncing -> Synced). */
  function watchChip() {
    const chip = $('syncChip');
    if (!chip) return;
    let state = chip.dataset.state;
    new MutationObserver(() => {
      if (chip.dataset.state === state || reduce.matches) return;
      state = chip.dataset.state;
      if (state === 'syncing') return;
      restart(chip, 'flip'); later(chip, 'flip', 240);
    }).observe(chip, { attributes: true, attributeFilter: ['data-state'] });
  }

  function init() { watchStats(); watchViews(); watchCells(); watchChip(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
