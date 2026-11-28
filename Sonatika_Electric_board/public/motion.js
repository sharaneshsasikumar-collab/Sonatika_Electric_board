/* =====================================================================
   motion.js — calm page transitions (the fix for "buttons fly in")
   ---------------------------------------------------------------------
   The navigation and buttons are drawn ONCE and stay mounted. When the
   user moves to another page only the content area (#app) changes:

   • Browsers with View Transitions:
       document.startViewTransition(update) takes a picture of the old
       content, runs the update, then cross-fades to the new content.
       The content has view-transition-name: content, the rest of the page
       (the "root") is shown live and is NOT animated, so the navigation
       does not move and the glass pill can glide on top (see the
       ::view-transition rules in components.css).
       Old content fades out in 90 ms; new content fades in with a 12 px
       rise over ~210 ms using the default-spatial spring. M3 calls this
       "fade through". There is no horizontal movement at all.
   • Older browsers: the update happens immediately, then the new content
     fades in with the same small rise (Web Animations API).
   • prefers-reduced-motion: a very short cross-fade, no movement.

   The optional first-load entrance plays only once per browser session
   (sessionStorage) and is just a fade with a small rise, never a slide.
   ===================================================================== */
(() => {
  'use strict';

  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const supportsVT = typeof document.startViewTransition === 'function';

  const css = name => getComputedStyle(root).getPropertyValue(name).trim();
  const spring = name => ({
    easing: css(`--md-spring-${name}`) || 'cubic-bezier(0.2, 0, 0, 1)',
    duration: parseFloat(css(`--md-spring-${name}-duration`)) || 300,
  });

  /**
   * Run `update` (which changes the DOM) with a calm transition.
   * kind: 'page' (content fade-through) or 'lang' (whole-page cross-fade for
   * a language switch, needed because Arabic mirrors the layout).
   * Returns a promise that resolves once the DOM has been updated.
   */
  function transition(update, { kind = 'page' } = {}) {
    if (supportsVT) {
      root.dataset.vt = reduced.matches ? 'reduced' : kind;
      const vt = document.startViewTransition(update);
      // A transition can be skipped (e.g. the window is resized mid-way); the DOM
      // update still happens, so these rejections are expected and safe to ignore.
      vt.ready.catch(() => {});
      vt.finished.catch(() => {}).finally(() => { if (root.dataset.vt) delete root.dataset.vt; });
      return vt.updateCallbackDone.catch(() => {});
    }
    update();
    const target = kind === 'lang' ? document.body : document.querySelector('#app');
    if (target?.animate) {
      if (reduced.matches) target.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
      else {
        const s = spring('default-spatial');
        target.animate(
          kind === 'lang'
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
          { duration: kind === 'lang' ? 180 : s.duration, easing: kind === 'lang' ? 'linear' : s.easing },
        );
      }
    }
    return Promise.resolve();
  }

  /* ---- First visit in this session: one subtle entrance ---------------- */
  function firstLoad() {
    let seen = false;
    try { seen = sessionStorage.getItem('sonatika-entrance') === '1'; sessionStorage.setItem('sonatika-entrance', '1'); } catch { seen = true; }
    if (seen || reduced.matches) return;
    root.classList.add('first-load');
    setTimeout(() => root.classList.remove('first-load'), 900);
  }

  window.SonatikaMotion = { transition, spring, firstLoad, reduced, supportsVT };
})();
