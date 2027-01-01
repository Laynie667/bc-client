// The phone app tried for real on an Android emulator (CI: .github/workflows/android.yml). It never signs in: it adds a
// made-up account on the home screen, opens its game (the official game, from the game's own site) to the sign-in
// screen, checks the client's bridge and helper are in the page, then leaves the game for the phone's home screen and
// checks the game went into its small window (picture in picture) and showed the game's picture there.
// (v0.22) It plays upright, the way a handheld does: the game on top, the chat docked under it with its row of big
// buttons; the Back menu's whole-screen chat and back; and in the small window a beep shows in its chat strip and
// comes up as an alert with a Reply. The chat bubble is tried too, and only logged (test phones differ there).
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
const said = [];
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
  const tag = page.url.startsWith("https://localhost") ? "home" : /appassets\.androidplatform\.net/.test(page.url) ? "chat" : "game";
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); return; }
    // (what the page says in its console, and its errors: kept for when something goes wrong)
    if (d.method === "Runtime.consoleAPICalled") said.push(tag + " " + d.params.type + ": " + d.params.args.map((a) => a.value !== undefined ? String(a.value) : a.description || a.type).join(" ").slice(0, 400));
    if (d.method === "Runtime.exceptionThrown") said.push(tag + " EXCEPTION: " + JSON.stringify(d.params.exceptionDetails).slice(0, 400));
  };
  const send = (method, params) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  send("Runtime.enable", {});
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

  // (v0.22) upright, a handheld
  await H.eval("window.__bccSettings({ orient: 'upright', alerts: 'me' })");
  // a made-up account, no password, nothing switched on: the game only opens to its sign-in screen
  await H.eval(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector("main .card button.main").click(); await wait(500);
    const ins = document.querySelectorAll("#sheet input[type=text]");
    ins[0].value = "Smoke test"; ins[1].value = "";
    [...document.querySelectorAll("#sheet button")].find((b) => /Add this account/.test(b.textContent)).click(); await wait(800);
    return true; })()`);
  shot("2-account");
  // (the sheet closes and the list redraws a moment later: wait for the account's own Play button)
  await until("the account's Play button", () => H.eval(`document.querySelector("#sheet").hidden && [...document.querySelectorAll("main .card button.main")].some((b) => b.textContent === "Play")`), 15000);
  const press = () => H.eval(`(() => { const b = [...document.querySelectorAll("main .card button.main")].find((x) => x.textContent === "Play"); if (b) b.click(); return !!b; })()`);
  await press();
  log("Play pressed");
  // (pressed and nothing happening after 20 s: once more, and say so)
  setTimeout(async () => { try { if (!(await pages()).some((p) => /bondage/.test(p.url))) { log("no game page after 20 s: pressing Play again"); await press(); } } catch (e) { /* fine */ } }, 20000);
  let lastToast = "";
  const watchToasts = setInterval(() => { H.eval("document.querySelector('#toast').textContent").then((t) => { if (t && t !== lastToast) { lastToast = t; log("home screen says: " + t); } }, () => {}); }, 500);

  setTimeout(() => shot("2b-after-play"), 6000);
  const game = await until("the game's page", async () => (await pages()).find((p) => /bondage/.test(p.url) && p.type === "page"), 90000)
    .catch(async (e) => { try { log("pages the phone has: " + JSON.stringify((await pages()).map((p) => ({ type: p.type, url: p.url })))); } catch (x) { log("no page list: " + x.message); } throw e; });
  clearInterval(watchToasts);
  log("game page: " + game.url);
  const P = await connect(game);
  const st = await until("the game's sign-in screen", () => P.eval(`(() => { const s = { screen: String(window.CurrentScreen || ""), ver: String(window.GameVersion || ""), bridge: !!window.__bcc, helper: !!window.__bccAgent, connected: !!window.ServerIsConnected }; return s.screen === "Login" && s.connected ? s : null; })()`), 150000);
  log("in the game: " + JSON.stringify(st));
  if (!st.bridge || !st.helper) throw new Error("the client's bridge or helper isn't in the game's page");
  shot("3-game");

  // (v0.14) the chat over the game: the game's page has the chat's hooks, the chat page is up for this account, and two
  // chat servers inside it join over a real direct connection (the self-test); then it's shown from the Back menu
  const hooks = await P.eval(`typeof window.__bcc.chat === "function" && typeof window.__bcc.net === "function"`);
  if (!hooks) throw new Error("the game's page has no chat hooks (bcc/shim.js)");
  const chatPg = await until("the chat page", async () => (await pages()).find((p) => /appassets\.androidplatform\.net\/assets\/public\/chat\.html/.test(p.url)), 30000);
  const C = await connect(chatPg);
  const cst = await until("the chat page to start", () => C.eval(`window.__bccChatState && window.__bccChatState().panel ? window.__bccChatState() : null`), 30000);
  log("chat page: " + JSON.stringify(cst));
  if (!cst.secure || !cst.webrtc) throw new Error("the chat page can't lock or connect (" + JSON.stringify(cst) + ")");
  const selfTest = await C.eval("window.__bccChatSelfTest()");
  log("chat self-test: " + JSON.stringify(selfTest));
  if (!selfTest || !selfTest.ok) throw new Error("the chat's self-test failed: " + JSON.stringify(selfTest));

  // (v0.22) upright: the chat docked under the game, with its buttons; the game's picture just fits on top
  const dk = await until("the chat docked under the game", () => C.eval("(() => { const s = window.__bccChatState(); return s.docked && s.shown ? s : null; })()"), 20000);
  log("docked: " + JSON.stringify({ docked: dk.docked, pad: dk.pad, quick: dk.quick }));
  if (dk.pad !== 6 || dk.quick < 1) throw new Error("the docked chat has no buttons or quick replies (" + JSON.stringify(dk) + ")");
  const shape = await P.eval("({ w: innerWidth, h: innerHeight, fill: document.documentElement.hasAttribute('data-bcc-fill') })");
  log("the game's shape upright: " + JSON.stringify(shape));
  if (!(shape.w / shape.h > 1.8 && shape.w / shape.h < 2.25)) throw new Error("upright, the game isn't its own shape on top (" + JSON.stringify(shape) + ")");
  await sleep(1000);
  shot("3a-handheld");
  const q = await C.eval("window.__bccChatQuick({ kind: 'screen', screen: 'wardrobe' })");
  log("a big button, through to the game: " + JSON.stringify(q));
  if (!q || typeof q !== "object") throw new Error("the docked chat's buttons don't reach the game");
  adb("shell", "input", "keyevent", "KEYCODE_BACK");
  await sleep(1500);
  const tapText = (text) => {
    adb("shell", "uiautomator", "dump", "/sdcard/bcc-ui.xml");
    const xml = adb("exec-out", "cat", "/sdcard/bcc-ui.xml");
    const m = xml.match(new RegExp('text="' + text + '"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"'));
    if (!m) return false;
    adb("shell", "input", "tap", String((+m[1] + +m[3]) >> 1), String((+m[2] + +m[4]) >> 1));
    return true;
  };
  // (a fresh test phone shows its own "Viewing full screen" tip over the game the first time, and Back goes to that:
  // "Got it", and Back again)
  const CHAT = "Chat, whole screen";
  let menuUp = tapText(CHAT);
  for (let i = 0; !menuUp && i < 3; i++) {
    if (tapText("Got it")) { log("the phone's full-screen tip: Got it"); await sleep(1000); }
    adb("shell", "input", "keyevent", "KEYCODE_BACK");
    await sleep(1500);
    menuUp = tapText(CHAT);
  }
  if (!menuUp) { shot("3b-menu"); throw new Error("no " + CHAT + " in the game's menu"); }
  await until("the chat over the whole screen", () => C.eval("(() => { const s = window.__bccChatState(); return s.shown && !s.docked; })()"), 10000);
  await sleep(1000);
  shot("3c-chat");
  adb("shell", "input", "keyevent", "KEYCODE_BACK");
  await until("the chat docked again by Back", () => C.eval("window.__bccChatState().docked"), 10000);
  log("chat: over the whole screen from the menu, docked again by Back");

  // (v0.22) the chat popped out into a bubble: tried, and only logged
  try { adb("shell", "cmd", "notification", "set_bubbles", PKG, "1"); } catch (e) { log("couldn't allow bubbles from here: " + String(e.message).split("\n")[0]); }
  adb("shell", "input", "keyevent", "KEYCODE_BACK");
  await sleep(1500);
  if (tapText("Pop the chat out \\(a bubble over other apps\\)")) {
    await sleep(3000);
    shot("3d-bubble");
    if (tapText("Not now")) log("bubble: this phone has bubbles off for the app (the app said how to turn them on)");
    const bp = (await pages()).find((p) => /bubble=1/.test(p.url));
    log("bubble: " + (bp ? "its chat page is up" : "no bubble page (yet)"));
    if (bp) {
      const B = await connect(bp);
      const bs = await until("the bubble chat started", () => B.eval("(() => { const s = window.__bccChatState && window.__bccChatState(); return s && s.panel ? s : null; })()"), 15000).catch((e) => "not started: " + e.message);
      log("bubble chat: " + JSON.stringify(bs));
      log("bubble page: " + JSON.stringify(await B.eval("({ w: innerWidth, h: innerHeight, bg: getComputedStyle(document.body).backgroundColor, vis: document.visibilityState, lines: document.querySelectorAll(\".chat-line, .line\").length })").catch((e) => String(e.message))));
      B.close();
    }
    await sleep(3000);
    shot("3e-bubble-later");
    adb("shell", "input", "keyevent", "KEYCODE_BACK");
    await sleep(1500);
    if (!(await C.eval("window.__bccChatState().docked").catch(() => false))) { adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity"); await sleep(2000); await H.eval(`(() => { const b = [...document.querySelectorAll("main .card button.main")].find((x) => x.textContent === "Switch to"); if (b) b.click(); return !!b; })()`); await sleep(3000); }
  } else { log("bubble: no menu item (older Android)"); adb("shell", "input", "keyevent", "KEYCODE_BACK"); await sleep(1000); }

  // leave the game: it should shrink into its small window, the game's whole picture (not in a room).
  // (Android gives the app a moment to draw its small window and gives up if it can't: a test phone still busy starting
  // its own apps once ran out of time ("Enter PiP was aborted via a scheduled timeout"). So let it settle first, and on
  // a give-up bring the game back from the home screen's "Switch to" and leave it once more)
  await sleep(5000);
  const pipMode = () => P.eval(`document.documentElement.getAttribute("data-bcc-pip-mode")`);
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  let pip = await until("the small window", pipMode, 20000).catch((e) => "none: " + e.message);
  if (pip !== "game") {
    log("no small window (" + pip + "): the game back, and leave it once more");
    adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity");
    await sleep(2000);
    await H.eval(`(() => { const b = [...document.querySelectorAll("main .card button.main")].find((x) => x.textContent === "Switch to"); if (b) b.click(); return !!b; })()`);
    await sleep(5000);
    adb("shell", "input", "keyevent", "KEYCODE_HOME");
    pip = await until("the small window", pipMode, 25000).catch((e) => "none: " + e.message);
  }
  log("small window: " + pip);
  await sleep(1500);
  shot("4-pip");
  // (v0.22) a beep while small: the strip along the small window shows it, and it's an alert with a Reply
  await P.eval(`(() => { const L = window.FriendListBeepLog; if (!Array.isArray(L)) return false; L.push({ MemberNumber: 777, MemberName: "Smoke Friend", Message: "moo from the smoke test", Time: new Date() }); return true; })()`);
  const strip = await until("the small window's chat strip", () => P.eval(`(() => { const e = document.getElementById("bcc-pip-chat"); return e ? e.textContent : null; })()`), 10000).catch((e) => "none: " + e.message);
  log("small window's chat strip: " + JSON.stringify(strip));
  await sleep(1000);
  shot("4b-pip-chat");
  if (pip === "game" && !/moo from the smoke test/.test(String(strip))) throw new Error("the small window's chat strip didn't show the beep");
  const notes = await until("the beep's alert", async () => { const d = adb("shell", "dumpsys", "notification", "--noredact"); return /moo from the smoke test/.test(d) ? d : null; }, 15000).catch(() => "");
  const ours = notes ? notes.split("\n").filter((l) => /Smoke Friend|moo from the smoke|Reply|bcc_reply|chat-alerts/.test(l)).slice(0, 12) : [];
  log("the beep's alert: " + (ours.length ? "\n    " + ours.map((l) => l.trim().slice(0, 160)).join("\n    ") : "none"));
  if (!notes) throw new Error("a beep while away didn't come up as an alert");
  if (!/Reply/.test(notes)) throw new Error("the beep's alert has no Reply");
  C.close();
  const dump = adb("shell", "dumpsys", "activity", "activities");
  const inPip = /mode=pinned|windowingMode=pinned|pinned/.test(dump);
  log("pinned window in the activity list: " + inPip);
  if (info.pip && info.sdk >= 31 && pip !== "game") throw new Error("the game didn't go small on leaving it (" + pip + ")");

  P.close(); H.close();
  log("all good");
}

function dumpLogs() {
  if (said.length) { log("what the pages said:"); for (const l of said.slice(-40)) console.log("    " + l); }
  try {
    const lc = execFileSync("adb", ["logcat", "-d", "-v", "time"], { encoding: "utf8", maxBuffer: 64 * 1048576 });
    fs.writeFileSync(path.join(out, "logcat.txt"), lc);
    const ours = lc.split("\n").filter((l) => /BCC|AndroidRuntime|FATAL|club\.bcclient|Capacitor|chromium.*Console/i.test(l));
    log("the phone's log, ours (" + ours.length + " lines, last 60):");
    for (const l of ours.slice(-60)) console.log("    " + l);
  } catch (e) { log("no logcat: " + e.message); }
}

main().then(() => dumpLogs(), (e) => { console.error("[smoke] FAILED: " + (e && e.stack || e)); shot("failed"); dumpLogs(); process.exit(1); });
