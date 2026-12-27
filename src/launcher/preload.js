// The bridge for the client's own pages (the home window, and a popped-out game's bar): only these asks, nothing else
// of the computer.
"use strict";
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const ASKS = ["state", "acct-add", "acct-update", "acct-password", "acct-remove", "acct-move", "open", "reload", "focus", "close",
  "addon-known", "addon-url", "addon-file", "addon-look", "addon-look-file", "addon-look-code", "addon-add", "addon-remove", "addon-update", "addon-for", "clash-check", "settings", "game-check", "compat-run",
  "report", "save-text", "copy", "open-external", "open-data", "restart", "studio-open", "studio-start", "studio-stop", "studio-restart", "studio-folder", "studio-folder-clear",
  "stage", "tab", "cover", "show-home", "tab-menu", "pop-out", "pop-in", "tab-close", "open-menu", "quick", "quick-config", "quick-kinds"];

contextBridge.exposeInMainWorld("bcc", {
  ask(name, ...args) { if (!ASKS.includes(name)) return Promise.reject(new Error("no such ask: " + name)); return ipcRenderer.invoke("L:" + name, ...args); },
  onChange(fn) { ipcRenderer.on("L:changed", (_e, s) => fn(s)); },
  onTab(fn) { ipcRenderer.on("L:tab", (_e, tab, acct) => fn(tab, acct)); },
  onTabs(fn) { ipcRenderer.on("L:tabs", (_e, t) => fn(t)); },
  // (v0.4) a file dropped on the window: where it is on this computer (a page can't see that by itself any more)
  pathOf(file) { try { return webUtils.getPathForFile(file) || ""; } catch (e) { return ""; } },
});
