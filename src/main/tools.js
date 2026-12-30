// The farm's studio pages as tabs: the outfit studio (/), the map studio (/map) and the trance editor (/trance).
// The client runs the farm's own studio server (studio/server.mjs in the farm folder, the very one "Start the
// studio.bat" runs) as a program of its own, on this computer only (127.0.0.1), with the game's live files. If a
// studio is already answering on that port (started from the .bat), the client simply uses it. The client never
// changes the studio, and only ever stops a studio it started itself (when you say so, or when the client closes).
// (v0.19) THE STUDIO PACK: without the farm's folder on this computer, anyone can turn on the farm's studio as a pack the
// client downloads from the farm's GitHub (studiopack.js). That one runs fenced: it reads only its own folder and its data
// folder, writes only the data folder, and can't start other programs. settings.studioFrom: "" = the farm folder when
// there is one, else the pack; "farm"; "pack".
"use strict";
const PF = require("./platform");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { WebContentsView, Menu, shell, dialog } = require("electron");
const { T } = require("../launcher/i18n.js");
const { fencedArgs, fencedEnv } = require("./studiopack");

const TOOLS = {
  studio: { path: "/", label: T.k("Outfit studio") },
  map: { path: "/map", label: T.k("Map studio") },
  trance: { path: "/trance", label: T.k("Trance editor") },
};

function createTools(ctx) {
  // ctx: { tabs, settings(), save(), onChange(), event(text), home(), pack (studiopack.js) }
  const open = new Map();   // "tool:<name>" -> { id, tool, view, wc, title }
  const studio = { state: "off", ours: false, child: null, out: [], why: "", startedAt: 0, starting: null, from: "", packDir: "", packVersion: "" };

  const port = () => { const p = Number(ctx.settings().studioPort); return p >= 1024 && p <= 65535 ? p : 4780; };
  const base = () => "http://localhost:" + port();
  const sameSite = (u) => { try { const x = new URL(u); return x.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(x.hostname) && Number(x.port) === port(); } catch (e) { return false; } };

  // ── where the farm is ───────────────────────────────────────────
  const isFarm = (dir) => { try { return !!dir && fs.existsSync(path.join(dir, "studio", "server.mjs")); } catch (e) { return false; } };
  function folder() {
    const set = String(ctx.settings().studioFolder || "");
    if (set) return isFarm(set) ? set : "";
    for (const d of [path.join(os.homedir(), "farmhand"), path.join(os.homedir(), "Documents", "farmhand")]) if (isFarm(d)) return d;
    return "";
  }

  // where the studio comes from: the farm's folder, or the pack (v0.19)
  const fromSet = () => { const v = String(ctx.settings().studioFrom || ""); return v === "farm" || v === "pack" ? v : ""; };
  function source() {
    const want = fromSet(), dir = want === "pack" ? "" : folder(), pk = ctx.pack && want !== "farm" ? ctx.pack.current() : null;
    if (dir) return { kind: "farm", dir };
    if (pk) return { kind: "pack", dir: pk.dir, version: pk.version };
    return null;
  }

  // ── the studio server ───────────────────────────────────────────
  async function answering() {
    try {
      const r = await fetch(base() + "/__studio/fits/bcc-probe.json", { signal: AbortSignal.timeout(2500) });
      return r.ok && (await r.text()).trim() === "null";
    } catch (e) { return false; }
  }
  function note(line) { for (const l of String(line).split(/\r?\n/)) if (l.trim()) studio.out.push(l.slice(0, 400)); if (studio.out.length > 300) studio.out.splice(0, studio.out.length - 300); }

  // up, one way or another: its own if one's there already, else the client starts the farm's
  function ensure() {
    if (studio.state === "up") return Promise.resolve({ ok: true });
    if (studio.starting) return studio.starting;
    studio.starting = (async () => {
      if (await answering()) { studio.state = "up"; studio.ours = false; studio.from = ""; studio.why = ""; ctx.onChange(); return { ok: true }; }
      const src = source();
      if (!src) { studio.state = "off"; studio.why = fromSet() === "farm" ? T.k("The farm folder (the one with studio/server.mjs in it) wasn't found: pick it here.") : T.k("Turn on the farm's studio pack here first (or pick the farm folder, if you have it)."); ctx.onChange(); return { ok: false, why: studio.why }; }
      studio.state = "starting"; studio.why = ""; studio.out = []; ctx.onChange();
      let child;
      try {
        if (src.kind === "pack") {
          // the pack, fenced: its own folder and its data folder only, no other programs
          const data = ctx.pack.dataDir(); fs.mkdirSync(data, { recursive: true });
          note("Starting the farm's studio " + src.version + " (fenced to its own folder) on port " + port() + "…");
          child = spawn(process.execPath, fencedArgs(src.dir, data, port()), { cwd: data, env: fencedEnv(data), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        } else {
          note("Starting the studio from " + src.dir + " on port " + port() + "…");
          // (the client's own Node: nothing else needs to be on this computer)
          child = spawn(process.execPath, [path.join(src.dir, "studio", "server.mjs"), "live", String(port())],
            { cwd: src.dir, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        }
      } catch (e) { studio.state = "off"; studio.why = "it couldn't start: " + e.message; ctx.onChange(); return { ok: false, why: studio.why }; }
      studio.child = child; studio.ours = true; studio.startedAt = Date.now();
      studio.from = src.kind; studio.packDir = src.kind === "pack" ? src.dir : ""; studio.packVersion = src.version || "";
      child.stdout.on("data", (b) => note(b.toString("utf8")));
      child.stderr.on("data", (b) => note(b.toString("utf8")));
      child.on("exit", (code) => {
        if (studio.child !== child) return;
        studio.child = null; studio.ours = false;
        const was = studio.state; studio.state = "off";
        if (was !== "stopping") { studio.why = "the studio stopped (" + (code == null ? "ended" : "code " + code) + ")" + (studio.out.length ? ": " + studio.out[studio.out.length - 1] : ""); ctx.event(studio.why[0].toUpperCase() + studio.why.slice(1) + "."); }
        ctx.onChange();
      });
      const t0 = Date.now();
      while (Date.now() - t0 < 90000) {
        if (!studio.child) return { ok: false, why: studio.why || "the studio stopped while starting" };
        if (await answering()) {
          studio.state = "up"; ctx.event(studio.from === "pack" ? "The farm's studio " + studio.packVersion + " is up on port " + port() + "." : "The studio is up on port " + port() + "."); ctx.onChange();
          if (studio.from === "pack") ctx.pack.tidy(studio.packDir).catch(() => {});
          return { ok: true };
        }
        await new Promise((r) => setTimeout(r, 600));
      }
      stop(); studio.why = "the studio didn't answer in 90 seconds"; ctx.onChange();
      return { ok: false, why: studio.why };
    })().finally(() => { studio.starting = null; });
    return studio.starting;
  }
  function stop() {
    if (!studio.ours || !studio.child) return false;
    studio.state = "stopping";
    try { studio.child.kill(); } catch (e) { /* gone */ }
    const c = studio.child;
    setTimeout(() => { if (studio.child === c) { studio.child = null; studio.ours = false; studio.state = "off"; ctx.onChange(); } }, 3000);
    ctx.onChange();
    return true;
  }

  // ── the tabs ────────────────────────────────────────────────────
  async function openTool(tool, { select = true } = {}) {
    const tl = TOOLS[tool]; if (!tl) return { ok: false, why: "no such studio page" };
    const id = "tool:" + tool;
    if (open.has(id)) { ctx.tabs.choose(id); return { ok: true }; }
    const up = await ensure();
    if (!up.ok) return up;
    if (open.has(id)) { ctx.tabs.choose(id); return { ok: true }; }
    const view = new WebContentsView({ webPreferences: { partition: "persist:tools", contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
    view.setBackgroundColor("#17131a");
    const wc = view.webContents;
    const t = { id, tool, view, wc, title: "" };
    open.set(id, t);
    // its own pages stay in the tab; anything else goes to your browser
    wc.setWindowOpenHandler(({ url }) => {
      if (sameSite(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#17131a", icon: ctx.icon } };
      if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
      return { action: "deny" };
    });
    wc.on("will-navigate", (e, url) => { if (!sameSite(url)) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {}); } });
    wc.on("page-title-updated", (_e, title) => { t.title = String(title || "").slice(0, 80); ctx.tabs.titleNow(); ctx.onChange(); });
    wc.on("before-input-event", (e, input) => {
      if (ctx.tabs.key(input)) { e.preventDefault(); return; }
      if (input.type !== "keyDown") return;
      const k = input.key;
      const m = PF.mod(input);   // (Ctrl, or ⌘ on a Mac)
      if (k === "F5" || (m && !input.shift && !input.alt && (k === "r" || k === "R"))) { e.preventDefault(); wc.reload(); }
      else if (PF.devtools(input)) { e.preventDefault(); wc.toggleDevTools(); }
      else if (m && (k === "=" || k === "+")) { e.preventDefault(); wc.setZoomLevel(Math.min(4, wc.getZoomLevel() + 0.5)); }
      else if (m && k === "-") { e.preventDefault(); wc.setZoomLevel(Math.max(-4, wc.getZoomLevel() - 0.5)); }
      else if (m && k === "0") { e.preventDefault(); wc.setZoomLevel(0); }
    });
    wc.on("render-process-gone", (_e, d) => { if (d.reason !== "clean-exit" && !wc.isDestroyed()) { ctx.event(tl.label + " crashed (" + d.reason + "); reloading it."); setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 800); } });
    wc.on("destroyed", () => { if (open.get(id) === t) { open.delete(id); ctx.tabs.remove(id); ctx.onChange(); } });
    ctx.tabs.add(id, view, { kind: "tool", select });
    wc.loadURL(base() + tl.path).catch(() => { /* the page shows the error */ });
    ctx.onChange();
    return { ok: true };
  }

  function closeTool(id) {
    const t = open.get(id); if (!t) { ctx.tabs.remove(id); return; }
    open.delete(id);
    ctx.tabs.remove(id);
    try { if (!t.wc.isDestroyed()) t.wc.close(); } catch (e) { /* gone */ }
    ctx.onChange();
  }

  function toolMenu(id) {
    const t = open.get(id); if (!t) return;
    const popped = ctx.tabs.popped(id);
    const tpl = [
      { label: T("Reload"), click: () => t.wc.reload() },
      { label: T("Open in my browser"), click: () => shell.openExternal(t.wc.getURL() || base() + TOOLS[t.tool].path).catch(() => {}) },
      { type: "separator" },
      popped ? { label: T("Put back in the tabs"), click: () => ctx.tabs.popIn(id) } : { label: T("Pop out into its own window"), click: () => ctx.tabs.popOut(id) },
      { label: T("Zoom"), submenu: [{ label: T("Bigger"), click: () => t.wc.setZoomLevel(Math.min(4, t.wc.getZoomLevel() + 0.5)) }, { label: T("Smaller"), click: () => t.wc.setZoomLevel(Math.max(-4, t.wc.getZoomLevel() - 0.5)) }, { label: T("Normal"), click: () => t.wc.setZoomLevel(0) }] },
      { label: T("Developer tools"), click: () => t.wc.toggleDevTools() },
      { type: "separator" },
      { label: T("The studio's messages…"), click: () => ctx.showHome("settings") },
      studio.ours ? { label: T("Restart the studio"), click: () => restart() } : { label: T("Started outside the client (from its .bat)"), enabled: false },
      { type: "separator" },
      { label: T("Close"), click: () => closeTool(id) },
    ];
    Menu.buildFromTemplate(tpl).popup({ window: ctx.tabs.hostOf(id) || undefined });
  }

  async function restart() {
    if (!studio.ours) return { ok: false, why: "the studio running now was started outside the client" };
    stop();
    for (let i = 0; i < 40 && studio.child; i++) await new Promise((r) => setTimeout(r, 100));
    const r = await ensure();
    if (r.ok) for (const t of open.values()) if (!t.wc.isDestroyed()) t.wc.reload();
    return r;
  }

  function menuItems() {
    if (!source() && studio.state !== "up") return [{ label: T("Studio: turn it on in Home → Studio…"), click: () => ctx.showHome("studio") }];
    return Object.entries(TOOLS).map(([k, tl]) => ({ label: T(tl.label), click: () => openTool(k).then((r) => { if (!r.ok) dialog.showMessageBox(ctx.home(), { type: "warning", title: "BC Client", message: T("{0} couldn't open", T(tl.label)), detail: r.why }); }) }));
  }

  async function pickFolder() {
    const r = await dialog.showOpenDialog(ctx.home(), { title: T("The farm folder (the one with studio in it)"), properties: ["openDirectory"], defaultPath: folder() || os.homedir() });
    if (r.canceled || !r.filePaths[0]) return { ok: false };
    const dir = r.filePaths[0];
    if (!isFarm(dir)) return { ok: false, why: "there's no studio/server.mjs in " + dir };
    ctx.settings().studioFolder = dir; ctx.save(); ctx.onChange();
    return { ok: true, dir };
  }

  // ── the pack (v0.19) ────────────────────────────────────────────
  // get it, or a newer one. A studio already running from an older pack carries on; with no studio page open, it's
  // restarted onto the new one straight away.
  async function getPack() {
    if (!ctx.pack) return { ok: false, why: "no pack here" };
    const r = await ctx.pack.get(); ctx.onChange();
    if (!r.ok || r.same) return r;
    ctx.event(r.was ? "The farm's studio updated: " + r.was + " → " + r.version + "." : "The farm's studio " + r.version + " is here.");
    if (studio.ours && studio.from === "pack" && studio.state === "up") { if (!open.size) await restart(); else r.restartToUse = true; }
    return r;
  }
  async function removePack() {
    if (!ctx.pack) return { ok: false };
    if (studio.ours && studio.from === "pack") { stop(); for (let i = 0; i < 40 && studio.child; i++) await new Promise((r) => setTimeout(r, 100)); }
    for (const id of [...open.keys()]) if (studio.from === "pack" || !source()) closeTool(id);
    await ctx.pack.remove(); ctx.onChange();
    return { ok: true };
  }
  function setFrom(v) {
    ctx.settings().studioFrom = v === "farm" || v === "pack" ? v : ""; ctx.save(); ctx.onChange();
    return { ok: true };
  }

  return {
    openTool, closeTool, toolMenu, menuItems, ensure, stop, restart, pickFolder, folder, getPack, removePack, setFrom,
    order: () => [...open.keys()],
    title: (id) => { const t = open.get(id); return t ? (T(TOOLS[t.tool].label) + " — BC Client") : "BC Client"; },
    tabs: () => [...open.values()].map((t) => ({ id: t.id, tool: t.tool, label: T(TOOLS[t.tool].label), title: t.title })),
    state: () => { const src = source(); return { state: studio.state, ours: studio.ours, why: studio.why, port: port(), folder: folder(), set: String(ctx.settings().studioFolder || ""), out: studio.out.slice(-40), since: studio.startedAt,
      from: studio.from, fromSet: fromSet(), canRun: !!src, will: src ? src.kind : "", runningVersion: studio.packVersion, pack: ctx.pack ? ctx.pack.info() : null }; },
    has: (id) => open.has(id),
    quitting() { if (studio.ours && studio.child) { try { studio.child.kill(); } catch (e) { /* gone */ } } },
  };
}

module.exports = { createTools, TOOLS };
