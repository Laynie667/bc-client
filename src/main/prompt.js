// The game page's prompt() box (v0.9.2). Electron has none: a page that asks for a line of text with it gets nothing back
// and no box shows. BCOM (BC Outfit Manager) names a saved outfit that way, so saving one did nothing in the client
// (Alexia, Dec 27). This is a small box of the client's own, over the game's window, that holds the page till it's
// answered, the way a browser's does: OK gives back what was typed, Cancel (or closing it) gives back nothing.
"use strict";
const { BrowserWindow } = require("electron");

const open = new Set();   // the boxes up now (the live test answers them)

function html(message, value) {
  const data = JSON.stringify({ message: String(message), value: String(value) }).replace(/</g, "\\u003c");
  return "<!doctype html><html><head><meta charset='utf-8'><title>BC Client</title><style>" +
    "html,body{margin:0;height:100%;background:#211b25;color:#ece6ef;font:14px/1.4 system-ui,'Segoe UI',sans-serif}" +
    "form{display:flex;flex-direction:column;gap:10px;padding:14px 16px;height:100%;box-sizing:border-box}" +
    "p{margin:0;white-space:pre-wrap;overflow:auto;flex:1 1 auto;max-height:200px}" +
    "input{font:inherit;padding:7px 9px;border-radius:6px;border:1px solid #5a4a63;background:#2d2433;color:#ece6ef;outline:none}" +
    "input:focus{border-color:#e0609e}" +
    "div{display:flex;justify-content:flex-end;gap:8px}" +
    "button{font:inherit;padding:6px 16px;border-radius:6px;border:1px solid #5a4a63;background:#2d2433;color:#ece6ef;cursor:pointer}" +
    "button[type=submit]{background:#b04a7c;border-color:#e0609e;color:#fff}" +
    "</style></head><body><form><p></p><input autocomplete='off' spellcheck='false' maxlength='300'><div><button type='button'>Cancel</button><button type='submit'>OK</button></div></form>" +
    "<script>(function(){var d=" + data + ",f=document.querySelector('form'),i=f.querySelector('input');" +
    "f.querySelector('p').textContent=d.message;i.value=d.value;i.focus();i.select();" +
    "var said=false,say=function(t){if(said)return;said=true;document.title=t;};" +
    "f.addEventListener('submit',function(e){e.preventDefault();say('bcc-ok:'+encodeURIComponent(i.value));});" +
    "f.querySelector('button[type=button]').addEventListener('click',function(){say('bcc-cancel');});" +
    "document.addEventListener('keydown',function(e){if(e.key==='Escape')say('bcc-cancel');});})();</script></body></html>";
}

// ask: a promise of the text typed, or null
function ask(parent, message, value) {
  return new Promise((resolve) => {
    let done = false, win = null;
    // (the box goes a beat after its answer, not inside the page's own event that gave it)
    const finish = (v) => { if (done) return; done = true; open.delete(win); resolve(v); setTimeout(() => { if (win && !win.isDestroyed()) win.destroy(); }, 0); };
    try {
      const lines = String(message).split("\n").length, extra = Math.min(140, Math.max(0, lines - 2) * 20 + Math.max(0, String(message).length - 120) / 3);
      win = new BrowserWindow({
        parent: parent && !parent.isDestroyed() ? parent : undefined, modal: !!(parent && !parent.isDestroyed()),
        width: 460, height: Math.round(170 + extra), resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        show: false, title: "BC Client", backgroundColor: "#211b25", autoHideMenuBar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
      });
      open.add(win);
      win.setMenu(null);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      win.webContents.on("page-title-updated", (e, t) => {
        e.preventDefault();
        if (t === "bcc-cancel") finish(null);
        else if (typeof t === "string" && t.startsWith("bcc-ok:")) { let v = ""; try { v = decodeURIComponent(t.slice(7)); } catch (err) { v = t.slice(7); } finish(v); }
      });
      win.once("ready-to-show", () => { if (!win.isDestroyed()) { win.show(); win.focus(); } });
      win.on("closed", () => finish(null));
      win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html(message, value))).catch(() => finish(null));
    } catch (e) {
      console.error("[BC Client] prompt box:", e);
      finish(null);
    }
  });
}

module.exports = { ask, open };
