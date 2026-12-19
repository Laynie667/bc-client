// electron . --demo <folder>: a look at the client with real add-ons, in a throwaway data folder. Three accounts, the
// popular add-ons put in from the list, one game window opened to the sign-in screen (never signed in), the update
// check run, then a picture of every screen of the home window (and the game window) saved in <folder>.
"use strict";
const path = require("node:path");
const fs = require("node:fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 500) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } await sleep(step); } return null; }

async function run({ app, games, accounts, addons, logbook, runCompat, gameCheck, showHome, home, dataDir, outDir }) {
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
    await w.win.webContents.capturePage().then((img) => fs.writeFileSync(path.join(outDir, "game-window.png"), img.toPNG()));
    showHome("accounts");
    await waitFor(() => home() && !home().webContents.isLoading(), 15000);
    for (const tab of ["accounts", "addons", "health", "update", "report", "settings"]) {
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
  } catch (e) { console.log("The demo threw: " + (e && e.stack || e)); }
  for (const w of games.all()) { try { w.win.destroy(); } catch (e) { /* fine */ } }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* fine */ } app.exit(0); }, 500);
}

module.exports = { run };
