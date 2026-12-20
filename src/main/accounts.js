// Your accounts. Each one opens in its own tab (or its own window) with its own storage, so several can be signed in at
// once.
// A password is only ever kept if you type it in yourself and tick "remember". It's encrypted by the system for your user
// (Electron's safeStorage: Windows, the Mac's keychain, or a Linux desktop's keyring), it never leaves this computer, and
// it's only handed to the game's own sign-in. A Linux desktop with no keyring would get a fixed key that protects nothing
// ("basic_text"), so there none is kept at all.
"use strict";
const path = require("node:path");
const crypto = require("node:crypto");
const PF = require("./platform");
const { readJson, writeJson } = require("./store");

function createAccounts(dir, safeStorage) {
  const file = path.join(dir, "accounts.json");
  let list = readJson(file, []);
  if (!Array.isArray(list)) list = [];
  const save = () => writeJson(file, list, 50);
  // (asked once at the start: Windows' answer doesn't change while the client runs)
  let canEncrypt = false, noKeyring = false;
  const ready = Promise.resolve().then(() => safeStorage.isAsyncEncryptionAvailable ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable())
    .then((v) => { noKeyring = PF.isLinux && PF.weakLinuxStore(PF.linuxStore(safeStorage)); canEncrypt = !!v && !noKeyring; }, () => { canEncrypt = false; });

  const clean = (a) => ({
    id: a.id,
    label: a.label || "",
    site: a.site || "elementfx",
    loginName: a.loginName || "",
    hasPassword: !!a.secret,
    autoRelog: !!a.autoRelog,
    autoLogin: !!a.autoLogin,
    rejoin: a.rejoin !== false,
    fullSpeed: a.fullSpeed !== false,
    popped: a.popped === true,
    addons: Array.isArray(a.addons) ? a.addons.slice() : [],
    fusamAccount: Array.isArray(a.fusamAccount) ? a.fusamAccount.slice() : [],
    member: a.member || 0,
    name: a.name || "",
    lastRoom: a.lastRoom || "",
  });

  function get(id) { return list.find((a) => a.id === id) || null; }

  return {
    all: () => list.map(clean),
    get: (id) => { const a = get(id); return a ? clean(a) : null; },
    raw: get,
    ready,
    canEncrypt: () => canEncrypt,
    noKeyring: () => noKeyring,

    add(fields) {
      const a = { id: crypto.randomBytes(6).toString("hex"), label: String(fields.label || "New account").slice(0, 60), site: fields.site || "elementfx",
        loginName: "", secret: "", autoRelog: false, autoLogin: false, rejoin: true, fullSpeed: true, addons: [], created: Date.now() };
      list.push(a); save();
      return clean(a);
    },

    update(id, fields) {
      const a = get(id); if (!a) return null;
      for (const k of ["label", "site", "loginName"]) if (typeof fields[k] === "string") a[k] = fields[k].slice(0, 80);
      for (const k of ["autoRelog", "autoLogin", "rejoin", "fullSpeed", "popped"]) if (typeof fields[k] === "boolean") a[k] = fields[k];
      if (Array.isArray(fields.addons)) a.addons = fields.addons.filter((x) => typeof x === "string");
      if (!a.secret) { a.autoRelog = false; a.autoLogin = false; }   // (nothing to sign in with)
      save();
      return clean(a);
    },

    // what the game told us about who's signed in on it
    learn(id, { member, name, room } = {}) {
      const a = get(id); if (!a) return;
      let changed = false;
      if (member && a.member !== member) { a.member = member; changed = true; }
      if (name && a.name !== name) { a.name = name; changed = true; }
      if (room && a.lastRoom !== room) { a.lastRoom = room; a.lastRoomAt = Date.now(); changed = true; }
      if (changed) save();
    },
    // the add-ons this account switched on in FUSAM itself (FUSAM keeps those on the game's server)
    setFusam(id, list) { const a = get(id); if (!a || !Array.isArray(list)) return; a.fusamAccount = list.slice(0, 200); save(); },

    async setPassword(id, password) {
      await ready;
      const a = get(id); if (!a) return { ok: false, why: "no such account" };
      if (!password) { a.secret = ""; a.autoRelog = false; a.autoLogin = false; save(); return { ok: true }; }
      if (!canEncrypt) return { ok: false, why: (noKeyring ? "This desktop has no keyring (GNOME Keyring or KWallet) to lock it with" : PF.isMac ? "The keychain won't lock it for this user right now" : "Windows can't encrypt it for this user") + ", so it isn't kept. (Auto relog needs it kept.)" };
      a.secret = (await safeStorage.encryptStringAsync(String(password))).toString("base64");
      save();
      return { ok: true };
    },

    // only for the game's own sign-in, in that account's own window
    async secretFor(id) {
      const a = get(id); if (!a || !a.secret || !a.loginName) return null;
      try {
        const r = await safeStorage.decryptStringAsync(Buffer.from(a.secret, "base64"));
        // Windows may ask for it to be encrypted afresh (a new key): done quietly
        if (r.shouldReEncrypt) { a.secret = (await safeStorage.encryptStringAsync(r.result)).toString("base64"); save(); }
        return { name: a.loginName, pw: r.result };
      } catch (e) { return null; }
    },

    bounds(id, b) { const a = get(id); if (!a) return null; if (b) { a.bounds = b; save(); } return a.bounds || null; },

    remove(id) { const n = list.length; list = list.filter((a) => a.id !== id); if (list.length !== n) save(); return list.length !== n; },

    move(id, dir) {
      const i = list.findIndex((a) => a.id === id), j = i + (dir < 0 ? -1 : 1);
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]]; save();
    },
  };
}

module.exports = { createAccounts };
