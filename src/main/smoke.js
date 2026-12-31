// npm run smoke: the client tried for real, start to finish, in a throwaway data folder. It opens the real game (up to
// its sign-in screen: it never signs in to anything), puts in a test add-on, and checks every piece. The sign-in step is
// tried against a stand-in for the game's sign-in function inside the test tab, so nothing reaches the server.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const PF = require("./platform");

const results = [];
function ok(cond, name, extra) {
  results.push({ ok: !!cond, name });
  console.log((cond ? "  ✓ " : "  ✗ ") + name + (extra !== undefined ? "   " + JSON.stringify(extra).slice(0, 300) : ""));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } await sleep(step); }
  return null;
}
// timers and the page's own frames, over 3 seconds (50 timer ticks a second asked for)
const SPEED = "new Promise((r) => { let n = 0, f = 0; const i = setInterval(() => n++, 20); const raf = () => { f++; if (go) requestAnimationFrame(raf); }; let go = true; requestAnimationFrame(raf); setTimeout(() => { go = false; clearInterval(i); r({ n, f, vis: document.visibilityState, hidden: document.hidden }); }, 3000); })";

async function run({ app, games, accounts, addons, logbook, runCompat, gameCheck, settings, state, dataDir, tabs, runQuick, home, tools, farm, chat, servers, translator }) {
  const t0 = Date.now();
  console.log("BC Client smoke test. Throwaway data folder: " + dataDir);
  try {
    // 0. (v0.15) the translator's engine starts in the client as built (its files outside the app's archive, for its worker)
    if (translator) {
      const tc = await translator.check().catch((e) => ({ error: String(e && e.message || e) }));
      ok(tc && tc.answered, "the chat translator's engine starts" + (tc && tc.ms ? " (" + tc.ms + " ms)" : ""), tc);
      translator.stop();
      // (v0.17) the language spotter's files are in the app as built, whole (the panel gets them from here)
      const crypto = require("node:crypto");
      const fd = path.join(__dirname, "../translate/fasttext"), want = { "fasttext_wasm.wasm": "ef84129d43648c3f0bded0e7cc3cb03b8855f22c7a1ab9d5515474b62ff3110e", "lid.176.ftz": "8f3472cfe8738a7b6099e8e999c3cbfae0dcd15696aac7d7738a8039db603e83" };
      const bad = Object.entries(want).filter(([f, h]) => { try { return crypto.createHash("sha256").update(fs.readFileSync(path.join(fd, f))).digest("hex") !== h; } catch (e) { return true; } }).map(([f]) => f);
      ok(!bad.length && fs.existsSync(path.join(fd, "fasttext_wasm.js")), "the language spotter's files are here, whole", bad);
    }
    // 0b. (v0.19) the studio pack's fence, with this very program as Node (as tools.js runs it): a stand-in studio reads its
    // own folder and saves in its data folder, but can't read your home folder, write elsewhere or start a program
    {
      const os = require("node:os"), http = require("node:http"), { spawn } = require("node:child_process");
      const { fencedArgs, fencedEnv } = require("./studiopack");
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-fence-")), pk = path.join(root, "pack"), data = path.join(root, "data");
      fs.mkdirSync(path.join(pk, "studio"), { recursive: true }); fs.mkdirSync(data);
      fs.writeFileSync(path.join(pk, "studio", "server.mjs"), `import { createServer } from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const D = process.env.FARM_STUDIO_DATA, t = {}; const f = (n, g) => { try { g(); t[n] = "allowed"; } catch (e) { t[n] = e.code || e.message; } };
f("own", () => fs.readFileSync(new URL(import.meta.url))); f("data", () => fs.writeFileSync(path.join(D, "x.txt"), "x"));
f("home", () => fs.readdirSync(os.homedir())); f("out", () => fs.writeFileSync(path.join(D, "..", "y.txt"), "y"));
f("program", () => process.getBuiltinModule("node:child_process").execFileSync(process.execPath, ["-e", "1"]));
createServer((q, r) => r.end(JSON.stringify(t))).listen(Number(process.argv[3]), "127.0.0.1");`);
      const port = 47700 + Math.floor(Math.random() * 90);
      const c = spawn(process.execPath, fencedArgs(pk, data, port), { cwd: data, env: fencedEnv(data), windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let err = ""; c.stderr.on("data", (b) => (err += b));
      const got = await waitFor(() => new Promise((done) => http.get({ host: "127.0.0.1", port, path: "/" }, (r) => { let s = ""; r.on("data", (x) => (s += x)); r.on("end", () => { try { done(JSON.parse(s)); } catch (e) { done(null); } }); }).on("error", () => done(null))), 15000, 300);
      try { c.kill(); } catch (e) { /* gone */ }
      ok(got && got.own === "allowed" && got.data === "allowed" && got.home === "ERR_ACCESS_DENIED" && got.out === "ERR_ACCESS_DENIED" && got.program === "ERR_ACCESS_DENIED",
        "the studio pack's fence holds with this program as Node (own folder and data only, no programs)", got || err.slice(-300));
      setTimeout(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* fine */ } }, 1500);
    }
    // 1. the game's site (asked up to three times: it drops out for a moment now and then, and once was enough to sink a
    // whole test run. If it's still gone, everything after this needs it, so the test stops here and says why)
    let ver = null;
    for (let i = 0; i < 3 && !ver; i++) {
      if (i) { console.log("  (the game's site didn't answer; asking again in 20 s)"); await sleep(20000); }
      ver = await gameCheck();
    }
    ok(/^R\d+$/.test(ver || ""), "found the game's newest version on its site", ver);
    if (!ver) throw Object.assign(new Error("the game's site didn't answer three times in a row, so nothing past this can be tried (the rest all need the game)"), { stop: true });
    const compatRun = runCompat({});   // (reads every function of this version and the one before, in the background)

    // 2. an account with the test add-on
    const a = accounts.add({ label: "Smoke" });
    const ad = addons.installFile(path.join(__dirname, "../../test/fixtures/smoke.user.js"));
    ok(ad.id === "bc-client-smoke-test" && ad.runAt === "document-end", "a userscript from a file goes in, header read", { id: ad.id, runAt: ad.runAt });
    accounts.update(a.id, { addons: [ad.id] });

    // 3. its tab, up to the sign-in screen
    const w = await games.open(a.id);
    const exec = (code) => w.wc.executeJavaScript(code);
    ok(tabs.has(a.id) && tabs.active === a.id && !tabs.popped(a.id) && home() && home().contentView.children.includes(w.view), "it opens as a tab in the client's window, and that tab is up");
    const atLogin = await waitFor(() => w.status.screen === "Login" && w.status.ver, 120000);
    ok(atLogin, "the game loads to its sign-in screen", { screen: w.status.screen, ver: w.status.ver, connected: w.status.connected });
    ok(await waitFor(() => w.status.connected, 30000), "the game connected to its server");
    const early = await exec("window.__bccEarly");
    ok(early && early.game === "undefined", "the client's helper is in before the game's own scripts", early);
    ok(await exec("typeof window.__bccAgent === 'object' && Object.isFrozen(window.__bccAgent)"), "the helper's handle can't be swapped out");
    const view = w.view.getBounds(), [cw, ch] = home().getContentSize();
    ok(view.y >= 60 && view.y <= 90 && view.width === cw && Math.abs(view.y + view.height - ch) <= 2, "the game sits under the strip and the quick bar, filling the rest of the window", { view, content: [cw, ch] });

    // 3b. (v0.4) an add-on of your own from the home window: pasted code and a dropped link, each looked at first
    {
      const hw = home().webContents, hx = (code) => hw.executeJavaScript(code);
      const modalText = "(() => { const t = document.querySelector('#modal-box h1'); return t && /^Add /.test(t.textContent) && !document.querySelector('#modal').hidden ? document.querySelector('#modal-box').textContent : null; })()";
      ok(await waitFor(() => hx("typeof bcc === 'object' && typeof bcc.pathOf === 'function' && typeof S === 'object' && !!S"), 15000), "the home window can ask where a dropped file is");
      await hx("show('addons'); 0");
      ok(await waitFor(() => hx("!!document.querySelector('#tab-addons.on') && ['Look at it', 'From a file…', 'Paste code…'].every((t) => [...document.querySelectorAll('#tab-addons button')].some((b) => b.textContent === t))"), 10000), "the Add-ons tab has Look at it, From a file… and Paste code…");
      await hx("[...document.querySelectorAll('#tab-addons button')].find((b) => b.textContent === 'Paste code…').click(); 0");
      await hx("document.querySelector('#modal-box textarea').value = '// ==UserScript==\\n// @name Smoke Paste\\n// @version 0.0.1\\n// ==/UserScript==\\nwindow.__smokePaste = 1;'; [...document.querySelectorAll('#modal-box button')].find((b) => b.textContent === 'Look at it').click(); 0");
      const look = await waitFor(() => hx(modalText), 10000);
      ok(look && /Add Smoke Paste\?/.test(look) && /pasted code/.test(look) && /Kept as it is/.test(look), "pasted code: a look at it before it goes in", look && look.slice(0, 160));
      await hx("[...document.querySelectorAll('#modal-box button')].find((b) => b.textContent === 'Add it').click(); 0");
      const pasted = await waitFor(() => addons.all().find((x) => x.name === "Smoke Paste") || null, 10000);
      ok(pasted && pasted.source === "paste" && await waitFor(() => hx("document.querySelector('#modal').hidden"), 5000), "Add it: in, and the look closes");
      // a link dropped on the window: a GitHub page for the file, so its raw file is fetched
      await hx(`(() => { const dt = new DataTransfer(); dt.setData("text/uri-list", "https://github.com/Laynie667/BnBfarms/blob/main/dist/farmhand-dispensary.user.js"); document.querySelector("#tab-addons").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); return 0; })()`);
      const dropped = await waitFor(() => hx(modalText), 30000);
      ok(dropped && /GitHub's page for the file/.test(dropped) && /raw\.githubusercontent\.com/.test(dropped) && /Dispensary/.test(dropped), "a link dropped on the window: a look at it (a GitHub page, so its raw file)", dropped && dropped.slice(0, 160));
      // (a look that didn't come, GitHub being slow, is said above; the rest of the test still goes on)
      await hx("(() => { const b = [...document.querySelectorAll('#modal-box button')].find((x) => x.textContent === 'Cancel'); if (b) b.click(); return 0; })()");
      ok(!addons.all().some((x) => /Dispensary/.test(x.name)), "Cancel: nothing put in");
      if (pasted) addons.remove(pasted.id);
      await hx("show('accounts'); 0");
      // (v0.18) the client's own words: the game says its language, and a language picked in Settings comes in at once
      ok(await waitFor(() => /^[A-Z]{2}$/.test(String(w.status.lang || "")), 10000), "the game says which language it's in", w.status.lang);
      const sideSettings = "[...document.querySelectorAll('#side > button')].find((b) => b.dataset.tab === 'settings').textContent.trim()";
      await hx("bcc.ask('settings', { uiLang: 'de' }).then(() => 0)");
      const de = await waitFor(() => hx("document.documentElement.lang === 'de' && " + sideSettings + " !== 'Settings' ? " + sideSettings + " : ''"), 8000);
      ok(!!de, "German picked in Settings: Home is in German straight away (" + de + ")", de);
      await hx("bcc.ask('settings', { uiLang: '' }).then(() => 0)");
      ok(await waitFor(() => hx("document.documentElement.lang === 'en' && " + sideSettings + " === 'Settings'"), 8000), "back to the game's language (English) when the choice goes back to the game's");
    }

    // 4. the add-on and its GM_ functions
    const smoke = await waitFor(() => exec("window.__smoke && (window.__smoke.xhrStatus || window.__smoke.xhrError) ? window.__smoke : null"), 30000);
    ok(smoke && smoke.ran, "the userscript ran");
    ok(smoke && smoke.objRoundTrip, "GM_setValue / GM_getValue keep an object");
    ok(smoke && smoke.deleted, "GM_deleteValue");
    ok(smoke && smoke.list && smoke.list.join() === "obj,runs", "GM_listValues", smoke && smoke.list);
    ok(smoke && smoke.othersBlocked && smoke.ownWithoutKey, "no script can read an add-on's storage without that add-on's own key");
    ok(smoke && smoke.info === "BC Client", "GM_info");
    ok(smoke && smoke.xhrStatus === 200 && smoke.xhrHasGame, "GM_xmlhttpRequest goes through the client", { status: smoke && smoke.xhrStatus, error: smoke && smoke.xhrError });
    const menu = await waitFor(() => w.menu.length ? w.menu : null, 5000);
    ok(menu && menu[0].caption === "Say hello" && menu[0].addonName === "BC Client smoke test", "GM_registerMenuCommand reaches the client (the tab's menu and the quick bar)");
    if (menu) { games.send(w, "menu", { id: menu[0].id }); }
    ok(await waitFor(() => exec("window.__smoke.menuClicked"), 5000) === 1, "clicking it runs the add-on's command");
    ok(w.gm[ad.id] && w.gm[ad.id].runs === "1", "the add-on's storage reached the client");

    // 5. full speed when you're not looking: on another tab, and with the whole window out of sight
    // TEMP intel-speed diagnostics (not checks): how busy the page is, and what the system makes of its processes
    const DIAG = "new Promise((r) => { const W = window, t0 = performance.now(); let n = 0, f = 0, gf = 0, frameMs = 0, maxFrame = 0, maxGap = 0, last = t0, longMs = 0, longN = 0, obs = null;"
      + " try { obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) { longMs += e.duration; longN++; } }); obs.observe({ type: 'longtask' }); } catch (e) { longN = -1; }"
      + " const i = setInterval(() => { const now = performance.now(); if (now - last > maxGap) maxGap = now - last; last = now; n++; }, 20);"
      + " const orig = W.requestAnimationFrame; W.requestAnimationFrame = function (cb) { return orig.call(W, (t) => { const s = performance.now(); try { cb(t); } finally { const d = performance.now() - s; frameMs += d; if (d > maxFrame) maxFrame = d; gf++; } }); };"
      + " let go = true; const raf = () => { f++; if (go) orig.call(W, raf); }; orig.call(W, raf);"
      + " setTimeout(() => { go = false; clearInterval(i); W.requestAnimationFrame = orig; try { obs && obs.disconnect(); } catch (e) { } r({ n, f, gf, frameMs: Math.round(frameMs), maxFrame: Math.round(maxFrame), longMs: Math.round(longMs), longN, maxGap: Math.round(maxGap), el: Math.round(performance.now() - t0), vis: document.visibilityState }); }, 3000); })";
    const cp = require("node:child_process");
    const procs = () => {
      try {
        const m = require("electron").app.getAppMetrics(), rpid = w.wc.getOSProcessId(), pri = {};
        if (!PF.isWin) for (const line of cp.execFileSync("ps", ["-o", "pid=,pri=,nice=,state=", "-p", m.map((x) => x.pid).join(",")], { encoding: "utf8", timeout: 4000 }).trim().split("\n")) { const [pid, p, ni, st] = line.trim().split(/\s+/); pri[pid] = p + "/" + ni + "/" + st; }
        return m.map((x) => x.type.slice(0, 3) + (x.pid === rpid ? "*" : "") + ":" + Math.round(x.cpu.percentCPUUsage) + "%" + (x.cpu.idleWakeupsPerSecond != null ? "," + x.cpu.idleWakeupsPerSecond + "w" : "") + (pri[x.pid] ? "," + pri[x.pid] : "")).join(" ");
      } catch (e) { return "procs: " + String(e && e.message || e).slice(0, 100); }
    };
    const probe = async (label) => { procs(); const p = exec(DIAG); await sleep(1500); const mid = procs(); const r = await p; console.log("  [diag] " + label + " " + JSON.stringify(r) + "\n         procs mid: " + mid + "\n         procs end: " + procs()); return r; };
    if (PF.isMac) { try { console.log("  [diag] machine: " + cp.execFileSync("sysctl", ["-n", "machdep.cpu.brand_string", "hw.ncpu", "hw.memsize"], { encoding: "utf8" }).trim().split("\n").join(" | ") + " | arch " + process.arch); } catch (e) { /* fine */ } }
    console.log("  [diag] pumpMs " + Math.round(1000 / Math.min(120, Number(settings().bgFps) || 60)) + ", gpu " + JSON.stringify(require("electron").app.getGPUFeatureStatus()));
    await probe("A in front (visible)");
    tabs.choose("home");
    await sleep(800);
    await probe("B another tab, pump on");
    games.send(w, "conf", { pumpMs: 0 }); await sleep(600);
    await probe("C another tab, pump OFF (timers alone)");
    games.send(w, "conf", { pumpMs: Math.round(1000 / Math.min(120, Number(settings().bgFps) || 60)) }); await sleep(600);
    const { powerSaveBlocker } = require("electron");
    const psb = powerSaveBlocker.start("prevent-app-suspension"); await sleep(600);
    await probe("D another tab, pump on, app suspension blocked");
    powerSaveBlocker.stop(psb);
    await sleep(800);
    const offTab = await exec(SPEED);
    // (a browser gives a page it thinks is hidden 1 frame and 1 timer a second, so 3 of each in these 3 s. Over 45 frames is
    // fifteen times that: a machine with no graphics card, like GitHub's, draws 25-40 a second on the processor. Timers
    // tick every 20 ms, up to 150; a busy Mac on GitHub managed 59 once, still twenty times a hidden page's 3: over 30.
    // Frames too, since Dec 25: a busy Mac drew 41, still more than ten times a hidden page's 3)
    ok(!w.view.getVisible() && offTab.n > 30 && offTab.f > 30 && !offTab.hidden, "a tab you're not on keeps its timers and its frames going (the game never sees itself hidden)", offTab);
    home().minimize();
    await sleep(800);
    const minimized = await exec(SPEED);
    await probe("F minimized, pump on");   // TEMP intel-speed
    { const psb2 = require("electron").powerSaveBlocker.start("prevent-app-suspension"); await sleep(600); await probe("G minimized, app suspension blocked"); require("electron").powerSaveBlocker.stop(psb2); }   // TEMP intel-speed
    if (PF.isMac && home().isMinimized()) {   // TEMP intel-speed
      try { cp.execFileSync("taskpolicy", ["-B", "-p", String(w.wc.getOSProcessId())], { timeout: 4000 }); console.log("  [diag] taskpolicy -B on the game's page process: done"); } catch (e) { console.log("  [diag] taskpolicy -B: " + String(e && e.message || e).slice(0, 160)); }
      await sleep(600);
      await probe("H minimized, after taskpolicy -B");
    }
    // (a screen with no window manager, as on a test machine with no desktop, can't minimize anything: said, not failed)
    // (the bar is lower here than on another tab: GitHub's Mac, minimized, ran about 21 timer ticks a second, which is
    // still twenty times what a browser allows a page it hides. Over 30 of each in 3 s is ten times that)
    if (!home().isMinimized()) console.log("  (this screen can't minimize a window: the minimized checks are left to a real desktop)");
    else ok(minimized.n > 30 && minimized.f > 30, "...and with the client's window minimized (over 10 timer ticks and 10 frames a second; a browser gives it 1)", minimized);
    const gameFps = await waitFor(() => exec("new Promise((r) => { const a = TimerLastTime; let n = 0, last = a; const i = setInterval(() => { if (TimerLastTime !== last) { n++; last = TimerLastTime; } }, 4); setTimeout(() => { clearInterval(i); r(n); }, 2000); })"), 5000);
    ok(gameFps > 50, "...and the game itself keeps drawing (its own frame clock moved " + gameFps + " times in 2 s, minimized)", gameFps);
    home().restore();
    tabs.choose(a.id);
    await sleep(300);

    // 6. tabs: popped out into its own window and back, without the game reloading; the keys that switch tabs
    await exec("window.__keepMe = 42; 0");
    tabs.popOut(a.id);
    await sleep(1200);
    const own = tabs.hostOf(a.id);
    ok(tabs.popped(a.id) && own && own !== home() && own.contentView.children.includes(w.view) && !home().contentView.children.includes(w.view), "pop out: the game moves into a window of its own");
    ok(await exec("window.__keepMe") === 42 && w.status.screen === "Login", "...without reloading (the page kept what it had)");
    const ownView = w.view.getBounds();
    ok(ownView.y >= 30 && ownView.y <= 50 && ownView.width === own.getContentSize()[0], "...under its own quick bar", ownView);
    tabs.popIn(a.id);
    await sleep(800);
    ok(!tabs.popped(a.id) && home().contentView.children.includes(w.view) && tabs.active === a.id && await exec("window.__keepMe") === 42, "back in the tabs, still without a reload");
    tabs.key({ type: "keyDown", key: "Tab", control: true, shift: false });
    ok(tabs.active === "home", "Ctrl+Tab steps to the next tab (Home, here)", tabs.active);
    tabs.key({ type: "keyDown", key: "2", control: !PF.isMac, meta: PF.isMac });   // (⌘2 on a Mac)
    ok(tabs.active === a.id, "Ctrl+2 picks the second tab", tabs.active);

    // 6b. (v0.5) the small window: the game moves into a little window over everything, its page shows only the game's
    // picture (on the sign-in screen: the whole picture, twice as wide as tall), and comes back without a reload
    ok(games.pip(w, true) && tabs.inPip(a.id), "small window: the game goes into it");
    await sleep(1500);
    const pipWin = tabs.hostOf(a.id);
    ok(pipWin && pipWin !== home() && pipWin.isAlwaysOnTop() && pipWin.contentView.children.includes(w.view), "...a window of its own that stays on top", pipWin && pipWin.getContentSize());
    const pipSize = pipWin.getContentSize(), pipView = w.view.getBounds();
    ok(pipSize[0] < 700 && Math.abs((pipSize[1] - 22) * 2 - pipSize[0]) <= 4 && pipView.y === 22 && pipView.height === pipSize[1] - 22, "...small, the game's shape, under a thin bar to drag it by", { pipSize, pipView });
    const look = await waitFor(() => exec("document.documentElement.getAttribute('data-bcc-pip-mode')"), 5000);
    const hidden = await exec("(() => { const el = [...document.body.children].find((e) => e.tagName !== 'CANVAS' && e.tagName !== 'SCRIPT' && e.tagName !== 'STYLE' && getComputedStyle(e).display !== 'none'); return el ? el.id || el.tagName : ''; })()");
    ok(look === "game" && hidden === "", "...its page shows only the game's picture (nothing over it)", { look, hidden });
    ok(tabs.pipBack(a.id) && !tabs.inPip(a.id), "back to full size");
    await sleep(800);
    ok(home().contentView.children.includes(w.view) && tabs.active === a.id && await exec("window.__keepMe") === 42, "...back in its tab, without a reload");
    ok(await waitFor(async () => (await exec("document.documentElement.getAttribute('data-bcc-pip-mode')")) === null, 5000), "...and its page looks as it did");

    // 7. a crash: logged, reloaded, back to the sign-in screen, storage kept
    const crashesBefore = logbook.crashes(a.id).length;
    // (Linux and Mac: the page is frozen first, the way a crash reporter holds a dying page, so the client has to end it
    // outright itself)
    const held = !PF.isWin;
    if (held) { try { process.kill(w.wc.getOSProcessId(), "SIGSTOP"); } catch (e) { /* fine */ } }
    games.crash(w);   // (the client's own way, as when a stuck game is restarted)
    // (generous waits from here: a machine with no graphics card, like GitHub's, draws everything on the processor and
    // takes a while to report a crashed page)
    ok(await waitFor(() => logbook.crashes(a.id).length > crashesBefore, 60000),
      held ? "a crashing page held half-dead is ended outright, and the crash is written down" : "a crash is written down");
    ok(await waitFor(() => w.status.screen === "Login", 120000), "the crashed tab reloads by itself to the sign-in screen");
    const again = await waitFor(() => exec("window.__smoke && window.__smoke.ran ? window.__smoke : null"), 60000);
    ok(again && again.runsBefore === 1, "the add-on's storage survived the crash", again && again.runsBefore);

    // 8. a hang: the game stops answering, and the client restarts it
    settings().hangReloadSec = 5;
    const hangsBefore = logbook.crashes(a.id).length;
    exec("setTimeout(() => { const end = Date.now() + 120000; while (Date.now() < end) {} }, 100)").catch(() => {});
    await sleep(600);
    // (Chromium only calls a page stuck when input is waiting on it. A mouse move may not wait for an answer, so a key
    // press goes too: Shift, which does nothing on the sign-in screen)
    try { w.wc.focus(); } catch (e) { /* fine */ }
    for (let i = 0; i < 6; i++) {
      try { w.wc.sendInputEvent({ type: "mouseMove", x: 50 + i, y: 50 }); w.wc.sendInputEvent({ type: "keyDown", keyCode: "Shift" }); w.wc.sendInputEvent({ type: "keyUp", keyCode: "Shift" }); } catch (e) { /* fine */ }
      await sleep(300);
    }
    const hung = await waitFor(() => logbook.crashes(a.id).length > hangsBefore, 90000);
    ok(hung, "a game stuck for good is restarted", hung ? logbook.crashes(a.id).slice(-1)[0].reason : "never seen as stuck (Chromium only notices when input is waiting)");
    settings().hangReloadSec = 90;
    await waitFor(() => w.status.screen === "Login", 120000);

    // 9. signing in: with a stand-in for the game's own sign-in function, so nothing goes to the server
    await waitFor(() => exec("typeof window.LoginDoLogin === 'function'"), 10000);
    await exec("window.__loginCalls = []; window.LoginDoLogin = (n, p) => { window.__loginCalls.push([n, p.length]); }; 0");
    const pw = "stand-in-" + Math.random().toString(36).slice(2);
    const setPw = await accounts.setPassword(a.id, pw);
    if (setPw.ok) {
      accounts.update(a.id, { loginName: "smoke-test-name", autoLogin: true });
      w.autoLoginDone = false; w.login.at = 0; w.login.tries = 0; w.login.paused = false;
      const calls = await waitFor(() => exec("window.__loginCalls.length ? window.__loginCalls : null"), 15000);
      ok(calls && calls[0][0] === "smoke-test-name" && calls[0][1] === pw.length, "auto sign-in hands the kept name and password to the game's own sign-in", calls);
      ok(await exec("window.__loginCalls.length") === 1, "and only once");
      await exec("window.LoginErrorMessage = 'InvalidNamePassword';");
      w.autoLoginDone = false; w.login.at = 0;
      ok(await waitFor(() => w.login.paused, 10000), "a wrong password stops it trying");
      await exec("window.LoginErrorMessage = '';");
      await accounts.setPassword(a.id, "");
      ok(!accounts.raw(a.id).secret && !accounts.get(a.id).autoLogin, "forgetting the password turns auto sign-in off");
    } else ok(true, "(the system can't lock a password here, so the sign-in step is skipped: " + setPw.why + ")");

    // 10. walking back into a room after a crash (the game's own join message, caught before it's sent)
    await exec("window.__sent = []; window.ServerSend = (e, d) => { window.__sent.push([e, d]); }; window.Player.MemberNumber = 1; window.CurrentScreen = 'MainHall'; 0");
    w.restore = { room: "Smoke Test Room", until: Date.now() + 60000, tries: 0 };
    const sent = await waitFor(() => exec("window.__sent.find((x) => x[0] === 'ChatRoomJoin') || null"), 15000);
    ok(sent && sent[1].Name === "Smoke Test Room", "after a crash it asks to join the same room again", sent);

    // 11. FUSAM: it starts (it's a module), its Addon Manager opens on the sign-in screen, and an add-on picked in it is
    //     loaded by FUSAM while the client's own copy of the same add-on stays off
    await addons.installKnown("fusam"); await addons.installKnown("themed");
    accounts.update(a.id, { addons: ["fusam", ad.id, "themed"] });
    await games.reload(w, {});
    await waitFor(() => w.status.screen === "Login", 120000);
    const fusamUp = await waitFor(() => exec("!!(window.FUSAM && window.FUSAM.present)"), 30000);
    ok(fusamUp, "FUSAM starts in the client");
    ok(await waitFor(() => exec("!!document.getElementById('fusam-show-button')"), 20000), "its Addon Manager button is on the sign-in screen");
    // (FUSAM comes from its own site: on a slow day it doesn't start in time. That's said, its checks are skipped, and
    // the rest of the test goes on)
    if (fusamUp) {
      // (FUSAM fetches its list of add-ons from its own site as it starts. Pressed before that arrives, as a test can on a slow
      // machine, it can open empty, and a person would close it and press again: so does this, and says so)
      const listUp = () => waitFor(() => exec("!!document.getElementById('fusam-addon-manager-container') && document.querySelectorAll('#fusam-addons > *').length > 10"), 30000);
      const listSeen = () => exec("(() => { const d = document.getElementById('fusam-addon-manager-container'); return { n: document.querySelectorAll('#fusam-addons > *').length, said: d ? String(d.innerText || '').replace(/\\s+/g, ' ').slice(0, 200) : 'no box' }; })()").catch(() => null);
      await exec("document.getElementById('fusam-show-button').click(); 0");
      let listed = await listUp(), firstPress = null;
      if (!listed) {
        firstPress = await listSeen();
        await exec("(() => { const d = document.getElementById('fusam-addon-manager-container'); if (d) { if (typeof d.close === 'function') d.close(); else d.remove(); } })(); 0").catch(() => {});
        await sleep(1500);
        await exec("(() => { const b = document.getElementById('fusam-show-button'); if (b) b.click(); })(); 0").catch(() => {});
        listed = await listUp();
      }
      ok(listed, "pressing it opens FUSAM's list of add-ons" + (listed && firstPress ? " (on the second press: the first opened before its list had come)" : ""), { ...(await listSeen()), firstPress });
      if (process.env.BCC_SHOTS) { await sleep(1500); fs.writeFileSync(path.join(process.env.BCC_SHOTS, "fusam-manager.png"), (await w.wc.capturePage()).toPNG()); }
      ok(w.injected.some((x) => x.id === "themed"), "with nothing picked in FUSAM yet, the client loads its own Themed");
      // (a pick made in FUSAM after the game opened, while the client loads it too: said once)
      await exec("window.FUSAM.addons.Themed = { distribution: 'stable', status: 'loaded' }; 0");
      ok(await waitFor(() => logbook.events(a.id, 20).some((e) => /Themed( BC)? is switched on in FUSAM and in the client/.test(e.text || e.msg || "")), 10000), "picked in both: the client says so");
      await exec("delete window.FUSAM.addons.Themed; localStorage.setItem('fusam.settings', JSON.stringify({ enabledDistributions: { Themed: 'stable' } })); 0");
      await games.reload(w, {});
      await waitFor(() => w.status.screen === "Login", 120000);
      // (FUSAM leaves a good load at "loading": it only writes "loaded" over an empty status. So: is FUSAM's copy in the
      // page, and did Themed register with the mod SDK?)
      const fz = await waitFor(() => w.fusam && w.fusam.loaded && /^(loaded|loading)$/.test(w.fusam.loaded.Themed || "") ? w.fusam : null, 30000);
      const fzIn = await waitFor(() => exec("document.querySelectorAll('script[src*=\"protokink.github.io/Themed/themed.js\"]').length === 1 && bcModSdk.getModsInfo().some((m) => /themed/i.test(m.name))"), 30000);
      ok(fz && fzIn, "a pick made in FUSAM is loaded by FUSAM (its copy is in the page and registered with the mod SDK)", { fusam: w.fusam, inPage: !!fzIn });
      ok(w.skipped.some((s) => s.id === "themed" && s.fusam) && !w.injected.some((x) => x.id === "themed") && await exec("document.querySelectorAll('script[data-bcc-addon=themed]').length") === 0,
        "...and the client's own copy of it stays off", { skipped: w.skipped, injected: w.injected.map((x) => x.id) });
    }
    ok(w.injected.some((x) => x.id === "fusam") && w.injected.some((x) => x.id === ad.id), "the rest still load as before");

    // 12. the quick bar: every add-on page the game lists gets a button; FUSAM opens from it and ✕ Close shuts it; the
    //     buttons that need a room say so instead of doing anything
    await exec("PreferenceRegisterExtensionSetting({ Identifier: 'SmokeTestPage', ButtonText: 'Smoke page', Image: 'Icons/Preference.png', load() {}, run() {}, click() {}, exit() {} }); 0");
    const ext = await waitFor(() => (w.ext || []).find((e) => e.id === "SmokeTestPage"), 8000);
    ok(ext && ext.label === "Smoke page" && /^https:\/\/.+\/Icons\/Preference\.png$/.test(ext.image), "an add-on's page in the game's list reaches the quick bar, picture and all", ext);
    const btns = require("./quick").buttonsFor(settings().quick, { acct: a.id, ext: w.ext, fusam: !!w.fusam });
    ok(btns.some((b) => b.id === "ext:SmokeTestPage") && btns.some((b) => b.id === "fusam"), "the bar shows a button for it, and FUSAM's", btns.map((b) => b.id));
    const fOpen = await runQuick(a.id, "fusam");
    ok(fOpen && fOpen.ok && await waitFor(() => exec("!!document.getElementById('fusam-addon-manager-container')"), 8000), "FUSAM's Addon Manager opens from the quick bar", fOpen);
    const fClose = await runQuick(a.id, "close");
    ok(fClose && fClose.ok && await waitFor(() => exec("!document.getElementById('fusam-addon-manager-container')"), 5000), "✕ Close shuts it again", fClose);
    const pageNoSignIn = await runQuick(a.id, "ext:SmokeTestPage");
    ok(pageNoSignIn && !pageNoSignIn.ok && /sign in/.test(pageNoSignIn.why), "an add-on's page waits for you to sign in", pageNoSignIn);
    settings().quick = require("./quick").clean({ custom: [{ id: "c:smoke1", kind: "say", label: "Moo", text: "?moo" }] });
    const sayOut = await runQuick(a.id, "c:smoke1");
    ok(sayOut && !sayOut.ok && /chat room/.test(sayOut.why), "a say button outside a room says so and sends nothing", sayOut);

    // 12b. an add-on's own page in the client (the Farm page) and its alerts
    settings().alerts = "off";   // (no desktop alerts popping up while the test runs)
    await exec(`(() => { const A = window.__bccAgent; let on = false, n = 3;
      window.__provOk = A.provide("smoke", { name: "Smoke test", version: "1", acts: [["poke", "Poke it"]],
        state: () => ({ badge: on ? "on" : "off", cards: [{ title: "Status", rows: [["Switch", on ? "on" : "off", on ? "ok" : ""], ["Count", String(n)]] }] }),
        settings: () => [{ key: "on", type: "bool", label: "A switch", value: on, group: "Main" }, { key: "n", type: "number", label: "Count", value: n, min: 0, max: 10, group: "Main" },
          { key: "hard", type: "bool", label: "A locked one", value: true, locked: true, why: "hardcore is on", group: "Main" }, { key: "<bad key>", type: "bool", label: "x", value: 1 }],
        set: (k, v) => { if (k === "on") on = v; else if (k === "n") n = v; else return { ok: false, why: "no" }; A.changed("smoke"); return { ok: true }; },
        act: (name) => { if (name !== "poke") return { ok: false }; let sent = 0; for (let i = 0; i < 10; i++) if (A.notify("smoke", { title: "Poked", body: "smoke alert " + i, tag: i < 9 ? "" : "last" })) sent++; window.__sent = sent; return { ok: true }; } });
      return 0; })()`);
    const prov = await waitFor(() => (w.provided || []).find((p) => p.id === "smoke"), 6000);
    ok(prov && prov.name === "Smoke test" && prov.state.badge === "off" && prov.settings.length === 3 && prov.state.cards[0].rows[1][1] === "3", "an add-on hands its page to the client (status, settings; a malformed one left out)", prov);
    const ask = (q) => games.ask(w, "provider", { id: "smoke", ...q }, 8000);
    const s1 = await ask({ what: "set", key: "on", value: true });
    ok(s1 && s1.ok && await waitFor(() => { const p = (w.provided || []).find((x) => x.id === "smoke"); return p && p.state.badge === "on"; }, 6000), "a setting changed on the Farm page goes through the add-on's own setter, and the page follows", s1);
    const s2 = await ask({ what: "set", key: "n", value: 99 });
    ok(s2 && s2.ok && await waitFor(() => { const p = (w.provided || []).find((x) => x.id === "smoke"); return p && p.settings.find((x) => x.key === "n").value === 10; }, 6000), "...a number past its limit stops at the limit", s2);
    const s3 = await ask({ what: "set", key: "hard", value: false });
    ok(s3 && !s3.ok && /hardcore/.test(s3.why), "...a locked setting is refused, with its reason", s3);
    const s4 = await ask({ what: "set", key: "nope", value: 1 });
    ok(s4 && !s4.ok, "...and one it doesn't have is refused", s4);
    const before = farm.alerts().length;
    const s5 = await ask({ what: "act", name: "poke" });
    const nSent = await exec("window.__sent");
    ok(s5 && s5.ok && nSent === 8 && await waitFor(() => farm.alerts().length - before === 8, 5000), "its alerts reach the client, at most 8 a minute", { sent: nSent, got: farm.alerts().length - before });
    ok(farm.alerts().slice(-1)[0].body === "smoke alert 7" && farm.alerts().slice(-1)[0].who === "Smoke", "...each with which game and what it said", farm.alerts().slice(-1)[0]);
    ok(!JSON.stringify(farm.alerts()).includes("<bad key>"), "...and nothing it didn't hand over properly");
    settings().alerts = "all";

    // 12c. the drawn body's fits, kept by the client for every account
    const fitRound = await exec(`(async () => { const F = window.__bccAgent.fits; const c = document.createElement("canvas"); c.width = 6; c.height = 4; c.getContext("2d").fillRect(0, 0, 3, 3);
      const b = await new Promise((r) => c.toBlob(r, "image/png")); const png = new Uint8Array(await b.arrayBuffer());
      const put = await F.put("smoke|R0", { h: "abcd1", k: "smoke|fit", tx: 1, ty: 2, ww: 6, wh: 4, w: 6, ht: 4 }, png);
      const junk = await F.put("smoke|R0", { h: "abcd2", k: "smoke|junk" }, new TextEncoder().encode("not a picture at all"));
      const list = await F.list("smoke|R0", 0); const g = await F.get("smoke|R0", "abcd1");
      const bmp = await createImageBitmap(new Blob([g.png], { type: "image/png" }));
      await F.clear("smoke|R0");
      return { put, junk, n: list.length, k: g.k, tx: g.tx, w: bmp.width, h: bmp.height, after: (await F.list("smoke|R0", 0)).length }; })()`);
    ok(fitRound && fitRound.put && !fitRound.junk && fitRound.n === 1 && fitRound.k === "smoke|fit" && fitRound.tx === 1 && fitRound.w === 6 && fitRound.h === 4 && fitRound.after === 0,
      "a game page keeps a fitted picture in the client's shared store and gets it back whole (and only pictures go in)", fitRound);

    // 12d. (v0.9) the chat panel: lines read from what the game shows (a stand-in chat log shaped like the game's own,
    // as the sign-in screen has none), beeps from the game's own beep log; nothing can be sent from the sign-in screen;
    // the panel docked beside the game (the game's box gets narrower), and in a window of its own
    await exec(`(() => { const log = document.createElement("div"); log.id = "TextAreaChatLog"; log.style.display = "none"; document.body.appendChild(log);
      const add = (cls, attrs, html) => { const d = document.createElement("div"); d.className = "ChatMessage " + cls; for (const [k, v] of Object.entries(attrs)) d.setAttribute(k, v); d.innerHTML = html; log.appendChild(d); };
      add("ChatMessageChat", { "data-sender": "4242", "data-time": "12:00" }, '<button class="ChatMessageName" style="--label-color:#123456">Pip</button>: <span class="chat-room-message-content" msgid="s1">hello from the smoke test</span><div class="chat-room-message-popup"><span>12:00</span><button>Reply</button></div>');
      setTimeout(() => add("ChatMessageEmote", { "data-sender": "4242", style: "--label-color:#123456" }, "*Pip waves*"), 300);
      setTimeout(() => add("ChatMessageAction ChatMessageNonDialogue", { "data-sender": "4242" }, "(Pip ties a ribbon)"), 400);
      setTimeout(() => add("ChatMessageLocalMessage ChatMessageNonDialogue", { "data-sender": "0" }, "<div>\u{1F33E} a farm note <b>in bold</b></div>"), 500);
      // (v0.9.1) a line shown twice, as Laynie saw: first without a reply id (the game's hidden time-and-sender tag on it), then the server's copy
      setTimeout(() => add("ChatMessageChat", { "data-sender": "4242", "data-time": "21:43" }, '<div class="chat-room-metadata"><time class="chat-room-time">21:43</time><span class="chat-room-sender">4242</span></div><button class="ChatMessageName" style="--label-color:#123456">Pip</button>: a twin line'), 600);
      setTimeout(() => add("ChatMessageChat", { "data-sender": "4242", "data-time": "21:43" }, '<button class="ChatMessageName" style="--label-color:#123456">Pip</button>: <span class="chat-room-message-content" msgid="t2">a twin line</span><div class="chat-room-message-popup"><div class="chat-room-metadata"><time>21:43</time><span>4242</span></div></div>'), 700);
      // (v0.9.4) WCE's stand-in for an emote you just sent (taken away when the server's copy comes), then the real one
      setTimeout(() => add("ChatMessageEmote bce-pending", { "data-sender": "4242", "data-time": "21:44", "data-nonce": "7" }, '*Pip: *Pip twirls a pending ribbon*<div class="lds-ellipsis"><div></div></div>'), 750);
      setTimeout(() => add("ChatMessageEmote", { "data-sender": "4242", "data-time": "21:44", style: "--label-color:#123456" }, '<span class="chat-room-message-content" msgid="t3">*Pip twirls a pending ribbon*</span>'), 800);
      if (Array.isArray(window.FriendListBeepLog)) window.FriendListBeepLog.push({ MemberNumber: 4243, MemberName: "Moo", Sent: false, Time: new Date(), Message: "a smoke beep" });
      return 0; })()`);
    const lines = await waitFor(() => { const m = chat.get(a.id).msgs; return m.length >= 4 && m.some((x) => x.k === "local") ? m : null; }, 15000);
    const said = (lines || []).find((x) => x.k === "chat");
    ok(said && said.text === "hello from the smoke test" && said.name === "Pip" && said.from === 4242 && said.color === "#123456", "the chat panel reads a line as the game shows it: who, their colour, what they said (not the game's buttons)", said);
    ok(lines && lines.some((x) => x.k === "emote" && x.text === "*Pip waves*") && lines.some((x) => x.k === "action" && x.text === "(Pip ties a ribbon)"), "...emotes and actions, each as its own kind", (lines || []).map((x) => x.k));
    ok(lines && lines.some((x) => x.k === "local" && x.text === "\u{1F33E} a farm note in bold"), "...an add-on's note, as plain text");
    await sleep(1200);
    const twins = chat.get(a.id).msgs.filter((x) => /twin line/.test(x.text));
    ok(twins.length === 1 && twins[0].text === "a twin line", "...a line the game shows twice is kept once, without the game's hidden time-and-sender tag", twins.map((x) => x.text));
    const pend = chat.get(a.id).msgs.filter((x) => /pending ribbon/.test(x.text));
    ok(pend.length === 1 && pend[0].text === "*Pip twirls a pending ribbon*", "...and an emote WCE shows at once while it's on its way (its stand-in) is kept once, as the room got it (v0.9.4)", pend.map((x) => x.text));
    const beeped = await waitFor(() => chat.get(a.id).msgs.find((x) => x.k === "beep"), 5000);
    ok(beeped && beeped.from === 4243 && beeped.name === "Moo" && beeped.text === "a smoke beep" && !beeped.mine, "...and a beep, from the game's own beep log", beeped);
    const noRoom = await games.ask(w, "chat-say", { kind: "room", text: "should not go" }), noBeep = await games.ask(w, "chat-say", { kind: "beep", to: 4243, text: "should not go" });
    ok(noRoom && !noRoom.ok && /chat room/.test(noRoom.why) && noBeep && !noBeep.ok && /sign in/.test(noBeep.why), "nothing can be sent from the sign-in screen", { noRoom, noBeep });
    tabs.choose(a.id); await sleep(500);
    const wideBefore = w.view.getBounds().width;
    await home().webContents.executeJavaScript("document.querySelector('.strip-chat').click(); 0");
    const docked = await waitFor(() => home().webContents.executeJavaScript("(() => { const d = document.getElementById('chatdock'); return !!d && !d.hidden && [...d.querySelectorAll('.chat-line')].some((x) => /hello from the smoke test/.test(x.textContent)); })()"), 10000);
    await sleep(800);
    ok(docked && w.view.getBounds().width < wideBefore - 200, "💬 docks the chat beside the game, with its lines, and the game's box gets narrower", { wideBefore, after: w.view.getBounds().width });
    const chans = await home().webContents.executeJavaScript("[...document.querySelectorAll('#chatdock .chat-chan')].map((b) => b.textContent).join('|')");
    ok(/All/.test(chans) && /Beeps/.test(chans) && /Farm/.test(chans), "...with its channels", chans);
    const farmOnly = await home().webContents.executeJavaScript("(async () => { [...document.querySelectorAll('#chatdock .chat-chan')].find((b) => /Farm/.test(b.textContent)).click(); await new Promise((r) => setTimeout(r, 200)); return [...document.querySelectorAll('#chatdock .chat-line')].map((x) => x.textContent).join('|'); })()");
    ok(/a farm note/.test(farmOnly) && !/hello from the smoke test/.test(farmOnly), "...and the Farm channel shows only the farm's notes", farmOnly);
    // (0.12.2) the newest line stays in view when something above the list squeezes it (a live test: the film box
    // coming back after a reload made the panel stop following, as if she'd scrolled up)
    await home().webContents.executeJavaScript("[...document.querySelectorAll('#chatdock .chat-chan')].find((b) => /All/.test(b.textContent)).click(); 0");
    const sheep = (t) => exec(`(() => { const log = document.getElementById("TextAreaChatLog"); for (const x of ${JSON.stringify(t)}) { const d = document.createElement("div"); d.className = "ChatMessage ChatMessageAction ChatMessageNonDialogue"; d.setAttribute("data-sender", "4242"); d.textContent = x; log.appendChild(d); } return 0; })()`);
    await sheep(Array.from({ length: 60 }, (_, i) => "(Pip counts sheep number " + i + ")"));
    await sleep(1500);
    const gapNow = "(() => { const l = document.querySelector('#chatdock .chat-list'); return Math.round(l.scrollHeight - l.scrollTop - l.clientHeight); })()";
    const g0 = await home().webContents.executeJavaScript(gapNow);
    await home().webContents.executeJavaScript("(() => { const l = document.querySelector('#chatdock .chat-list'); const s = document.createElement('div'); s.id = 'smoke-squeeze'; s.style.cssText = 'height:220px;flex:0 0 220px'; l.parentNode.insertBefore(s, l); return 0; })()");
    await sleep(400);
    await sheep(["(Pip counts the very last sheep)"]);
    await sleep(1500);
    const g1 = await home().webContents.executeJavaScript(gapNow);
    const lastIn = await home().webContents.executeJavaScript("(() => { const l = document.querySelector('#chatdock .chat-list'), last = l.lastElementChild; return !!last && /very last sheep/.test(last.textContent) && last.getBoundingClientRect().bottom <= l.getBoundingClientRect().bottom + 2; })()");
    await home().webContents.executeJavaScript("(() => { const s = document.getElementById('smoke-squeeze'); if (s) s.remove(); return 0; })()");
    ok(g0 < 48 && g1 < 48 && lastIn, "...and the newest line stays in view when something above the list squeezes it (the film box coming back)", { g0, g1, lastIn });
    await home().webContents.executeJavaScript("document.querySelector('#chatdock button[title^=\"Into a window\"]').click(); 0");
    const chatW = await waitFor(() => { const x = chat.win(); return x && !x.webContents.isLoading() ? x : null; }, 10000);
    const winLines = chatW ? await waitFor(() => chatW.webContents.executeJavaScript("[...document.querySelectorAll('.chat-line')].some((x) => /hello from the smoke test/.test(x.textContent))"), 10000) : false;
    await sleep(600);
    ok(chatW && winLines && Math.abs(w.view.getBounds().width - wideBefore) <= 2, "⇱ puts the chat in a window of its own (and the game gets its whole width back)", { win: !!chatW, lines: winLines, width: w.view.getBounds().width, wideBefore });
    if (chatW) { chatW.close(); await sleep(300); }
    settings().chat.dock = false;
    await exec("(() => { const l = document.getElementById('TextAreaChatLog'); if (l) l.remove(); return 0; })()");

    // 12e. (v0.9.1) a stand-in room on the sign-in page (the game's own functions swapped for stand-ins, and nothing sent to
    // the server: what the page sends is only written down): a whisper whose chat box path an add-on spoils (it ignores the
    // whisper target, as Laynie saw a whisper go to the room) is held back and goes as a whisper; and the room fill: the
    // client's chat showing this game hides the game's chat and gives the room its space, and closing it puts it back
    await home().webContents.executeJavaScript("bcc.ask('chat-prefs', { dock: false }).then(() => 0)"); await sleep(500);
    await exec(`(() => { const W = window, keep = W.__smokeKeep = {};
      for (const k of ["CurrentScreen", "CurrentCharacter", "ServerPlayerIsInChatRoom", "ChatRoomCharacter", "ChatRoomTargetMemberNumber", "ChatRoomSetTarget", "ChatRoomSendChat", "ChatRoomSendWhisper", "ServerSend", "ChatRoomMapViewSplitPosition"]) keep[k] = W[k];
      W.__sent = [];
      W.ServerSend = (type, data) => { W.__sent.push({ type, data: JSON.parse(JSON.stringify(data || null)) }); };
      W.ServerPlayerIsInChatRoom = () => true; W.ChatRoomCharacter = [{ MemberNumber: 4242, Name: "Pip" }]; W.ChatRoomTargetMemberNumber = -1;
      W.ChatRoomSetTarget = (n) => { W.ChatRoomTargetMemberNumber = n; };
      W.ChatRoomSendChat = () => { const b = document.getElementById("InputChat"); ServerSend("ChatRoomChat", { Type: "Chat", Content: b.value }); b.value = ""; };   // (a spoiled path)
      W.ChatRoomSendWhisper = (t, m) => { ServerSend("ChatRoomChat", { Type: "Whisper", Target: t, Content: m }); return true; };
      const room = document.createElement("div"); room.id = "chat-room-div"; room.innerHTML = '<div id="chat-room-top-menu"><button>Leave</button></div><div id="TextAreaChatLog2">log</div><div id="chat-room-bot"><textarea id="InputChat"></textarea></div>';
      document.body.appendChild(room);
      W.CurrentScreen = "ChatRoom"; W.CurrentCharacter = null;
      return 0; })()`);
    const wh = await games.ask(w, "chat-say", { kind: "whisper", to: 4242, text: "a smoke secret" });
    const sentOut = await exec("JSON.stringify(window.__sent)").then((x) => JSON.parse(x || "[]")).catch(() => []);
    ok(wh && wh.ok && sentOut.length === 1 && sentOut[0].data.Type === "Whisper" && sentOut[0].data.Target === 4242 && !sentOut.some((x) => x.data && x.data.Type === "Chat"),
      "a whisper from the panel never goes to the room: an add-on spoiling the chat box's whisper is held back, and it goes as a whisper", { wh, sentOut });
    // (and as Laynie and Alexia saw in 0.9.1: the game won't take them as its whisper target at all; the game's own whisper sender)
    await exec("(() => { window.__sent.length = 0; window.ChatRoomTargetMemberNumber = -1; window.ChatRoomSetTarget = () => {}; window.ChatRoomSendChat = () => { throw new Error('the chat box is not used when the target did not take'); }; return 0; })()");
    const wh2 = await games.ask(w, "chat-say", { kind: "whisper", to: 4242, text: "a second secret" });
    const sent2 = await exec("JSON.stringify(window.__sent)").then((x) => JSON.parse(x || "[]")).catch(() => []);
    ok(wh2 && wh2.ok && sent2.length === 1 && sent2[0].data.Type === "Whisper" && sent2[0].data.Target === 4242, "...and when the game won't take them as its whisper target, it still goes, as a whisper, by the game's own whisper sender", { wh2, sent2 });
    await exec(`(() => { window.ChatRoomSetTarget = (n) => { window.ChatRoomTargetMemberNumber = n; };
      window.ChatRoomSendChat = () => { const b = document.getElementById("InputChat"); ServerSend("ChatRoomChat", { Type: "Chat", Content: b.value }); b.value = ""; }; return 0; })()`);
    const emo = await games.ask(w, "chat-say", { kind: "whisper", to: 4242, text: "*waves*" });
    ok(emo && !emo.ok && /whole room/.test(emo.why), "...and an emote isn't whispered (the game would show it to everyone)", emo);
    await exec("(() => { window.__sent.length = 0; return 0; })()");
    const toAll = await games.ask(w, "chat-say", { kind: "room", text: "to everyone" });
    const sentRoom = await exec("JSON.stringify(window.__sent)").then((x) => JSON.parse(x || "[]")).catch(() => []);
    ok(toAll && toAll.ok && sentRoom.length === 1 && sentRoom[0].data.Type === "Chat", "...while a line to the room still goes to the room", sentRoom);
    tabs.choose(a.id); await sleep(400);
    await home().webContents.executeJavaScript("bcc.ask('chat-prefs', { dock: true }).then(() => 0)");
    const filled = await waitFor(() => exec("(() => { const st = document.getElementById('bcc-fill-css'), c = document.getElementById('MainCanvas'), m = document.getElementById('chat-room-top-menu'), b = document.getElementById('chat-room-bot'); const cr = c && c.getBoundingClientRect(), mr = m && m.getBoundingClientRect(); return st && c && m && b ? JSON.stringify({ cw: c.clientWidth, vw: innerWidth, vh: innerHeight, menu: getComputedStyle(m).position, bot: getComputedStyle(b).display, top: Math.round(cr.top), roomB: Math.round(cr.bottom), mTop: Math.round(mr.top), mB: Math.round(mr.bottom), mW: Math.round(mr.width), roomW: Math.round(Math.min(cr.width, innerWidth)) }) : ''; })()"), 10000);
    const fl = filled ? JSON.parse(filled) : null;
    ok(fl && fl.cw > fl.vw && fl.menu === "fixed" && fl.bot === "none", "with the client's chat showing this game, the game's own chat steps aside, the room takes the space, and its buttons stay", fl);
    ok(fl && fl.top === 0 && fl.mTop >= fl.roomB && fl.mB <= fl.vh && fl.mW < fl.vw, "...the room right at the top, the buttons in a narrower strip under it (v0.9.3)", fl);
    // (v0.9.3) a right-click on someone past the game's old 1000 on a wide map opens the game's own menu for them. The page's
    // own canvas (the game keeps it in a let, out of reach as window.MainCanvas, as Laynie's 0.9.2 found) gets the click.
    const rc = await exec(`(() => { const K = window.__smokeKeep; K.cm = window.ContextualMenu; K.mva = window.ChatRoomMapViewIsActive; K.fc = window.ChatRoomMapViewFocusedCharacter; K.mx = window.MouseX; K.sp = window.ChatRoomMapViewSplitPosition;
      const shown = []; window.ContextualMenu = { show: (type, data) => { shown.push(type + ":" + (data && data.character && data.character.MemberNumber)); return true; }, handleContextMenu() {} };
      window.ChatRoomMapViewIsActive = () => true; window.ChatRoomMapViewFocusedCharacter = { MemberNumber: 4242 }; window.MouseX = 1400; window.ChatRoomMapViewSplitPosition = 1500;
      const had = "MainCanvas" in window && window.MainCanvas && window.MainCanvas.canvas;
      const cv = document.getElementById("MainCanvas"); cv.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
      window.ContextualMenu = K.cm; window.ChatRoomMapViewIsActive = K.mva; window.ChatRoomMapViewFocusedCharacter = K.fc; window.MouseX = K.mx; window.ChatRoomMapViewSplitPosition = K.sp;
      return JSON.stringify({ shown, had: !!had }); })()`).then((x) => JSON.parse(x)).catch((e) => ({ err: e.message }));
    ok(rc && Array.isArray(rc.shown) && rc.shown.join() === "character:4242" && !rc.had, "...and right-clicking someone past the game's old edge of the room opens the game's own menu for them", rc);
    await home().webContents.executeJavaScript("document.querySelector('#chatdock button[title=\"Hide the chat\"]').click(); 0");
    const back = await waitFor(() => exec("(() => !document.getElementById('bcc-fill-css') && getComputedStyle(document.getElementById('chat-room-bot')).display !== 'none')()"), 10000);
    ok(back, "...and closing the client's chat gives the game its own chat back");
    await exec(`(() => { const W = window, keep = W.__smokeKeep || {}; for (const [k, v] of Object.entries(keep)) W[k] = v; delete W.__smokeKeep; delete W.__sent;
      const r = document.getElementById("chat-room-div"); if (r) r.remove(); return 0; })()`);
    settings().chat.dock = false;

    // 12f. (v0.9.2) the page's prompt() box: Electron has none, so BCOM couldn't name a saved outfit (Alexia, Dec 27)
    {
      const P = require("./prompt");
      const typeIn = async (js) => { for (let i = 0; i < 40 && !P.open.size; i++) await sleep(150); const b = [...P.open][0]; if (!b) return false; for (let i = 0; i < 40 && b.webContents.isLoading(); i++) await sleep(100); await b.webContents.executeJavaScript(js).catch(() => 0); return true; };   // (OK or Cancel closes the box, which can cut off its reply)
      const got = exec("window.prompt('Name this outfit', 'Outfit 1')");
      const typed = await typeIn("(() => { const i = document.querySelector('input'); i.value = 'Barn  best 🐄'; document.querySelector('form').requestSubmit(); return 0; })()");
      const v = await got.catch((e) => "threw: " + e.message);
      ok(typed && v === "Barn  best 🐄", "an add-on's prompt() box shows (the client's own) and gives back what was typed", { typed, v });
      const got2 = exec("window.prompt('Name this outfit')");
      const typed2 = await typeIn("(() => { document.querySelector('button[type=button]').click(); return 0; })()");
      const v2 = await got2.catch((e) => "threw: " + e.message);
      ok(typed2 && v2 === null && P.open.size === 0, "...and Cancel gives back nothing, and the box goes", { typed2, v2 });
    }

    // 12g. (v0.9.3) a blank window an add-on writes into itself (LSCG's camera photo): it opens, takes what's written,
    // and has nothing of the client's in it
    {
      const pop = await exec(`(() => { const nw = window.open("about:blank", "_blank"); if (!nw) return JSON.stringify({ none: true });
        nw.document.write("<img alt='from canvas'><p id='x'>a photo</p>"); nw.document.close();
        const r = { text: nw.document.getElementById("x").textContent, bridge: typeof nw.__bcc }; nw.close(); return JSON.stringify(r); })()`).then((x) => JSON.parse(x)).catch((e) => ({ err: e.message }));
      ok(pop && pop.text === "a photo" && pop.bridge === "undefined", "a blank window an add-on opens and writes into (LSCG's camera photo) shows what it wrote, with nothing of the client's in it", pop);
    }

    // 12h. (v0.10) a player-hosted chat server, for real: two stand-in accounts in this client (one hosts, one asks to join)
    // over a direct connection from the hidden connections window, with the handshake passed straight between them
    // (no game: the sign-in screen can't carry it). Asked in, let in, a line each way, a locked private message.
    {
      await servers.__me("smkHost", 4242, "Hosty"); await servers.__me("smkPip", 4243, "Pip");
      servers.__loop(async (acct, to, data) => { const other = servers.__whoIs(to); if (!other) return { ok: false, why: "nobody" };
        setTimeout(() => servers.fromGame(other, { from: acct === "smkHost" ? 4242 : 4243, name: acct === "smkHost" ? "Hosty" : "Pip", d: data }), 20); return { ok: true, how: "loop" }; });
      const hosted = servers.host("smkHost", "Smoke Barn");
      const joined = servers.join("smkPip", 4242, "moo");
      const waiting = await waitFor(() => { const g = servers.get("smkPip", 4242); return g && g.status === "waiting" ? g : null; }, 30000);
      const asked = waitFor(() => { const g = servers.get("smkHost", 4242); return g && g.view && g.view.asks.some((a) => a.member === 4243) ? g : null; }, 5000);
      ok(hosted.ok && joined.ok && waiting && await asked, "a chat server: one account hosts it, another connects straight to it and asks to join; the host sees the ask (v0.10)", { hosted, joined, st: (servers.get("smkPip", 4242) || {}).status, why: (servers.get("smkPip", 4242) || {}).why });
      servers.act("smkHost", 4242, { t: "let", member: 4243, yes: true });
      const inNow = await waitFor(() => { const g = servers.get("smkPip", 4242); return g && g.status === "in" ? g : null; }, 10000);
      servers.act("smkPip", 4242, { t: "say", ch: "general", text: "moo from the smoke test" });
      const heard = await waitFor(() => (servers.get("smkHost", 4242) || { lines: [] }).lines.find((l) => l.text === "moo from the smoke test"), 10000);
      ok(inNow && heard && heard.name === "Pip" && heard.from === 4243, "...let in, they talk: the host's side has the line, with who said it", heard);
      const dm = await servers.sendDm("smkHost", 4242, 4243, "a locked hello");
      const got = await waitFor(() => (servers.get("smkPip", 4242) || { dms: [] }).dms.find((m) => !m.mine && m.text === "a locked hello"), 10000);
      ok(dm.ok && got && got.from === 4242, "...and a private message, locked for them alone, opens on their side", { dm, got });
      // (v0.13) a file from Pip's own computer, over the connection's own file channel: the host turns files on, Pip
      // shares a picture, and the host's side fetches it piece by piece (every byte); and the panel's page can make a
      // little picture of a file (blob:) and show a fetched one (file:)
      {
        const os = require("node:os"), crypto = require("node:crypto"), { pathToFileURL, fileURLToPath } = require("node:url");
        servers.act("smkHost", 4242, { t: "files", mode: "live" });
        const on = await waitFor(() => { const g = servers.get("smkPip", 4242); return g && g.view && g.view.files && g.view.files.mode === "live" ? g : null; }, 10000);
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(700000)]);
        const fp = path.join(os.tmpdir(), "bcc-smoke-share.png"); fs.writeFileSync(fp, png);
        const sh = servers.share("smkPip", 4242, { path: fp });
        servers.act("smkPip", 4242, { t: "file", ch: "general", id: sh.id, thumb: "" });
        const line = await waitFor(() => (servers.get("smkHost", 4242) || { lines: [] }).lines.find((l) => l.file && l.file.id === sh.id), 10000);
        const t1 = Date.now(), first = servers.fetchFile("smkHost", 4242, sh.id);
        const done = await waitFor(() => { const r = servers.fetchFile("smkHost", 4242, sh.id); return r.ready ? r : null; }, 40000, 200);
        let same = false; try { same = !!done && fs.readFileSync(fileURLToPath(done.url)).equals(png); } catch (e) { /* no */ }
        ok(on && sh.ok && line && first.ok && same, "...a picture from Pip's own computer: the host's side fetches it over the connection, every byte (v0.13)", { on: !!on, sh: sh.ok ? sh.kind : sh, line: !!line, first, ms: Date.now() - t1 });
        const tiny = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        const tp = path.join(os.tmpdir(), "bcc smoke tiny.png"); fs.writeFileSync(tp, Buffer.from(tiny, "base64"));
        const pg = await home().webContents.executeJavaScript(`(async () => {
          const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; setTimeout(() => r(null), 5000); });
          const b = new Blob([Uint8Array.from(atob(${JSON.stringify(tiny)}), (c) => c.charCodeAt(0))], { type: "image/png" });
          const bi = await load(URL.createObjectURL(b)); let thumb = "";
          if (bi) { const c = document.createElement("canvas"); c.width = 4; c.height = 4; c.getContext("2d").drawImage(bi, 0, 0, 4, 4); try { thumb = c.toDataURL("image/jpeg", 0.7); } catch (e) { thumb = "tainted"; } }
          const fi = await load(${JSON.stringify(pathToFileURL(tp).href)});
          return { blob: !!bi, thumb: thumb.startsWith("data:image/jpeg"), file: !!fi, ticket: typeof bcc.fileTicket };
        })()`).catch((e) => ({ err: e.message }));
        ok(pg && pg.blob && pg.thumb && pg.file && pg.ticket === "function", "...and the chat panel's page makes a little picture of a file, and shows a fetched one (v0.13)", pg);
        try { fs.unlinkSync(fp); fs.unlinkSync(tp); } catch (e) { /* fine */ }
      }
      // (v0.11) a film watched together, put on by the member: the host's side has it, and it plays when they press play
      servers.act("smkPip", 4242, { t: "watch", ch: "general", op: "start", url: "https://files.catbox.moe/barn.mp4" });
      const seen = await waitFor(() => { const g = servers.get("smkHost", 4242); return g && g.watch && g.watch.general ? g.watch.general : null; }, 10000);
      servers.act("smkPip", 4242, { t: "watch", ch: "general", op: "play", pos: 5 });
      const playing = await waitFor(() => { const g = servers.get("smkHost", 4242); return g && g.watch && g.watch.general && g.watch.general.playing ? g.watch.general : null; }, 10000);
      ok(seen && seen.by === 4243 && playing && playing.pos >= 5, "...a film put on to watch together: the host's side has it, and plays it when they press play (v0.11)", playing || seen);
      const page = await home().webContents.executeJavaScript("typeof BccMedia === 'object' && typeof createSrvView === 'function' && (!document.querySelector('.chat-panel') || !!document.querySelector('.chat-panel .chat-watch'))").catch((e) => e.message);
      ok(page === true, "...and the chat panel has the pictures-and-films rules and the shared player's place", page);
      // (0.12.1) a film's own player tells its own moves from the person's: two quick jumps of ours (the browser folds
      // them into one "seeked") stay quiet, and the person's jump right after is still passed on (it was swallowed)
      {
        const { BrowserWindow } = require("electron"), os = require("node:os");
        const tmp = path.join(os.tmpdir(), "bcc-smoke-film.html");
        fs.writeFileSync(tmp, "<!doctype html><meta charset=utf-8><body>");
        const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
        let moves = null;
        try {
          await pw.loadFile(tmp);
          await pw.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname, "../launcher/players.js"), "utf8"));
          moves = await pw.webContents.executeJavaScript(`(async () => {
            const rate = 8000, n = rate * 20, buf = new ArrayBuffer(44 + n), d = new DataView(buf);
            const s = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
            s(0, "RIFF"); d.setUint32(4, 36 + n, true); s(8, "WAVE"); s(12, "fmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
            d.setUint32(24, rate, true); d.setUint32(28, rate, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); s(36, "data"); d.setUint32(40, n, true);
            new Uint8Array(buf, 44).fill(128);
            const url = URL.createObjectURL(new Blob([buf], { type: "audio/wav" })), got = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
            const p = BccPlayers.player("video", url, { onMove: (k) => got.push(k) });
            document.body.appendChild(p.el);
            for (let i = 0; i < 60 && !p.ready(); i++) await sleep(100);
            if (!p.ready()) { p.destroy(); return { err: "never ready" }; }
            p.seek(4); p.seek(8); await sleep(800); const ours = got.splice(0);
            p.video.currentTime = 15; await sleep(800); const theirs = got.splice(0);
            p.destroy();
            return { ours, theirs };
          })()`);
        } catch (e) { moves = { err: String(e && e.message || e) }; }
        try { pw.destroy(); fs.unlinkSync(tmp); } catch (e) { /* fine */ }
        ok(moves && !moves.err && moves.ours.length === 0 && moves.theirs.join() === "seek", "...a film's own player: quick jumps of ours stay quiet, and the person's own jump right after is still passed on (v0.12.1)", moves);
      }
      servers.stopHosting("smkHost", true);
      const off = await waitFor(() => { const g = servers.get("smkPip", 4242); return g && g.status === "off" ? g : null; }, 40000);
      ok(off, "...the host stops: the member's side knows it's off", (servers.get("smkPip", 4242) || {}).status);
      servers.act("smkPip", 4242, { t: "forget" }); servers.__loop(null);
    }

    // 12i. (v0.12) whispers across the map: the game's own map hearing filter steps aside for whispers (only those), and
    // the page knows the setting's on
    {
      const hooked = await waitFor(async () => (await exec("(() => { const h = (window.ChatRoomMessageHandlers || []).find((x) => x && x.Description === 'Map room hearing distances'); return !!(h && h.__bccFar); })()")) && w.status.far === true, 15000);
      ok(hooked, "whispers across the map: the game's map hearing filter lets whispers through (and only those), and the page has the setting on (v0.12)", { far: w.status.far });
    }

    // 13. safe mode: no add-ons at all
    await games.reload(w, { safe: true });
    await waitFor(() => w.status.screen === "Login", 120000);
    await sleep(1500);
    ok(await exec("typeof window.__smoke") === "undefined" && w.injected.length === 0, "safe mode loads no add-ons");
    ok(/SAFE MODE/.test(games.label(w)) && /SAFE MODE/.test(home().getTitle()), "and says so in the window's title", home().getTitle());

    // 14. switching one add-on off for this tab only
    await games.reload(w, { safe: false });
    await waitFor(() => w.status.screen === "Login", 120000);
    await games.setOff(w, ad.id, true);
    await waitFor(() => w.status.screen === "Login", 120000);
    await sleep(1500);
    ok(await exec("typeof window.__smoke") === "undefined" && w.skipped.some((s) => s.id === ad.id && s.off) && w.injected.some((x) => x.id === "fusam"), "an add-on switched off for this tab stays out; the others load", { injected: w.injected.map((x) => x.id) });
    ok(accounts.get(a.id).addons.includes(ad.id), "...and the account keeps it ticked for next time");

    // 14b. (v0.7) Farm Watcher from the tab's menu: switched on for this account, loaded after the reload, and its start,
    // stop and save reach the menu
    const watched = await games.watcherOn(w);
    await waitFor(() => w.status.screen === "Login" && w.menu.some((m) => m.addon === "farm-watcher"), 120000);
    ok(watched && accounts.get(a.id).addons.includes("farm-watcher") && w.injected.some((x) => x.id === "farm-watcher"), "Farm Watcher is switched on from the tab's menu, and loads", { injected: w.injected.map((x) => x.id) });
    ok(w.menu.filter((m) => m.addon === "farm-watcher").length >= 3, "...and its start, stop and save are in the tab's menu", w.menu.map((m) => m.caption));

    // 15. the update check, on the real game
    // (started before the game had loaded: on a brand-new machine it may not have known the game's version yet, so once
    // more now that it does)
    let r = await compatRun;
    const firstTry = r ? "" : String(state.game && state.game.error || "");
    if (!r) r = await runCompat({ to: w.ver || undefined });
    ok(r && r.counts.changed > 0 && r.from && r.to, "the update check read both versions and compared them", r ? { from: r.from, to: r.to, ...r.counts, firstTry } : { firstTry, then: String(state.game && state.game.error || "") });

    // 16. memory and processor are being read
    await sleep(16000);
    ok(w.mem > 50, "memory is read for each tab", w.mem + " MB");
    ok(w.status.heapMax > 0 && w.status.fps && w.status.fps.max >= 0, "the page's memory ceiling and the game's own frame caps come through", { heapMax: w.status.heapMax, fps: w.status.fps });
    // power: the game on screen is first in line for the processor; the graphics card is named
    tabs.choose(w.id);
    const P = require("node:os").constants.priority;
    if (PF.isWin) {
      const pr = await waitFor(() => { const p = require("node:os").getPriority(w.wc.getOSProcessId()); return p === P.PRIORITY_ABOVE_NORMAL ? p : 0; }, 8000);
      ok(pr === P.PRIORITY_ABOVE_NORMAL, "the game on screen gets a higher priority on the processor", pr);
      tabs.choose("home");
      const low = await waitFor(() => { const p = require("node:os").getPriority(w.wc.getOSProcessId()); return p === P.PRIORITY_NORMAL ? "normal" : ""; }, 8000);
      ok(low === "normal", "...and gives it back when you look away", low);
    } else {
      // (Mac and Linux: only an administrator may raise a priority, so the client leaves it be, and says so)
      await sleep(3500);
      const pr = require("node:os").getPriority(w.wc.getOSProcessId());
      ok(pr === require("node:os").getPriority(process.pid), "on " + PF.info().name + " the client leaves the processor's priority alone (only an administrator may raise it)", pr);
    }
    tabs.choose(w.id);
    if (PF.isMac) {
      const lc = (r) => String(r || "").toLowerCase();
      const menu = require("electron").Menu.getApplicationMenu(), edit = menu && menu.items.find((m) => lc(m.role) === "editmenu" || m.label === "Edit");
      const roles = edit && edit.submenu ? edit.submenu.items.map((m) => lc(m.role)) : [];
      ok(["copy", "paste", "selectall", "undo"].every((r) => roles.includes(r)), "the Mac's menu bar has an Edit menu, so ⌘C / ⌘V / ⌘A work in the game's chat box", roles);
    }
    const card = await waitFor(() => state.gpu && state.gpu.card, 10000);
    ok(!!card && state.gpu.started === "high", "the graphics card it draws on is named (the fast one asked for)", { card, started: state.gpu.started, accel: state.gpu.accel });

    // 17. closing the tab
    games.close(w);
    await sleep(800);
    ok(!tabs.has(a.id) && !games.get(a.id) && tabs.active === "home", "closing it takes the tab away and Home comes up");

    // ── the studio, as tabs ─────────────────────────────────────────
    // (on a port of its own, so a studio you run on 4780 is never touched; only the studio this test started is stopped)
    settings().studioPort = 4796;
    if (!tools.folder()) console.log("  (no farm folder on this computer: the studio checks are skipped)");
    else {
      const r1 = await tools.openTool("map");
      const st1 = tools.state();
      ok(r1.ok && st1.state === "up" && st1.ours, "the client starts the farm's own studio from its folder", { r1, state: st1.state, ours: st1.ours, folder: st1.folder, said: st1.out.slice(-4) });
      ok(tabs.has("tool:map") && tabs.kind("tool:map") === "tool" && tabs.active === "tool:map", "the map studio opens as a tab", tabs.list());
      const mapWc = () => tools.tabs().find((t) => t.id === "tool:map") && require("electron").webContents.getAllWebContents().find((x) => /:4796\/map/.test(x.getURL()));
      const mapUp = await waitFor(async () => { const x = mapWc(); if (!x || x.isLoading()) return null; const n = await x.executeJavaScript("document.body ? document.body.children.length : 0"); return n > 0 ? { title: x.getTitle(), kids: n } : null; }, 40000);
      ok(!!mapUp, "its page loads from the studio", mapUp);
      const mx = mapWc();
      if (mx) {
        await mx.executeJavaScript("location.href = 'http://localhost:1/'; 0").catch(() => 0);
        await sleep(800);
        ok(/:4796\/map/.test(mx.getURL()), "a studio page can't wander off to anywhere else", mx.getURL());
      }
      const r2 = await tools.openTool("trance");
      const trUp = await waitFor(async () => { const x = require("electron").webContents.getAllWebContents().find((y) => /:4796\/trance/.test(y.getURL())); if (!x || x.isLoading()) return null; return x.getTitle() || "loaded"; }, 30000);
      ok(r2 && r2.ok && tabs.list().includes("tool:trance") && !!trUp, "the trance editor opens as a tab beside it", { title: trUp, strip: tabs.list() });
      tabs.popOut("tool:map");
      await sleep(1200);
      ok(tabs.popped("tool:map") && !tabs.list().includes("tool:map"), "a studio page pops out into its own window too");
      tabs.popIn("tool:map");
      await sleep(600);
      ok(!tabs.popped("tool:map") && tabs.active === "tool:map" && /:4796\/map/.test((mapWc() || { getURL: () => "" }).getURL()), "...and back, still on its page");
      tools.closeTool("tool:map"); tools.closeTool("tool:trance");
      ok(!tabs.has("tool:map") && !tabs.has("tool:trance"), "closing a studio tab takes it away");
      tools.stop();
      const down = await waitFor(() => tools.state().state === "off", 8000);
      ok(!!down, "the studio the client started stops when asked", tools.state().state);
      settings().studioPort = 4780;
    }
  } catch (e) {
    if (e && e.stop) ok(false, "stopped early: " + e.message);
    else ok(false, "the smoke test itself threw: " + (e && e.stack || e));
  }
  const bad = results.filter((x) => !x.ok);
  console.log(`\n${results.length - bad.length} of ${results.length} passed in ${Math.round((Date.now() - t0) / 1000)} s.`);
  for (const w of games.all()) { try { games.close(w); } catch (e) { /* fine */ } }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* Windows may hold it a moment */ } app.exit(bad.length ? 1 : 0); }, 500);
}

module.exports = { run };
