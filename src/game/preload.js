// The bridge between the game's page and the client. It runs first, before the game's own scripts: it asks the client
// what this page gets (the helper, and the add-ons switched on for this account), puts them into the page at the time
// each one asks for, and carries messages both ways.
"use strict";
const { contextBridge, ipcRenderer, webFrame } = require("electron");
// (Electron's own notice that the game's site sets no content-security policy: true, nothing we can change, only noise)
globalThis.ELECTRON_DISABLE_SECURITY_WARNINGS = true;

let boot = null;
// (FUSAM's "this device" picks, from this window's own storage, so the client doesn't load a second copy of them)
let fusamDevice = null;
try { fusamDevice = window.localStorage.getItem("fusam.settings"); } catch (e) { fusamDevice = null; }
try { boot = ipcRenderer.sendSync("bcc:boot", location.href, typeof fusamDevice === "string" ? fusamDevice.slice(0, 20000) : null); } catch (e) { boot = null; }
if (boot && boot.ok) start(boot);

function start(boot) {
  const gm = boot.gm || {};           // add-on id -> { key: the value, as JSON text }
  const tokens = boot.tokens || {};   // add-on id -> its key (only that add-on's own wrapper holds it)
  const own = (id, tok) => typeof id === "string" && typeof tok === "string" && tokens[id] === tok;
  const has = Object.prototype.hasOwnProperty;
  let listener = null;
  ipcRenderer.on("bcc:event", (_e, type, d) => { if (listener) { try { listener(type, d); } catch (e) { /* the helper's problem, not ours */ } } });

  contextBridge.exposeInMainWorld("__bcc", {
    // an add-on's own storage (GM_getValue and friends): JSON text in, JSON text out
    gmGet(id, tok, k) { if (!own(id, tok)) return undefined; const s = gm[id]; return s && has.call(s, k) ? s[k] : undefined; },
    gmSet(id, tok, k, json) {
      if (!own(id, tok) || typeof k !== "string") return;
      if (json === undefined) { if (gm[id]) delete gm[id][k]; ipcRenderer.send("bcc:gm-del", id, k); return; }
      (gm[id] = gm[id] || {})[k] = String(json);
      ipcRenderer.send("bcc:gm-set", id, k, String(json));
    },
    gmList(id, tok) { return own(id, tok) ? Object.keys(gm[id] || {}) : []; },
    xhr(id, tok, reqId, o) { if (!own(id, tok)) return false; ipcRenderer.send("bcc:xhr", id, reqId, o); return true; },
    // the helper's reports
    status(s) { ipcRenderer.send("bcc:status", s); },
    cost(c) { ipcRenderer.send("bcc:cost", c); },
    hooks(h) { ipcRenderer.send("bcc:hooks", h); },
    log(e) { ipcRenderer.send("bcc:log", e); },
    menu(list) { ipcRenderer.send("bcc:menu", list); },
    ext(list) { ipcRenderer.send("bcc:ext", list); },
    provided(list) { ipcRenderer.send("bcc:provided", list); },
    // the drawn body's fits, shared by every account (the client's fitstore.js)
    fits(op, stamp, a, b) { return /^(list|get|put|touch|clear|stats)$/.test(op) ? ipcRenderer.invoke("bcc:fits", op, stamp, a, b) : Promise.resolve(null); },
    notify(n) { ipcRenderer.send("bcc:notify", n); },
    // (v0.9) chat lines as the game showed them, for the client's chat panel
    chat(b) { ipcRenderer.send("bcc:chat", b); },
    // (v0.10) a handshake for a player-hosted chat server, brought by the game (a hidden message or a beep)
    net(b) { ipcRenderer.send("bcc:net", b); },
    answer(ask, v) { ipcRenderer.send("bcc:answer", ask, v); },
    // (v0.9.2) the page's prompt() box, which Electron hasn't got: the client's own, holdin' the page till it's answered
    prompt(message, value) { try { const r = ipcRenderer.sendSync("bcc:prompt", String(message).slice(0, 2000), String(value).slice(0, 300)); return typeof r === "string" ? r : null; } catch (e) { return null; } },
    // how the helper should behave in this tab (frames when hidden)
    conf: Object.freeze({ ...(boot.conf || {}) }),
    // the client's asks go to the first one who listens: the helper, which is put in before anything else
    onEvent(fn) { if (!listener && typeof fn === "function") listener = fn; },
  });

  const run = (code) => { try { webFrame.executeJavaScript(code); } catch (e) { console.error("[BC Client] couldn't run", e); } };
  run(boot.agent);
  if (boot.early) run("window.__bccEarly = { game: typeof window.GameVersion, at: Date.now() };");

  const by = { start: [], end: [], idle: [] };
  for (const a of boot.addons || []) {
    const when = /start/.test(a.runAt) ? "start" : /end|body/.test(a.runAt) ? "end" : "idle";
    by[when].push(a);
  }
  for (const a of by.start) run(a.code);
  const later = () => {
    for (const a of by.end) run(a.code);
    setTimeout(() => { for (const a of by.idle) run(a.code); }, 0);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", later, { once: true });
  else later();
}
