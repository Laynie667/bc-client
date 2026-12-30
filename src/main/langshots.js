// (v0.18) electron . --langshots <folder> [lang,lang…]: a picture of every Home page in each of the client's languages
// (or the ones named), for checking the words fit their buttons and boxes. A throwaway data folder with two made-up
// accounts; no game is opened and the window is never shown. (v0.19) With BCC_STUDIO_BASE (a pack served from this
// computer), the Studio page is pictured before the pack is on (<lang>-studio-before.png), then the pack is turned on.
"use strict";
const path = require("node:path");
const fs = require("node:fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TABS = ["accounts", "farm", "addons", "quickbar", "studio", "health", "update", "report", "settings"];

async function run({ app, accounts, makeHome, home, outDir, dataDir, langs, setLang, getPack }) {
  fs.mkdirSync(outDir, { recursive: true });
  const ask = process.argv[process.argv.indexOf("--langshots") + 2] || "";
  const want = /^[a-zA-Z,-]+$/.test(ask) ? ask.split(",").filter((c) => langs.includes(c)) : langs;
  console.log("Language pictures of Home in " + want.join(", ") + ": " + outDir);
  try {
    accounts.add({ label: "Moo" });
    accounts.add({ label: "Pip" });
    const w = makeHome();
    w.setContentSize(1320, 880);
    for (let i = 0; i < 60 && w.webContents.isLoading(); i++) await sleep(250);
    await sleep(1500);
    if (process.env.BCC_STUDIO_BASE && getPack) {
      setLang(want[0]); await sleep(1200);
      w.webContents.send("L:tab", "studio", ""); await sleep(900);
      fs.writeFileSync(path.join(outDir, want[0] + "-studio-before.png"), (await w.webContents.capturePage()).toPNG());
      const r = await getPack(); console.log("  the studio pack: " + JSON.stringify(r));
    }
    for (const lang of want) {
      setLang(lang);
      await sleep(1200);
      for (const tab of TABS) {
        w.webContents.send("L:tab", tab, "");
        await sleep(700);
        fs.writeFileSync(path.join(outDir, lang + "-" + tab + ".png"), (await w.webContents.capturePage()).toPNG());
      }
      // the words that didn't fit: anything wider than its box (a button, a select, a label)
      const over = await w.webContents.executeJavaScript(`(() => { const out = []; for (const el of document.querySelectorAll("button, select, .chip, label, h1, h2, nav#side button")) { if (el.offsetParent && el.scrollWidth > el.clientWidth + 2) out.push((el.textContent || "").trim().slice(0, 60)); } return out.slice(0, 20); })()`);
      console.log("  " + lang + ": " + TABS.length + " pictures" + (over.length ? "; too wide on Settings: " + over.join(" | ") : ""));
    }
  } catch (e) { console.log("The language pictures threw: " + (e && e.stack || e)); }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* fine */ } app.exit(0); }, 500);
}

module.exports = { run };
