// Small JSON files in the client's own folder (userData), written safely: to a temporary file first, then swapped
// in, so a crash mid-write never leaves half a file. Writes are gathered up for a moment so a busy add-on saving many
// times a second costs one disk write.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const pending = new Map();   // file -> { value, timer }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return fallback; }
}

function writeJsonNow(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, file);
}

// onError: told when the write fails (an add-on's storage that never reaches the disk is lost at the next start)
function writeJson(file, value, delayMs = 400, onError) {
  const p = pending.get(file);
  if (p) { p.value = value; if (onError) p.onError = onError; return; }
  const entry = { value, timer: null, onError };
  entry.timer = setTimeout(() => {
    pending.delete(file);
    try { writeJsonNow(file, entry.value); }
    catch (e) { console.error("[store] write failed", file, e); try { if (entry.onError) entry.onError(e); } catch (e2) { /* fine */ } }
  }, delayMs);
  pending.set(file, entry);
}

// everything waiting goes to disk now (on quit)
function flushAll() {
  for (const [file, p] of pending) { clearTimeout(p.timer); try { writeJsonNow(file, p.value); } catch (e) { console.error("[store] flush failed", file, e); } }
  pending.clear();
}

module.exports = { readJson, writeJson, writeJsonNow, flushAll };
