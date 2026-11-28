/* =====================================================================
   hero-glass.js — "thick liquid glass" refraction for the landing hero
   ---------------------------------------------------------------------
   How it works (short version for the project report):
   1. An SVG filter (#liquid-glass) makes smooth random "waves" with
      feTurbulence + feGaussianBlur.
   2. feDisplacementMap uses those waves to push every pixel of the
      background sideways (red channel = x shift, green channel = y shift),
      exactly like light bending through uneven glass.
   3. The red and blue colour channels are split 1–2 px apart and blended
      back (chromatic aberration), giving a faint rainbow fringe on edges.
   4. Chromium browsers apply this filter to the BACKDROP of the card with
      `backdrop-filter: url(#liquid-glass)`. Safari / Firefox cannot, so we
      copy the background (video frame or image) into a <canvas> inside the
      card and apply the same filter to that copy with `filter:`.
   5. requestAnimationFrame slowly changes the turbulence frequency
      (~13 s loop) so the glass looks alive, eases the distortion up when
      the pointer is over the card, and moves the specular highlight.
   Text lives in a separate layer above all of this, so it never warps.
   ===================================================================== */
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(max-width: 720px)');

  // Displacement strength (how far pixels are pushed) in each situation.
  const SCALE = { rest: 70, hover: 95, mobile: 38, reduced: 24 };
  const LOOP_MS = 13000;                 // one full "liquid" wave cycle
  const REST_LIGHT = { x: 28, y: 6 };    // highlight position when idle (%)

  /* ---- 1. Build the SVG filter once ---------------------------------- */
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('liquid-filter-defs');   // zero-size, styled in styles.css
  svg.innerHTML = `
    <defs>
      <filter id="liquid-glass" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">
        <!-- smooth random noise = the uneven thickness of the glass -->
        <feTurbulence type="fractalNoise" baseFrequency="0.010 0.012" numOctaves="2" seed="11" result="noise"/>
        <feGaussianBlur in="noise" stdDeviation="3" result="waves"/>
        <!-- bend the picture behind: R channel moves x, G channel moves y -->
        <feDisplacementMap in="SourceGraphic" in2="waves" scale="${SCALE.rest}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
        <!-- chromatic aberration: pull red and blue slightly apart -->
        <feColorMatrix in="bent" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red"/>
        <feOffset in="red" dx="1.6" dy="0.4" result="redShift"/>
        <feColorMatrix in="bent" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green"/>
        <feColorMatrix in="bent" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue"/>
        <feOffset in="blue" dx="-1.6" dy="-0.4" result="blueShift"/>
        <feBlend in="redShift" in2="green" mode="screen" result="redGreen"/>
        <feBlend in="redGreen" in2="blueShift" mode="screen"/>
      </filter>
    </defs>`;
  document.body.append(svg);
  const turbulence = svg.querySelector('feTurbulence');
  const displacement = svg.querySelector('feDisplacementMap');
  const turbulenceBlur = svg.querySelector('feGaussianBlur');

  /* ---- 2. Which technique can this browser use? ---------------------- */
  const ua = navigator.userAgent;
  const brands = navigator.userAgentData?.brands || [];
  const isChromium = brands.some(b => /Chromium/.test(b.brand)) || (/\bChrome\/\d+/.test(ua) && !/Firefox|FxiOS/.test(ua));
  const backdropUrlSupported = window.CSS?.supports?.('backdrop-filter', 'url(#liquid-glass)');
  const useBackdrop = isChromium && backdropUrlSupported;
  document.documentElement.classList.add(useBackdrop ? 'liquid-backdrop' : 'liquid-fallback');

  /* ---- 3. Per-card state --------------------------------------------- */
  let hero = null;        // { card, layer, canvas, ctx, light, target, hover, visible }
  let frame = 0;
  let lastFilterUpdate = 0;
  let scale = SCALE.rest;

  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) if (hero && entry.target === hero.card) hero.visible = entry.isIntersecting;
    wake();
  });

  function attach(card) {
    if (hero?.card === card) return;
    if (hero) visibility.unobserve(hero.card);
    const layer = card.querySelector('.hero-refraction');
    if (!layer) return;
    hero = { card, layer, canvas: null, ctx: null, light: { ...REST_LIGHT }, target: { ...REST_LIGHT }, hover: false, visible: true };

    if (!useBackdrop) {
      // Fallback: a canvas copy of the background that we can filter.
      hero.canvas = document.createElement('canvas');
      hero.ctx = hero.canvas.getContext('2d');
      layer.prepend(hero.canvas);
    }

    // Pointer / touch: the highlight follows the finger or cursor.
    const move = event => {
      const rect = card.getBoundingClientRect();
      hero.target.x = ((event.clientX - rect.left) / rect.width) * 100;
      hero.target.y = ((event.clientY - rect.top) / rect.height) * 100;
      wake();
    };
    card.addEventListener('pointerenter', event => { hero.hover = true; move(event); }, { passive: true });
    card.addEventListener('pointermove', move, { passive: true });
    card.addEventListener('pointerleave', () => { hero.hover = false; Object.assign(hero.target, REST_LIGHT); wake(); }, { passive: true });

    visibility.observe(card);
    applyQuality();
    wake();
  }

  /* Lighter settings on phones and for reduced motion. */
  function applyQuality() {
    turbulence.setAttribute('numOctaves', mobile.matches ? '1' : '2');
    turbulenceBlur.setAttribute('stdDeviation', mobile.matches ? '4' : '3');
    if (reducedMotion.matches) {
      scale = SCALE.reduced;
      displacement.setAttribute('scale', String(scale));
      turbulence.setAttribute('baseFrequency', '0.010 0.012');
    }
  }

  /* ---- 4. Fallback painter: copy the hero background into the canvas -- */
  function paintFallback() {
    const { canvas, ctx, card } = hero;
    if (!ctx) return;
    const section = card.closest('.landing-hero');
    const source = section?.querySelector(':scope>.hero-bg');
    if (!source) return;
    const sw = source.videoWidth || source.naturalWidth, sh = source.videoHeight || source.naturalHeight;
    if (!sw || !sh) return;
    const resolution = mobile.matches ? .35 : .5;           // half-res is plenty under blur
    const box = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width * resolution)), h = Math.max(1, Math.round(box.height * resolution));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    // Re-create "object-fit: cover" maths so the copy lines up with the real background.
    const area = section.getBoundingClientRect();
    const fit = Math.max(area.width / sw, area.height / sh);
    const dw = sw * fit, dh = sh * fit;
    const dx = area.left + (area.width - dw) / 2 - box.left, dy = area.top + (area.height - dh) / 2 - box.top;
    ctx.drawImage(source, dx * resolution, dy * resolution, dw * resolution, dh * resolution);
    ctx.fillStyle = 'rgba(255,253,245,.42)';               // same creamy wash as .hero-overlay
    ctx.fillRect(0, 0, w, h);
  }

  /* ---- 5. Animation loop --------------------------------------------- */
  function tick(time) {
    frame = 0;
    if (!hero?.card.isConnected) { hero = null; return; }
    if (!hero.visible || document.hidden) return;           // sleep while off-screen

    const still = reducedMotion.matches;
    const fps = mobile.matches ? 15 : 30;
    if (!still && time - lastFilterUpdate > 1000 / fps) {
      lastFilterUpdate = time;
      // Slowly "breathe" the wave size: a ~13 s loop.
      const phase = (time % LOOP_MS) / LOOP_MS * Math.PI * 2;
      const fx = 0.010 + Math.sin(phase) * 0.0018;
      const fy = 0.012 + Math.cos(phase) * 0.0015;
      turbulence.setAttribute('baseFrequency', `${fx.toFixed(5)} ${fy.toFixed(5)}`);
    }

    // Ease the distortion strength towards its target (70 → 95 on hover).
    const goal = still ? SCALE.reduced : mobile.matches ? SCALE.mobile : hero.hover ? SCALE.hover : SCALE.rest;
    scale += (goal - scale) * (still ? 1 : .08);
    displacement.setAttribute('scale', scale.toFixed(1));

    // Ease the highlight towards the pointer.
    const { light, target } = hero;
    const ease = still ? 1 : .12;
    light.x += (target.x - light.x) * ease;
    light.y += (target.y - light.y) * ease;
    hero.card.style.setProperty('--mx', `${light.x.toFixed(2)}%`);
    hero.card.style.setProperty('--my', `${light.y.toFixed(2)}%`);

    paintFallback();

    const settled = Math.abs(goal - scale) < .2 && Math.abs(target.x - light.x) < .1 && Math.abs(target.y - light.y) < .1;
    const bgVideo = hero.card.closest('.landing-hero')?.querySelector(':scope>video.hero-bg');
    const videoPlaying = Boolean(hero.ctx && bgVideo && !bgVideo.paused);
    // Keep running while the liquid animates, the light moves, or (fallback) the video plays.
    if (!still || !settled || videoPlaying) frame = requestAnimationFrame(tick);
  }

  function wake() {
    if (!frame && hero) frame = requestAnimationFrame(tick);
  }

  /* ---- 6. Find the hero card whenever the landing page is rendered ---- */
  function scan() {
    const card = document.querySelector('.landing-hero .hero-card');
    if (card) attach(card);
  }
  new MutationObserver(scan).observe(document.querySelector('#app'), { childList: true, subtree: true });
  document.addEventListener('visibilitychange', wake);
  // When the poster image / video finishes loading, repaint the fallback copy.
  document.addEventListener('load', event => { if (event.target.matches?.('.hero-bg')) wake(); }, true);
  document.addEventListener('loadeddata', event => { if (event.target.matches?.('.hero-bg')) wake(); }, true);
  document.addEventListener('play', event => { if (event.target.matches?.('.hero-bg')) wake(); }, true);
  window.addEventListener('resize', wake, { passive: true });
  for (const query of [reducedMotion, mobile]) query.addEventListener('change', () => { applyQuality(); wake(); });
  scan();
})();
