// electron . --guide <folder>: the pictures for docs/guide, taken in a throwaway data folder by pressing the client's own
// buttons the way somebody new would (the accounts are made up: "Main" and "Alt"). What to press next is ringed in
// yellow. One game opens to the game's sign-in screen and is never signed in. Pictures go in <folder>; docs/GUIDE.md
// shows them.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { windowPicture } = require("./demo");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 400) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } await sleep(step); } return null; }

async function run({ app, games, accounts, gameCheck, showHome, home, dataDir, outDir, tabs }) {
  fs.mkdirSync(outDir, { recursive: true });
  console.log("Guide pictures. Throwaway data: " + dataDir + "\nPictures: " + outDir);
  const js = (code) => home().webContents.executeJavaScript(code);
  // the page's helpers: find a button (or a field) by what it says, ring it, press it
  const HELP = `(() => { if (window.__g) return 0;
    const vis = (e) => !!(e && e.getClientRects().length);
    const scope = (s) => (s ? document.querySelector(s) : document);
    window.__g = {
      btn(text, s, nth) { return [...scope(s).querySelectorAll("button")].filter((b) => vis(b) && b.textContent.trim() === text)[nth || 0] || null; },
      ring(el) { if (!el) return false; el.style.outline = "3px solid #ffd54a"; el.style.outlineOffset = "3px"; el.style.borderRadius = "6px"; el.classList.add("g-ring"); return true; },
      unring() { for (const e of document.querySelectorAll(".g-ring")) { e.style.outline = ""; e.style.outlineOffset = ""; e.classList.remove("g-ring"); } return 0; },
      press(el) { if (!el) return false; el.click(); return true; },
      set(el, v) { if (!el) return false; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); return true; },
    };
    return 0; })()`;
  const ready = async () => { await waitFor(() => home() && !home().webContents.isLoading(), 15000); await js(HELP); };
  const q = (x) => JSON.stringify(x);
  const btnExpr = (text, s, nth) => `__g.btn(${q(text)}, ${q(s || "")}, ${nth || 0})`;
  const ring = (expr) => js(`__g.ring(${expr})`);
  const press = async (expr, what) => { if (!(await js(`__g.press(${expr})`))) throw new Error("couldn't find " + (what || expr)); await sleep(700); };
  const modalOpen = () => js("!document.querySelector('#modal').hidden");
  const n = { i: 0 };
  // (the page redraws itself whenever something changes, which takes the rings off: so ring, shoot, and check they were
  // still on; if not, again)
  async function shot(name, { ringed = [], scrollTo = null, view = null, inView = null } = {}) {
    const file = String(++n.i).padStart(2, "0") + "-" + name + ".png";
    let png = null;
    for (let tries = 0; tries < 6 && !png; tries++) {
      await js("document.querySelector('#toast') && (document.querySelector('#toast').hidden = true); __g.unring()");
      if (scrollTo) await js(`(() => { const e = ${scrollTo}; if (e) e.scrollIntoView({ block: "center" }); return 0; })()`);
      await sleep(tries ? 900 : 500);
      let ok = true;
      for (const r of ringed) if (!(await ring(r))) { ok = false; if (tries === 5) console.log("  (nothing to ring for " + r + ")"); }
      if (inView) ok = (await inView()) && ok;
      await sleep(120);
      const p = view ? await windowPicture(home(), [view]) : (await home().webContents.capturePage()).toPNG();
      const still = (await js(`document.querySelectorAll(".g-ring").length`)) >= ringed.length;
      if ((ok && still) || tries === 5) png = p;
    }
    fs.writeFileSync(path.join(outDir, file), png);
    await js("__g.unring()");
    console.log("  picture: " + file);
  }
  const tab = async (t, acct) => { home().webContents.send("L:tab", t, acct || ""); await sleep(900); await js("window.scrollTo(0, 0); document.querySelectorAll('main, .main, #main').forEach((m) => { m.scrollTop = 0; }); 0"); };

  try {
    await gameCheck().catch(() => {});
    showHome("accounts");
    await ready();
    await tab("accounts");

    // ── 1. the first account ──
    await shot("accounts-empty", { ringed: [btnExpr("Add an account")] });
    await press(btnExpr("Add an account"), "Add an account");
    await waitFor(modalOpen, 5000);
    await js(`__g.set(document.querySelector("#modal-box input[type=text]"), "Main")`);
    await shot("add-account", { ringed: [`document.querySelector("#modal-box input[type=text]")`, btnExpr("Add", "#modal-box")] });
    await press(btnExpr("Add", "#modal-box"), "the form's Add");
    await waitFor(async () => !(await modalOpen()), 5000);
    await sleep(800);
    await shot("one-account", { ringed: [btnExpr("Open")] });

    // ── 2. a second one ──
    await press(btnExpr("Add an account"), "Add an account");
    await waitFor(modalOpen, 5000);
    await js(`__g.set(document.querySelector("#modal-box input[type=text]"), "Alt")`);
    await press(btnExpr("Add", "#modal-box"), "the form's Add");
    await waitFor(async () => !(await modalOpen()), 5000);
    await sleep(800);
    await shot("two-accounts", { ringed: [btnExpr("Settings", "", 1)] });

    // ── 3. add-ons from the client's own list ──
    await tab("addons");
    await shot("addons-list", { ringed: [`[...document.querySelectorAll(".addon-pick .card")].find((c) => /^BCX/.test(c.textContent)).querySelector("button")`],
      scrollTo: `[...document.querySelectorAll("h2")].find((x) => x.textContent === "Popular")` });
    for (const name of ["FUSAM", "BCX", "LSCG"]) {
      await js(`__g.press([...document.querySelectorAll(".addon-pick .card")].find((c) => c.querySelector("b") && c.querySelector("b").textContent.startsWith(${q(name)})).querySelector("button"))`);
      await waitFor(() => js(`[...document.querySelectorAll(".addon-pick .card")].some((c) => c.querySelector("b").textContent.startsWith(${q(name)}) && /\\bin\\b/.test(c.textContent) && !c.querySelector("button.main"))`), 60000);
      console.log("  in: " + name);
      await sleep(600);
    }
    await tab("addons");
    // tick which account uses which, right on this tab: Main gets all three, Alt only BCX
    await js(`(() => { for (const tr of document.querySelectorAll("table tr")) { const boxes = [...tr.querySelectorAll("td label.check")];
      for (const l of boxes) { const who = l.textContent.trim(), name = tr.querySelector("td").textContent;
        const want = who === "Main" || (who === "Alt" && /^BCX/.test(name)); const c = l.querySelector("input"); if (c.checked !== want) c.click(); } } return 0; })()`);
    await sleep(1200);
    await shot("addons-used-by", { ringed: [`document.querySelector("table tr:nth-child(2) td:nth-child(3)")`] });

    // ── 4. or per account, on the Accounts tab ──
    await tab("accounts");
    await shot("accounts-with-addons", { ringed: [btnExpr("Choose…", "", 1)] });
    await press(btnExpr("Choose…", "", 1), "Alt's Choose…");
    await waitFor(modalOpen, 5000);
    await shot("choose-addons", { ringed: [btnExpr("Save", "#modal-box")] });
    await press(btnExpr("Cancel", "#modal-box"), "Cancel");

    // ── 5. one of your own: by a link (a GitHub page works), pasted, or from a file ──
    await tab("addons");
    await js(`__g.set(document.querySelector("#addon-url"), "https://github.com/Laynie667/BnBfarms/blob/main/dist/farmhand-dispensary.user.js")`);
    await shot("add-by-link", { ringed: ["document.querySelector('#addon-url')", btnExpr("Look at it")], scrollTo: "document.querySelector('#addon-url')" });
    await press(btnExpr("Look at it"), "Look at it");
    if (await waitFor(modalOpen, 30000)) { await sleep(600); await shot("look-before-adding", { ringed: [btnExpr("Add it", "#modal-box")] }); await press(btnExpr("Cancel", "#modal-box"), "Cancel"); }
    else console.log("  (the look didn't open: no picture of it)");
    await press(btnExpr("Paste code…"), "Paste code…");
    await waitFor(modalOpen, 5000);
    await js(`__g.set(document.querySelector("#modal-box textarea"), ${q("// ==UserScript==\n// @name         My little script\n// @version      1.0\n// @description  Says hello in the chat log\n// @match        https://bondageprojects.elementfx.com/*\n// ==/UserScript==\n\nconsole.log(\"hello from my little script\");\n")})`);
    await shot("paste-code", { ringed: [btnExpr("Look at it", "#modal-box")] });
    await press(btnExpr("Cancel", "#modal-box"), "Cancel");

    // ── 6. open it: the game's own sign-in screen, in a tab (with FUSAM's button, since Main has FUSAM) ──
    await tab("accounts");
    const main = accounts.all().find((a) => a.label === "Main");
    const w = await games.open(main.id);
    await waitFor(() => w.status.screen === "Login" && w.status.connected, 120000);
    await waitFor(() => w.hooks && w.hooks.mods.some((m) => /fusam/i.test(m.name)), 60000);
    tabs.choose(main.id);
    await sleep(15000);
    const gjs = (code) => w.view.webContents.executeJavaScript(code);
    const ringFusam = () => gjs(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Addon Manager");
      if (!b) return false; b.style.outline = "3px solid #ffd54a"; b.style.outlineOffset = "3px"; return true; })()`).catch(() => false);
    await shot("game-tab", { view: w.view, inView: ringFusam });
    showHome("accounts");
    await sleep(1500);
    await ready();
    await tab("accounts");
    await shot("account-open", { ringed: [btnExpr("Pop out")] });
  } catch (e) { console.log("The guide threw: " + (e && e.stack || e)); }
  for (const w of games.all()) { try { games.close(w); } catch (e) { /* fine */ } }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* fine */ } app.exit(0); }, 500);
}

module.exports = { run };
