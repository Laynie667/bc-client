// (v0.15) Translating chat, on this computer. Laynie, Dec 27-28: chat lines in other languages shown in hers. Mozilla's
// Bergamot translator (the one Firefox uses; src/translate/engine/, MPL-2.0, unchanged) runs in a worker thread here,
// offline: no chat leaves the computer. Each language is a one-time download (about 20 to 35 MB a direction) from the
// Bergamot project's own list (src/translate/models.json: the addresses, sizes and SHA-256 fingerprints are fixed in
// the client, so nothing from a page can point it anywhere else), fetched only when the player asks for it, and
// checked against its fingerprint before it's kept.
//
// Pairs are "deen" (German into English), "ende" (English into German): every language goes through English, so
// Spanish into German is Spanish → English → German (the engine does both in one go).
//
// Kept in userData/translate/<pair>/. The engine starts on the first line to translate and stops after a quiet while,
// so it only holds memory (about 100 MB, and 30-60 MB a language) while it's in use.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { detect, NAMES, LANGS } = require("../translate/detect.js");
const MODELS = require("../translate/models.json");

const IDLE_MS = 10 * 60000, MAX_TEXT = 1000, CACHE = 600, BATCH_MS = 40;
const fileOf = (part, url) => part + path.extname(new URL(url).pathname);   // model.bin, lex.bin, vocab.spm…
const pairName = (from, to) => from + to;

function createTranslate({ dir, log = () => {}, emit = () => {}, fetchImpl = (u, o) => fetch(u, o), workerFile, idleMs = IDLE_MS, models = MODELS } = {}) {
  const MODELS = models;   // (the tests' own little list; the client always uses the fixed one)
  const busy = new Map();   // pair -> { got, size, abort }
  let worker = null, ready = null, idleT = 0, seq = 0;
  const calls = new Map(), loaded = new Set(), cache = new Map();
  const pending = new Map();   // models key -> { models, items: [{ text, res }] , t }

  const folder = (pair) => path.join(dir, pair);
  const has = (pair) => {
    const m = MODELS[pair]; if (!m) return false;
    return Object.entries(m).every(([part, f]) => part === "config" || (() => { try { return fs.statSync(path.join(folder(pair), fileOf(part, f.url))).size === f.size; } catch (e) { return false; } })());
  };
  const sizeOf = (pair) => Object.entries(MODELS[pair] || {}).reduce((n, [part, f]) => n + (part === "config" ? 0 : f.size), 0);

  // what the panel shows: each language, both ways, got or not
  function langs() {
    return LANGS.filter((l) => l !== "en").map((l) => {
      const side = (pair) => ({ pair, can: !!MODELS[pair], got: has(pair), size: sizeOf(pair), ...(busy.has(pair) ? { busy: true, done: busy.get(pair).got } : {}) });
      return { code: l, name: NAMES[l], into: side(pairName(l, "en")), out: side(pairName("en", l)) };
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
      fs.mkdirSync(folder(pair), { recursive: true });
      for (const [part, f] of Object.entries(m)) {
        if (part === "config") continue;
        const dest = path.join(folder(pair), fileOf(part, f.url)), tmp = dest + ".part";
        try { if (fs.statSync(dest).size === f.size) { st.got += f.size; continue; } } catch (e) { /* not yet */ }
        const r = await fetchImpl(f.url, { signal: ctl.signal, credentials: "omit", redirect: "follow" });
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
    if (loaded.has(pair) && worker) { await call("freeTranslationModel", ...fromTo(pair)).catch(() => {}); loaded.delete(pair); }
    for (const k of [...cache.keys()]) if (k.includes("|" + pair)) cache.delete(k);
    try { fs.rmSync(folder(pair), { recursive: true, force: true }); } catch (e) { return { ok: false, why: "couldn't remove it: " + e.message }; }
    emit({ tr: { pair, dropped: true } });
    return { ok: true };
  }
  const fromTo = (pair) => [{ from: pair.slice(0, 2), to: pair.slice(2) }];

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
  async function load(pair) {
    if (loaded.has(pair)) return;
    const m = MODELS[pair], f = (part) => { const b = fs.readFileSync(path.join(folder(pair), fileOf(part, m[part].url))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
    const vocabs = m.vocab ? [f("vocab")] : [f("srcvocab"), f("trgvocab")];
    await call("loadTranslationModel", ...fromTo(pair), { model: f("model"), shortlist: f("lex"), vocabs, ...(m.config ? { config: m.config } : {}) });
    loaded.add(pair);
  }

  // a line in another language, in yours: { ok, text } (lines asked for together go to the engine together)
  async function translate(text, from, to) {
    text = String(text || "").slice(0, MAX_TEXT).trim();
    if (!text) return { ok: false, why: "nothing to translate" };
    if (!from) { const d = detect(text); if (!d.sure) return { ok: false, why: "couldn't tell its language" }; from = d.lang; }
    if (from === to) return { ok: true, text, from, same: true };
    const r = route(from, to);
    if (!r) return { ok: false, why: "the translator can't do " + (NAMES[from] || from) + " into " + (NAMES[to] || to), from };
    const missing = r.filter((p) => !has(p));
    if (missing.length) return { ok: false, why: "needs a language that isn't on this computer yet", from, missing };
    const key = text + "|" + r.join("|");
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return { ok: true, text: v, from }; }
    poke();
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
    } finally { poke(); }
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
  return { langs, get, cancel, drop, translate, detect, canDo, route, has, stop, check, running: () => !!worker, NAMES };
}

module.exports = { createTranslate, MODELS };
