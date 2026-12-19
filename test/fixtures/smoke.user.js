// ==UserScript==
// @name         BC Client smoke test
// @namespace    bc-client-test
// @version      1.0.0
// @description  Tries every GM_ function the client gives a userscript, and leaves the results on window.__smoke.
// @match        *://*.bondageprojects.elementfx.com/*
// @match        *://*.bondage-europe.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @run-at       document-end
// ==/UserScript==
(function () {
  "use strict";
  const r = window.__smoke = { ran: true, gameLoadedYet: typeof window.GameVersion !== "undefined" };
  r.runsBefore = GM_getValue("runs", 0);
  GM_setValue("runs", r.runsBefore + 1);
  GM_setValue("obj", { a: [1, 2, 3], b: "farm" });
  const back = GM_getValue("obj", null);
  r.objRoundTrip = !!back && back.b === "farm" && back.a.length === 3;
  GM_setValue("gone", 1); GM_deleteValue("gone");
  r.deleted = GM_getValue("gone", "none") === "none";
  r.list = GM_listValues().sort();
  // someone else's storage: another add-on's id with a made-up key must get nothing
  r.othersBlocked = window.__bcc.gmGet("farmhand-companion", "guess", "runs") === undefined;
  // and this add-on's own storage, asked for from outside it (without its key)
  r.ownWithoutKey = window.__bcc.gmGet("bc-client-smoke-test", "guess", "runs") === undefined;
  r.menuId = GM_registerMenuCommand("Say hello", () => { window.__smoke.menuClicked = (window.__smoke.menuClicked || 0) + 1; });
  r.info = GM_info.scriptHandler;
  GM_xmlhttpRequest({
    method: "GET", url: location.origin + location.pathname + "index.html",
    onload: (res) => { r.xhrStatus = res.status; r.xhrHasGame = /BondageClub|Bondage Club/i.test(res.responseText || ""); },
    onerror: (e) => { r.xhrError = String(e && e.error || "error"); },
  });
})();
