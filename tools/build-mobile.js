// npm run mobile:build: puts the phone app's web parts together (then `npx cap sync android` copies them into the
// Android project, and Gradle builds the app).
//   mobile/src/*                 the home screen, copied to mobile/www/
//   src/main/userscript.js, addsource.js, hosts.js, clashes.js   the desktop's own code, wrapped for a web page (mobile/www/shared.js)
//   src/catalog.json             the add-on list (in shared.js too)
//   src/game/agent.js            the helper, the same file the desktop puts in its game pages -> android/.../assets/bcc/
//   (iPhone) agent.js, and Android's shim.js and runner.js (the same page side) -> ios/App/App/bcc/, then `npx cap sync ios`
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

  fs.mkdirSync(assets, { recursive: true });
  fs.copyFileSync(path.join(root, "src", "game", "agent.js"), path.join(assets, "agent.js"));
  // the iPhone app's game pages get the very same three (one page side for both phones)
  if (fs.existsSync(path.join(root, "ios", "App", "App"))) {
    fs.mkdirSync(iosAssets, { recursive: true });
    for (const f of ["shim.js", "runner.js", "agent.js"]) fs.copyFileSync(path.join(assets, f), path.join(iosAssets, f));
  }
  return { www, files: fs.readdirSync(www) };
}

module.exports = { build };
if (require.main === module) {
  const r = build();
  console.log("mobile/www: " + r.files.join(", ") + "\nandroid assets/bcc/agent.js: copied" + (fs.existsSync(iosAssets) ? "\nios App/bcc: shim.js, runner.js, agent.js" : ""));
}
