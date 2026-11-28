/* =====================================================================
   media.js — videos on the landing page
   ---------------------------------------------------------------------
   1. Hero background video: an accessible pause/play glass button.
   2. "Watch & Learn": an M3 card for every video in VIDEOS below, with
      thumbnails lazy-loaded when they scroll into view.
   3. Lightbox: a solid M3 <dialog> player (Esc or a click outside closes it).
   4. Mini-player: scrolling while a video plays (or pressing "Mini player")
      shrinks it into a floating player.
   All text comes from the language files (keys under "media.").
   Only presentation code lives here; it never touches app data.
   ===================================================================== */
(() => {
  'use strict';

  /* ✏️ EDIT ME: one entry per video. Titles and descriptions live in
     locales/*.json under media.videos.<key>. To add a video, copy an entry,
     point `src` at the file, add a poster + .vtt, and add the text keys. */
  const VIDEOS = [
    {
      key: 'heroCity',
      src: '/assets/hero-city.mp4',
      poster: '/assets/videos/hero-city-poster.jpg',
      captions: '/assets/videos/hero-city.en.vtt',
      duration: 30,
    },
  ];

  const t = (key, params) => window.SonatikaI18n?.t(key, params) ?? key;
  const num = n => window.SonatikaI18n?.formatNumber(n) ?? String(n);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const icon = name => `<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
  // Durations keep Western digits like every other number on the site.
  const formatTime = seconds => `${num(Math.floor(seconds / 60))}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
  const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const title = video => t(`media.videos.${video.key}.title`);
  const description = video => t(`media.videos.${video.key}.description`);

  /* ---- 1. Hero video pause / play toggle ----------------------------- */
  function setupHeroToggle() {
    const hero = document.querySelector('.hero');
    const video = hero?.querySelector(':scope>video.hero-bg');
    if (!video || hero.querySelector('.hero-video-toggle')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-outlined btn-small hero-video-toggle';
    const update = () => {
      const playing = !video.paused;
      button.innerHTML = `${icon(playing ? 'pause' : 'play')}<span>${t(playing ? 'media.pause' : 'media.play')}</span>`;
      button.setAttribute('aria-pressed', String(!playing));
      button.setAttribute('aria-label', t(playing ? 'media.pauseLabel' : 'media.playLabel'));
    };
    button.addEventListener('click', () => (video.paused ? video.play().catch(() => {}) : video.pause()));
    video.addEventListener('play', update);
    video.addEventListener('pause', update);
    hero.append(button);
    update();
  }
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) document.querySelector('.hero>video.hero-bg')?.pause();
  });

  /* ---- 2. Watch & Learn cards ---------------------------------------- */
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
      <article class="card video-card morph-host" data-video-card="${index}">
        <div class="video-thumb">
          <video muted playsinline preload="none" poster="${video.poster}" data-src="${video.src}" tabindex="-1" aria-hidden="true"></video>
          <span class="video-play-icon shape shape-cookie shape-morph" aria-hidden="true">${icon('play')}</span>
          <span class="video-duration" data-duration>${formatTime(video.duration)}</span>
        </div>
        <h3 class="title-l">${escapeHtml(title(video))}</h3>
        <p class="body-m">${escapeHtml(description(video))}</p>
        <button type="button" class="btn-filled btn-small" aria-label="${escapeHtml(t('media.watchLabel', { title: title(video) }))}">${icon('play')}${t('media.watch')}</button>
      </article>`).join('');

    grid.querySelectorAll('.video-card').forEach(card => {
      const thumb = card.querySelector('video');
      lazy.observe(thumb);
      thumb.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(thumb.duration)) card.querySelector('[data-duration]').textContent = formatTime(thumb.duration);
      });
      card.addEventListener('pointerenter', () => {
        if (!finePointer.matches || reducedMotion.matches || !thumb.src) return;
        thumb.play().catch(() => {});
      });
      card.addEventListener('pointerleave', () => { thumb.pause(); });
    });
  }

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
        <h2 class="title-l" id="video-modal-title"></h2>
        <div class="video-modal-actions">
          <button type="button" class="btn-outlined btn-small" data-video-dock></button>
          <button type="button" class="icon-btn btn-text close" data-video-close></button>
        </div>
      </div>
      <video controls playsinline preload="metadata"></video>
      <p class="body-m"></p>
    </div>`;
  const player = modal.querySelector('video');
  const modalInner = modal.querySelector('.video-modal-inner');
  const modalCaption = modal.querySelector('p');
  let current = null;

  // Labels are refreshed every time the player opens, so they follow the language.
  function labelPlayer() {
    modal.querySelector('[data-video-dock]').innerHTML = `${icon('pip')}${t('media.mini')}`;
    const close = modal.querySelector('[data-video-close]');
    close.innerHTML = icon('close');
    close.setAttribute('aria-label', t('media.close'));
    mini.setAttribute('aria-label', t('media.miniLabel'));
    mini.querySelector('[data-mini-close]').setAttribute('aria-label', t('media.miniClose'));
  }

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
    labelPlayer();
    if (player.parentElement !== modalInner) modalCaption.before(player);
    if (current !== video) loadVideo(video);
    modal.querySelector('h2').textContent = title(video);
    modalCaption.textContent = description(video);
    if (!modal.open) modal.showModal();
    player.play().catch(() => {});
  }

  modal.addEventListener('click', event => {
    if (event.target === modal) modal.close();
    if (event.target.closest('[data-video-close]')) modal.close();
    if (event.target.closest('[data-video-dock]')) dock();
  });
  modal.addEventListener('close', () => { if (player.parentElement !== mini) player.pause(); });
  const scrollAway = () => { if (modal.open && !player.paused) dock(); };
  modal.addEventListener('wheel', scrollAway, { passive: true });
  modal.addEventListener('touchmove', scrollAway, { passive: true });

  /* ---- 4. Floating mini-player --------------------------------------- */
  const mini = document.createElement('div');
  mini.className = 'mini-player';
  mini.setAttribute('role', 'region');
  mini.innerHTML = `<div class="mini-player-head"><span></span><button type="button" class="icon-btn btn-text close" data-mini-close>${icon('close')}</button></div>`;
  mini.addEventListener('click', event => { if (event.target.closest('[data-mini-close]')) closeMini(true); });

  function dock() {
    mini.querySelector('span').textContent = current ? title(current) : t('media.nowPlaying');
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

  /* ---- Watch the single-page app for the landing page being drawn ---- */
  function scan() { renderGrid(); setupHeroToggle(); }
  new MutationObserver(scan).observe(document.querySelector('#app'), { childList: true, subtree: true });
  scan();
})();
