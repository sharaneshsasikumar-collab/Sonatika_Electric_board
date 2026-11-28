/* =====================================================================
   liquid-glass.js — the optics and the motion of the glass buttons
   ---------------------------------------------------------------------
   1. LENS FILTERS (Chromium)
      For every button size we paint a small "displacement map" image.
      Each pixel's red value says how far to shift the backdrop sideways,
      green how far up/down (128 = no shift).
        • near the rounded edge the shift is strong and points inward,
          like the curved rim of a thick glass pill bending light;
        • in the centre almost nothing moves, except a gentle 1.07×
          magnification (every point samples a little closer to the
          centre, so what is behind looks slightly enlarged).
      feDisplacementMap applies the map three times with slightly
      different strengths for the red, green and blue channels, which
      splits the colours by 1–3 px at the edges: chromatic dispersion,
      the faint rainbow you see on real glass.
      The result is used as  backdrop-filter: url(#lg-…)  in CSS.

   2. SLIDING GLASS PILL for segmented groups (navigation, languages,
      tabs). A spring (stiffness 800, damping ratio 0.6 = M3 "fast
      spatial") moves the pill; while it travels it stretches along the
      direction of motion and then settles, like a drop of liquid.
      Only transform is animated, so it runs at 60 fps.

   3. POINTER LIGHT and PRESS: the highlight follows the pointer
      (--mx / --my) and presses get a short refraction pulse.
   ===================================================================== */
(() => {
  'use strict';

  const GROUPS = '.nav,.role-tabs,.period-tabs,.payment-methods,.lang-switch';
  const NS = 'http://www.w3.org/2000/svg';
  const media = query => (typeof matchMedia === 'function' ? matchMedia(query) : { matches: false, addEventListener() {} });
  const reducedMotion = media('(prefers-reduced-motion: reduce)');
  const reducedTransparency = media('(prefers-reduced-transparency: reduce)');
  const finePointer = media('(hover: hover) and (pointer: fine)');
  const nav = globalThis.navigator || {};
  // Lighter optics on small or low-power devices.
  const lowEnd = (nav.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory || 8) <= 4 || media('(max-width: 599px)').matches;
  // SVG filters inside backdrop-filter only work in Chromium today.
  const chromium = !!nav.userAgentData?.brands?.some(b => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand));

  const MAGNIFY = 1.07;          // centre magnification
  const STRENGTH = lowEnd ? 0.6 : 1;
  const SPRING = { stiffness: 800, damping: 0.6 };   // M3 fast spatial
  const SPRING_C = 2 * SPRING.damping * Math.sqrt(SPRING.stiffness);

  const states = new Map();
  const filters = new Map();
  const observed = new WeakSet();
  let frame = 0, lastTime = 0, syncQueued = false;

  /* ---- SVG container for the filters -------------------------------- */
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none');
  const defs = document.createElementNS(NS, 'defs');
  svg.append(defs);
  document.body.append(svg);

  if (chromium && !reducedTransparency.matches) document.documentElement?.classList.add('lg-refract');

  /* ---- 1. Lens-shaped displacement map ------------------------------ */
  // Returns pixel data where R/G = 128 ± shift. Exported for the tests.
  function lensMap(width, height, radius, cw, ch) {
    const r = Math.min(radius, width / 2, height / 2);
    const rim = Math.max(6, Math.min(width, height) / 2 * 0.95); // bending zone
    const data = new Uint8ClampedArray(cw * ch * 4);
    const shifts = new Float32Array(cw * ch * 2);
    let max = 1;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const px = (x + 0.5) * width / cw - width / 2;
        const py = (y + 0.5) * height / ch - height / 2;
        // Signed distance to a rounded rectangle (negative = inside)
        const qx = Math.abs(px) - (width / 2 - r), qy = Math.abs(py) - (height / 2 - r);
        const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
        const sd = outside + Math.min(Math.max(qx, qy), 0) - r;
        let sx = 0, sy = 0;
        if (sd < 0) {
          // Outward surface normal at this point
          let nx, ny;
          if (qx > 0 && qy > 0) { nx = Math.sign(px) * qx / outside; ny = Math.sign(py) * qy / outside; }
          else if (qx > qy) { nx = Math.sign(px); ny = 0; } else { nx = 0; ny = Math.sign(py); }
          const t = Math.max(0, Math.min(1, 1 + sd / rim));   // 1 at the edge → 0 deep inside
          const edge = Math.pow(t, 2.4) * rim * 0.85;          // strong only near the rim
          // Inward edge bending + magnification toward the centre
          sx = -nx * edge - px * (1 - 1 / MAGNIFY);
          sy = -ny * edge - py * (1 - 1 / MAGNIFY);
          max = Math.max(max, Math.abs(sx), Math.abs(sy));
        }
        const i = (y * cw + x) * 2;
        shifts[i] = sx; shifts[i + 1] = sy;
      }
    }
    // feDisplacementMap shifts by scale × (value − 0.5), so value = 0.5 + shift / scale.
    const scale = Math.max(60, Math.min(120, max * 2 * STRENGTH + 4));
    for (let p = 0; p < cw * ch; p++) {
      const o = p * 4;
      data[o] = 128 + Math.max(-1, Math.min(1, (shifts[p * 2] * STRENGTH) / (scale / 2))) * 127;
      data[o + 1] = 128 + Math.max(-1, Math.min(1, (shifts[p * 2 + 1] * STRENGTH) / (scale / 2))) * 127;
      data[o + 2] = 128;
      data[o + 3] = 255;
    }
    return { data, scale, maxShift: max * STRENGTH };
  }

  function channel(name) {
    const m = { r: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', g: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', b: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' };
    return m[name];
  }
  function node(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  // One shared filter pair (rest + hover/press) per size class (8 px buckets).
  function lensFilter(width, height, radius) {
    const w = Math.max(24, Math.round(width / 8) * 8);
    const h = Math.max(24, Math.round(height / 8) * 8);
    const rr = Math.min(Math.round(radius / 4) * 4, h / 2, w / 2);
    const key = `${w}x${h}r${rr}`;
    if (filters.has(key)) return filters.get(key);
    if (filters.size >= 64) return null;
    const canvas = document.createElement('canvas');
    const cw = Math.min(w, 320), ch = Math.max(8, Math.round(h * cw / w));
    canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    const map = lensMap(w, h, rr, cw, ch);
    const image = ctx.createImageData(cw, ch);
    image.data.set(map.data);
    ctx.putImageData(image, 0, 0);
    const href = canvas.toDataURL();
    const ids = [];
    for (const boost of [1, 1.25]) {
      const id = `lg-${key}-${boost === 1 ? 'a' : 'b'}`;
      const scale = map.scale * boost;
      // ~2 px extra shift per colour channel at the rim = dispersion
      const spread = lowEnd ? 0 : Math.min(0.06, 2 / Math.max(map.maxShift, 1));
      const filter = node('filter', { id, x: '0%', y: '0%', width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB' });
      filter.append(node('feImage', { href, x: 0, y: 0, width: '100%', height: '100%', preserveAspectRatio: 'none', result: 'map' }));
      if (spread) {
        ['r', 'g', 'b'].forEach((c, i) => {
          filter.append(node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: (scale * (1 + spread * i)).toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G', result: `d${c}` }));
          filter.append(node('feColorMatrix', { in: `d${c}`, type: 'matrix', values: channel(c), result: c }));
        });
        filter.append(node('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }));
        filter.append(node('feBlend', { in: 'rg', in2: 'b', mode: 'screen' }));
      } else {
        filter.append(node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: scale.toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G' }));
      }
      defs.append(filter);
      ids.push(`url("#${id}")`);
    }
    const value = { rest: ids[0], strong: ids[1], scale: map.scale };
    filters.set(key, value);
    return value;
  }

  function radiusOf(element, height) {
    if (typeof getComputedStyle !== 'function') return height / 2;
    const value = parseFloat(getComputedStyle(element).borderTopLeftRadius);
    return Number.isFinite(value) ? Math.min(value, height / 2) : height / 2;
  }
  function setOptics(element, width, height, radius) {
    if (!width || !height) return;
    const f = lensFilter(width, height, radius ?? radiusOf(element, height));
    if (!f) return;
    element.style.setProperty('--lg-f', f.rest);
    element.style.setProperty('--lg-f2', f.strong);
  }

  /* ---- 2. The sliding pill ------------------------------------------ */
  const box = b => ({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
  const activeIn = group => [...group.querySelectorAll(':scope>button.active')].find(b => b.offsetWidth > 0);

  function paint(state) {
    const { lens, position: p, target, velocity: v } = state;
    if (!lens?.isConnected) return;
    // The lens element always has the TARGET size; the current size is a scale,
    // so every frame only changes transform (no layout).
    if (state.sizedFor !== `${target.w}x${target.h}`) {
      lens.style.width = `${target.w}px`;
      lens.style.height = `${target.h}px`;
      state.sizedFor = `${target.w}x${target.h}`;
    }
    // Stretch along the direction of travel, squeeze across it (volume-preserving feel).
    const sx = (p.w / target.w) * (1 + state.shape.x - state.shape.y * 0.35);
    const sy = (p.h / target.h) * (1 + state.shape.y - state.shape.x * 0.35);
    const x = p.x + (p.w - p.w * (1 + state.shape.x - state.shape.y * 0.35)) / 2;
    const y = p.y + (p.h - p.h * (1 + state.shape.y - state.shape.x * 0.35)) / 2;
    lens.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`;
    lens.style.setProperty('--mx', `${(50 - Math.tanh(v.x / 900) * 30).toFixed(1)}%`);
    lens.style.setProperty('--my', `${(10 - Math.tanh(v.y / 900) * 10).toFixed(1)}%`);
  }

  function settle(state) {
    Object.assign(state.position, state.target);
    for (const k of ['x', 'y', 'w', 'h']) state.velocity[k] = 0;
    state.shape = { x: 0, y: 0, vx: 0, vy: 0 };
    if (state.lens) {
      state.lens.style.willChange = '';
      state.lens.classList.remove('is-moving');
    }
    paint(state);
  }

  function tick(time) {
    frame = 0;
    const dt = Math.min((time - (lastTime || time - 16.67)) / 1000, 0.032);
    lastTime = time;
    let moving = false;
    for (const state of states.values()) {
      if (!state.group.isConnected) continue;
      if (reducedMotion.matches) { settle(state); continue; }
      // Small fixed steps keep the spring stable at 60 or 120 Hz.
      const steps = Math.ceil(dt / 0.004), step = dt / steps;
      for (let i = 0; i < steps; i++) {
        for (const k of ['x', 'y', 'w', 'h']) {
          const force = SPRING.stiffness * (state.target[k] - state.position[k]) - SPRING_C * state.velocity[k];
          state.velocity[k] += force * step;
          state.position[k] += state.velocity[k] * step;
        }
        // The stretch has its own softer spring so the drop recovers smoothly.
        for (const k of ['x', 'y']) {
          const desired = Math.min(0.32, Math.abs(state.velocity[k]) / 2400);
          const vk = `v${k}`;
          state.shape[vk] += (420 * (desired - state.shape[k]) - 30 * state.shape[vk]) * step;
          state.shape[k] += state.shape[vk] * step;
        }
      }
      let unsettled = Math.abs(state.shape.x) + Math.abs(state.shape.y) > 0.002;
      for (const k of ['x', 'y', 'w', 'h']) {
        unsettled ||= Math.abs(state.target[k] - state.position[k]) > 0.08 || Math.abs(state.velocity[k]) > 0.2;
      }
      if (unsettled) {
        if (state.lens && !state.lens.classList.contains('is-moving')) {
          state.lens.style.willChange = 'transform';   // only while moving
          state.lens.classList.add('is-moving');
        }
        paint(state); moving = true;
      } else settle(state);
    }
    if (moving) frame = requestAnimationFrame(tick);
    else lastTime = 0;
  }
  function wake() { if (!frame) { lastTime = 0; frame = requestAnimationFrame(tick); } }

  const ResizeObs = globalThis.ResizeObserver || class { observe() {} unobserve() {} };
  const resize = new ResizeObs(entries => {
    for (const { target } of entries) {
      if (!target.isConnected) { resize.unobserve(target); continue; }
      if (target.matches(GROUPS)) {
        for (const state of states.values()) {
          if (state.group !== target) continue;
          const active = activeIn(target);
          if (active) { state.target = box(active); setOptics(state.lens, state.target.w, state.target.h); }
        }
      } else setOptics(target, target.offsetWidth, target.offsetHeight);
    }
    wake();
  });

  function groupKey(group, buttons) {
    const type = GROUPS.split(',').map(s => s.slice(1)).find(name => group.classList.contains(name));
    return group.dataset.glassKey || `${type}:${buttons.map(b => b.dataset.view || b.dataset.loginRole || b.dataset.paymentMethod || b.dataset.setLang || b.textContent.trim()).join('|')}`;
  }

  function sync() {
    syncQueued = false;
    const present = new Set();
    document.querySelectorAll(GROUPS).forEach(group => {
      group.classList.add('liquid-group');
      const buttons = [...group.querySelectorAll(':scope>button')];
      const key = groupKey(group, buttons);
      present.add(key);
      const active = activeIn(group);
      let lens = group.querySelector(':scope>.liquid-lens');
      if (!active) { if (lens) lens.style.opacity = '0'; return; }
      const target = box(active);
      let state = states.get(key);
      if (!state) {
        state = { group, position: { ...target }, target, velocity: { x: 0, y: 0, w: 0, h: 0 }, shape: { x: 0, y: 0, vx: 0, vy: 0 } };
        states.set(key, state);
      }
      if (state.group !== group) resize.unobserve(state.group);
      state.group = group;
      state.target = target;
      if (!lens) {
        lens = document.createElement('i');
        lens.className = 'liquid-lens';
        lens.setAttribute('aria-hidden', 'true');
        group.prepend(lens);
      }
      lens.style.opacity = '';
      if (state.lens !== lens) state.sizedFor = null;   // a new lens element needs its size set
      state.lens = lens;
      setOptics(lens, target.w, target.h);
      paint(state);
      if (!observed.has(group)) { resize.observe(group); observed.add(group); }
    });
    for (const [key, state] of states) {
      if (!present.has(key)) { resize.unobserve(state.group); states.delete(key); }
    }
    // Lens filters for stand-alone buttons. No classes are added here, so a
    // freshly rendered button never animates in from a previous style.
    document.querySelectorAll('button:not(.no-glass)').forEach(button => {
      if (observed.has(button) || button.parentElement?.matches?.(GROUPS)) return;
      observed.add(button);
      setOptics(button, button.offsetWidth, button.offsetHeight);
      resize.observe(button);
    });
    wake();
  }
  // Batch many DOM changes into one sync per frame.
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    (globalThis.requestAnimationFrame || setTimeout)(sync);
  }

  /* ---- 3. Pointer light and press pulse ----------------------------- */
  let hovered = null, pointer = null, lightFrame = 0;
  document.addEventListener('pointermove', event => {
    if (!finePointer.matches || reducedMotion.matches) return;
    pointer = event;
    if (!lightFrame) lightFrame = requestAnimationFrame(() => {
      lightFrame = 0;
      const button = pointer.target.closest?.('button:not(.no-glass):not(:disabled)');
      if (hovered && hovered !== button) { hovered.style.removeProperty('--mx'); hovered.style.removeProperty('--my'); }
      hovered = button;
      if (!button || button.parentElement?.matches(GROUPS)) return;
      const rect = button.getBoundingClientRect();
      button.style.setProperty('--mx', `${(((pointer.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
      button.style.setProperty('--my', `${(((pointer.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    });
  }, { passive: true });

  document.addEventListener('pointerdown', event => {
    const button = event.target.closest?.('button:not(.no-glass):not(:disabled)');
    if (!button) return;
    button.classList.add('lg-pressed', 'lg-pulse');
    button.dataset.pressedAt = String(Date.now());
    // In a group, move the pill straight away (feels instant even before the app re-renders).
    const group = button.parentElement;
    if (group?.matches(GROUPS) && !button.hasAttribute('data-nav-more')) {
      group.querySelectorAll(':scope>button.active').forEach(b => b.classList.remove('active'));
      button.classList.add('active');
      queueSync();
    }
  }, { passive: true });
  const release = () => document.querySelectorAll('.lg-pressed').forEach(button => {
    // Keep the squish visible for at least 120 ms even on a very quick tap.
    const wait = Math.max(0, 120 - (Date.now() - Number(button.dataset.pressedAt || 0)));
    setTimeout(() => button.classList.remove('lg-pressed'), wait);
    setTimeout(() => button.classList.remove('lg-pulse'), wait + 160);
  });
  document.addEventListener('pointerup', release, { passive: true });
  document.addEventListener('pointercancel', release, { passive: true });
  reducedMotion.addEventListener?.('change', wake);

  // Re-sync whenever the app adds or removes elements anywhere on the page.
  const MutationObs = globalThis.MutationObserver;
  // (Only childList: watching class changes would re-sync on every animation frame.)
  if (MutationObs) new MutationObs(queueSync).observe(document.body, { childList: true, subtree: true });

  window.SonatikaGlass = { sync, queueSync, lensMap };
})();
