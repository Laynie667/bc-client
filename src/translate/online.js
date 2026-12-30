// (v0.17) Translating chat online, the way most BC translator add-ons do it: Google Translate's free web route. Laynie,
// Dec 30: "since BC is a online game, why would we need it to work offline for the chat?" No downloads, no sign-up,
// and any language Google knows. It is Google's unofficial route (the one its own web page uses), so it can be slow or
// refuse for a while; then the line says so, and the client's own translator (on this computer) is the other choice.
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

  function createOnline({ fetchImpl = (u, o) => fetch(u, o), now = () => Date.now() } = {}) {
    const cache = new Map(), queue = [];
    let running = 0, restUntil = 0, restWhy = "";
    function next() {
      while (running < AT_ONCE && queue.length) {
        const job = queue.shift();
        running++;
        job().finally(() => { running--; next(); });
      }
    }
    async function ask(text, from, to) {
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
        return { ok: true, text: out, from: FROM_G[g] || g || from };
      } catch (e) {
        return { ok: false, why: ctl && ctl.signal.aborted ? "Google didn't answer in time" : "couldn't reach Google (" + String(e && e.message || e) + ")" };
      } finally { clearTimeout(t); }
    }
    // a line into `to` (from: its language, or "" for Google to tell): { ok, text, from }
    function translate(text, from, to) {
      text = String(text || "").slice(0, MAX_TEXT).trim();
      from = CODE.test(String(from || "")) ? from : "";
      if (!text) return Promise.resolve({ ok: false, why: "nothing to translate" });
      if (!CODE.test(String(to || ""))) return Promise.resolve({ ok: false, why: "no language to translate into" });
      if (from && from === to) return Promise.resolve({ ok: true, text, from, same: true });
      if (now() < restUntil) return Promise.resolve({ ok: false, why: restWhy, resting: true });
      const key = (from || "?") + ">" + to + "|" + text;
      if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return Promise.resolve(v); }
      return new Promise((res) => {
        queue.push(() => ask(text, from, to).then((r) => {
          if (r.ok) { cache.set(key, r); if (cache.size > CACHE) cache.delete(cache.keys().next().value); }
          res(r);
        }));
        next();
      });
    }
    return { translate, busy: () => running + queue.length, resting: () => Math.max(0, restUntil - now()) };
  }
  return { createOnline, TO_G, FROM_G };
});
