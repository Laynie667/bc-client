// The add-ons you've put in: where each comes from, the kept copy of each userscript, update checks, and each add-on's
// own storage, kept apart per account (two accounts running the same add-on don't see each other's settings).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { readJson, writeJson } = require("./store");
const US = require("./userscript");
const SRC = require("./addsource");

const MAX = 5 * 1024 * 1024;   // a script over 5 MB isn't an add-on anybody meant
// the game's own sites, to tell whether a userscript's @match takes the game at all
const GAME_PAGES = ["https://www.bondageprojects.elementfx.com/R135/BondageClub/", "https://www.bondage-europe.com/R135/BondageClub/", "https://www.bondage-asia.com/club/R135/BondageClub/"];
const nameFromUrl = (u) => { try { return decodeURIComponent(String(u).split("/").pop().split("?")[0]).replace(/\.(user\.)?m?js$/i, "") || "Add-on"; } catch (e) { return "Add-on"; } };
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);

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

function createAddons(dir, { fetchText, catalog, onGmFail }) {
  const file = path.join(dir, "addons.json");
  const codeDir = path.join(dir, "addons");
  const gmDir = path.join(dir, "gm");
  // (Dec 25) an hourly copy of each add-on's storage, the last two days kept: gm-backups/<account>/<add-on>/<date-hour>.json.
  // A farm bot's books came back five days old once; with these, the newest copy is never more than an hour away.
  const backupDir = path.join(dir, "gm-backups"), backedUp = new Map();
  const hourStamp = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + "-" + String(d.getHours()).padStart(2, "0");
  function gmBackup(acct, id, values) {
    const key = acct + "/" + id, hour = hourStamp(new Date());
    if (backedUp.get(key) === hour) return;
    backedUp.set(key, hour);
    const folder = path.join(backupDir, acct, id);
    writeJson(path.join(folder, hour + ".json"), values, 5000, (e) => { backedUp.delete(key); if (onGmFail) onGmFail(acct, id, e); });
    try {
      const cut = hourStamp(new Date(Date.now() - 48 * 3600000));
      for (const f of fs.readdirSync(folder)) { const m = /^(\d{4}-\d\d-\d\d-\d\d)\.json$/.exec(f); if (m && m[1] < cut) fs.rmSync(path.join(folder, f), { force: true }); }
    } catch (e) { /* the folder's made with the first copy */ }
  }
  let list = readJson(file, []);
  if (!Array.isArray(list)) list = [];
  const save = () => writeJson(file, list, 50);
  const get = (id) => list.find((a) => a.id === id) || null;
  const plainUrl = (u) => String(u || "").split(/[?#]/)[0];
  // a list add-on, as it's in: by its list name, or put in by the same address
  const sameAs = (c) => get(c.id) || (c.url ? list.find((a) => a.url && plainUrl(a.url) === plainUrl(c.url)) || null : null);
  const known = new Map((catalog.addons || []).map((c) => [c.id, c]));
  const codePath = (id) => path.join(codeDir, id + ".user.js");
  // a list add-on as the list has it now: its address, whether it's a module and its name on FUSAM's list can change
  // after it was put in, and the newer client knows better
  const current = (a) => {
    const c = a && a.source === "catalog" ? known.get(a.id) : null;
    if (!c) return a;
    return { ...a, name: c.name, url: c.kind === "script" ? c.url : a.url, home: c.home || a.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly, integrity: c.integrity || "", gone: c.gone || "" };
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

  // an address's code, once it's in hand (installUrl, or after a look)
  function addFromUrl(u, code, meta, mod) {
    const dup = list.find((a) => a.url === u); if (dup) return { ...dup };
    const name = meta && meta.name || nameFromUrl(u);
    const a = { id: uniqueId(name), name, kind: meta ? "userscript" : "script", source: "url", url: u, added: Date.now() };
    if (meta) { fromMeta(a, meta); keepCode(a, code); a.updated = Date.now(); }
    else { a.runAt = "document-idle"; a.fresh = true; a.module = !!mod || US.isModule(code); }
    list.push(a); save();
    return { ...a };
  }
  // (v0.4) code pasted as text: kept as it is; it updates only if its own header says from where (@updateURL)
  function addPasted(code, meta) {
    const hash = sha1(code), dup = list.find((a) => a.source === "paste" && a.hash === hash); if (dup) return { ...dup };
    const name = meta && meta.name || "Pasted script";
    const a = { id: uniqueId(name), name, kind: "userscript", source: "paste", added: Date.now() };
    if (meta) fromMeta(a, meta); else { a.runAt = "document-idle"; a.grants = []; a.updateURL = ""; }
    keepCode(a, code); a.updated = Date.now();
    list.push(a); save();
    return { ...a };
  }

  // (v0.4) a look before it goes in: what was looked at waits here, by its token, for 15 minutes
  const pending = new Map(), PENDING_MS = 15 * 60 * 1000;
  function hold(p) {
    const now = Date.now();
    for (const [k, v] of pending) if (now - v.at > PENDING_MS) pending.delete(k);
    while (pending.size >= 20) pending.delete(pending.keys().next().value);
    const token = crypto.randomBytes(12).toString("hex");
    pending.set(token, { ...p, at: now });
    return token;
  }
  function preview(p) {
    const meta = US.parseHeader(p.code), look = SRC.lookAt(p.code, meta);
    // one that's on the client's own list (BC+'s bookmarklet, say) goes in the list's way: its fingerprint lock and all
    const bare = (u) => String(u || "").split(/[?#]/)[0];
    const kc = p.from === "url" ? (catalog.addons || []).find((c) => !c.gone && bare(c.url) === bare(p.url)) : null;
    if (kc) p = { ...p, known: kc.id };
    const dup = kc && get(kc.id) ? get(kc.id) : p.from === "url" ? list.find((a) => a.url === p.url) : p.from === "file" ? list.find((a) => a.source === "file" && a.path === p.path)
      : list.find((a) => a.source === "paste" && a.hash === sha1(p.code));
    const name = kc ? kc.name : meta && meta.name || (p.from === "url" ? nameFromUrl(p.url) : p.from === "file" ? path.basename(p.path).replace(/\.(user\.)?m?js$/i, "") : "Pasted script");
    const kind = meta || p.from !== "url" ? "userscript" : "script";
    return {
      token: hold({ ...p, meta }), from: p.from, url: p.url || "", path: p.path || "", note: p.note || "",
      name, version: meta && meta.version || "", author: meta && meta.author || "", description: meta && meta.description || "",
      header: !!meta, kind, module: kind === "script" && (!!p.module || US.isModule(p.code)),
      connect: meta ? (meta.connect || []).slice(0, 12) : [], require: meta ? (meta.require || []).slice(0, 12) : [],
      updates: !!(meta && (meta.updateURL || meta.downloadURL)) || (p.from === "url" && !!meta),
      forGame: !meta || GAME_PAGES.some((u) => US.appliesTo(meta, u)),
      ...look, dup: dup ? { id: dup.id, name: dup.name } : null,
      known: kc ? { id: kc.id, name: kc.name, locked: !!kc.integrity } : null,
    };
  }

  const api = {
    newer,
    // (v0.8) one already put in by its link counts as in (her farm add-ons went in by link before the list had them)
    catalog: () => (catalog.addons || []).filter((c) => !c.gone || sameAs(c)).map((c) => ({ ...c, installed: !!sameAs(c) })),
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
      if (c.gone) throw new Error(c.name + ": " + c.gone);
      if (get(id)) return get(id);
      { const same = sameAs(c); if (same) return { ...same }; }   // (v0.8) already in by its link: not a second copy
      const a = { id, name: c.name, kind: c.kind, source: "catalog", url: c.url, home: c.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly, added: Date.now() };
      if (c.kind === "userscript") {
        const code = await fetchText(c.url);
        const meta = US.parseHeader(code); if (!meta) throw new Error("that address didn't give a userscript");
        fromMeta(a, meta); keepCode(a, code); a.updated = Date.now();
      } else { a.runAt = "document-idle"; }
      list.push(a); save();
      return { ...a };
    },

    // an address (or, since v0.4, a bookmarklet or a GitHub/GitLab page for the file), straight in with no look
    async installUrl(url) {
      const r = SRC.readInput(url); if (r.error) throw new Error(r.error);
      const dup = list.find((a) => a.url === r.url); if (dup) return { ...dup };
      const code = await fetchText(r.url);
      if (SRC.isHtml(code)) throw new Error("that address gave a web page, not a script. On GitHub or GitLab, open the file and use its Raw button's address.");
      return addFromUrl(r.url, code, US.parseHeader(code), r.module);
    },

    // (v0.4) a look first: { text } (a link or a bookmarklet), { file } (a path), or { code } (pasted). Nothing is saved
    // or run; confirm(token) puts it in.
    async inspect(input) {
      const i = input || {};
      if (i.file) {
        const p = String(i.file);
        if (!/\.m?js$/i.test(p)) throw new Error("only .js files");
        const st = fs.statSync(p);
        if (!st.isFile()) throw new Error("that isn't a file");
        if (st.size > MAX) throw new Error("that file is over 5 MB");
        return preview({ from: "file", path: p, code: fs.readFileSync(p, "utf8") });
      }
      if (i.code != null) {
        const code = String(i.code);
        if (!code.trim()) throw new Error("paste some code first");
        if (code.length > MAX) throw new Error("that's over 5 MB");
        if (SRC.isHtml(code)) throw new Error("that's a web page, not a script");
        return preview({ from: "paste", code });
      }
      const r = SRC.readInput(i.text);
      if (r.error) throw new Error(r.error);
      const code = await fetchText(r.url);
      if (SRC.isHtml(code)) throw new Error("that address gave a web page, not a script. On GitHub or GitLab, open the file and use its Raw button's address.");
      if (code.length > MAX) throw new Error("that script is over 5 MB");
      return preview({ from: "url", url: r.url, code, note: r.note, module: r.module });
    },
    async confirm(token, opts) {
      const p = pending.get(String(token || ""));
      if (!p) throw new Error("that look ran out: look at it again");
      pending.delete(String(token));
      let a = p.known ? await api.installKnown(p.known) : p.from === "file" ? api.installFile(p.path) : p.from === "url" ? addFromUrl(p.url, p.code, p.meta, p.module) : addPasted(p.code, p.meta);
      const name = opts && typeof opts.name === "string" ? opts.name.trim().slice(0, 80) : "";
      if (name && name !== a.name) { const raw = get(a.id); if (raw) { raw.name = name; save(); a = { ...raw }; } }
      return a;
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
        if (a.gone) { skipped.push({ id, name: a.name, why: a.gone }); continue; }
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
    gmWrite(acct, id, values) {
      if (!safeId(id)) return;
      writeJson(path.join(gmDir, acct, id + ".json"), values, 1000, (e) => { if (onGmFail) onGmFail(acct, id, e); });
      gmBackup(acct, id, values);
    },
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
