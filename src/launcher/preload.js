// The home window's bridge: only these asks, nothing else of the computer.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const ASKS = ["state", "acct-add", "acct-update", "acct-password", "acct-remove", "acct-move", "open", "reload", "focus", "close",
  "addon-known", "addon-url", "addon-file", "addon-remove", "addon-update", "addon-for", "settings", "game-check", "compat-run",
  "report", "save-text", "copy", "open-external", "open-data"];

contextBridge.exposeInMainWorld("bcc", {
  ask(name, ...args) { if (!ASKS.includes(name)) return Promise.reject(new Error("no such ask: " + name)); return ipcRenderer.invoke("L:" + name, ...args); },
  onChange(fn) { ipcRenderer.on("L:changed", (_e, s) => fn(s)); },
  onTab(fn) { ipcRenderer.on("L:tab", (_e, tab, acct) => fn(tab, acct)); },
});
