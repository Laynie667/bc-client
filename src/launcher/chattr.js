// (v0.15) Translated lines in the chat panel: room chat, whispers, beeps and chat-server lines in another language,
// shown in yours (🌐 before them; a click shows what they wrote, another click the translation again). The
// translating itself happens in the client, on this computer (src/main/translate.js), only for languages the player
// got (chat ⚙ → 🌐 Translate). Which language a line is in: src/translate/detect.js (window.BccDetect).
//
// (v0.16) And the other way: what you type, sent in someone else's language (Laynie, Dec 30: "for me connecting with
// speakers of various languages like i do in BC"). out() translates a line before it goes (emote stars, OOC brackets
// and commands kept as they are), mine() puts 🌐 on your own lines that went translated (a click shows what you
// typed), and guess() is which language someone writes in, for the send button's suggestion.
//
// (v0.17) Laynie, Dec 30: "it definitely needs to work across the board", and "since BC is a online game, why would
// we need it to work offline for the chat?" So: online by default (Google, as most BC translator add-ons do it; no
// downloads, any language Google knows; src/translate/online.js), the client's own translator (Firefox's, on this
// computer, a download a language) as the other choice. Which lines go: only those Firefox's language spotter
// (started here, src/translate/detect.js) says are in another language, so English chat never leaves.
//
// A line's words are drawn in a <span data-trk>, filled in again where it is when its translation comes, so nothing
// else in the list is redrawn and the scroll stays where it was.
"use strict";
(function () {
  // (v0.18) its words in the client's language (i18n.js's T), or as they are where that isn't loaded (the tests)
  const T = (s, ...a) => (typeof window.T === "function" ? window.T(s, ...a) : String(s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m)));
  function createTr({ ask, prefs, h, onLangs, onWant }) {
    const D = window.BccDetect;
    let langs = null, loading = false, n = 0, spotting = false;
    const done = new Map(), asking = new Map(), shown = new Set(), ids = new Map(), makers = new Map(), renders = new Map();
    const sent = new Map();   // what went, translated -> { text: what you typed, to }
    // (v0.18) your language for the chat, till you pick one: the client's own (its menus' language), else English
    const mineByDefault = () => (window.BccI18n && typeof window.BccI18n.lang === "function" && window.BccI18n.lang()) || "en";
    const conf = () => { const t = (prefs() || {}).translate || {}; return { on: !!t.on, to: t.to || mineByDefault(), auto: t.auto !== false, mark: t.mark !== false, how: ["local", "deepl", "microsoft"].includes(t.how) ? t.how : "online", keep: Array.isArray(t.keep) ? t.keep : [], sendIn: t.sendIn && typeof t.sendIn === "object" ? t.sendIn : {} }; };
    const LG = window.BccLangs;
    const nameOf = (c) => (LG ? LG.name(c) : c);
    const online = () => conf().how !== "local";
    // Firefox's language spotter, started once translating is on (its files come from the client)
    function spotter() {
      if (spotting || !D || !D.start || D.ready() || typeof window.loadFastTextModule !== "function") return;
      spotting = true;
      Promise.resolve().then(() => ask("tr-spotter")).then((f) => (f && f.wasm && f.model ? D.start(f, window.loadFastTextModule) : null))
        .then(() => { if (D.ready() && onLangs) onLangs(langs || []); }, (e) => { console.warn("[bc-client] the language spotter didn't start:", e); });
    }
    function refresh() {
      spotter();
      if (loading) return;
      loading = true;
      Promise.resolve().then(() => ask("tr-langs")).then((l) => { langs = Array.isArray(l) ? l : []; }, () => { langs = []; })
        .then(() => { loading = false; if (onLangs) onLangs(langs); });
    }
    const got = (pair) => !!langs && langs.some((L) => (L.into.pair === pair && L.into.got) || (L.out.pair === pair && L.out.got));
    const route = (from, to) => (!from || !to || from === to ? null : from === "en" || to === "en" ? [from + "_" + to] : [from + "_en", "en_" + to]);
    // online: any two languages; on this computer: when what it needs is here
    const can = (from, to) => { if (!from || !to || from === to) return false; if (online()) return true; const r = route(from, to); return !!r && r.every(got); };
    const idOf = (key) => { let i = ids.get(key); if (!i) { i = "t" + (++n); ids.set(key, i); } return i; };
    function trim() {
      if (done.size > 800) for (const k of [...done.keys()].slice(0, 200)) { done.delete(k); ids.delete(k); makers.delete(k); shown.delete(k); }
      if (sent.size > 300) for (const k of [...sent.keys()].slice(0, 100)) { sent.delete(k); ids.delete("me|" + k); renders.delete("me|" + k); shown.delete("me|" + k); }
    }

    // a line's words: as they are, or in a span that becomes the translation
    function words(text, mk) {
      const c = conf();
      if (!c.on || !D || !text) return mk(text);
      if (langs === null) { refresh(); if (!online()) return mk(text); }
      const d = D.detect(text);
      // (v0.17) online, a longer line the spotter can't place (it's weaker on some smaller languages) and that isn't
      // clearly yours goes too: Google tells, and one in yours after all is shown as it is
      const maybe = !d.sure && online() && D.ready && D.ready() && d.lang && d.p < 0.6 && (String(text).match(/\p{L}/gu) || []).length >= 20;
      if ((!d.sure && !maybe) || d.lang === c.to) return mk(text);
      // a language not on this computer yet: a faint 🌐 that opens the settings where it's got
      if (!can(d.lang, c.to)) return !onWant || !langs || !langs.length || d.other ? mk(text) : [mk(text), " ", h("button", { class: "chat-trbtn want", title: T("In {0}. To read lines like this in {1}, get {0} (⚙ → 🌐 Translate). Click to go there.", nameOf(d.lang), nameOf(c.to)), onclick: (e) => { e.stopPropagation(); onWant(d.lang); } }, "🌐")];
      const key = d.lang + ">" + c.to + "|" + text;
      makers.set(key, { mk, text, from: d.lang, to: c.to });
      if (!done.has(key) && !asking.has(key) && c.auto) go(key);
      return h("span", { class: "chat-tr", "data-trk": idOf(key) }, inner(key));
    }
    function inner(key) {
      const m = makers.get(key); if (!m) return null;
      const r = done.get(key), from = nameOf((r && r.from) || m.from), how = conf().how;
      // who did it: the service the line says (and why not yours, when Google stood in), else what's picked
      const by = r && r.by ? T("by {0}", r.by) + (r.instead ? " (" + (r.insteadWhy ? T("not {0}: {1}", r.instead, r.insteadWhy) : T("not {0}", r.instead)) + ")" : "") : how === "local" ? T("on this computer") : T("by {0}", { deepl: "DeepL", microsoft: "Microsoft" }[how] || "Google");
      if (asking.has(key)) return [h("span", { class: "chat-trmark busy", title: T("Translating from {0}…", from) }, "🌐"), m.mk(m.text)];
      if (r && r.same) return m.mk(m.text);   // (it was in yours after all)
      if (r && r.ok) {
        const orig = shown.has(key);
        return [h("span", { class: "chat-trmark", title: orig ? T("What they wrote, in {0}. Click for the translation.", from) : T("Translated from {0}, {1}. Click for what they wrote.", from, by),
          onclick: (e) => { e.stopPropagation(); if (orig) shown.delete(key); else shown.add(key); fill(key); } }, orig ? "🔤" : "🌐"), m.mk(orig ? m.text : r.text)];
      }
      if (r && !r.ok) return [m.mk(m.text), " ", h("span", { class: "chat-trmark off", title: T("Couldn't translate it: {0}", r.why || T("the translator said no")) }, "🌐✕")];
      return [m.mk(m.text), " ", h("button", { class: "chat-trbtn", title: T("Translate this from {0} ({1})", from, by), onclick: (e) => { e.stopPropagation(); go(key); } }, "🌐")];
    }
    function fill(key) {
      const i = ids.get(key); if (!i) return;
      const draw = renders.get(key) || (() => inner(key));
      for (const el of document.querySelectorAll('[data-trk="' + i + '"]')) { el.textContent = ""; const kids = [].concat(draw()).flat(Infinity).filter((x) => x != null); for (const k of kids) el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
    }

    // ── (v0.16) what you type, in their language ──
    const MARK = " 🌐";
    // a line to send, in `lang`: { ok, text } (text as it is when there's nothing to translate), or { ok: false, why, need }
    async function out(t, lang) {
      const c = conf(), from = c.to;
      t = String(t || "");
      if (!lang || lang === from || !D) return { ok: true, text: t, same: true };
      if (/^\s*[/.!]/.test(t)) return { ok: true, text: t, same: true, cmd: true };   // a command stays a command
      // the emote's star(s) and the OOC brackets stay as they are; only the words between are translated
      const m = /^(\s*\*{1,2}\s*|\s*\(\s*)?([\s\S]*?)(\s*\)\s*)?$/.exec(t) || [t, "", t, ""];
      const pre = m[1] || "", ooc = pre.includes("(");
      const body = ooc ? m[2] : m[2] + (m[3] || ""), post = ooc ? m[3] || "" : "";
      if (!/[\p{L}]/u.test(body.replace(/https?:\/\/\S+/g, ""))) return { ok: true, text: t, same: true };   // (only a link, or a smiley)
      if (!can(from, lang)) { const r = route(from, lang) || []; return { ok: false, why: T("{0} isn't on this computer yet", nameOf(lang)), need: r.filter((p) => !got(p)) }; }
      let r;
      try { r = await ask("tr-text", body.trim(), from, lang); } catch (e) { r = { ok: false, why: String(e && e.message || e) }; }
      if (!r || !r.ok || !r.text) return { ok: false, why: (r && r.why) || T("the translator didn't answer") };
      const said = pre + r.text + post;
      sent.set(said, { text: t, to: lang }); sent.set(r.text, { text: t, to: lang });
      trim();
      return { ok: true, text: c.mark ? said + MARK : said, orig: t };
    }
    // your own line as the game (or a server) shows it: 🌐 when it went translated, a click for what you typed
    function mine(text, mk) {
      const s0 = String(text || ""), k0 = s0.endsWith(MARK) ? s0.slice(0, -MARK.length) : s0;
      let k = sent.has(k0) ? k0 : "";
      // (an emote comes back with your name in front)
      if (!k) for (const x of [...sent.keys()].slice(-40)) if (x.length > 3 && k0.endsWith(x)) { k = x; break; }
      if (!k) return mk(text);
      const o = sent.get(k), key = "me|" + k;
      renders.set(key, () => {
        const back = shown.has(key);
        return [h("span", { class: "chat-trmark", title: back ? T("What you typed. Click for what was sent.") : T("Sent in {0}, translated from what you typed. Click for yours.", nameOf(o.to)),
          onclick: (e) => { e.stopPropagation(); if (back) shown.delete(key); else shown.add(key); fill(key); } }, back ? "🔤" : "🌐"), mk(back ? o.text : text)];
      });
      return h("span", { class: "chat-tr", "data-trk": idOf(key) }, renders.get(key)());
    }
    // the language someone writes in, from their last lines (not yours, and only when it's clear)
    function guess(texts, least) {
      if (!D) return "";
      const n = {}; let sure = 0;
      for (const t of (texts || []).slice(-20)) { const d = D.detect(t); if (d.sure) { sure++; n[d.lang] = (n[d.lang] || 0) + 1; } }
      const best = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
      return best && (!LG || LG.ok(best)) && best !== conf().to && n[best] >= (least || 2) && n[best] >= 0.6 * sure ? best : "";
    }
    function go(key) {
      const m = makers.get(key); if (!m || asking.has(key)) return;
      // (online, Google tells the language itself: it knows more of them than the spotter, and better)
      const p = Promise.resolve().then(() => ask("tr-text", m.text, online() ? "" : m.from, m.to)).then((r) => r, (e) => ({ ok: false, why: String(e && e.message || e) }));
      asking.set(key, p);
      fill(key);
      p.then((r) => {
        asking.delete(key);
        const t = r && r.ok ? String(r.text || "") : "";
        done.set(key, r && r.ok ? (r.same || r.from === m.to || t.trim() === m.text.trim() ? { ok: true, same: true } : { ok: true, text: t, from: r.from || m.from, by: r.by || "", instead: r.instead || "", insteadWhy: r.insteadWhy || "" }) : { ok: false, why: (r && r.why) || "" });
        trim(); fill(key);
      });
    }
    // news from the client: a language got or removed
    function news(d) {
      if (!d || !d.tr) return false;
      if (d.tr.got || d.tr.dropped || d.tr.failed) { langs = null; refresh(); }
      return true;
    }
    return { words, news, refresh, langs: () => langs, conf, can, route, nameOf, got, out, mine, guess, online };
  }
  window.BccTr = { createTr };
})();
