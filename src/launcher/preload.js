// The bridge for the client's own pages (the home window, and a popped-out game's bar): only these asks, nothing else
// of the computer.
"use strict";
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const ASKS = ["state", "acct-add", "acct-update", "acct-password", "acct-remove", "acct-move", "open", "reload", "focus", "close",
  "addon-known", "addon-url", "addon-file", "addon-look", "addon-look-file", "addon-look-code", "addon-add", "addon-remove", "addon-update", "addon-for", "clash-check", "settings", "game-check", "compat-run",
  "report", "save-text", "copy", "open-external", "open-data", "restart", "studio-open", "studio-start", "studio-stop", "studio-restart", "studio-folder", "studio-folder-clear", "studio-pack-get", "studio-pack-check", "studio-pack-remove", "studio-from", "studio-data-open",
  "stage", "tab", "cover", "show-home", "tab-menu", "pop-out", "pop-in", "tab-close", "open-menu", "quick", "quick-config", "quick-kinds",
  "chat-get", "chat-send", "chat-search", "chat-prefs", "chat-pop", "chat-dock", "chat-folder", "chat-showing",
  "srv-list", "srv-get", "srv-host", "srv-stop", "srv-join", "srv-do", "srv-dm", "media-find", "srv-share", "srv-fetch", "srv-door",
  "srv-tunnel-get", "srv-tunnel-check", "srv-tunnel-remove", "relay-get", "relay-set", "relay-test", "relay-remove",
  "tr-langs", "tr-get", "tr-cancel", "tr-drop", "tr-text", "tr-spotter", "tr-others", "tr-key-info", "tr-key-set", "tr-key-test"];

contextBridge.exposeInMainWorld("bcc", {
  ask(name, ...args) { if (!ASKS.includes(name)) return Promise.reject(new Error("no such ask: " + name)); return ipcRenderer.invoke("L:" + name, ...args); },
  onChange(fn) { ipcRenderer.on("L:changed", (_e, s) => fn(s)); },
  onTab(fn) { ipcRenderer.on("L:tab", (_e, tab, acct) => fn(tab, acct)); },
  onTabs(fn) { ipcRenderer.on("L:tabs", (_e, t) => fn(t)); },
  // (v0.9) new chat lines from an account's game, for the chat panel
  onChat(fn) { ipcRenderer.on("L:chat", (_e, acct, d) => fn(acct, d)); },
  // (v0.10) a player-hosted chat server changed (new lines, someone came or went, asked in)
  onSrv(fn) { ipcRenderer.on("L:srv", (_e, d) => fn(d)); },
  // (v0.4) a file dropped on the window: where it is on this computer (a page can't see that by itself any more)
  pathOf(file) { try { return webUtils.getPathForFile(file) || ""; } catch (e) { return ""; } },
  // (v0.13) a file dropped or picked, to share in a chat server: a one-time ticket for it (never its path, and only for a real file)
  fileTicket(file) { let p = ""; try { p = webUtils.getPathForFile(file) || ""; } catch (e) { p = ""; } return p ? ipcRenderer.invoke("L:srv-ticket", p) : Promise.resolve(null); },
});
