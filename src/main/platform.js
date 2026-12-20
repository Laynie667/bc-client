// What differs between Windows, Mac and Linux, in one place (v0.3, Dec 20). Laynie: "Then we can work on a mac and linux
// compatible launcher."
// - The client's own shortcuts use ⌘ on a Mac and Ctrl everywhere else (Ctrl+Tab stays Ctrl+Tab on a Mac too, as in
//   every Mac browser).
// - Only Windows lets a program raise its own priority on the processor. Mac and Linux need an administrator for that,
//   so there the client leaves priority alone and says so.
// - Passwords for auto relog are locked by the system: Windows for your Windows user, the Mac's keychain, or on Linux the
//   desktop's keyring (GNOME Keyring, KWallet). A Linux desktop without one would only get a fixed key that protects
//   nothing, so there the client won't keep a password at all.
"use strict";

const OS = process.platform;
const isMac = OS === "darwin", isWin = OS === "win32", isLinux = OS === "linux";

// the client's own modifier key in a before-input-event
const mod = (input) => !!(input && (isMac ? input.meta : input.control));

const NAMES = { darwin: "Mac", win32: "Windows", linux: "Linux" };

// where a kept password is locked, in a few words for the home window
const STORE = {
  darwin: "your Mac's keychain, for your user",
  win32: "Windows, for your Windows user",
  linux: "your desktop's keyring",
};

// Linux: which secret store Electron picked (after the app is ready). "basic_text" or "unknown" means there isn't one.
function linuxStore(safeStorage) {
  try { return typeof safeStorage.getSelectedStorageBackend === "function" ? safeStorage.getSelectedStorageBackend() : "unknown"; } catch (e) { return "unknown"; }
}
const weakLinuxStore = (backend) => backend === "basic_text" || backend === "unknown";

// what the home window needs to word things right
function info(extra) {
  return Object.assign({
    os: OS, name: NAMES[OS] || OS, mac: isMac,
    mod: isMac ? "⌘" : "Ctrl",
    store: STORE[OS] || "this computer",
    priority: isWin,          // can the client put the game you're looking at first in line?
  }, extra || {});
}

// the developer tools: F12, Ctrl+Shift+I, or on a Mac ⌥⌘I (Option turns "i" into a dead key there, so its place is read)
const devtools = (input) => input.key === "F12" || (isMac ? !!(input.meta && input.alt && input.code === "KeyI") : !!(input.control && input.shift && (input.code === "KeyI" || String(input.key).toLowerCase() === "i")));

module.exports = { OS, isMac, isWin, isLinux, mod, devtools, info, linuxStore, weakLinuxStore };
