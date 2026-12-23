// Where a new add-on comes from, and a look at it before it goes in (v0.4). Laynie, Dec 23: "is there a way we could
// add a method to add scripts from file, and from links?" (there was; these are the five gaps she said yes to):
//   1. a bookmarklet (javascript:…) pasted as the link: the script's address is read out of it
//   2. a GitHub or GitLab page for the file: switched to the raw file
//   3. a .js file or a link dropped on the window (launcher.js; the file's path comes from preload.js)
//   4. a look first: name, version, author, where it comes from, what addresses its code names, anything worth knowing
//   5. code pasted as text: kept as it is
// Nothing here fetches or runs anything: these only read text.
"use strict";

// 2. a page about the file, not the file: GitHub (blob/raw), GitLab and gitgud (-/blob/), a gist's own page can't be
// told apart from its files, so it's left be (its Raw button's address works)
function rawUrl(u) {
  let m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/i.exec(u);
  if (m) return { url: "https://raw.githubusercontent.com/" + m[1] + "/" + m[2] + "/" + m[3].replace(/[?#].*$/, ""), note: "That was GitHub's page for the file, so its raw file is used." };
  m = /^(https:\/\/(?:gitlab\.com|gitgud\.io|[a-z0-9.-]*gitlab[a-z0-9.-]*)\/.+?)\/-\/blob\/(.+)$/i.exec(u);
  if (m) return { url: m[1] + "/-/raw/" + m[2].replace(/[?#].*$/, ""), note: "That was GitLab's page for the file, so its raw file is used." };
  return { url: u, note: "" };
}

// 1. a bookmarklet: the script it puts in the page. Most are `s.src = "https://…/x.js"` or `fetch("https://…").then(eval)`,
// sometimes with "?_=" + Date.now() after it (the stamp's dropped: the client adds its own where it's wanted).
function fromBookmarklet(text) {
  let s = String(text || "").trim().replace(/^javascript:/i, "");
  try { s = decodeURIComponent(s); } catch (e) { /* already plain */ }
  const found = [];
  const re = /["'`](https:\/\/[^"'`\s]+?)["'`]/g;
  let m;
  while ((m = re.exec(s))) found.push(m[1]);
  const clean = (u) => u.replace(/[?&][\w-]*=$/, "");
  const scripts = found.map(clean).filter((u) => /\.m?js(\?|$)/i.test(u));
  const url = scripts[0] || (found.length === 1 ? clean(found[0]) : "");
  if (!url) return { error: "That bookmarklet doesn't name a script's https:// address the client can read." };
  return { url, module: /type\s*=\s*["']module["']|\bimport\s*\(/.test(s), note: "Read from a bookmarklet: it loads " + url + (scripts.length > 1 ? " (it names " + scripts.length + " scripts; this is the first)" : "") + "." };
}

// what somebody pasted in the link box: { url, note, module } | { code } | { error }
function readInput(text) {
  const t = String(text || "").trim();
  if (!t) return { error: "Paste a link first." };
  if (/^javascript:/i.test(t)) { const b = fromBookmarklet(t); if (b.error) return b; const r = rawUrl(b.url); return { url: r.url, module: b.module, note: b.note + (r.note ? " " + r.note : "") }; }
  if (/^https:\/\//i.test(t) && !/\s/.test(t)) return rawUrl(t);
  if (/^http:\/\//i.test(t)) return { error: "Only https:// addresses: a plain http:// one could be changed on its way to you." };
  if (/==UserScript==/.test(t) || /[\n;{}()]/.test(t)) return { error: "That looks like code, not a link: use Paste code… for that." };
  return { error: "That isn't an https:// link or a bookmarklet." };
}

const isHtml = (code) => /^\s*(<!doctype html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(String(code || "").slice(0, 400));

// 4. what's worth knowin' about some code, before it goes in
const SKIP_HOSTS = /(^|\.)(w3\.org|schema\.org|example\.(com|org|net)|ogp\.me|purl\.org|xmlns\.com)$/i;
function lookAt(code, meta) {
  const text = String(code || "");
  const hosts = [];
  const re = /\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::\d+)?/gi;
  let m;
  while ((m = re.exec(text)) && hosts.length < 40) { const host = m[1].toLowerCase(); if (!SKIP_HOSTS.test(host) && !hosts.includes(host)) hosts.push(host); }
  const flags = [];
  if (/(^|[^\w.$])eval\s*\(|\bnew\s+Function\s*\(/.test(text)) flags.push({ kind: "runs", text: "It runs code it builds or downloads while it's running (eval or new Function), so this look can't show everything it does." });
  if (/createElement\(\s*["'`]script["'`]\s*\)/.test(text)) flags.push({ kind: "scripts", text: "It puts other scripts into the page: check the addresses below are ones you expect." });
  if (meta && (meta.require || []).length) flags.push({ kind: "require", text: "It pulls in " + meta.require.length + " more file" + (meta.require.length === 1 ? "" : "s") + " (@require), each run with it." });
  return { hosts: hosts.slice(0, 12), moreHosts: Math.max(0, hosts.length - 12), flags, sizeKB: Math.max(1, Math.round(Buffer.byteLength(text, "utf8") / 1024)) };
}

module.exports = { rawUrl, fromBookmarklet, readInput, isHtml, lookAt };
