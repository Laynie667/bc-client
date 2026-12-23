// npx electron tools/make-android-icons.js: the phone app's icons and start screens, the same pink BC tile as the
// desktop's (tools/make-icon.js), drawn with Electron itself at every size Android wants.
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const res = path.join(__dirname, "..", "android", "app", "src", "main", "res");
const GRAD = "linear-gradient(140deg, #f07ab0 0%, #d14f93 42%, #7d45c9 100%)";
// the ring and "BC", drawn in a 480 x 480 box (the desktop tile's own size)
const MARK = `<div class="mark"><div class="ring"></div><div class="bc">BC</div></div>`;
const MARK_CSS = `.mark { position: absolute; width: 480px; height: 480px; transform-origin: 0 0; }
.ring { position: absolute; left: 50%; top: 76px; width: 150px; height: 150px; margin-left: -75px; border: 26px solid #fff; border-radius: 50%; box-sizing: border-box; opacity: .95; }
.ring::after { content: ""; position: absolute; left: 50%; bottom: -60px; width: 26px; height: 46px; margin-left: -13px; background: #fff; border-radius: 6px; }
.bc { position: absolute; left: 0; right: 0; bottom: 54px; text-align: center; font: 800 150px/1 "Segoe UI", system-ui, sans-serif; color: #fff; letter-spacing: -4px; text-shadow: 0 6px 18px rgba(60, 0, 70, .35); }`;
const page = (w, h, css, body) => `<!DOCTYPE html><html><head><style>html, body { margin: 0; width: ${w}px; height: ${h}px; background: transparent; overflow: hidden; } ${MARK_CSS} ${css}</style></head><body>${body}</body></html>`;

// the shapes, each drawn once big and then made smaller
const SHAPES = {
  // the old-style square icon (phones before Android 8, and some launchers): the whole tile
  square: page(512, 512, `.tile { position: absolute; inset: 16px; border-radius: 112px; background: ${GRAD}; box-shadow: inset 0 -18px 40px rgba(40,0,60,.35), inset 0 14px 30px rgba(255,255,255,.18); } .mark { left: 16px; top: 16px; }`, `<div class="tile"></div>${MARK}`),
  round: page(512, 512, `.tile { position: absolute; inset: 8px; border-radius: 50%; background: ${GRAD}; } .mark { left: 68px; top: 68px; transform: scale(.783); }`, `<div class="tile"></div>${MARK}`),
  // Android 8 and up: the phone cuts its own shape from a 108 x 108 picture; what matters sits in the middle 72 x 72
  foreground: page(432, 432, `.mark { left: 72px; top: 72px; transform: scale(.6); }`, MARK),
};

async function draw(html, w, h) {
  const win = new BrowserWindow({ width: w, height: h, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 500));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
  win.destroy();
  return img.resize({ width: w, height: h });
}

const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

// (a window closed between drawings must not end the app)
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const square = await draw(SHAPES.square, 512, 512), round = await draw(SHAPES.round, 512, 512), fg = await draw(SHAPES.foreground, 432, 432);
  for (const [d, k] of Object.entries(DENS)) {
    const dir = path.join(res, "mipmap-" + d);
    const n = Math.round(48 * k), f = Math.round(108 * k);
    fs.writeFileSync(path.join(dir, "ic_launcher.png"), square.resize({ width: n, height: n, quality: "best" }).toPNG());
    fs.writeFileSync(path.join(dir, "ic_launcher_round.png"), round.resize({ width: n, height: n, quality: "best" }).toPNG());
    fs.writeFileSync(path.join(dir, "ic_launcher_foreground.png"), fg.resize({ width: f, height: f, quality: "best" }).toPNG());
  }
  // the start screens: the tile in the middle of the app's own dark colour, at every size the project had
  for (const dir of fs.readdirSync(res).filter((x) => /^drawable/.test(x))) {
    const file = path.join(res, dir, "splash.png");
    if (!fs.existsSync(file)) continue;
    const b = fs.readFileSync(file), w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    const s = Math.round(Math.min(w, h) * 0.38);
    const html = `<!DOCTYPE html><html><head><style>html, body { margin: 0; width: ${w}px; height: ${h}px; background: #17131a; overflow: hidden; }
img { position: absolute; left: ${Math.round((w - s) / 2)}px; top: ${Math.round((h - s) / 2)}px; width: ${s}px; height: ${s}px; }</style></head>
<body><img src="data:image/png;base64,${square.toPNG().toString("base64")}"></body></html>`;
    fs.writeFileSync(file, (await draw(html, w, h)).toPNG());
  }
  console.log("icons and start screens written under " + res);
  app.exit(0);
});
