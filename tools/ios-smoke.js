// The iPhone app tried for real in an iPhone simulator (CI: .github/workflows/ios.yml). The app tests itself when it's
// started with BCC_SMOKE=1 (ios/App/App/Smoke.swift, built in Debug only): it adds a made-up account on the home screen,
// opens its game (the official game, from the game's own site) to the sign-in screen, never signs in, checks the
// client's bridge and helper are in the page, and goes back home. This starts it, follows the stage it writes in its
// Documents folder, takes a screenshot at each stage, and prints what it found.
//   node tools/ios-smoke.js <path to App.app> [outDir]       on a Mac with Xcode
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const BUNDLE = "club.bcclient.app";
const app = process.argv[2];
const out = process.argv[3] || "smoke-out";
if (!app || !fs.existsSync(app)) { console.error("[smoke] no app at " + app); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const simctl = (args, env) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8", env: { ...process.env, ...(env || {}) } }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log("[smoke] " + s);

// the newest iOS there is, on an iPhone
function pickDevice() {
  const j = JSON.parse(simctl(["list", "devices", "available", "-j"]));
  const runtimes = Object.keys(j.devices).filter((k) => /SimRuntime\.iOS-/.test(k) && j.devices[k].length)
    .sort((a, b) => { const v = (k) => k.replace(/.*iOS-/, "").split("-").map(Number); const x = v(a), y = v(b); return (y[0] - x[0]) || ((y[1] || 0) - (x[1] || 0)); });
  for (const rt of runtimes) {
    const d = j.devices[rt].find((x) => /^iPhone/.test(x.name) && !/SE/.test(x.name)) || j.devices[rt].find((x) => /^iPhone/.test(x.name));
    if (d) return { udid: d.udid, name: d.name, runtime: rt.replace(/.*SimRuntime\./, "") };
  }
  throw new Error("no iPhone simulator here");
}

async function main() {
  const dev = pickDevice();
  log("simulator: " + dev.name + " (" + dev.runtime + ")");
  try { simctl(["boot", dev.udid]); } catch (e) { /* already booted */ }
  simctl(["bootstatus", dev.udid, "-b"]);
  simctl(["install", dev.udid, app]);
  // (SIMCTL_CHILD_ puts a setting in the app's own environment: BCC_SMOKE=1 there)
  log(simctl(["launch", dev.udid, BUNDLE], { SIMCTL_CHILD_BCC_SMOKE: "1" }));
  const docs = path.join(simctl(["get_app_container", dev.udid, BUNDLE, "data"]), "Documents");
  const shot = (name) => { try { simctl(["io", dev.udid, "screenshot", path.join(out, name + ".png")]); } catch (e) { log("no screenshot: " + e.message); } };
  let last = "", n = 0;
  const until = Date.now() + 8 * 60000;
  while (Date.now() < until) {
    let st = "";
    try { st = fs.readFileSync(path.join(docs, "bcc-smoke-stage.txt"), "utf8").trim(); } catch (e) { /* not yet */ }
    if (st && st !== last) {
      last = st; n++;
      log("stage: " + st);
      await sleep(st === "game" ? 4000 : 800);   // (the game's page a moment to draw)
      shot(String(n).padStart(2, "0") + "-" + st);
    }
    if (st === "done" || st === "failed") break;
    await sleep(1000);
  }
  let result = null;
  try { result = JSON.parse(fs.readFileSync(path.join(docs, "bcc-smoke.json"), "utf8")); } catch (e) { /* none */ }
  if (result) { fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 2)); log("result:\n" + JSON.stringify(result, null, 2)); }
  shot("99-last");
  if (last !== "done") { log("the self-test didn't finish (last stage: " + (last || "none") + ")"); process.exit(1); }
  // the app says the client's own version (the workflow stamps it in; a plain Xcode build says 1.0)
  const want = process.env.APP_VERSION;
  const got = result && result.info && result.info.version;
  if (want && got !== want) { log("the app says it's version " + got + ", not " + want); process.exit(1); }
  log("passed");
}

main().catch((e) => { console.error("[smoke] " + (e && e.stack || e)); process.exit(1); });
