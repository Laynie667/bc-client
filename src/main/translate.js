// (v0.15) Translating chat, on this computer. Laynie, Dec 27-28: chat lines in other languages shown in hers. Mozilla's
// Bergamot translator (the one Firefox uses; src/translate/engine/, MPL-2.0, unchanged) runs in a worker thread here,
// offline: no chat leaves the computer. Each language is a one-time download (about 20 to 35 MB a direction) from the
// Bergamot project's own list (src/translate/models.json: the addresses, sizes and SHA-256 fingerprints are fixed in
// the client, so nothing from a page can point it anywhere else), fetched only when the player asks for it, and
// checked against its fingerprint before it's kept.
//
// Pairs are "de_en" (German into English), "en_de" (English into German): every language goes through English, so
// Spanish into German is Spanish → English → German (the engine does both in one go).
//
// (v0.17) Laynie, Dec 30: "it definitely needs to work across the board". The list is now Firefox's own (Mozilla's
// Remote Settings, made into src/translate/models.json by tools/models.js): 57 languages to and from English, the
// newer, better files, fetched from Mozilla's file server. A bigger language holds 150-450 MB while it's loaded, so
// at most MAX_LOADED stay loaded at once (the one used longest ago lets go first).
//
// Kept in userData/translate/<pair>/ (with a "version" file: a newer list's files replace older ones). The engine
// starts on the first line to translate and stops after a quiet while, so it only holds memory while it's in use.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { detect } = require("../translate/detect.js");
const LANG = require("../translate/langs.js");
const LIST = require("../translate/models.json");

const IDLE_MS = 10 * 60000, MAX_TEXT = 1000, CACHE = 600, BATCH_MS = 40, MAX_LOADED = 3;
const fileOf = (part, f) => part + path.extname(f.name);   // model.bin, lex.bin, vocab.spm…
const pairName = (from, to) => from + "_" + to;
const PAIR = /^[a-z]{2,3}(-[A-Za-z]{2,4})?_[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

function createTranslate({ dir, log = () => {}, emit = () => {}, fetchImpl = (u, o) => fetch(u, o), workerFile, idleMs = IDLE_MS, models = LIST, maxLoaded = MAX_LOADED } = {}) {
  const MODELS = models.pairs, BASE = models.base;   // (the tests' own little list; the client always uses the fixed one)
  const busy = new Map();   // pair -> { got, size, abort }
  let worker = null, ready = null, idleT = 0, seq = 0, used = 0;
  const calls = new Map(), loaded = new Map(), loading = new Map(), pins = new Map(), cache = new Map();   // loaded: pair -> last used
  const pending = new Map();   // models key -> { models, items: [{ text, res }] , t }

  const folder = (pair) => path.join(dir, pair);
  const verOf = (pair) => { try { return fs.readFileSync(path.join(folder(pair), "version"), "utf8").trim(); } catch (e) { return ""; } };
  const parts = (m) => Object.entries(m.files);
  const has = (pair) => {
    const m = MODELS[pair]; if (!m || verOf(pair) !== m.v) return false;
    return parts(m).every(([part, f]) => { try { return fs.statSync(path.join(folder(pair), fileOf(part, f))).size === f.size; } catch (e) { return false; } });
  };
  const sizeOf = (pair) => (MODELS[pair] ? parts(MODELS[pair]).reduce((n, [, f]) => n + f.size, 0) : 0);

  // (v0.17) the old list's folders ("deen"): their files don't fit the new list, so they go, and the languages they
  // were are marked, so the panel offers them as an update rather than as new
  try {
    for (const d of fs.readdirSync(dir)) {
      if (!/^[a-z]{4}$/.test(d)) continue;
      const pair = pairName(d.slice(0, 2), d.slice(2));
      fs.rmSync(path.join(dir, d), { recursive: true, force: true });
      if (MODELS[pair] && !fs.existsSync(folder(pair))) { fs.mkdirSync(folder(pair), { recursive: true }); fs.writeFileSync(path.join(folder(pair), "version"), "old"); }
    }
  } catch (e) { /* no folder yet */ }

  // what the panel shows: each language, both ways, got or not (old: an earlier version is here, so it's an update)
  function langs() {
    return LANG.CODES.filter((l) => l !== "en").map((l) => {
      const side = (pair) => { const got = has(pair); return { pair, can: !!MODELS[pair], got, size: sizeOf(pair), ...(!got && verOf(pair) ? { old: true } : {}), ...(busy.has(pair) ? { busy: true, done: busy.get(pair).got } : {}) }; };
      return { code: l, name: LANG.full(l), into: side(pairName(l, "en")), out: side(pairName("en", l)) };
    });
  }
  // the models a translation needs, through English
  function route(from, to) {
    if (!from || !to || from === to) return null;
    if (MODELS[pairName(from, to)]) return [pairName(from, to)];
    if (from !== "en" && to !== "en" && MODELS[pairName(from, "en")] && MODELS[pairName("en", to)]) return [pairName(from, "en"), pairName("en", to)];
    return null;
  }
  const canDo = (from, to) => { const r = route(from, to); return !!r && r.every(has); };

  // ── getting a language (only when asked) ──
  async function get(pair) {
    const m = MODELS[pair];
    if (!m) return { ok: false, why: "the translator doesn't have that language" };
    if (busy.has(pair)) return { ok: true, busy: true };
    if (has(pair)) return { ok: true, got: true };
    const ctl = new AbortController(), st = { got: 0, size: sizeOf(pair), abort: () => ctl.abort() };
    busy.set(pair, st);
    emit({ tr: { pair, busy: true, done: 0, size: st.size } });
    (async () => {
      // (another version's files: gone first, so none of them is taken for one of these)
      const was = verOf(pair);
      if (was && was !== m.v) { if (loaded.has(pair)) await unload(pair); fs.rmSync(folder(pair), { recursive: true, force: true }); }
      fs.mkdirSync(folder(pair), { recursive: true });
      for (const [part, f] of parts(m)) {
        const dest = path.join(folder(pair), fileOf(part, f)), tmp = dest + ".part";
        try { if (verOf(pair) === m.v && fs.statSync(dest).size === f.size) { st.got += f.size; continue; } } catch (e) { /* not yet */ }
        const r = await fetchImpl(BASE + f.path, { signal: ctl.signal, credentials: "omit", redirect: "follow" });
        if (!r || !r.ok || !r.body) throw new Error("the download didn't start (" + (r ? r.status : "no answer") + ")");
        const hash = crypto.createHash("sha256"), out = fs.openSync(tmp, "w");
        let n = 0, last = 0;
        try {
          for await (const chunk of r.body) {
            const b = Buffer.from(chunk);
            n += b.length;
            if (n > f.size) throw new Error("it was bigger than it should be");
            hash.update(b); fs.writeSync(out, b);
            st.got += b.length;
            if (Date.now() - last > 250) { last = Date.now(); emit({ tr: { pair, busy: true, done: st.got, size: st.size } }); }
          }
        } finally { fs.closeSync(out); }
        if (n !== f.size || hash.digest("hex") !== f.sha256) { try { fs.rmSync(tmp, { force: true }); } catch (e) { /* fine */ } throw new Error("it didn't match its fingerprint, so it wasn't kept"); }
        fs.renameSync(tmp, dest);
      }
      fs.writeFileSync(path.join(folder(pair), "version"), m.v);
    })().then(() => {
      busy.delete(pair);
      log("translate", "got " + pair + " (" + Math.round(st.size / 1048576) + " MB)");
      emit({ tr: { pair, got: true } });
    }, (e) => {
      busy.delete(pair);
      const why = ctl.signal.aborted ? "stopped" : String(e && e.message || e);
      log("translate", pair + " wasn't got: " + why);
      emit({ tr: { pair, failed: why } });
    });
    return { ok: true, busy: true };
  }
  function cancel(pair) { const b = busy.get(pair); if (b) b.abort(); return { ok: true }; }
  async function drop(pair) {
    if (!MODELS[pair]) return { ok: false, why: "no such language" };
    cancel(pair);
    if (loaded.has(pair)) await unload(pair);
    for (const k of [...cache.keys()]) if (k.includes("|" + pair)) cache.delete(k);
    try { fs.rmSync(folder(pair), { recursive: true, force: true }); } catch (e) { return { ok: false, why: "couldn't remove it: " + e.message }; }
    emit({ tr: { pair, dropped: true } });
    return { ok: true };
  }
  const fromTo = (pair) => { const [from, to] = pair.split("_"); return [{ from, to }]; };

  // ── the engine ──
  function call(name, ...args) {
    return new Promise((res, rej) => {
      if (!worker) return rej(new Error("the translator isn't running"));
      const id = ++seq;
      calls.set(id, { res, rej });
      worker.postMessage({ id, name, args });
    });
  }
  function start() {
    if (ready) return ready;
    const w = worker = new Worker(workerFile || path.join(__dirname, "..", "translate", "start.js"));
    w.unref?.();
    w.on("message", (m) => { const c = calls.get(m && m.id); if (!c) return; calls.delete(m.id); if (m.error) c.rej(new Error(m.error.message || "the translator failed")); else c.res(m.result); });
    // (an engine that stopped: what it was asked fails, and the next line starts a fresh one)
    const gone = (why) => { if (worker !== w) return; for (const c of calls.values()) c.rej(new Error(why)); calls.clear(); worker = null; ready = null; loaded.clear(); };
    w.on("error", (e) => { log("translate", "the translator stopped: " + (e && e.message)); gone("the translator stopped"); });
    w.on("exit", () => gone("the translator stopped"));
    ready = call("initialize", { cacheSize: 0 }).catch((e) => { stopEngine(); throw e; });
    return ready;
  }
  function stopEngine() {
    const w = worker; worker = null; ready = null; loaded.clear();
    for (const c of calls.values()) c.rej(new Error("the translator stopped")); calls.clear();
    if (w) w.terminate().catch(() => {});
  }
  function poke() { clearTimeout(idleT); idleT = setTimeout(stopEngine, idleMs); idleT.unref?.(); }
  async function unload(pair) {
    loaded.delete(pair);
    if (worker) await call("freeTranslationModel", ...fromTo(pair)).catch(() => {});
  }
  // a language into the engine: at most maxLoaded at once, so the one used longest ago (and not being used) lets go
  function load(pair) {
    if (loaded.has(pair)) { loaded.set(pair, ++used); return Promise.resolve(); }
    if (loading.has(pair)) return loading.get(pair);
    const p = (async () => {
      // (the others loading count; this one is in `loading` too once the first wait's over)
      while (loaded.size + [...loading.keys()].filter((q) => q !== pair).length > maxLoaded - 1) {
        const old = [...loaded].filter(([q]) => !pins.has(q)).sort((a, b) => a[1] - b[1])[0];
        if (!old) break;
        await unload(old[0]);
      }
      const m = MODELS[pair], f = (part) => { const b = fs.readFileSync(path.join(folder(pair), fileOf(part, m.files[part]))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
      const vocabs = m.files.vocab ? [f("vocab")] : [f("srcvocab"), f("trgvocab")];
      await call("loadTranslationModel", ...fromTo(pair), { model: f("model"), shortlist: f("lex"), vocabs, ...(m.config ? { config: m.config } : {}) });
      loaded.set(pair, ++used);
    })().finally(() => loading.delete(pair));
    loading.set(pair, p);
    return p;
  }
  const pin = (r, n) => { for (const p of r) { const k = (pins.get(p) || 0) + n; if (k > 0) pins.set(p, k); else pins.delete(p); } };

  // a line in another language, in yours: { ok, text } (lines asked for together go to the engine together)
  async function translate(text, from, to) {
    text = String(text || "").slice(0, MAX_TEXT).trim();
    if (!text) return { ok: false, why: "nothing to translate" };
    if (!from) { const d = detect(text); if (!d.sure) return { ok: false, why: "couldn't tell its language" }; from = d.lang; }
    if (from === to) return { ok: true, text, from, same: true };
    const r = route(from, to);
    if (!r) return { ok: false, why: "the translator can't do " + LANG.name(from) + " into " + LANG.name(to), from };
    const missing = r.filter((p) => !has(p));
    if (missing.length) return { ok: false, why: "needs a language that isn't on this computer yet", from, missing };
    const key = text + "|" + r.join("|");
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return { ok: true, text: v, from }; }
    poke();
    pin(r, 1);
    try {
      await start();
      for (const p of r) await load(p);
      const out = await new Promise((res) => {
        const k = r.join("|");
        let b = pending.get(k);
        if (!b) { b = { models: r.map((p) => fromTo(p)[0]), items: [] }; pending.set(k, b); setTimeout(() => flushBatch(k), BATCH_MS); }
        b.items.push({ text, res });
      });
      if (!out.ok) return { ...out, from };
      cache.set(key, out.text); if (cache.size > CACHE) cache.delete(cache.keys().next().value);
      return { ok: true, text: out.text, from };
    } catch (e) {
      return { ok: false, why: String(e && e.message || e), from };
    } finally { pin(r, -1); poke(); }
  }
  async function flushBatch(k) {
    const b = pending.get(k); pending.delete(k);
    if (!b) return;
    try {
      const got = await call("translate", { models: b.models, texts: b.items.map((x) => ({ text: x.text, html: false })) });
      b.items.forEach((x, i) => x.res({ ok: true, text: String((got[i] && got[i].target && got[i].target.text) || "") }));
    } catch (e) { for (const x of b.items) x.res({ ok: false, why: String(e && e.message || e) }); }
  }

  function stop() { for (const b of busy.values()) b.abort(); stopEngine(); clearTimeout(idleT); }
  // (the smoke test) the engine starts where the client is, and answers
  async function check() { const t0 = Date.now(); await start(); const none = await call("hasTranslationModel", { from: "de", to: "en" }); poke(); return { ms: Date.now() - t0, answered: none === false }; }
  return { langs, get, cancel, drop, translate, detect, canDo, route, has, stop, check, running: () => !!worker, loadedNow: () => [...loaded.keys()] };
}

module.exports = { createTranslate, LIST, PAIR };
