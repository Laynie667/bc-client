// BC Client: the main process. It opens the client's window (Home: your accounts, add-ons, health, update check, bug
// reports; and a tab for each open game, any of which can pop out into a window of its own), and ties the pieces
// together.
"use strict";
const ICON_PATH = require("node:path").join(__dirname, "../../build/icon.png");
const ICON = require("node:fs").existsSync(ICON_PATH) ? ICON_PATH : undefined;
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, clipboard, net, session, safeStorage, Notification } = require("electron");
const PF = require("./platform");

// (Electron's own notice that the game's site sets no content-security policy: true, nothing we can change, and only noise)
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";
const SMOKE = process.argv.includes("--smoke");
const DEMO = process.argv.includes("--demo") ? (process.argv[process.argv.indexOf("--demo") + 1] || path.join(os.tmpdir(), "bc-client-demo")) : "";
const GUIDE = process.argv.includes("--guide") ? (process.argv[process.argv.indexOf("--guide") + 1] || path.join(os.tmpdir(), "bc-client-guide")) : "";
// (v0.18) electron . --langshots <folder>: pictures of every Home page in each of the client's languages, in a throwaway
// data folder, with the window never shown (for checking the words fit)
const LANGSHOTS = process.argv.includes("--langshots") ? (process.argv[process.argv.indexOf("--langshots") + 1] || path.join(os.tmpdir(), "bc-client-langshots")) : "";
const THROWAWAY = SMOKE || !!DEMO || !!GUIDE || !!LANGSHOTS;
// never let a background window slow the game down (the game's timers, its drawing, its connection)
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
// (the installed copy's Start-menu shortcut carries the build's id: alerts from Windows need the two to match. Windows only.)
if (PF.isWin) app.setAppUserModelId(app.isPackaged ? "club.bcclient.app" : "BC Client");
if (THROWAWAY) app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "bc-client-" + (SMOKE ? "smoke" : GUIDE ? "guide" : "demo") + "-")));
// which graphics card draws (read before the app starts: Chromium picks it once). On a laptop with two, the browser
// usually draws on the power-saving one; the client asks for the fast one unless you say otherwise.
const GPU = (() => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "settings.json"), "utf8")).gpu || "high"; } catch (e) { return "high"; } })();
// (On a Mac with two graphics chips this is the same switch. On Linux, Mesa's DRI_PRIME=1 asks for the second card on a
// laptop with two, and changes nothing with one. NVIDIA's own offload is left to the system: its settings break drawing
// on a machine without that card.)
if (GPU === "high") { app.commandLine.appendSwitch("force_high_performance_gpu"); if (PF.isLinux && process.env.DRI_PRIME == null) process.env.DRI_PRIME = "1"; }
else if (GPU === "low") app.commandLine.appendSwitch("force_low_power_gpu");
else if (GPU === "off") app.disableHardwareAcceleration();

const H = require("./hosts");
const C = require("./compat");
const { readJson, writeJson, writeJsonNow, flushAll } = require("./store");
const TR_LANG = require("../translate/langs.js");
// (v0.18) the client's own words in the game's languages (src/launcher/i18n.js, the lists in src/launcher/i18n/)
const I18N = require("../launcher/i18n.js");
for (const c of I18N.LANGS) if (c !== "en") { try { require("../launcher/i18n/" + c + ".js"); } catch (e) { /* that list isn't there */ } }
const { PAIR: TR_PAIR } = require("./translate");
const { createAccounts } = require("./accounts");
const { createAddons } = require("./addons");
const { createLogbook } = require("./logbook");
const { createGameWindows } = require("./gamewin");
const { createTabs } = require("./tabs");
const { createTools } = require("./tools");
const { createStudioPack } = require("./studiopack");
const { createTunnel } = require("./tunnel");
const { createRelay } = require("./relay");
const { createFitStore } = require("./fitstore");
const Report = require("./report");
const Q = require("./quick");

const VERSION = require("../../package.json").version;
const DEFAULTS = { site: "elementfx", gameCheckMin: 30, autoUpdateAddons: true, addonCheckHours: 6, crashReload: true, hangReloadSec: 90, memWarnMB: 3000, openIn: "tabs", bgFps: 60, gpu: "high", boost: true, studioFolder: "", studioPort: 4780, studioFrom: "", alerts: "all", alertsPrivate: false, lastGameVersion: "", compatFrom: "", uiLang: "" };

if (!THROWAWAY && !app.requestSingleInstanceLock()) { app.quit(); }

let home = null;
let toolsQuit = null, fitsFlush = null, fitsStats = null, chatFlush = null, serversFlush = null, translateStop = null;   // (stops a studio the client started, when it quits)
let powerNow = { total: 0, gpuMem: 0, gpuCpu: 0 };
const state = { game: { newest: "", checkedAt: 0, checking: false, progress: "" }, compat: null, gpu: { started: GPU, card: "", accel: {} } };

app.whenReady().then(async () => {
  const dataDir = app.getPath("userData");
  const compatDir = path.join(dataDir, "compat");
  const settingsFile = path.join(dataDir, "settings.json");
  let settings = { ...DEFAULTS, ...readJson(settingsFile, {}) };
  settings.quick = Q.clean(settings.quick);
  if (!settings.quickSeen || typeof settings.quickSeen !== "object") settings.quickSeen = {};
  if (!settings.alertsMute || typeof settings.alertsMute !== "object" || Array.isArray(settings.alertsMute)) settings.alertsMute = {};
  const saveSettings = () => writeJson(settingsFile, settings, 50);
  // (v0.9) the chat panel: its settings, and each account's chat as its game showed it (chat.js)
  const { createChat } = require("./chat");
  const chatStore = createChat(dataDir);
  chatFlush = () => chatStore.flush();
  const CHAT_DEFAULTS = { log: true, keepDays: 30, dock: false, dockW: 380, follow: true, font: 14, times: true, words: [], channels: [], farm: [260239], withRoom: false, hideGame: true,
    hidden: [], colors: {}, people: {}, muted: [], nameColors: true, enter: true, badges: false, clock: "24", compact: false, media: "trusted", farWhisper: true };
  const CHAT_CHANS = ["room", "emote", "whisper", "beep", "ooc", "farm", "system"], CHAT_COLORS = ["bg", "text", "emote", "action", "whisper", "beep", "ooc", "farm", "system", "mention"];
  function chatClean(p) {
    const d = CHAT_DEFAULTS, o = p && typeof p === "object" ? p : {};
    const num = (v, lo, hi, def) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : def);
    const words = (a, n) => (Array.isArray(a) ? a : []).map((w) => String(w == null ? "" : w).trim().slice(0, 40)).filter(Boolean).slice(0, n);
    const members = (a) => (Array.isArray(a) ? a : []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 1e9).slice(0, 50);
    return {
      log: o.log !== false, keepDays: num(o.keepDays, 1, 365, d.keepDays), dock: !!o.dock, dockW: num(o.dockW, 260, 900, d.dockW), follow: o.follow !== false,
      font: num(o.font, 11, 22, d.font), times: o.times !== false, hideGame: o.hideGame !== false,
      // (v0.11) pictures and films from links on chat servers: from sites people share on at once, from any site, or only on a click
      media: ["trusted", "all", "click"].includes(o.media) ? o.media : d.media,
      // (v0.12) whispers across a map room, with others on the BC Client who have it on too
      farWhisper: o.farWhisper !== false,
      // (v0.15) lines in other languages in yours: on, your language, by themselves or on a click; (v0.16) what you type,
      // in the language picked for whoever it goes to (the room, a person, a group, a server channel or private message),
      // ending with 🌐 unless that's off
      translate: (() => { const t = o.translate && typeof o.translate === "object" ? o.translate : {}; const L = TR_LANG.CODES;
        const sendIn = Object.fromEntries(Object.entries(t.sendIn && typeof t.sendIn === "object" ? t.sendIn : {})
          .filter(([k, v]) => typeof k === "string" && k.length <= 100 && /^(room:|p:\d{1,9}$|c:[a-z0-9_:-]{1,40}$|s:\d{1,9}\|)/i.test(k) && L.includes(v)).slice(-100));
        // (v0.17) how: "online" (Google, the default) or "local" (on this computer), (v0.18) or "deepl" / "microsoft" with
        // the player's own key; keep: languages listed in the settings
        const keep = [...new Set((Array.isArray(t.keep) ? t.keep : []).filter((c) => L.includes(c)))].slice(0, 60);
        // (v0.18) to: "" = the client's own language, till one's picked
        return { on: !!t.on, to: L.includes(t.to) ? t.to : "", auto: t.auto !== false, mark: t.mark !== false, how: ["local", "deepl", "microsoft"].includes(t.how) ? t.how : "online", keep, sendIn }; })(),
      // (v0.9.1) the look: channels left out, colours, a colour of your own for some names, people whose lines are hidden here
      hidden: (Array.isArray(o.hidden) ? o.hidden : []).filter((c) => CHAT_CHANS.includes(c)),
      colors: Object.fromEntries(CHAT_COLORS.filter((k) => o.colors && /^#[0-9a-f]{6}$/i.test(String(o.colors[k]))).map((k) => [k, String(o.colors[k]).toLowerCase()])),
      people: Object.fromEntries(Object.entries(o.people && typeof o.people === "object" ? o.people : {}).filter(([k, v]) => /^\d{1,9}$/.test(k) && Number(k) > 0 && /^#[0-9a-f]{6}$/i.test(String(v))).slice(0, 100).map(([k, v]) => [k, String(v).toLowerCase()])),
      muted: members(o.muted), nameColors: o.nameColors !== false, enter: o.enter !== false, badges: o.badges === true,   // (badges off unless asked for: Laynie, Dec 27, "really noisey") clock: o.clock === "12" ? "12" : "24", compact: !!o.compact, words: words(o.words, 30), farm: Array.isArray(o.farm) ? members(o.farm) : d.farm.slice(), withRoom: !!o.withRoom,
      channels: (Array.isArray(o.channels) ? o.channels : []).slice(0, 20).map((c) => (c && typeof c === "object" ? { id: String(c.id || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 30), name: String(c.name || "").trim().slice(0, 30), people: members(c.people).slice(0, 10), words: words(c.words, 20), priv: !!c.priv } : null))
        .filter((c) => c && c.id && c.name && (c.priv ? c.people.length : c.people.length || c.words.length)),
    };
  }
  settings.chat = chatClean(settings.chat);
  setTimeout(() => chatStore.prune(settings.chat.keepDays), 30000);
  setInterval(() => chatStore.prune(settings.chat.keepDays), 6 * 3600000);
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, "../catalog.json"), "utf8"));
  // (v0.8) add-ons that don't get on, for an account: its own (as the client has them) and what it picked in FUSAM
  const CL = require("./clashes");
  function clashesFor(a, w) {
    const on = (a.addons || []).map((id) => addons.get(id)).filter(Boolean);
    const f = w && w.fusam ? [...new Set([...(w.fusam.account || []), ...(w.fusam.device || [])])] : a.fusamAccount || [];
    return CL.check(on, (a.addons || []).includes("fusam") ? f : [], catalog);
  }
  const agentCode = fs.readFileSync(path.join(__dirname, "../game/agent.js"), "utf8") + "\n//# sourceURL=bc-client/agent.js\n";

  // (v0.9.2) a server that's busy for a moment (GitHub's file server answers 502/503/504 now and then) gets two more
  // tries, a couple of seconds apart, before it counts as an error
  async function fetchText(url, { timeout = 30000, tries = 3 } = {}) {
    for (let i = 1; ; i++) {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
      try {
        const r = await net.fetch(url, { signal: ac.signal, cache: "no-store" });
        if (!r.ok) {
          if (i < tries && [502, 503, 504].includes(r.status)) { clearTimeout(t); await new Promise((res) => setTimeout(res, 2000 * i)); continue; }
          throw new Error(r.status + " from " + url);
        }
        return await r.text();
      } finally { clearTimeout(t); }
    }
  }
  // is the real game at this address? (Once a version is old, the site keeps a small "Outdated Version" page there
  // that forwards to the new one, and answers 200 for it: that doesn't count.)
  async function fetchOk(url) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000);
    try {
      const r = await net.fetch(url, { signal: ac.signal, cache: "no-store" });
      const text = await r.text();
      return { ok: r.ok && H.looksLikeGame(text) };
    } catch (e) { return { ok: false }; } finally { clearTimeout(t); }
  }

  const accounts = createAccounts(dataDir, safeStorage);
  await accounts.ready;
  // (Dec 25) an add-on's storage that won't reach the disk is said in the logbook, once in ten minutes (it was only
  // printed where nobody looks, and a bot's books were lost at the next start)
  const gmFailSaid = new Map();
  const addons = createAddons(dataDir, { fetchText, catalog, onGmFail: (acct, id, e) => {
    const k = acct + "/" + id; if (Date.now() - (gmFailSaid.get(k) || 0) < 600000) return; gmFailSaid.set(k, Date.now());
    try { logbook.event(acct, "error", `Couldn't save ${id}'s storage to the disk (${(e && (e.code || e.message)) || e}). It's kept while the game's open; it may be lost when it closes.`); } catch (e2) { /* fine */ }
  } });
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
      try { if (Notification.isSupported()) new Notification({ title: "BC Client", body: I18N.T("Update day: the game is at {0}. Checking your add-ons against it.", ver) }).show(); } catch (e) { /* fine */ }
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

  // (v0.18) the client's own words: the language picked in Settings, else the game's (as its tabs last said), else this
  // computer's, else English
  let uiLang = "", uiFrom = "", appMenu = null;
  function uiLangNow() {
    const was = uiLang, sys = I18N.pick(app.getLocale && app.getLocale());
    uiFrom = settings.uiLang ? "picked" : settings.gameLang ? "game" : sys ? "computer" : "";
    uiLang = I18N.setLang(settings.uiLang || settings.gameLang || sys || "en");
    if (was && was !== uiLang) { if (appMenu) appMenu(); changed(); }
    return uiLang;
  }
  uiLangNow();   // (at once, for the menus and boxes made before any page asks)

  // ── the home window ──────────────────────────────────────────────
  let changeTimer = 0;
  function changed() {
    if (changeTimer) return;
    changeTimer = setTimeout(() => {
      changeTimer = 0;
      const snap = snapshot();
      if (home && !home.isDestroyed()) home.webContents.send("L:changed", snap);
      if (chatWin && !chatWin.isDestroyed() && !chatWin.webContents.isLoading()) chatWin.webContents.send("L:changed", snap);
      for (const id of tabs.poppedIds()) { const h = tabs.hostOf(id); if (h && !h.isDestroyed() && !h.webContents.isLoading()) h.webContents.send("L:changed", snap); }
    }, 300);
  }
  logbook.onEvent(() => changed());

  // the client's window: Home (accounts, add-ons, health…) and a tab for each open game
  function makeHome() {
    if (home && !home.isDestroyed()) return home;
    const b = settings.homeBounds && typeof settings.homeBounds === "object" ? settings.homeBounds : {};
    home = new BrowserWindow({ width: b.width || 1320, height: b.height || 880, x: b.x, y: b.y, minWidth: 820, minHeight: 560, title: "BC Client", backgroundColor: "#17131a", autoHideMenuBar: true,
      show: false, icon: ICON,
      webPreferences: { preload: path.join(__dirname, "../launcher/preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    if (b.maximized) home.maximize();
    home.setMenu(null);
    home.loadFile(path.join(__dirname, "../launcher/index.html"));
    home.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
    home.webContents.on("will-navigate", (e) => e.preventDefault());
    home.webContents.on("before-input-event", (e, input) => { if (tabs.key(input)) e.preventDefault(); });
    home.on("resize", () => tabs.relayout());
    home.on("enter-full-screen", () => tabs.relayout()); home.on("leave-full-screen", () => tabs.relayout());
    const me = home;
    me.on("close", (e) => {
      const inTabs = tabs.list().filter((id) => tabs.kind(id) === "game" && games.get(id));
      const signedIn = inTabs.filter((id) => games.get(id).status.member);
      if (!me.__sure && signedIn.length && !THROWAWAY) {
        e.preventDefault();
        const names = signedIn.map((id) => (accounts.get(id) || {}).label).join(", ");
        dialog.showMessageBox(me, { type: "question", buttons: [I18N.T("Close them"), I18N.T("Keep them open")], defaultId: 0, cancelId: 1, title: "BC Client",
          message: I18N.T("Close the client's window and its game tabs?"), detail: I18N.T.n(signedIn.length, "{1} is signed in. Closing signs out of the game. (A game popped out into its own window stays open.)", "{1} are signed in. Closing signs out of the game. (A game popped out into its own window stays open.)", names) })
          .then((r) => { if (r.response === 0) { me.__sure = true; me.close(); } }).catch(() => { /* fine */ });
        return;
      }
      try { settings.homeBounds = { ...me.getNormalBounds(), maximized: me.isMaximized() }; saveSettings(); } catch (err) { /* fine */ }
      for (const id of tabs.homeClosing()) { const w = games.get(id); if (w) games.close(w); else tabs.remove(id); }
      if (chatWin && !chatWin.isDestroyed()) chatWin.close();
    });
    me.on("closed", () => { if (home === me) home = null; });
    me.once("ready-to-show", () => { if (!LANGSHOTS) me.show(); });
    return home;
  }
  function showHome(tab, acct) {
    makeHome();
    tabs.choose("home");
    if (tab) home.webContents.once("did-finish-load", () => home.webContents.send("L:tab", tab, acct || ""));
    if (tab && !home.webContents.isLoading()) home.webContents.send("L:tab", tab, acct || "");
  }

  const tabs = createTabs({
    home: makeHome, homeIfAny: () => (home && !home.isDestroyed() ? home : null), icon: ICON,
    onChange: () => changed(), onTabs: () => tabsChanged(),
    bounds: (id) => (accounts.raw(id) || {}).bounds || null,
    saveBounds: (id, b) => { if (accounts.raw(id)) accounts.bounds(id, b); },
    order: () => accounts.all().map((a) => a.id).concat(toolOrder()),
    title: (id) => { const w = games.get(id); return w ? games.label(w) : toolTitle(id); },
    closePopped: (id) => { const w = games.get(id); if (w) games.close(w); else closeTool(id); },
    onPip: (id, on) => games.pipChanged(id, on),
  });
  // the studio's pages are tabs too (tools.js, made once the games are)
  let tools = null;
  const toolOrder = () => (tools ? tools.order() : []), toolTitle = (id) => (tools ? tools.title(id) : "BC Client"), closeTool = (id) => { if (tools) tools.closeTool(id); else tabs.remove(id); }, toolTabs = () => (tools ? tools.tabs() : []);
  // the strip changes right away (not on the slower state tick)
  function tabsChanged() {
    const t = tabsState();
    if (typeof readAlerts === "function" && t.active !== "home") readAlerts(t.active);
    if (home && !home.isDestroyed()) home.webContents.send("L:tabs", t);
    for (const id of tabs.poppedIds()) { const h = tabs.hostOf(id); if (h && !h.isDestroyed()) h.webContents.send("L:tabs", t); }
    changed();
  }
  function tabsState() { return { active: tabs.active, strip: tabs.list(), popped: tabs.poppedIds() }; }

  const games = createGameWindows({
    accounts, addons, logbook, tabs, clientVersion: VERSION, quiet: THROWAWAY,
    settings: () => settings, agentCode: () => agentCode,
    gameVersion, onChange: changed, onHooks, showHome,
    onKey: (w, input) => { const b = Q.forKey(settings.quick, Q.pressed(input)); if (!b) return false; runQuick(w.id, b).then((r) => { if (r && !r.ok && r.why) games.send(w, "toast", { text: "BC Client: " + r.why }); }); return true; },
    onExt: (w) => { let n = 0; for (const e of w.ext) if (settings.quickSeen[e.id] !== e.label) { settings.quickSeen[e.id] = e.label; n++; } if (n) { const ks = Object.keys(settings.quickSeen); for (const k of ks.slice(0, Math.max(0, ks.length - 150))) delete settings.quickSeen[k]; saveSettings(); } },
    onGameVersion: (ver) => sawVersion(ver, "page"),
    onGameLang: (code) => { const c = I18N.pick(code); if (c && settings.gameLang !== c) { settings.gameLang = c; saveSettings(); uiLangNow(); } },
    onNotify: (w, n) => alert(w, n),
    onChat: (w, b) => chatIn(w, b),
    chatFill: (id) => chatFillWanted(id),
    chatFar: () => settings.chat.farWhisper !== false,
  });

  // (v0.10) player-hosted chat servers (servers.js, hub.js), with their direct connections in a hidden window (src/net)
  let netWin = null;
  // (0.12.3) the chat panel's own window, declared here, before the servers boot: a server this client hosts tells the
  // chat pages the moment it starts, and while this sat further down, anyone hosting one got a client that never opened
  // its window after a restart (Laynie, Dec 28)
  let chatWin = null;
  function makeNetWin() {
    const me = netWin = new BrowserWindow({ show: false, width: 240, height: 120, title: "BC Client connections",
      webPreferences: { preload: path.join(__dirname, "../net/net-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
    me.setMenu(null);
    me.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    me.webContents.on("will-navigate", (e) => e.preventDefault());
    me.on("closed", () => { if (netWin === me) netWin = null; });
    me.loadFile(path.join(__dirname, "../net/net.html"));
    return me;
  }
  ipcMain.on("net:tell", (e, type, d) => { if (netWin && !netWin.isDestroyed() && e.sender === netWin.webContents) servers.fromNet(String(type), d); });
  // (the hidden window never keeps the client open: once it's the only one left, it goes too)
  app.on("browser-window-created", (_e, bw) => bw.on("closed", () => setImmediate(() => {
    if (netWin && !netWin.isDestroyed() && BrowserWindow.getAllWindows().every((x) => x === netWin || x.isDestroyed())) netWin.destroy();
  })));
  const { createServers } = require("./servers");
  // (v0.20) Cloudflare's tunnel, for a host whose internet shares one address between homes (src/main/tunnel.js)
  const tunnel = createTunnel({ dir: dataDir, log: (k, s) => { try { logbook.event(null, k, s); } catch (e) { /* fine */ } } });
  // (v0.21) a relay for long distances, with the player's own key (src/main/relay.js)
  const relay = createRelay({ dir: dataDir, safeStorage, log: (k, s) => { try { logbook.event(null, k, s); } catch (e) { /* fine */ } } });
  const servers = createServers({ dir: dataDir, games, netWindow: makeNetWin, tunnel, relay,
    me: (acct) => (chatStore.meta(acct) || {}).me,
    emit: (d) => { for (const wc of chatPages()) wc.send("L:srv", d); },
    log: (k, s) => { try { logbook.event(null, k, s); } catch (e) { /* fine */ } } });
  serversFlush = () => { servers.flush(); servers.stop(); };
  // (v0.15) translating chat, on this computer (src/main/translate.js); its news goes the way the servers' does
  const { createTranslate } = require("./translate");
  const translator = createTranslate({ dir: path.join(dataDir, "translate"), emit: (d) => { for (const wc of chatPages()) wc.send("L:srv", d); },
    log: (k, s) => { try { logbook.event(null, k, s); } catch (e) { /* fine */ } },
    workerFile: path.join(__dirname, "..", "translate", "start.js").replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep) });
  translateStop = () => translator.stop();
  // (0.12.3) a server that won't start is said in the logbook, and the client opens anyway
  try { servers.boot(accounts.all().map((a) => a.id)); } catch (e) { try { logbook.event(null, "error", "Couldn't start the chat servers: " + ((e && e.message) || e)); } catch (e2) { /* fine */ } }
  ipcMain.on("bcc:net", (e, b) => { const w = games.fromSender(e.sender); if (w) servers.fromGame(w.id, b); });

  // (v0.9.1) which account each chat panel is showing (the one beside the game, the one in its own window): that game hides
  // its own chat and gives the room the space, and gets it back when the panel closes or moves on (Laynie, Dec 27)
  const chatShowing = { home: "", win: "" };
  function chatFillWanted(id) { return !!id && settings.chat.hideGame !== false && (chatShowing.home === id || chatShowing.win === id); }
  function chatFillSync() { for (const w of games.all()) games.fill(w.id, chatFillWanted(w.id)); }

  // ── alerts from add-ons (their own pages' notify()) ─────────────
  // Kept in memory only (the newest 100). A desktop alert comes up when that game isn't on screen, or always when the
  // add-on says it matters; clicking it brings the game up. Off, muted per add-on, or with what it says hidden, in Settings.
  const alerts = [];
  let alertSeq = 0;
  const alertTimes = new Map();   // acct -> recent times (the page's helper keeps to 8 a minute an add-on; this holds even if something goes round it)
  function alert(w, n) {
    const t = (alertTimes.get(w.id) || []).filter((x) => Date.now() - x < 60000);
    if (t.length >= 12) return;
    t.push(Date.now()); alertTimes.set(w.id, t);
    const acct = accounts.get(w.id) || {};
    const a = { n: ++alertSeq, at: Date.now(), acct: w.id, who: acct.label || "", id: String(n.id || ""), name: String(n.name || n.id || "An add-on").slice(0, 60),
      title: String(n.title || "").slice(0, 90), body: String(n.body || "").slice(0, 300), kind: /^(ok|warn|bad|info)$/.test(n.kind) ? n.kind : "info", important: !!n.important, tag: String(n.tag || "").slice(0, 40), read: false };
    if (a.tag) { const i = alerts.findIndex((x) => x.acct === a.acct && x.id === a.id && x.tag === a.tag); if (i >= 0) alerts.splice(i, 1); }
    const seen = tabs.seen(w.id) && (() => { const host = tabs.hostOf(w.id); return host && !host.isDestroyed() && host.isFocused(); })();
    if (seen) a.read = true;
    alerts.push(a); if (alerts.length > 100) alerts.shift();
    const muted = settings.alertsMute && settings.alertsMute[a.id];
    if (settings.alerts !== "off" && !muted && (!seen || (a.important && settings.alerts === "all"))) desktopAlert(a);
    changed();
  }
  const shownAlerts = new Map();   // (Windows forgets an alert if nothing holds on to it: these are held till clicked or closed)
  function desktopAlert(a) {
    try {
      if (!Notification.isSupported()) return;
      const hide = settings.alertsPrivate;
      const title = (a.who ? a.who + " · " : "") + (hide ? a.name : (a.title || a.name));
      const body = hide ? I18N.T("Something happened. Open the client to see.") : (a.body || (a.title ? a.name : ""));
      const note = new Notification({ title, body, icon: ICON, silent: !a.important, urgency: a.important ? "critical" : "normal" });
      note.on("click", () => { shownAlerts.delete(a.n); readAlerts(a.acct); if (games.get(a.acct)) tabs.choose(a.acct); else showHome("farm"); });
      note.on("close", () => shownAlerts.delete(a.n));
      note.on("failed", () => shownAlerts.delete(a.n));
      shownAlerts.set(a.n, note);
      if (shownAlerts.size > 20) shownAlerts.delete(shownAlerts.keys().next().value);
      note.show();
      const host = tabs.hostOf(a.acct);
      if (host && !host.isDestroyed() && !host.isFocused()) host.flashFrame(true);
    } catch (e) { /* no alerts on this computer */ }
  }
  function readAlerts(acct) { let n = 0; for (const a of alerts) if (!a.read && (!acct || a.acct === acct)) { a.read = true; n++; } if (n) changed(); }
  toolsQuit = () => tools && tools.quitting();
  // (v0.19) the farm's studio as a pack, for anyone who turns it on (studiopack.js)
  // (BCC_STUDIO_BASE: a test can serve a pack from this computer; only ever a local address)
  const studioBase = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/$/.test(process.env.BCC_STUDIO_BASE || "") ? process.env.BCC_STUDIO_BASE : undefined;
  const studioPack = createStudioPack({ dir: dataDir, base: studioBase });
  tools = createTools({ tabs, settings: () => settings, save: () => saveSettings(), onChange: () => changed(), event: (text) => logbook.event(null, "studio", text),
    home: makeHome, showHome: (t) => showHome(t), icon: ICON, pack: studioPack });
  // with the pack on, a look for a newer one a minute after starting and then twice a day; a newer one comes by itself
  const studioPackTick = async () => { if (studioPack.current() && settings.studioFrom !== "farm") { const r = await studioPack.check(); if (r.ok && r.newer) await tools.getPack(); else changed(); } };
  setTimeout(() => studioPackTick().catch(() => {}), 60000);
  setInterval(() => studioPackTick().catch(() => {}), 12 * 3600000);

  // ── the Mac's menu bar (v0.3) ──
  // A Mac app without one has no Edit menu, and then ⌘C / ⌘V / ⌘A do nothing in the game's chat box. Electron's stand-in
  // menu would reload the client's own window on ⌘R. So: the usual Mac menus, with the client's own keys. Those keys are
  // also read by each tab (gamewin.js, tools.js), which runs first and has the last say, so nothing happens twice.
  if (PF.isMac) {
    const target = () => {
      const f = BrowserWindow.getFocusedWindow();
      const id = f && f !== home ? tabs.poppedIds().find((i) => tabs.hostOf(i) === f) : tabs.active;
      if (!id || id === "home") return null;
      const v = tabs.view(id);
      return v && !v.webContents.isDestroyed() ? { id, wc: v.webContents } : null;
    };
    const onTab = (fn) => () => { const t = target(); if (t) fn(t); };
    const own = (label, accelerator, click) => ({ label, accelerator, registerAccelerator: false, click });
    // (v0.18) made again when the client's language changes
    appMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: "BC Client", submenu: [
        { role: "about" }, { type: "separator" },
        { label: I18N.T("Settings…"), accelerator: "Cmd+,", click: () => showHome("settings") },
        { type: "separator" }, { role: "services" }, { type: "separator" },
        { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
      { label: I18N.T("File"), submenu: [
        own(I18N.T("Home"), "", () => showHome()),
        { label: I18N.T("Studio pages"), click: () => showHome("studio") },
        { type: "separator" }, { role: "close" }] },
      { role: "editMenu" },
      { label: I18N.T("View"), submenu: [
        own(I18N.T("Reload this tab"), "Cmd+R", onTab((t) => { const w = games.get(t.id); if (w) games.reload(w, { why: "Reloaded by hand." }); else t.wc.reload(); })),
        { type: "separator" },
        own(I18N.T("Zoom in"), "Cmd+=", onTab((t) => t.wc.setZoomLevel(Math.min(4, t.wc.getZoomLevel() + 0.5)))),
        own(I18N.T("Zoom out"), "Cmd+-", onTab((t) => t.wc.setZoomLevel(Math.max(-4, t.wc.getZoomLevel() - 0.5)))),
        own(I18N.T("Actual size"), "Cmd+0", onTab((t) => t.wc.setZoomLevel(0))),
        { type: "separator" }, { role: "togglefullscreen" },
        own(I18N.T("Developer tools"), "Alt+Cmd+I", onTab((t) => t.wc.toggleDevTools()))] },
      { label: I18N.T("Tabs"), submenu: [
        own(I18N.T("Next tab"), "Ctrl+Tab", () => tabs.key({ type: "keyDown", key: "Tab", control: true, shift: false })),
        own(I18N.T("Previous tab"), "Ctrl+Shift+Tab", () => tabs.key({ type: "keyDown", key: "Tab", control: true, shift: true })),
        own(I18N.T("Home"), "Cmd+1", () => showHome())] },
      { role: "windowMenu" },
      { role: "help", submenu: [{ label: I18N.T("Make a bug report"), click: () => showHome("report") }] },
    ]));
    appMenu();
  }
  // (a Mac keeps an app running with its window shut; clicking it in the Dock brings Home back)
  app.on("activate", () => { if (!home || home.isDestroyed()) showHome(); });

  function snapshot() {
    return {
      client: { version: VERSION, electron: process.versions.electron, chrome: process.versions.chrome, data: dataDir, smoke: SMOKE },
      gpu: state.gpu, power: powerNow, fits: fitsStats ? fitsStats() : [],
      settings, canEncrypt: accounts.canEncrypt(), platform: PF.info({ noKeyring: accounts.noKeyring() }),
      uiLang: uiLang || uiLangNow(), uiFrom, gameLang: settings.gameLang || "",
      game: { ...state.game, lastSeen: settings.lastGameVersion },
      accounts: accounts.all().map((a) => {
        const w = games.get(a.id);
        return { ...a, clashes: clashesFor(a, w), live: w ? { open: true, safe: w.safe, ver: w.ver, screen: w.status.screen || "", room: w.status.room || "", member: w.status.member || 0,
          name: w.status.name || "", connected: !!w.status.connected, mem: w.mem, cpu: w.cpu, heap: w.status.heap || 0, heapMax: w.status.heapMax || 0, hung: !!w.hungAt, crashes: w.crashes.length,
          injected: w.injected, skipped: w.skipped, cost: games.heaviest(w), menu: w.menu.length, commands: w.menu.map((m) => ({ id: m.id, addonName: m.addonName, caption: m.caption })),
          loginPaused: w.login.paused, fusam: w.fusam || null, ext: w.ext || [], fps: w.fps, off: [...w.off], popped: tabs.popped(a.id), seen: tabs.seen(a.id), provided: w.provided || [] } : { open: false } };
      }),
      tabs: tabsState(), chatWin: !!(chatWin && !chatWin.isDestroyed()),
      toolTabs: toolTabs(), studio: tools ? tools.state() : null,
      alerts: alerts.slice(-60), unread: alerts.reduce((m, a) => { if (!a.read) m[a.acct] = (m[a.acct] || 0) + 1; return m; }, {}),
      quickButtons: Object.fromEntries(accounts.all().map((a) => { const w = games.get(a.id); return [a.id, w ? Q.buttonsFor(settings.quick, { acct: a.id, ext: w.ext || [], fusam: !!(w.fusam && !w.safe) }) : []]; })),
      addons: addons.all().map((x) => ({ ...x, path: x.path || "" })),
      catalog: addons.catalog(),
      events: logbook.events(null, 80),
      compat: state.compat,
    };
  }

  // ── (v0.9) the chat panel: lines in from the games, out to the pages; its own window (chatWin: up by netWin) ──
  function chatPages() { const out = []; if (home && !home.isDestroyed()) out.push(home.webContents); if (chatWin && !chatWin.isDestroyed() && !chatWin.webContents.isLoading()) out.push(chatWin.webContents); return out; }
  function chatIn(w, b) {
    const fresh = chatStore.add(w.id, b, { log: settings.chat.log });
    if (b && b.me && b.me.member) servers.signedIn(w.id);   // (v0.10) its server, and the servers it's in
    if (!fresh.length && !("people" in b) && !("me" in b) && !("room" in b)) return;
    const d = { msgs: fresh, ...chatStore.meta(w.id) };
    for (const wc of chatPages()) wc.send("L:chat", w.id, d);
  }
  function openChatWin(acct) {
    if (chatWin && !chatWin.isDestroyed()) { if (chatWin.isMinimized()) chatWin.restore(); chatWin.show(); chatWin.focus(); return true; }
    const b = settings.chatBounds && typeof settings.chatBounds === "object" ? settings.chatBounds : {};
    const me = chatWin = new BrowserWindow({ width: b.width || 460, height: b.height || 720, x: b.x, y: b.y, minWidth: 300, minHeight: 320, title: "BC Client chat", backgroundColor: "#17131a",
      autoHideMenuBar: true, icon: ICON, webPreferences: { preload: path.join(__dirname, "../launcher/preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    me.setMenu(null);
    const pick = typeof acct === "string" && acct.length <= 80 && accounts.raw(acct) ? acct : "";
    me.loadFile(path.join(__dirname, "../launcher/chat.html"), pick ? { query: { acct: pick } } : undefined);
    me.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
    me.webContents.on("will-navigate", (e) => e.preventDefault());
    const keep = () => { try { if (!me.isDestroyed() && !me.isMinimized()) { settings.chatBounds = me.getNormalBounds(); saveSettings(); } } catch (e) { /* fine */ } };
    me.on("resize", keep); me.on("move", keep);
    me.on("closed", () => { if (chatWin === me) chatWin = null; chatShowing.win = ""; chatFillSync(); changed(); });
    changed();
    return true;
  }

  // ── the page's messages (game windows) ──────────────────────────
  ipcMain.on("bcc:boot", (e, href, fusamDevice) => { try { e.returnValue = games.boot(e.sender, String(href || ""), typeof fusamDevice === "string" ? fusamDevice : ""); } catch (err) { console.error(err); e.returnValue = { ok: false }; } });
  ipcMain.on("bcc:status", (e, s) => games.status(e.sender, s));
  // (v0.9.2) a game page's prompt() box (prompt.js): only from a game tab; the page waits for the answer
  ipcMain.on("bcc:prompt", (e, message, value) => {
    if (!games.fromSender(e.sender)) { e.returnValue = null; return; }
    require("./prompt").ask(games.hostFor(e.sender), String(message || ""), String(value || "")).then((v) => { e.returnValue = typeof v === "string" ? v : null; }, () => { e.returnValue = null; });
  });
  ipcMain.on("bcc:cost", (e, c) => games.cost(e.sender, c));
  ipcMain.on("bcc:hooks", (e, h) => games.hooks(e.sender, h));
  ipcMain.on("bcc:log", (e, x) => games.log(e.sender, x));
  ipcMain.on("bcc:menu", (e, list) => games.menu(e.sender, list));
  ipcMain.on("bcc:ext", (e, list) => games.ext(e.sender, list));
  ipcMain.on("bcc:provided", (e, list) => games.provided(e.sender, list));
  // the drawn body's fits, one store for every account (fitstore.js); a new one is told to the other games
  const fits = createFitStore(path.join(dataDir, "fits"));
  fitsFlush = () => fits.flush(); fitsStats = () => fits.stats();
  let fitsNewT = null; const fitsNewFrom = new Set();
  ipcMain.handle("bcc:fits", (e, op, stamp, a, b) => {
    const w = games.fromSender(e.sender); if (!w) return null;
    stamp = String(stamp || "");
    if (op === "list") return fits.list(stamp, Number(a) || 0);
    if (op === "get") { const r = fits.get(stamp, String(a || "")); return r ? { ...r, png: r.png ? new Uint8Array(r.png) : null } : null; }
    if (op === "put") {
      const ok = fits.put(stamp, a, b);
      if (ok) { fitsNewFrom.add(w.id); if (!fitsNewT) fitsNewT = setTimeout(() => { fitsNewT = null; const from = new Set(fitsNewFrom); fitsNewFrom.clear(); for (const o of games.all()) if (!from.has(o.id) || from.size > 1) games.send(o, "fits-new", { stamp }); }, 3000); }
      return ok;
    }
    if (op === "touch") { fits.touch(stamp, Array.isArray(a) ? a.map(String) : []); return true; }
    if (op === "clear") { fits.clear(stamp); return true; }
    if (op === "stats") return fits.stats();
    return null;
  });
  ipcMain.on("bcc:notify", (e, n) => games.notify(e.sender, n));
  ipcMain.on("bcc:chat", (e, b) => games.chat(e.sender, b));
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
  // the home window may ask anything below; a popped-out game's own bar only a few things, and only about its own game
  const BAR_ASKS = new Set(["state", "stage", "tab-menu", "pop-in", "quick", "show-home", "close", "reload", "tab"]);
  const CHAT_ASKS = new Set(["state", "chat-get", "chat-send", "chat-search", "chat-prefs", "chat-dock", "chat-folder", "tab", "srv-list", "srv-get", "srv-host", "srv-stop", "srv-join", "srv-do", "srv-dm", "media-find",
    "srv-ticket", "srv-share", "srv-fetch", "srv-door", "srv-tunnel-get", "srv-tunnel-check", "srv-tunnel-remove", "relay-get", "relay-set", "relay-test", "relay-remove", "tr-langs", "tr-get", "tr-cancel", "tr-drop", "tr-text", "tr-spotter", "tr-others", "tr-key-info", "tr-key-set", "tr-key-test"]);
  const L = (name, fn) => ipcMain.handle("L:" + name, async (e, ...a) => {
    if (home && !home.isDestroyed() && e.sender === home.webContents) return fn(...a);
    if (chatWin && !chatWin.isDestroyed() && e.sender === chatWin.webContents) { if (CHAT_ASKS.has(name)) return fn(...a); throw new Error("the chat window can't ask that"); }
    const mine = tabs.barFor(e.sender);
    if (mine && BAR_ASKS.has(name)) {
      if (name !== "state" && name !== "stage" && name !== "show-home" && a[0] !== mine) throw new Error("a window's bar only speaks for its own game");
      return fn(...a);
    }
    throw new Error("not from the client's own pages");
  });
  // (the stage is said by the page itself, so it needs the sender)
  ipcMain.handle("L:stage", (e, r) => { tabs.stage(e.sender, r); return true; });
  L("tab", (id) => { tabs.choose(String(id || "home")); return true; });
  L("cover", (on) => { tabs.cover(!!on); return true; });
  L("show-home", (tab, acct) => { showHome(tab || "", acct || ""); return true; });
  L("tab-menu", (id) => { const w = games.get(id); if (w) games.tabMenu(w, tabs.hostOf(id)); else toolMenu(id); return true; });
  L("pop-out", (id) => { if (accounts.raw(id)) accounts.update(id, { popped: true }); tabs.popOut(id); return true; });
  L("pop-in", (id) => { if (accounts.raw(id)) accounts.update(id, { popped: false }); tabs.popIn(id); return true; });
  // the strip's +: open an account (or a studio page)
  L("open-menu", () => {
    const closed = accounts.all().filter((a) => !games.get(a.id));
    const tpl = closed.length ? closed.map((a) => ({ label: I18N.T("Open {0}", a.label.replace(/&/g, "&&")), click: () => games.open(a.id) }))
      .concat([{ label: I18N.T("In safe mode (no add-ons)"), submenu: closed.map((a) => ({ label: a.label.replace(/&/g, "&&"), click: () => games.open(a.id, { safe: true }) })) }])
      : [{ label: accounts.all().length ? I18N.T("Every account is open") : I18N.T("No accounts yet: add one on Home"), enabled: false }];
    const tools = toolMenuItems();
    if (tools.length) tpl.push({ type: "separator" }, ...tools);
    tpl.push({ type: "separator" }, { label: I18N.T("Accounts on Home…"), click: () => showHome("accounts") });
    Menu.buildFromTemplate(tpl).popup({ window: makeHome() });
    return true;
  });
  const toolMenuItems = () => (tools ? tools.menuItems() : []);
  L("tab-close", (id) => { const w = games.get(id); if (w) games.askClose(w); else closeTool(id); return true; });
  const toolMenu = (id) => { if (tools) tools.toolMenu(id); };
  // the quick bar: a button pressed over one game (or its hotkey)
  async function runQuick(acctId, buttonId) {
    const w = games.get(acctId); if (!w) return { ok: false, why: "that game isn't open" };
    const a = Q.actionFor(settings.quick, buttonId, { acct: acctId });
    if (!a) return { ok: false, why: "there's no such button any more" };
    if (a.client) {
      if (a.client.kind === "url") { shell.openExternal(a.client.url).catch(() => {}); return { ok: true }; }
      if (a.client.kind === "tab") { if (games.get(a.client.acct)) tabs.choose(a.client.acct); else if (accounts.raw(a.client.acct)) await games.open(a.client.acct); else return { ok: false, why: "that account isn't in the client any more" }; return { ok: true }; }
      if (a.client.kind === "tool") return openTool(a.client.tool);
      return { ok: false, why: "unknown button" };
    }
    const r = await games.ask(w, "quick", { q: a.page }, 15000);
    try { if (!w.wc.isDestroyed()) w.wc.focus(); } catch (e) { /* fine */ }
    return r || { ok: false, why: "the game didn't answer (is it still loading?)" };
  }
  const openTool = (tool) => (tools ? tools.openTool(tool) : Promise.resolve({ ok: false, why: "not ready yet" }));
  L("studio-open", (tool) => openTool(String(tool || "")));
  L("studio-start", () => tools.ensure());
  L("studio-stop", () => tools.stop());
  L("studio-restart", () => tools.restart());
  L("studio-folder", () => tools.pickFolder());
  L("studio-folder-clear", () => { settings.studioFolder = ""; saveSettings(); changed(); return true; });
  L("studio-pack-get", () => tools.getPack());
  L("studio-pack-check", async () => { const r = await studioPack.check(); changed(); return r; });
  L("studio-pack-remove", () => tools.removePack());
  L("studio-from", (v) => tools.setFrom(String(v || "")));
  L("studio-data-open", () => { const d = studioPack.dataDir(); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); return true; });
  // the Farm page: change an add-on's setting, or press one of its buttons, in one game (through the add-on's own set())
  L("provider-set", async (acctId, id, key, value) => {
    const w = games.get(String(acctId || "")); if (!w) return { ok: false, why: "that game isn't open" };
    const r = await games.ask(w, "provider", { id: String(id || ""), what: "set", key: String(key || ""), value: typeof value === "object" ? null : value }, 10000);
    return r || { ok: false, why: "the game didn't answer" };
  });
  L("provider-act", async (acctId, id, name) => {
    const w = games.get(String(acctId || "")); if (!w) return { ok: false, why: "that game isn't open" };
    const r = await games.ask(w, "provider", { id: String(id || ""), what: "act", name: String(name || "") }, 10000);
    return r || { ok: false, why: "the game didn't answer" };
  });
  L("alerts-read", (acctId) => { readAlerts(acctId ? String(acctId) : ""); return true; });
  L("alerts-mute", (id, on) => { settings.alertsMute = settings.alertsMute || {}; if (on) settings.alertsMute[String(id).slice(0, 40)] = true; else delete settings.alertsMute[String(id)]; saveSettings(); changed(); return true; });
  L("quick", (acctId, buttonId) => runQuick(String(acctId || ""), String(buttonId || "")));
  L("quick-config", (q) => { settings.quick = Q.clean(q); saveSettings(); changed(); return settings.quick; });
  L("quick-kinds", () => ({ kinds: Q.KINDS, room: Q.ROOM, screens: Q.SCREENS, tools: Q.TOOLS }));
  L("state", () => snapshot());
  L("acct-add", (f) => { const a = accounts.add(f || {}); changed(); return a; });
  L("acct-update", (id, f) => { const a = accounts.update(id, f || {}); if (a && typeof f.fullSpeed === "boolean") games.setFullSpeed(id, f.fullSpeed); changed(); return a; });
  L("acct-password", async (id, pw) => { const r = await accounts.setPassword(id, typeof pw === "string" ? pw : ""); changed(); return r; });
  L("acct-remove", (id, forget) => { const w = games.get(id); if (w) games.close(w); const ok = accounts.remove(id); if (ok && forget) { addons.gmForget(id); logbook.forget(id); session.fromPartition("persist:acct-" + id).clearStorageData().catch(() => {}); } changed(); return ok; });
  L("acct-move", (id, dir) => { accounts.move(id, dir); changed(); });
  L("open", (id, o) => games.open(id, o || {}).then(() => true));
  L("reload", (id, o) => { const w = games.get(id); return w ? games.reload(w, { ...(o || {}), why: (o && o.safe) ? "Reloaded in safe mode." : "Reloaded from the home window." }).then(() => true) : false; });
  L("focus", (id) => { const w = games.get(id); if (w) tabs.choose(id); return !!w; });
  L("close", (id) => { const w = games.get(id); if (w) games.askClose(w); return !!w; });
  // (v0.8) what clashes among a set of add-ons for an account, while you're still ticking them (nothing's saved)
  L("clash-check", (acctId, ids) => { const a = accounts.get(acctId); if (!a || !Array.isArray(ids)) return []; return clashesFor({ ...a, addons: ids.filter((x) => typeof x === "string") }, games.get(acctId)); });
  L("addon-known", async (id) => { const a = await addons.installKnown(id); changed(); return a; });
  L("addon-url", async (url) => { const a = await addons.installUrl(url); changed(); return a; });
  L("addon-file", async () => {
    const r = await dialog.showOpenDialog(home, { title: I18N.T("Add an add-on from a file"), properties: ["openFile"], filters: [{ name: I18N.T("Userscripts"), extensions: ["js"] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const a = addons.installFile(r.filePaths[0]); changed(); return a;
  });
  // (v0.4) a look first, then in: a link or a bookmarklet, a file (picked, or dropped on the window), or pasted code
  L("addon-look", (text) => addons.inspect({ text: String(text || "") }));
  L("addon-look-file", async (p) => {
    if (!p) {
      const r = await dialog.showOpenDialog(home, { title: I18N.T("Add an add-on from a file"), properties: ["openFile"], filters: [{ name: I18N.T("Userscripts"), extensions: ["js", "mjs"] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      p = r.filePaths[0];
    }
    return addons.inspect({ file: String(p) });
  });
  L("addon-look-code", (code) => addons.inspect({ code: String(code == null ? "" : code) }));
  L("addon-add", async (token, opts) => { const a = await addons.confirm(token, opts); changed(); return a; });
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
    for (const k of Object.keys(DEFAULTS)) if (k !== "studioFolder" && k in (f || {}) && typeof f[k] === typeof DEFAULTS[k]) settings[k] = f[k];   // (the farm folder only through its own picker)
    if (!H.SITES[settings.site]) settings.site = "elementfx";
    if (!/^(tabs|windows)$/.test(settings.openIn)) settings.openIn = "tabs";
    if (![0, 15, 30, 60].includes(settings.bgFps)) settings.bgFps = 60;
    if (!/^(high|low|auto|off)$/.test(settings.gpu)) settings.gpu = "high";
    settings.boost = settings.boost !== false;
    if (!/^(all|away|off)$/.test(settings.alerts)) settings.alerts = "all";
    if (!(Number.isInteger(settings.studioPort) && settings.studioPort >= 1024 && settings.studioPort <= 65535)) settings.studioPort = 4780;
    if (!/^(|farm|pack)$/.test(settings.studioFrom)) settings.studioFrom = "";
    if (settings.uiLang && !I18N.LANGS.includes(settings.uiLang)) settings.uiLang = "";
    saveSettings(); games.confAll(); uiLangNow(); changed(); return settings;
  });
  L("game-check", () => gameCheck());
  // (v0.9) the chat panel's asks
  L("chat-get", (acct) => (accounts.get(String(acct || "")) ? chatStore.get(String(acct)) : { msgs: [], people: [], me: null, room: "" }));
  L("chat-send", async (acct, o) => {
    const w = games.get(String(acct || "")); if (!w) return { ok: false, why: "that account's game isn't open" };
    o = o && typeof o === "object" ? o : {};
    const kind = /^(room|whisper|beep)$/.test(o.kind) ? o.kind : "room";
    const r = await games.ask(w, "chat-say", { kind, to: Number(o.to) || 0, text: String(o.text || "").slice(0, 1000), withRoom: !!settings.chat.withRoom }, 8000);
    return r && typeof r === "object" ? { ok: !!r.ok, why: String(r.why || "").slice(0, 200) } : { ok: false, why: "the game didn't answer" };
  });
  L("chat-search", (acct, q) => chatStore.search(String(acct || ""), String(q || "").slice(0, 100), { days: settings.chat.keepDays }));
  // (v0.11) YouTube's player won't play in a page with no web address of its own (the client's pages are files) unless the
  // app says who it is, the way YouTube asks apps to: its app id as the Referer. Only for YouTube's player, only from here.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["https://www.youtube-nocookie.com/*"] }, (d, cb) => {
    if (!d.requestHeaders.Referer && !d.requestHeaders.referer) d.requestHeaders.Referer = "https://club.bcclient.app/";
    cb({ requestHeaders: d.requestHeaders });
  });
  // (v0.11) a film's own file from a RedGIFs, Pixeldrain or archive.org link, asked of that site (no cookies, nothing about who)
  const mediaSes = session.fromPartition("bcc-media");
  async function mediaGet(url, opt, read) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10000);
    try {
      const r = await mediaSes.fetch(url, Object.assign({ signal: ac.signal, credentials: "omit", cache: "no-store", redirect: "follow" }, opt));
      if (!r.ok && r.status !== 206) { try { r.body && r.body.cancel(); } catch (e) { /* fine */ } const e = new Error("not ok"); e.status = r.status; throw e; }
      return await read(r);
    } finally { clearTimeout(t); }
  }
  const finder = require("./mediafind").createFinder({
    getJson: (url) => mediaGet(url, { headers: { Accept: "application/json" } }, (r) => r.json()),
    getText: (url) => mediaGet(url, {}, async (r) => (await r.text()).slice(0, 2000000)),
    // (what kind of file a link is: two bytes asked for, the rest left)
    sniff: (url) => mediaGet(url, { headers: { Range: "bytes=0-1" } }, async (r) => { const out = { type: r.headers.get("content-type") || "", url: r.url }; try { r.body && r.body.cancel(); } catch (e) { /* fine */ } return out; }),
  });
  L("media-find", (url, opt) => finder.find(String(url || "").slice(0, 600), { sniff: !!(opt && opt.sniff) }));
  // (v0.10) player-hosted chat servers
  L("srv-list", (acct) => ({ list: servers.list(String(acct || "")), hosting: servers.hosting(String(acct || "")) }));
  L("srv-get", (acct, hostMn) => servers.get(String(acct || ""), Number(hostMn)));
  L("srv-host", (acct, name) => servers.host(String(acct || ""), String(name || "")));
  L("srv-stop", (acct, forget) => servers.stopHosting(String(acct || ""), !!forget));
  L("srv-join", (acct, hostMn, note) => servers.join(String(acct || ""), Number(hostMn), String(note || "")));
  L("srv-do", (acct, hostMn, m) => servers.act(String(acct || ""), Number(hostMn), m && typeof m === "object" ? m : null));
  L("srv-dm", (acct, hostMn, to, text) => servers.sendDm(String(acct || ""), Number(hostMn), Number(to), String(text || "")));
  // (v0.14) the second way in, for every server this client hosts: on or off, its port, an address of the host's own
  // (v0.15) translating: the languages (got or not), getting or removing one, a line in another language in yours
  const pairOk = (p) => (typeof p === "string" && TR_PAIR.test(p) ? p : "");
  // (v0.18) the player's own keys (DeepL, Microsoft), locked away apart from the settings the pages see
  const trKeys = require("./trkeys").createTrKeys(dataDir, safeStorage);
  const online = require("../translate/online.js").createOnline({ keyOf: (k) => trKeys.get(k) });
  L("tr-langs", () => translator.langs());
  L("tr-get", (pair) => translator.get(pairOk(pair)));
  L("tr-cancel", (pair) => translator.cancel(pairOk(pair)));
  L("tr-drop", (pair) => translator.drop(pairOk(pair)));
  // (v0.17) online (Google) unless the player picked this computer; a line's language can be one outside the list online
  L("tr-text", (text, from, to) => {
    const t = String(text || "").slice(0, 1000), into = TR_LANG.ok(to) ? to : "en";
    const how = (settings.chat.translate || {}).how;
    if (how === "local") return translator.translate(t, TR_LANG.ok(from) ? from : "", into);
    return online.translate(t, typeof from === "string" && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(from) ? from : "", into, how === "deepl" || how === "microsoft" ? how : "google");
  });
  // (v0.18) the player's own keys: which are set (their last four letters only), setting or clearing one, a test line
  const trKind = (k) => (k === "deepl" || k === "microsoft" ? k : "");
  L("tr-key-info", () => trKeys.info());
  L("tr-key-set", (kind, key, region) => (trKind(kind) ? trKeys.set(kind, String(key || "").slice(0, 200), String(region || "").slice(0, 40)) : { ok: false, why: "no such translator" }));
  L("tr-key-test", (kind) => (trKind(kind) ? online.test(kind) : { ok: false, why: "no such translator" }));
  // (v0.17) Firefox's language spotter, for the panel to start where it is: its two files, from the client's own folder
  let spotter = null;
  L("tr-spotter", () => { if (!spotter) { const d = path.join(__dirname, "../translate/fasttext"); spotter = { wasm: fs.readFileSync(path.join(d, "fasttext_wasm.wasm")), model: fs.readFileSync(path.join(d, "lid.176.ftz")) }; } return spotter; });
  // (v0.17) other translators this account has on (the client's own add-ons, and its FUSAM picks): they translate what
  // goes through the game's chat box too, so a line sent translated from here would be translated again
  L("tr-others", (acctId) => {
    const a = accounts.get(String(acctId || "")); if (!a) return [];
    const ids = new Set(["cats", "liko-mat"]), urls = new Set(catalog.addons.filter((c) => ids.has(c.id)).map((c) => c.url));
    const on = (a.addons || []).map((id) => addons.get(id)).filter((x) => x && (ids.has(x.id) || urls.has(x.url))).map((x) => x.name);
    const w = games.get(a.id), f = (a.addons || []).includes("fusam") ? (w && w.fusam ? [...(w.fusam.account || []), ...(w.fusam.device || [])] : a.fusamAccount || []) : [];
    if (f.includes("CATS") && !on.some((n) => /CATS/.test(n))) on.push("CATS (Chat Auto Translator, in FUSAM)");
    return [...new Set(on)];
  });
  L("srv-door", (o) => (o && typeof o === "object" ? servers.doorSet({ on: o.on, port: o.port, addr: o.addr, tunnel: o.tunnel }) : servers.doorGet()));
  // (v0.20) Cloudflare's program for the tunnel: the panel asks the player before "get" (it names the file, where it's
  // from and its size), and the download is checked against GitHub's checksum
  L("srv-tunnel-get", () => servers.tunnelGet());
  L("srv-tunnel-check", () => servers.tunnelCheck());
  L("srv-tunnel-remove", () => servers.tunnelRemove());
  // (v0.21) the relay: what's kept (never the secret or password), setting it, testing it, taking it away
  L("relay-get", () => relay.info());
  L("relay-set", async (o) => {
    o = o && typeof o === "object" ? o : {};
    const r = await relay.set({ kind: String(o.kind || "").slice(0, 20), ...(o.id !== undefined ? { id: String(o.id).slice(0, 80) } : {}), ...(o.secret !== undefined ? { secret: String(o.secret).slice(0, 300) } : {}),
      ...(o.urls !== undefined ? { urls: String(o.urls).slice(0, 900) } : {}), ...(o.user !== undefined ? { user: String(o.user).slice(0, 130) } : {}), ...(o.password !== undefined ? { password: String(o.password).slice(0, 260) } : {}) });
    servers.relayChanged();
    return r;
  });
  L("relay-test", async () => { const r = await servers.relayProbe(); return { ...r, info: relay.info() }; });
  L("relay-remove", (kind) => { const r = relay.remove(String(kind || "")); servers.relayChanged(); return r; });
  // (v0.13) sharing your own files. The page never names a file on this computer: it gets a one-time ticket for one the
  // person picked in the file box or dropped (the preload makes that ticket from the real file, which a page's own
  // script can't make up), or sends the bytes of a picture they pasted.
  const picked = new Map();
  const ticket = (p) => {
    const t = Date.now(); for (const [k, v] of picked) if (t - v.at > 600000) picked.delete(k);
    const k = require("node:crypto").randomBytes(9).toString("hex"); picked.set(k, { p, at: t });
    let size = 0; try { size = fs.statSync(p).size; } catch (e) { /* the share says */ }
    return { ticket: k, name: path.basename(p), size };
  };
  L("srv-ticket", (p) => (typeof p === "string" && p && path.isAbsolute(p) ? ticket(p) : null));
  L("srv-share", (acct, hostMn, src) => {
    src = src && typeof src === "object" ? src : {};
    if (typeof src.ticket === "string") {
      const t = picked.get(src.ticket); picked.delete(src.ticket);
      if (!t) return { ok: false, why: "pick the file again" };
      return servers.share(String(acct || ""), Number(hostMn), { path: t.p });
    }
    if (src.data instanceof Uint8Array && src.data.length) return servers.share(String(acct || ""), Number(hostMn), { data: src.data, name: String(src.name || "").slice(0, 120) });
    return { ok: false, why: "nothing to share" };
  });
  L("srv-fetch", (acct, hostMn, id) => servers.fetchFile(String(acct || ""), Number(hostMn), String(id || "")));
  L("chat-prefs", (p) => { settings.chat = chatClean({ ...settings.chat, ...(p && typeof p === "object" ? p : {}) }); saveSettings(); chatFillSync(); changed(); return settings.chat; });
  ipcMain.handle("L:chat-showing", (e, acct) => {
    const id = typeof acct === "string" && accounts.get(acct) ? acct : "";
    if (home && !home.isDestroyed() && e.sender === home.webContents) chatShowing.home = id;
    else if (chatWin && !chatWin.isDestroyed() && e.sender === chatWin.webContents) chatShowing.win = id;
    else throw new Error("only the chat panels say what they show");
    chatFillSync();
    return true;
  });
  L("chat-pop", (acct) => openChatWin(acct));
  L("chat-dock", () => { settings.chat = chatClean({ ...settings.chat, dock: true }); saveSettings(); if (chatWin && !chatWin.isDestroyed()) chatWin.close(); changed(); const hw = makeHome(); if (hw.isMinimized()) hw.restore(); hw.show(); hw.focus(); return true; });
  L("chat-folder", (acct) => { const f = chatStore.folder(acct ? String(acct) : ""); fs.mkdirSync(f, { recursive: true }); shell.openPath(f); return true; });
  L("compat-run", (o) => runCompat(o || {}));
  L("report", (acctId, o = {}) => {
    const a = accounts.get(acctId) || {}, w = games.get(acctId);
    const st = w ? w.status : {};
    const compat = state.compat ? compatFor(state.compat, w) : "";
    return Report.build({
      client: { version: VERSION }, system: { electron: process.versions.electron, chrome: process.versions.chrome, os: `${os.type()} ${os.release()} (${os.arch()})` },
      status: st, safe: w ? w.safe : false, injected: w ? w.injected : [], skipped: w ? w.skipped : [], mods: w && w.hooks ? w.hooks.mods : [], fusam: w ? w.fusam : null, clashes: a.id ? clashesFor(a, w) : [],
      memMB: w ? w.mem : 0, errors: logbook.errors(acctId, o.errors || 40), crashes: logbook.crashes(acctId, 6), events: logbook.events(acctId, 20),
      cost: w ? games.heaviest(w) : [], compat, about: o.about || "", hide: o.hide !== false, names: [a.name, st.name, a.label, a.loginName].filter(Boolean),
    });
  });
  L("save-text", async (text, name) => {
    const r = await dialog.showSaveDialog(home, { title: I18N.T("Save the report"), defaultPath: path.join(app.getPath("documents"), name || "bc-bug-report.md"), filters: [{ name: I18N.T("Text"), extensions: ["md", "txt"] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(text)); return r.filePath;
  });
  L("copy", (text) => { clipboard.writeText(String(text)); return true; });
  L("open-external", (url) => { if (/^https:\/\//i.test(String(url))) shell.openExternal(String(url)); return true; });
  L("open-data", () => shell.openPath(dataDir));
  // start the client again (a new graphics card choice is read at start-up): asks first if any game is signed in
  L("restart", async () => {
    const signedIn = games.all().filter((w) => w.status.member);
    if (signedIn.length && !THROWAWAY) {
      const r = await dialog.showMessageBox(home, { type: "question", buttons: [I18N.T("Restart"), I18N.T("Not now")], defaultId: 0, cancelId: 1, title: "BC Client",
        message: I18N.T("Restart the client?"), detail: I18N.T.n(signedIn.length, "{1} is signed in. Restarting signs out of the game; the client opens your games again if you've set them to.", "{1} are signed in. Restarting signs out of the game; the client opens your games again if you've set them to.", signedIn.map((w) => (accounts.get(w.id) || {}).label || I18N.T("A game")).join(", ")) });
      if (r.response !== 0) return false;
    }
    if (home && !home.isDestroyed()) home.__sure = true;
    app.relaunch(); app.quit();
    return true;
  });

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

  // ── power: which card draws, and the tab you're looking at first in line for the processor ──
  // The card's name comes from the home page itself (the same drawing the games get).
  async function readCard() {
    // (each step on its own: a Linux without a usable card (WSL, a test machine, a blocked driver) won't describe its
    // graphics at all, and then the client says it draws on the processor instead of saying nothing, v0.3)
    try { await app.getGPUInfo("complete"); } catch (e) { /* fine: the feature list below still answers */ }
    try { const f = app.getGPUFeatureStatus(); state.gpu.accel = { canvas: f["2d_canvas"], webgl: f.webgl, compositing: f.gpu_compositing, video: f.video_decode }; } catch (e) { /* fine */ }
    try {
      if (home && !home.isDestroyed()) state.gpu.card = String(await home.webContents.executeJavaScript("(() => { const c = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'); if (!c) return ''; const e = c.getExtension('WEBGL_debug_renderer_info'); const r = String(e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : c.getParameter(c.RENDERER)); const m = /ANGLE \\([^,]+, ([^(]+?)\\s*(\\(|Direct|$)/.exec(r); return m ? m[1].trim() : r; })()")).slice(0, 120);
    } catch (e) { /* fine: below */ }
    if (!state.gpu.card) state.gpu.card = "no graphics card it can use: drawing on the processor";
    changed();
  }
  setTimeout(readCard, 4000);
  // every few seconds: the games you can see get "above normal" priority, the rest normal; the graphics process too
  const prio = new Map();
  // (Mac and Linux: only an administrator may raise a priority, so it's Windows only)
  function setPrio(pid, p) { if (!PF.isWin || !pid || prio.get(pid) === p) return; try { os.setPriority(pid, p); prio.set(pid, p); } catch (e) { prio.set(pid, p); } }
  function powerTick() {
    const P = os.constants.priority;
    let anySeen = false;
    for (const w of games.all()) {
      if (w.wc.isDestroyed()) continue;
      const seen = tabs.seen(w.id); anySeen = anySeen || seen;
      setPrio(w.wc.getOSProcessId(), settings.boost && seen ? P.PRIORITY_ABOVE_NORMAL : P.PRIORITY_NORMAL);
    }
    const m = app.getAppMetrics();
    const gpu = m.find((x) => x.type === "GPU");
    if (gpu) setPrio(gpu.pid, settings.boost && anySeen ? P.PRIORITY_ABOVE_NORMAL : P.PRIORITY_NORMAL);
    powerNow = { total: Math.round(m.reduce((s, x) => s + (x.memory ? x.memory.workingSetSize : 0), 0) / 1024), gpuMem: gpu && gpu.memory ? Math.round(gpu.memory.workingSetSize / 1024) : 0, gpuCpu: gpu && gpu.cpu ? Math.round(gpu.cpu.percentCPUUsage * 10) / 10 : 0 };
  }
  setInterval(powerTick, 3000);

  // ── timers ───────────────────────────────────────────────────────
  if (LANGSHOTS) {
    require("./langshots").run({ app, accounts, makeHome, home: () => home, outDir: LANGSHOTS, dataDir, langs: I18N.LANGS, getPack: () => tools.getPack(),
      setLang: (c) => { settings.uiLang = c; uiLangNow(); changed(); } });
  } else if (GUIDE) {
    require("./guide").run({ app, games, accounts, gameCheck, showHome, home: () => home, dataDir, outDir: GUIDE, tabs });
  } else if (DEMO) {
    require("./demo").run({ app, games, accounts, addons, logbook, runCompat, gameCheck, showHome, home: () => home, dataDir, outDir: DEMO, tabs, tools, settings: () => settings });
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
    require("./smoke").run({ app, games, accounts, addons, logbook, runCompat, gameCheck, settings: () => settings, state, dataDir, tabs, runQuick, home: () => home, tools, farm: { alerts: () => alerts }, chat: { get: (id) => chatStore.get(id), win: () => chatWin }, servers, translator });
  }

  app.on("second-instance", () => { makeHome(); const h = home; if (h.isMinimized()) h.restore(); h.show(); h.focus(); });
}).catch(startFailed);

// (0.12.3) a start that fails before the window is up says why and quits. It used to stay running with no window, and
// starting it again only knocked on that stuck copy, so nothing ever opened.
function startFailed(e) {
  const why = String((e && (e.stack || e.message)) || e);
  console.error("BC Client couldn't start: " + why);
  if (home && !home.isDestroyed()) return;
  if (!THROWAWAY) { try { dialog.showErrorBox(I18N.T("BC Client couldn't start"), I18N.T("Something went wrong while it was starting:\n\n{0}\n\nStarting it again may help. If it keeps happening, a screenshot of this helps whoever looks after your client fix it.", why.slice(0, 1500))); } catch (e2) { /* fine */ } }
  app.exit(1);
}

app.on("window-all-closed", () => { flushAll(); try { if (chatFlush) chatFlush(); } catch (e) { /* fine */ } app.quit(); });
app.on("before-quit", () => { flushAll(); try { if (chatFlush) chatFlush(); } catch (e) { /* fine */ } try { if (serversFlush) serversFlush(); } catch (e) { /* fine */ } try { if (translateStop) translateStop(); } catch (e) { /* fine */ } try { if (fitsFlush) fitsFlush(); } catch (e) { /* fine */ } try { if (toolsQuit) toolsQuit(); } catch (e) { /* fine */ } });
