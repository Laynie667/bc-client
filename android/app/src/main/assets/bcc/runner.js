// The add-ons, put into the game's page at the time each one asks for (the desktop's preload.js does the same):
// "document-start" at once, "document-end" when the page's HTML is in, "document-idle" just after that.
// GameActivity puts this last, inside (function(){ var ENTRIES = [{ id, name, runAt, code, fusamId }]; <this file> })();
// Each add-on runs on its own, so one with a mistake in it can't stop the others (or the helper).
"use strict";
if (window.__bccRan) return;
Object.defineProperty(window, "__bccRan", { value: true });

// FUSAM's "this device" picks, from this account's own storage: when FUSAM is on, what it loads is FUSAM's to load,
// so the app's own copy stays off (on the desktop the preload reads the same thing)
var picks = {};
try {
  var s = JSON.parse(window.localStorage.getItem("fusam.settings") || "{}") || {};
  var d = s && typeof s.enabledDistributions === "object" && s.enabledDistributions ? s.enabledDistributions : s;
  if (d && typeof d === "object") Object.keys(d).forEach(function (k) { picks[k] = true; });
} catch (e) { picks = {}; }
var fusamOn = ENTRIES.some(function (a) { return a.id === "fusam"; });

function run(a) {
  if (fusamOn && a.fusamId && picks[a.fusamId]) return;
  try { (0, eval)(a.code); }
  catch (e) {
    try { window.__bccAgent.addonError(a.id, a.name, e); } catch (x) { /* fine */ }
    console.error("[BC Client] the add-on " + a.name + " stopped with an error:", e);
  }
}
var by = { start: [], end: [], idle: [] };
ENTRIES.forEach(function (a) {
  var w = /start/.test(a.runAt) ? "start" : /end|body/.test(a.runAt) ? "end" : "idle";
  by[w].push(a);
});
by.start.forEach(run);
function later() {
  by.end.forEach(run);
  setTimeout(function () { by.idle.forEach(run); }, 0);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", later, { once: true });
else later();
