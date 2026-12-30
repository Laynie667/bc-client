// (v0.18) The client's own words in the game's languages: English, German, French, Russian, Chinese (simplified and
// traditional) and Ukrainian, the seven the game itself comes in. Each page writes T("English words") and gets them in
// the picked language (its list in i18n/<code>.js), or the English when a list hasn't got them. {0}, {1}… are filled
// in with what comes after: T("in {0}", room). A count picks its form the way that language does (one, few, many…):
// T.n(count, "{0} line", "{0} lines"). A sentence with something in the middle that isn't words (a name in bold, a
// link): T.parts("Your key: {0} (free plan)", h("b", tail)) gives the pieces, for h() to put in. Words kept in a list
// for later are marked T.k("Outfit studio") (they stay English there) and put in the language where they're shown,
// T(page.name). Static words in a page's HTML carry data-t (and data-t-title, data-t-placeholder), so T.dom() can put
// them in the picked language, and back, without a reload.
// Shared by the client's pages, its main side (menus, dialogs) and the phone app.
/* global window, document */
"use strict";
(function (root, make) {
  const api = make(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccI18n = api, root.T = api.T;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  // ours, with the game's own name for each (BondageClubLanguage in its storage)
  const LANGS = ["en", "de", "fr", "ru", "zh-Hans", "zh-Hant", "uk"];
  const GAME = { EN: "en", DE: "de", FR: "fr", RU: "ru", CN: "zh-Hans", TW: "zh-Hant", UA: "uk" };
  const NAMES = { en: "English", de: "Deutsch", fr: "Français", ru: "Русский", "zh-Hans": "简体中文", "zh-Hant": "繁體中文", uk: "Українська" };
  let lang = "en", words = null;
  const lists = () => (root.BccWords || {});

  // a language tag (the computer's, a browser's, the game's) as one of ours, or ""
  function pick(tag) {
    const t = String(tag || "").trim();
    if (!t) return "";
    if (GAME[t.toUpperCase()] && t.length === 2 && t === t.toUpperCase()) return GAME[t];
    const l = t.toLowerCase().replace("_", "-");
    if (/^zh-(hant|tw|hk|mo)/.test(l)) return "zh-Hant";
    if (/^zh/.test(l)) return "zh-Hans";
    const b = l.split("-")[0];
    if (b === "ua") return "uk";
    return LANGS.includes(b) ? b : "";
  }
  function setLang(code) {
    const c = LANGS.includes(code) ? code : pick(code) || "en";
    lang = c; words = c === "en" ? null : lists()[c] || null;
    if (typeof document !== "undefined" && document.documentElement) document.documentElement.lang = c;
    return c;
  }
  const fill = (s, args) => (args.length ? String(s).replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m)) : String(s));
  function T(text, ...args) {
    const w = words && Object.prototype.hasOwnProperty.call(words, text) ? words[text] : null;
    return fill(typeof w === "string" && w ? w : text, args);
  }
  // a count: T.n(3, "{0} line", "{0} lines") (the count is {0}; more can follow)
  const rules = {};
  T.n = function (count, one, other, ...more) {
    const args = [count, ...more], key = one + "|" + other;
    const w = words && Object.prototype.hasOwnProperty.call(words, key) ? words[key] : null;
    if (w && typeof w === "object") {
      let cat = "other";
      try { cat = (rules[lang] || (rules[lang] = new Intl.PluralRules(lang))).select(Number(count)); } catch (e) { /* other */ }
      const s = w[cat] || w.other || w.many || w.one;
      if (s) return fill(s, args);
    }
    return fill(Number(count) === 1 ? one : other, args);
  };
  // a sentence with things that aren't words in it: [text, thing, text…], for h()
  T.parts = function (text, ...things) {
    const w = words && Object.prototype.hasOwnProperty.call(words, text) ? words[text] : null;
    const s = typeof w === "string" && w ? w : text, out = [];
    let at = 0;
    for (const m of s.matchAll(/\{(\d+)\}/g)) {
      if (m.index > at) out.push(s.slice(at, m.index));
      const x = things[Number(m[1])];
      out.push(x === undefined ? m[0] : x);
      at = m.index + m[0].length;
    }
    if (at < s.length) out.push(s.slice(at));
    return out;
  };
  // words for a list, put in the language later with T(…)
  T.k = (text) => text;
  // the words a page's HTML has: data-t="English" on the element (its text), data-t-title / data-t-placeholder /
  // data-t-aria-label for those
  T.dom = function (el) {
    const at = el || (typeof document !== "undefined" ? document : null);
    if (!at || !at.querySelectorAll) return;
    for (const n of at.querySelectorAll("[data-t]")) n.textContent = T(n.getAttribute("data-t"));
    for (const a of ["title", "placeholder", "aria-label"]) for (const n of at.querySelectorAll("[data-t-" + a + "]")) n.setAttribute(a, T(n.getAttribute("data-t-" + a)));
  };
  T.lang = () => lang;
  // a page following the client: the language in its state (uiLang), put in place if it changed; true when it did
  function follow(state) {
    const want = state && typeof state.uiLang === "string" && state.uiLang ? state.uiLang : "";
    if (!want || want === lang) return false;
    setLang(want); T.dom();
    return true;
  }
  return { T, LANGS, GAME, NAMES, pick, setLang, follow, lang: () => lang };
});
