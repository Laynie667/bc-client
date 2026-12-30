// (v0.18) The player's own keys for an online translator (DeepL, Microsoft), for better translations than Google's free
// route, or a steadier one. Kept apart from the settings (which the client's pages see), locked with the computer's own
// safe storage the way account passwords are, never shown again in full (only the last four letters, to tell which),
// and only ever sent to the service it's for (src/translate/online.js).
"use strict";
const path = require("node:path");
const { readJson, writeJson } = require("./store");

const KINDS = {
  // DeepL's API keys: a UUID, ":fx" at the end for the free plan
  deepl: { ok: (k) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:fx)?$/i.test(k), name: "DeepL" },
  // Microsoft's (Azure AI Translator) keys: 32 hex letters, or the newer 84-letter ones
  microsoft: { ok: (k) => /^[A-Za-z0-9]{32,100}$/.test(k), name: "Microsoft" },
};

function createTrKeys(dir, safeStorage) {
  const file = path.join(dir, "trkeys.json");
  const data = (() => { const d = readJson(file); return d && typeof d === "object" ? d : {}; })();
  const plain = new Map();   // kind -> { key, region } once unlocked (this run only)
  const save = () => writeJson(file, data, 50);
  const canLock = () => { try { return !!safeStorage && safeStorage.isEncryptionAvailable(); } catch (e) { return false; } };

  async function set(kind, key, region) {
    const K = KINDS[kind]; if (!K) return { ok: false, why: "no such translator" };
    key = String(key || "").trim(); region = String(region || "").trim().toLowerCase();
    if (!key) { delete data[kind]; plain.delete(kind); save(); return { ok: true, info: info() }; }
    if (!K.ok(key)) return { ok: false, why: "that doesn't look like a " + K.name + " key" };
    if (region && !/^[a-z0-9]{2,30}$/.test(region)) return { ok: false, why: "that doesn't look like an Azure region (like westeurope or eastus)" };
    if (!canLock()) return { ok: false, why: "this computer can't lock it away (no keyring), so it isn't kept" };
    const secret = (await safeStorage.encryptStringAsync(key)).toString("base64");
    data[kind] = { secret, tail: key.slice(-4), ...(kind === "deepl" ? { free: /:fx$/i.test(key) } : {}), ...(kind === "microsoft" ? { region } : {}), at: Date.now() };
    plain.set(kind, { key, region });
    save();
    return { ok: true, info: info() };
  }
  // for the translator only: the key itself
  async function get(kind) {
    if (plain.has(kind)) return plain.get(kind);
    const d = data[kind]; if (!d || !d.secret) return null;
    try {
      const key = await safeStorage.decryptStringAsync(Buffer.from(d.secret, "base64"));
      const v = { key: String(key), region: d.region || "" };
      plain.set(kind, v);
      return v;
    } catch (e) { return null; }
  }
  // what the settings may show: which are set, and their last four letters
  function info() {
    const out = {};
    for (const k of Object.keys(KINDS)) if (data[k] && data[k].secret) out[k] = { tail: data[k].tail, at: data[k].at, ...(k === "deepl" ? { free: !!data[k].free } : { region: data[k].region || "" }) };
    return out;
  }
  return { set, get, info, canLock };
}

module.exports = { createTrKeys, KINDS };
