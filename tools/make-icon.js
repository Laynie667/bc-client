// electron tools/make-icon.js: draws the app's icon (build/icon.png, 512 x 512) with Electron itself, from plain HTML.
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const html = `<!DOCTYPE html><html><head><style>
html, body { margin: 0; width: 512px; height: 512px; background: transparent; overflow: hidden; }
.tile { position: absolute; inset: 16px; border-radius: 112px; background: linear-gradient(140deg, #f07ab0 0%, #d14f93 42%, #7d45c9 100%);
  box-shadow: inset 0 -18px 40px rgba(40, 0, 60, .35), inset 0 14px 30px rgba(255, 255, 255, .18); }
.ring { position: absolute; left: 50%; top: 92px; width: 150px; height: 150px; margin-left: -75px; border: 26px solid #fff; border-radius: 50%; box-sizing: border-box; opacity: .95; }
.ring::after { content: ""; position: absolute; left: 50%; bottom: -60px; width: 26px; height: 46px; margin-left: -13px; background: #fff; border-radius: 6px; }
.bc { position: absolute; left: 0; right: 0; bottom: 70px; text-align: center; font: 800 150px/1 "Segoe UI", system-ui, sans-serif; color: #fff; letter-spacing: -4px;
  text-shadow: 0 6px 18px rgba(60, 0, 70, .35); }
</style></head><body><div class="tile"></div><div class="ring"></div><div class="bc">BC</div></body></html>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 600));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const out = path.join(__dirname, "..", "build", "icon.png");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, img.resize({ width: 512, height: 512 }).toPNG());
  console.log("wrote " + out);
  app.exit(0);
});
