// The phone app tried for real on an Android emulator (CI: .github/workflows/android.yml). It never signs in: it adds a
// made-up account on the home screen, opens its game (the official game, from the game's own site) to the sign-in
// screen, checks the client's bridge and helper are in the page, then leaves the game for the phone's home screen and
// checks the game went into its small window (picture in picture) and showed the game's picture there.
//   node tools/android-smoke.js [outDir]       needs adb on PATH, a debug build installed, one device or emulator
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PKG = "club.bcclient.app";
const out = process.argv[2] || "smoke-out";
fs.mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log("[smoke] " + s);
function shot(name) { try { fs.writeFileSync(path.join(out, name + ".png"), execFileSync("adb", ["exec-out", "screencap", "-p"])); } catch (e) { log("no screenshot: " + e.message); } }

async function pages() {
  const r = await fetch("http://127.0.0.1:9222/json");
  return r.json();
}

// one page's DevTools: evaluate JS in it
async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("couldn't connect to " + page.url)); });
  let seq = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  return {
    async eval(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result && r.result.exceptionDetails) throw new Error("in the page: " + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
      return r.result && r.result.result ? r.result.result.value : undefined;
    },
    close: () => ws.close(),
  };
}

async function until(what, fn, ms) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(1000); }
  throw new Error("timed out waiting for " + what + (last ? " (last: " + JSON.stringify(last).slice(0, 300) + ")" : ""));
}

async function main() {
  adb("shell", "am", "force-stop", PKG);
  adb("shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS");
  adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity");
  const pid = await until("the app to start", async () => adb("shell", "pidof", PKG), 30000);
  adb("forward", "tcp:9222", "localabstract:webview_devtools_remote_" + pid.split(/\s+/)[0]);
  log("app running, pid " + pid);

  const home = await until("the home screen", async () => (await pages()).find((p) => /^https?:\/\/localhost/.test(p.url)), 60000);
  const H = await connect(home);
  await until("the home screen to draw", () => H.eval("!!document.querySelector('main .card')"), 30000);
  const info = await H.eval("window.Capacitor.Plugins.BCGame.info()");
  log("phone: " + JSON.stringify(info));
  shot("1-home");

  // a made-up account, no password, nothing switched on: the game only opens to its sign-in screen
  await H.eval(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector("main .card button.main").click(); await wait(500);
    const ins = document.querySelectorAll("#sheet input[type=text]");
    ins[0].value = "Smoke test"; ins[1].value = "";
    [...document.querySelectorAll("#sheet button")].find((b) => /Add this account/.test(b.textContent)).click(); await wait(800);
    return true; })()`);
  shot("2-account");
  await H.eval(`(async () => { document.querySelector("main .card button.main").click(); return true; })()`);
  log("Play pressed");

  const game = await until("the game's page", async () => (await pages()).find((p) => /bondage/.test(p.url) && p.type === "page"), 90000);
  log("game page: " + game.url);
  const P = await connect(game);
  const st = await until("the game's sign-in screen", () => P.eval(`(() => { const s = { screen: String(window.CurrentScreen || ""), ver: String(window.GameVersion || ""), bridge: !!window.__bcc, helper: !!window.__bccAgent, connected: !!window.ServerIsConnected }; return s.screen === "Login" && s.connected ? s : null; })()`), 150000);
  log("in the game: " + JSON.stringify(st));
  if (!st.bridge || !st.helper) throw new Error("the client's bridge or helper isn't in the game's page");
  shot("3-game");

  // leave the game: it should shrink into its small window, the game's whole picture (not in a room)
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  const pip = await until("the small window", () => P.eval(`document.documentElement.getAttribute("data-bcc-pip-mode")`), 20000).catch((e) => "none: " + e.message);
  log("small window: " + pip);
  await sleep(1500);
  shot("4-pip");
  const dump = adb("shell", "dumpsys", "activity", "activities");
  const inPip = /mode=pinned|windowingMode=pinned|pinned/.test(dump);
  log("pinned window in the activity list: " + inPip);
  if (info.pip && info.sdk >= 31 && pip !== "game") throw new Error("the game didn't go small on leaving it (" + pip + ")");

  P.close(); H.close();
  log("all good");
}

main().catch((e) => { console.error("[smoke] FAILED: " + (e && e.stack || e)); shot("failed"); process.exit(1); });
