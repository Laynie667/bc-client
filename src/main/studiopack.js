// The farm's studio as a pack (v0.19): the outfit studio, the map studio and the trance editor, for anyone who turns it
// on (Laynie, Dec 30: "could we maybe package my studio's as "add-ons" the launcher could download and update from the
// farmhand repo?", for "Anyone who turns it on"). The farm makes the pack (its tools/studio-pack.mjs → dist/studio/ on
// GitHub): a manifest listing every file with its sha256, and the files. Here:
//   get()    reads the manifest, fetches each file it doesn't already have, checks every one against the manifest
//            (size and sha256; one wrong file and nothing changes), then swaps the new pack in whole
//   check()  is there a newer one?
//   remove() takes the pack away (what you saved in the studio stays, in its own folder)
// The pack lives in <data>/studio-pack/<fingerprint>/ and what the studio saves in <data>/studio-data/. tools.js runs it
// fenced (Node's permission model): it can read only those two folders, write only the second, and start no program.
"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const BASE = "https://raw.githubusercontent.com/Laynie667/BnBfarms/main/dist/studio/";
const MAX_FILES = 400, MAX_FILE = 16 * 1024 * 1024, MAX_ALL = 48 * 1024 * 1024;
const SAFE = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;   // plain names, no .. and no leading /

// what a manifest must look like before anything in it is fetched
function readManifest(text) {
  let m; try { m = JSON.parse(text); } catch (e) { throw new Error("the pack's list isn't readable"); }
  if (!m || typeof m !== "object" || typeof m.files !== "object" || !m.files) throw new Error("the pack's list has no files");
  if (!/^[0-9a-f]{16}$/.test(String(m.hash || ""))) throw new Error("the pack's list has no fingerprint");
  if (typeof m.version !== "string" || !/^[0-9][0-9A-Za-z.+-]{0,30}$/.test(m.version)) throw new Error("the pack's list has no version");
  if (m.run !== "studio/server.mjs") throw new Error("the pack doesn't say to run the studio");
  const names = Object.keys(m.files);
  if (!names.length || names.length > MAX_FILES) throw new Error("the pack has " + names.length + " files");
  let all = 0;
  for (const n of names) {
    const f = m.files[n];
    if (!SAFE.test(n) || n.split("/").some((p) => p === "." || p === "..") || n === "manifest.json") throw new Error("the pack names a file it can't have: " + n.slice(0, 80));
    if (!f || !/^[0-9a-f]{64}$/.test(String(f.sha256 || "")) || !Number.isInteger(f.size) || f.size < 0 || f.size > MAX_FILE) throw new Error("the pack's list is wrong about " + n);
    all += f.size;
  }
  if (all > MAX_ALL) throw new Error("the pack is too big (" + Math.round(all / 1048576) + " MB)");
  if (!names.includes(m.run)) throw new Error("the pack has no studio in it");
  return { name: String(m.name || "B&B Farm studio").slice(0, 60), version: m.version, hash: m.hash, run: m.run, files: m.files, size: all, count: names.length };
}

function createStudioPack({ dir, fetchImpl = globalThis.fetch, now = () => Date.now(), base = BASE }) {
  const packs = path.join(dir, "studio-pack"), data = path.join(dir, "studio-data"), curFile = path.join(packs, "current.json");
  let busy = null, progress = "", last = { checkedAt: 0, newest: "", newestHash: "", error: "" };

  function current() {
    try {
      const c = JSON.parse(fs.readFileSync(curFile, "utf8"));
      if (c && /^[0-9a-f]{16}$/.test(c.hash) && fs.existsSync(path.join(packs, c.hash, "studio", "server.mjs"))) return { ...c, dir: path.join(packs, c.hash) };
    } catch (e) { /* none */ }
    return null;
  }
  async function fetchText(url) {
    const r = await fetchImpl(url, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error("GitHub said " + r.status);
    return r.text();
  }
  async function manifest() {
    const m = readManifest(await fetchText(base + "manifest.json?t=" + Math.floor(now() / 60000)));
    last = { checkedAt: now(), newest: m.version, newestHash: m.hash, error: "" };
    return m;
  }
  const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

  async function check() {
    try { const m = await manifest(); const c = current(); return { ok: true, version: m.version, hash: m.hash, size: m.size, newer: !c || c.hash !== m.hash }; }
    catch (e) { last.error = e.message; last.checkedAt = now(); return { ok: false, why: e.message }; }
  }

  // fetch it all into a folder of its own, check every file, then swap it in
  function get() {
    if (busy) return busy;
    busy = (async () => {
      let m;
      try { m = await manifest(); } catch (e) { last.error = e.message; return { ok: false, why: e.message }; }
      const was = current();
      if (was && was.hash === m.hash) { progress = ""; return { ok: true, version: m.version, same: true }; }
      const into = path.join(packs, m.hash), part = into + ".part";
      await fsp.rm(part, { recursive: true, force: true });
      await fsp.mkdir(part, { recursive: true });
      try {
        const names = Object.keys(m.files).sort();
        let n = 0;
        for (const name of names) {
          const want = m.files[name], dest = path.join(part, ...name.split("/"));
          if (!dest.startsWith(part + path.sep)) throw new Error("the pack names a file outside itself");
          progress = "(" + (++n) + "/" + names.length + ") " + name;
          // a file the pack we have already has, unchanged, is copied rather than fetched again
          let buf = null;
          if (was) { try { const b = await fsp.readFile(path.join(was.dir, ...name.split("/"))); if (b.length === want.size && sha(b) === want.sha256) buf = b; } catch (e) { /* not there */ } }
          if (!buf) {
            const r = await fetchImpl(base + name.split("/").map(encodeURIComponent).join("/"), { cache: "no-store", signal: AbortSignal.timeout(60000) });
            if (!r.ok) throw new Error(name + ": GitHub said " + r.status);
            buf = Buffer.from(await r.arrayBuffer());
            // (GitHub can hand out a file from just before or just after a change for a few minutes: a mismatch means
            // try again in a little while, never run what didn't match)
            if (buf.length !== want.size || sha(buf) !== want.sha256) throw new Error(name + " didn't match the pack's list (GitHub may still be catching up: try again in a few minutes)");
          }
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.writeFile(dest, buf);
        }
        await fsp.writeFile(path.join(part, "manifest.json"), JSON.stringify({ name: m.name, version: m.version, hash: m.hash, run: m.run, files: m.files }, null, 1));
        await fsp.rm(into, { recursive: true, force: true });
        await fsp.rename(part, into);
        const tmp = curFile + ".tmp";
        await fsp.writeFile(tmp, JSON.stringify({ hash: m.hash, version: m.version, name: m.name, at: now(), size: m.size, count: m.count }));
        await fsp.rename(tmp, curFile);
        progress = "";
        return { ok: true, version: m.version, was: was ? was.version : "" };
      } catch (e) {
        await fsp.rm(part, { recursive: true, force: true }).catch(() => {});
        progress = ""; last.error = e.message;
        return { ok: false, why: e.message };
      }
    })().finally(() => { busy = null; });
    return busy;
  }

  // the old packs go once nothing runs from them (keep: the one running now, if it isn't the current one)
  async function tidy(keep) {
    const c = current();
    let names = []; try { names = await fsp.readdir(packs); } catch (e) { return; }
    for (const n of names) {
      if (n === "current.json" || (c && n === c.hash) || (keep && n === path.basename(keep))) continue;
      await fsp.rm(path.join(packs, n), { recursive: true, force: true }).catch(() => {});
    }
  }

  async function remove() {
    await fsp.rm(packs, { recursive: true, force: true });
    return { ok: true };
  }

  return {
    current, check, get, tidy, remove,
    dataDir: () => data,
    info: () => { const c = current(); return { have: !!c, version: c ? c.version : "", hash: c ? c.hash : "", at: c ? c.at : 0, size: c ? c.size : 0, count: c ? c.count : 0,
      busy: !!busy, progress, checkedAt: last.checkedAt, newest: last.newest, newer: !!(c && last.newestHash && last.newestHash !== c.hash), error: last.error, data }; },
  };
}

// The fence is given each folder's real path: on a Mac /var is a shortcut to /private/var, and the fence won't look
// through a shortcut it wasn't given (the studio then can't even open its own first file).
const real = (p) => { try { return fs.realpathSync.native(p); } catch (e) { return p; } };
// how the studio from a pack is run: the client's own Node, fenced to its own folder and its data folder
function fencedArgs(packDir, dataDir, port) {
  packDir = real(packDir); dataDir = real(dataDir);
  return ["--permission", "--allow-fs-read=" + packDir, "--allow-fs-read=" + dataDir, "--allow-fs-write=" + dataDir,
    path.join(packDir, "studio", "server.mjs"), "live", String(port)];
}
// and with only the surroundings it needs (not the client's whole environment)
function fencedEnv(dataDir) {
  const keep = ["SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "PATH", "Path", "LANG", "LC_ALL", "HOME", "USERPROFILE", "SSL_CERT_FILE", "SSL_CERT_DIR"];
  const env = { ELECTRON_RUN_AS_NODE: "1", FARM_STUDIO_DATA: real(dataDir) };
  for (const k of keep) if (process.env[k] != null) env[k] = process.env[k];
  return env;
}

module.exports = { createStudioPack, readManifest, fencedArgs, fencedEnv, BASE };
