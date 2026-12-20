# BC Client

A desktop client for Bondage Club, for Windows first (Android later). It loads the official game from the game's own
site, the same as a browser does, and never changes it or hosts a copy. What it adds is the stuff a browser tab is bad at.

**Private for now.** Nothing here goes public until Laynie says so.

## What it does

**Several accounts at once.** Each account has its own window and its own storage, so you can be signed in on all of
them together. No window ever slows down in the background (timers, drawing and the connection stay at full speed
when it's hidden or behind others). That can be switched per account.

**Add-ons without Tampermonkey.** Put add-ons in from the built-in list (FUSAM, BCX, LSCG, MBS, ECHS, Littlish Club,
ULTRAbc, Themed, Responsive, TTS, MoonCEBC, NFT and the farm's own), by address, or from a file on your computer.
- Userscripts get everything they expect: `GM_getValue`/`GM_setValue` (kept per account, and per add-on), menu
  commands (in the window's **Add-ons** menu), `GM_xmlhttpRequest` (only for add-ons that ask for it), `GM_addStyle`,
  `GM_info` and the rest.
- Each add-on's storage is locked with a key only that add-on holds. Nothing else in the page can read it.
- Add-ons that load from their own site are always their newest. Userscripts are checked for updates every few hours.
- A file add-on is read fresh every time a window opens, so you can edit it and just reload.
- **Safe mode** opens the game with no add-ons at all.

**FUSAM works too**, for picking add-ons from its own list (about 50).
- Put FUSAM in and tick it for the account.
- Its **Addon Manager** button is on the game's sign-in screen and on the main Preferences page.
- FUSAM's "Browser" picks are kept in that account's own window. Its "Account" picks are kept on the game's server, and can only be changed once you've signed in.
- Anything you switch on in FUSAM, the client stops loading its own copy of, so nothing loads twice. If you pick one in FUSAM while the client is already running it, the client says so once, and from the next reload only FUSAM's copy loads.
- The account card shows what you picked in FUSAM. Health and bug reports list what FUSAM loaded, and errors from those add-ons carry their names.

**Crash guard.**
- A crashed window reloads by itself. After three crashes in 10 minutes it stops and asks, and offers safe mode.
- A window that's been stuck too long is restarted.
- Memory is watched for every window, with a warning past a set size (3 GB to start with).
- What each add-on costs is measured through the mod SDK: each add-on's own time inside the game's functions, a minute at a time.

**Auto relog** (optional, per account).
- If you keep your password in the client, it signs you back in after a drop or a crash.
- After a crash it walks you back into the room you were in.
- The password is encrypted by Windows for your Windows user (Electron's safeStorage). It never leaves this computer.
  It's only ever given to the game's own sign-in (`LoginDoLogin`, the same thing pressing Enter does), in that
  account's own window.
- A wrong password stops it trying.

**Update-day check.** When the game puts out a new version, the client:
1. Reads every function in the old and the new version from the game's own files, and sees which changed, which are new and which were taken out.
2. Checks that against what each of your add-ons hooks and patches (the add-ons tell it, through the mod SDK).
3. Ranks your add-ons: *likely broken*, *check it*, *probably fine* or *untouched*.

It also catches the mod SDK's own "patch not applied" warnings, functions the game emptied, functions swapped out
behind the SDK's back, and parameters that changed in a way that breaks old calls.

The site drops the old version the day a new one comes out, so the client keeps each version's functions as soon as
it sees it. For a version it never saw, it reads that version from the game's public source instead.

**Bug reports.** Everything the people fixing it need, put together:
- versions and your add-ons
- recent errors, with which add-on threw each one
- crashes, and what each add-on costs
- the update check

Member numbers and names are hidden unless you say otherwise. **Nothing is ever sent anywhere**: you read it, change
it, and copy or save it.

## Running it

- Installed: `dist/BC-Client-Setup-0.1.1.exe`, or the portable `dist/BC-Client-0.1.1-portable.exe`. Neither is
  code-signed, so Windows shows "Windows protected your PC" the first time: click **More info**, then **Run anyway**.
- From the source:

```
npm install
npm start
```

| | |
|---|---|
| `npm test` | the pieces that don't need a window (66 checks) |
| `npm run smoke` | the whole client tried for real: opens the game to its sign-in screen (never signs in), puts in a test add-on, crashes and hangs a window on purpose, starts FUSAM and opens its Addon Manager, checks the update check on the real game, all in a throwaway data folder (38 checks, about 2 minutes) |
| `npm run check-catalog` | tries every add-on on the client's list: does each address still answer, is it a module or a plain script, is its FUSAM name still on FUSAM's list |
| `npm run demo -- <folder>` | the popular add-ons loaded for real, and a picture of every screen saved in `<folder>` |
| `npm run dist` | builds the installer and the portable `.exe` into `dist/` |
| `npm run icon` | redraws `build/icon.png` |

## How it's put together

| File | What it does |
|---|---|
| `src/main/main.js` | starts it all: settings, the game-version watch, the update-day flow, add-ons' web requests, the home window's controls |
| `src/main/gamewin.js` | the game windows: one per account, crash/hang/memory guard, auto relog, rejoin, the window menu |
| `src/main/accounts.js` | accounts and their encrypted passwords |
| `src/main/addons.js` | the add-on manager: list/address/file, kept copies, updates, per-account storage, each add-on's key |
| `src/main/userscript.js` | reads userscript headers and `@match`, and wraps a userscript with its GM_ functions |
| `src/main/compat.js` | the update check: reads the game's functions, compares versions, ranks the add-ons |
| `src/main/logbook.js` | console errors, crashes and events per account, and which add-on each error came from |
| `src/main/report.js` | the bug report, and the name/number hiding |
| `src/main/hosts.js` | the game's sites and finding its newest version |
| `src/game/preload.js` | the bridge in each game page: runs first, puts the helper and the add-ons in at the right moment |
| `src/game/agent.js` | the helper inside the game page: watches (never changes) the game, measures add-on costs, carries menus and web requests, signs in and rejoins when asked |
| `src/launcher/` | the home window (accounts, add-ons, health, update check, bug report, settings) |
| `src/catalog.json` | the add-ons it knows by name, with their real addresses |

Ground rules:
- The game always comes from its own site, unchanged.
- Nothing is sent anywhere by itself.
- Passwords are only the player's own, typed by them, encrypted by Windows.
- The client watches the game; it doesn't change how the game plays.
