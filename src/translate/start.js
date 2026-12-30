// (v0.15) The translator's own worker thread: starts the Bergamot translator's worker (engine/translator-worker.js,
// unchanged from @browsermt/bergamot-translator 0.4.9) with what it expects from a web page's worker, made here: its
// messages, importScripts and fetch for its own files. (The package's own way of doing this builds file addresses
// the Linux way, which doesn't work on Windows: this one uses Node's own.) It never reaches the network: the
// language files are read by src/main/translate.js and handed over as bytes.
"use strict";
const { parentPort } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL, fileURLToPath } = require("node:url");

const dir = path.join(__dirname, "engine");
const run = (file) => vm.runInThisContext(fs.readFileSync(path.join(dir, file), "utf8"), { filename: path.join(dir, file) });

globalThis.self = {
  addEventListener(name, fn) { if (name === "message") parentPort.on("message", (data) => fn({ data })); },
  postMessage(m) { parentPort.postMessage(m); },
  importScripts(...files) { for (const f of files) run(path.basename(f)); },
  async fetch(u) {
    const url = u instanceof URL ? u : new URL(String(u));
    if (url.protocol !== "file:") throw new Error("the translator doesn't go online");
    const p = fileURLToPath(url);
    if (path.dirname(p) !== dir) throw new Error("only the translator's own files");
    return new Response(new Blob([fs.readFileSync(p)]), { status: 200, headers: { "Content-Type": "application/wasm" } });
  },
  location: pathToFileURL(path.join(dir, "translator-worker.js")),
};
run("translator-worker.js");
