// The drawn body's fits, shared by every account. The Farmhand Companion fits each worn piece to a body once and keeps
// the picture (studio/web/fit-store.js in the farm). In a plain browser each account keeps its own copy in its own
// storage, so three accounts in one room fit the very same characters three times. In the client they keep them here,
// once, on this computer, and each account picks up what the others fitted. A fit's name never holds a member number
// or anything about who wears it, only what the picture is made from.
//
// Kept per stamp (the drawing code's fingerprint and the game's version, as the Companion makes it): a new stamp starts
// fresh and the old ones go. Room on disk is capped (the ones used longest ago go first), and a fit not used in 21 days
// goes too. Only pictures go in (PNG, checked), up to 8 MB each.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const num = (v) => (Number.isFinite(+v) ? +v : 0);

function createFitStore(dir, { maxMB = 600, days = 21, stamps = 2 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const books = new Map();   // stamp -> { dir, file, recs: Map(h -> rec), dirty, bytes }
  const folderOf = (stamp) => crypto.createHash("sha1").update(String(stamp)).digest("hex").slice(0, 16);
  const okStamp = (s) => typeof s === "string" && s.length > 0 && s.length <= 200;
  const okH = (h) => typeof h === "string" && /^[a-z0-9]{1,16}$/.test(h);

  function book(stamp) {
    let b = books.get(stamp);
    if (b) return b;
    const d = path.join(dir, folderOf(stamp));
    fs.mkdirSync(d, { recursive: true });
    b = { dir: d, file: path.join(d, "index.json"), recs: new Map(), dirty: false, bytes: 0, stamp };
    try {
      const j = JSON.parse(fs.readFileSync(b.file, "utf8"));
      if (j && j.stamp === stamp && Array.isArray(j.recs)) for (const r of j.recs) if (r && okH(r.h) && typeof r.k === "string") { b.recs.set(r.h, r); b.bytes += r.bytes || 0; }
    } catch (e) { /* new */ }
    try { fs.writeFileSync(path.join(d, "stamp.txt"), stamp); } catch (e) { /* fine */ }
    books.set(stamp, b);
    tidy(stamp);
    return b;
  }
  // only the newest few stamps are kept; within one, the stale ones go
  function tidy(current) {
    try {
      const all = fs.readdirSync(dir, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => {
        const p = path.join(dir, x.name); let at = 0; try { at = fs.statSync(path.join(p, "index.json")).mtimeMs; } catch (e) { at = fs.statSync(p).mtimeMs; }
        return { name: x.name, p, at };
      }).sort((a, b) => b.at - a.at);
      const keep = new Set([folderOf(current)]);
      for (const x of all) { if (keep.size >= stamps) break; keep.add(x.name); }
      for (const x of all) if (!keep.has(x.name)) { try { fs.rmSync(x.p, { recursive: true, force: true }); } catch (e) { /* in use: next time */ } for (const [s, b] of books) if (b.dir === x.p) books.delete(s); }
    } catch (e) { /* fine */ }
    const b = books.get(current); if (!b) return;
    const cut = Date.now() - days * 86400000;
    for (const [h, r] of b.recs) if (!(r.at > cut)) drop(b, h);
    prune(b);
  }
  function drop(b, h) {
    const r = b.recs.get(h); if (!r) return;
    b.recs.delete(h); b.bytes -= r.bytes || 0; b.dirty = true;
    if (!r.f) try { fs.unlinkSync(path.join(b.dir, h + ".png")); } catch (e) { /* gone */ }
  }
  function prune(b) {
    const total = () => [...books.values()].reduce((s, x) => s + x.bytes, 0);
    if (total() <= maxMB * 1e6) return;
    const goal = maxMB * 1e6 * 0.8;
    const recs = [...b.recs.values()].sort((x, y) => x.at - y.at);
    for (const r of recs) { if (total() <= goal) break; drop(b, r.h); }
  }
  // the index is written a little after it changes (and when the client closes)
  let flushT = null;
  function soon() { if (!flushT) flushT = setTimeout(flush, 4000); }
  function flush() {
    flushT = null;
    for (const b of books.values()) {
      if (!b.dirty) continue;
      b.dirty = false;
      const tmp = b.file + ".part";
      try { fs.writeFileSync(tmp, JSON.stringify({ stamp: b.stamp, recs: [...b.recs.values()] })); fs.renameSync(tmp, b.file); } catch (e) { b.dirty = true; }
    }
  }

  return {
    // what's kept for this stamp, newest first (names and sizes, no pictures)
    list(stamp, since = 0) {
      if (!okStamp(stamp)) return [];
      const b = book(stamp);
      return [...b.recs.values()].filter((r) => (r.put || r.at) > since).sort((x, y) => y.at - x.at).slice(0, 20000)
        .map((r) => ({ h: r.h, k: r.k, at: r.at, put: r.put || r.at, f: !!r.f, bytes: r.bytes || 0, w: r.w || 0, ht: r.ht || 0 }));
    },
    // one fit: its placing and its picture
    get(stamp, h) {
      if (!okStamp(stamp) || !okH(h)) return null;
      const b = book(stamp), r = b.recs.get(h); if (!r) return null;
      if (r.f) return { ...r };
      try { return { ...r, png: fs.readFileSync(path.join(b.dir, h + ".png")) }; } catch (e) { drop(b, h); soon(); return null; }
    },
    put(stamp, rec, png) {
      if (!okStamp(stamp) || !rec || !okH(rec.h) || typeof rec.k !== "string" || rec.k.length > 4000) return false;
      const b = book(stamp);
      const at = Date.now();
      let r;
      if (rec.f) r = { h: rec.h, k: rec.k, at, put: at, f: true, bytes: 0 };
      else {
        const buf = png && Buffer.from(png.buffer ? Buffer.from(png.buffer, png.byteOffset, png.byteLength) : png);
        if (!buf || buf.length < 16 || buf.length > 8 * 1048576 || !buf.subarray(0, 8).equals(PNG)) return false;
        r = { h: rec.h, k: rec.k, at, put: at, f: false, tx: num(rec.tx), ty: num(rec.ty), mx: rec.mx == null ? undefined : num(rec.mx), my: rec.my == null ? undefined : num(rec.my),
          ww: num(rec.ww), wh: num(rec.wh), w: num(rec.w), ht: num(rec.ht), bytes: buf.length };
        try { fs.writeFileSync(path.join(b.dir, rec.h + ".png"), buf); } catch (e) { return false; }
      }
      if (b.recs.has(r.h)) b.bytes -= b.recs.get(r.h).bytes || 0;
      b.recs.set(r.h, r); b.bytes += r.bytes; b.dirty = true;
      prune(b); soon();
      return true;
    },
    // the ones used again: the last to go
    touch(stamp, hs) {
      if (!okStamp(stamp) || !Array.isArray(hs)) return;
      const b = book(stamp), now = Date.now();
      for (const h of hs.slice(0, 2000)) { const r = b.recs.get(h); if (r) { r.at = now; b.dirty = true; } }
      soon();
    },
    clear(stamp) {
      if (!okStamp(stamp)) return;
      const b = book(stamp);
      for (const h of [...b.recs.keys()]) drop(b, h);
      soon();
    },
    stats() { const out = []; for (const b of books.values()) out.push({ stamp: b.stamp.slice(0, 60), count: b.recs.size, mb: Math.round(b.bytes / 1e5) / 10 }); return out; },
    flush,
  };
}

module.exports = { createFitStore };
