// electron . --demo <folder>: a look at the client with real add-ons, in a throwaway data folder. Three accounts, the
// popular add-ons put in from the list, one game opened in its tab to the sign-in screen (never signed in), the update
// check run, then a picture of every page of Home, and of the game's tab (strip, quick bar and game) saved in <folder>.
"use strict";
const path = require("node:path");
const fs = require("node:fs");

const { BrowserWindow } = require("electron");
// the whole window as you see it: the page (strip, quick bar) with the game's view laid over it where it sits
async function windowPicture(win, views) {
  const base = await win.webContents.capturePage();
  const layers = [];
  for (const v of views) if (v.getVisible()) layers.push({ b: v.getBounds(), url: (await v.webContents.capturePage()).toDataURL() });
  const size = win.getContentSize();
  const tmp = new BrowserWindow({ show: false, width: 200, height: 200, webPreferences: { offscreen: true } });
  await tmp.loadURL("about:blank");
  const out = await tmp.webContents.executeJavaScript(`(async () => {
    const c = document.createElement("canvas"); c.width = ${size[0]}; c.height = ${size[1]}; const g = c.getContext("2d");
    const load = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = u; });
    g.drawImage(await load(${JSON.stringify(base.toDataURL())}), 0, 0, c.width, c.height);
    for (const l of ${JSON.stringify(layers)}) g.drawImage(await load(l.url), l.b.x, l.b.y, l.b.width, l.b.height);
    return c.toDataURL("image/png");
  })()`);
  tmp.destroy();
  return Buffer.from(out.split(",")[1], "base64");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 500) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } await sleep(step); } return null; }

async function run({ app, games, accounts, addons, logbook, runCompat, gameCheck, showHome, home, dataDir, outDir, tabs, tools, settings }) {
  fs.mkdirSync(outDir, { recursive: true });
  console.log("Demo. Throwaway data: " + dataDir + "\nPictures: " + outDir);
  try {
    await gameCheck();
    const lay = accounts.add({ label: "Laynie" });
    const bot = accounts.add({ label: "Farm bot" });
    accounts.add({ label: "Alt" });
    const want = ["bcx", "lscg", "mbs", "echs", "farmhand-companion", "themed", "farmhand-bot"];
    for (const id of want) { try { await addons.installKnown(id); console.log("  in: " + id); } catch (e) { console.log("  couldn't put in " + id + ": " + e.message); } }
    accounts.update(lay.id, { addons: ["bcx", "lscg", "mbs", "echs", "farmhand-companion"] });
    accounts.update(bot.id, { addons: ["farmhand-bot"] });
    const w = await games.open(lay.id);
    await waitFor(() => w.status.screen === "Login" && w.status.connected, 120000);
    console.log("  at the sign-in screen; waiting for the add-ons to say what they hook…");
    await waitFor(() => w.hooks && w.hooks.fns.length, 75000);
    // (the bigger add-ons come in later: wait till the list stops growing)
    let n = -1; for (let i = 0; i < 12 && w.hooks.mods.length !== n; i++) { n = w.hooks.mods.length; await sleep(10000); }
    const hooks = w.hooks;
    console.log(`  mods registered: ${hooks ? hooks.mods.map((m) => m.name + " " + m.version).join(", ") : "none yet"}`);
    console.log(`  game functions hooked or patched: ${hooks ? hooks.fns.length : 0}`);
    await sleep(16000);   // (one round of costs)
    const r = await runCompat({});
    console.log(r ? `  update check ${r.from} -> ${r.to}: ` + r.mods.map((m) => m.mod + " " + m.verdict).join(", ") : "  update check didn't finish");
    const errs = logbook.errors(lay.id, 80);
    console.log(`  errors and warnings in the game window: ${errs.length}`);
    for (const e of errs.slice(-25)) console.log(`    [${e.level}] (${e.who || "?"}) ${e.msg.split("\n")[0].slice(0, 200)}`);
    // pictures
    tabs.choose(lay.id);
    await sleep(2500);
    fs.writeFileSync(path.join(outDir, "game-tab.png"), await windowPicture(home(), [w.view]));
    console.log("  picture: game-tab.png");
    showHome("accounts");
    await waitFor(() => home() && !home().webContents.isLoading(), 15000);
    // the map studio in a tab (on a port of its own; only the studio the demo started is stopped)
    if (tools && tools.folder()) {
      settings().studioPort = 4797;
      const r = await tools.openTool("map");
      if (r.ok) { await sleep(6000); fs.writeFileSync(path.join(outDir, "studio-tab.png"), await windowPicture(home(), [tabs.view("tool:map")].filter(Boolean))); console.log("  picture: studio-tab.png"); }
      else console.log("  the studio didn't open: " + r.why);
      showHome("accounts");
      await sleep(1500);
    }
    for (const tab of ["accounts", "farm", "addons", "quickbar", "studio", "health", "update", "report", "settings"]) {
      home().webContents.send("L:tab", tab, lay.id);
      await sleep(1500);
      if (tab === "report") {
        await home().webContents.executeJavaScript("document.querySelector('#tab-report textarea').value = 'The wheel of fortune stopped spinning after the update.'; document.querySelector('#tab-report .btn.main').click(); 0");
        await sleep(1500);
        await home().webContents.executeJavaScript("document.querySelectorAll('#tab-report textarea')[1].scrollIntoView(); 0");
        await sleep(400);
      }
      const img = await home().webContents.capturePage();
      fs.writeFileSync(path.join(outDir, "home-" + tab + ".png"), img.toPNG());
      console.log("  picture: home-" + tab + ".png");
    }
    // (v0.4) the look at an add-on before it goes in: BC+'s own bookmarklet pasted in the link box
    home().webContents.send("L:tab", "addons", lay.id);
    await sleep(1000);
    await home().webContents.executeJavaScript(`(() => { const i = document.querySelector("#addon-url"); i.value = "javascript:(()=>{const s=document.createElement('script');s.src='https://seles84.github.io/bc-plus/bcplus.js?_='+Date.now();s.crossOrigin='anonymous';document.head.appendChild(s);})()"; [...document.querySelectorAll("#tab-addons button")].find((b) => b.textContent === "Look at it").click(); return 0; })()`);
    for (let i = 0; i < 40; i++) { await sleep(500); if (await home().webContents.executeJavaScript("!document.querySelector('#modal').hidden")) break; }
    await sleep(600);
    fs.writeFileSync(path.join(outDir, "home-addon-look.png"), (await home().webContents.capturePage()).toPNG());
    console.log("  picture: home-addon-look.png");
    await home().webContents.executeJavaScript("(() => { const b = [...document.querySelectorAll('#modal-box button')].find((x) => x.textContent === 'Cancel'); if (b) b.click(); return 0; })()");
  } catch (e) { console.log("The demo threw: " + (e && e.stack || e)); }
  for (const w of games.all()) { try { games.close(w); } catch (e) { /* fine */ } }
  try { if (tools) { tools.closeTool("tool:map"); tools.stop(); } } catch (e) { /* fine */ }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* fine */ } app.exit(0); }, 500);
}

module.exports = { run, windowPicture };
