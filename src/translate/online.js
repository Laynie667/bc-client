// (v0.17) Translating chat online, the way most BC translator add-ons do it: Google Translate's free web route. Laynie,
// Dec 30: "since BC is a online game, why would we need it to work offline for the chat?" No downloads, no sign-up,
// and any language Google knows. It is Google's unofficial route (the one its own web page uses), so it can be slow or
// refuse for a while; then the line says so, and the client's own translator (on this computer) is the other choice.
//
// (v0.18) Or with the player's own key, for DeepL (often the most natural, for European languages) or Microsoft: the
// key comes from the client (keyOf, src/main/trkeys.js) and goes only to that service. When it can't do a language,
// or this month's allowance is used up, Google does the line instead (and the line says so).
//
// Only lines the panel's own spotter says are in another language come here (English chat never leaves), one line a
// request, the text in the request's body (not its address), at most a few at once, with a short memory so a line
// seen twice isn't asked twice. Used by the client (require) and the phone apps (window.BccOnline).
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccOnline = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const URL_G = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t";
  // our names for languages → Google's, and back
  const TO_G = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW", nb: "no", he: "iw" };
  const FROM_G = { "zh-CN": "zh-Hans", "zh-TW": "zh-Hant", zh: "zh-Hans", no: "nb", iw: "he", fil: "tl", jw: "jv" };
  const CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
  const MAX_TEXT = 1000, CACHE = 600, AT_ONCE = 3, REST_MS = 60000, WAIT_MS = 15000;
  // DeepL's names: targets with their kind (English as in the US, Portuguese as in Brazil), sources without
  const DL_TO = { en: "EN-US", pt: "PT-BR", "zh-Hans": "ZH-HANS", "zh-Hant": "ZH-HANT" };
  const DL_FROM = { "zh-Hans": "ZH", "zh-Hant": "ZH" };
  const DL_BACK = { zh: "zh-Hans" };
  // Microsoft's: mostly ours (zh-Hans, zh-Hant), Filipino for Tagalog, Serbian in Cyrillic
  const MS = { tl: "fil", sr: "sr-Cyrl" };
  const MS_BACK = { fil: "tl", "sr-Cyrl": "sr", "sr-Latn": "sr", zh: "zh-Hans" };
  const NAMES = { google: "Google", deepl: "DeepL", microsoft: "Microsoft" };

  function createOnline({ fetchImpl = (u, o) => fetch(u, o), now = () => Date.now(), keyOf = async () => null } = {}) {
    const cache = new Map(), queue = [];
    let running = 0, restUntil = 0, restWhy = "";
    const rests = {}, restsWhy = {};   // (v0.18) DeepL or Microsoft resting (asked to, used up, or a wrong key): kind -> until
    function next() {
      while (running < AT_ONCE && queue.length) {
        const job = queue.shift();
        running++;
        job().finally(() => { running--; next(); });
      }
    }
    // a request with a time limit: the answer, or { failed } when there wasn't one
    async function post(url, init) {
      const ctl = typeof AbortController === "function" ? new AbortController() : null;
      const t = setTimeout(() => ctl && ctl.abort(), WAIT_MS);
      try { return await fetchImpl(url, { method: "POST", credentials: "omit", ...init, ...(ctl ? { signal: ctl.signal } : {}) }); }
      catch (e) { return { failed: ctl && ctl.signal.aborted ? "didn't answer in time" : "couldn't be reached (" + String(e && e.message || e) + ")" }; }
      finally { clearTimeout(t); }
    }
    // (v0.18) DeepL, with the player's key. { fallback: true } when Google should do it instead
    async function deepl(text, from, to, k) {
      const url = /:fx$/i.test(k.key) ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate";
      const r = await post(url, { headers: { Authorization: "DeepL-Auth-Key " + k.key, "content-type": "application/json" },
        body: JSON.stringify({ text: [text], target_lang: DL_TO[to] || to.toUpperCase(), ...(from ? { source_lang: DL_FROM[from] || from.split("-")[0].toUpperCase() } : {}) }) });
      if (r.failed) return { ok: false, why: "DeepL " + r.failed, fallback: true };
      if (!r.ok) {
        const s = r.status;
        if (s === 403 || s === 401) return { ok: false, why: "DeepL says the key isn't right (" + s + "): check it in ⚙ → 🌐 Translate", badKey: true, fallback: true, rest: "the DeepL key isn't right" };
        if (s === 456) return { ok: false, why: "this month's DeepL characters are used up", fallback: true, rest: "this month's DeepL characters are used up, so Google does the lines" };
        if (s === 429 || s === 503 || s === 529) return { ok: false, why: "DeepL asked for a rest (" + s + ")", fallback: true, rest: "DeepL asked for a rest, so Google does the lines for a minute" };
        return { ok: false, why: "DeepL couldn't do it (" + s + ")", fallback: true };
      }
      const j = await r.json().catch(() => null), x = j && Array.isArray(j.translations) && j.translations[0];
      if (!x || typeof x.text !== "string" || !x.text) return { ok: false, why: "DeepL gave nothing back", fallback: true };
      const g = String(x.detected_source_language || "").toLowerCase();
      return { ok: true, text: x.text, from: DL_BACK[g] || g || from, by: "DeepL" };
    }
    // (v0.18) Microsoft (Azure AI Translator), with the player's key (and the key's region, when it has one)
    async function microsoft(text, from, to, k) {
      const url = "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=" + encodeURIComponent(MS[to] || to) + (from ? "&from=" + encodeURIComponent(MS[from] || from) : "");
      const r = await post(url, { headers: { "Ocp-Apim-Subscription-Key": k.key, ...(k.region ? { "Ocp-Apim-Subscription-Region": k.region } : {}), "content-type": "application/json; charset=UTF-8" }, body: JSON.stringify([{ Text: text }]) });
      if (r.failed) return { ok: false, why: "Microsoft " + r.failed, fallback: true };
      if (!r.ok) {
        const s = r.status;
        if (s === 401) return { ok: false, why: "Microsoft says the key (or its region) isn't right (401): check it in ⚙ → 🌐 Translate", badKey: true, fallback: true, rest: "the Microsoft key isn't right" };
        if (s === 403) return { ok: false, why: "this month's Microsoft characters are used up (403)", fallback: true, rest: "this month's Microsoft characters are used up, so Google does the lines" };
        if (s === 429 || s === 503) return { ok: false, why: "Microsoft asked for a rest (" + s + ")", fallback: true, rest: "Microsoft asked for a rest, so Google does the lines for a minute" };
        return { ok: false, why: "Microsoft couldn't do it (" + s + ")", fallback: true };
      }
      const j = await r.json().catch(() => null), x = Array.isArray(j) && j[0];
      const t = x && Array.isArray(x.translations) && x.translations[0] && x.translations[0].text;
      if (typeof t !== "string" || !t) return { ok: false, why: "Microsoft gave nothing back", fallback: true };
      const g = x.detectedLanguage && x.detectedLanguage.language ? String(x.detectedLanguage.language) : "";
      return { ok: true, text: t, from: MS_BACK[g] || g || from, by: "Microsoft" };
    }
    // the player's service, then Google when it can't (the line says why: no key, resting, or what the service said)
    async function ask(text, from, to, via) {
      if (via === "deepl" || via === "microsoft") {
        let why = "";
        if (now() < (rests[via] || 0)) why = restsWhy[via] || NAMES[via] + " is resting";
        else {
          const k = await keyOf(via);
          if (!k || !k.key) why = "no " + NAMES[via] + " key yet";
          else {
            const r = await (via === "deepl" ? deepl : microsoft)(text, from, to, k);
            if (r.ok || !r.fallback) return r;
            why = r.why;
            // (used up: a few hours; a wrong key: ten minutes, so a key that's fixed is tried again soon; else a minute)
            if (r.rest) { rests[via] = now() + (/used up/.test(r.rest) ? 6 * 3600000 : r.badKey ? 10 * 60000 : REST_MS); restsWhy[via] = r.why; }
          }
        }
        const g = await google(text, from, to);
        return g.ok ? { ...g, instead: NAMES[via], insteadWhy: why } : g;
      }
      return google(text, from, to);
    }
    async function google(text, from, to) {
      const body = "sl=" + encodeURIComponent(from ? TO_G[from] || from : "auto") + "&tl=" + encodeURIComponent(TO_G[to] || to) + "&q=" + encodeURIComponent(text);
      const ctl = typeof AbortController === "function" ? new AbortController() : null;
      const t = setTimeout(() => ctl && ctl.abort(), WAIT_MS);
      try {
        const r = await fetchImpl(URL_G, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" }, body, credentials: "omit", ...(ctl ? { signal: ctl.signal } : {}) });
        if (!r || !r.ok) {
          const s = r ? r.status : 0;
          // too many, or refused: rest a minute, so a busy room doesn't keep knocking
          if (s === 429 || s === 403 || s === 503) { restUntil = now() + REST_MS; restWhy = "Google asked for a rest (" + s + "): lines are translated again in a minute"; }
          return { ok: false, why: "Google didn't translate it (" + (s || "no answer") + ")" };
        }
        const j = await r.json();
        const out = Array.isArray(j && j[0]) ? j[0].map((x) => (Array.isArray(x) && typeof x[0] === "string" ? x[0] : "")).join("") : "";
        if (!out) return { ok: false, why: "Google gave nothing back" };
        const g = typeof j[2] === "string" ? j[2] : "";
        return { ok: true, text: out, from: FROM_G[g] || g || from, by: "Google" };
      } catch (e) {
        return { ok: false, why: ctl && ctl.signal.aborted ? "Google didn't answer in time" : "couldn't reach Google (" + String(e && e.message || e) + ")" };
      } finally { clearTimeout(t); }
    }
    // a line into `to` (from: its language, or "" for the service to tell): { ok, text, from, by }
    // via: "google" (the free route), or "deepl" / "microsoft" with the player's key
    function translate(text, from, to, via) {
      via = via === "deepl" || via === "microsoft" ? via : "google";
      text = String(text || "").slice(0, MAX_TEXT).trim();
      from = CODE.test(String(from || "")) ? from : "";
      if (!text) return Promise.resolve({ ok: false, why: "nothing to translate" });
      if (!CODE.test(String(to || ""))) return Promise.resolve({ ok: false, why: "no language to translate into" });
      if (from && from === to) return Promise.resolve({ ok: true, text, from, same: true });
      if (via === "google" && now() < restUntil) return Promise.resolve({ ok: false, why: restWhy, resting: true });
      const key = via + "|" + (from || "?") + ">" + to + "|" + text;
      if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return Promise.resolve(v); }
      return new Promise((res) => {
        queue.push(() => ask(text, from, to, via).then((r) => {
          if (r.ok) { cache.set(key, r); if (cache.size > CACHE) cache.delete(cache.keys().next().value); }
          res(r);
        }));
        next();
      });
    }
    // (v0.18) the settings' Test button: one made-up line through that service alone (no Google instead)
    async function test(via) {
      const k = await keyOf(via);
      if (!k || !k.key) return { ok: false, why: "no key yet" };
      const r = await (via === "deepl" ? deepl : microsoft)("Good morning, how are you?", "en", "de", k);
      return r.ok ? { ok: true, text: r.text } : { ok: false, why: r.why };
    }
    return { translate, test, busy: () => running + queue.length, resting: () => Math.max(0, restUntil - now()) };
  }
  return { createOnline, TO_G, FROM_G, NAMES };
});
