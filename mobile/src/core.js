// The phone app's home screen, minus the screen: accounts, the add-ons and their kept copies, the game's version, and
// what one account's game gets when it opens (the desktop's accounts.js + addons.js, for a phone). No phone in here:
// everything it needs comes in through `dep`, so the same file runs in the app and in the tests (test/mobile.test.mjs).
//   dep.files      { read(path) -> text | null, write(path, text), del(path) }   (the app's own private folder)
//   dep.fetchText  (url) -> text (throws on a bad answer)
//   dep.fetchText  (url) -> the page's text; throws when it isn't there
//   dep.randomHex  (bytes) -> hex text
//   dep.US, dep.SRC, dep.hosts   the desktop's own userscript.js, addsource.js, hosts.js
//   dep.catalog    the desktop's catalog.json
//   dep.clientVersion, dep.now
//   dep.T          (v0.18) i18n.js's T, for what it says when something won't do (English without it, as in the tests)
"use strict";
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make;
  else root.BCCCore = make;
})(typeof self !== "undefined" ? self : this, function createCore(dep) {
  const { files, US, SRC, hosts } = dep;
  const T = dep.T || ((s, ...a) => String(s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m)));
  const catalog = dep.catalog || { addons: [] };
  const known = new Map((catalog.addons || []).map((c) => [c.id, c]));
  const now = dep.now || (() => Date.now());
  const MAX = 5 * 1024 * 1024;
  const VER_MS = 6 * 3600 * 1000;   // the game's version, asked again every 6 hours (or when it fails to load)
  // the game's own pages, to tell whether a userscript's @match takes the game at all
  const GAME_PAGES = ["https://www.bondageprojects.elementfx.com/R135/BondageClub/", "https://www.bondage-europe.com/R135/BondageClub/", "https://www.bondage-asia.com/club/R135/BondageClub/"];

  const ACCT_ID = /^a[0-9a-f]{8,32}$/;
  const ADDON_ID = /^[a-z0-9-]{1,60}$/;
  const slug = (s) => String(s || "addon").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "addon";
  const txt = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
  const nameFromUrl = (u) => { try { return decodeURIComponent(String(u).split("/").pop().split("?")[0]).replace(/\.(user\.)?m?js$/i, "") || "Add-on"; } catch (e) { return "Add-on"; } };
  // (a short fingerprint of a script, to spot the same one pasted twice: not for security)
  function hash(s) { let h1 = 0x811c9dc5, h2 = 0x1b873593; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); } return ((h1 >>> 0).toString(16) + (h2 >>> 0).toString(16)).padStart(16, "0"); }

  // "1.10.2" > "1.9.9"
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

  // (the game is twice as wide as it's tall: sideways by default; v0.18 uiLang: the app's own words, "" = the phone's language)
  // (v0.22, Laynie's phone list, Jan 1: orient "turn" = sideways the whole game, upright a handheld (the room on top, the
  // chat under it, a row of buttons); "sideways" and "upright" stay put. pipChat: the last lines of the room along the
  // small window. alerts: what the phone says out loud ("me": whispers, beeps, private messages and your name; "name":
  // only your name, for when you're busy; "room": every line too; "off"). quick: quick replies, on the chat and on an
  // alert's Reply. away: while the app's in the background, the game's away bubble, and the note whispers and beeps get)
  const QUICK = ["brb", "On my phone, slow to answer", "*waves*", "♥"];
  const SETTINGS = { site: "elementfx", ver: "", verAt: 0, verSite: "", full: true, keepOn: true, landscape: true, pipAuto: true, bgFps: 10, uiLang: "",
    orient: "turn", pipChat: true, alerts: "me", quick: QUICK.slice(), awayBubble: true, awayNote: "", awayReply: false };
  const ORIENTS = ["turn", "sideways", "upright"], ALERTS = ["me", "name", "room", "off"];
  const quickList = (l) => (Array.isArray(l) ? l : []).map((x) => txt(String(x || "").replace(/\s+/g, " ").trim(), 120)).filter(Boolean).slice(0, 8);
  let state = { v: 1, accounts: [], settings: { ...SETTINGS } };
  let list = [];

  async function readJson(p, d) { const t = await files.read(p); if (t == null) return d; try { return JSON.parse(t); } catch (e) { return d; } }
  const saveState = () => files.write("state.json", JSON.stringify(state));
  const saveList = () => files.write("addons.json", JSON.stringify(list));
  const codePath = (id) => "addons/" + id + ".user.js";

  // ── accounts ────────────────────────────────────────────────────
  function fixAcct(a) {
    return {
      id: a.id, label: txt(a.label, 40) || "Game", site: hosts.SITES[a.site] ? a.site : "", loginName: txt(a.loginName, 40),
      autoLogin: !!a.autoLogin, autoRelog: a.autoRelog !== false, rejoin: a.rejoin !== false,
      keepAlive: !!a.keepAlive, fullSpeed: !!a.fullSpeed,
      addons: Array.isArray(a.addons) ? a.addons.filter((x) => ADDON_ID.test(x)) : [], created: Number(a.created) || 0,
    };
  }
  const acct = (id) => state.accounts.find((a) => a.id === id) || null;

  const accounts = {
    list: () => state.accounts.map((a) => ({ ...a, addons: a.addons.slice() })),
    get: (id) => { const a = acct(id); return a ? { ...a, addons: a.addons.slice() } : null; },
    async add(fields) {
      if (state.accounts.length >= 20) throw new Error(T("that's 20 accounts already"));
      const a = fixAcct({ ...(fields || {}), id: "a" + dep.randomHex(8), created: now() });
      if (!a.label || a.label === "Game") a.label = a.loginName || "Game " + (state.accounts.length + 1);
      state.accounts.push(a); await saveState();
      return { ...a };
    },
    async update(id, fields) {
      const a = acct(id); if (!a) throw new Error(T("no such account"));
      const f = fields || {};
      if (typeof f.label === "string") a.label = txt(f.label, 40) || a.label;
      if (typeof f.loginName === "string") a.loginName = txt(f.loginName, 40);
      if (typeof f.site === "string") a.site = hosts.SITES[f.site] ? f.site : "";
      for (const k of ["autoLogin", "autoRelog", "rejoin", "keepAlive", "fullSpeed"]) if (typeof f[k] === "boolean") a[k] = f[k];
      if (Array.isArray(f.addons)) a.addons = f.addons.filter((x) => ADDON_ID.test(x) && list.some((l) => l.id === x)).slice(0, 60);
      await saveState();
      return { ...a, addons: a.addons.slice() };
    },
    async remove(id) {
      const n = state.accounts.length;
      state.accounts = state.accounts.filter((a) => a.id !== id);
      if (state.accounts.length === n) return false;
      await saveState(); return true;
    },
    async move(id, by) {
      const i = state.accounts.findIndex((a) => a.id === id), j = i + by;
      if (i < 0 || j < 0 || j >= state.accounts.length) return false;
      const [a] = state.accounts.splice(i, 1); state.accounts.splice(j, 0, a);
      await saveState(); return true;
    },
  };

  // ── settings ────────────────────────────────────────────────────
  const settings = {
    get: () => ({ ...state.settings }),
    async set(f) {
      const s = state.settings, x = f || {};
      if (typeof x.site === "string" && hosts.SITES[x.site]) s.site = x.site;
      for (const k of ["full", "keepOn", "landscape", "pipAuto", "pipChat", "awayBubble", "awayReply"]) if (typeof x[k] === "boolean") s[k] = x[k];
      if (ORIENTS.includes(x.orient)) s.orient = x.orient;
      if (ALERTS.includes(x.alerts)) s.alerts = x.alerts;
      if (Array.isArray(x.quick)) s.quick = quickList(x.quick);
      if (typeof x.awayNote === "string") s.awayNote = txt(x.awayNote.replace(/\s+/g, " ").trim(), 200);
      if (typeof x.bgFps === "number") s.bgFps = Math.max(1, Math.min(60, Math.round(x.bgFps)));
      if (typeof x.uiLang === "string" && /^([a-z]{2}(-[A-Za-z]{2,4})?)?$/.test(x.uiLang)) s.uiLang = x.uiLang;
      await saveState();
      return { ...s };
    },
  };

  // ── the game's version: the newest the site has, asked now and then ─────────
  async function gameVersion(site, force) {
    const s = state.settings;
    if (!force && s.ver && s.verSite === site && now() - s.verAt < VER_MS) return s.ver;
    // (only a page that's really the game counts; the phone's network can be slow to wake: one more try)
    const ask = () => hosts.findNewestVersion(async (u) => { try { return { ok: hosts.looksLikeGame(await dep.fetchText(u)) }; } catch (e) { return { ok: false }; } }, site, s.ver || "R135");
    let v = await ask();
    if (!v) { await new Promise((r) => setTimeout(r, dep.retryMs == null ? 2000 : dep.retryMs)); v = await ask(); }
    if (v) { s.ver = v; s.verAt = now(); s.verSite = site; await saveState(); return v; }
    if (s.ver) return s.ver;   // (the site didn't answer: the last one we knew)
    throw new Error(T("couldn't reach the game's site to find its version. Check the phone's internet."));
  }

  // ── add-ons ─────────────────────────────────────────────────────
  // a list add-on as the list has it now (its address and such can change after it was put in)
  const current = (a) => {
    const c = a && a.source === "catalog" ? known.get(a.id) : null;
    if (!c) return a;
    return { ...a, name: c.name, url: c.kind === "script" ? c.url : a.url, home: c.home || a.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly, integrity: c.integrity || "", gone: c.gone || "" };
  };
  const get = (id) => list.find((a) => a.id === id) || null;
  const plainUrl = (u) => String(u || "").split(/[?#]/)[0];
  // a list add-on, as it's in: by its list name, or put in by the same address
  const sameAs = (c) => get(c.id) || (c.url ? list.find((a) => a.url && plainUrl(a.url) === plainUrl(c.url)) || null : null);
  function uniqueId(base) { let id = slug(base), n = 2; while (get(id) || known.has(id)) id = slug(base).slice(0, 36) + "-" + n++; return id; }

  async function keepCode(a, code) { await files.write(codePath(a.id), code); a.hash = hash(code); }
  function fromMeta(a, meta) {
    a.version = meta.version || a.version || "";
    a.description = meta.description || a.description || "";
    a.runAt = meta.runAt || "document-idle";
    a.grants = meta.grant || [];
    a.updateURL = meta.updateURL || meta.downloadURL || a.url || "";
    a.namespace = meta.namespace || "";
  }

  async function addFromUrl(u, code, meta, mod) {
    const dup = list.find((a) => a.url === u); if (dup) return { ...dup };
    const name = meta && meta.name || nameFromUrl(u);
    const a = { id: uniqueId(name), name, kind: meta ? "userscript" : "script", source: "url", url: u, added: now() };
    if (meta) { fromMeta(a, meta); await keepCode(a, code); a.updated = now(); }
    else { a.runAt = "document-idle"; a.fresh = true; a.module = !!mod || US.isModule(code); }
    list.push(a); await saveList();
    return { ...a };
  }
  async function addPasted(code, meta, fileName) {
    const h = hash(code), dup = list.find((a) => a.source === "paste" && a.hash === h); if (dup) return { ...dup };
    const name = meta && meta.name || (fileName ? String(fileName).replace(/\.(user\.)?m?js$/i, "") : "") || "Pasted script";
    const a = { id: uniqueId(name), name, kind: "userscript", source: "paste", added: now() };
    if (meta) fromMeta(a, meta); else { a.runAt = "document-idle"; a.grants = []; a.updateURL = ""; }
    await keepCode(a, code); a.updated = now();
    list.push(a); await saveList();
    return { ...a };
  }

  // a look before it goes in: what was looked at waits here, by its token, for 15 minutes
  const pending = new Map(), PENDING_MS = 15 * 60 * 1000;
  function hold(p) {
    const t = now();
    for (const [k, v] of pending) if (t - v.at > PENDING_MS) pending.delete(k);
    while (pending.size >= 20) pending.delete(pending.keys().next().value);
    const token = dep.randomHex(12);
    pending.set(token, { ...p, at: t });
    return token;
  }
  function preview(p) {
    const meta = US.parseHeader(p.code), look = SRC.lookAt(p.code, meta);
    const bare = (u) => String(u || "").split(/[?#]/)[0];
    const kc = p.from === "url" ? (catalog.addons || []).find((c) => !c.gone && bare(c.url) === bare(p.url)) : null;
    if (kc) p = { ...p, known: kc.id };
    const dup = kc && get(kc.id) ? get(kc.id) : p.from === "url" ? list.find((a) => a.url === p.url) : list.find((a) => a.source === "paste" && a.hash === hash(p.code));
    const name = kc ? kc.name : meta && meta.name || (p.from === "url" ? nameFromUrl(p.url) : p.fileName ? String(p.fileName).replace(/\.(user\.)?m?js$/i, "") : "Pasted script");
    const kind = meta || p.from !== "url" ? "userscript" : "script";
    return {
      token: hold({ ...p, meta }), from: p.from, url: p.url || "", note: p.note || "",
      name, version: meta && meta.version || "", author: meta && meta.author || "", description: meta && meta.description || "",
      header: !!meta, kind, module: kind === "script" && (!!p.module || US.isModule(p.code)),
      connect: meta ? (meta.connect || []).slice(0, 12) : [], require: meta ? (meta.require || []).slice(0, 12) : [],
      updates: !!(meta && (meta.updateURL || meta.downloadURL)) || (p.from === "url" && !!meta),
      forGame: !meta || GAME_PAGES.some((u) => US.appliesTo(meta, u)),
      ...look, dup: dup ? { id: dup.id, name: dup.name } : null,
      known: kc ? { id: kc.id, name: kc.name, locked: !!kc.integrity } : null,
    };
  }

  const addons = {
    newer,
    // (v0.8) one already put in by its link counts as in (her farm add-ons went in by link before the list had them)
    catalog: () => (catalog.addons || []).filter((c) => !c.gone || sameAs(c)).map((c) => ({ ...c, installed: !!sameAs(c) })),
    all: () => list.map((a) => ({ ...current(a) })),
    get: (id) => { const a = get(id); return a ? { ...current(a) } : null; },

    async installKnown(id) {
      const c = known.get(id); if (!c) throw new Error(T("not on the list: {0}", id));
      if (c.gone) throw new Error(c.name + ": " + c.gone);
      if (get(id)) return { ...get(id) };
      { const same = sameAs(c); if (same) return { ...same }; }   // (v0.8) already in by its link: not a second copy
      const a = { id, name: c.name, kind: c.kind, source: "catalog", url: c.url, home: c.home || "", fresh: !!c.fresh, module: !!c.module, fusamId: c.fusamId || "", botOnly: !!c.botOnly, added: now() };
      if (c.kind === "userscript") {
        const code = await dep.fetchText(c.url);
        const meta = US.parseHeader(code); if (!meta) throw new Error(T("that address didn't give a userscript"));
        fromMeta(a, meta); await keepCode(a, code); a.updated = now();
      } else { a.runAt = "document-idle"; }
      list.push(a); await saveList();
      return { ...a };
    },

    // { text } (a link or a bookmarklet) or { code, fileName } (pasted, or a .js file picked on the phone)
    async inspect(input) {
      const i = input || {};
      if (i.code != null) {
        const code = String(i.code);
        if (!code.trim()) throw new Error(T("paste some code first"));
        if (code.length > MAX) throw new Error(T("that's over 5 MB"));
        if (SRC.isHtml(code)) throw new Error(T("that's a web page, not a script"));
        return preview({ from: "paste", code, fileName: i.fileName ? txt(i.fileName, 80) : "" });
      }
      const r = SRC.readInput(i.text);
      if (r.error) throw new Error(r.error);
      const code = await dep.fetchText(r.url);
      if (SRC.isHtml(code)) throw new Error(T("that address gave a web page, not a script. On GitHub or GitLab, open the file and use its Raw button's address."));
      if (code.length > MAX) throw new Error(T("that script is over 5 MB"));
      return preview({ from: "url", url: r.url, code, note: r.note, module: r.module });
    },
    async confirm(token, opts) {
      const p = pending.get(String(token || ""));
      if (!p) throw new Error(T("that look ran out: look at it again"));
      pending.delete(String(token));
      let a = p.known ? await addons.installKnown(p.known) : p.from === "url" ? await addFromUrl(p.url, p.code, p.meta, p.module) : await addPasted(p.code, p.meta, p.fileName);
      const name = opts && typeof opts.name === "string" ? txt(opts.name, 80) : "";
      if (name && name !== a.name) { const raw = get(a.id); if (raw) { raw.name = name; await saveList(); a = { ...raw }; } }
      return a;
    },

    async remove(id) {
      const n = list.length; list = list.filter((a) => a.id !== id);
      if (list.length === n) return false;
      try { await files.del(codePath(id)); } catch (e) { /* fine */ }
      await saveList();
      let touched = false;
      for (const a of state.accounts) { const k = a.addons.length; a.addons = a.addons.filter((x) => x !== id); if (a.addons.length !== k) touched = true; }
      if (touched) await saveState();
      return true;
    },

    async checkUpdates({ only, install = true } = {}) {
      const out = [];
      for (const a of list) {
        if (a.kind !== "userscript" || (only && a.id !== only)) continue;
        const from = a.updateURL || a.url; if (!from) continue;
        try {
          const code = await dep.fetchText(from);
          const meta = US.parseHeader(code);
          if (!meta) { out.push({ id: a.id, name: a.name, error: T("the update address didn't give a userscript") }); continue; }
          a.checked = now();
          if (newer(meta.version, a.version) || (!a.version && hash(code) !== a.hash)) {
            const was = a.version;
            if (install) { fromMeta(a, meta); await keepCode(a, code); a.updated = now(); }
            out.push({ id: a.id, name: a.name, from: was, to: meta.version, installed: install });
          }
        } catch (e) { out.push({ id: a.id, name: a.name, error: String(e && e.message || e) }); }
      }
      await saveList();
      return out;
    },
  };

  // ── what one game page gets ──────────────────────────────────────
  // (FUSAM's picks are read inside the page, by runner.js, from the account's own storage: each entry says its fusamId)
  async function forPage(ids, url) {
    const entries = [], tokens = {}, fetchers = [], skipped = [];
    for (const id of ids || []) {
      const raw = get(id); if (!raw) continue;
      const a = current(raw);
      if (a.gone) { skipped.push({ id, name: a.name, why: a.gone }); continue; }
      if (a.kind === "script") {
        const src = a.url + (a.fresh ? (a.url.includes("?") ? "&" : "?") + "_=" + now() : "");
        entries.push({ id, name: a.name, runAt: a.runAt || "document-idle", fusamId: a.fusamId || "", code: US.scriptTag(a, src) });
        continue;
      }
      const code = await files.read(codePath(id));
      if (code == null) { skipped.push({ id, name: a.name, why: T("no kept copy: remove it and put it in again") }); continue; }
      const meta = US.parseHeader(code);
      if (meta && !US.appliesTo(meta, url)) { skipped.push({ id, name: a.name, why: T("it isn't meant for the game's page") }); continue; }
      const token = dep.randomHex(16);
      tokens[id] = token;
      if ((a.grants || []).some((g) => /^GM[._]xml[hH]ttpRequest$/.test(g))) fetchers.push(id);
      entries.push({ id, name: a.name, runAt: (meta && meta.runAt) || a.runAt || "document-idle", fusamId: a.fusamId || "", code: US.wrap(a, code, dep.clientVersion || "", token) });
    }
    return { entries, tokens, fetchers, skipped };
  }

  async function boot(id, opts) {
    const a = acct(id); if (!a) throw new Error(T("no such account"));
    const safe = !!(opts && opts.safe);
    const site = a.site || state.settings.site;
    const ver = await gameVersion(site, !!(opts && opts.freshVersion));
    const url = hosts.gameUrl(site, ver);
    const page = await forPage(safe ? [] : a.addons, url);
    const s = state.settings;
    return {
      boot: {
        acct: { id: a.id, label: a.label, loginName: a.loginName, autoLogin: a.autoLogin, autoRelog: a.autoRelog, rejoin: a.rejoin, keepAlive: a.keepAlive },
        url, safe, tokens: page.tokens, fetchers: page.fetchers, entries: page.entries,
        conf: { pumpMs: a.fullSpeed ? Math.round(1000 / Math.max(1, Math.min(60, s.bgFps || 10))) : 0 },
        screen: { full: s.full, keepOn: s.keepOn, landscape: s.landscape, pipAuto: s.pipAuto, orient: ORIENTS.includes(s.orient) ? s.orient : "turn", pipChat: s.pipChat !== false },
        // (v0.22) the chat's phone settings, for the game window to pass to its chat page and to act on itself
        phone: { alerts: ALERTS.includes(s.alerts) ? s.alerts : "me", quick: quickList(s.quick), away: { bubble: s.awayBubble !== false, note: s.awayNote || "", reply: !!s.awayReply && !!s.awayNote } },
        uiLang: s.uiLang || "",   // (v0.18) the app's words as picked in Settings, for the chat page's boot ("" = the phone's)
      },
      skipped: page.skipped, ver,
    };
  }

  async function load() {
    const s = await readJson("state.json", null);
    if (s && typeof s === "object") {
      state.accounts = (Array.isArray(s.accounts) ? s.accounts : []).filter((a) => a && ACCT_ID.test(a.id)).map(fixAcct);
      state.settings = Object.assign({ ...SETTINGS }, s.settings && typeof s.settings === "object" ? s.settings : {});
      if (!hosts.SITES[state.settings.site]) state.settings.site = "elementfx";
    }
    const l = await readJson("addons.json", []);
    list = (Array.isArray(l) ? l : []).filter((a) => a && ADDON_ID.test(a.id));
    return api;
  }

  const api = { load, accounts, settings, addons, gameVersion, boot, forPage, newer };
  return api;
});
