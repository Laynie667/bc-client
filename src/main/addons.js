// The add-ons you've put in: where each comes from, the kept copy of each userscript, update checks, and each add-on's
// own storage, kept apart per account (two accounts running the same add-on don't see each other's settings).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { readJson, writeJson } = require("./store");
const US = require("./userscript");

// "1.10.2" > "1.9.9"; "0.124.2" etc. Anything that isn't a number part compares as text.
function newer(a, b) {
  const pa = String(a || "").split(/[.\-+]/), pb = String(b || "").split(/[.\-+]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || "0", y = pb[i] || "0";
    const nx = /^\d+$/.test(x) ? Number(x) : NaN, ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!isNaN(nx) && !isNaN(ny)) { if (nx !== ny) return nx > ny; }
    else if (x !== y) return x > y;
  }
  return false;
}

const slug = (s) => String(s || "addon").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "addon";
const safeId = (id) => /^[a-z0-9-]{1,60}$/.test(id);

function createAddons(dir, { fetchText, catalog }) {
  const file = path.join(dir, "addons.json");
  const codeDir = path.join(dir, "addons");
  const gmDir = path.join(dir, "gm");
  let list = readJson(file, []);
  if (!Array.isArray(list)) list = [];
  const save = () => writeJson(file, list, 50);
  const get = (id) => list.find((a) => a.id === id) || null;
  const known = new Map((catalog.addons || []).map((c) => [c.id, c]));
  const codePath = (id) => path.join(codeDir, id + ".user.js");
  // a list add-on as the list has it now: its address, whether it's a module and its name on FUSAM's list can change
  // after it was put in, and the newer client knows better
  const current = (a) => {
    const c = a && a.source === "catalog" ? known.get(a.id) : null;
    if (!c) return a;
    return { ...a, name: c.name, url: c.kind === "script" ? c.url : a.url, home: c.home || a.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly };
  };
  // FUSAM's own list (names and where each loads from), so errors from add-ons FUSAM put in get the right name
  let fusamList = [];

  // (never one of the list's own names, so a list add-on put in later doesn't collide)
  function uniqueId(base) { let id = slug(base), n = 2; while (get(id) || known.has(id)) id = slug(base).slice(0, 36) + "-" + n++; return id; }

  function keepCode(a, code) {
    fs.mkdirSync(codeDir, { recursive: true });
    fs.writeFileSync(codePath(a.id), code);
    a.hash = crypto.createHash("sha1").update(code).digest("hex").slice(0, 12);
  }

  function fromMeta(a, meta) {
    a.version = meta.version || a.version || "";
    a.description = meta.description || a.description || "";
    a.runAt = meta.runAt || "document-idle";
    a.grants = meta.grant || [];
    a.match = meta.match || []; a.include = meta.include || []; a.exclude = meta.exclude || [];
    a.updateURL = meta.updateURL || meta.downloadURL || a.url || "";
    a.namespace = meta.namespace || "";
  }

  // the code to put in the page, for one add-on (null: it isn't for this page, or there's nothing to run)
  function readCode(a) {
    if (a.source === "file") { try { return fs.readFileSync(a.path, "utf8"); } catch (e) { return null; } }
    try { return fs.readFileSync(codePath(a.id), "utf8"); } catch (e) { return null; }
  }

  const api = {
    newer,
    catalog: () => (catalog.addons || []).map((c) => ({ ...c, installed: !!get(c.id) })),
    all: () => list.map((a) => ({ ...current(a) })),
    get: (id) => { const a = get(id); return a ? { ...current(a) } : null; },

    // every add-on the client could name: yours, then the ones on FUSAM's list
    sources: () => list.map(current).concat(fusamList),
    setFusamList(m) {
      fusamList = ((m && m.addons) || []).flatMap((x) => (x.versions || [])
        .filter((v) => v && typeof v.source === "string" && /^https:\/\//.test(v.source))
        .map((v) => ({ id: "", name: String(x.name || x.id || "").slice(0, 80), url: v.source, fusamId: String(x.id || "") }))).slice(0, 600);
    },

    async installKnown(id) {
      const c = known.get(id); if (!c) throw new Error("not on the list: " + id);
      if (get(id)) return get(id);
      const a = { id, name: c.name, kind: c.kind, source: "catalog", url: c.url, home: c.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly, added: Date.now() };
      if (c.kind === "userscript") {
        const code = await fetchText(c.url);
        const meta = US.parseHeader(code); if (!meta) throw new Error("that address didn't give a userscript");
        fromMeta(a, meta); keepCode(a, code); a.updated = Date.now();
      } else { a.runAt = "document-idle"; }
      list.push(a); save();
      return { ...a };
    },

    async installUrl(url) {
      const u = String(url || "").trim();
      if (!/^https:\/\//i.test(u)) throw new Error("only https:// addresses");
      const dup = list.find((a) => a.url === u); if (dup) return { ...dup };
      const code = await fetchText(u);
      const meta = US.parseHeader(code);
      const name = meta && meta.name || decodeURIComponent(u.split("/").pop().split("?")[0]).replace(/\.(user\.)?js$/, "") || "Add-on";
      const a = { id: uniqueId(name), name, kind: meta ? "userscript" : "script", source: "url", url: u, added: Date.now() };
      if (meta) { fromMeta(a, meta); keepCode(a, code); a.updated = Date.now(); }
      else { a.runAt = "document-idle"; a.fresh = true; a.module = US.isModule(code); }
      list.push(a); save();
      return { ...a };
    },

    // a file on this computer: read fresh every time the game opens, so you can edit it and just reload
    installFile(p) {
      const code = fs.readFileSync(p, "utf8");
      const dup = list.find((a) => a.source === "file" && a.path === p); if (dup) return { ...dup };
      const meta = US.parseHeader(code);
      const name = meta && meta.name || path.basename(p).replace(/\.(user\.)?js$/, "");
      const a = { id: uniqueId(name), name, kind: "userscript", source: "file", path: p, added: Date.now() };
      if (meta) fromMeta(a, meta); else a.runAt = "document-idle";
      list.push(a); save();
      return { ...a };
    },

    remove(id) {
      const n = list.length; list = list.filter((a) => a.id !== id);
      if (list.length === n) return false;
      try { fs.rmSync(codePath(id), { force: true }); } catch (e) { /* fine */ }
      save(); return true;
    },

    // userscripts with an address: is there a newer one? (auto: put it in too)
    async checkUpdates({ only, install = true } = {}) {
      const out = [];
      for (const a of list) {
        if (a.kind !== "userscript" || a.source === "file" || (only && a.id !== only)) continue;
        const from = a.updateURL || a.url; if (!from) continue;
        try {
          const code = await fetchText(from);
          const meta = US.parseHeader(code);
          if (!meta) { out.push({ id: a.id, name: a.name, error: "the update address didn't give a userscript" }); continue; }
          a.checked = Date.now();
          if (newer(meta.version, a.version) || (!a.version && code !== readCode(a))) {
            const was = a.version;
            if (install) { fromMeta(a, meta); keepCode(a, code); a.updated = Date.now(); }
            out.push({ id: a.id, name: a.name, from: was, to: meta.version, installed: install });
          }
        } catch (e) { out.push({ id: a.id, name: a.name, error: String(e && e.message || e) }); }
      }
      save();
      return out;
    },

    // what goes into one game page: [{ id, name, runAt, code }] (code already wrapped), and each add-on's key.
    // fusamPicks: what FUSAM loads for this account (its names); when FUSAM is on, those are FUSAM's to load, not ours.
    forPage(ids, url, clientVersion, { fusamPicks = [] } = {}) {
      const entries = [], tokens = {}, skipped = [];
      const viaFusam = new Set((ids || []).includes("fusam") ? fusamPicks : []);
      for (const id of ids || []) {
        const raw = get(id); if (!raw) continue;
        const a = current(raw);
        if (a.fusamId && viaFusam.has(a.fusamId)) { skipped.push({ id, name: a.name, why: "FUSAM loads it (it's switched on there), so the client's own copy stays off", fusam: true }); continue; }
        if (a.kind === "script") {
          const src = a.source === "file" ? null : a.url + (a.fresh ? (a.url.includes("?") ? "&" : "?") + "_=" + Date.now() : "");
          if (src) entries.push({ id, name: a.name, runAt: a.runAt || "document-idle", code: US.scriptTag(a, src) });
          continue;
        }
        const code = readCode(a);
        if (code == null) { skipped.push({ id, name: a.name, why: a.source === "file" ? "the file isn't there any more: " + a.path : "no kept copy" }); continue; }
        const meta = US.parseHeader(code);
        if (meta && !US.appliesTo(meta, url)) { skipped.push({ id, name: a.name, why: "it isn't meant for the game's page" }); continue; }
        if (a.source === "file" && meta) { raw.version = a.version = meta.version || a.version; raw.runAt = a.runAt = meta.runAt || a.runAt; raw.grants = a.grants = meta.grant || []; }
        const token = crypto.randomBytes(16).toString("hex");
        tokens[id] = token;
        entries.push({ id, name: a.name, runAt: (meta && meta.runAt) || a.runAt || "document-idle", code: US.wrap(a, code, clientVersion, token) });
      }
      return { entries, tokens, skipped };
    },

    code(id) { const a = get(id); return a && a.kind === "userscript" ? readCode(a) : null; },
    mayFetch(id) { const a = get(id); return !!a && a.kind === "userscript" && (a.grants || []).some((g) => /^GM[._]xml[hH]ttpRequest$/.test(g)); },
    noteHost(id, host) { const a = get(id); if (!a) return false; a.hosts = a.hosts || []; if (a.hosts.includes(host)) return false; a.hosts.push(host); save(); return true; },

    // each account's own storage for each add-on: { key: JSON text }
    gmLoad(acct, id) { if (!safeId(id)) return {}; return readJson(path.join(gmDir, acct, id + ".json"), {}); },
    gmWrite(acct, id, values) { if (!safeId(id)) return; writeJson(path.join(gmDir, acct, id + ".json"), values, 1000); },
    gmForget(acct) { try { fs.rmSync(path.join(gmDir, acct), { recursive: true, force: true }); } catch (e) { /* fine */ } },
  };
  return api;
}

// FUSAM's "this device" picks, as it keeps them in the page's own storage under "fusam.settings":
// { enabledDistributions: { BCX: "stable", … } }, or the bare map from its first version. Just the names.
function fusamPicks(text) {
  try {
    const s = JSON.parse(String(text || "{}")) || {};
    const d = s && typeof s.enabledDistributions === "object" && s.enabledDistributions ? s.enabledDistributions : s;
    return Object.keys(d && typeof d === "object" ? d : {}).filter((k) => /^[\w.-]{1,40}$/.test(k)).slice(0, 200);
  } catch (e) { return []; }
}

module.exports = { createAddons, newer, fusamPicks };
