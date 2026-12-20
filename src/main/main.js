// BC Client: the main process. It opens the home window (your accounts, add-ons, health, update check, bug reports)
// and one game window per account, and ties the pieces together.
"use strict";
const ICON_PATH = require("node:path").join(__dirname, "../../build/icon.png");
const ICON = require("node:fs").existsSync(ICON_PATH) ? ICON_PATH : undefined;
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, net, session, safeStorage, Notification } = require("electron");

// (Electron's own notice that the game's site sets no content-security policy: true, nothing we can change, and only noise)
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";
const SMOKE = process.argv.includes("--smoke");
const DEMO = process.argv.includes("--demo") ? (process.argv[process.argv.indexOf("--demo") + 1] || path.join(os.tmpdir(), "bc-client-demo")) : "";
const THROWAWAY = SMOKE || !!DEMO;
// never let a background window slow the game down (the game's timers, its drawing, its connection)
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.setAppUserModelId("BC Client");
if (THROWAWAY) app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "bc-client-" + (SMOKE ? "smoke" : "demo") + "-")));

const H = require("./hosts");
const C = require("./compat");
const { readJson, writeJson, writeJsonNow, flushAll } = require("./store");
const { createAccounts } = require("./accounts");
const { createAddons } = require("./addons");
const { createLogbook } = require("./logbook");
const { createGameWindows } = require("./gamewin");
const Report = require("./report");

const VERSION = require("../../package.json").version;
const DEFAULTS = { site: "elementfx", gameCheckMin: 30, autoUpdateAddons: true, addonCheckHours: 6, crashReload: true, hangReloadSec: 90, memWarnMB: 3000, menuBar: true, lastGameVersion: "", compatFrom: "" };

if (!THROWAWAY && !app.requestSingleInstanceLock()) { app.quit(); }

let home = null;
const state = { game: { newest: "", checkedAt: 0, checking: false, progress: "" }, compat: null };

app.whenReady().then(async () => {
  const dataDir = app.getPath("userData");
  const compatDir = path.join(dataDir, "compat");
  const settingsFile = path.join(dataDir, "settings.json");
  let settings = { ...DEFAULTS, ...readJson(settingsFile, {}) };
  const saveSettings = () => writeJson(settingsFile, settings, 50);
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, "../catalog.json"), "utf8"));
  const agentCode = fs.readFileSync(path.join(__dirname, "../game/agent.js"), "utf8") + "\n//# sourceURL=bc-client/agent.js\n";

  async function fetchText(url, { timeout = 30000 } = {}) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
    try {
      const r = await net.fetch(url, { signal: ac.signal, cache: "no-store" });
      if (!r.ok) throw new Error(r.status + " from " + url);
      return await r.text();
    } finally { clearTimeout(t); }
  }
  // is the real game at this address? (Once a version is old, the site keeps a small "Outdated Version" page there
  // that forwards to the new one, and answers 200 for it: that doesn't count.)
  async function fetchOk(url) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000);
    try {
      const r = await net.fetch(url, { signal: ac.signal, cache: "no-store" });
      const text = await r.text();
      return { ok: r.ok && /<script\b[^>]*\bsrc=/i.test(text) && !/Outdated Version/i.test(text) };
    } catch (e) { return { ok: false }; } finally { clearTimeout(t); }
  }

  const accounts = createAccounts(dataDir, safeStorage);
  await accounts.ready;
  const addons = createAddons(dataDir, { fetchText, catalog });
  const logbook = createLogbook(dataDir);
  state.compat = readJson(path.join(compatDir, "report.json"), null);

  // ── the newest version of the game ───────────────────────────────
  const verCache = new Map();
  async function gameVersion(site) {
    const c = verCache.get(site);
    if (c && Date.now() - c.at < 10 * 60000) return c.ver;
    const ver = await H.findNewestVersion(fetchOk, site, settings.lastGameVersion || state.game.newest || "R135");
    if (ver) verCache.set(site, { ver, at: Date.now() });
    return ver || (c && c.ver) || settings.lastGameVersion || null;
  }

  // ── the update check ─────────────────────────────────────────────
  // Every function of one version: kept from when we saw it, else from the game's site, else from the game's public
  // source (the site drops a version the day the next one comes out, so the client keeps the current one as soon as
  // it sees it; the source is for a version it never saw, like the one before your first run).
  const REPO = "https://gitgud.io/BondageProjects/Bondage-College";
  const REPO_API = "https://gitgud.io/api/v4/projects/BondageProjects%2FBondage-College";
  async function repoCommitFor(ver) {
    const says = (text) => new RegExp('GameVersion\\s*=\\s*"' + ver + '"').test(text);
    const list = [];
    for (let page = 1; page <= 2; page++) {
      const got = JSON.parse(await fetchText(`${REPO_API}/repository/commits?path=BondageClub/Scripts/Game.js&per_page=100&page=${page}`));
      if (!Array.isArray(got) || !got.length) break;
      list.push(...got);
    }
    // the release commit is named for it ("R134 + Change Log...", "R135 Change Log"); else the newest that says it
    const named = list.filter((c) => new RegExp("^" + ver + "\\b", "i").test(c.title || ""));
    for (const c of named.concat(list.slice(0, 30))) {
      try { if (says(await fetchText(`${REPO}/-/raw/${c.id}/BondageClub/Scripts/Game.js`))) return c.id; } catch (e) { /* next */ }
    }
    return null;
  }
  async function snapshotOf(ver) {
    const f = path.join(compatDir, "fns-" + ver + ".json");
    const kept = readJson(f, null);
    if (kept && kept.fns && Object.keys(kept.fns).length) return kept;
    const progress = (from) => (d, n) => { state.game.progress = `Reading ${ver} from ${from}: ${d} of ${n} files`; changed(); };
    let s = null;
    if ((await fetchOk(H.gameUrl(settings.site, ver) + "index.html")).ok) {
      s = await C.snapshot(fetchText, H.gameUrl(settings.site, ver), ver, progress("the game's site"));
      s.source = "site";
    } else {
      state.game.progress = `${ver} isn't on the game's site any more: looking for it in the game's source`; changed();
      const sha = await repoCommitFor(ver);
      if (!sha) throw new Error(`${ver} isn't on the game's site any more, and I couldn't find it in the game's source`);
      s = await C.snapshot(fetchText, `${REPO}/-/raw/${sha}/BondageClub/`, ver, progress("the game's source"));
      s.source = "source " + sha.slice(0, 10);
    }
    if (!s.files || s.failed.length > s.files / 4) throw new Error(`couldn't read ${s.failed.length} of ${s.files} of ${ver}'s files`);
    fs.mkdirSync(compatDir, { recursive: true });
    writeJsonNow(f, s);
    return s;
  }
  // keep this version's functions now, while the site has it, for the next update day
  function keepCurrent(ver) { if (ver) snapshotOf(ver).catch((e) => logbook.event("", "update", `Couldn't keep ${ver}'s functions for the next update check: ${e.message}`)); }
  // the version before this one (the game counts up by one)
  async function before(ver) { const n = H.versionNumber(ver); return n > 1 ? "R" + (n - 1) : null; }
  function allHooks() {
    const kept = readJson(path.join(compatDir, "hooks.json"), {});
    const fns = new Map(), mods = new Map();
    for (const h of Object.values(kept)) {
      for (const m of h.mods || []) mods.set(m.name, m);
      for (const f of h.fns || []) {
        const x = fns.get(f.name) || { name: f.name, hookedBy: [], patchedBy: [], replaced: false };
        for (const m of f.hookedBy || []) if (!x.hookedBy.includes(m)) x.hookedBy.push(m);
        for (const m of f.patchedBy || []) if (!x.patchedBy.includes(m)) x.patchedBy.push(m);
        x.replaced = x.replaced || !!f.replaced;
        fns.set(f.name, x);
      }
    }
    return { hooks: [...fns.values()], mods: [...mods.values()] };
  }
  let compatBusy = null;
  async function runCompat({ from, to } = {}) {
    if (compatBusy) return compatBusy;
    compatBusy = (async () => {
      state.game.checking = true; state.game.error = ""; changed();
      try {
        to = to || settings.lastGameVersion || state.game.newest;
        from = from || settings.compatFrom || (to && await before(to));
        if (!to || !from) throw new Error("there's no earlier version to compare with yet");
        const a = await snapshotOf(from), b = await snapshotOf(to);
        const d = C.diff(a, b);
        const { hooks, mods } = allHooks();
        const code = addons.all().filter((x) => x.kind === "userscript").map((x) => ({ id: x.id, name: x.name, code: addons.code(x.id) || "" }));
        const r = C.report({ d, hooks, mods, warnings: logbook.warnings(), code });
        r.text = C.reportText(r);
        r.hooksFrom = hooks.length;
        state.compat = r;
        fs.mkdirSync(compatDir, { recursive: true });
        writeJsonNow(path.join(compatDir, "report.json"), r);
        return r;
      } catch (e) { state.game.error = String(e && e.message || e); return null; }
      finally { state.game.checking = false; state.game.progress = ""; compatBusy = null; changed(); }
    })();
    return compatBusy;
  }
  async function sawVersion(ver, from) {
    const last = settings.lastGameVersion;
    if (!ver || (last && H.versionNumber(ver) <= H.versionNumber(last))) { if (ver && !compatBusy) keepCurrent(ver); return; }
    settings.lastGameVersion = ver;
    settings.compatFrom = last || "";
    saveSettings();
    if (last) {
      logbook.event("", "update", `The game is at ${ver} now (was ${last}). Checking your add-ons against it.`);
      try { if (Notification.isSupported()) new Notification({ title: "BC Client", body: `Update day: the game is at ${ver}. Checking your add-ons against it.` }).show(); } catch (e) { /* fine */ }
    }
    runCompat({ from: last || undefined, to: ver });
  }
  async function gameCheck() {
    state.game.checkedAt = Date.now();
    verCache.delete(settings.site);
    const ver = await gameVersion(settings.site);
    if (ver) { state.game.newest = ver; await sawVersion(ver, "site"); }
    changed();
    return ver;
  }
  let hooksTimer = 0;
  function onHooks(acct, h) {
    const f = path.join(compatDir, "hooks.json");
    const kept = readJson(f, {});
    kept[acct] = { at: Date.now(), gameVersion: h.gameVersion, mods: h.mods || [], fns: h.fns || [] };
    fs.mkdirSync(compatDir, { recursive: true });
    writeJsonNow(f, kept);
    clearTimeout(hooksTimer);
    hooksTimer = setTimeout(() => { if (state.compat && settings.lastGameVersion) runCompat({ from: state.compat.from, to: state.compat.to }); }, 8000);
  }

  // ── the home window ──────────────────────────────────────────────
  let changeTimer = 0;
  function changed() {
    if (changeTimer) return;
    changeTimer = setTimeout(() => { changeTimer = 0; if (home && !home.isDestroyed()) home.webContents.send("L:changed", snapshot()); }, 300);
  }
  logbook.onEvent(() => changed());

  function showHome(tab, acct) {
    if (!home || home.isDestroyed()) {
      home = new BrowserWindow({ width: 1100, height: 760, minWidth: 820, minHeight: 560, title: "BC Client", backgroundColor: "#17131a", autoHideMenuBar: true,
        icon: ICON,
        webPreferences: { preload: path.join(__dirname, "../launcher/preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
      home.setMenu(null);
      home.loadFile(path.join(__dirname, "../launcher/index.html"));
      home.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
      home.webContents.on("will-navigate", (e) => e.preventDefault());
      home.on("closed", () => { home = null; });
    }
    if (tab) home.webContents.once("did-finish-load", () => home.webContents.send("L:tab", tab, acct || ""));
    if (tab && !home.webContents.isLoading()) home.webContents.send("L:tab", tab, acct || "");
    if (home.isMinimized()) home.restore();
    home.show(); home.focus();
  }

  const games = createGameWindows({
    accounts, addons, logbook, clientVersion: VERSION,
    settings: () => settings, agentCode: () => agentCode,
    gameVersion, onChange: changed, onHooks, showHome,
    onGameVersion: (ver) => sawVersion(ver, "page"),
  });

  function snapshot() {
    return {
      client: { version: VERSION, electron: process.versions.electron, chrome: process.versions.chrome, data: dataDir, smoke: SMOKE },
      settings, canEncrypt: accounts.canEncrypt(),
      game: { ...state.game, lastSeen: settings.lastGameVersion },
      accounts: accounts.all().map((a) => {
        const w = games.get(a.id);
        return { ...a, live: w ? { open: true, safe: w.safe, ver: w.ver, screen: w.status.screen || "", room: w.status.room || "", member: w.status.member || 0,
          name: w.status.name || "", connected: !!w.status.connected, mem: w.mem, heap: w.status.heap || 0, hung: !!w.hungAt, crashes: w.crashes.length,
          injected: w.injected, skipped: w.skipped, cost: games.heaviest(w), menu: w.menu.length, loginPaused: w.login.paused, fusam: w.fusam || null } : { open: false } };
      }),
      addons: addons.all().map((x) => ({ ...x, path: x.path || "" })),
      catalog: addons.catalog(),
      events: logbook.events(null, 80),
      compat: state.compat,
    };
  }

  // ── the page's messages (game windows) ──────────────────────────
  ipcMain.on("bcc:boot", (e, href, fusamDevice) => { try { e.returnValue = games.boot(e.sender, String(href || ""), typeof fusamDevice === "string" ? fusamDevice : ""); } catch (err) { console.error(err); e.returnValue = { ok: false }; } });
  ipcMain.on("bcc:status", (e, s) => games.status(e.sender, s));
  ipcMain.on("bcc:cost", (e, c) => games.cost(e.sender, c));
  ipcMain.on("bcc:hooks", (e, h) => games.hooks(e.sender, h));
  ipcMain.on("bcc:log", (e, x) => games.log(e.sender, x));
  ipcMain.on("bcc:menu", (e, list) => games.menu(e.sender, list));
  ipcMain.on("bcc:answer", (_e, ask, v) => games.answer(ask, v));
  ipcMain.on("bcc:gm-set", (e, id, k, json) => games.gmSet(e.sender, id, String(k), String(json)));
  ipcMain.on("bcc:gm-del", (e, id, k) => games.gmDel(e.sender, id, String(k)));
  ipcMain.on("bcc:xhr", async (e, id, reqId, o) => {
    const w = games.fromSender(e.sender); if (!w) return;
    const reply = (r) => games.send(w, "xhr", { id: reqId, r });
    let u;
    try { u = new URL(String(o && o.url || ""), w.url); } catch (err) { return reply({ error: "bad address" }); }
    if (!/^https?:$/.test(u.protocol)) return reply({ error: "only web addresses" });
    if (!addons.mayFetch(id)) return reply({ error: "this add-on didn't ask to make web requests (@grant GM_xmlhttpRequest)" });
    if (addons.noteHost(id, u.host)) logbook.event(w.id, "addon", `${(addons.get(id) || {}).name || id} talked to ${u.host} for the first time.`);
    const ac = new AbortController(), ms = Math.min(120000, Number(o.timeout) || 60000), t = setTimeout(() => ac.abort(), ms);
    try {
      const method = String(o.method || "GET").toUpperCase();
      const res = await session.fromPartition("persist:acct-" + w.id).fetch(u.href, { method, headers: o.headers || {}, body: /^(GET|HEAD)$/.test(method) ? undefined : (o.data ?? undefined), signal: ac.signal, redirect: "follow" });
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 25 * 1048576) return reply({ error: "the answer was over 25 MB" });
      reply({ status: res.status, statusText: res.statusText, text: buf.toString("utf8"), headers: [...res.headers].map(([k, v]) => k + ": " + v).join("\r\n"), url: res.url });
    } catch (err) { reply({ error: ac.signal.aborted ? "timed out" : String(err && err.message || err), timeout: ac.signal.aborted }); }
    finally { clearTimeout(t); }
  });

  // ── the home window's asks ──────────────────────────────────────
  const L = (name, fn) => ipcMain.handle("L:" + name, async (e, ...a) => {
    if (!home || e.sender !== home.webContents) throw new Error("not from the home window");
    return fn(...a);
  });
  L("state", () => snapshot());
  L("acct-add", (f) => { const a = accounts.add(f || {}); changed(); return a; });
  L("acct-update", (id, f) => { const a = accounts.update(id, f || {}); if (a && typeof f.fullSpeed === "boolean") games.setFullSpeed(id, f.fullSpeed); changed(); return a; });
  L("acct-password", async (id, pw) => { const r = await accounts.setPassword(id, typeof pw === "string" ? pw : ""); changed(); return r; });
  L("acct-remove", (id, forget) => { const w = games.get(id); if (w) w.win.close(); const ok = accounts.remove(id); if (ok && forget) { addons.gmForget(id); logbook.forget(id); session.fromPartition("persist:acct-" + id).clearStorageData().catch(() => {}); } changed(); return ok; });
  L("acct-move", (id, dir) => { accounts.move(id, dir); changed(); });
  L("open", (id, o) => games.open(id, o || {}).then(() => true));
  L("reload", (id, o) => { const w = games.get(id); return w ? games.reload(w, { ...(o || {}), why: (o && o.safe) ? "Reloaded in safe mode." : "Reloaded from the home window." }).then(() => true) : false; });
  L("focus", (id) => { const w = games.get(id); if (w) { if (w.win.isMinimized()) w.win.restore(); w.win.show(); w.win.focus(); } return !!w; });
  L("close", (id) => { const w = games.get(id); if (w) w.win.close(); return !!w; });
  L("addon-known", async (id) => { const a = await addons.installKnown(id); changed(); return a; });
  L("addon-url", async (url) => { const a = await addons.installUrl(url); changed(); return a; });
  L("addon-file", async () => {
    const r = await dialog.showOpenDialog(home, { title: "Add an add-on from a file", properties: ["openFile"], filters: [{ name: "Userscripts", extensions: ["js"] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const a = addons.installFile(r.filePaths[0]); changed(); return a;
  });
  L("addon-remove", (id) => { const ok = addons.remove(id); for (const a of accounts.all()) if (a.addons.includes(id)) accounts.update(a.id, { addons: a.addons.filter((x) => x !== id) }); changed(); return ok; });
  L("addon-update", async (id) => { const r = await addons.checkUpdates({ only: id || undefined }); for (const x of r) if (x.to) logbook.event("", "addon", `${x.name} updated: ${x.from || "?"} to ${x.to}.`); changed(); return r; });
  L("addon-for", (addonId, acctId, on) => {
    const a = accounts.get(acctId); if (!a) return null;
    const set = new Set(a.addons); if (on) set.add(addonId); else set.delete(addonId);
    // keep the list's order: managers (FUSAM) first, so they're in before the ones that might lean on them
    const order = addons.all().map((x) => x.id);
    const r = accounts.update(acctId, { addons: [...set].sort((x, y) => (x === "fusam" ? -1 : y === "fusam" ? 1 : order.indexOf(x) - order.indexOf(y))) });
    if (on && addonId === "fusam") setTimeout(() => fusamListTick(), 0);
    changed(); return r;
  });
  L("settings", (f) => {
    for (const k of Object.keys(DEFAULTS)) if (k in (f || {}) && typeof f[k] === typeof DEFAULTS[k]) settings[k] = f[k];
    if (!H.SITES[settings.site]) settings.site = "elementfx";
    saveSettings(); games.rebuildMenus(); changed(); return settings;
  });
  L("game-check", () => gameCheck());
  L("compat-run", (o) => runCompat(o || {}));
  L("report", (acctId, o = {}) => {
    const a = accounts.get(acctId) || {}, w = games.get(acctId);
    const st = w ? w.status : {};
    const compat = state.compat ? compatFor(state.compat, w) : "";
    return Report.build({
      client: { version: VERSION }, system: { electron: process.versions.electron, chrome: process.versions.chrome, os: `${os.type()} ${os.release()} (${os.arch()})` },
      status: st, safe: w ? w.safe : false, injected: w ? w.injected : [], skipped: w ? w.skipped : [], mods: w && w.hooks ? w.hooks.mods : [], fusam: w ? w.fusam : null,
      memMB: w ? w.mem : 0, errors: logbook.errors(acctId, o.errors || 40), crashes: logbook.crashes(acctId, 6), events: logbook.events(acctId, 20),
      cost: w ? games.heaviest(w) : [], compat, about: o.about || "", hide: o.hide !== false, names: [a.name, st.name, a.label, a.loginName].filter(Boolean),
    });
  });
  L("save-text", async (text, name) => {
    const r = await dialog.showSaveDialog(home, { title: "Save the report", defaultPath: path.join(app.getPath("documents"), name || "bc-bug-report.md"), filters: [{ name: "Text", extensions: ["md", "txt"] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(text)); return r.filePath;
  });
  L("copy", (text) => { clipboard.writeText(String(text)); return true; });
  L("open-external", (url) => { if (/^https:\/\//i.test(String(url))) shell.openExternal(String(url)); return true; });
  L("open-data", () => shell.openPath(dataDir));

  // the update check, cut down to the add-ons running in one window
  function compatFor(r, w) {
    const names = new Set((w && w.hooks ? w.hooks.mods : []).map((m) => m.name));
    const keep = names.size ? r.mods.filter((m) => names.has(m.mod)) : r.mods;
    return C.reportText({ ...r, mods: keep });
  }

  // FUSAM's own list (who loads from where), so errors from add-ons FUSAM put in carry the right name. Kept, so it
  // works offline too; fetched again twice a day while any account uses FUSAM.
  const fusamListFile = path.join(dataDir, "fusam-list.json");
  addons.setFusamList(readJson(fusamListFile, null));
  const fusamListTick = async () => {
    if (!accounts.all().some((a) => a.addons.includes("fusam"))) return;
    try {
      const m = JSON.parse(await fetchText("https://sidiousious.gitlab.io/bc-addon-loader/manifest.json"));
      if (m && Array.isArray(m.addons)) { addons.setFusamList(m); writeJson(fusamListFile, m, 50); }
    } catch (e) { /* offline: the kept one does */ }
  };
  setTimeout(fusamListTick, 5000);
  setInterval(fusamListTick, 12 * 3600000);

  // ── timers ───────────────────────────────────────────────────────
  if (DEMO) {
    require("./demo").run({ app, games, accounts, addons, logbook, runCompat, gameCheck, showHome, home: () => home, dataDir, outDir: DEMO });
  } else if (!SMOKE) {
    gameCheck().catch(() => { /* offline */ });
    setInterval(() => gameCheck().catch(() => {}), Math.max(5, settings.gameCheckMin) * 60000);
    const addonTick = async () => {
      if (!settings.autoUpdateAddons) return;
      const r = await addons.checkUpdates().catch(() => []);
      for (const x of r) if (x.to) logbook.event("", "addon", `${x.name} updated: ${x.from || "?"} to ${x.to}. It's used the next time a game window opens or reloads.`);
      changed();
    };
    setTimeout(addonTick, 20000);
    setInterval(addonTick, Math.max(1, settings.addonCheckHours) * 3600000);
    showHome();
  } else {
    require("./smoke").run({ app, games, accounts, addons, logbook, runCompat, gameCheck, settings: () => settings, state, dataDir });
  }

  app.on("second-instance", () => showHome());
});

app.on("window-all-closed", () => { flushAll(); app.quit(); });
app.on("before-quit", () => flushAll());
