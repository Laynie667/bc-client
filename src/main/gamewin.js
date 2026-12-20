// The game windows: one per account, each with its own storage (signed in separately), never slowed down when it's
// in the background, watched for crashes, hangs and memory, signed back in and walked back to its room when it has
// to be reloaded.
"use strict";
const ICON_PATH = require("node:path").join(__dirname, "../../build/icon.png");
const ICON = require("node:fs").existsSync(ICON_PATH) ? ICON_PATH : undefined;
const path = require("node:path");
const { BrowserWindow, Menu, shell, dialog, app, session, Notification } = require("electron");
const H = require("./hosts");
const { attribute } = require("./logbook");
const { fusamPicks } = require("./addons");
const FUSAM_NAME = /^[\w.-]{1,40}$/;

const KEEP_PERMS = new Set(["notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen", "pointerLock", "keyboardLock"]);

function createGameWindows(ctx) {
  // ctx: { accounts, addons, logbook, settings(), agentCode(), clientVersion, gameVersion(site) -> "R135", onChange(), onHooks(acct, h), showHome(tab, acct) }
  const wins = new Map();         // account id -> the window's state
  const byContents = new Map();   // webContents id -> the same
  const sessionsReady = new Set();
  let askSeq = 0;
  const asks = new Map();

  const label = (w) => {
    const a = ctx.accounts.get(w.id) || {}, s = w.status || {};
    const who = s.member ? ` — ${s.name || a.name || "?"} (#${s.member})` : "";
    return `${a.label || "BC"}${who}${s.room ? " · " + s.room : ""}${w.safe ? " · SAFE MODE (no add-ons)" : ""} — BC Client`;
  };
  const setTitle = (w) => { if (!w.win.isDestroyed()) w.win.setTitle(label(w)); };
  const say = (title, body) => { try { if (Notification.isSupported()) new Notification({ title, body }).show(); } catch (e) { /* fine */ } };

  function readySession(acctId) {
    const part = "persist:acct-" + acctId;
    const ses = session.fromPartition(part);
    if (sessionsReady.has(part)) return ses;
    sessionsReady.add(part);
    ses.setPermissionRequestHandler((wc, perm, cb, details) => {
      if (KEEP_PERMS.has(perm)) return cb(true);
      if (perm === "media") {
        const w = byContents.get(wc.id);
        const kinds = (details && details.mediaTypes || []).join(" and ") || "microphone or camera";
        dialog.showMessageBox(w ? w.win : null, { type: "question", buttons: ["Allow", "Don't allow"], defaultId: 1, cancelId: 1,
          title: "BC Client", message: `Something in the game wants your ${kinds}.`, detail: "That's usually an add-on (voice or video). Allow it this time?" })
          .then((r) => cb(r.response === 0)).catch(() => cb(false));
        return;
      }
      cb(false);
    });
    ses.setPermissionCheckHandler((wc, perm) => KEEP_PERMS.has(perm));
    return ses;
  }

  function ask(w, type, data, ms = 10000) {
    return new Promise((resolve) => {
      const id = "a" + (++askSeq);
      const t = setTimeout(() => { asks.delete(id); resolve(null); }, ms);
      asks.set(id, (v) => { clearTimeout(t); resolve(v); });
      send(w, type, { ...data, ask: id });
    });
  }
  function send(w, type, data) { if (w && !w.win.isDestroyed()) w.win.webContents.send("bcc:event", type, data); }

  // ── opening ──────────────────────────────────────────────────────
  async function open(acctId, { safe = false } = {}) {
    const a = ctx.accounts.raw(acctId); if (!a) return null;
    let w = wins.get(acctId);
    if (w && !w.win.isDestroyed()) {
      if (w.safe !== safe) return reload(w, { safe, why: safe ? "Reopened in safe mode." : "Reopened with add-ons." });
      if (w.win.isMinimized()) w.win.restore();
      w.win.show(); w.win.focus();
      return w;
    }
    const ver = await ctx.gameVersion(a.site);
    if (!ver) { dialog.showErrorBox("BC Client", "I couldn't reach the game's site. Is this computer online?"); return null; }
    readySession(acctId);
    const b = a.bounds || {};
    const win = new BrowserWindow({
      width: b.width || 1280, height: b.height || 820, x: b.x, y: b.y, minWidth: 640, minHeight: 420, show: false,
      backgroundColor: "#000000", title: "BC Client", autoHideMenuBar: !ctx.settings().menuBar,
      icon: ICON,
      webPreferences: {
        partition: "persist:acct-" + acctId,
        preload: path.join(__dirname, "../game/preload.js"),
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        backgroundThrottling: a.fullSpeed === false,
        spellcheck: true,
      },
    });
    if (b.maximized) win.maximize();
    w = { id: acctId, win, safe, ver, url: H.gameUrl(a.site, ver), status: {}, lastRoom: "", menu: [], gm: {}, injected: [], skipped: [],
      crashes: [], restore: null, login: { tries: 0, at: 0, paused: false }, autoLoginDone: false, mem: 0, cost: [], hooks: null, opened: Date.now() };
    wins.set(acctId, w); byContents.set(win.webContents.id, w);
    wire(w);
    buildMenu(w);
    win.once("ready-to-show", () => win.show());
    win.loadURL(w.url);
    ctx.logbook.event(acctId, "open", `Opened ${ver}${safe ? " in safe mode" : ""}.`);
    ctx.onChange();
    return w;
  }

  async function reload(w, { safe, why, restore } = {}) {
    if (!w || w.win.isDestroyed()) return null;
    if (typeof safe === "boolean") w.safe = safe;
    if (restore) w.restore = restore;
    const a = ctx.accounts.raw(w.id);
    const ver = await ctx.gameVersion(a.site) || w.ver;
    w.ver = ver; w.url = H.gameUrl(a.site, ver);
    w.status = {}; w.menu = []; w.injected = []; w.skipped = []; w.login.tries = 0; w.login.paused = false;
    buildMenu(w); setTitle(w);
    if (why) ctx.logbook.event(w.id, "reload", why);
    w.win.loadURL(w.url);
    ctx.onChange();
    return w;
  }

  // ── what each window watches ────────────────────────────────────
  function wire(w) {
    const wc = w.win.webContents;
    wc.on("console-message", (e) => {
      const msg = e.message, level = e.level;
      if (level === "error" && /^Uncaught /.test(msg)) return;   // (the helper sends those itself, with the stack)
      if (/^Electron Security Warning/.test(msg)) return;          // (about the game's site, not about you: noise)
      const src = e.sourceId || "";
      ctx.logbook.console(w.id, { level, msg, src, line: e.lineNumber, who: level === "error" || level === "warning" ? attribute({ src, msg }, ctx.addons.sources(), H.isGameHost) : "" });
    });
    wc.on("render-process-gone", (_e, d) => gone(w, d));
    wc.on("unresponsive", () => hung(w));
    wc.on("responsive", () => { if (w.hungAt) ctx.logbook.event(w.id, "hang", `The game came back after ${Math.round((Date.now() - w.hungAt) / 1000)} s stuck.`); w.hungAt = 0; clearTimeout(w.hangTimer); });
    wc.on("did-fail-load", (_e, code, desc, url, main) => {
      if (!main || code === -3) return;   // (-3: the load was replaced by another, which is fine)
      w.failLoads = (w.failLoads || 0) + 1;
      const wait = Math.min(60, 5 * w.failLoads);
      ctx.logbook.event(w.id, "offline", `The game's page didn't load (${desc}). Trying again in ${wait} s.`);
      clearTimeout(w.retryTimer); w.retryTimer = setTimeout(() => reload(w), wait * 1000);
    });
    wc.on("did-finish-load", () => { w.failLoads = 0; });
    wc.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
    wc.on("will-navigate", (e, url) => { if (!H.isGameHost(url)) { e.preventDefault(); openOutside(url); } });
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown") return;
      if (input.key === "F5" || (input.control && !input.shift && input.key.toLowerCase() === "r")) { e.preventDefault(); reload(w, { why: "Reloaded by hand." }); }
      else if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) { e.preventDefault(); wc.toggleDevTools(); }
      else if (input.key === "F11") { e.preventDefault(); w.win.setFullScreen(!w.win.isFullScreen()); }
    });
    w.win.on("page-title-updated", (e) => e.preventDefault());
    w.win.on("close", () => {
      w.closing = true;
      try { ctx.accounts.bounds(w.id, { ...w.win.getNormalBounds(), maximized: w.win.isMaximized() }); } catch (e) { /* fine */ }
    });
    w.win.on("closed", () => {
      clearTimeout(w.hangTimer); clearTimeout(w.retryTimer);
      wins.delete(w.id); byContents.delete(w.contentsId);
      ctx.logbook.event(w.id, "close", "Closed.");
      ctx.onChange();
    });
    w.contentsId = wc.id;
  }

  function openOutside(url) {
    if (!/^https?:\/\//i.test(String(url))) return;
    shell.openExternal(url).catch(() => { /* fine */ });
  }

  // ── crashes and hangs ───────────────────────────────────────────
  function heaviest(w) {
    const by = new Map();
    for (const pub of w.cost) for (const r of pub.rows) by.set(r.mod, (by.get(r.mod) || 0) + r.ms);
    const span = w.cost.reduce((s, p) => s + p.span, 0) || 1;
    return [...by].filter(([m]) => m !== "(the game)").map(([mod, ms]) => ({ mod, perMin: Math.round(ms / span * 60000) })).sort((a, b) => b.perMin - a.perMin).slice(0, 4);
  }

  function gone(w, d) {
    if (w.closing || d.reason === "clean-exit") return;
    const now = Date.now(), wasHang = w.killedForHang;
    w.killedForHang = false;
    const room = w.status.room || w.lastRoom;
    ctx.logbook.crash(w.id, { reason: wasHang ? "stuck, so the client restarted it" : d.reason, exitCode: d.exitCode, mem: w.mem, heap: w.status.heap || 0, heavy: heaviest(w), ver: w.ver, safe: w.safe, inRoom: !!room });
    w.crashes = w.crashes.filter((t) => now - t < 10 * 60000); w.crashes.push(now);
    const restore = room ? { room, until: now + 15 * 60000, tries: 0 } : { room: "", until: now + 15 * 60000, tries: 0 };
    const S = ctx.settings();
    if (!S.crashReload) {
      ctx.logbook.event(w.id, "crash", `The game crashed (${d.reason}). Reloading by itself is off.`);
      say("BC Client", `${ctx.accounts.get(w.id).label}: the game crashed (${d.reason}).`);
      return;
    }
    if (w.crashes.length >= 3) {
      ctx.logbook.event(w.id, "crash", `Crashed ${w.crashes.length} times in 10 minutes. Stopped reloading by itself.`);
      const a = ctx.accounts.get(w.id), heavy = heaviest(w);
      dialog.showMessageBox(w.win, { type: "warning", title: "BC Client", buttons: ["Reload", "Reload in safe mode", "Leave it"], defaultId: 1, cancelId: 2,
        message: `${a.label} has crashed ${w.crashes.length} times in 10 minutes.`,
        detail: (heavy.length ? `The busiest add-ons just before: ${heavy.map((h) => h.mod).join(", ")}.\n\n` : "") +
          "Safe mode opens the game with no add-ons at all. If it holds up there, one of them is the trouble. The Health tab has more." })
        .then((r) => { if (r.response === 0) reload(w, { restore, why: "Reloaded after the crashes." }); else if (r.response === 1) reload(w, { safe: true, restore, why: "Reloaded in safe mode after the crashes." }); })
        .catch(() => { /* fine */ });
      return;
    }
    ctx.logbook.event(w.id, "crash", wasHang ? "The game was stuck, so the client restarted it." : `The game crashed (${d.reason}${w.mem ? ", " + w.mem + " MB" : ""}). Reloading.`);
    setTimeout(() => reload(w, { restore }), w.crashes.length === 1 ? 1500 : 6000);
  }

  function hung(w) {
    if (w.hungAt) return;
    w.hungAt = Date.now();
    ctx.onChange();
    const s = ctx.settings().hangReloadSec;
    clearTimeout(w.hangTimer);
    if (!s) return;
    w.hangTimer = setTimeout(() => {
      if (!w.hungAt || w.win.isDestroyed()) return;
      w.killedForHang = true; w.hungAt = 0;
      try { w.win.webContents.forcefullyCrashRenderer(); } catch (e) { reload(w); }
    }, s * 1000);
  }

  // ── memory, every 15 seconds ────────────────────────────────────
  setInterval(() => {
    if (!wins.size) return;
    const byPid = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
    const S = ctx.settings();
    for (const w of wins.values()) {
      if (w.win.isDestroyed()) continue;
      const m = byPid.get(w.win.webContents.getOSProcessId());
      w.mem = m && m.memory ? Math.round(m.memory.workingSetSize / 1024) : 0;
      if (S.memWarnMB && w.mem > S.memWarnMB && (!w.memWarned || Date.now() - w.memWarned > 3600000)) {
        w.memWarned = Date.now();
        const heavy = heaviest(w);
        const text = `This window is using ${(w.mem / 1024).toFixed(1)} GB.${heavy.length ? " Busiest add-ons: " + heavy.map((h) => h.mod).join(", ") + "." : ""} A reload clears it.`;
        ctx.logbook.event(w.id, "memory", text);
        send(w, "toast", { text: "BC Client: " + text });
      }
    }
    ctx.onChange();
  }, 15000);

  // ── from the page ───────────────────────────────────────────────
  function boot(sender, href, fusamDevice) {
    const w = byContents.get(sender.id);
    if (!w || !H.isGameHost(href) || !/\/BondageClub\//i.test(href)) return { ok: false };
    const a = ctx.accounts.raw(w.id) || {};
    const ids = w.safe ? [] : (a.addons || []);
    // FUSAM's picks: "this device" ones from the window's own storage (always current), the account's own from what
    // the page told us last time (they only show once you've signed in)
    const device = fusamPicks(fusamDevice), account = Array.isArray(a.fusamAccount) ? a.fusamAccount : [];
    w.fusam = ids.includes("fusam") ? { device, account, loaded: {}, warned: [] } : null;
    const { entries, tokens, skipped } = ctx.addons.forPage(ids, href, ctx.clientVersion, { fusamPicks: [...device, ...account] });
    const gm = {};
    for (const id of Object.keys(tokens)) gm[id] = w.gm[id] = w.gm[id] || ctx.addons.gmLoad(w.id, id);
    w.injected = entries.map((x) => { const ad = ctx.addons.get(x.id) || {}; return { id: x.id, name: x.name, version: ad.version || "" }; });
    w.skipped = skipped;
    for (const s of skipped) ctx.logbook.event(w.id, "addon", `${s.name} wasn't loaded: ${s.why}.`);
    return { ok: true, agent: ctx.agentCode(), addons: entries, tokens, gm, early: true };
  }

  function status(sender, s) {
    const w = byContents.get(sender.id); if (!w || !s || typeof s !== "object") return;
    const was = w.status; w.status = s;
    if (s.room) { w.lastRoom = s.room; }
    if (s.member) ctx.accounts.learn(w.id, { member: s.member, name: s.name, room: s.room });
    if (was.ver !== s.ver && s.ver) ctx.onGameVersion(s.ver);
    if (was.room !== s.room || was.member !== s.member || was.screen !== s.screen) setTitle(w);
    if (w.fusam && s.fusam && typeof s.fusam === "object") fusamSeen(w, s.fusam);
    signIn(w).catch(() => { /* fine */ });
    ctx.onChange();
  }

  // what FUSAM says it loaded; and the account's own FUSAM picks, kept for the next time the window opens
  function fusamSeen(w, f) {
    const loaded = {};
    for (const [k, v] of Object.entries(f.loaded && typeof f.loaded === "object" ? f.loaded : {}).slice(0, 200)) if (FUSAM_NAME.test(k)) loaded[k] = String(v).slice(0, 20);
    w.fusam.loaded = loaded;
    if (Array.isArray(f.account)) {
      const acct = f.account.filter((x) => typeof x === "string" && FUSAM_NAME.test(x)).slice(0, 200);
      if (JSON.stringify(acct) !== JSON.stringify(w.fusam.account)) { w.fusam.account = acct; ctx.accounts.setFusam(w.id, acct); }
    }
    // picked in FUSAM after the window opened, while the client loads it too: two copies this time; say so, once
    for (const x of w.injected) {
      const ad = ctx.addons.get(x.id);
      if (!ad || !ad.fusamId || !loaded[ad.fusamId] || w.fusam.warned.includes(x.id)) continue;
      w.fusam.warned.push(x.id);
      const text = `${ad.name} is switched on in FUSAM and in the client, so it loaded twice this time. From the next reload, only FUSAM's copy loads.`;
      ctx.logbook.event(w.id, "addon", text);
      send(w, "toast", { text: "BC Client: " + text });
    }
  }

  async function signIn(w) {
    const s = w.status, a = ctx.accounts.raw(w.id); if (!a) return;
    const onLogin = s.screen === "Login", onRelog = s.screen === "Relog";
    if (!onLogin && !onRelog) {
      if (s.member) { if (w.login.tries) ctx.logbook.event(w.id, "relog", w.login.kind === "relog" ? "Signed back in after a drop." : "Signed in."); w.login.tries = 0; w.login.paused = false; rejoin(w); }
      return;
    }
    if (!s.connected || s.loginBusy || s.queue >= 0) return;
    if (!a.secret || !a.loginName) return;
    const fresh = w.restore && Date.now() < w.restore.until;
    const wanted = onRelog ? a.autoRelog : (a.autoRelog && fresh) || (a.autoLogin && !w.autoLoginDone);
    if (!wanted || w.login.paused) return;
    if (Date.now() - w.login.at < 20000) return;
    if (w.login.tries > 0 && /InvalidNamePassword/.test(s.loginError)) {
      w.login.paused = true;
      ctx.logbook.event(w.id, "relog", "The saved password didn't work, so the client stopped trying. Type it again in the account's settings.");
      say("BC Client", `${a.label}: the saved password didn't work.`);
      return;
    }
    if (w.login.tries >= 3) { w.login.paused = true; ctx.logbook.event(w.id, "relog", "Three tries to sign in didn't take. The client stopped trying."); return; }
    if (!H.isGameHost(w.win.webContents.getURL())) return;
    const cred = await ctx.accounts.secretFor(w.id); if (!cred) return;
    w.login.tries++; w.login.at = Date.now(); w.login.kind = onRelog ? "relog" : "login";
    if (onLogin) w.autoLoginDone = true;
    await ask(w, "login", { name: cred.name, pw: cred.pw });
  }

  function rejoin(w) {
    const a = ctx.accounts.raw(w.id), r = w.restore;
    if (!r) return;
    if (!a || a.rejoin === false || !r.room || Date.now() > r.until) { w.restore = null; return; }
    if (w.status.room) { if (w.status.room === r.room) ctx.logbook.event(w.id, "rejoin", `Back in ${r.room}.`); w.restore = null; return; }
    if (!/^(MainHall|ChatSearch)$/.test(w.status.screen)) return;
    if (r.tries >= 3 || Date.now() - (r.at || 0) < 15000) return;
    r.tries++; r.at = Date.now();
    ask(w, "join", { room: r.room }).catch(() => { /* fine */ });
  }

  // ── the window's menu ───────────────────────────────────────────
  function buildMenu(w) {
    const groups = new Map();
    for (const m of w.menu) { const g = groups.get(m.addonName) || []; g.push(m); groups.set(m.addonName, g); }
    const addonItems = [...groups].map(([name, items]) => ({ label: name.replace(/&/g, "&&"), submenu: items.map((m) => ({ label: m.caption.replace(/&/g, "&&"), click: () => send(w, "menu", { id: m.id }) })) }));
    const tpl = [
      { label: "&Game", submenu: [
        { label: "Reload", accelerator: "CmdOrCtrl+R", registerAccelerator: false, click: () => reload(w, { why: "Reloaded by hand." }) },
        w.safe ? { label: "Reload with add-ons", click: () => reload(w, { safe: false, why: "Reloaded with add-ons." }) }
          : { label: "Reload in safe mode (no add-ons)", click: () => reload(w, { safe: true, why: "Reloaded in safe mode." }) },
        { type: "separator" },
        { label: "Full screen", accelerator: "F11", registerAccelerator: false, click: () => w.win.setFullScreen(!w.win.isFullScreen()) },
        { label: "Zoom in", accelerator: "CmdOrCtrl+=", click: () => w.win.webContents.setZoomLevel(w.win.webContents.getZoomLevel() + 0.5) },
        { label: "Zoom out", accelerator: "CmdOrCtrl+-", click: () => w.win.webContents.setZoomLevel(w.win.webContents.getZoomLevel() - 0.5) },
        { label: "Actual size", accelerator: "CmdOrCtrl+0", click: () => w.win.webContents.setZoomLevel(0) },
        { type: "separator" },
        { label: "The client's home", click: () => ctx.showHome("accounts") },
        { label: "Developer tools", accelerator: "F12", registerAccelerator: false, click: () => w.win.webContents.toggleDevTools() },
        { type: "separator" },
        { label: "Close", accelerator: "CmdOrCtrl+W", click: () => w.win.close() },
      ] },
      { label: "&Add-ons", submenu: addonItems.length ? addonItems.concat([{ type: "separator" }, { label: "Manage add-ons…", click: () => ctx.showHome("addons", w.id) }])
        : [{ label: w.safe ? "Safe mode: no add-ons" : "No add-on menu commands", enabled: false }, { type: "separator" }, { label: "Manage add-ons…", click: () => ctx.showHome("addons", w.id) }] },
      { label: "&Help", submenu: [
        { label: "Make a bug report from this window…", click: () => ctx.showHome("report", w.id) },
        { label: "Health (memory, crashes, add-on costs)", click: () => ctx.showHome("health", w.id) },
        { label: "Update check", click: () => ctx.showHome("update", w.id) },
      ] },
    ];
    w.win.setMenu(Menu.buildFromTemplate(tpl));
  }

  // ── ipc from the page (wired by main.js) ────────────────────────
  return {
    open, reload, boot, status,
    get: (id) => wins.get(id) || null,
    all: () => [...wins.values()],
    fromSender: (sender) => byContents.get(sender.id) || null,
    answer(ask, v) { const f = asks.get(ask); if (f) { asks.delete(ask); f(v); } },
    menu(sender, list) { const w = byContents.get(sender.id); if (!w || !Array.isArray(list)) return; w.menu = list.slice(0, 200).filter((m) => m && typeof m.id === "string").map((m) => ({ id: m.id, addon: String(m.addon), addonName: String(m.addonName || m.addon), caption: String(m.caption).slice(0, 120) })); buildMenu(w); },
    cost(sender, c) { const w = byContents.get(sender.id); if (!w || !c || !Array.isArray(c.rows)) return; w.cost.push(c); if (w.cost.length > 4) w.cost.shift(); ctx.onChange(); },
    hooks(sender, h) { const w = byContents.get(sender.id); if (!w || !h) return; w.hooks = h; ctx.onHooks(w.id, h); },
    log(sender, e) {
      const w = byContents.get(sender.id); if (!w || !e) return;
      const who = attribute({ src: e.src, stack: e.stack, msg: e.msg }, ctx.addons.sources(), H.isGameHost);
      ctx.logbook.console(w.id, { level: "error", msg: (e.kind === "rejection" ? "Unhandled promise: " : "") + e.msg, src: e.src, stack: e.stack, who });
    },
    gmSet(sender, id, k, json) { const w = byContents.get(sender.id); if (!w || typeof id !== "string") return; const v = w.gm[id] = w.gm[id] || ctx.addons.gmLoad(w.id, id); v[k] = json; ctx.addons.gmWrite(w.id, id, v); },
    gmDel(sender, id, k) { const w = byContents.get(sender.id); if (!w || !w.gm[id]) return; delete w.gm[id][k]; ctx.addons.gmWrite(w.id, id, w.gm[id]); },
    send, heaviest, setTitle, buildMenu,
    rebuildMenus() { for (const w of wins.values()) { w.win.setAutoHideMenuBar(!ctx.settings().menuBar); w.win.setMenuBarVisibility(!!ctx.settings().menuBar); } },
    setFullSpeed(id, on) { const w = wins.get(id); if (w && !w.win.isDestroyed()) w.win.webContents.setBackgroundThrottling(!on); },
  };
}

module.exports = { createGameWindows };
