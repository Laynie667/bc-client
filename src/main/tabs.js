// Tabs: the client's one window holds your accounts' games (and the studio's pages) as tabs under a strip, and any of
// them can be popped out into a window of its own and put back, without the game reloading. A tab you aren't looking
// at keeps running at full speed (unless that account is set to slow down in the background): the client never lets
// the game see itself as hidden.
"use strict";
const PF = require("./platform");
const path = require("node:path");
const { BrowserWindow, screen } = require("electron");
const { T } = require("../launcher/i18n.js");

const BAR_PAGE = path.join(__dirname, "../launcher/bar.html");
const CHROME_PRELOAD = path.join(__dirname, "../launcher/preload.js");

function createTabs(ctx) {
  // ctx: { home() -> the home window (made if need be), homeIfAny() -> it or null, icon, onChange(), onTabs(),
  //        bounds(id) / saveBounds(id, b): a popped window's place, order() -> tab ids in the strip's order,
  //        title(id) -> its window title, closePopped(id): a popped window was closed with its own X (close that tab),
  //        onPip(id, on): a game went into its small window or came back out }
  const entries = new Map();   // id -> { id, kind, view, popped: BrowserWindow | null, stage: rect | null }
  let active = "home", homeStage = null, covered = false;

  const alive = (win) => win && !win.isDestroyed();
  const hostOf = (e) => alive(e.pip) ? e.pip : alive(e.popped) ? e.popped : ctx.homeIfAny();
  const fallback = (host, top) => { const [w, h] = host.getContentSize(); return { x: 0, y: top, width: w, height: Math.max(1, h - top) }; };

  function place(e) {
    if (e.view.webContents.isDestroyed()) return;
    if (alive(e.pip)) { const [w, h] = e.pip.getContentSize(); e.view.setBounds({ x: 0, y: PIP_BAR, width: Math.max(1, w), height: Math.max(1, h - PIP_BAR) }); e.view.setVisible(true); return; }
    const host = hostOf(e); if (!alive(host)) return;
    const inHome = !alive(e.popped);
    const show = inHome ? active === e.id && !covered : true;
    if (show) {
      const r = (inHome ? homeStage : e.stage) || fallback(host, inHome ? 74 : 40);
      e.view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) });
    }
    e.view.setVisible(show);
  }
  const relayout = () => { for (const e of entries.values()) place(e); };

  function titleNow() {
    const h = ctx.homeIfAny(); if (!alive(h)) return;
    h.setTitle(active === "home" || !entries.has(active) ? "BC Client" : ctx.title(active));
    for (const e of entries.values()) if (alive(e.popped)) e.popped.setTitle(ctx.title(e.id));
  }

  function add(id, view, { kind = "game", popped = false, select = true } = {}) {
    const e = { id, kind, view, popped: null, stage: null, pip: null, pipMode: "", pipFrom: "" };
    entries.set(id, e);
    ctx.home().contentView.addChildView(view);
    view.setVisible(false);
    if (popped) popOut(id, { focus: select });
    else if (select) choose(id);
    else relayout();
    ctx.onTabs();
    return e;
  }

  // take it out (the caller closes its page); the tab next to it comes up if it was the one showing
  function remove(id) {
    const e = entries.get(id); if (!e) return;
    const order = strip();
    entries.delete(id);
    try { const host = hostOf(e); if (alive(host)) host.contentView.removeChildView(e.view); } catch (err) { /* already gone */ }
    if (alive(e.popped)) { e.popped.__closingQuietly = true; e.popped.close(); }
    if (alive(e.pip)) { const p = e.pip; e.pip = null; p.close(); }
    if (active === id) {
      const i = order.indexOf(id), rest = order.filter((x) => x !== id);
      active = rest.length ? rest[Math.max(0, Math.min(rest.length - 1, i - 1))] : "home";
      if (active !== "home" && !entries.has(active)) active = "home";
    }
    relayout(); titleNow(); ctx.onTabs();
  }

  // the tabs in the strip (not the popped-out ones), in the strip's order: Home first
  function strip() {
    const want = ctx.order();
    const inStrip = [...entries.values()].filter((e) => !alive(e.popped)).map((e) => e.id);
    return ["home", ...want.filter((id) => inStrip.includes(id)), ...inStrip.filter((id) => !want.includes(id))];
  }

  function choose(id, { focus = true } = {}) {
    if (id !== "home" && !entries.has(id)) id = "home";
    const e = entries.get(id);
    if (e && alive(e.pip)) { pipBack(id); return; }
    if (e && alive(e.popped)) { if (focus) { if (e.popped.isMinimized()) e.popped.restore(); e.popped.show(); e.popped.focus(); e.view.webContents.focus(); } return; }
    active = id; covered = false;
    relayout(); titleNow();
    const h = ctx.home();
    if (focus) { if (h.isMinimized()) h.restore(); h.show(); h.focus(); if (e) e.view.webContents.focus(); else h.webContents.focus(); }
    ctx.onTabs();
  }

  function step(dir) { const s = strip(); const i = s.indexOf(active); choose(s[(i + dir + s.length) % s.length]); }
  function nth(n) { const s = strip(); if (n === 9) choose(s[s.length - 1]); else if (s[n]) choose(s[n]); }

  function popOut(id, { focus = true } = {}) {
    const e = entries.get(id); if (!e || alive(e.popped)) return;
    const b = ctx.bounds(id) || {};
    const win = new BrowserWindow({ width: b.width || 1280, height: b.height || 860, x: b.x, y: b.y, minWidth: 640, minHeight: 420, show: false,
      backgroundColor: "#17131a", title: ctx.title(id), icon: ctx.icon, autoHideMenuBar: true,
      webPreferences: { preload: CHROME_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.setMenu(null);
    if (b.maximized) win.maximize();
    const home = ctx.homeIfAny();
    try { if (alive(home)) home.contentView.removeChildView(e.view); } catch (err) { /* fine */ }
    win.contentView.addChildView(e.view);
    e.popped = win; e.stage = null;
    win.__tabId = id;
    win.loadFile(BAR_PAGE, { query: { id } });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (ev) => ev.preventDefault());
    win.on("resize", () => place(e));
    win.on("enter-full-screen", () => place(e)); win.on("leave-full-screen", () => place(e));
    win.on("close", () => { try { ctx.saveBounds(id, { ...win.getNormalBounds(), maximized: win.isMaximized() }); } catch (err) { /* fine */ } });
    win.on("closed", () => {
      if (win.__closingQuietly || win.__puttingBack) return;
      if (entries.get(id) === e) ctx.closePopped(id);
    });
    win.once("ready-to-show", () => { if (focus) { win.show(); e.view.webContents.focus(); } else win.showInactive(); });
    if (active === id) { const s = strip().filter((x) => x !== id); active = s.includes("home") ? "home" : s[0]; }
    place(e); relayout(); titleNow();
    ctx.onTabs();
  }

  function popIn(id) {
    const e = entries.get(id); if (!e || !alive(e.popped)) return;
    const win = e.popped;
    try { ctx.saveBounds(id, { ...win.getNormalBounds(), maximized: win.isMaximized() }); } catch (err) { /* fine */ }
    try { win.contentView.removeChildView(e.view); } catch (err) { /* fine */ }
    win.__puttingBack = true;
    e.popped = null; e.stage = null;
    ctx.home().contentView.addChildView(e.view);
    win.close();
    choose(id);
  }

  // the window's own page says where the game goes (under its strip and bars)
  function stage(sender, r) {
    if (!r || !(r.width > 10) || !(r.height > 10)) return;
    const rect = { x: +r.x || 0, y: +r.y || 0, width: +r.width, height: +r.height };
    const h = ctx.homeIfAny();
    if (alive(h) && sender === h.webContents) { homeStage = rect; relayout(); return; }
    for (const e of entries.values()) if (alive(e.popped) && sender === e.popped.webContents) { e.stage = rect; place(e); return; }
  }
  // the home page has something on top (a dialog): take the game out of the way till it's gone
  function cover(on) { covered = !!on; relayout(); }

  // which popped window a page belongs to (its bar), if any
  function barFor(sender) { for (const e of entries.values()) if (alive(e.popped) && sender === e.popped.webContents) return e.id; return null; }

  // the home window is closing: the tabs in it go with it (popped-out ones stay, and one in its small window)
  function homeClosing() { const ids = [...entries.values()].filter((e) => !alive(e.popped) && !alive(e.pip)).map((e) => e.id); active = "home"; homeStage = null; return ids; }

  // keys the client keeps for itself in every tab: switching tabs
  function key(input) {
    if (input.type !== "keyDown") return false;
    const k = String(input.key || "");
    // (Ctrl+Tab on every system, a Mac too, as in its browsers; the number keys and Page Up/Down with Ctrl, or ⌘ on a
    // Mac, where ⌘⇧[ and ⌘⇧] step through the tabs as well)
    const m = PF.mod(input);
    if (input.control && k === "Tab") { step(input.shift ? -1 : 1); return true; }
    if (m && !input.shift && !input.alt && /^[1-9]$/.test(k)) { nth(Number(k) === 9 ? 9 : Number(k) - 1); return true; }
    if (m && (k === "PageDown" || k === "PageUp")) { step(k === "PageDown" ? 1 : -1); return true; }
    if (PF.isMac && input.meta && input.shift && (input.code === "BracketLeft" || input.code === "BracketRight")) { step(input.code === "BracketRight" ? 1 : -1); return true; }
    return false;
  }

  // is this tab where you can see it? (the tab showing in a window that's up, or popped out and up)
  function seen(id) {
    const e = entries.get(id); if (!e) return false;
    const host = hostOf(e); if (!alive(host) || !host.isVisible() || host.isMinimized()) return false;
    return alive(e.pip) || alive(e.popped) || active === id;
  }

  // ── the small window (picture in picture). Laynie, Dec 23: "a picture in picture of the screen, minus the chat, like
  // youtube can. and maybe picture in picture for when the visors running as well". The same game (it never reloads),
  // moved into a little window that stays over everything, with a thin bar to drag it by. Its page (agent.js) shows only
  // the room in a room, the farm's visor when that's on, or else the game's whole picture. Its button (or choosing its
  // tab, or closing the little window) puts the game back where it was.
  const PIP_BAR = 22;
  const pipPage = (title) => "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/[<&]/g, "")}</title><style>
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; font: 12px/${PIP_BAR}px system-ui, "Segoe UI", sans-serif; color: #a99db2; user-select: none; }
.bar { height: ${PIP_BAR}px; display: flex; background: #17131a; -webkit-app-region: drag; }
.t { flex: 1; padding: 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
button { -webkit-app-region: no-drag; border: 0; background: none; color: #ece6ef; font: inherit; font-size: 14px; width: 30px; cursor: pointer; }
button:hover { background: #e0609e; color: #1a0e14; }
</style></head><body><div class="bar"><div class="t">${title.replace(/[<&]/g, "")}</div><button title="${T("Back to full size").replace(/[<&"]/g, "")}" onclick="window.close()">⤢</button></div></body></html>`);
  // the window's shape for what it shows: a room is square, the whole game twice as wide as it's tall, a view (the visor)
  // its own shape when the page says it (v0.22: a film's), else as it was
  function pipSize(mode, width, height, aspect) {
    const w = Math.max(180, Math.round(width));
    if (mode === "room") return { width: w, height: w + PIP_BAR };
    if (mode === "game") return { width: w, height: Math.round(w / 2) + PIP_BAR };
    if (aspect > 0) return { width: w, height: Math.max(110, Math.round(w / aspect) + PIP_BAR) };
    return { width: w, height: Math.max(110, Math.round(height || w * 9 / 16 + PIP_BAR)) };
  }
  const pipAsp = (a) => (Number.isFinite(Number(a)) && Number(a) >= 0.4 && Number(a) <= 2.4 ? Math.round(Number(a) * 100) / 100 : 0);
  // The game keeps its shape under the bar. Only the Mac's windows can hold a shape "plus a bar" while being dragged
  // bigger; on Windows and Linux the height is put right just after a resize instead.
  const pipModes = new WeakMap();
  function pipAspect(win, mode, aspect) {
    pipModes.set(win, { mode, aspect: aspect || 0 });
    if (!PF.isMac) return;
    try {
      if (mode === "room") win.setAspectRatio(1, { width: 0, height: PIP_BAR });
      else if (mode === "game") win.setAspectRatio(2, { width: 0, height: PIP_BAR });
      else if (aspect > 0) win.setAspectRatio(aspect, { width: 0, height: PIP_BAR });
      else win.setAspectRatio(0);
    } catch (err) { /* fine */ }
  }
  function pipKeepShape(win) {
    if (!alive(win)) return;
    const m = pipModes.get(win) || {}; if (m.mode !== "room" && m.mode !== "game" && !(m.mode === "view" && m.aspect > 0)) return;
    const [w, h] = win.getContentSize(), want = pipSize(m.mode, w, h, m.aspect).height;
    if (Math.abs(h - want) > 2) win.setContentSize(w, want);
  }

  function pipOut(id, mode, aspect) {
    const e = entries.get(id); if (!e || e.kind !== "game" || e.view.webContents.isDestroyed()) return false;
    if (alive(e.pip)) { e.pip.showInactive(); return true; }
    const from = hostOf(e);
    const area = screen.getDisplayMatching(alive(from) ? from.getBounds() : { x: 0, y: 0, width: 10, height: 10 }).workArea;
    const m = mode === "room" || mode === "view" ? mode : "game", asp = m === "view" ? pipAsp(aspect) : 0;
    const size = pipSize(m, m === "room" ? 360 : asp && asp < 1 ? Math.round(460 * asp) : 520, 0, asp);
    const win = new BrowserWindow({ ...size, x: area.x + area.width - size.width - 24, y: area.y + area.height - size.height - 24,
      useContentSize: true, minWidth: 180, minHeight: 110, frame: false, alwaysOnTop: true, maximizable: false, minimizable: true, fullscreenable: false, show: false,
      backgroundColor: "#000000", title: ctx.title(id), icon: ctx.icon, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.setAlwaysOnTop(true, "floating");
    if (PF.isMac) { try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (err) { /* fine */ } }
    pipAspect(win, m, asp);
    if (!PF.isMac) { let t = null; win.on("resize", () => { clearTimeout(t); t = setTimeout(() => pipKeepShape(win), 250); }); }
    try { if (alive(from)) from.contentView.removeChildView(e.view); } catch (err) { /* fine */ }
    win.contentView.addChildView(e.view);
    e.pipFrom = alive(e.popped) ? "popped" : "home";
    e.pip = win; e.pipMode = m; e.pipAsp = asp;
    win.loadURL(pipPage(ctx.title(id)));
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (ev) => ev.preventDefault());
    win.on("resize", () => place(e));
    // (closed by its button, or by the system: the game goes back before the little window is gone)
    win.on("close", () => { if (e.pip === win) pipBack(id, { closing: true }); });
    win.once("ready-to-show", () => win.showInactive());
    if (e.pipFrom === "home" && active === id) { const s = strip().filter((x) => x !== id); active = s.includes("home") ? "home" : s[0]; }
    place(e); relayout(); titleNow(); ctx.onTabs();
    if (ctx.onPip) ctx.onPip(id, true);
    return true;
  }

  function pipBack(id, { closing = false } = {}) {
    const e = entries.get(id); if (!e || !e.pip) return false;
    const win = e.pip;
    e.pip = null; e.pipMode = "";
    try { if (alive(win)) win.contentView.removeChildView(e.view); } catch (err) { /* fine */ }
    if (!e.view.webContents.isDestroyed()) {
      const host = alive(e.popped) ? e.popped : ctx.home();
      try { host.contentView.addChildView(e.view); } catch (err) { /* fine */ }
    }
    if (!closing && alive(win)) win.close();
    if (ctx.onPip) ctx.onPip(id, false);
    if (alive(e.popped)) { e.popped.show(); e.popped.focus(); place(e); ctx.onTabs(); }
    else choose(id);
    return true;
  }

  // what the page shows changed (walked into a room, the visor came on): the little window takes that shape
  function pipShape(id, mode, aspect) {
    const asp = mode === "view" ? pipAsp(aspect) : 0;
    const e = entries.get(id); if (!e || !alive(e.pip) || !mode || (mode === e.pipMode && Math.abs(asp - (e.pipAsp || 0)) <= 0.02)) return;
    e.pipMode = mode; e.pipAsp = asp;
    const [w, h] = e.pip.getContentSize();
    pipAspect(e.pip, mode, asp);
    const s = pipSize(mode, w, h, asp);
    e.pip.setContentSize(s.width, s.height);
    place(e);
  }

  return {
    add, remove, choose, step, nth, popOut, popIn, pipOut, pipBack, pipShape, stage, cover, barFor, homeClosing, key, seen, relayout, titleNow,
    get active() { return active; },
    has: (id) => entries.has(id),
    view: (id) => { const e = entries.get(id); return e ? e.view : null; },
    popped: (id) => { const e = entries.get(id); return !!(e && alive(e.popped)); },
    inPip: (id) => { const e = entries.get(id); return !!(e && alive(e.pip)); },
    hostOf: (id) => { const e = entries.get(id); return e ? hostOf(e) : ctx.homeIfAny(); },
    list: () => strip().filter((id) => id !== "home"),
    poppedIds: () => [...entries.values()].filter((e) => alive(e.popped)).map((e) => e.id),
    kind: (id) => (entries.get(id) || {}).kind || "",
    focusedTab() {   // the tab in the window that has the keyboard, if any
      for (const e of entries.values()) if (alive(e.popped) && e.popped.isFocused()) return e.id;
      const h = ctx.homeIfAny(); return alive(h) && h.isFocused() && active !== "home" ? active : null;
    },
  };
}

module.exports = { createTabs };
