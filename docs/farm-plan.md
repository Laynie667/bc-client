# v0.2 plan: tabs, quick bar, power, studio, and the farm's add-ons in the client

Laynie's asks (Dec 19, 2026): accounts as tabs, more power for drawing, quick buttons to open and close mods (plus her
own buttons), launch the studio and the trance studio. For "Companion and Dispensary logic in the launcher" she picked
all four:

1. a Farm page in the client;
2. drawing moved out of the game page;
3. alerts outside the game;
4. the studio built in.

## Client pieces

- **Tabs** (src/main/tabs.js). Each game is a WebContentsView inside the home window, under the strip and the quick bar.
  - Pop out: the view moves into its own BrowserWindow, with bar.html on top, and moves back without the game reloading.
  - Hidden tabs keep running at full speed: Electron's backgroundThrottling:false keeps the page from going hidden. The
    smoke test checks this.
- **Quick bar** (src/launcher/quickbar.js).
  - It makes a button for every mod settings page the game knows (`PreferenceExtensionsSettings`) and opens it with the
    game's own `PreferenceSubscreenExtensionsOpen(id)`.
  - FUSAM: Preferences Main, then click `#fusam-show-button`. To close it, `#fusam-addon-manager-container.close()`.
  - Close steps back through the game's own exits: PreferenceExit (mod page, then Extensions, then Main, then
    InformationSheet), then InformationSheetExit back to where you were.
  - Custom buttons: say or fill the chat, open a game screen, run an add-on's menu command, open a mod's page, open a
    tool tab or a web page. Each can have a hotkey.
- **Power.** Prefer the high-performance graphics card, raise the priority of the tab you're looking at, and show
  processor and memory use per tab. The game's own frame caps (MaxFPS, MaxUnfocusedFPS) are shown, never changed.
  - Done (Dec 20). `force_high_performance_gpu` moved drawing from the Intel Iris Xe to the RTX 4060: a canvas test
    took 260 ms instead of 466.
  - Dropped: the memory ceiling. With pointer compression, V8 caps each page at about 4 GB, and
    `--max-old-space-size` above that is ignored (tested: 6144, 8192 and 16384 all stayed at 3586). It is shown in
    Health instead.
  - Found while testing: `backgroundThrottling:false` alone isn't enough. A hidden WebContentsView, or one in a
    minimized window, gets about 1 frame a second. The helper now hands out frames from a timer when real ones stop
    (agent.js, "frames when you're not looking"), at the rate set in Settings. Measured: about 80 a second with the
    tab hidden, and about 50 minimized.

## The farm's add-ons in the client: a small, generic page API

The client's in-page helper (`window.__bccAgent`, frozen) gains:

- `provide(id, { name, state(), settings(), set(key, value), act(name) })`. An add-on hands over its page.
  - `settings()` returns `[{ key, label, type: "bool"|"choice"|"number"|"text"|"button", value, choices, help, group, locked }]`.
  - `state()` returns small JSON (cards of rows).
- `changed(id)`: send it soon.
- `notify(id, { title, body, kind, important })`: a desktop alert. It shows if that tab isn't in view, or always when
  important. Clicking it brings the tab up.

**Privacy:** providers never hand over logs or diagnostics. The 221397-only Staff Log stays in the game panel.

**Hardcore:** Dispensary hardcore and Companion HARD_PREFS come over as `locked`. `set` goes through each add-on's own
setter, which already refuses them.

Any add-on can use it. The Companion and the Dispensary are first.

### Companion (farmhand/extension/src)

- **Prefs:** `fhc-prefs@mn`; setter `ctx.setPref` (panel.js:212).
- **Farm switches:** they live on the bot. Read from `s.switches`; send `"<cmd> on|off"` with `ctx.send`. Labels:
  SWITCH_INFO (views/livestock.js:380).
- **Status:** the bot's `s` (07b-companion-sync stateFor). Locally: `tranceStatus()`, `droneNow()`, `homeState()`,
  visor.
- **Alert chokepoints:**
  - `Panel.add` → `ping(important)` (panel.js:151/183)
  - `toChat` (index.js:261)
  - `homeward tell()` (:32)
  - trance.js 163-185 / 604-620
  - cues.js 74-121
  - drone.js
  - the bot notice at index.js:373-386
- **Start:** `start()` (index.js:658), skipped if prefs.off. Globals: `window.FarmhandCompanion`.

### Dispensary (farmhand/dispensary/src)

- **Settings:** `Player.ExtensionSettings.FarmhandDispensary`; `st()` plus `save()`; `onSave(f)`. Page: disp/page.js
  PAGES. In hardcore everything is disabled.
- **Public:** `window.FarmhandDispensary`, read-only.
- **Alerts:**
  - `say.js local()` and `action()`
  - the page event `farmhand-dispensary` (doses.js:424)
  - carry.js 105-174 (heat, labour, birth, eggs)
  - hardcore.js 89-208
  - needle.js 52-70
  - later.js 52-89
  - safeword.js 13

## Drawing out of the game page

The narrowest seam is the fit store. drawnbody.js `fitStore()` (234-240) builds `window.FarmFitStore({stamp})`; its API:

- `take(k)`: SYNC. Returns `{cv, tx, ty, mx, my, ww, wh}`, `false`, or `undefined`.
- `keep(k, canvas|false, where)`
- `learnedFor(id)` / `saveLearned(id, o)`
- `whenReady(f)`, `ready()`, `stats()`, `clear()`

Today it is IndexedDB, per account (each tab's own storage). It preloads 48 MB, and `take` is one-shot.

**Client version:** one store on disk, shared by every account and kept per stamp (`DRAWING_HASH|GameVersion`).
- The page asks for the keys it's likely to need (the newest ones for that stamp).
- A miss is fetched in the background and the character is redrawn. This uses the "pending" idea:
  `LAZY.waiting++`, so the old picture stays up.
- Keys never contain member numbers or colours, so sharing across accounts is safe.

**Fitting off the page:** a hidden worker tab running the studio page (which has the body engine and the game's drawing
code). It fits what the open tabs ask for and writes into the shared store. This is phase 2.

## The studio built in

**Done differently (Dec 20).** The client runs the farm's own `studio/server.mjs live <port>` as a child process,
using Electron's own Node (`ELECTRON_RUN_AS_NODE`). If a studio already answers on that port (from the .bat), it
uses that one instead. This means:
- no change on the farm side;
- the .bat still works;
- a studio crash can't take down the client;
- every one of the studio's rules (403s, CORS, private paths) holds, because it's the same server.

The client only stops a studio it started itself. The notes below were the first idea:

- server.mjs listens when imported (top-level await, process.exit on failure). It needs a small farm-side refactor:
  `export async function createStudio({ live, port, home })` returning the request handler. Running it as a script
  still works the same.
- tranceRoutes and mapRoutes are already importable.
- The client imports it in-process from the farm folder (or a bundled copy) and serves on 127.0.0.1:4780, so the
  Companion's "Get my studio's settings", the bot's `?layout` and the trance pull all still find it.
- The map studio needs esbuild and preact from the farm folder's node_modules.
- Keep:
  - the 403 rule for POSTs from other origins
  - CORS only on /__studio/fits, trance/published.*, maps
  - /__studio/farm-now private (it reads ledgers)
- Studio pages open in tool tabs (persist:tools partition, no game preload).
