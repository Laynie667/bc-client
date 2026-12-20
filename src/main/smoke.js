// npm run smoke: the client tried for real, start to finish, in a throwaway data folder. It opens the real game (up to
// its sign-in screen: it never signs in to anything), puts in a test add-on, and checks every piece. The sign-in step is
// tried against a stand-in for the game's sign-in function inside the test window, so nothing reaches the server.
"use strict";
const path = require("node:path");
const fs = require("node:fs");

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

async function run({ app, games, accounts, addons, logbook, runCompat, gameCheck, settings, dataDir }) {
  const t0 = Date.now();
  console.log("BC Client smoke test. Throwaway data folder: " + dataDir);
  try {
    // 1. the game's site
    const ver = await gameCheck();
    ok(/^R\d+$/.test(ver || ""), "found the game's newest version on its site", ver);
    const compatRun = runCompat({});   // (reads every function of this version and the one before, in the background)

    // 2. an account with the test add-on
    const a = accounts.add({ label: "Smoke" });
    const ad = addons.installFile(path.join(__dirname, "../../test/fixtures/smoke.user.js"));
    ok(ad.id === "bc-client-smoke-test" && ad.runAt === "document-end", "a userscript from a file goes in, header read", { id: ad.id, runAt: ad.runAt });
    accounts.update(a.id, { addons: [ad.id] });

    // 3. its window, up to the sign-in screen
    const w = await games.open(a.id);
    const exec = (code) => w.win.webContents.executeJavaScript(code);
    const atLogin = await waitFor(() => w.status.screen === "Login" && w.status.ver, 120000);
    ok(atLogin, "the game loads to its sign-in screen", { screen: w.status.screen, ver: w.status.ver, connected: w.status.connected });
    ok(await waitFor(() => w.status.connected, 30000), "the game connected to its server");
    const early = await exec("window.__bccEarly");
    ok(early && early.game === "undefined", "the client's helper is in before the game's own scripts", early);
    ok(await exec("typeof window.__bccAgent === 'object' && Object.isFrozen(window.__bccAgent)"), "the helper's handle can't be swapped out");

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
    ok(menu && menu[0].caption === "Say hello" && menu[0].addonName === "BC Client smoke test", "GM_registerMenuCommand shows in the window's Add-ons menu");
    if (menu) { games.send(w, "menu", { id: menu[0].id }); }
    ok(await waitFor(() => exec("window.__smoke.menuClicked"), 5000) === 1, "clicking it runs the add-on's command");
    ok(w.gm[ad.id] && w.gm[ad.id].runs === "1", "the add-on's storage reached the client");

    // 5. full speed when hidden
    w.win.hide();
    await sleep(800);
    const ticks = await exec("new Promise((r) => { let n = 0; const i = setInterval(() => n++, 20); setTimeout(() => { clearInterval(i); r({ n, vis: document.visibilityState }); }, 3000); })");
    ok(ticks.n > 75, "a hidden window keeps its timers at full speed (50 a second asked for)", ticks);
    w.win.show();

    // 6. a crash: logged, reloaded, back to the sign-in screen, storage kept
    const crashesBefore = logbook.crashes(a.id).length;
    w.win.webContents.forcefullyCrashRenderer();
    ok(await waitFor(() => logbook.crashes(a.id).length > crashesBefore, 10000), "a crash is written down");
    ok(await waitFor(() => w.status.screen === "Login", 120000), "the crashed window reloads by itself to the sign-in screen");
    const again = await waitFor(() => exec("window.__smoke && window.__smoke.ran ? window.__smoke : null"), 20000);
    ok(again && again.runsBefore === 1, "the add-on's storage survived the crash", again && again.runsBefore);

    // 7. a hang: the window stops answering, and the client restarts it
    settings().hangReloadSec = 5;
    const hangsBefore = logbook.crashes(a.id).length;
    exec("setTimeout(() => { const end = Date.now() + 120000; while (Date.now() < end) {} }, 100)").catch(() => {});
    await sleep(600);
    for (let i = 0; i < 6; i++) { try { w.win.webContents.sendInputEvent({ type: "mouseMove", x: 50 + i, y: 50 }); } catch (e) { /* fine */ } await sleep(300); }
    const hung = await waitFor(() => logbook.crashes(a.id).length > hangsBefore, 60000);
    ok(hung, "a window stuck for good is restarted", hung ? logbook.crashes(a.id).slice(-1)[0].reason : "never seen as stuck (Chromium only notices when input is waiting)");
    settings().hangReloadSec = 90;
    await waitFor(() => w.status.screen === "Login", 120000);

    // 8. signing in: with a stand-in for the game's own sign-in function, so nothing goes to the server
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
    } else ok(true, "(Windows can't encrypt here, so the sign-in step is skipped: " + setPw.why + ")");

    // 9. walking back into a room after a crash (the game's own join message, caught before it's sent)
    await exec("window.__sent = []; window.ServerSend = (e, d) => { window.__sent.push([e, d]); }; window.Player.MemberNumber = 1; window.CurrentScreen = 'MainHall'; 0");
    w.restore = { room: "Smoke Test Room", until: Date.now() + 60000, tries: 0 };
    const sent = await waitFor(() => exec("window.__sent.find((x) => x[0] === 'ChatRoomJoin') || null"), 15000);
    ok(sent && sent[1].Name === "Smoke Test Room", "after a crash it asks to join the same room again", sent);

    // 10. FUSAM: it starts (it's a module), its Addon Manager opens on the sign-in screen, and an add-on picked in it is
    //     loaded by FUSAM while the client's own copy of the same add-on stays off
    await addons.installKnown("fusam"); await addons.installKnown("themed");
    accounts.update(a.id, { addons: ["fusam", ad.id, "themed"] });
    await games.reload(w, {});
    await waitFor(() => w.status.screen === "Login", 120000);
    ok(await waitFor(() => exec("!!(window.FUSAM && window.FUSAM.present)"), 30000), "FUSAM starts in the client");
    ok(await waitFor(() => exec("!!document.getElementById('fusam-show-button')"), 20000), "its Addon Manager button is on the sign-in screen");
    await exec("document.getElementById('fusam-show-button').click(); 0");
    ok(await waitFor(() => exec("!!document.getElementById('fusam-addon-manager-container') && document.querySelectorAll('#fusam-addons > *').length > 10"), 20000), "pressing it opens FUSAM's list of add-ons",
      await exec("document.querySelectorAll('#fusam-addons > *').length").catch(() => 0));
    if (process.env.BCC_SHOTS) { await sleep(1500); fs.writeFileSync(path.join(process.env.BCC_SHOTS, "fusam-manager.png"), (await w.win.webContents.capturePage()).toPNG()); }
    ok(w.injected.some((x) => x.id === "themed"), "with nothing picked in FUSAM yet, the client loads its own Themed");
    // (a pick made in FUSAM after the window opened, while the client loads it too: said once)
    await exec("window.FUSAM.addons.Themed = { distribution: 'stable', status: 'loaded' }; 0");
    ok(await waitFor(() => logbook.events(a.id, 20).some((e) => /Themed BC is switched on in FUSAM and in the client/.test(e.text || e.msg || "")), 10000), "picked in both: the client says so");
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
    ok(w.injected.some((x) => x.id === "fusam") && w.injected.some((x) => x.id === ad.id), "the rest still load as before");

    // 11. safe mode: no add-ons at all
    await games.reload(w, { safe: true });
    await waitFor(() => w.status.screen === "Login", 120000);
    await sleep(1500);
    ok(await exec("typeof window.__smoke") === "undefined" && w.injected.length === 0, "safe mode loads no add-ons");
    ok(/SAFE MODE/.test(w.win.getTitle()), "and says so in the title", w.win.getTitle());

    // 12. the update check, on the real game
    const r = await compatRun;
    ok(r && r.counts.changed > 0 && r.from && r.to, "the update check read both versions and compared them", r && { from: r.from, to: r.to, ...r.counts });

    // 13. memory is being read
    await sleep(16000);
    ok(w.mem > 50, "memory is read for each window", w.mem + " MB");
  } catch (e) {
    ok(false, "the smoke test itself threw: " + (e && e.stack || e));
  }
  const bad = results.filter((x) => !x.ok);
  console.log(`\n${results.length - bad.length} of ${results.length} passed in ${Math.round((Date.now() - t0) / 1000)} s.`);
  for (const w of games.all()) { try { w.win.destroy(); } catch (e) { /* fine */ } }
  setTimeout(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* Windows may hold it a moment */ } app.exit(bad.length ? 1 : 0); }, 500);
}

module.exports = { run };
