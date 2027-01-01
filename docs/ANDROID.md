# The phone app (Android)

Laynie, Dec 23: "we can work on the android launcher for BC while I do", and "it would be cool if we can offer a picture in
picture of the screen, minus the chat, like youtube can. and maybe picture in picture for when the visors running as well".

The same client, for an Android phone or tablet (Android 8 and up). It keeps the desktop's ground rules: the game always
comes from its own site, unchanged; nothing is sent anywhere by itself; a saved password is only the player's own, typed
by them, and locked by the phone's own key store.

## Getting it

On the phone, open the repo's **Releases → Latest** and download `BC-Client-<version>-android.apk`. Open it and install.
The first time, Android asks you to let the app you opened it from (your browser or Files) **install unknown apps**; if
Play Protect asks, **Install anyway**. A newer one installs over it and keeps your accounts.

## What it does

- **Accounts, each its own game window.** Every account opens the game in its own window with its own storage (its own
  sign-in, its own FUSAM picks, its own add-on settings). Open several and switch between them in the phone's recent
  apps, like separate apps.
- **Add-ons.** The desktop's list (FUSAM, BCX, LSCG, the farm's and the rest), or your own: a link, a bookmarklet, pasted
  code or a .js file from the phone, with the same look before anything goes in. Pick which add-ons each account gets.
  Userscripts get their `GM_` functions (storage kept per account, web requests for the ones that ask with
  `@grant GM_xmlhttpRequest`, menu commands in the game's Back menu, alerts as phone notifications).
- **Signing back in.** With a saved password: sign in when the game opens, sign back in after a drop (3 tries, 20 seconds
  apart, stops at a wrong password), and after a crash (phones run out of memory) a fresh page, signed in and back in
  the room.
- **Kept connected.** An account can stay connected while you're in other apps or the screen's off: the app shows a
  notification while it does, and stops when those games close. Optionally the game keeps running (for a bot, or add-ons
  that work on their own) and the phone is kept awake.
- **The small window (picture in picture).** Leave a game (Home, or Back → Picture in picture) and it keeps playing in a
  small window over your other apps:
  - in a chat room, just the room: the left half of the game's picture, where everyone stands, square, no chat
  - with the farm's visor on, the visor (its words, spirals and theater films) over the game, the window the film's own
    shape (v0.22: a wide film a wide window, a tall one tall, not squashed into the room's square)
  - anywhere else, the game's whole picture with nothing over it
  - (v0.22) the room's last three lines along the bottom (Settings → "Chat lines in the small window")

  The helper (`src/game/agent.js`, the same file the desktop uses) does this inside the page: `pip` puts the page in
  its small look, and `status.pip.mode` tells the app which shape to make the window. Any add-on can ask for its own
  view to be the one shown by giving its element `data-bcc-pip`.
- **Back** opens the client's menu: the chat, picture in picture, the chat bubble, which way up, add-on commands,
  reload, the app's home screen, close.
- **Upright, like a handheld** (v0.22, Settings → "Which way up", or Back → "Turn upright"): the room on top and the chat
  docked under it, so a room can be followed and answered one-handed. In a room the game's own chat steps aside
  (the helper's `chat-fill`) and the room fills a square; elsewhere (the wardrobe, the map) the game keeps its whole
  picture. A row of big buttons under the chat: kneel, emote, wardrobe, map, friends, and the whole-screen chat; and
  the quick replies (Settings) as one-tap chips. Sideways, everything's as before.
- **The chat bubble** (v0.22, Android 11+, Back → "Pop the chat out"): the chat in one of Android's floating bubbles
  (`ChatBubbleActivity`), over whatever else is open, for answering while in another app. It's a second copy of the
  chat page that the game's window feeds (the room's lines and who's there) and that says things through the game.
  If the phone has bubbles off for the app, the app says where to turn them on.
- **Alerts you can answer** (v0.22): a whisper, a beep, a private message, or your name said in the room while the game
  isn't on screen is a notification with a Reply (and the quick replies as choices). The answer goes back the way the
  line came (`ReplyReceiver`), and the alert keeps the conversation. Settings → "What the phone tells you about":
  what's for you, only your name (busy), everything in the room (quietly), or nothing.
- **Away** (v0.22): a while after leaving the app, the game's own away bubble goes up over your character, and
  (Settings) whispers and beeps get your away note back, once a person every 20 minutes, as "(away) your note". Both
  go when you're back. Only a game kept connected is still there to do it.
- **The chat** (v0.14, Back → Chat): the desktop's chat panel, full screen over the game: the room's chat and beeps,
  and the chat servers this account joined (it can join more, but not host one). It runs the desktop's own chat and
  server code (src/main/chat.js, servers.js, hub.js, door.js; tools/build-mobile.js packs them into chatnode.js) on
  `mobile/src/nodeshim.js`, a stand-in for the computer's files, so the phone and the computer always speak the same
  way. It's a second WebView in the game's window, loaded from the app's own files
  (`https://appassets.androidplatform.net/assets/public/chat.html`), behind the game till it's asked for, so servers
  stay connected as long as the game does. Back closes it. The servers it joined and its key for private messages are
  kept in the app's files (`chat/<account>/`) and go when the account does. Whispers, beeps and private messages that
  come while it's hidden are the phone's notifications, and tapping one opens the chat.

## How it's put together

| File | What it does |
|---|---|
| `mobile/src/index.html`, `app.css`, `app.js` | the home screen: Games, Add-ons, Settings (a web page inside the app). Opened in a plain browser it runs as a preview with a pretend phone |
| `mobile/src/core.js` | accounts, add-ons and their kept copies, the game's version, what one account's game gets when it opens (the desktop's `accounts.js` + `addons.js`, for a phone) |
| `tools/build-mobile.js` | puts the web parts together: the desktop's own `userscript.js`, `addsource.js`, `hosts.js` and `catalog.json` wrapped for a page (`mobile/www/shared.js`), and the helper copied into the app |
| `android/app/src/main/java/club/bcclient/app/GameActivity.java` | one account's game: its own WebView profile, the bridge + helper + add-ons put in before the game's own scripts, the page-to-app channel, signing in, crash recovery, the small window, the Back menu, alerts |
| `android/.../ChatBubbleActivity.java`, `ReplyReceiver.java` | (v0.22) the chat in a floating bubble; answers typed on an alert's Reply |
| `mobile/src/chat.html`, `chatphone.js`, `chatphone.css` | the chat page (full screen, docked under the game, or in a bubble): its big buttons, quick replies, what makes an alert |
| `android/.../GamePlugin.java` | what the home screen can ask of the phone (open a game, keep a password, keep its own files) |
| `android/.../Vault.java` | saved passwords, encrypted with a key that never leaves the phone's key store; the home screen can set or clear one, never read it |
| `android/.../KeepAliveService.java`, `Games.java` | the open games, and the notification that keeps the chosen ones connected |
| `android/.../Http.java` | add-ons' web requests |
| `android/app/src/main/assets/bcc/shim.js` | the bridge in each game page (the desktop's `preload.js`, for a phone) |
| `android/app/src/main/assets/bcc/runner.js` | puts the add-ons in at the time each asks for (start / end / idle), leaving to FUSAM what FUSAM loads |
| `test/mobile.mjs` | the offline checks: the core with the desktop's modules, and a game page put together and run the way the app does it |
| `tools/android-smoke.js`, `.github/workflows/android.yml` | GitHub builds the app and tries it on an Android emulator: a made-up account, the game's own site to its sign-in screen (never signed in), the helper in the page, the small window |
| `tools/make-android-icons.js` | the app's icons and start screens, the desktop's pink BC tile |

What's private to the phone: everything the app keeps is in its own folder (no cloud backup, no copying to a new phone:
`res/xml/no_backup.xml`), and each account's game storage is its own WebView profile (`acct-<id>`), deleted with the
account.

## Building it

Needs Node 24 (the Capacitor tools ask for it), a JDK 21 and the Android SDK (Android Studio brings both).

```
npm ci
npm test
npm run mobile:sync          # the web parts, into the Android project
cd android && ./gradlew assembleDebug
```

The app is at `android/app/build/outputs/apk/debug/app-debug.apk`. `npm run mobile:preview` shows the home screen in a
browser at http://localhost:4790 (a pretend phone: nothing opens, nothing's kept for real).

### The seal (signing key)

Android only installs an update over the app if both carry the same seal, so every release is sealed with one key,
which is never in this repo (`.gitignore` keeps out `*.jks`, `*.keystore`, `*.p12`):

- GitHub's release build (`.github/workflows/build.yml`, job `android`) takes it from the repo's secrets
  `ANDROID_KEYSTORE` (the key file, base64) and `ANDROID_KEYSTORE_PASSWORD`, and checks the sealed app's
  certificate is this one: SHA-256 `bd55cfe3190adedd40c545922352d11b2fe979f6a97625baf271e0382e3ca441` (CN=BC Client).
- A sealed build at home: `BCC_KEYSTORE` = the key file, `BCC_KEYSTORE_PASSWORD` = its password, then
  `./gradlew assembleRelease`. Without them a release build comes out unsealed.
- The key is backed up privately, off GitHub. If it were ever lost, a new one would mean everyone uninstalling once.

Release builds aren't shrunk: the build the emulator test drives is the debug one, and unshrunk they behave the same.

## Not yet

- A store listing (Google Play): the release app is sealed and ready for it, but a store account and its review are a
  separate step.
- The app telling you a newer version is out (for now: the Releases page).
- The desktop's quick bar, Farm page, add-on costs and update-day check.
- A shared fits store for the farm's drawn body (each account keeps its own in the page for now).
- Hosting a chat server from a phone (a phone sleeps, and its server would sleep with it), and chat translation.
