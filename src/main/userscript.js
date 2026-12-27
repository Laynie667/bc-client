// Userscripts (the Tampermonkey kind most BC add-ons come as): reading the header, checking it's meant for the game's
// page, and wrapping it with the GM_ functions it expects, so it runs in the client with no Tampermonkey at all.
"use strict";

function parseHeader(code) {
  const text = String(code || "");
  const m = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/.exec(text);
  if (!m) return null;
  const meta = { name: "", namespace: "", version: "", description: "", author: "", match: [], include: [], exclude: [], require: [], connect: [], grant: [], runAt: "document-idle", noframes: false, downloadURL: "", updateURL: "" };
  for (const line of m[1].split(/\r?\n/)) {
    const l = /^\s*\/\/\s*@([\w:-]+)(?:\s+(.*?))?\s*$/.exec(line);
    if (!l) continue;
    const key = l[1], val = l[2] || "";
    switch (key) {
      case "name": if (!meta.name) meta.name = val; break;
      case "namespace": meta.namespace = val; break;
      case "version": meta.version = val; break;
      case "description": if (!meta.description) meta.description = val; break;
      case "author": meta.author = val; break;
      case "match": meta.match.push(val); break;
      case "include": meta.include.push(val); break;
      case "exclude": case "exclude-match": meta.exclude.push(val); break;
      case "require": meta.require.push(val); break;
      case "connect": meta.connect.push(val); break;
      case "grant": meta.grant.push(val); break;
      case "run-at": meta.runAt = val; break;
      case "noframes": meta.noframes = true; break;
      case "downloadURL": meta.downloadURL = val; break;
      case "updateURL": meta.updateURL = val; break;
    }
  }
  return meta;
}

const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

// a @match pattern (scheme://host/path, Chrome's rules) as a test
function matchPattern(pattern) {
  if (pattern === "<all_urls>") return () => true;
  const m = /^(\*|https?|file|ftp):\/\/(\*|\*\.[^/*]+|[^/*]+)?(\/.*)$/.exec(pattern);
  if (!m) return () => false;
  const [, scheme, host = "", path] = m;
  const schemeRe = scheme === "*" ? "https?" : esc(scheme);
  let hostRe;
  if (host === "*" || host === "") hostRe = "[^/]*";
  else if (host.startsWith("*.")) hostRe = "(?:[^/]*\\.)?" + esc(host.slice(2));
  else hostRe = esc(host);
  const pathRe = path.split("*").map(esc).join(".*");
  const re = new RegExp("^" + schemeRe + ":\\/\\/" + hostRe + "(?::\\d+)?" + pathRe + "$", "i");
  return (url) => re.test(url);
}

// an @include / @exclude (a glob, or /a regular expression/)
function globPattern(pattern) {
  const r = /^\/(.*)\/([a-z]*)$/.exec(pattern);
  if (r) { try { const re = new RegExp(r[1], r[2]); return (url) => re.test(url); } catch (e) { return () => false; } }
  const re = new RegExp("^" + pattern.split("*").map(esc).join(".*") + "$", "i");
  return (url) => re.test(url);
}

function appliesTo(meta, url) {
  if (!meta) return true;
  if (meta.exclude.some((p) => globPattern(p)(url) || matchPattern(p)(url))) return false;
  if (!meta.match.length && !meta.include.length) return true;
  return meta.match.some((p) => matchPattern(p)(url)) || meta.include.some((p) => globPattern(p)(url));
}

// The script, wrapped: its own GM_ storage (each account and each script its own), menu commands in the client's
// Add-ons menu, web requests through the client, and an error that stays inside it instead of stopping the others.
// token: this add-on's private key for its storage and web requests (a fresh one every time the page loads).
function wrap(addon, code, clientVersion, token) {
  const s = JSON.stringify({ id: addon.id, name: addon.name, version: addon.version || "", namespace: addon.namespace || "", description: addon.description || "" });
  return `(function(){
const __s = ${s}, __t = ${JSON.stringify(String(token || ""))};
const __b = window.__bcc, __a = window.__bccAgent;
const unsafeWindow = window;
const GM_info = { script: __s, scriptHandler: "BC Client", version: ${JSON.stringify(clientVersion)} };
function GM_getValue(k, d) { const j = __b.gmGet(__s.id, __t, String(k)); if (j === undefined) return d; try { return JSON.parse(j); } catch (e) { return d; } }
function GM_setValue(k, v) { __b.gmSet(__s.id, __t, String(k), v === undefined ? undefined : JSON.stringify(v)); }
function GM_deleteValue(k) { __b.gmSet(__s.id, __t, String(k), undefined); }
function GM_listValues() { return __b.gmList(__s.id, __t); }
function GM_addStyle(css) { const e = document.createElement("style"); e.textContent = String(css); (document.head || document.documentElement).appendChild(e); return e; }
function GM_registerMenuCommand(caption, fn) { return __a.menuAdd(__s.id, __s.name, String(caption), fn); }
function GM_unregisterMenuCommand(id) { __a.menuRemove(id); }
function GM_xmlhttpRequest(o) { return __a.xhr(__s.id, __t, o || {}); }
function GM_setClipboard(t) { try { navigator.clipboard.writeText(String(t)); } catch (e) { /* not allowed */ } }
function GM_notification(d, title) { const o = typeof d === "object" && d ? d : { text: String(d), title: title }; try { new Notification(o.title || __s.name, { body: o.text || "" }); } catch (e) { /* no notifications */ } }
function GM_openInTab(url) { window.open(String(url), "_blank"); }
function GM_getResourceText() { return null; }
function GM_getResourceURL() { return null; }
const GM = { info: GM_info, getValue: async (k, d) => GM_getValue(k, d), setValue: async (k, v) => GM_setValue(k, v), deleteValue: async (k) => GM_deleteValue(k),
  listValues: async () => GM_listValues(), addStyle: GM_addStyle, registerMenuCommand: GM_registerMenuCommand, xmlHttpRequest: GM_xmlhttpRequest,
  setClipboard: GM_setClipboard, notification: GM_notification, openInTab: GM_openInTab };
try {
${code}
} catch (e) { try { __a.addonError(__s.id, __s.name, e); } catch (e2) { /* fine */ } console.error("[BC Client] the add-on " + __s.name + " stopped with an error:", e); }
})();
//# sourceURL=bc-client/addons/${encodeURIComponent(addon.id)}.user.js
`;
}

// a plain script (most add-ons' real code): put in the page the way their own loaders do, as a <script> tag; a module
// (FUSAM, MoonCEBC: code with import/export in it) as a module script, the same as their loaders' import() does
function scriptTag(addon, url) {
  return `(function(){ try { const s = document.createElement("script");${addon.module ? ` s.type = "module";` : ""} s.src = ${JSON.stringify(url)}; s.crossOrigin = "anonymous";${addon.integrity ? ` s.integrity = ${JSON.stringify(addon.integrity)};` : ""}
  s.dataset.bccAddon = ${JSON.stringify(addon.id)};
  s.onerror = () => { try { window.__bccAgent.addonError(${JSON.stringify(addon.id)}, ${JSON.stringify(addon.name)}, new Error("couldn't load " + s.src)); } catch (e) { /* fine */ } };
  (document.head || document.documentElement).appendChild(s); } catch (e) { console.error("[BC Client] couldn't add ${addon.name.replace(/[^\w &-]/g, "")}", e); } })();`;
}

// is this code a module (import/export at the top level)? Only compiled to find out, never run.
function isModule(code) {
  const vm = require("node:vm"), text = String(code || "");
  try { new vm.Script(text); return false; }
  catch (e) {
    if (/import statement outside a module|Unexpected token 'export'|import\.meta/.test(String(e && e.message))) return true;
    // (Dec 26) await at the top level only works in a module (WCE does it): code that won't compile as a script but
    // does as the inside of an async function is that
    try { new vm.Script("(async () => {\n" + text + "\n})"); return true; } catch (e2) { return false; }
  }
}

module.exports = { parseHeader, matchPattern, globPattern, appliesTo, wrap, scriptTag, isModule };
