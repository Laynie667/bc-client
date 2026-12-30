// (v0.14) The phone's chat page runs the desktop's own chat and server code (src/main/chat.js, servers.js, hub.js,
// door.js, src/net/seal.js: tools/build-mobile.js wraps them into chatnode.js), so a phone and a computer always speak
// the same way. Those files were written for the computer, so this gives them what they ask for, in a web page:
//
//   node:fs      files kept in memory. The small ones that matter (the servers this account joined, its key for private
//                messages, its chat settings) are kept by the app too (BCCShim.fs.persist), and put back at the start.
//   node:path    paths with "/".
//   node:crypto  the page's own random numbers and WebCrypto.
//   node:url     a file's "address" is a picture or film the page can show (a blob: address made from its bytes).
//   Buffer       the bits of Node's Buffer those files use.
//   node:http, node:os, node:dgram   hosting a server: not on a phone (the page never asks; these say so if it does).
//
// It runs in the tests too (test/mobile.mjs), in place of the real Node, so what's tested is what the phone runs.
"use strict";
(function (root) {
  // ── Buffer ──
  const te = new TextEncoder(), td = new TextDecoder();
  class Buffer extends Uint8Array {
    static from(x, a, b) {
      if (typeof x === "string") {
        if (a === "base64") { const bin = atob(x.replace(/[^A-Za-z0-9+/=]/g, "")); const o = Buffer.alloc(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
        if (a === "hex") { const o = Buffer.alloc(x.length >> 1); for (let i = 0; i < o.length; i++) o[i] = parseInt(x.substr(i * 2, 2), 16); return o; }
        if (a === "latin1" || a === "binary") { const o = Buffer.alloc(x.length); for (let i = 0; i < x.length; i++) o[i] = x.charCodeAt(i) & 255; return o; }
        const u = te.encode(x); return new Buffer(u.buffer, u.byteOffset, u.byteLength);
      }
      if (x instanceof ArrayBuffer) return new Buffer(x, a || 0, b === undefined ? x.byteLength - (a || 0) : b);
      if (ArrayBuffer.isView(x)) { const o = Buffer.alloc(x.byteLength); o.set(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)); return o; }
      if (Array.isArray(x)) { const o = Buffer.alloc(x.length); o.set(x); return o; }
      throw new TypeError("Buffer.from: can't make one from that");
    }
    static alloc(n) { return new Buffer(n); }
    static allocUnsafe(n) { return new Buffer(n); }
    static isBuffer(x) { return x instanceof Buffer; }
    static byteLength(s) { return typeof s === "string" ? te.encode(s).length : s.byteLength; }
    static concat(list, total) {
      const n = total === undefined ? list.reduce((a, x) => a + x.length, 0) : total;
      const o = Buffer.alloc(n); let at = 0;
      for (const x of list) { if (at >= n) break; o.set(x.subarray(0, n - at), at); at += Math.min(x.length, n - at); }
      return o;
    }
    toString(enc, s, e) {
      const v = (s !== undefined || e !== undefined) ? this.subarray(s || 0, e === undefined ? this.length : e) : this;
      if (enc === "base64") { let bin = ""; for (let i = 0; i < v.length; i += 0x8000) bin += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000)); return btoa(bin); }
      if (enc === "hex") { let h = ""; for (let i = 0; i < v.length; i++) h += (v[i] < 16 ? "0" : "") + v[i].toString(16); return h; }
      if (enc === "latin1" || enc === "binary") { let bin = ""; for (let i = 0; i < v.length; i += 0x8000) bin += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000)); return bin; }
      return td.decode(v);
    }
    equals(b) { if (!b || b.length !== this.length) return false; for (let i = 0; i < this.length; i++) if (this[i] !== b[i]) return false; return true; }
    copy(t, ts = 0, ss = 0, se = this.length) { const part = this.subarray(ss, se); t.set(part.subarray(0, Math.max(0, t.length - ts)), ts); return Math.min(part.length, t.length - ts); }
    readUInt16BE(i) { return (this[i] << 8) | this[i + 1]; }
    readUInt32BE(i) { return ((this[i] << 24) >>> 0) + ((this[i + 1] << 16) | (this[i + 2] << 8) | this[i + 3]); }
    writeUInt16BE(v, i) { this[i] = (v >>> 8) & 255; this[i + 1] = v & 255; return i + 2; }
    writeUInt32BE(v, i) { this[i] = (v >>> 24) & 255; this[i + 1] = (v >>> 16) & 255; this[i + 2] = (v >>> 8) & 255; this[i + 3] = v & 255; return i + 4; }
  }

  // ── files, in memory ──
  const files = new Map();   // path -> { b: Uint8Array (room to grow), n: length, t: when changed }
  const fds = new Map(); let fdN = 3;
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "");
  const nope = (code, p) => { const e = new Error(code + ": " + p); e.code = code; return e; };
  let saver = null; const dirty = new Set(); let saveT = 0;
  const kept = (p) => typeof persist.test === "function" && persist.test(p);
  const persist = { test: null, save: null };   // set by the page: which files the app keeps, and how to give them to it
  function touched(p) {
    if (!kept(p)) return;
    dirty.add(p);
    if (!saveT) saveT = setTimeout(flushSaves, 800);
  }
  function flushSaves() {
    saveT = 0;
    for (const p of dirty) { const f = files.get(p); try { persist.save && persist.save(p, f ? td.decode(f.b.subarray(0, f.n)) : null); } catch (e) { /* the app's problem */ } }
    dirty.clear();
  }
  function bytesOf(data) { return typeof data === "string" ? te.encode(data) : data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data); }
  function put(p, u8) { const b = new Uint8Array(u8.length); b.set(u8); files.set(p, { b, n: b.length, t: Date.now() }); dropUrl(p); }
  function grow(f, need) { if (f.b.length >= need) return; const nb = new Uint8Array(Math.max(need, f.b.length * 2, 4096)); nb.set(f.b.subarray(0, f.n)); f.b = nb; }
  const fs = {
    existsSync: (p) => { p = norm(p); return files.has(p) || [...files.keys()].some((k) => k.startsWith(p + "/")); },
    mkdirSync() { /* folders are just the start of a path here */ },
    readFileSync(p, enc) {
      const f = files.get(norm(p)); if (!f) throw nope("ENOENT", p);
      const b = Buffer.from(f.b.subarray(0, f.n));
      return enc ? b.toString(typeof enc === "string" ? enc : enc.encoding) : b;
    },
    writeFileSync(p, data) { p = norm(p); put(p, bytesOf(data)); touched(p); },
    appendFileSync(p, data) { p = norm(p); const f = files.get(p); const add = bytesOf(data); if (!f) return fs.writeFileSync(p, data); grow(f, f.n + add.length); f.b.set(add, f.n); f.n += add.length; f.t = Date.now(); dropUrl(p); touched(p); },
    renameSync(a, b) { a = norm(a); b = norm(b); const f = files.get(a); if (!f) throw nope("ENOENT", a); files.delete(a); files.set(b, f); dropUrl(a); dropUrl(b); touched(a); touched(b); },
    copyFileSync(a, b) { const f = files.get(norm(a)); if (!f) throw nope("ENOENT", a); put(norm(b), f.b.subarray(0, f.n)); touched(norm(b)); },
    rmSync(p, o) {
      p = norm(p);
      if (files.delete(p)) { dropUrl(p); touched(p); return; }
      let any = false; for (const k of [...files.keys()]) if (k.startsWith(p + "/")) { files.delete(k); dropUrl(k); touched(k); any = true; }
      if (!any && !(o && o.force)) throw nope("ENOENT", p);
    },
    unlinkSync(p) { fs.rmSync(p); },
    rmdirSync() { /* nothing to do */ },
    statSync(p) {
      p = norm(p); const f = files.get(p);
      if (!f) { if (fs.existsSync(p)) return { size: 0, isFile: () => false, isDirectory: () => true, mtimeMs: Date.now() }; throw nope("ENOENT", p); }
      return { size: f.n, isFile: () => true, isDirectory: () => false, mtimeMs: f.t };
    },
    readdirSync(d) {
      d = norm(d) + "/"; const out = new Set();
      for (const k of files.keys()) if (k.startsWith(d)) out.add(k.slice(d.length).split("/")[0]);
      if (!out.size && !files.has(norm(d))) { let any = false; for (const k of files.keys()) if (k.startsWith(d)) any = true; if (!any) throw nope("ENOENT", d); }
      return [...out];
    },
    openSync(p, flags) {
      p = norm(p);
      if (flags === "w") put(p, new Uint8Array(0));
      else if (!files.has(p)) { if (flags === "r" || flags === "r+") throw nope("ENOENT", p); put(p, new Uint8Array(0)); }
      const fd = fdN++; fds.set(fd, p); return fd;
    },
    closeSync(fd) { const p = fds.get(fd); fds.delete(fd); if (p) touched(p); },
    writeSync(fd, buf, off = 0, len = buf.length - off, pos = null) {
      const p = fds.get(fd); const f = p && files.get(p); if (!f) throw nope("EBADF", String(fd));
      const at = pos == null ? f.n : pos; grow(f, at + len); f.b.set(buf.subarray(off, off + len), at); f.n = Math.max(f.n, at + len); f.t = Date.now(); dropUrl(p);
      return len;
    },
    readSync(fd, buf, off, len, pos) {
      const p = fds.get(fd); const f = p && files.get(p); if (!f) throw nope("EBADF", String(fd));
      const n = Math.max(0, Math.min(len, f.n - pos)); buf.set(f.b.subarray(pos, pos + n), off); return n;
    },
  };

  // ── a file's address: a blob: one the page can show (made when asked, dropped when the file changes) ──
  const urls = new Map();
  const MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", weba: "audio/webm" };
  function dropUrl(p) { const u = urls.get(p); if (u) { urls.delete(p); try { URL.revokeObjectURL(u); } catch (e) { /* fine */ } } }
  function urlFor(p) {
    p = norm(p);
    if (urls.has(p)) return urls.get(p);
    const f = files.get(p); if (!f) return "about:blank";
    const ext = (/\.([a-z0-9]+)$/i.exec(p) || [])[1] || "";
    let u = "about:blank";
    try { u = URL.createObjectURL(new Blob([f.b.subarray(0, f.n)], { type: MIME[ext.toLowerCase()] || "application/octet-stream" })); } catch (e) { /* no blobs here */ }
    urls.set(p, u);
    return u;
  }

  // ── the rest ──
  const path = {
    sep: "/",
    join: (...a) => norm(a.filter((x) => x !== "" && x != null).join("/")),
    dirname: (p) => { p = norm(p); const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i) : i === 0 ? "/" : "."; },
    basename: (p, ext) => { let b = norm(p).split("/").pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
    resolve: (...a) => norm(a.join("/")),
    isAbsolute: (p) => String(p).startsWith("/"),
  };
  const crypto = {
    randomBytes(n) { const o = Buffer.alloc(n); for (let i = 0; i < n; i += 65536) globalThis.crypto.getRandomValues(o.subarray(i, Math.min(n, i + 65536))); return o; },
    webcrypto: globalThis.crypto,
    createHash() { throw new Error("hosting a server isn't on phones"); },
  };
  const url = { pathToFileURL: (p) => ({ href: urlFor(p) }), fileURLToPath: (u) => String(u) };
  const notHere = (what) => () => { throw new Error(what + " isn't on phones"); };
  const http = { createServer: notHere("hosting a server"), request: notHere("asking a router"), get: notHere("asking a router") };
  const dgram = { createSocket: notHere("asking a router") };
  const os = { networkInterfaces: () => ({}), tmpdir: () => "/tmp" };
  const mods = { "node:fs": fs, fs, "node:path": path, path, "node:crypto": crypto, crypto, "node:url": url, url, "node:http": http, "node:dgram": dgram, "node:os": os };

  root.BCCShim = { Buffer, fs, path, crypto, url, mods, files, persist, flushSaves, urlFor, load(p, text) { put(norm(p), te.encode(String(text))); } };
})(typeof self !== "undefined" ? self : globalThis);
