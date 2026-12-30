// npm run mobile:build: puts the phone app's web parts together (then `npx cap sync android` copies them into the
// Android project, and Gradle builds the app).
//   mobile/src/*                 the home screen, copied to mobile/www/
//   src/main/userscript.js, addsource.js, hosts.js, clashes.js   the desktop's own code, wrapped for a web page (mobile/www/shared.js)
//   src/catalog.json             the add-on list (in shared.js too)
//   src/game/agent.js            the helper, the same file the desktop puts in its game pages -> android/.../assets/bcc/
//   (iPhone) agent.js, and Android's shim.js and runner.js (the same page side) -> ios/App/App/bcc/, then `npx cap sync ios`
//   src/launcher/i18n.js         (v0.18) the app's own words in the game's languages, and every list in
//                                src/launcher/i18n/ put together in one script (mobile/www/i18n-words.js)
// Everything it writes is made from other files, so it's left out of git (.gitignore).
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const src = path.join(root, "mobile", "src");
const www = path.join(root, "mobile", "www");
const assets = path.join(root, "android", "app", "src", "main", "assets", "bcc");
const iosAssets = path.join(root, "ios", "App", "App", "bcc");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function wrapModule(name, file, shims) {
  const code = fs.readFileSync(path.join(root, file), "utf8");
  return `// ${file}, as the desktop has it
BCC.mods[${JSON.stringify(name)}] = (function () {
  var module = { exports: {} }, exports = module.exports;
  ${shims || ""}
  ${code}
  return module.exports;
})();
`;
}

// (v0.14) the desktop's own files the phone's chat runs, each as a module, with require() finding the others and
// nodeshim.js's stand-ins for Node's own
const CHAT_MODULES = ["src/main/chat.js", "src/main/servers.js", "src/main/hub.js", "src/main/door.js", "src/main/upnp.js", "src/net/seal.js", "src/launcher/media.js", "src/launcher/i18n.js"];
function chatNode() {
  const defs = CHAT_MODULES.map((f) => `defs[${JSON.stringify(f)}] = function (module, exports, require, Buffer) {\n${fs.readFileSync(path.join(root, f), "utf8")}\n};`).join("\n");
  return `// Made by tools/build-mobile.js: don't edit (edit the files it names). The desktop's chat and server code, for the
// phone's chat page (see mobile/src/nodeshim.js).
"use strict";
(function (root) {
  var S = root.BCCShim, defs = {}, cache = {};
  function resolve(from, n) {
    var parts = from.split("/").slice(0, -1);
    n.split("/").forEach(function (x) { if (x === "..") parts.pop(); else if (x !== ".") parts.push(x); });
    var p = parts.join("/");
    return /\\.js$/.test(p) ? p : p + ".js";
  }
  function req(from) {
    return function (n) {
      if (S.mods[n]) return S.mods[n];
      var p = resolve(from, n);
      if (!defs[p]) throw new Error("no " + n);
      if (!cache[p]) { var m = { exports: {} }; cache[p] = m; defs[p].call(root, m, m.exports, req(p), S.Buffer); }
      return cache[p].exports;
    };
  }
${defs}
  root.BCCNode = { require: req("src/main/index.js") };
})(typeof self !== "undefined" ? self : globalThis);
`;
}

// (v0.18) the lists of the app's own words (src/launcher/i18n/<code>.js, whichever are there yet), in one script both
// phone pages load after i18n.js: a list that isn't there is simply not in it, and one that won't even read is left
// out (said here) rather than stopping the page. Each runs as tools/words.js reads it (not strict, `window` there).
function i18nWords() {
  const dir = path.join(root, "src", "launcher", "i18n");
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).sort() : [];
  const parts = [], used = [];
  for (const f of names) {
    const code = fs.readFileSync(path.join(dir, f), "utf8");
    try { new Function("window", code); } catch (e) { console.warn("src/launcher/i18n/" + f + ": " + e.message + " (left out of the phone app)"); continue; }
    used.push(f);
    parts.push(`// src/launcher/i18n/${f}
try { (function () {
${code}
})(); } catch (e) { console.warn("[BC Client] i18n/${f}: " + (e && e.message)); }`);
  }
  return `// Made by tools/build-mobile.js: don't edit (edit the files it names). The lists of the app's own words, for
// i18n.js (${used.length ? used.join(", ") : "none yet: the app's words stay English"}).
window.BccWords = window.BccWords || {};
${parts.join("\n")}
`;
}

function build() {
  fs.rmSync(www, { recursive: true, force: true });
  fs.mkdirSync(www, { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(www, f));

  const catalog = JSON.parse(fs.readFileSync(path.join(root, "src", "catalog.json"), "utf8"));
  const shared = `// Made by tools/build-mobile.js: don't edit (edit the files it names).
"use strict";
var BCC = window.BCC = window.BCC || {};
BCC.mods = {};
BCC.version = ${JSON.stringify(pkg.version)};
BCC.catalog = ${JSON.stringify(catalog)};
${wrapModule("userscript", "src/main/userscript.js",
    // (is this code a module? Compiled to find out, never run: a Function does that in a page, as node:vm does on the desktop)
    `var require = function (n) { if (n === "node:vm") return { Script: function (code) { new Function(code); } }; throw new Error("no " + n); };`)}
${wrapModule("addsource", "src/main/addsource.js",
    `var Buffer = { byteLength: function (s) { return new TextEncoder().encode(String(s)).length; } };`)}
${wrapModule("hosts", "src/main/hosts.js")}
${wrapModule("clashes", "src/main/clashes.js")}
`;
  fs.writeFileSync(path.join(www, "shared.js"), shared);
  // (v0.14) the phone's chat page (mobile/src/chat.html): the desktop's chat panel, and its chat and server code, run
  // in the page with nodeshim.js standing in for Node
  for (const f of ["common.js", "chatcore.js", "media.js", "players.js", "chatsrv.js", "chattr.js", "chatui.js", "launcher.css"]) fs.copyFileSync(path.join(root, "src", "launcher", f), path.join(www, f));
  // (v0.18) the app's own words, for both pages: i18n.js and its lists
  fs.copyFileSync(path.join(root, "src", "launcher", "i18n.js"), path.join(www, "i18n.js"));
  fs.writeFileSync(path.join(www, "i18n-words.js"), i18nWords());
  // (v0.17) translating online: the language names, the spotter (Firefox's fastText: its script, engine and model,
  // about 2 MB) and the online translator; the on-computer translator itself stays on computers
  for (const f of ["detect.js", "langs.js", "online.js"]) fs.copyFileSync(path.join(root, "src", "translate", f), path.join(www, f));
  for (const f of ["fasttext_wasm.js", "fasttext_wasm.wasm", "lid.176.ftz"]) fs.copyFileSync(path.join(root, "src", "translate", "fasttext", f), path.join(www, f));
  fs.copyFileSync(path.join(root, "src", "net", "net.js"), path.join(www, "net.js"));
  fs.writeFileSync(path.join(www, "chatnode.js"), chatNode());

  fs.mkdirSync(assets, { recursive: true });
  fs.copyFileSync(path.join(root, "src", "game", "agent.js"), path.join(assets, "agent.js"));
  // the iPhone app's game pages get the very same three (one page side for both phones)
  if (fs.existsSync(path.join(root, "ios", "App", "App"))) {
    fs.mkdirSync(iosAssets, { recursive: true });
    for (const f of ["shim.js", "runner.js", "agent.js"]) fs.copyFileSync(path.join(assets, f), path.join(iosAssets, f));
  }
  return { www, files: fs.readdirSync(www) };
}

module.exports = { build, chatNode, i18nWords };
if (require.main === module) {
  const r = build();
  console.log("mobile/www: " + r.files.join(", ") + "\nandroid assets/bcc/agent.js: copied" + (fs.existsSync(iosAssets) ? "\nios App/bcc: shim.js, runner.js, agent.js" : ""));
}
