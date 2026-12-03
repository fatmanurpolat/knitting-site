/* ============================================================================
   Örgülog — front-end behaviour
   1. Scroll fade-ins (IntersectionObserver, with a no-JS/reduced-motion
      fallback that just shows everything).
   2. Mobile menu toggle (hamburger).
   3. Language dropdown.
   4. Product photo gallery (thumbnail swaps the large photo).
   No dependencies, no build step.
   ========================================================================== */
(function () {
  'use strict';

  var prefersReducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- 1. scroll reveal ------------------------------------------------- */
  function initReveal() {
    var items = document.querySelectorAll('.reveal');
    if (!items.length) return;

    // If we can't (or shouldn't) animate, just reveal everything.
    if (prefersReducedMotion || !('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('is-visible'); });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries, obs) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            obs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' }
    );

    items.forEach(function (el) { observer.observe(el); });
  }

  /* ---- 2. mobile menu --------------------------------------------------- */
  function initMenu() {
    var toggle = document.querySelector('[data-nav-toggle]');
    var menu = document.querySelector('[data-nav-menu]');
    if (!toggle || !menu) return;

    function setOpen(open) {
      menu.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Menüyü kapat' : 'Menüyü aç');
    }

    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });

    // Close after choosing a destination.
    menu.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });

    // Close on Escape.
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setOpen(false);
    });

    // Reset when resizing back up to desktop.
    window.addEventListener('resize', function () {
      if (window.innerWidth > 720) setOpen(false);
    });
  }

  /* ---- 3. language dropdown (native <details>) -------------------------- */
  function initLang() {
    var lang = document.querySelector('details[data-lang]');
    if (!lang) return;

    // Close when clicking outside the dropdown.
    document.addEventListener('click', function (e) {
      if (lang.open && !lang.contains(e.target)) lang.open = false;
    });

    // Close on Escape.
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') lang.open = false;
    });
  }

  /* ---- 4. product photo gallery ----------------------------------------- */
  // A thumbnail is a link to its photo (works without JS); here it swaps the
  // large photo in place instead.
  function initGallery() {
    var main = document.getElementById('product-photo');
    var thumbs = document.querySelectorAll('.product__thumb[data-photo]');
    if (!main || !thumbs.length) return;
    thumbs.forEach(function (thumb) {
      thumb.addEventListener('click', function (e) {
        e.preventDefault();
        main.src = thumb.getAttribute('data-photo');
        thumbs.forEach(function (t) {
          t.classList.toggle('is-active', t === thumb);
          if (t === thumb) t.setAttribute('aria-current', 'true');
          else t.removeAttribute('aria-current');
        });
      });
    });
  }

  function init() {
    initReveal();
    initMenu();
    initLang();
    initGallery();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
