// The games: one per account, each with its own storage (signed in separately), shown as a tab in the client's window
// or popped out into a window of its own, never slowed down when you're not looking at it, watched for crashes, hangs
// and memory, signed back in and walked back to its room when it has to be reloaded.
"use strict";
const PF = require("./platform");
const path = require("node:path");
const { WebContentsView, Menu, shell, dialog, app, session, Notification } = require("electron");
const H = require("./hosts");
const { attribute } = require("./logbook");
const { fusamPicks } = require("./addons");
const { T } = require("../launcher/i18n.js");
const FUSAM_NAME = /^[\w.-]{1,40}$/;

// (fileSystem: a folder the player picks themselves in the folder box, e.g. the farm bot's book backups. Refused, the
// pick never stuck, Dec 25)
const KEEP_PERMS = new Set(["notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen", "pointerLock", "keyboardLock", "fileSystem"]);

function createGameWindows(ctx) {
  // ctx: { accounts, addons, logbook, tabs, settings(), agentCode(), clientVersion, gameVersion(site) -> "R135",
  //        onChange(), onHooks(acct, h), showHome(tab, acct), onGameVersion(ver), onQuick(w) }
  const WATCHER = "farm-watcher";   // (Dec 26) the farm's recorder, offered in every tab's menu (catalog id)
  const wins = new Map();         // account id -> its game's state
  const byContents = new Map();   // webContents id -> the same
  const sessionsReady = new Set();
  let askSeq = 0;
  const asks = new Map();

  const alive = (w) => w && w.wc && !w.wc.isDestroyed();
  const label = (w) => {
    const a = ctx.accounts.get(w.id) || {}, s = w.status || {};
    const who = s.member ? ` — ${s.name || a.name || "?"} (#${s.member})` : "";
    return `${a.label || "BC"}${who}${s.room ? " · " + s.room : ""}${w.safe ? " · " + T("SAFE MODE (no add-ons)") : ""} — BC Client`;
  };
  const setTitle = () => ctx.tabs.titleNow();
  const say = (title, body) => { try { if (Notification.isSupported()) new Notification({ title, body }).show(); } catch (e) { /* fine */ } };
  const hostOf = (w) => ctx.tabs.hostOf(w.id);

  function readySession(acctId) {
    const part = "persist:acct-" + acctId;
    const ses = session.fromPartition(part);
    if (sessionsReady.has(part)) return ses;
    sessionsReady.add(part);
    ses.setPermissionRequestHandler((wc, perm, cb, details) => {
      if (KEEP_PERMS.has(perm)) return cb(true);
      if (perm === "media") {
        const w = byContents.get(wc.id);
        const types = (details && details.mediaTypes || []).map((k) => (k === "audio" ? T("audio") : k === "video" ? T("video") : k));
        const kinds = (types.length && types.reduce((a, b) => T("{0} and {1}", a, b))) || T("microphone or camera");
        dialog.showMessageBox(w ? hostOf(w) : null, { type: "question", buttons: [T("Allow"), T("Don't allow")], defaultId: 1, cancelId: 1,
          title: "BC Client", message: T("Something in the game wants your {0}.", kinds), detail: T("That's usually an add-on (voice or video). Allow it this time?") })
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
  function send(w, type, data) { if (alive(w)) w.wc.send("bcc:event", type, data); }

  // ── opening ──────────────────────────────────────────────────────
  async function open(acctId, { safe = false, select = true, popped } = {}) {
    const a = ctx.accounts.raw(acctId); if (!a) return null;
    let w = wins.get(acctId);
    if (alive(w)) {
      if (w.safe !== safe) return reload(w, { safe, why: safe ? "Reopened in safe mode." : "Reopened with add-ons." });
      if (select) ctx.tabs.choose(acctId);
      return w;
    }
    const ver = await ctx.gameVersion(a.site);
    if (!ver) {
      // (a box that doesn't hold everything up: the old one stopped the whole client, every other open tab with it, until
      // someone pressed OK, and on a test machine nobody ever does)
      ctx.logbook.event(acctId, "open", "Couldn't open: the game's site didn't answer.");
      if (!ctx.quiet) dialog.showMessageBox({ type: "warning", title: "BC Client", message: T("I couldn't reach the game's site."),
        detail: T("Is this computer online? The site sometimes drops out for a minute, so try again shortly.") }).catch(() => {});
      ctx.onChange();
      return null;
    }
    readySession(acctId);
    const view = new WebContentsView({
      webPreferences: {
        partition: "persist:acct-" + acctId,
        preload: path.join(__dirname, "../game/preload.js"),
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        backgroundThrottling: a.fullSpeed === false,
        spellcheck: true,
      },
    });
    view.setBackgroundColor("#000000");
    w = { id: acctId, view, wc: view.webContents, safe, ver, url: H.gameUrl(a.site, ver), status: {}, lastRoom: "", menu: [], gm: {}, injected: [], skipped: [],
      crashes: [], restore: null, login: { tries: 0, at: 0, paused: false }, autoLoginDone: false, mem: 0, cpu: 0, cost: [], hooks: null, opened: Date.now(),
      off: new Set(), ext: [], fps: null };
    wins.set(acctId, w); byContents.set(w.wc.id, w);
    wire(w);
    const pop = typeof popped === "boolean" ? popped : (a.popped === true || ctx.settings().openIn === "windows");
    ctx.tabs.add(acctId, view, { kind: "game", popped: pop, select });
    w.wc.loadURL(w.url);
    ctx.logbook.event(acctId, "open", `Opened ${ver}${safe ? " in safe mode" : ""}${pop ? " in its own window" : ""}.`);
    ctx.onChange();
    return w;
  }

  async function reload(w, { safe, why, restore } = {}) {
    if (!alive(w)) return null;
    if (typeof safe === "boolean") w.safe = safe;
    if (restore) w.restore = restore;
    const a = ctx.accounts.raw(w.id);
    const ver = await ctx.gameVersion(a.site) || w.ver;
    w.ver = ver; w.url = H.gameUrl(a.site, ver);
    w.status = {}; w.menu = []; w.injected = []; w.skipped = []; w.ext = []; w.fps = null; w.login.tries = 0; w.login.paused = false;
    setTitle();
    if (why) ctx.logbook.event(w.id, "reload", why);
    w.wc.loadURL(w.url);
    ctx.onChange();
    return w;
  }

  // close a game for good (its tab, or its own window)
  function close(w) {
    if (!alive(w)) return false;
    w.closing = true;
    ctx.tabs.remove(w.id);
    try { w.wc.close(); } catch (e) { /* already going */ }
    return true;
  }

  // ── what each game watches ──────────────────────────────────────
  function wire(w) {
    const wc = w.wc;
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
    // (v0.9.3) a blank window an add-on writes into itself (LSCG's camera opens its photo that way, and it got nothing):
    // a small window of the client's own over the game's, with nothing of the client's in it; every other link opens
    // in your own browser, as before
    wc.setWindowOpenHandler(({ url }) => {
      if (url === "about:blank" || url === "") {
        const host = hostOf(w);
        return { action: "allow", overrideBrowserWindowOptions: { parent: host && !host.isDestroyed() ? host : undefined, width: 560, height: 800, autoHideMenuBar: true,
          backgroundColor: "#211b25", title: "BC Client", webPreferences: { preload: path.join(__dirname, "../game/blank-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      }
      openOutside(url); return { action: "deny" };
    });
    wc.on("did-create-window", (child) => {
      try { child.setMenu(null); } catch (e) { /* fine */ }
      child.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
      child.webContents.on("will-navigate", (e, url) => { e.preventDefault(); openOutside(url); });
    });
    wc.on("will-navigate", (e, url) => { if (!H.isGameHost(url)) { e.preventDefault(); openOutside(url); } });
    wc.on("before-input-event", (e, input) => {
      if (ctx.tabs.key(input)) { e.preventDefault(); return; }
      if (input.type !== "keyDown") return;
      const k = String(input.key || "").toLowerCase();
      const m = PF.mod(input);   // (Ctrl, or ⌘ on a Mac)
      if (input.key === "F5" || (m && !input.shift && !input.alt && k === "r")) { e.preventDefault(); reload(w, { why: "Reloaded by hand." }); }
      else if (PF.devtools(input)) { e.preventDefault(); wc.toggleDevTools(); }
      else if (input.key === "F11" || (PF.isMac && input.meta && input.control && input.code === "KeyF")) { e.preventDefault(); const h = hostOf(w); if (h) h.setFullScreen(!h.isFullScreen()); }
      else if (m && (k === "=" || k === "+")) { e.preventDefault(); wc.setZoomLevel(wc.getZoomLevel() + 0.5); }
      else if (m && k === "-") { e.preventDefault(); wc.setZoomLevel(wc.getZoomLevel() - 0.5); }
      else if (m && k === "0") { e.preventDefault(); wc.setZoomLevel(0); }
      else if (ctx.onKey && ctx.onKey(w, input)) e.preventDefault();
    });
    wc.on("destroyed", () => {
      clearTimeout(w.hangTimer); clearTimeout(w.retryTimer); clearTimeout(w.killTimer);
      if (wins.get(w.id) === w) wins.delete(w.id);
      byContents.delete(w.contentsId);
      if (ctx.tabs.has(w.id)) ctx.tabs.remove(w.id);
      ctx.logbook.event(w.id, "close", "Closed.");
      ctx.onChange();
    });
    w.contentsId = wc.id;
  }

  function openOutside(url) {
    if (!/^https?:\/\//i.test(String(url))) return;
    shell.openExternal(url).catch(() => { /* fine */ });
  }

  // frames for a tab nobody can see: from the client's setting (0: the browser's own way), never for an account set to
  // slow down in the background
  function pumpMs(a) { const fps = Number(ctx.settings().bgFps); return a && a.fullSpeed === false || !(fps > 0) ? 0 : Math.round(1000 / Math.min(120, fps)); }
  function confAll() { for (const w of wins.values()) send(w, "conf", { pumpMs: pumpMs(ctx.accounts.raw(w.id)) }); }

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
      say("BC Client", T("{0}: the game crashed ({1}).", ctx.accounts.get(w.id).label, d.reason));
      return;
    }
    if (w.crashes.length >= 3) {
      ctx.logbook.event(w.id, "crash", `Crashed ${w.crashes.length} times in 10 minutes. Stopped reloading by itself.`);
      const a = ctx.accounts.get(w.id), heavy = heaviest(w);
      dialog.showMessageBox(hostOf(w), { type: "warning", title: "BC Client", buttons: [T("Reload"), T("Reload in safe mode"), T("Leave it")], defaultId: 1, cancelId: 2,
        message: T.n(w.crashes.length, "{1} has crashed {0} time in 10 minutes.", "{1} has crashed {0} times in 10 minutes.", a.label),
        detail: (heavy.length ? T("The busiest add-ons just before: {0}.", heavy.map((h) => h.mod).join(", ")) + "\n\n" : "") +
          T("Safe mode opens the game with no add-ons at all. If it holds up there, one of them is the trouble. The Health tab has more.") })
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
      if (!w.hungAt || !alive(w)) return;
      w.killedForHang = true; w.hungAt = 0;
      crash(w);
    }, s * 1000);
  }

  // Ends a game page for good, so it can be reloaded. Linux asks the page to crash itself, and a system that writes a
  // crash dump first (Ubuntu's crash reporter, GitHub's test machines) can hold it half-dead for minutes with nobody told;
  // so if it isn't gone in 8 seconds, it's ended outright. (Windows and Mac end it from outside straight away.)
  function crash(w) {
    if (!alive(w)) return;
    let pid = 0;
    try { pid = w.wc.getOSProcessId(); } catch (e) { /* fine */ }
    try { w.wc.forcefullyCrashRenderer(); } catch (e) { reload(w); return; }
    clearTimeout(w.killTimer);
    if (!pid || process.platform === "win32") return;
    w.killTimer = setTimeout(() => {
      try {
        if (alive(w) && !w.wc.isCrashed() && w.wc.getOSProcessId() === pid) {
          ctx.logbook.event(w.id, "hang", "The page didn't end when told to, so it was ended outright.");
          process.kill(pid, "SIGKILL");
        }
      } catch (e) { /* already gone */ }
    }, 8000);
  }

  // ── memory and processor, every 15 seconds ───────────────────────
  function measure() {
    if (!wins.size) return;
    const byPid = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
    const S = ctx.settings();
    for (const w of wins.values()) {
      if (!alive(w)) continue;
      const m = byPid.get(w.wc.getOSProcessId());
      w.mem = m && m.memory ? Math.round(m.memory.workingSetSize / 1024) : 0;
      w.cpu = m && m.cpu ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : 0;
      if (S.memWarnMB && w.mem > S.memWarnMB && (!w.memWarned || Date.now() - w.memWarned > 3600000)) {
        w.memWarned = Date.now();
        const heavy = heaviest(w);
        const gb = (w.mem / 1024).toFixed(1);
        const text = `This tab is using ${gb} GB.${heavy.length ? " Busiest add-ons: " + heavy.map((h) => h.mod).join(", ") + "." : ""} A reload clears it.`;
        ctx.logbook.event(w.id, "memory", text);
        send(w, "toast", { text: "BC Client: " + (heavy.length ? T("This tab is using {0} GB. Busiest add-ons: {1}. A reload clears it.", gb, heavy.map((h) => h.mod).join(", ")) : T("This tab is using {0} GB. A reload clears it.", gb)) });
      }
    }
    ctx.onChange();
  }
  setInterval(measure, 15000);

  // ── from the page ───────────────────────────────────────────────
  function boot(sender, href, fusamDevice) {
    const w = byContents.get(sender.id);
    if (!w || !H.isGameHost(href) || !/\/BondageClub\//i.test(href)) return { ok: false };
    const a = ctx.accounts.raw(w.id) || {};
    const ids = w.safe ? [] : (a.addons || []).filter((id) => !w.off.has(id));
    // FUSAM's picks: "this device" ones from the window's own storage (always current), the account's own from what
    // the page told us last time (they only show once you've signed in)
    const device = fusamPicks(fusamDevice), account = Array.isArray(a.fusamAccount) ? a.fusamAccount : [];
    w.fusam = ids.includes("fusam") ? { device, account, loaded: {}, warned: [] } : null;
    const { entries, tokens, skipped } = ctx.addons.forPage(ids, href, ctx.clientVersion, { fusamPicks: [...device, ...account] });
    const gm = {};
    for (const id of Object.keys(tokens)) gm[id] = w.gm[id] = w.gm[id] || ctx.addons.gmLoad(w.id, id);
    w.injected = entries.map((x) => { const ad = ctx.addons.get(x.id) || {}; return { id: x.id, name: x.name, version: ad.version || "" }; });
    w.skipped = skipped;
    for (const id of w.off) { const ad = ctx.addons.get(id); if (ad && (a.addons || []).includes(id)) w.skipped.push({ id, name: ad.name, why: "switched off for this tab", off: true }); }
    for (const s of w.skipped) ctx.logbook.event(w.id, "addon", `${s.name} wasn't loaded: ${s.why}.`);
    return { ok: true, agent: ctx.agentCode(), addons: entries, tokens, gm, early: true, conf: { pumpMs: pumpMs(a) } };
  }

  function status(sender, s) {
    const w = byContents.get(sender.id); if (!w || !s || typeof s !== "object") return;
    const was = w.status; w.status = s;
    if (s.room) { w.lastRoom = s.room; }
    if (s.member) ctx.accounts.learn(w.id, { member: s.member, name: s.name, room: s.room });
    if (was.ver !== s.ver && s.ver) ctx.onGameVersion(s.ver);
    if (was.lang !== s.lang && s.lang && ctx.onGameLang) ctx.onGameLang(String(s.lang));
    if (was.room !== s.room || was.member !== s.member || was.screen !== s.screen) setTitle();
    if (w.fusam && s.fusam && typeof s.fusam === "object") fusamSeen(w, s.fusam);
    if (s.fps && typeof s.fps === "object") w.fps = { max: Number(s.fps.max) || 0, unfocused: Number(s.fps.unfocused) || 0, now: Number(s.fps.now) || 0 };
    if (s.pip && typeof s.pip === "object" && ctx.tabs.inPip(w.id)) ctx.tabs.pipShape(w.id, String(s.pip.mode || ""), Number(s.pip.aspect) || 0);
    // (v0.9.1) the client's chat showing this game: the page hides its own (said again if the page came back without it)
    if (ctx.chatFill) { const want = !!ctx.chatFill(w.id); if (!!s.fill !== want) { w.fill = want; send(w, "chat-fill", { on: want }); } }
    // (v0.12) whispers across the map: the page told whether it may send and hear them (again if it came back without it)
    if (ctx.chatFar) { const far = !!ctx.chatFar(); if (!!s.far !== far) send(w, "chat-far", { on: far }); }
    signIn(w).catch(() => { /* fine */ });
    ctx.onChange();
  }

  // ── the small window (picture in picture): tabs.js moves the game, the page shows only what fits a little window ──
  function pip(w, on) {
    if (!alive(w)) return false;
    if (!on) return ctx.tabs.pipBack(w.id);
    const p = w.status && w.status.pip || {};
    return ctx.tabs.pipOut(w.id, p.mode || "game", Number(p.aspect) || 0);
  }
  // (tabs.js says when it went in or came out, however that happened: tell the page)
  function pipChanged(id, on) {
    const w = wins.get(id); if (!alive(w)) return;
    ask(w, "pip", { on: !!on }).then((mode) => { if (on && typeof mode === "string") ctx.tabs.pipShape(w.id, mode); }).catch(() => { /* fine */ });
    ctx.logbook.event(w.id, "window", on ? "Shrunk into its small window." : "Back from its small window.");
  }

  // what FUSAM says it loaded; and the account's own FUSAM picks, kept for the next time the game opens
  function fusamSeen(w, f) {
    const loaded = {};
    for (const [k, v] of Object.entries(f.loaded && typeof f.loaded === "object" ? f.loaded : {}).slice(0, 200)) if (FUSAM_NAME.test(k)) loaded[k] = String(v).slice(0, 20);
    w.fusam.loaded = loaded;
    if (Array.isArray(f.account)) {
      const acct = f.account.filter((x) => typeof x === "string" && FUSAM_NAME.test(x)).slice(0, 200);
      if (JSON.stringify(acct) !== JSON.stringify(w.fusam.account)) { w.fusam.account = acct; ctx.accounts.setFusam(w.id, acct); }
    }
    // picked in FUSAM after the game opened, while the client loads it too: two copies this time; say so, once
    for (const x of w.injected) {
      const ad = ctx.addons.get(x.id);
      if (!ad || !ad.fusamId || !loaded[ad.fusamId] || w.fusam.warned.includes(x.id)) continue;
      w.fusam.warned.push(x.id);
      const text = `${ad.name} is switched on in FUSAM and in the client, so it loaded twice this time. From the next reload, only FUSAM's copy loads.`;
      ctx.logbook.event(w.id, "addon", text);
      send(w, "toast", { text: "BC Client: " + T("{0} is switched on in FUSAM and in the client, so it loaded twice this time. From the next reload, only FUSAM's copy loads.", ad.name) });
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
      say("BC Client", T("{0}: the saved password didn't work.", a.label));
      return;
    }
    if (w.login.tries >= 3) { w.login.paused = true; ctx.logbook.event(w.id, "relog", "Three tries to sign in didn't take. The client stopped trying."); return; }
    if (!H.isGameHost(w.wc.getURL())) return;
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

  // ── a tab's own menu (right-click its tab, or its ⋯ button) ─────
  function tabMenu(w, host) {
    const a = ctx.accounts.raw(w.id) || {};
    const popped = ctx.tabs.popped(w.id);
    const cmds = new Map();
    for (const m of w.menu) { if (m.addon === WATCHER) continue; const g = cmds.get(m.addonName) || []; g.push(m); cmds.set(m.addonName, g); }
    const offable = (a.addons || []).map((id) => ctx.addons.get(id)).filter(Boolean);
    // (Dec 26, Laynie: "would the watcher be something we can build into the client as a diagnostic tool?") Farm Watcher
    // sits with Health and the bug report: switched on for this account from here, then its start, stop and save are here
    const watchCmds = w.menu.filter((m) => m.addon === WATCHER);
    const watcher = (a.addons || []).includes(WATCHER) && ctx.addons.get(WATCHER)
      ? { label: T("Farm Watcher (record what this tab sees)"), submenu: watchCmds.length
        ? watchCmds.map((m) => ({ label: m.caption.replace(/^\u{1F441}\uFE0F?\s*/u, "").replace(/&/g, "&&"), click: () => send(w, "menu", { id: m.id }) }))
        : [{ label: w.safe ? T("Not loaded in safe mode") : w.off.has(WATCHER) ? T("Switched off in this tab") : T("Not loaded yet"), enabled: false }] }
      : { label: T("Record this tab with Farm Watcher…"), enabled: !w.safe, click: () => watcherOn(w) };
    const tpl = [
      { label: T("Reload"), accelerator: "CmdOrCtrl+R", registerAccelerator: false, click: () => reload(w, { why: "Reloaded by hand." }) },
      w.safe ? { label: T("Reload with add-ons"), click: () => reload(w, { safe: false, why: "Reloaded with add-ons." }) }
        : { label: T("Reload in safe mode (no add-ons)"), click: () => reload(w, { safe: true, why: "Reloaded in safe mode." }) },
      { label: T("Add-ons in this tab"), enabled: !w.safe && offable.length > 0, submenu: offable.length ? offable.map((ad) => ({ label: ad.name.replace(/&/g, "&&"), type: "checkbox", checked: !w.off.has(ad.id),
        click: () => setOff(w, ad.id, !w.off.has(ad.id)) })).concat([{ type: "separator" }, { label: T("Turning one off reloads this tab without it, till you turn it back on or close the tab."), enabled: false }]) : [{ label: T("none"), enabled: false }] },
      cmds.size ? { label: T("Add-on commands"), submenu: [...cmds].map(([name, items]) => ({ label: name.replace(/&/g, "&&"), submenu: items.map((m) => ({ label: m.caption.replace(/&/g, "&&"), click: () => send(w, "menu", { id: m.id }) })) })) } : null,
      { type: "separator" },
      ctx.tabs.inPip(w.id) ? { label: T("Back to full size"), click: () => pip(w, false) }
        : { label: T("Small window (picture in picture)"), click: () => pip(w, true) },
      popped ? { label: T("Put back in the tabs"), click: () => { ctx.accounts.update(w.id, { popped: false }); ctx.tabs.popIn(w.id); } }
        : { label: T("Pop out into its own window"), click: () => { ctx.accounts.update(w.id, { popped: true }); ctx.tabs.popOut(w.id); } },
      { label: T("Full screen"), accelerator: "F11", registerAccelerator: false, click: () => { const h = hostOf(w); if (h) h.setFullScreen(!h.isFullScreen()); } },
      { label: T("Zoom in"), accelerator: "CmdOrCtrl+=", registerAccelerator: false, click: () => w.wc.setZoomLevel(w.wc.getZoomLevel() + 0.5) },
      { label: T("Zoom out"), accelerator: "CmdOrCtrl+-", registerAccelerator: false, click: () => w.wc.setZoomLevel(w.wc.getZoomLevel() - 0.5) },
      { label: T("Actual size"), accelerator: "CmdOrCtrl+0", registerAccelerator: false, click: () => w.wc.setZoomLevel(0) },
      { type: "separator" },
      { label: T("Health (memory, crashes, add-on costs)"), click: () => ctx.showHome("health", w.id) },
      { label: T("Make a bug report from this tab…"), click: () => ctx.showHome("report", w.id) },
      watcher,
      { label: T("Developer tools"), accelerator: "F12", registerAccelerator: false, click: () => w.wc.toggleDevTools() },
      { type: "separator" },
      { label: T("Close"), click: () => askClose(w) },
    ].filter(Boolean);
    Menu.buildFromTemplate(tpl).popup({ window: host || hostOf(w) });
  }

  // Farm Watcher switched on for this account (asked first: the tab reloads, and comes back signed in and in its room)
  async function watcherOn(w) {
    if (!alive(w)) return false;
    const host = hostOf(w), signedIn = !!w.status.member;
    if (!ctx.quiet) {
      const r = await dialog.showMessageBox(host, { type: "question", buttons: [T("Switch it on"), T("Not now")], defaultId: 0, cancelId: 1, title: "BC Client",
        message: T("Record this tab with Farm Watcher?"),
        detail: T("Farm Watcher (one of the B&B Farm add-ons) records what this game sees for a while: chat, whispers, beeps, actions, map moves, restraints and errors. Nothing is sent anywhere. It saves a text file when you say so, and you read it before you share it.") + "\n\n" +
          (signedIn ? T("It's switched on for this account (the Add-ons tab switches it off again), and this tab reloads to load it, signing back in if the account's login is saved. Then start it from this menu, its 👁 button, or /watch start in the chat.")
            : T("It's switched on for this account (the Add-ons tab switches it off again), and this tab reloads to load it. Then start it from this menu, its 👁 button, or /watch start in the chat.")) });
      if (r.response !== 0) return false;
    }
    try { await ctx.addons.installKnown(WATCHER); }
    catch (e) { if (!ctx.quiet) dialog.showMessageBox(host, { type: "warning", title: "BC Client", message: T("Couldn't get Farm Watcher"), detail: String(e && e.message || e) }); return false; }
    const acct = ctx.accounts.raw(w.id); if (!acct) return false;
    if (!acct.addons.includes(WATCHER)) ctx.accounts.update(w.id, { addons: acct.addons.concat(WATCHER) });
    w.off.delete(WATCHER);
    const room = w.status.room || "";
    await reload(w, { why: "Farm Watcher switched on.", restore: { room, until: Date.now() + 15 * 60000, tries: 0 } });
    return true;
  }

  // switch one of this account's add-ons off (or back on) for this tab only, and reload without it
  function setOff(w, id, off) {
    if (off) w.off.add(id); else w.off.delete(id);
    const ad = ctx.addons.get(id) || { name: id };
    return reload(w, { why: off ? `${ad.name} switched off for this tab.` : `${ad.name} switched back on.` });
  }

  // closing a signed-in game asks first (it signs you out of the game); the sign-in screen just closes
  async function askClose(w) {
    if (!alive(w)) return;
    if (w.status.member && !ctx.quiet) {
      const a = ctx.accounts.get(w.id) || {};
      const r = await dialog.showMessageBox(hostOf(w), { type: "question", buttons: [T("Close it"), T("Keep it open")], defaultId: 0, cancelId: 1, title: "BC Client",
        message: T("Close {0}?", a.label), detail: w.status.room ? T("{0} is signed in, in {1}. Closing the tab signs out of the game.", w.status.name || a.label, w.status.room)
          : T("{0} is signed in. Closing the tab signs out of the game.", w.status.name || a.label) });
      if (r.response !== 0) return;
    }
    close(w);
  }

  // ── ipc from the page (wired by main.js) ────────────────────────
  return {
    open, reload, close, askClose, boot, status, tabMenu, setOff, watcherOn, label, crash, pip, pipChanged,
    get: (id) => wins.get(id) || null,
    all: () => [...wins.values()],
    fill(id, on) { const w = wins.get(id); if (!alive(w)) return; on = !!on; if (w.fill === on) return; w.fill = on; send(w, "chat-fill", { on }); },
    fromSender: (sender) => byContents.get(sender.id) || null,
    hostFor(sender) { const w = byContents.get(sender.id); return w ? hostOf(w) : null; },
    answer(ask, v) { const f = asks.get(ask); if (f) { asks.delete(ask); f(v); } },
    menu(sender, list) { const w = byContents.get(sender.id); if (!w || !Array.isArray(list)) return; w.menu = list.slice(0, 200).filter((m) => m && typeof m.id === "string").map((m) => ({ id: m.id, addon: String(m.addon), addonName: String(m.addonName || m.addon), caption: String(m.caption).slice(0, 120) })); ctx.onChange(); },
    // the add-on settings pages the game knows about in that tab (for the quick bar)
    ext(sender, list) {
      const w = byContents.get(sender.id); if (!w || !Array.isArray(list)) return;
      w.ext = list.slice(0, 60).filter((e) => e && typeof e.id === "string" && e.id.length <= 80).map((e) => ({ id: e.id, label: String(e.label || e.id).slice(0, 60),
        image: typeof e.image === "string" && /^(https:|data:image\/)/.test(e.image) && e.image.length <= 300000 ? e.image : "" }));
      if (ctx.onExt) ctx.onExt(w);
      ctx.onChange();
    },
    // an add-on's own page in the client (the Farm page) and its alerts: kept in memory only, never on disk
    provided(sender, list) {
      const w = byContents.get(sender.id); if (!w || !Array.isArray(list)) return;
      let j = ""; try { j = JSON.stringify(list.slice(0, 12)); } catch (e) { return; }
      if (j.length > 400000) return;
      w.provided = JSON.parse(j);
      ctx.onChange();
    },
    notify(sender, n) { const w = byContents.get(sender.id); if (!w || !n || typeof n !== "object") return; if (ctx.onNotify) ctx.onNotify(w, n); },
    chat(sender, b) { const w = byContents.get(sender.id); if (!w || !b || typeof b !== "object") return; if (ctx.onChat) ctx.onChat(w, b); },
    cost(sender, c) { const w = byContents.get(sender.id); if (!w || !c || !Array.isArray(c.rows)) return; w.cost.push(c); if (w.cost.length > 4) w.cost.shift(); ctx.onChange(); },
    hooks(sender, h) { const w = byContents.get(sender.id); if (!w || !h) return; w.hooks = h; ctx.onHooks(w.id, h); },
    log(sender, e) {
      const w = byContents.get(sender.id); if (!w || !e) return;
      const who = attribute({ src: e.src, stack: e.stack, msg: e.msg }, ctx.addons.sources(), H.isGameHost);
      ctx.logbook.console(w.id, { level: "error", msg: (e.kind === "rejection" ? "Unhandled promise: " : "") + e.msg, src: e.src, stack: e.stack, who });
    },
    gmSet(sender, id, k, json) { const w = byContents.get(sender.id); if (!w || typeof id !== "string") return; const v = w.gm[id] = w.gm[id] || ctx.addons.gmLoad(w.id, id); v[k] = json; ctx.addons.gmWrite(w.id, id, v); },
    gmDel(sender, id, k) { const w = byContents.get(sender.id); if (!w || !w.gm[id]) return; delete w.gm[id][k]; ctx.addons.gmWrite(w.id, id, w.gm[id]); },
    send, ask, heaviest, setTitle, measure,
    setFullSpeed(id, on) { const w = wins.get(id); if (alive(w)) { w.wc.setBackgroundThrottling(!on); send(w, "conf", { pumpMs: pumpMs(ctx.accounts.raw(id)) }); } },
    confAll,
  };
}

module.exports = { createGameWindows };
