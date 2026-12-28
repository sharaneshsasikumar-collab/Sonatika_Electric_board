'use strict';
/* =====================================================================
   app.js — Sonatika Electricity Board (single-page app)
   ---------------------------------------------------------------------
   Business logic (API calls, login, billing, payments, deletion) is the
   same as before. What changed in the redesign:
   • Every visible string comes from the language files: t('key').
   • The top app bar (#chrome) and the portal navigation (#nav-host) are
     drawn ONCE and stay on screen. Changing page only swaps #app, with a
     calm fade-through (motion.js), so buttons never re-animate or fly in.
   • Amounts are shown with the SonatikaAurum currency symbol (STK).
   ===================================================================== */
const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toastEl = document.querySelector('#toast');
const chromeEl = document.querySelector('#chrome');
const navHost = document.querySelector('#nav-host');
const I18N = window.SonatikaI18n;
const Motion = window.SonatikaMotion;
const glassSync = () => window.SonatikaGlass?.queueSync();

let data = { consumers: [], bills: [], tariffs: [], readings: [] };
let userId = null; let view = 'dashboard'; let accountRole = 'consumer'; let loginRole = 'consumer';
let paymentBillId = null; let paymentMethod = 'upi'; let paymentReceipt = null; let toastTimer;
let screen = 'boot';        // landing | login | portal | empty | boot
let renderedKey = '';       // which page is on screen (same key = re-render without transition)

/* ---- Text and formatting helpers ------------------------------------ */
const t = (key, params) => (I18N ? I18N.t(key, params) : key);
const tr = key => (I18N ? I18N.raw(key) : undefined);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const amount = n => (I18N ? I18N.formatAmount(n) : Number(n || 0).toFixed(2));
const num = n => (I18N ? I18N.formatNumber(n) : String(n));
// Currency: the SonatikaAurum symbol + amount in Western digits. <bdi dir="ltr">
// keeps the symbol in front of the number in Arabic too; screen readers hear "STK".
const money = n => `<bdi class="money" dir="ltr"><svg class="aurum" aria-hidden="true" focusable="false"><use href="#i-aurum"/></svg><span class="visually-hidden">STK </span>${amount(n)}</bdi>`;
const moneyText = n => `STK ${amount(n)}`;
const kwh = n => `<bdi class="num" dir="ltr">${num(n)} ${t('units.kwh')}</bdi>`;
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
const month = value => esc(I18N ? I18N.formatMonth(value) : value);
const date = (value, withTime) => esc(I18N ? I18N.formatDate(value, withTime) : value);
const ltr = value => `<bdi dir="ltr">${value}</bdi>`;   // IDs and meter numbers stay left-to-right
// Connection types are stored in English in the database; only the label is translated.
const typeLabel = type => { const key = `types.${String(type).toLowerCase().replace(/\s+/g, '')}`; const label = t(key); return esc(label === key ? type : label); };
// Known server messages are translated in the browser (the backend stays unchanged).
const serverText = message => { const table = tr('server') || {}; return table[message] || message; };

const paid = b => /^paid(?:$|\/)/i.test(String(b.Status).trim());
const overdue = b => !paid(b) && /disconnect/i.test(String(b.Status));
const currentUser = () => data.consumers.find(c => Number(c.C_ID) === Number(userId) && userId !== null);
const userBills = () => data.bills.filter(b => Number(b.C_ID) === Number(currentUser()?.C_ID));
const types = () => [...new Set(data.tariffs.map(t => t.Connection_Type))];
const initials = name => String(name || 'SEB').split(' ').slice(0, 2).map(x => x[0]).join('').toUpperCase();
const cid = id => `SEB-${String(id).padStart(7, '0')}`;
let refreshQueue = Promise.resolve();
let signedIn = false;

/* ---- Data (unchanged) ---------------------------------------------- */
async function api(path, method = 'GET', body) { const res = await fetch('/api/' + path, { method, cache: 'no-store', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); const result = await res.json(); if (!res.ok) throw new Error(serverText(result.error || 'Request failed.')); return result; }
function refresh() { const request = refreshQueue.catch(() => {}).then(async () => { data = await api('data'); }); refreshQueue = request; return request; }
async function refreshVisibleRecords() { if (!signedIn || document.hidden || dialog.open || !['dashboard', 'bills'].includes(view)) return; try { await refresh(); if (signedIn && !dialog.open && ['dashboard', 'bills'].includes(view)) shell(); } catch (error) { toast(t('toast.refreshFailed', { error: error.message })); } }
window.addEventListener('focus', refreshVisibleRecords);
window.addEventListener('online', refreshVisibleRecords);
setInterval(refreshVisibleRecords, 30000);

/* ---- Snackbar --------------------------------------------------------- */
function toast(message) { toastEl.textContent = message; toastEl.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 4500); }

/* =====================================================================
   RENDERING: persistent chrome + content swap
   ===================================================================== */
function pageTitle() {
  const name = t('app.name');
  if (screen === 'login') return `${t('titles.login')} · ${name}`;
  if (screen === 'portal') return `${t(`titles.${view}`)} · ${name}`;
  return name;
}

/** Put new page content on screen. Same page again = instant update (no transition). */
function render(nextScreen, html, { key = nextScreen, after } = {}) {
  const animate = Boolean(renderedKey) && key !== renderedKey && Motion;
  renderedKey = key; screen = nextScreen;
  document.body.dataset.screen = nextScreen;
  document.body.dataset.view = nextScreen === 'portal' ? view : '';
  renderChrome(); renderNav(); closeMenus();
  const update = () => { app.innerHTML = html; document.title = pageTitle(); after?.(); glassSync(); };
  if (animate) Motion.transition(update); else update();
}

/* ---- Top app bar (government banner, brand, language, theme) ----------- */
let chromeLang = ''; let contextSig = '';
function renderChrome() {
  if (!chromeEl || !I18N) return;
  if (chromeLang !== I18N.lang) { chromeEl.innerHTML = chromeMarkup(); chromeLang = I18N.lang; contextSig = ''; }
  chromeEl.querySelectorAll('[data-set-lang]').forEach(b => { const on = b.dataset.setLang === I18N.lang; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  updateThemeButton();
  const user = currentUser();
  const sig = `${screen}|${accountRole}|${user?.Customer_Name || ''}`;
  if (sig !== contextSig) { chromeEl.querySelector('#top-context').innerHTML = contextMarkup(); contextSig = sig; }
  glassSync();
}
// Header lockup: the board's name in Sonatika's three official languages, always in
// the same order. Koshimis letters are Private Use characters, so they need the
// Koshimis font (typography.css) and a spoken label.
const KOSHIMIS_NAME = '\uE021\uE039\uE016\uE030\uE014\uE031\uE010\uE030 \uE010\uE016\uE040\uE022\uE031 \uE01E\uE041\uE016\uE01A\uE031\uE016';  // Sonatika Ganshi Banavina (keys: sOnaTika knxSi phnvin)
const BRAND_NAMES = `<span class="brand-koshimis" lang="art-x-koshimis" role="img" aria-label="Sonatika Ganshi Banavina">${KOSHIMIS_NAME}</span><strong class="brand-en" lang="en">Sonatika Electricity Board</strong><span class="brand-ta" lang="ta">சோனாடிகா மின்சார வாரியம்</span>`;
// Header outline: comes in from the screen edge, dips under the emblem, then sweeps up
// into a straight line (y = 120). A lightning bolt runs along it; the same path is the
// bolt's offset-path in components.css (--bar-path), so change both together.
const BAR_LINE = 'M-60 140C-25 158 30 190 95 190A95 95 0 0 0 149.5 172.8C202 135 225 120 290 120H6000';
const BAR_PANEL = `<div class="bar-panel" aria-hidden="true"><svg viewBox="0 0 290 192"><path class="bar-fill" d="${BAR_LINE}V-1H-60Z"/><path class="bar-line" d="${BAR_LINE}"/><path class="bar-spark" d="${BAR_LINE}"/><path class="bar-bolt" d="M3-17-10 3H-1L-4 17 10-4H1Z"/></svg></div>`;
function chromeMarkup() {
  return `<details class="govt-banner"><summary><span class="govt-banner-summary"><span class="govt-seal"><img src="/assets/govt-logo-mark.png" alt="${esc(t('govt.emblemAlt'))}" width="40" height="40"></span><span>${t('govt.banner')}</span></span><span class="govt-identify">${t('govt.identify')}${icon('expand', 'govt-chevron')}</span></summary>
  <div class="govt-guidance"><div class="govt-guidance-grid"><section>${icon('account_balance', 'govt-guidance-icon')}<div><h2>${t('govt.linksTitle')}</h2><p>${t('govt.linksBody')} <a href="#services">${t('govt.trusted')}</a></p></div></section><section>${icon('lock', 'govt-guidance-icon')}<div><h2>${t('govt.httpsTitle')}</h2><p>${t('govt.httpsBody')}</p></div></section></div></div></details>
  <header class="top-bar">
    ${BAR_PANEL}
    <div class="brand"><img class="brand-emblem" src="/assets/emblem-large.png" alt="" width="150" height="170"><span class="brand-text" dir="ltr">${BRAND_NAMES}</span></div>
    <div class="top-actions">
      <div class="lang-switch" role="group" aria-label="${esc(t('a11y.language'))}" data-glass-key="lang">${I18N.SUPPORTED.map(l => `<button type="button" data-set-lang="${l}" lang="${l}" aria-pressed="false">${t(`lang.${l}`)}</button>`).join('')}</div>
      <button type="button" class="icon-btn btn-outlined" data-theme-toggle></button>
      <div class="top-context" id="top-context"></div>
    </div>
  </header>`;
}
function contextMarkup() {
  if (screen === 'landing') return `<button type="button" class="btn-filled" data-enter aria-label="${esc(t('landing.signIn'))}">${icon('login', 'dir-icon')}<span class="hide-compact">${t('landing.signIn')}</span></button>`;
  if (screen !== 'portal') return '';
  const user = currentUser();
  const name = accountRole === 'administrator' ? t('portal.authority') : user?.Customer_Name;
  const id = accountRole === 'administrator' ? t('portal.adminId') : t('portal.consumerNo', { id: cid(user?.C_ID) });
  return `<div class="user-chip"><span class="avatar shape shape-cookie" aria-hidden="true">${esc(initials(name))}</span><span class="user-chip-text hide-compact"><strong>${esc(name)}</strong><small>${ltr(esc(id))}</small></span></div><button type="button" class="icon-btn btn-outlined" data-exit aria-label="${esc(t('a11y.exit'))}" title="${esc(t('a11y.exit'))}">${icon('logout', 'dir-icon')}</button>`;
}

/* ---- Theme: light / dark, saved in localStorage ----------------------- */
function isDark() { const set = document.documentElement.dataset.theme; return set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
function updateThemeButton() {
  const button = chromeEl?.querySelector('[data-theme-toggle]'); if (!button) return;
  const dark = isDark();
  button.innerHTML = icon(dark ? 'light_mode' : 'dark_mode');
  button.setAttribute('aria-label', t(dark ? 'a11y.themeToLight' : 'a11y.themeToDark'));
  button.title = button.getAttribute('aria-label');
}
function toggleTheme() {
  const next = isDark() ? 'light' : 'dark';
  const apply = () => { document.documentElement.dataset.theme = next; updateThemeButton(); document.querySelector('meta[name=theme-color]')?.setAttribute('content', next === 'dark' ? '#1d130e' : '#F5F5DC'); };
  try { localStorage.setItem('sonatika-theme', next); } catch { /* storage blocked */ }
  if (Motion) Motion.transition(apply, { kind: 'lang' }); else apply();
}

/* ---- Language switch: cross-fade, no page jump -------------------------- */
async function changeLanguage(lang) {
  if (!I18N || lang === I18N.lang) return;
  try { await I18N.load(lang); } catch (error) { return toast(error.message); }
  const update = async () => { await I18N.setLanguage(lang); rerender(); };
  if (Motion) Motion.transition(update, { kind: 'lang' }); else update();
}
function rerender() {
  chromeLang = ''; navSig = ''; renderedKey = '';
  if (screen === 'landing') landing(); else if (screen === 'login') loginPage(); else if (screen === 'portal') shell(); else if (screen === 'empty') emptyProject(); else renderChrome();
}

/* ---- Portal navigation: rail (≥600px) or bottom bar (<600px) ---------- */
const consumerNav = [['dashboard', 'home', true], ['connection', 'person', false], ['consumption', 'bar_chart', true], ['bills', 'receipt', true], ['calculator', 'calculate', true], ['tariffs', 'table', false], ['about', 'info', false]];
const adminNav = [['dashboard', 'home', true], ['consumers', 'group', true], ['bills', 'receipt', true], ['calculator', 'calculate', true], ['tariffs', 'table', false], ['about', 'info', false]];
const label = id => { const key = accountRole === 'administrator' ? `nav.admin.${id}` : `nav.${id}`; const v = t(key); return v === key ? t(`nav.${id}`) : v; };
// Sub-pages highlight their parent destination.
const activeNavView = () => ({ delete: 'connection', payment: 'bills', receipt: 'bills' }[view] || view);
let navSig = '';
function renderNav() {
  if (!navHost) return;
  const portal = screen === 'portal';
  navHost.hidden = !portal;
  document.body.classList.toggle('has-nav', portal);
  if (!portal) return;
  const items = accountRole === 'administrator' ? adminNav : consumerNav;
  const sig = `${I18N?.lang}|${accountRole}`;
  if (sig !== navSig) { navHost.innerHTML = navMarkup(items); navSig = sig; }
  // Only classes change from here on: nothing is redrawn, the glass pill glides.
  const current = activeNavView();
  navHost.querySelectorAll('[data-view]').forEach(b => { const on = b.dataset.view === current; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const inOverflow = items.some(([id, , primary]) => id === current && !primary);
  navHost.querySelector('[data-nav-more]')?.classList.toggle('active', inOverflow);
  glassSync();
}
function navMarkup(items) {
  const admin = accountRole === 'administrator';
  const fabItems = admin
    ? [['data-new-bill', 'receipt', t('fab.generateBill')], ['data-register', 'person_add', t('fab.addConsumer')], ['data-view="calculator"', 'calculate', t('fab.calculator')]]
    : [['data-view="bills"', 'credit_card', t('fab.payBill')], ['data-view="calculator"', 'calculate', t('fab.calculator')], ['data-view="tariffs"', 'table', t('fab.tariffs')]];
  return `<div class="nav-rail">
    <button type="button" class="nav-home btn-text" data-home>${icon('public')}<span>${t('nav.home')}</span></button>
    <nav class="nav-wrap" aria-label="${esc(t('a11y.portalNav'))}"><div class="nav" data-glass-key="portal-nav">
      ${items.map(([id, ic, primary]) => `<button type="button" data-view="${id}" class="${primary ? '' : 'nav-overflow'}"><span class="nav-icon">${icon(ic)}</span><span class="nav-label">${label(id)}</span></button>`).join('')}
      <button type="button" class="nav-more" data-nav-more aria-haspopup="true" aria-expanded="false" aria-controls="nav-more-menu"><span class="nav-icon">${icon('more_horiz')}</span><span class="nav-label">${t('nav.more')}</span></button>
    </div></nav>
  </div>
  <div class="menu nav-menu" id="nav-more-menu" hidden>
    ${items.filter(([, , primary]) => !primary).map(([id, ic]) => `<button type="button" class="menu-item no-glass" data-view="${id}">${icon(ic)}<span>${label(id)}</span></button>`).join('')}
    <button type="button" class="menu-item no-glass" data-home>${icon('public')}<span>${t('nav.home')}</span></button>
  </div>
  <div class="fab-wrap">
    <div class="fab-menu" id="fab-menu" hidden>${fabItems.map(([attr, ic, text]) => `<button type="button" class="btn-tonal btn-large fab-menu-item" ${attr}>${icon(ic)}<span>${text}</span></button>`).join('')}</div>
    <button type="button" class="fab btn-accent" data-fab-toggle aria-expanded="false" aria-controls="fab-menu">${icon('add', 'fab-icon')}<span>${admin ? t('fab.adminLabel') : t('fab.label')}</span></button>
  </div>`;
}
function closeMenus(except) {
  document.querySelectorAll('.menu:not([hidden]), .fab-menu:not([hidden])').forEach(menu => { if (menu === except) return; menu.hidden = true; });
  document.querySelectorAll('[data-nav-more],[data-fab-toggle]').forEach(b => { if (!except || b.getAttribute('aria-controls') !== except.id) b.setAttribute('aria-expanded', 'false'); });
  document.body.classList.toggle('fab-open', Boolean(except && except.id === 'fab-menu'));
}
function toggleMenu(button) {
  const menu = document.getElementById(button.getAttribute('aria-controls'));
  if (!menu) return;
  const open = menu.hidden;
  closeMenus(open ? menu : undefined);
  menu.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open) menu.querySelector('button')?.focus({ preventScroll: true });
}

/* =====================================================================
   PAGES
   ===================================================================== */
function landing() {
  const cards = tr('landing.cards') || [];
  const serviceIcons = [['credit_card', 'shape-cookie'], ['trending_up', 'shape-clover'], ['air', 'shape-burst'], ['memory', 'shape-scallop']];
  const ministryImage = I18N?.lang === 'ta' ? 'ministry-energy-tamil.png' : 'ministry-energy-english.png';
  const visionImage = I18N?.lang === 'ta' ? 'vision-2029-tamil.png' : 'vision-badge.png';
  render('landing', `<div class="landing">
  <section class="hero on-media" aria-labelledby="hero-title">
    <img class="hero-bg" src="/assets/videos/hero-city-poster.jpg" alt="${esc(t('landing.heroAlt'))}">
    <div class="hero-scrim" aria-hidden="true"></div>
    <div class="hero-shapes" aria-hidden="true"><span class="shape shape-cookie hs-1"></span><span class="shape shape-clover hs-2"></span><span class="shape shape-burst hs-3"></span><span class="shape shape-scallop hs-4"></span></div>
    <div class="hero-inner">
      <div class="hero-card">
        <span class="chip chip-status"><i class="status-dot" aria-hidden="true"></i>${t('landing.grid')}</span>
        <h1 class="display-l" id="hero-title">${t('landing.title')}</h1>
        <p class="body-l">${t('landing.intro')}</p>
        <p class="hero-sign title-m">${t('landing.introSign')}</p>
      </div>
      <div class="hero-cta">
        <button type="button" class="btn-filled btn-large" data-enter>${icon('receipt')}${t('landing.viewBill')}</button>
        <button type="button" class="btn-outlined btn-large" data-scroll-services>${icon('eco')}${t('landing.exploreGreen')}</button>
      </div>
    </div>
    <img class="vision-badge" src="/assets/${visionImage}" alt="${esc(t('landing.visionAlt'))}">
  </section>
  <section class="section watch-learn" id="watch-learn" aria-labelledby="watch-learn-title">
    <div class="section-head"><h2 class="display-s" id="watch-learn-title">${t('landing.watchTitle')}</h2><p class="body-l muted">${t('landing.watchCopy')}</p></div>
    <div class="video-grid" data-video-grid></div>
  </section>
  <section class="section services" id="services" aria-labelledby="services-title">
    <div class="section-head"><h2 class="display-s" id="services-title">${t('landing.services')}</h2><p class="body-l muted">${t('landing.servicesCopy')}</p></div>
    <div class="service-grid">${cards.map((card, i) => `<article class="card card-filled service-card morph-host"><span class="service-icon shape shape-morph ${serviceIcons[i][1]}">${icon(serviceIcons[i][0])}</span><h3 class="title-l">${card.title}</h3><p class="body-m">${card.copy}</p><button type="button" class="btn-text" data-enter>${card.action}${icon('arrow_forward', 'dir-icon')}</button></article>`).join('')}</div>
  </section>
  <section class="mission on-media" aria-labelledby="mission-title">
    <img src="/assets/mission-banner.png" alt="${esc(t('landing.missionAlt'))}">
    <div class="mission-panel"><p class="label-l eyebrow">${t('landing.mission')}</p><h2 class="headline-l" id="mission-title">${t('landing.missionTitle')}</h2><p class="body-l">${t('landing.missionCopy')}</p></div>
    <button type="button" class="btn-filled btn-large" data-scroll-services>${t('landing.missionButton')}${icon('arrow_forward', 'dir-icon')}</button>
  </section>
  <footer class="site-footer">
    <span class="footer-logo"><img src="/assets/${ministryImage}" alt="${esc(t('landing.ministryLogoAlt'))}"></span>
    <div><strong class="title-m">${t('landing.ministry')}</strong><small class="body-m">${t('landing.portal')}</small></div>
    <span class="body-s">${t('landing.copyright')}</span>
  </footer>
</div>`, { after: upgradeLandingHero });
}
function upgradeLandingHero() { const image = document.querySelector('.hero>img.hero-bg'); if (!image || image.dataset.videoReady) return; if (matchMedia('(max-width: 720px), (prefers-reduced-motion: reduce)').matches) return; /* phones and reduced-motion users keep the still poster image */ const video = document.createElement('video'); video.className = 'hero-bg'; video.autoplay = true; video.muted = true; video.loop = true; video.playsInline = true; video.preload = 'metadata'; video.poster = image.src; video.setAttribute('aria-label', image.alt); const source = document.createElement('source'); source.src = '/assets/hero-city.mp4'; source.type = 'video/mp4'; video.append(source); image.replaceWith(video); video.play().catch(() => {}); }
window.addEventListener('resize', glassSync, { passive: true });
document.addEventListener('click', e => { const period = e.target.closest('.period-tabs button'); if (!period) return; period.parentElement.querySelectorAll('button').forEach(button => { const selected = button === period; button.classList.toggle('active', selected); button.setAttribute('aria-pressed', String(selected)); }); glassSync(); });

/* ---- Form field helpers (M3 text fields with floating labels) --------- */
function field({ id, name, label: text, type = 'text', value = '', support = '', lead = '', attrs = '', full = false }) {
  return `<div class="text-field${lead ? ' has-icon' : ''}${full ? ' full' : ''}">${lead ? icon(lead, 'field-icon') : ''}<input id="${id}" name="${name}" type="${type}" placeholder=" "${value !== '' ? ` value="${esc(value)}"` : ''} ${attrs}${support ? ` aria-describedby="${id}-support"` : ''}><label for="${id}">${text}</label>${support ? `<span class="supporting" id="${id}-support">${support}</span>` : ''}</div>`;
}
function selectField({ id, name, label: text, options, full = false }) {
  return `<div class="text-field is-select${full ? ' full' : ''}"><select id="${id}" name="${name}">${options}</select><label for="${id}">${text}</label>${icon('expand', 'select-arrow')}</div>`;
}

function loginPage() {
  const consumer = loginRole === 'consumer';
  render('login', `<section class="login-screen"><div class="login-card card card-elevated">
    <div class="login-emblem shape shape-scallop"><img src="/assets/emblem.png" alt="${esc(t('a11y.emblem'))}"></div>
    <p class="label-l login-board">${t('app.boardCaps')}</p>
    <h1 class="headline-l">${t('login.heading')}</h1>
    <p class="body-m muted">${t('login.intro')}</p>
    <div class="role-tabs" role="group" aria-label="${esc(t('login.accountType'))}"><button type="button" class="${consumer ? 'active' : ''}" data-login-role="consumer" aria-pressed="${consumer}">${t('login.consumer')}</button><button type="button" class="${consumer ? '' : 'active'}" data-login-role="administrator" aria-pressed="${!consumer}">${t('login.administrator')}</button></div>
    <form class="login-form" id="login-form"><input type="hidden" name="role" value="${loginRole}">
      ${field({ id: 'identity', name: 'identity', label: consumer ? t('login.consumerId') : t('login.adminId'), support: consumer ? t('login.consumerHint') : t('login.adminHint'), lead: 'person', attrs: 'autocomplete="username" required' })}
      ${consumer ? '' : `${field({ id: 'password', name: 'password', type: 'password', label: t('login.password'), lead: 'lock', attrs: 'autocomplete="current-password" required' })}<div class="note note-tonal body-s">${icon('info')}<span>${t('login.demo')}<br>${ltr('<b>ADMIN001</b> / <b>SEB2026</b>')}</span></div>`}
      <p class="error" role="alert"></p>
      <button class="btn-filled btn-large btn-block" type="submit">${icon('lock')}${t('login.signIn')}</button>
    </form>
    <div class="login-footer body-m"><span>${t('login.newConnection')}</span><button type="button" class="btn-text" data-register>${t('login.register')}</button></div>
    <button type="button" class="btn-outlined back-link" data-back-home>${icon('arrow_back', 'dir-icon')}${t('login.back')}</button>
  </div></section>`, { key: 'login' });
}

/* ---- Loading overlay (login hand-off and payment confirmation) --------- */
function loading(next, options = {}) {
  const payment = options.variant === 'payment';
  const config = payment
    ? { title: t('loading.paymentTitle'), subtitle: t('loading.paymentSubtitle'), message: t('loading.paymentMessage'), stages: tr('loading.paymentStages') || [], footerTitle: t('loading.paymentFooterTitle'), footerCopy: t('loading.paymentFooterCopy'), duration: 4300, minimal: false }
    : { title: t('loading.welcome'), subtitle: '', message: '', stages: [], footerTitle: t('loading.footerTitle'), footerCopy: t('loading.footerCopy'), duration: 1250, minimal: true };
  let progress = 0; document.querySelector('#loading')?.remove();
  const stages = config.stages.length ? config.stages : [t('loading.welcome')];
  const statusMarkup = config.minimal ? '' : `<div class="loading-status body-m"><span id="loading-message">${config.message}</span><strong id="percent">${num(0)}%</strong></div><div class="loading-stage title-s" id="loading-stage" aria-live="polite">${stages[0]}</div>`;
  app.insertAdjacentHTML('beforeend', `<section class="loading-screen ${payment ? 'payment' : 'login'}-loading" id="loading" role="status" aria-label="${esc(t('a11y.loading'))}"><div class="loading-card"><div class="loading-mark"><span class="shape-loader" aria-hidden="true"></span><img src="/assets/emblem.png" alt=""></div><h1 class="headline-l loading-brand">${config.title}</h1>${config.subtitle ? `<p class="label-l loading-subtitle">${config.subtitle}</p>` : ''}<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i id="progress"></i></div>${statusMarkup}</div><div class="loading-footer body-s"><strong>${config.footerTitle}</strong>${config.footerCopy}</div></section>`);
  const loadingEl = document.querySelector('#loading'); const progressEl = loadingEl.querySelector('#progress'); const percentEl = loadingEl.querySelector('#percent'); const messageEl = loadingEl.querySelector('#loading-message'); const stageEl = loadingEl.querySelector('#loading-stage'); const bar = loadingEl.querySelector('.progress');
  const stageIndex = () => Math.min(stages.length - 1, Math.floor(progress / (100 / stages.length)));
  const updateStage = () => { if (messageEl) messageEl.textContent = config.message; if (stageEl) stageEl.textContent = stages[stageIndex()]; };
  updateStage(); const started = performance.now();
  const timer = setInterval(() => { progress = Math.min(100, ((performance.now() - started) / config.duration) * 100); progressEl.style.transform = `scaleX(${progress / 100})`; bar.setAttribute('aria-valuenow', String(Math.floor(progress))); if (percentEl) percentEl.textContent = `${num(Math.floor(progress))}%`; updateStage(); if (progress === 100) { clearInterval(timer); setTimeout(() => { loadingEl.classList.add('fade'); setTimeout(next, 430); }, payment ? 520 : 180); } }, 50);
}

/* ---- Portal shell -------------------------------------------------------- */
function shell() {
  const user = currentUser(); if (accountRole === 'consumer' && !user) return emptyProject();
  const pages = accountRole === 'administrator' ? { dashboard: adminDashboard, consumers: consumersPage, bills: billsPage, calculator: calculatorPage, tariffs: tariffsPage, about: aboutPage } : { dashboard: dashboardPage, connection: connectionPage, delete: deletePage, consumption: consumptionPage, bills: billsPage, payment: paymentPage, receipt: receiptPage, calculator: calculatorPage, tariffs: tariffsPage, about: aboutPage };
  if (!pages[view]) view = 'dashboard';
  const content = pages[view]();
  render('portal', `<div class="workspace">${content}</div>`, { key: `portal:${accountRole}:${view}` });
}
function header(title, subtitle) { return `<header class="portal-header"><div><h1 class="display-s portal-title">${title}</h1><p class="body-l portal-subtitle">${subtitle}</p></div><span class="chip cycle-pill">${icon('calendar')}${t('portal.cycle', { month: month('2026-09') })}</span></header>`; }
function pageHeading(title, copy, action = '') { return `<div class="page-heading"><div><h2 class="headline-m">${title}</h2><p class="body-m muted">${copy}</p></div>${action ? `<div class="page-actions">${action}</div>` : ''}</div>`; }
function greeting() { const h = new Date().getHours(); return h < 12 ? 'dash.greetingMorning' : h < 17 ? 'dash.greetingAfternoon' : 'dash.greetingEvening'; }
function stat({ labelText, badge = '', value, note = '', extra = '', tone = '' }) { return `<article class="card stat ${tone}"><div class="stat-head label-l"><span>${labelText}</span>${badge}</div><strong class="stat-value">${value}</strong>${extra}${note ? `<span class="stat-note body-s">${note}</span>` : ''}</article>`; }
function badge(kind) {
  const map = { paid: ['badge-paid', 'check_circle', 'status.paid'], unpaid: ['badge-due', 'schedule', 'status.unpaid'], overdue: ['badge-overdue', 'error', 'status.overdue'], due: ['badge-due', 'schedule', 'status.due'], clear: ['badge-paid', 'check_circle', 'status.clear'], connected: ['badge-paid', 'bolt', 'status.connected'], action: ['badge-overdue', 'error', 'status.action'], database: ['badge-neutral', 'table', 'status.database'], paidFull: ['badge-paid', 'check_circle', 'status.paidFull'], paymentDue: ['badge-due', 'schedule', 'status.paymentDue'], demo: ['badge-neutral', 'info', 'status.demo'] };
  const [cls, ic, key] = map[kind]; return `<span class="badge ${cls}">${icon(ic)}${t(key)}</span>`;
}
const billBadge = b => badge(paid(b) ? 'paid' : overdue(b) ? 'overdue' : 'unpaid');

function dashboardPage() {
  const user = currentUser(), bills = userBills(), latest = bills[0], due = bills.filter(b => !paid(b)), total = due.reduce((s, b) => s + Number(b.Total_Amt), 0), units = Number(latest?.Units_Consumed ?? 287);
  const bars = [18, 25, 34, 55, 49, 21, 15, 38, 43, 59, 66, 86, 80, 42, 32, 28, 17, 34, 49, 54, 45, 20, 25];
  return header(t(greeting(), { name: esc(user.Customer_Name) }), `${t('dash.subtitle')} <span class="inline-status">${icon('bolt')}${t('dash.gridNormal')}</span>`) + `<div class="portal-content">
  <section class="stats">
    ${stat({ labelText: t('dash.currentBill'), badge: badge(due.length ? 'due' : 'clear'), value: money(total), note: t(due.length === 1 ? 'dash.outstandingOne' : 'dash.outstandingMany', { count: num(due.length) }), extra: `<button type="button" class="btn-filled btn-block stat-action" data-view="bills">${due.length ? t('dash.payNow') : t('dash.viewBills')}</button>`, tone: 'stat-primary' })}
    ${stat({ labelText: t('dash.consumption'), badge: icon('bar_chart'), value: kwh(units), note: `${icon('trending_up', 'dir-icon')} ${t('dash.vsLastMonth', { percent: num(8) })}` })}
    ${stat({ labelText: t('dash.renewable'), badge: icon('eco'), value: `${num(72)}%`, extra: `<div class="meter" role="img" aria-label="${num(72)}%"><i style="--value:72%"></i></div>`, note: t('dash.renewableNote') })}
    ${stat({ labelText: t('dash.meterStatus'), badge: badge('connected'), value: `<span class="stat-value-s">${ltr(esc(user.Meter_ID))}</span>`, note: t('dash.telemetry') })}
  </section>
  <section class="card card-filled chart-panel"><div class="panel-head"><div><h2 class="title-l">${t('dash.chartTitle')}</h2><p class="body-m muted">${t('dash.chartCopy')}</p></div><div class="period-tabs" role="group" aria-label="${esc(t('dash.period'))}"><button type="button" class="active" aria-pressed="true">${t('dash.daily')}</button><button type="button" aria-pressed="false">${t('dash.weekly')}</button><button type="button" aria-pressed="false">${t('dash.monthly')}</button></div></div>
    <div class="bars" role="img" aria-label="${esc(t('dash.chartTitle'))}">${bars.map((h, i) => `<i class="bar ${i === 11 || i === 12 ? 'peak' : ''}" style="--h:${h}%">${i === 11 ? `<span>${kwh(62)}</span>` : ''}</i>`).join('')}</div>
    <div class="chart-labels body-s">${[1, 5, 10, 15, 20, 23].map(n => `<span>${num(n)}</span>`).join('')}</div>
    <div class="chart-legend body-s"><span><i class="legend-dot"></i>${t('dash.standard')}</span><span><i class="legend-dot peak"></i>${t('dash.peak')}</span><span><i class="legend-dot current"></i>${t('dash.current')}</span></div>
  </section>
  <div class="bottom-grid">
    <section class="card card-outlined insights"><h2 class="title-l">${t('dash.insightsTitle')}</h2>${(tr('dash.insights') || []).map((text, i) => `<div class="insight"><span class="insight-icon shape ${['shape-cookie', 'shape-clover', 'shape-scallop'][i % 3]}">${icon(['eco', 'schedule', 'home'][i % 3])}</span><span class="body-m">${text}</span></div>`).join('')}</section>
    <section class="card advisory on-media"><img src="/assets/advisory.png" alt="${esc(t('dash.advisoryAlt'))}"><div class="advisory-copy"><p class="label-l eyebrow">${t('dash.advisoryEyebrow')}</p><h2 class="headline-s">${t('dash.advisoryTitle')}</h2><p class="body-m">${t('dash.advisoryCopy')}</p><button type="button" class="btn-filled" data-view="consumption">${t('dash.advisoryButton')}</button></div></section>
  </div></div>`;
}
function adminDashboard() {
  const unpaid = data.bills.filter(b => !paid(b)); const revenue = data.bills.filter(paid).reduce((sum, b) => sum + Number(b.Total_Amt), 0);
  return header(t('admin.title'), t('admin.subtitle')) + `<div class="portal-content"><section class="stats">
    ${stat({ labelText: t('admin.consumers'), badge: badge('database'), value: num(data.consumers.length), note: t('admin.consumersNote') })}
    ${stat({ labelText: t('admin.totalBills'), badge: icon('receipt'), value: num(data.bills.length), note: t('admin.totalBillsNote') })}
    ${stat({ labelText: t('admin.unpaid'), badge: badge('action'), value: num(unpaid.length), note: t('admin.unpaidNote') })}
    ${stat({ labelText: t('admin.collected'), badge: icon('credit_card'), value: money(revenue), note: t('admin.collectedNote'), tone: 'stat-primary' })}
  </section><div class="bottom-grid">
    <section class="card card-filled table-panel"><div class="toolbar"><h2 class="title-m">${t('admin.recentConsumers')}</h2><button type="button" class="btn-filled btn-small" data-register>${icon('person_add')}${t('admin.addConsumer')}</button></div>${data.consumers.length ? table([t('th.id'), t('th.name'), t('th.meter'), t('th.type')], data.consumers.slice(-5).reverse().map(c => [ltr(cid(c.C_ID)), esc(c.Customer_Name), ltr(esc(c.Meter_ID)), typeLabel(c.Connection_Type)])) : empty(t('empty.noConsumers'), t('empty.noConsumersCopy'))}</section>
    <section class="card card-filled table-panel"><div class="toolbar"><h2 class="title-m">${t('admin.recentBills')}</h2><button type="button" class="btn-filled btn-small" data-new-bill>${icon('add')}${t('admin.generateBill')}</button></div>${data.bills.length ? table([t('th.bill'), t('th.consumer'), t('th.amount'), t('th.status')], data.bills.slice(0, 5).map(b => [ltr(`#${b.B_ID}`), esc(data.consumers.find(c => c.C_ID === Number(b.C_ID))?.Customer_Name || b.C_ID), money(b.Total_Amt), billBadge(b)])) : empty(t('empty.noBills'), t('empty.noBillsCopy'))}</section>
  </div></div>`;
}
function consumersPage() { return header(t('consumers.title'), t('consumers.subtitle')) + `<div class="portal-content">${pageHeading(t('consumers.heading'), t('consumers.copy'), `<button type="button" class="btn-filled" data-register>${icon('person_add')}${t('admin.addConsumer')}</button>`)}<section class="card card-filled table-panel">${data.consumers.length ? table([t('th.consumerId'), t('th.name'), t('th.address'), t('th.phone'), t('th.meter'), t('th.type'), t('th.action')], data.consumers.map(c => [ltr(cid(c.C_ID)), esc(c.Customer_Name), esc(c.Address), ltr(esc(c.Phone)), ltr(esc(c.Meter_ID)), typeLabel(c.Connection_Type), `<button type="button" class="btn-text btn-small text-danger" data-delete-consumer="${c.C_ID}">${icon('delete')}${t('consumers.delete')}</button>`])) : empty(t('empty.noConsumers'), t('empty.noConsumersCopy'))}</section></div>`; }
function connectionPage() {
  const u = currentUser(); const row = (k, v) => `<div class="cost"><span>${k}</span><b>${v}</b></div>`;
  return header(t('connection.title'), t('connection.subtitle')) + `<div class="portal-content">${pageHeading(t('connection.heading'), t('connection.copy'), `<button type="button" class="btn-filled" data-edit-name>${icon('edit')}${t('connection.changeName')}</button>`)}<div class="split">
    <section class="card card-filled form-panel"><div class="profile-section-title"><div><h2 class="title-l">${t('connection.details')}</h2><p class="body-m muted">${t('connection.detailsCopy')}</p></div><button type="button" class="btn-text" data-edit-name>${t('connection.editName')}</button></div>${row(t('connection.name'), esc(u.Customer_Name))}${row(t('connection.consumerId'), ltr(cid(u.C_ID)))}${row(t('connection.address'), esc(u.Address))}${row(t('connection.phone'), ltr(esc(u.Phone)))}</section>
    <section class="card card-filled result-panel"><h2 class="title-l">${t('connection.meter')}</h2>${row(t('connection.meterId'), ltr(esc(u.Meter_ID)))}${row(t('connection.type'), typeLabel(u.Connection_Type))}${row(t('connection.gridStatus'), badge('connected'))}${row(t('connection.interval'), t('connection.intervalValue', { n: num(15) }))}</section>
  </div><section class="card card-outlined form-panel danger-zone"><div class="profile-section-title"><div><h2 class="title-l">${t('connection.removal')}</h2><p class="body-m muted">${t('connection.removalCopy')}</p></div></div><button type="button" class="btn-danger" data-delete-options>${icon('delete')}${t('connection.openDelete')}</button></section></div>`;
}
function deletePage() {
  const u = currentUser(); const name = `<b>${esc(u.Customer_Name)}</b>`;
  return header(t('remove.title'), t('remove.question')) + `<div class="portal-content">${pageHeading(t('remove.question'), t('remove.copy'), `<button type="button" class="btn-outlined" data-view="connection">${icon('arrow_back', 'dir-icon')}${t('remove.back')}</button>`)}<div class="split">
    <section class="card card-filled form-panel"><p class="label-l eyebrow">${t('remove.recordEyebrow')}</p><h2 class="title-l">${t('remove.recordTitle')}</h2><p class="body-m">${t('remove.recordCopy', { name })}</p><button type="button" class="btn-danger" data-delete-choice="record">${icon('delete')}${t('remove.recordButton')}</button></section>
    <section class="card card-filled form-panel"><p class="label-l eyebrow">${t('remove.connectionEyebrow')}</p><h2 class="title-l">${t('remove.connectionTitle')}</h2><p class="body-m">${t('remove.connectionCopy', { name })}</p><button type="button" class="btn-danger" data-delete-choice="connection">${icon('delete')}${t('remove.connectionButton')}</button></section>
  </div><p class="body-m muted project-copy">${t('remove.note')}</p></div>`;
}
function consumptionPage() { const rows = data.readings.filter(r => Number(r.C_ID) === Number(currentUser().C_ID)); return header(t('consumption.title'), t('consumption.subtitle')) + `<div class="portal-content">${pageHeading(t('consumption.heading'), t('consumption.copy'))}<section class="card card-filled table-panel">${rows.length ? table([t('th.readingId'), t('th.date'), t('th.previous'), t('th.units')], rows.map(r => [ltr(`#${r.R_ID}`), date(r.R_Date), kwh(r.Previous_Reading), kwh(r.Units_Consumed)])) : empty(t('empty.noReadings'), t('empty.noReadingsCopy'))}</section></div>`; }
function billsPage() {
  const bills = accountRole === 'administrator' ? data.bills : userBills(), admin = accountRole === 'administrator';
  const unpaid = bills.filter(b => !paid(b)), settled = bills.filter(paid);
  const actions = `<button type="button" class="btn-outlined" data-refresh-bills>${icon('refresh')}${t('bills.refresh')}</button>${admin ? `<button type="button" class="btn-filled" data-new-bill>${icon('add')}${t('admin.generateBill')}</button>` : ''}`;
  const ledger = (rows, isPaid) => `<section class="card card-filled table-panel billing-ledger"><div class="toolbar"><h2 class="title-l">${t(isPaid ? 'bills.paidCount' : 'bills.unpaidCount', { count: rows.length })}</h2><b class="title-m">${money(rows.reduce((sum, b) => sum + Number(b.Total_Amt), 0))}</b></div>${rows.length ? table(admin ? [t('th.bill'), t('th.consumer'), t('th.month'), t('th.units'), t('th.amount'), t('th.status'), t('th.action')] : [t('th.bill'), t('th.month'), t('th.units'), t('th.rate'), t('th.amount'), t('th.status'), t('th.action')], rows.map(b => {
    const action = admin ? (isPaid ? '—' : `<button type="button" class="btn-tonal btn-small" data-paid="${b.B_ID}">${icon('check')}${t('bills.markPaid')}</button>`) : (isPaid ? `<button type="button" class="btn-text btn-small" data-receipt="${b.B_ID}">${icon('receipt')}${t('bills.viewReceipt')}</button>` : `<button type="button" class="btn-filled btn-small pay-link" data-pay-bill="${b.B_ID}">${icon('credit_card')}${t('bills.payNow')}</button>`);
    return admin ? [ltr(`#${b.B_ID}`), esc(data.consumers.find(c => Number(c.C_ID) === Number(b.C_ID))?.Customer_Name || b.C_ID), month(b.Bill_Month), kwh(b.Units_Consumed), money(b.Total_Amt), billBadge(b), action] : [ltr(`#${b.B_ID}`), month(b.Bill_Month), kwh(b.Units_Consumed), money(b.Rate_Per_Unit), money(b.Total_Amt), billBadge(b), action];
  })) : empty(t(isPaid ? 'empty.noPaid' : 'empty.noUnpaid'), t(isPaid ? 'empty.noPaidCopy' : 'empty.noUnpaidCopy'))}</section>`;
  return header(admin ? t('bills.adminTitle') : t('bills.title'), t('bills.subtitle')) + `<div class="portal-content">${pageHeading(t('bills.heading'), t('bills.copy'), actions)}${ledger(unpaid, false)}${ledger(settled, true)}</div>`;
}
function paymentPage() {
  const bill = userBills().find(b => Number(b.B_ID) === Number(paymentBillId)); const user = currentUser();
  if (!bill || paid(bill)) return header(t('payment.title'), t('payment.unavailableSubtitle')) + `<div class="portal-content"><section class="card card-filled form-panel">${empty(t('payment.unavailable'), t('payment.unavailableCopy'))}<button type="button" class="btn-filled" data-return-bills>${t('payment.return')}</button></section></div>`;
  const referenceLabel = t(`payment.ref.${paymentMethod}`); const referenceHint = t(`payment.hint.${paymentMethod}`);
  const fact = (k, v) => `<div><span class="label-m">${k}</span><b>${v}</b></div>`;
  const methods = [['upi', 'bolt'], ['card', 'credit_card'], ['bank', 'account_balance']];
  return header(t('payment.title'), t('payment.subtitle')) + `<div class="portal-content payment-layout">
  <section class="card card-filled payment-summary"><button type="button" class="btn-outlined btn-small" data-return-bills>${icon('arrow_back', 'dir-icon')}${t('payment.back')}</button>
    <div class="payment-brand"><img src="/assets/emblem.png" alt="${esc(t('a11y.emblem'))}"><div><strong class="title-m">${t('app.short')}</strong><span class="label-s">${t('app.boardCaps')}</span></div></div>
    <div class="payment-status-line label-l"><span>${t('payment.currentBill')}</span>${badge('paymentDue')}</div>
    <strong class="payment-total display-m">${money(bill.Total_Amt)}</strong><p class="body-m muted">${t('payment.billLine', { id: ltr(`#${bill.B_ID}`), month: month(bill.Bill_Month) })}</p>
    <div class="payment-facts">${fact(t('payment.consumer'), esc(user.Customer_Name))}${fact(t('payment.consumerId'), ltr(cid(user.C_ID)))}${fact(t('payment.meterId'), ltr(esc(user.Meter_ID)))}${fact(t('payment.energy'), kwh(bill.Units_Consumed))}</div>
    <div class="note note-tonal body-s">${icon('lock')}<span>${t('payment.secure')}</span></div></section>
  <form class="card card-elevated payment-form" id="payment-form"><input type="hidden" name="bill_id" value="${bill.B_ID}"><input type="hidden" name="method" value="${paymentMethod}">
    <p class="label-l eyebrow">${t('payment.step')}</p><h2 class="headline-s">${t('payment.choose')}</h2><p class="body-m muted">${t('payment.demoNote')}</p>
    <div class="payment-methods" role="group" aria-label="${esc(t('payment.choose'))}">${methods.map(([m, ic]) => `<button type="button" class="${paymentMethod === m ? 'active' : ''}" data-payment-method="${m}" aria-pressed="${paymentMethod === m}">${icon(ic)}<b>${t(`payment.method.${m}`)}</b><span>${t(`payment.methodCopy.${m}`)}</span></button>`).join('')}</div>
    ${field({ id: 'payment-reference', name: 'reference', label: referenceLabel, support: referenceHint, attrs: 'autocomplete="off" required maxlength="40"' })}
    <label class="payment-consent body-m"><input type="checkbox" required><span>${t('payment.consent')}</span></label>
    <p class="error" role="alert"></p>
    <button class="btn-filled btn-large btn-block payment-submit" type="submit">${icon('lock')}${t('payment.pay', { amount: money(bill.Total_Amt) })}</button>
    <p class="gateway-footer body-s muted">${t('payment.gatewayFooter')}</p></form></div>`;
}
function receiptPage() {
  const receipt = paymentReceipt; const bill = receipt?.bill || userBills().find(b => Number(b.B_ID) === Number(paymentBillId)); const user = currentUser();
  if (!bill || !paid(bill)) return header(t('receipt.title'), t('receipt.noneSubtitle')) + `<div class="portal-content"><section class="card card-filled form-panel">${empty(t('receipt.unavailable'), t('receipt.unavailableCopy'))}<button type="button" class="btn-filled" data-return-bills>${t('payment.return')}</button></section></div>`;
  const transaction = receipt?.transactionId || bill.Transaction_ID || `SEB-BILL-${String(bill.B_ID).padStart(6, '0')}`;
  const paidAtRaw = receipt?.paidAt || bill.Paid_At; const paidAt = paidAtRaw ? date(paidAtRaw, true) : esc(t('receipt.recorded'));
  const method = (receipt?.method || bill.Payment_Method) ? (receipt?.method || bill.Payment_Method).toUpperCase() : t('receipt.sebPayment');
  const cell = (k, v) => `<div><span class="label-m">${k}</span><b>${v}</b></div>`;
  return header(t('receipt.title'), t('receipt.subtitle')) + `<div class="portal-content receipt-wrap"><section class="card card-elevated receipt-card">
    <div class="receipt-success"><span class="receipt-check shape shape-cookie">${icon('check')}</span><p class="label-l eyebrow">${t('receipt.success')}</p><h1 class="headline-l">${t('receipt.thanks', { name: esc(user.Customer_Name) })}</h1><p class="body-m muted">${t('receipt.ready')}</p></div>
    <div class="receipt-amount"><span class="label-m">${t('receipt.amountPaid')}</span><strong class="display-m">${money(bill.Total_Amt)}</strong><small class="body-m">${t('payment.billLine', { id: ltr(`#${bill.B_ID}`), month: month(bill.Bill_Month) })}</small></div>
    <div class="receipt-grid">${cell(t('receipt.transaction'), ltr(esc(transaction)))}${cell(t('receipt.method'), esc(method))}${cell(t('payment.consumerId'), ltr(cid(user.C_ID)))}${cell(t('payment.meterId'), ltr(esc(user.Meter_ID)))}${cell(t('receipt.units'), kwh(bill.Units_Consumed))}${cell(t('receipt.date'), paidAt)}</div>
    <div class="receipt-footer"><div class="payment-brand"><img src="/assets/emblem.png" alt=""><div><strong class="title-m">${t('app.short')}</strong><span class="label-s">${t('app.boardCaps')}</span></div></div>${badge('paidFull')}</div>
  </section><div class="receipt-actions"><button type="button" class="btn-outlined" data-return-bills>${icon('arrow_back', 'dir-icon')}${t('payment.return')}</button><button type="button" class="btn-filled" data-print-receipt>${icon('print')}${t('receipt.print')}</button></div><p class="receipt-help body-s muted">${t('receipt.help')}</p></div>`;
}
function calculatorPage() {
  const selectedType = currentUser()?.Connection_Type || types()[0];
  return header(t('calc.title'), t('calc.subtitle')) + `<div class="portal-content">${pageHeading(t('calc.heading'), t('calc.copy'))}<div class="split"><form class="card card-filled form-panel" id="quote-form"><h2 class="title-l">${t('calc.enter')}</h2>
    ${selectField({ id: 'quote-type', name: 'connection_type', label: t('calc.type'), options: types().map(x => `<option value="${esc(x)}" ${x === selectedType ? 'selected' : ''}>${typeLabel(x)}</option>`).join('') })}
    ${field({ id: 'quote-units', name: 'units', type: 'number', label: t('calc.units'), value: '150', attrs: 'min="0" step="1" required inputmode="numeric"' })}
    <p class="error" id="quote-error"></p><button class="btn-filled btn-block" type="submit">${icon('calculate')}${t('calc.calculate')}</button></form>
    <section class="card card-outlined result-panel" id="quote-result" aria-live="polite">${empty(t('calc.ready'), t('calc.readyCopy'))}</section></div></div>`;
}
function tariffsPage() { return header(t('tariffs.title'), t('tariffs.subtitle')) + `<div class="portal-content">${pageHeading(t('tariffs.heading'), t('tariffs.copy'))}<section class="card card-filled table-panel">${table([t('th.type'), t('th.range'), t('th.ratePerUnit'), t('th.fixed'), t('th.tax')], data.tariffs.map(x => [typeLabel(x.Connection_Type), ltr(`${num(x.Min_Units)} – ${num(x.Max_Units)}`), money(x.Rate_Per_Unit), money(x.Fixed_Charge), ltr(`${num(x.Tax_Percent)}%`)]))}</section></div>`; }
function aboutPage() { return header(t('about.title'), t('about.subtitle')) + `<div class="portal-content">${pageHeading(t('about.heading'), t('about.copy'))}<section class="card card-filled form-panel about-panel"><p class="body-l project-copy">${t('about.p1')}</p><div class="formula" dir="ltr">${t('about.formula1')}<br>${t('about.formula2')}<br>${t('about.formula3')}</div><p class="body-l project-copy">${t('about.p2')}</p>${badge('demo')}</section></div>`; }
function table(head, rows) { return `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((cell, i) => `<td data-label="${esc(head[i])}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
function empty(title, copy) { return `<div class="empty"><span class="empty-shape shape shape-burst" aria-hidden="true">${icon('info')}</span><strong class="title-m">${title}</strong><span class="body-m">${copy}</span></div>`; }
function emptyProject() { render('empty', `<div class="boot-message"><div class="card card-filled"><h1 class="headline-m">${t('empty.noRecords')}</h1><button type="button" class="btn-filled" data-register>${t('login.register')}</button></div></div>`); }

/* ---- Dialogs ------------------------------------------------------------ */
function openDialog(title, body) { dialog.innerHTML = `<div class="dialog-head"><h2 class="headline-s" id="dialog-title">${title}</h2><button type="button" class="icon-btn btn-text close" data-close aria-label="${esc(t('a11y.close'))}">${icon('close')}</button></div>${body}`; dialog.showModal(); }
function registerDialog() { openDialog(t('register.title'), `<p class="dialog-copy body-m">${t('register.copy')}</p><form id="register-form"><div class="form-grid">${field({ id: 'reg-name', name: 'name', label: t('register.name'), attrs: 'required maxlength="100" autocomplete="name"', full: true })}${field({ id: 'reg-address', name: 'address', label: t('register.address'), attrs: 'required maxlength="100" autocomplete="street-address"', full: true })}${field({ id: 'reg-phone', name: 'phone', type: 'tel', label: t('register.phone'), support: t('register.phoneHint'), attrs: 'required pattern="[0-9]{10}" maxlength="10" inputmode="numeric" dir="ltr"' })}${field({ id: 'reg-meter', name: 'meter_id', label: t('register.meter'), attrs: 'required maxlength="7" dir="ltr"' })}${selectField({ id: 'reg-type', name: 'connection_type', label: t('register.type'), options: types().map(x => `<option value="${esc(x)}">${typeLabel(x)}</option>`).join(''), full: true })}</div><p class="error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn-text" data-close>${t('common.cancel')}</button><button class="btn-filled" type="submit">${t('register.submit')}</button></div></form>`); }
function nameDialog() { if (accountRole !== 'consumer') return toast(t('toast.nameConsumerOnly')); const user = currentUser(); openDialog(t('name.title'), `<p class="dialog-copy body-m">${t('name.copy')}</p><form id="name-form"><input type="hidden" name="consumer_id" value="${user.C_ID}"><input type="hidden" name="meter_id" value="${esc(user.Meter_ID)}">${field({ id: 'consumer-name', name: 'name', label: t('register.name'), value: user.Customer_Name, attrs: 'minlength="2" maxlength="100" autocomplete="name" required' })}<div class="note note-tonal body-s">${icon('bolt')}<span>${t('name.verified')} <b>${ltr(esc(user.Meter_ID))}</b></span></div><p class="error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn-text" data-close>${t('common.cancel')}</button><button class="btn-filled" type="submit">${t('name.save')}</button></div></form>`); }
function billDialog() { if (accountRole !== 'administrator') return toast(t('toast.adminOnlyBills')); if (!data.consumers.length) return toast(t('toast.registerFirst')); const selected = currentUser()?.C_ID; openDialog(t('billDialog.title'), `<p class="dialog-copy body-m">${t('billDialog.copy')}</p><form id="bill-form">${selectField({ id: 'bill-consumer', name: 'consumer_id', label: t('billDialog.consumer'), options: data.consumers.map(c => `<option value="${c.C_ID}" ${c.C_ID === selected ? 'selected' : ''}>${esc(c.Customer_Name)} · ${esc(c.Meter_ID)}</option>`).join('') })}${field({ id: 'bill-month', name: 'bill_month', type: 'month', label: t('billDialog.month'), value: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`, attrs: 'required' })}<div class="form-grid">${field({ id: 'previous', name: 'previous_reading', type: 'number', label: t('billDialog.previous'), attrs: 'min="0" step="1" required inputmode="numeric"' })}${field({ id: 'current', name: 'current_reading', type: 'number', label: t('billDialog.current'), attrs: 'min="0" step="1" required inputmode="numeric"' })}</div><p class="error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn-text" data-close>${t('common.cancel')}</button><button class="btn-filled" type="submit">${t('billDialog.submit')}</button></div></form>`); }

/* =====================================================================
   EVENTS
   ===================================================================== */
// Interface-only controls: language, theme, menus. (No app data involved.)
document.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (button?.dataset.setLang) return void changeLanguage(button.dataset.setLang);
  if (button?.hasAttribute('data-theme-toggle')) return void toggleTheme();
  if (button?.hasAttribute('data-nav-more') || button?.hasAttribute('data-fab-toggle')) return void toggleMenu(button);
  if (!e.target.closest('.menu, .fab-menu')) closeMenus();
  else if (button) closeMenus();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.menu:not([hidden]), .fab-menu:not([hidden])')) { closeMenus(); navHost?.querySelector('[aria-expanded]')?.focus(); } });
window.addEventListener('sonatika:language', () => { document.querySelector('meta[name=description]')?.setAttribute('content', t('app.description')); });

document.addEventListener('click', async e => { const button = e.target.closest('button'); if (!button) return; if (button.hasAttribute('data-enter')) return loginPage(); if (button.dataset.loginRole) { loginRole = button.dataset.loginRole; return loginPage(); } if (button.hasAttribute('data-back-home')) return landing(); if (button.hasAttribute('data-scroll-services')) return document.querySelector('#services')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); if (button.dataset.view) { try { await refresh(); view = button.dataset.view; shell(); window.scrollTo(0, 0); } catch (error) { toast(t('toast.loadFailed', { error: error.message })); } return; } if (button.hasAttribute('data-refresh-bills')) { button.disabled = true; try { await refresh(); shell(); } catch (error) { toast(error.message); } finally { button.disabled = false; } return; } if (button.hasAttribute('data-exit')) { signedIn = false; accountRole = 'consumer'; loginRole = 'consumer'; paymentBillId = null; paymentReceipt = null; view = 'dashboard'; return landing(); } if (button.hasAttribute('data-register')) return registerDialog(); if (button.hasAttribute('data-edit-name')) return nameDialog(); if (button.hasAttribute('data-new-bill')) return billDialog(); if (button.hasAttribute('data-delete-options')) { view = 'delete'; shell(); window.scrollTo(0, 0); return; } if (button.hasAttribute('data-close')) return dialog.close(); if (button.dataset.payBill) { paymentBillId = Number(button.dataset.payBill); paymentMethod = 'upi'; paymentReceipt = null; view = 'payment'; shell(); window.scrollTo(0, 0); return; } if (button.dataset.paymentMethod) { paymentMethod = button.dataset.paymentMethod; shell(); return; } if (button.dataset.receipt) { paymentBillId = Number(button.dataset.receipt); paymentReceipt = null; view = 'receipt'; shell(); window.scrollTo(0, 0); return; } if (button.hasAttribute('data-return-bills')) { view = 'bills'; shell(); window.scrollTo(0, 0); return; } if (button.hasAttribute('data-print-receipt')) return window.print(); if (button.dataset.deleteChoice) { const user = currentUser(); if (!user) return toast(t('toast.noAccount')); const label = button.dataset.deleteChoice === 'connection' ? t('remove.connectionWord') : t('remove.recordWord'); if (!confirm(t('confirm.deleteChoice', { label, name: user.Customer_Name }))) return; try { const result = await api(`consumers/${user.C_ID}`, 'DELETE'); await refresh(); userId = null; paymentBillId = null; paymentReceipt = null; signedIn = false; accountRole = 'consumer'; loginRole = 'consumer'; view = 'dashboard'; landing(); toast(serverText(result.message)); } catch (error) { toast(error.message); } return; } if (button.dataset.deleteConsumer) { const consumer = data.consumers.find(c => c.C_ID === Number(button.dataset.deleteConsumer)); if (!consumer || !confirm(t('confirm.deleteConsumer', { name: consumer.Customer_Name }))) return; try { const result = await api(`consumers/${consumer.C_ID}`, 'DELETE'); await refresh(); shell(); toast(serverText(result.message)); } catch (error) { toast(error.message); } return; } if (button.dataset.paid) { button.disabled = true; try { const result = await api(`bills/${button.dataset.paid}/paid`, 'POST', {}); await refresh(); shell(); toast(serverText(result.message)); } catch (error) { toast(error.message); } finally { button.disabled = false; } return; } });
document.addEventListener('submit', async e => { e.preventDefault(); const form = e.target; const body = Object.fromEntries(new FormData(form)); const submit = form.querySelector('[type=submit]'); const errorEl = form.querySelector('.error'); submit.disabled = true; if (errorEl) errorEl.textContent = ''; try { if (form.id === 'login-form') { const result = await api('login', 'POST', body); await refresh(); signedIn = true; accountRole = result.role; userId = result.consumer?.C_ID ?? null; view = 'dashboard'; loading(shell); return; } if (form.id === 'name-form') { if (accountRole !== 'consumer' || Number(body.consumer_id) !== Number(currentUser().C_ID)) throw new Error(t('toast.cannotUpdate')); const result = await api(`consumers/${body.consumer_id}/name`, 'PUT', { name: body.name, meter_id: body.meter_id }); await refresh(); dialog.close(); shell(); toast(serverText(result.message)); return; } if (form.id === 'payment-form') { const bill = userBills().find(b => Number(b.B_ID) === Number(body.bill_id)); if (!bill) throw new Error(t('toast.billNotYours')); const result = await api(`bills/${body.bill_id}/paid`, 'POST', { method: body.method, reference: body.reference, consumer_id: currentUser().C_ID }); paymentReceipt = { ...result, bill: result.bill || { ...bill, Status: 'Paid' }, method: result.method || body.method }; loading(async () => { try { await refresh(); } catch (error) { toast(t('toast.paymentSavedNoRefresh')); } view = 'receipt'; shell(); window.scrollTo(0, 0); }, { variant: 'payment' }); return; } if (form.id === 'quote-form') { const q = await api('quote', 'POST', body); document.querySelector('#quote-result').innerHTML = `<h2 class="title-l">${t('calc.estimated')}</h2><div class="total-box"><span class="label-l eyebrow">${t('calc.net')}</span><strong class="display-m">${money(q.total)}</strong><span class="body-m muted">${kwh(q.units)} · ${t('calc.perUnit', { rate: money(q.rate) })}</span></div><div class="cost"><span>${t('calc.energy')}</span><b>${money(q.energy)}</b></div><div class="cost"><span>${t('calc.fixed')}</span><b>${money(q.fixed)}</b></div><div class="cost"><span>${t('calc.tax', { percent: num(q.taxPercent) })}</span><b>${money(q.tax)}</b></div>`; } else if (form.id === 'register-form') { const result = await api('consumers', 'POST', body); await refresh(); userId = result.id; dialog.close(); if (accountRole === 'administrator') view = 'consumers'; else { accountRole = 'consumer'; view = 'connection'; } shell(); toast(serverText(result.message)); } else if (form.id === 'bill-form') { if (accountRole !== 'administrator') throw new Error(t('toast.adminOnlyBills')); const result = await api('bills', 'POST', body); dialog.close(); view = 'bills'; try { await refresh(); shell(); toast(t('toast.billGenerated', { id: result.billId, amount: moneyText(result.total) })); } catch (error) { shell(); toast(t('toast.billSavedNoRefresh', { id: result.billId })); } } } catch (error) { if (errorEl) errorEl.textContent = error.message; else toast(error.message); } finally { submit.disabled = false; } });
document.addEventListener('click', e => { const button = e.target.closest('button'); if (button?.hasAttribute('data-home')) { signedIn = false; accountRole = 'consumer'; loginRole = 'consumer'; paymentBillId = null; paymentReceipt = null; view = 'dashboard'; landing(); } });

async function boot() {
  try { await I18N.setLanguage(I18N.detect(), { persist: false }); } catch { try { await I18N.setLanguage('en', { persist: false }); } catch { /* strings fall back to keys */ } }
  Motion?.firstLoad();
  try { await refresh(); landing(); } catch (error) { render('boot', `<div class="boot-message"><div class="card card-filled"><h1 class="headline-m">${t('boot.failed')}</h1><p class="body-m muted">${esc(error.message)}</p><button type="button" class="btn-filled" onclick="location.reload()">${t('boot.retry')}</button></div></div>`); }
}
boot();
