/* =====================================================================
   i18n.js — English · தமிழ் · العربية
   ---------------------------------------------------------------------
   • Every visible string lives in /locales/en.json, ta.json, ar.json
     under a key such as "login.signIn". The app calls t('login.signIn').
   • {name}-style placeholders are filled in:  t('dash.greeting', {name})
   • Choice order: saved choice (localStorage) → browser language → English.
   • Setting a language also sets <html lang> and <html dir>; Arabic is
     right-to-left, and because the CSS uses logical properties
     (margin-inline-start …) the whole layout mirrors by itself.
   • Numbers: Intl.NumberFormat for each locale, BUT always with Western
     digits (numberingSystem "latn"). Bill amounts and meter numbers must be
     identical on a printed bill, a phone call and the screen, whatever
     the language, so we do not switch to Tamil or Arabic-Indic digits.
   ===================================================================== */
(() => {
  'use strict';

  const SUPPORTED = ['en', 'ta', 'ar'];
  const RTL = new Set(['ar']);
  const STORAGE_KEY = 'sonatika-language';
  // Locale tags used by Intl. "-u-nu-latn" = Western digits 0-9.
  const LOCALE = { en: 'en-GB', ta: 'ta-IN-u-nu-latn', ar: 'ar-u-nu-latn' };
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  const dictionaries = {};
  let current = 'en';

  // localStorage can throw (private mode, blocked storage): never let that break the page.
  const store = {
    get(key) { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } },
    set(key, value) { try { globalThis.localStorage?.setItem(key, value); } catch { /* ignore */ } },
  };

  function detect() {
    const saved = store.get(STORAGE_KEY);
    if (SUPPORTED.includes(saved)) return saved;
    for (const tag of globalThis.navigator?.languages || []) {
      const base = String(tag).slice(0, 2).toLowerCase();
      if (SUPPORTED.includes(base)) return base;
    }
    return 'en';
  }

  const lookup = (dict, key) => key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), dict);

  /** Translate a key; falls back to English, then to the key itself. */
  function t(key, params) {
    let value = lookup(dictionaries[current], key);
    if (typeof value !== 'string') value = lookup(dictionaries.en, key);
    if (typeof value !== 'string') return key;
    return params ? value.replace(/\{(\w+)\}/g, (match, name) => (params[name] ?? match)) : value;
  }
  /** Raw value (arrays, objects), e.g. a list of service cards. */
  function raw(key) {
    const value = lookup(dictionaries[current], key);
    return value === undefined ? lookup(dictionaries.en, key) : value;
  }

  async function load(lang) {
    if (dictionaries[lang]) return dictionaries[lang];
    const response = await fetch(`/locales/${lang}.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Missing language file: ${lang}`);
    dictionaries[lang] = await response.json();
    return dictionaries[lang];
  }

  function applyToDocument() {
    const html = globalThis.document?.documentElement;
    if (!html) return;
    html.lang = current;
    html.dir = RTL.has(current) ? 'rtl' : 'ltr';
    translateStatic(globalThis.document);
  }

  /** Static markup in index.html: data-i18n="key" (text) and data-i18n-attr="aria-label:key;title:key". */
  function translateStatic(root) {
    root.querySelectorAll?.('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll?.('[data-i18n-attr]').forEach(el => {
      el.dataset.i18nAttr.split(';').forEach(pair => {
        const [attr, key] = pair.split(':').map(s => s.trim());
        if (attr && key) el.setAttribute(attr, t(key));
      });
    });
  }

  /** Load (if needed) and switch language. Always loads English too, as the fallback. */
  async function setLanguage(lang, { persist = true } = {}) {
    if (!SUPPORTED.includes(lang)) lang = 'en';
    await Promise.all([load('en'), load(lang)]);
    current = lang;
    if (persist) store.set(STORAGE_KEY, lang);
    applyToDocument();
    globalThis.dispatchEvent?.(new CustomEvent('sonatika:language', { detail: { lang } }));
    return lang;
  }

  /* ---- Formatting ---------------------------------------------------- */
  const locale = () => LOCALE[current] || LOCALE.en;

  function formatNumber(value, options = {}) {
    return new Intl.NumberFormat(locale(), { numberingSystem: 'latn', ...options }).format(Number(value || 0));
  }
  function formatAmount(value) {
    return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** Bill months arrive as "August 2026", "August2026" or "2026-09". */
  function parseMonth(text) {
    const s = String(text ?? '').trim();
    let m = s.match(/^(\d{4})-(\d{1,2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, 1);
    m = s.match(/^([A-Za-z]+)\s*(\d{4})$/);
    if (m) {
      const index = MONTHS.findIndex(name => name.startsWith(m[1].toLowerCase().slice(0, 3)));
      if (index >= 0) return new Date(Number(m[2]), index, 1);
    }
    return null;
  }
  function formatMonth(text) {
    const date = parseMonth(text);
    return date ? new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', numberingSystem: 'latn' }).format(date) : String(text ?? '');
  }
  function formatDate(value, withTime = false) {
    const date = value instanceof Date ? value : new Date(String(value).length === 10 ? `${value}T00:00:00` : value);
    if (Number.isNaN(date.getTime())) return String(value ?? '');
    return new Intl.DateTimeFormat(locale(), {
      dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}), numberingSystem: 'latn',
    }).format(date);
  }

  window.SonatikaI18n = {
    SUPPORTED,
    t, raw, load, setLanguage, detect, translateStatic,
    formatNumber, formatAmount, formatMonth, formatDate,
    get lang() { return current; },
    get dir() { return RTL.has(current) ? 'rtl' : 'ltr'; },
    /** For tests: provide a dictionary without fetch(). */
    register(lang, dictionary) { dictionaries[lang] = dictionary; current = lang; },
  };
})();
