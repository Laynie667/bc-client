// (v0.10) The bridge for the client's hidden connections window: it only passes messages to and from the client.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
let fn = null;
ipcRenderer.on("net:do", (_e, type, d) => { if (fn) { try { fn(type, d); } catch (e) { /* the page's problem */ } } });
contextBridge.exposeInMainWorld("bccNet", {
  on(f) { if (!fn && typeof f === "function") fn = f; },
  tell(type, d) { ipcRenderer.send("net:tell", String(type), d); },
});
