// (v0.15) Translated lines in the chat panel: room chat, whispers, beeps and chat-server lines in another language,
// shown in yours (🌐 before them; a click shows what they wrote, another click the translation again). The
// translating itself happens in the client, on this computer (src/main/translate.js), only for languages the player
// got (chat ⚙ → 🌐 Translate). Which language a line is in: src/translate/detect.js (window.BccDetect).
//
// A line's words are drawn in a <span data-trk>, filled in again where it is when its translation comes, so nothing
// else in the list is redrawn and the scroll stays where it was.
"use strict";
(function () {
  function createTr({ ask, prefs, h, onLangs, onWant }) {
    const D = window.BccDetect;
    let langs = null, loading = false, n = 0;
    const done = new Map(), asking = new Map(), shown = new Set(), ids = new Map(), makers = new Map();
    const conf = () => { const t = (prefs() || {}).translate || {}; return { on: !!t.on, to: t.to || "en", auto: t.auto !== false }; };
    const nameOf = (c) => ((D && D.NAMES[c]) || c).replace(/ \(.*\)$/, "");
    function refresh() {
      if (loading) return;
      loading = true;
      Promise.resolve().then(() => ask("tr-langs")).then((l) => { langs = Array.isArray(l) ? l : []; }, () => { langs = []; })
        .then(() => { loading = false; if (onLangs) onLangs(langs); });
    }
    const got = (pair) => !!langs && langs.some((L) => (L.into.pair === pair && L.into.got) || (L.out.pair === pair && L.out.got));
    const route = (from, to) => (from === to ? null : from === "en" || to === "en" ? [from + to] : [from + "en", "en" + to]);
    const can = (from, to) => { const r = route(from, to); return !!r && r.every(got); };
    const idOf = (key) => { let i = ids.get(key); if (!i) { i = "t" + (++n); ids.set(key, i); } return i; };
    function trim() { if (done.size > 800) for (const k of [...done.keys()].slice(0, 200)) { done.delete(k); ids.delete(k); makers.delete(k); shown.delete(k); } }

    // a line's words: as they are, or in a span that becomes the translation
    function words(text, mk) {
      const c = conf();
      if (!c.on || !D || !text) return mk(text);
      if (langs === null) { refresh(); return mk(text); }
      const d = D.detect(text);
      if (!d.sure || d.lang === c.to) return mk(text);
      // a language not on this computer yet: a faint 🌐 that opens the settings where it's got
      if (!can(d.lang, c.to)) return !onWant || !langs.length ? mk(text) : [mk(text), " ", h("button", { class: "chat-trbtn want", title: "In " + nameOf(d.lang) + ". To read lines like this in " + nameOf(c.to) + ", get " + nameOf(d.lang) + " (⚙ → 🌐 Translate). Click to go there.", onclick: (e) => { e.stopPropagation(); onWant(d.lang); } }, "🌐")];
      const key = d.lang + ">" + c.to + "|" + text;
      makers.set(key, { mk, text, from: d.lang, to: c.to });
      if (!done.has(key) && !asking.has(key) && c.auto) go(key);
      return h("span", { class: "chat-tr", "data-trk": idOf(key) }, inner(key));
    }
    function inner(key) {
      const m = makers.get(key); if (!m) return null;
      const r = done.get(key), from = nameOf(m.from);
      if (asking.has(key)) return [h("span", { class: "chat-trmark busy", title: "Translating from " + from + "…" }, "🌐"), m.mk(m.text)];
      if (r && r.ok) {
        const orig = shown.has(key);
        return [h("span", { class: "chat-trmark", title: orig ? "What they wrote, in " + from + ". Click for the translation." : "Translated from " + from + ", on this computer. Click for what they wrote.",
          onclick: (e) => { e.stopPropagation(); if (orig) shown.delete(key); else shown.add(key); fill(key); } }, orig ? "🔤" : "🌐"), m.mk(orig ? m.text : r.text)];
      }
      if (r && !r.ok) return [m.mk(m.text), " ", h("span", { class: "chat-trmark off", title: "Couldn't translate it: " + (r.why || "the translator said no") }, "🌐✕")];
      return [m.mk(m.text), " ", h("button", { class: "chat-trbtn", title: "Translate this from " + from + " (on this computer)", onclick: (e) => { e.stopPropagation(); go(key); } }, "🌐")];
    }
    function fill(key) {
      const i = ids.get(key); if (!i) return;
      for (const el of document.querySelectorAll('[data-trk="' + i + '"]')) { el.textContent = ""; const kids = [].concat(inner(key)).flat(Infinity).filter((x) => x != null); for (const k of kids) el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
    }
    function go(key) {
      const m = makers.get(key); if (!m || asking.has(key)) return;
      const p = Promise.resolve().then(() => ask("tr-text", m.text, m.from, m.to)).then((r) => r, (e) => ({ ok: false, why: String(e && e.message || e) }));
      asking.set(key, p);
      fill(key);
      p.then((r) => { asking.delete(key); done.set(key, r && r.ok ? { ok: true, text: String(r.text || "") } : { ok: false, why: (r && r.why) || "" }); trim(); fill(key); });
    }
    // news from the client: a language got or removed
    function news(d) {
      if (!d || !d.tr) return false;
      if (d.tr.got || d.tr.dropped || d.tr.failed) { langs = null; refresh(); }
      return true;
    }
    return { words, news, refresh, langs: () => langs, conf, can, route, nameOf };
  }
  window.BccTr = { createTr };
})();
