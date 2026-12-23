// npm run mobile:preview: the phone app's home screen in a normal browser, to look at it (a pretend phone: nothing
// opens, passwords aren't kept). http://localhost:4790 ; a port can be given: node tools/serve-mobile.js 4791
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const www = path.join(__dirname, "..", "mobile", "www");
const port = Number(process.argv[2]) || 4790;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const f = path.join(www, p === "/" ? "index.html" : p);
  if (!f.startsWith(www + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
}).listen(port, "127.0.0.1", () => console.log("the phone app's home screen: http://localhost:" + port));
