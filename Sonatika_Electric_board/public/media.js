/* =====================================================================
   media.js — videos on the landing page
   ---------------------------------------------------------------------
   1. Hero background video: adds an accessible pause/play glass button.
   2. "Watch & Learn" section: builds a glass card for every video in
      the VIDEOS list below, lazy-loads them when they scroll into view.
   3. Lightbox: clicking a card opens a glass <dialog> player
      (Esc or a click outside closes it).
   4. Mini-player: scrolling away while a video plays (or pressing
      "Mini player") shrinks it into a floating glass player.
   Only presentation code lives here; it never touches app data.
   ===================================================================== */
(() => {
  'use strict';

  /* ✏️ EDIT ME — one entry per video. Titles/descriptions are placeholders
     based on the file names; change them freely. To add a video, copy an
     entry, point `src` at the new file, and create its poster + .vtt. */
  const VIDEOS = [
    {
      src: '/assets/hero-city.mp4',
      poster: '/assets/videos/hero-city-poster.jpg',
      captions: '/assets/videos/hero-city.en.vtt',
      title: 'Hero City: How the Grid Reaches Every Home',
      description: 'Follow Sonatika’s high-voltage lines from the hills, across the farmland, into the city.',
      duration: '0:30',
    },
  ];

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const glassSync = () => window.SonatikaGlass?.sync();
  const formatTime = seconds => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
  const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---- 1. Hero video pause / play toggle ----------------------------- */
  function setupHeroToggle() {
    const hero = document.querySelector('.landing-hero');
    const video = hero?.querySelector(':scope>video.hero-bg');
    if (!video || hero.querySelector('.hero-video-toggle')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost hero-video-toggle';
    const update = () => {
      const playing = !video.paused;
      button.textContent = playing ? '❚❚  Pause video' : '▶  Play video';
      button.setAttribute('aria-pressed', String(!playing));
      button.setAttribute('aria-label', playing ? 'Pause background video' : 'Play background video');
    };
    button.addEventListener('click', () => (video.paused ? video.play().catch(() => {}) : video.pause()));
    video.addEventListener('play', update);
    video.addEventListener('pause', update);
    hero.append(button);
    update();
  }
  // If the visitor turns on "reduce motion" while the page is open, stop the hero video.
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) document.querySelector('.landing-hero>video.hero-bg')?.pause();
  });

  /* ---- 2. Watch & Learn cards ---------------------------------------- */
  // Thumbnails only download their metadata once they are near the viewport.
  const lazy = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      lazy.unobserve(target);
      target.preload = 'metadata';
      target.src = `${target.dataset.src}#t=0.1`;
    }
  }, { rootMargin: '200px' });

  function renderGrid() {
    const grid = document.querySelector('[data-video-grid]');
    if (!grid || grid.dataset.ready) return;
    grid.dataset.ready = 'true';
    grid.innerHTML = VIDEOS.map((video, index) => `
      <article class="video-card" data-video-card="${index}">
        <div class="video-thumb">
          <video muted playsinline preload="none" poster="${video.poster}" data-src="${video.src}" tabindex="-1" aria-hidden="true"></video>
          <span class="video-play-icon" aria-hidden="true">▶</span>
          <span class="video-duration" data-duration>${escapeHtml(video.duration)}</span>
        </div>
        <h3>${escapeHtml(video.title)}</h3>
        <p>${escapeHtml(video.description)}</p>
        <button type="button" class="btn btn-primary btn-small" aria-label="Watch video: ${escapeHtml(video.title)}">▶ WATCH NOW</button>
      </article>`).join('');

    grid.querySelectorAll('.video-card').forEach(card => {
      const thumb = card.querySelector('video');
      lazy.observe(thumb);
      // Real duration replaces the placeholder once metadata arrives.
      thumb.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(thumb.duration)) card.querySelector('[data-duration]').textContent = formatTime(thumb.duration);
      });
      // Silent preview on mouse hover (skipped for touch and reduced motion).
      card.addEventListener('pointerenter', () => {
        if (!finePointer.matches || reducedMotion.matches || !thumb.src) return;
        thumb.play().catch(() => {});
      });
      card.addEventListener('pointerleave', () => { thumb.pause(); });
    });
  }

  // A click anywhere on a card (or Enter on its button) opens the player.
  document.addEventListener('click', event => {
    const card = event.target.closest('[data-video-card]');
    if (card) openPlayer(Number(card.dataset.videoCard));
  });

  /* ---- 3. Lightbox player -------------------------------------------- */
  const modal = document.createElement('dialog');
  modal.className = 'video-modal';
  modal.setAttribute('aria-labelledby', 'video-modal-title');
  modal.innerHTML = `
    <div class="video-modal-inner">
      <div class="video-modal-head">
        <h2 id="video-modal-title"></h2>
        <div class="video-modal-actions">
          <button type="button" class="btn btn-ghost btn-small" data-video-dock>⧉ MINI PLAYER</button>
          <button type="button" class="close" data-video-close aria-label="Close video">×</button>
        </div>
      </div>
      <video controls playsinline preload="metadata"></video>
      <p></p>
    </div>`;
  const player = modal.querySelector('video');
  const modalInner = modal.querySelector('.video-modal-inner');
  const modalCaption = modal.querySelector('p');
  let current = null;

  function loadVideo(video) {
    current = video;
    player.poster = video.poster;
    // <track kind="captions"> lets the player show subtitles from the .vtt file.
    player.innerHTML = `<source src="${video.src}" type="video/mp4"><track kind="captions" srclang="en" label="English" src="${video.captions}">`;
    player.load();
  }

  function openPlayer(index) {
    const video = VIDEOS[index];
    if (!video) return;
    closeMini(false);
    if (player.parentElement !== modalInner) modalCaption.before(player);
    if (current !== video) loadVideo(video);
    modal.querySelector('h2').textContent = video.title;
    modalCaption.textContent = video.description;
    if (!modal.open) modal.showModal();
    player.play().catch(() => {});
  }

  modal.addEventListener('click', event => {
    if (event.target === modal) modal.close();                       // click outside the glass panel
    if (event.target.closest('[data-video-close]')) modal.close();
    if (event.target.closest('[data-video-dock]')) dock();
  });
  // 'close' fires asynchronously, so check where the video lives rather than a flag.
  modal.addEventListener('close', () => { if (player.parentElement !== mini) player.pause(); });
  // A modal blocks page scrolling, so a scroll gesture while the video
  // plays means "keep watching, let me browse": shrink to the mini-player.
  const scrollAway = () => { if (modal.open && !player.paused) dock(); };
  modal.addEventListener('wheel', scrollAway, { passive: true });
  modal.addEventListener('touchmove', scrollAway, { passive: true });

  /* ---- 4. Floating mini-player --------------------------------------- */
  const mini = document.createElement('div');
  mini.className = 'mini-player';
  mini.setAttribute('role', 'region');
  mini.setAttribute('aria-label', 'Mini video player');
  mini.innerHTML = `<div class="mini-player-head"><span></span><button type="button" class="close" data-mini-close aria-label="Close mini player">×</button></div>`;
  mini.addEventListener('click', event => { if (event.target.closest('[data-mini-close]')) closeMini(true); });

  function dock() {
    // Moving the element in the same task keeps the video playing.
    mini.querySelector('span').textContent = current?.title || 'Now playing';
    mini.append(player);
    modal.close();
    mini.classList.add('show');
    player.play().catch(() => {});
  }

  function closeMini(stop) {
    if (!mini.classList.contains('show')) return;
    mini.classList.remove('show');
    if (stop) player.pause();
    modalCaption.before(player);
  }

  document.body.append(modal, mini);
  glassSync();   // give the new buttons the liquid-glass treatment

  /* ---- Watch the single-page app for the landing page being drawn ---- */
  function scan() { renderGrid(); setupHeroToggle(); }
  new MutationObserver(scan).observe(document.querySelector('#app'), { childList: true, subtree: true });
  scan();
})();
