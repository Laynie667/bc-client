// The phone app's home screen: your accounts (each opens its game in its own window), the add-ons, the settings.
// core.js keeps everything; this only draws it and carries taps to it and to the phone (the BCGame plugin,
// android/.../GamePlugin.java). Opened in a plain browser it runs as a preview (nothing opens, nothing's kept for real).
"use strict";
(function () {
  const W = window, D = document;
  const cap = W.Capacitor;
  const onPhone = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
  const G = onPhone ? (typeof cap.registerPlugin === "function" ? cap.registerPlugin("BCGame") : cap.Plugins.BCGame) : previewPlugin();

  // ── small helpers ───────────────────────────────────────────────
  function h(tag, attrs, ...kids) {
    const e = D.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "value" || k === "disabled" || k === "hidden") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
    return e;
  }
  const $ = (s) => D.querySelector(s);
  let toastTimer = 0;
  function toast(text, bad) {
    if (bad) console.warn("[BC Client] " + text);
    const t = $("#toast");
    t.textContent = String(text);
    t.className = "show" + (bad ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ""; }, bad ? 6000 : 3200);
  }
  const why = (e) => String(e && (e.message || e.errorMessage) || e || "something went wrong");
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return !t ? "never" : m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.round(m / 60) + " h ago"; };
  function randomHex(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); }
  async function fetchText(u) {
    const r = await fetch(u, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status + " from " + new URL(u).host);
    return r.text();
  }
  // (a button that's busy while its job runs)
  async function busy(btn, label, job) {
    const was = btn.textContent; btn.disabled = true; btn.textContent = label;
    try { return await job(); } finally { btn.disabled = false; btn.textContent = was; }
  }

  // ── the core ────────────────────────────────────────────────────
  const core = BCCCore({
    files: {
      read: (p) => G.fileRead({ path: p }).then((r) => (r && !r.missing ? r.text : null)),
      write: (p, t) => G.fileWrite({ path: p, text: t }),
      del: (p) => G.fileDelete({ path: p }),
    },
    US: BCC.mods.userscript, SRC: BCC.mods.addsource, hosts: BCC.mods.hosts, catalog: BCC.catalog,
    clientVersion: BCC.version, randomHex, fetchText,
  });

  let phone = {};
  const isIos = () => phone.platform === "ios";   // (the iPhone app: no battery page, no wake lock, background as iOS allows)
  const games = new Map();   // account id -> { label, keepAlive, status }
  let tab = "games";

  // ── Games ───────────────────────────────────────────────────────
  function statusLine(a) {
    const g = games.get(a.id);
    if (!g) return h("div", { class: "status" }, "Not open");
    const s = g.status || {};
    if (s.room) return h("div", { class: "status live" }, h("span", { class: "dot" }), (s.name || "Signed in") + " in " + s.room);
    if (s.member) return h("div", { class: "status live" }, h("span", { class: "dot" }), "Signed in as " + (s.name || s.member));
    if (s.screen === "Relog") return h("div", { class: "status warn" }, "Dropped: signing back in…");
    if (s.queue >= 0) return h("div", { class: "status warn" }, "In the sign-in queue (" + s.queue + ")");
    return h("div", { class: "status live" }, h("span", { class: "dot" }), "Open" + (s.screen ? ": " + s.screen : ""));
  }

  function renderGames() {
    const list = core.accounts.list();
    const v = $("#view"); v.replaceChildren();
    if (!list.length) {
      v.append(h("div", { class: "card empty" },
        h("div", { class: "title" }, "Welcome"),
        h("p", null, "Add the accounts you play. Each one opens the game in its own window, with its own sign-in and its own add-ons, so you can have several open at once and switch between them like apps."),
        h("button", { class: "main", onclick: () => openAccount(null) }, "Add an account")));
      return;
    }
    v.append(h("h2", null, "Your accounts"));
    for (const a of list) {
      const open = games.has(a.id);
      const site = a.site ? BCC.mods.hosts.SITES[a.site].replace(/^https:\/\/(www\.)?|\/$/g, "") : "";
      v.append(h("div", { class: "card" + (open ? " open" : "") },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, a.label),
            h("div", { class: "sub" }, [a.loginName ? "Signs in as " + a.loginName : "No sign-in name", site ? " · " + site : "", a.keepAlive ? " · kept connected" : ""].join("")),
            statusLine(a)),
          h("button", { class: "main", onclick: (e) => play(a.id, {}, e.currentTarget) }, open ? "Switch to" : "Play")),
        h("div", { class: "buttons" },
          h("button", { class: "small", onclick: () => openAccount(a.id) }, "Settings"),
          open ? h("button", { class: "small", onclick: (e) => play(a.id, { reload: true }, e.currentTarget) }, "Reload") : null,
          open ? h("button", { class: "small bad", onclick: () => G.close({ acct: a.id }).catch((e) => toast(why(e), true)) }, "Close") : null)));
    }
    v.append(h("button", { class: "wide", onclick: () => openAccount(null) }, "+ Add another account"));
    if (!phone.multiProfile && onPhone) v.append(h("div", { class: "note warn" }, isIos() ? "iOS 16 can't keep accounts apart, so they share one sign-in. iOS 17 or later can." : "This phone's WebView is too old to keep accounts apart, so they share one sign-in. Update \"Android System WebView\" (or Chrome) from the Play Store."));
  }

  async function play(id, opts, btn) {
    const job = async () => {
      const r = await core.boot(id, opts);
      await G.open({ acct: id, boot: r.boot, reload: !!opts.reload || !!opts.safe });
      if (r.skipped.length) toast("Not loaded: " + r.skipped.map((s) => s.name + " (" + s.why + ")").join("; "), true);
      else if (opts.safe) toast("Opened in safe mode: no add-ons this time.");
    };
    try { if (btn) await busy(btn, "Opening…", job); else await job(); }
    catch (e) { toast(why(e), true); }
  }

  // ── one account's settings ──────────────────────────────────────
  function sheet(title, build) {
    const s = $("#sheet");
    const close = () => { if (!s.hidden) { s.hidden = true; s.replaceChildren(); render(); } };
    s.replaceChildren(h("div", { class: "inner" },
      h("div", { class: "top" }, h("button", { class: "small", onclick: () => history.back() }, "‹ Back"), h("h3", null, title)),
      build(close)));
    s.hidden = false; s.scrollTop = 0;
    history.pushState({ sheet: 1 }, "");
    W.onpopstate = () => { W.onpopstate = null; close(); };
  }
  const sw = (key, value, title, about) => h("label", { class: "switch" },
    h("div", { class: "grow" }, h("b", null, title), about ? h("small", null, about) : null),
    h("input", { type: "checkbox", "data-k": key, checked: !!value }));

  async function openAccount(id) {
    const a = id ? core.accounts.get(id) : { label: "", loginName: "", site: "", autoLogin: false, autoRelog: true, rejoin: true, keepAlive: false, fullSpeed: false, addons: [] };
    if (!a) return;
    const has = id ? await G.vaultHas({ acct: id }).then((r) => !!r.has, () => false) : false;
    const all = core.addons.all();
    sheet(id ? a.label : "New account", (close) => {
      const f = h("div");
      const label = h("input", { type: "text", value: a.label, placeholder: "e.g. Main, Bot, Alt", maxlength: 40, autocomplete: "off" });
      const login = h("input", { type: "text", value: a.loginName, placeholder: "the name you sign in with", maxlength: 40, autocomplete: "off", autocapitalize: "off", spellcheck: false });
      const site = h("select", null,
        h("option", { value: "" }, "The app's choice (Settings)"),
        Object.keys(BCC.mods.hosts.SITES).map((k) => h("option", { value: k, selected: a.site === k }, k === "elementfx" ? "Main site (bondageprojects)" : k === "europe" ? "Europe site (bondage-europe)" : k)));
      const pw = h("input", { type: "password", placeholder: has ? "saved: type a new one to change it" : "only if you want it kept", autocomplete: "new-password", maxlength: 200 });
      const pwState = h("small", null, has ? "A password is saved for this account (encrypted, on this phone only)." : "No password saved: you'll type it in the game.");
      const switches = h("div", null,
        sw("autoLogin", a.autoLogin, "Sign in when the game opens", "Uses the saved password."),
        sw("autoRelog", a.autoRelog, "Sign back in after a drop", "When the game says you were disconnected, at most 3 tries, 20 seconds apart. Stops at once if the password's wrong."),
        sw("rejoin", a.rejoin, "Back to your room after a crash", "If the game's page crashes (phones do run out of memory), the app opens it again, signs you in and walks you back into the room you were in."),
        sw("keepAlive", a.keepAlive, "Keep connected in the background", "While you use other apps or the screen's off. Shows a notification while it does."),
        sw("fullSpeed", a.fullSpeed, "Keep the game running in the background", "For a bot, or add-ons that work on their own. Uses more battery."));
      const picks = h("div", null, all.length ? all.map((x) => h("label", { class: "check" },
        h("input", { type: "checkbox", "data-addon": x.id, checked: a.addons.includes(x.id) }),
        h("div", { class: "grow" }, h("b", null, x.name), x.botOnly ? h("span", { class: "tag pink" }, "bot") : null, x.version ? h("span", { class: "tag" }, "v" + x.version) : null,
          x.fusamId ? h("small", { style: "display:block" }, "Also on FUSAM's list: if FUSAM is on and you pick it there, FUSAM's copy loads instead.") : null)))
        : h("small", null, "No add-ons yet: put some in from the Add-ons tab."));

      // (v0.8) add-ons that don't get on, said while you tick them (nothing's switched off)
      const clashBox = h("div", null);
      const recheck = () => {
        const ids = [...picks.querySelectorAll("input[data-addon]")].filter((c) => c.checked).map((c) => c.dataset.addon);
        const list = BCC.mods.clashes ? BCC.mods.clashes.check(core.addons.all().filter((x) => ids.includes(x.id)), [], BCC.catalog) : [];
        clashBox.replaceChildren(...list.map((c) => h("div", { class: "note clash " + (c.level === "clash" || c.level === "twice" ? "bad" : "warn") }, (c.level === "clash" || c.level === "twice" ? "⚠ " : c.level === "needs" ? "＋ " : "◐ ") + c.text)));
      };
      picks.addEventListener("change", recheck); recheck();

      async function save() {
        const fields = { label: label.value, loginName: login.value, site: site.value, addons: [...picks.querySelectorAll("input[data-addon]")].filter((c) => c.checked).map((c) => c.dataset.addon) };
        for (const c of switches.querySelectorAll("input[data-k]")) fields[c.dataset.k] = c.checked;
        const saved = id ? await core.accounts.update(id, fields) : await core.accounts.add(fields);
        if (fields.addons.length && !id) await core.accounts.update(saved.id, { addons: fields.addons });
        if (pw.value) { await G.vaultSet({ acct: saved.id, password: pw.value }); pw.value = ""; }
        return saved;
      }

      f.append(
        h("div", { class: "card" },
          h("label", { class: "field" }, "Name on this phone"), label,
          h("label", { class: "field" }, "Sign-in name"), login,
          h("label", { class: "field" }, "Site"), site),
        h("h2", null, "Password"),
        h("div", { class: "card" }, pw, pwState,
          h("div", { class: "note" }, "Only for signing you back in. It's kept encrypted by the phone's own key store, never shown again, and never leaves this phone."),
          has ? h("div", { class: "buttons" }, h("button", { class: "small bad", onclick: async (e) => { await G.vaultClear({ acct: id }); e.currentTarget.remove(); pwState.textContent = "Password forgotten."; toast("Password forgotten."); } }, "Forget the saved password")) : null),
        h("h2", null, "When you play"),
        h("div", { class: "card" }, switches),
        h("h2", null, "Add-ons for this account"),
        h("div", { class: "card" }, picks, clashBox),
        h("div", { class: "buttons" },
          h("button", { class: "main", onclick: async (e) => { try { await busy(e.currentTarget, "Saving…", save); toast("Saved."); history.back(); } catch (x) { toast(why(x), true); } } }, id ? "Save" : "Add this account")),
        id ? h("h2", null, "More") : null,
        id ? h("div", { class: "card" },
          h("div", { class: "buttons" },
            h("button", { onclick: async (e) => { try { await save(); } catch (x) { toast(why(x), true); return; } play(id, { safe: true }, e.currentTarget); } }, "Open in safe mode (no add-ons)"),
            h("button", { onclick: async () => { await core.accounts.move(id, -1); toast("Moved up."); } }, "Move up")),
          h("div", { class: "buttons" },
            h("button", { class: "bad", onclick: async () => {
              if (!confirm("Remove " + a.label + " from this phone? Its saved password, its add-on settings and the game's own storage for it (its sign-in, FUSAM's picks) all go. Your account on the game itself isn't touched.")) return;
              try { await G.deleteAccount({ acct: id }); await core.accounts.remove(id); toast(a.label + " removed."); history.back(); } catch (x) { toast(why(x), true); }
            } }, "Remove this account"))) : null);
      return f;
    });
  }

  // ── Add-ons ─────────────────────────────────────────────────────
  let looked = null;
  function renderAddons() {
    const v = $("#view"); v.replaceChildren();
    const mine = core.addons.all();
    const accts = core.accounts.list();
    v.append(h("h2", null, "Your add-ons"));
    if (!mine.length) v.append(h("div", { class: "card dim" }, "None yet. Pick some from the list below, or put in your own."));
    for (const x of mine) {
      const users = accts.filter((a) => a.addons.includes(x.id)).map((a) => a.label);
      v.append(h("div", { class: "card" },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, x.name, x.version ? h("span", { class: "tag" }, "v" + x.version) : null),
            h("div", { class: "sub" }, (x.source === "catalog" ? "From the list" : x.source === "paste" ? "Pasted" : "From a link") + (x.kind === "script" ? " · loads fresh from its own site" : "") + " · " + (users.length ? "on " + users.join(", ") : "on no account yet")),
            x.gone ? h("div", { class: "note bad" }, x.gone) : null),
          h("button", { class: "small bad", onclick: async () => { if (!confirm("Remove " + x.name + "? It comes off every account.")) return; await core.addons.remove(x.id); toast(x.name + " removed."); render(); } }, "Remove"))));
    }
    if (mine.some((x) => x.kind === "userscript")) v.append(h("button", { class: "wide", onclick: (e) => busy(e.currentTarget, "Checking…", async () => {
      const r = await core.addons.checkUpdates();
      const got = r.filter((u) => u.installed), bad = r.filter((u) => u.error);
      toast(got.length ? "Updated: " + got.map((u) => u.name + " " + u.to).join(", ") : bad.length ? "Couldn't check: " + bad.map((u) => u.name + " (" + u.error + ")").join("; ") : "All up to date.", !got.length && bad.length);
      render();
    }) }, "Check for updates"));

    v.append(h("h2", null, "Your own"));
    const box = h("textarea", { placeholder: "Paste a link to a .js file, a bookmarklet (javascript:…), or the script's code itself", autocapitalize: "off", spellcheck: false });
    const file = h("input", { type: "file", accept: ".js,text/javascript,application/javascript", hidden: true, onchange: async () => {
      const fl = file.files && file.files[0]; if (!fl) return;
      if (fl.size > 5 * 1048576) { toast("That file is over 5 MB.", true); return; }
      try { looked = await core.addons.inspect({ code: await fl.text(), fileName: fl.name }); render(); } catch (e) { toast(why(e), true); }
      file.value = "";
    } });
    v.append(h("div", { class: "card" }, box,
      h("div", { class: "buttons" },
        h("button", { onclick: (e) => busy(e.currentTarget, "Looking…", async () => {
          const t = box.value.trim(); if (!t) { toast("Paste something first.", true); return; }
          try { looked = await core.addons.inspect(/^(https?:|javascript:)/i.test(t) && !/\n/.test(t) ? { text: t } : { code: t }); box.value = ""; render(); } catch (x) { toast(why(x), true); }
        }) }, "Look at it"),
        h("button", { onclick: () => file.click() }, "Choose a .js file")), file,
      h("small", null, "Nothing goes in or runs until you've seen what it is and said yes.")));
    if (looked) v.append(lookCard(looked));

    v.append(h("h2", null, "From the list"));
    let group = "";
    for (const c of core.addons.catalog()) {
      if (c.gone && !c.installed) continue;
      if (c.group && c.group !== group) { group = c.group; v.append(h("h2", { style: "margin-top:12px;text-transform:none;letter-spacing:0" }, group)); }
      v.append(h("div", { class: "card" },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, c.name, c.botOnly ? h("span", { class: "tag pink" }, "bot") : null),
            c.about ? h("details", null, h("summary", null, "What it is"), h("small", null, c.about)) : null),
          c.installed ? h("span", { class: "tag" }, "added") : h("button", { class: "small", onclick: (e) => busy(e.currentTarget, "Adding…", async () => {
            try { await core.addons.installKnown(c.id); toast(c.name + " added. Switch it on for an account in its Settings."); render(); } catch (x) { toast(why(x), true); }
          }) }, "Add"))));
    }
  }

  function lookCard(r) {
    const name = h("input", { type: "text", value: r.name, maxlength: 80 });
    return h("div", { class: "card", style: "border-color:var(--pink)" },
      h("div", { class: "title" }, "Before it goes in"),
      h("label", { class: "field" }, "Name"), name,
      h("div", { class: "sub", style: "margin-top:8px" },
        [r.version ? "Version " + r.version : "", r.author ? "by " + r.author : "", r.sizeKB + " KB", r.kind === "script" ? (r.module ? "a module" : "a plain script") + ", loaded fresh from its address each time" : r.updates ? "updates from its own address" : "kept as it is (no update address)"].filter(Boolean).join(" · ")),
      r.description ? h("p", { class: "dim" }, r.description) : null,
      r.url ? h("div", null, h("code", null, r.url)) : null,
      r.note ? h("div", { class: "note" }, r.note) : null,
      r.known ? h("div", { class: "note" }, "That's " + r.known.name + " from the app's own list, so it goes in the list's way" + (r.known.locked ? " (only its exact known file loads)." : ".")) : null,
      r.dup ? h("div", { class: "note warn" }, "Already in as " + r.dup.name + ".") : null,
      !r.forGame ? h("div", { class: "note warn" }, "Its header says it isn't meant for the game's page, so it won't load there.") : null,
      (r.flags || []).map((x) => h("div", { class: "note warn" }, x.text)),
      r.hosts && r.hosts.length ? h("details", null, h("summary", null, "Addresses its code names (" + (r.hosts.length + r.moreHosts) + ")"), h("ul", { class: "plain" }, r.hosts.map((x) => h("li", null, x)), r.moreHosts ? h("li", null, "and " + r.moreHosts + " more") : null)) : null,
      h("div", { class: "buttons" },
        h("button", { class: "main", onclick: (e) => busy(e.currentTarget, "Putting it in…", async () => {
          try { const a = await core.addons.confirm(r.token, { name: name.value }); looked = null; toast(a.name + " is in. Switch it on for an account in its Settings."); render(); } catch (x) { toast(why(x), true); }
        }) }, "Put it in"),
        h("button", { onclick: () => { looked = null; render(); } }, "Cancel")));
  }

  // ── Settings ────────────────────────────────────────────────────
  function renderSettings() {
    const s = core.settings.get();
    const v = $("#view"); v.replaceChildren();
    const set = (f) => core.settings.set(f).then(() => toast("Saved."), (e) => toast(why(e), true));
    const tog = (key, title, about) => { const e = sw(key, s[key], title, about); e.querySelector("input").onchange = (ev) => set({ [key]: ev.target.checked }); return e; };
    v.append(
      h("h2", null, "The game"),
      h("div", { class: "card" },
        h("label", { class: "field", style: "margin-top:0" }, "Site (for accounts that don't pick one)"),
        h("select", { onchange: (e) => set({ site: e.target.value }) },
          Object.keys(BCC.mods.hosts.SITES).map((k) => h("option", { value: k, selected: s.site === k }, k === "elementfx" ? "Main site (bondageprojects)" : k === "europe" ? "Europe site (bondage-europe)" : k))),
        h("div", { class: "row", style: "margin-top:12px" },
          h("div", { class: "grow" }, h("b", null, "Game version: " + (s.ver || "not checked yet")), h("div", { class: "sub" }, "Checked " + ago(s.verAt) + ". The app always opens the newest one the site has.")),
          h("button", { class: "small", onclick: (e) => busy(e.currentTarget, "Checking…", async () => { try { toast("The site has " + await core.gameVersion(core.settings.get().site, true) + "."); render(); } catch (x) { toast(why(x), true); } }) }, "Check now"))),
      h("h2", null, "The game's screen"),
      h("div", { class: "card" },
        tog("full", "Full screen", "Hides the phone's bars while you play (swipe from the edge to see them)."),
        tog("keepOn", "Keep the screen on", "While a game's in front."),
        tog("landscape", "Sideways", "The game is twice as wide as it's tall, so it stays sideways. Off: it turns with the phone."),
        phone.pip === false ? null : tog("pipAuto", "Small window when you leave the game", "Like a video: the game keeps playing in a little window over your other apps. In a room it shows just the room, no chat; with the farm's visor on, the visor. Back opens the game's menu, which has this too.")),
      h("h2", null, "In the background"),
      h("div", { class: "card" },
        isIos() ? null : (() => { const e = sw("wakeLock", phone.wakeLock, "Keep the phone awake for kept-connected games", "Stops the phone's deep sleep from dropping them. Uses more battery."); e.querySelector("input").onchange = (ev) => G.setPrefs({ wakeLock: ev.target.checked }).then(() => { phone.wakeLock = ev.target.checked; toast("Saved. It takes effect the next time a kept game opens."); }); return e; })(),
        h("label", { class: "field" }, "Speed of games kept running in the background"),
        h("select", { onchange: (e) => set({ bgFps: Number(e.target.value) }) }, [2, 5, 10, 20, 30].map((n) => h("option", { value: n, selected: s.bgFps === n }, n + " frames a second" + (n === 10 ? " (usual)" : "")))),
        h("div", { class: "buttons" },
          phone.notifications ? null : h("button", { onclick: async () => { const r = await G.askNotifications().catch(() => ({})); phone.notifications = !!r.granted; toast(r.granted ? "Notifications on." : "Notifications are off: you can allow them in the phone's settings for this app.", !r.granted); render(); } }, "Allow notifications"),
          h("button", { onclick: () => G.batterySettings().catch((e) => toast(why(e), true)) }, isIos() ? "The app's settings" : "Battery settings")),
        h("small", null, isIos() ? "An iPhone pauses apps a while after you leave them. Kept games stay connected for as long as iOS allows, and sign back in when you come back." : "If the phone still closes kept games, set this app's battery use to \"Unrestricted\" there.")),
      h("h2", null, "Privacy"),
      h("div", { class: "card" },
        h("small", null, "Everything stays on this phone: accounts, add-ons and their settings in the app's own folder, saved passwords encrypted by the phone's key store. Nothing is backed up to the cloud. The app only talks to the game's own site and to the addresses your add-ons load from; it never rehosts the game.")),
      h("h2", null, "About"),
      h("div", { class: "card" },
        h("div", null, h("b", null, "BC Client " + (phone.version || BCC.version)), onPhone ? null : h("span", { class: "tag pink" }, "preview in a browser")),
        h("ul", { class: "plain" },
          h("li", null, isIos() ? "iOS " + (phone.ios || "?") + ", " + (phone.device || "iPhone") : "Android " + (phone.android || "?") + ", " + (phone.webView || "WebView ?")),
          h("li", null, phone.multiProfile ? "Accounts kept apart: yes" : "Accounts kept apart: no (" + (isIos() ? "needs iOS 17" : "update Android System WebView") + ")"),
          h("li", null, phone.docStart ? "Add-ons load before the game: yes" : "Add-ons load before the game: no, a moment after (update Android System WebView)"),
          h("li", null, phone.pip ? "Small window (picture in picture): yes" : "Small window (picture in picture): not on this phone")),
        h("div", { class: "buttons" }, h("button", { class: "small", onclick: () => G.openUrl({ url: "https://github.com/Laynie667/bc-client" }).catch(() => {}) }, "The app's page"))));
  }

  // ── tabs ────────────────────────────────────────────────────────
  function render() {
    if (!$("#sheet").hidden) return;
    for (const b of D.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
    (tab === "addons" ? renderAddons : tab === "settings" ? renderSettings : renderGames)();
  }
  for (const b of D.querySelectorAll("#tabs button")) b.onclick = () => { tab = b.dataset.tab; looked = tab === "addons" ? looked : null; render(); W.scrollTo(0, 0); };

  let soon = 0;
  function gamesChanged() { if (tab !== "games" || soon) return; soon = setTimeout(() => { soon = 0; render(); }, 600); }

  async function start() {
    try { phone = await G.info(); } catch (e) { phone = {}; }
    await core.load();
    try { const r = await G.list(); for (const g of r.games || []) games.set(g.acct, g); } catch (e) { /* none open */ }
    G.addListener("game", (d) => { if (d.open) games.set(d.acct, d.info || {}); else games.delete(d.acct); gamesChanged(); });
    render();
  }
  start().catch((e) => { $("#view").replaceChildren(h("div", { class: "card note bad" }, "The app couldn't start: " + why(e))); });

  // ── in a plain browser: a pretend phone, to look at the screens ──────────────
  function previewPlugin() {
    const LS = W.localStorage, P = "bcc-preview:";
    const vault = new Set();
    const ok = (v) => Promise.resolve(v || {});
    return {
      info: () => ok({ preview: true, multiProfile: true, docStart: true, webMessage: true, pip: true, android: "-", webView: "a browser", version: "", notifications: false, wakeLock: false }),
      open: () => { toast("On a phone, this opens the game in its own window."); return ok({}); },
      close: () => ok(), list: () => ok({ games: [] }),
      vaultSet: (o) => { vault.add(o.acct); return ok(); },
      vaultHas: (o) => ok({ has: vault.has(o.acct) }),
      vaultClear: (o) => { vault.delete(o.acct); return ok(); },
      fileRead: (o) => ok(LS.getItem(P + o.path) == null ? { missing: true } : { text: LS.getItem(P + o.path) }),
      fileWrite: (o) => { LS.setItem(P + o.path, o.text); return ok(); },
      fileDelete: (o) => { LS.removeItem(P + o.path); return ok(); },
      fileList: () => ok({ names: [] }),
      deleteAccount: (o) => { vault.delete(o.acct); return ok({}); },
      setPrefs: () => ok(), askNotifications: () => ok({ granted: false }), batterySettings: () => ok(),
      openUrl: (o) => { W.open(o.url, "_blank", "noopener"); return ok(); },
      addListener: () => ({ remove() {} }),
    };
  }
})();
