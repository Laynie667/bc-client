// (v0.17) The languages the chat translator knows (every one to and from English: Firefox's own list, see
// models.json), with their names in English and in their own words. Used by the client (require) and the chat panel
// (window.BccLangs).
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccLangs = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const L = {
    en: ["English", "English"], af: ["Afrikaans", "Afrikaans"], ar: ["Arabic", "العربية"], az: ["Azerbaijani", "Azərbaycanca"], be: ["Belarusian", "Беларуская"],
    bg: ["Bulgarian", "Български"], bn: ["Bengali", "বাংলা"], bs: ["Bosnian", "Bosanski"], ca: ["Catalan", "Català"], cs: ["Czech", "Čeština"],
    da: ["Danish", "Dansk"], de: ["German", "Deutsch"], el: ["Greek", "Ελληνικά"], es: ["Spanish", "Español"], et: ["Estonian", "Eesti"],
    eu: ["Basque", "Euskara"], fa: ["Persian", "فارسی"], fi: ["Finnish", "Suomi"], fr: ["French", "Français"], gl: ["Galician", "Galego"],
    gu: ["Gujarati", "ગુજરાતી"], he: ["Hebrew", "עברית"], hi: ["Hindi", "हिन्दी"], hr: ["Croatian", "Hrvatski"], hu: ["Hungarian", "Magyar"],
    id: ["Indonesian", "Bahasa Indonesia"], is: ["Icelandic", "Íslenska"], it: ["Italian", "Italiano"], ja: ["Japanese", "日本語"], kn: ["Kannada", "ಕನ್ನಡ"],
    ko: ["Korean", "한국어"], lt: ["Lithuanian", "Lietuvių"], lv: ["Latvian", "Latviešu"], ml: ["Malayalam", "മലയാളം"], mr: ["Marathi", "मराठी"],
    ms: ["Malay", "Bahasa Melayu"], nb: ["Norwegian", "Norsk bokmål"], nl: ["Dutch", "Nederlands"], pl: ["Polish", "Polski"], pt: ["Portuguese", "Português"],
    ro: ["Romanian", "Română"], ru: ["Russian", "Русский"], sk: ["Slovak", "Slovenčina"], sl: ["Slovenian", "Slovenščina"], sq: ["Albanian", "Shqip"],
    sr: ["Serbian", "Српски"], sv: ["Swedish", "Svenska"], ta: ["Tamil", "தமிழ்"], te: ["Telugu", "తెలుగు"], th: ["Thai", "ไทย"],
    tl: ["Tagalog", "Tagalog"], tr: ["Turkish", "Türkçe"], ug: ["Uyghur", "ئۇيغۇرچە"], uk: ["Ukrainian", "Українська"], ur: ["Urdu", "اردو"],
    vi: ["Vietnamese", "Tiếng Việt"], "zh-Hans": ["Chinese, simplified", "简体中文"], "zh-Hant": ["Chinese, traditional", "繁體中文"],
  };
  const CODES = Object.keys(L);
  // (a language outside the list, which the online translator can still do: its name as the system knows it)
  let dn = null; try { dn = new Intl.DisplayNames(["en"], { type: "language" }); } catch (e) { /* none */ }
  const other = (c) => { try { const n = dn && dn.of(c); return n && n !== c ? n : String(c); } catch (e) { return String(c); } };
  // (v0.18) in the client's own language when that isn't English, as the system names them ("Allemand" in French);
  // "Chinesisch (vereinfacht)" becomes "Chinesisch, vereinfacht", so it reads well with the own name after it
  const dns = {};
  const g = typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : {};
  const inUi = (c) => {
    const I = g.BccI18n, ui = I && typeof I.lang === "function" ? I.lang() : "en";
    if (ui === "en") return "";
    try {
      const n = (dns[ui] || (dns[ui] = new Intl.DisplayNames([ui], { type: "language" }))).of(c);
      return n && n !== c ? n.replace(/\s*\((.+)\)$/, ", $1").replace(/^./, (x) => x.toLocaleUpperCase(ui)) : "";
    } catch (e) { return ""; }
  };
  const name = (c) => inUi(c) || (L[c] ? L[c][0] : other(c));
  const full = (c) => { const n = name(c), own = L[c] ? L[c][1] : ""; return own && own !== n ? n + " (" + own + ")" : n; };
  const short = (c) => (c === "zh-Hans" || c === "zh-Hant" ? "ZH" + (c === "zh-Hant" ? "-TW" : "") : String(c).toUpperCase());
  const ok = (c) => Object.prototype.hasOwnProperty.call(L, c);
  return { CODES, name, full, short, ok, L };
});
