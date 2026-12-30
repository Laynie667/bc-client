# BC Client

A desktop client for Bondage Club, for Windows, Mac and Linux, and a phone app for Android ([how the phone app works](docs/ANDROID.md)) and iPhone ([docs/IOS.md](docs/IOS.md)). It loads the official game from the game's own
site, the same as a browser does, and never changes it or hosts a copy. What it adds is the stuff a browser tab is bad at.

**New to it?** [The step-by-step guide](docs/GUIDE.md) shows setting up your accounts and add-ons, with pictures.

## What it does

**Several accounts at once, in tabs.** Each account opens in a tab of the client's window, with its own storage, so
you can be signed in on all of them together.
- **Pop out** any tab into a window of its own, and put it back, without the game reloading. An account remembers
  being popped out. Settings can open every game in its own window instead.
- **A small window** (right-click a tab → Small window): the game keeps playing in a little window that stays over
  everything else, like a video. In a chat room it shows just the room, no chat; with the farm's visor on, the visor;
  anywhere else, the game's whole picture. Its ⤢ button (or choosing its tab) puts it back, without a reload.
- **Ctrl+Tab** / **Ctrl+Shift+Tab** step through the tabs, **Ctrl+1** to **Ctrl+8** pick one and **Ctrl+9** the last.
  Right-click a tab for its menu; middle-click closes it.
- **No tab slows down when you're not looking.** A browser all but stops a page nobody can see: the game drops to about
  2 frames a second, and so does every add-on that works frame by frame. The client keeps timers and frames coming (up
  to 60 a second, set in Settings) for tabs you aren't on and for minimized windows. It can be switched per account.
  The game's own frame caps (Preferences → Graphics) still apply; Health warns when the "unfocused" one is slowing
  your games.

**The chat, beside the game or in its own window.** Press 💬 on the tab strip: the room's chat docks to the right of
the game (drag its edge to size it), or goes into a window of its own (⇱, or 💬 from Home), with every open account's
chat a pick away. While it shows a game's chat, that game's own chat steps aside and the room takes its space (its
buttons, leave, wardrobe and the rest, stay in a strip above the room; in a map room the map is sized to fill the space,
and everyone on it can be right-clicked); close it and the game's chat, and your map's width, come back.
- **Channels:** All, Room, Emotes, Whispers, Beeps, OOC (said in brackets), Farm (the farm girl and the farm add-ons'
  notes), System, a tab for each person you whisper or beep, and channels of your own. Hide the ones you don't use.
- **The open channel decides who hears you:** a person's tab only ever whispers them (or beeps them if they've left);
  a 🔒 private group whispers each of its people (and beeps anyone not in the room), shown as one line; Whispers and
  Beeps answer the last one you talked to; Room, Emotes and OOC go to the room. A whisper never goes to the room: if the
  game (or an add-on) was about to say it out loud, it's held back.
- **Whispers across a map room:** the game only lets you whisper someone a step away on a map. With someone else on the
  BC Client who has it on too (chat ⚙ → Sending, on to start with), a whisper reaches them anywhere on the map, sent
  the game's own way (gags and rules still apply; being deafened still counts). Nobody else gets a half-heard whisper.
- **Your look:** ready-made themes (Farmhouse, Midnight, Rose, Barn red, Meadow, Paper) or a colour for each kind of
  line and the background; names in their game colour (kept readable) or not; a colour of your own for someone's name;
  text size, a 12 or 24 hour clock, compact lines; badges (owner, lover, keyholder…) if you want them.
- **People:** click a name to whisper or beep them, open their tab, add them to a private group, give their name a
  colour, or hide their lines here.
- **Saying things** goes through the game's own chat box and beep sender, so gags, rules and the add-ons that watch
  them still have their say. **What it shows** is read from what the game shows: a gagged voice stays garbled, and a
  name the game hides stays hidden.
- **Search** this account's chat, and its chat log: a file a day on this computer (on by default, kept 30 days; switch
  it off or open its folder in the chat's ⚙). The log is never sent anywhere and never goes in bug reports.
- **Translated lines** (chat ⚙ → 🌐 Translate, off to start with): lines in other languages shown in yours (58 to
  pick yours from), with 🌐 by them; click it for what they wrote. (v0.17) Online by default, through Google, the way
  most BC translator add-ons do it: nothing to download, and any language Google knows. Only lines in another language
  are sent: Firefox's own language spotter, which comes with the client and runs right here, tells which, so chat in
  your language never leaves. Or pick "This computer": Mozilla's translator (the one Firefox uses) does it here and
  nothing goes anywhere, but each language is a download (35-67 MB a direction, from Firefox's own files, only when you
  click Get, checked against its fingerprint) and holds 150-450 MB of memory while it's in use. Room lines, whispers,
  beeps, emotes, chat-server lines and private messages, on computers and phones (phones translate online). If another
  translator add-on (CATS, Messages Auto Translator) is on for the account, the settings say so. (v0.18) Or your own
  key for DeepL (often the most natural, for European languages; its free API plan is 500,000 characters a month) or
  Microsoft (2 million a month free): the key is kept locked with this computer's own safe storage, only ever sent to
  that service, and shown only by its last four letters; a Test button tries it. When it can't do a line (a language it
  hasn't got, the month used up, a key it turns down), Google does that line, and the line says so.
- **The client in your language** (v0.18): its own menus, settings and chat panel in English, German, French,
  Russian, Chinese (simplified or traditional) or Ukrainian, the game's own seven. It starts in the language your game
  is set to (or your computer's, before a game has said), and Settings → Language picks another. The add-on list's
  descriptions and its clash warnings come translated too, and chat translation reads lines into that same language
  until you pick another in the chat's ⚙ → 🌐 Translate.
- **Writing in their language** (v0.16, the 🌐 by Send, while translating's on): pick a language for whoever you're
  talking to (the room you're in, a person, a group, a chat-server channel or private message; each is remembered),
  type in yours, and it goes in theirs, ending with 🌐 so they know it's a translation (that can be turned off). When
  someone writes to you in another language the button suggests it (🌐 RU?). An emote keeps its *, (OOC) keeps its
  brackets, and commands (/…) go as they are. Your own lines that went translated have 🌐 by them: click for what you
  typed. Online there's nothing to get; on "This computer" each language you write in is its own download (Write).

**Chat servers players host themselves** (🏠 in the chat's channel bar). Any account can host one, right from the
client: channels, private messages, and the lines kept for whoever was away (30 days unless the host picks otherwise).
- **No sign-up and no password.** You ask to join with the host's member number, while you're in the same room as them
  or friends with them both ways: the game carries that first hello (unseen), so each side knows the other's member
  number is real. The host, or a moderator they pick, lets each person in. The host's game blacklist counts as banned.
- **Clients connect straight to each other,** not through anybody's website. The host's client keeps the server; it's
  up while that account's game is open in the client, and members' clients reconnect by themselves when it's back.
- **Private messages are locked on your computer** for the one person they're to: the host's client passes them on
  but can't read them.
- **Pictures and films from links** show under the line: from sites people share on (Imgur, Giphy, Tenor, RedGIFs,
  Discord, catbox and the like) at once, from anywhere else on a click (showing one tells its site someone's looking;
  the chat's ⚙ → 🏠 Servers sets it). Giphy and Imgur page links are made into the picture itself.
- **Films from almost anywhere:** a direct link to an .mp4, .webm, .m4v, .mkv or .mov file; live streams (.m3u8);
  Reddit videos; Dropbox, Google Drive and Pixeldrain shares (a Pixeldrain list shows its films to pick from);
  Streamable, Bunny, RedGIFs; archive.org (an item with many films, like a series, shows its episodes to pick from,
  and a link to one file plays that one); and in their own players YouTube, Vimeo, Dailymotion, Rumble, Bilibili,
  PeerTube and the big adult tube sites. A link's start time (`t=1m30s`) is kept. A link with no ending is checked
  to see if it's a film.
- **📺 Watch together:** put a film on in a channel and everyone there watches it in step with you: play, pause and
  skipping follow whoever put it on (or a moderator; anyone, once they've gone). It sits at the top of the chat, and
  whoever comes in late starts where everyone's up to. YouTube and Vimeo keep in step too (Vimeo's copy-locked films
  can't play outside its site); other tube players are shared, and everyone presses play themselves. ⤢ makes it
  bigger, ⧉ floats a film in its own little window.
- **Your own pictures, films and sound** (📎, or drop a file on the chat, or paste a picture in the box): the file
  stays on your computer. Its line carries a little picture of it, and the file itself only goes to whoever opens it,
  a piece at a time, through the host's client. Small pictures open by themselves; films and sound on a click, and a
  shared film or sound can be 📺 watched together like any other. Files are off until the host turns them on (👥 →
  Files): sent from the sharer's computer while they're online, or the host's client also keeps copies (if the sharer
  says yes) so they open while the sharer's away, up to a size, for a number of days, in room the host sets. Only
  pictures, films and sound go, checked by what's in them, not their names.
- The host and moderators can take lines down, kick, ban, add channels (and ones only moderators post in).
- **A second way in** (👥 → A second way in, for hosts): a few networks (some phone networks and workplaces) won't let
  two clients connect straight to each other. With this on, the host's client also opens a door on this computer
  (port 47823 unless you pick another) and asks the router to open it; a member whose straight connection doesn't
  open in a few seconds comes in through the door instead. It's still locked so only the host's client and that member
  can read it, and only members the host has let in (or are asking) get through. If the router won't open the port it
  says how to do it by hand; if your internet provider shares one address between homes it says so.
- **Through Cloudflare's tunnel** (v0.20, a tickbox under A second way in): for when your internet shares one address
  between homes (no port here can be reached from outside), or the two homes are far apart and their networks won't
  meet. The client fetches Cloudflare's own program, cloudflared, from Cloudflare's GitHub when you say so (it says
  the size first, and keeps it only if it matches GitHub's checksum), and runs a free quick tunnel to the door, which
  then listens on this computer only. Members are given the tunnel's address, never your home's, and what goes
  through is still locked so only you and they can read it. A new tunnel's address takes Cloudflare a minute or two
  (sometimes longer) to put up, so it's only given out once the door answers through it; a member who knocks before
  that is told the tunnel's still starting, and their client tries again by itself. It starts again by itself if it
  drops; "Take it away" removes the program. A tunnel you run yourself still works too: put its address in the box.
- **A relay, for long distances** (v0.21, 🏠＋ Servers → A relay, for long distances): when two homes can't connect
  directly (far apart, or an internet that shares one address between homes), a relay passes things along, still
  locked so only you and they can read them. Only one side needs one: with yours set, you reach anyone and anyone
  reaches you, host or member. Pick Cloudflare's relay with your own key (Cloudflare's dashboard → Realtime → TURN
  Server → Create TURN key; the first 1,000 GB a month are free, then $0.05 a GB), or any relay server (TURN, like
  coturn) with its address, user name and password. The secret or password is kept locked on this computer, shown
  only by its last four letters, and only ever sent to that relay or Cloudflare. The direct way is always tried first;
  "Test it" asks the relay for an address and says how it was reached. A server reached through a relay shows 🛰
  beside the host's number.
- **Knocks you can see** (v0.20): the host sees who's knocking while it connects, and why it didn't if it doesn't
  ("your second way in is off", "they couldn't reach your second way in either"), with a note on screen and a 🔔 on
  the server's button for asks and knocks, from any of your accounts. The member is told plainly why too, with what
  would help.
- **Lines wait for the server.** Say something in a server you've joined while it's away and the line waits (greyed,
  with ✕ to take it back), and goes by itself when the server's back.
- **On a phone** (Back → Chat on Android, the ⋯ menu on an iPhone): the same chat, full screen over the game, with the
  servers you've joined. A phone joins servers but doesn't host one. On Android they stay connected while the game
  does; on an iPhone only while the app's on screen. Whispers, beeps and private messages that come while the chat's
  hidden show as the phone's own notifications.

**More power for drawing.**
- The client asks Windows for the fast graphics card. On a laptop with two, browsers usually get the power-saving one;
  on Laynie's computer that's the Intel chip against the RTX 4060, and canvas drawing went from 466 ms to 260 ms in a
  test.
- The game you're looking at, and the graphics work, go first in line for the processor.
- Health shows each tab's processor use, frames a second, the game's own caps, and how full its memory is. Each page
  can hold about 4 GB; that's Electron's own limit and can't be raised.

**The quick bar** over each game.
- A button for every add-on that has its own page in the game (Preferences → Extensions), with its picture, and one for
  FUSAM's Addon Manager. **✕ Close** backs out of all of that to where you were.
- Your own buttons: something to say (or put in the chat box), a room button (kneel, wardrobe, profile, room admin,
  camera, map…), a game screen, an add-on's menu command, another account's tab, a studio page, a web page. Each can
  have a hotkey, and can be just for some accounts.
- Everything goes through the game's own functions, so whatever an add-on restricts (BCX, LSCG) still holds.
- Any add-on can be switched off for one tab only (right-click the tab), without changing the account.

**The Farm page.** The Farmhand Companion and the Dispensary (from their Dec 20 versions) hand the client a short look
at you, their switches and their alerts, for every open game.
- A switch changed here goes through the add-on itself, so whatever it refuses in the game (hardcore, a keyholder's
  lock) it refuses here too.
- Nothing private comes over: no record, no staff log, no diagnostics, no keys.
- Their alerts come up on the desktop when you're looking at another game (and the ones that matter always). Click one
  to go to that game. They can be muted per add-on, or kept to "something happened" while you stream.
- Any add-on can do the same: see [docs/addon-api.md](docs/addon-api.md).

**The drawn body's fits, shared.** The Farmhand Companion fits each worn piece to a body once and keeps the picture.
In a browser every account keeps its own copy, so three accounts in one room fit the same characters three times. In
the client they're kept once, on this computer, and each account picks up what the others fitted, even while they're
all open.

**The studio, built in.** The farm's outfit studio, map studio and trance editor open as tabs (Home → Studio, the +
at the end of the tabs, or a quick-bar button). The client runs the farm's own studio from its folder, on this
computer only, or uses the one you already started from its .bat. (v0.19) Without the farm's folder, anyone can turn
on **the farm's studio pack** (Home → Studio → Turn it on): the client downloads the studio from the farm's GitHub
(about 1.3 MB; every file checked against the pack's list, and a newer one comes by itself) and runs it fenced: it can
read only its own folder and the folder it saves in, write only that one, and can't start other programs. What you
make in it stays on this computer; the farm's own map layouts and trance library are never in the pack.

**Add-ons without Tampermonkey.** Put add-ons in from the built-in list, in four parts: the farm's own (Companion,
Dispensary, Deed, Farm Watcher, and for the farm's bot account the Bot and its eight farm add-ons), the add-ons the
farm works with (LSCG, BCX, ECHS, MBS, WCE, ABCL, MPA, Echo's Clothing Mod, SCE, Freya's Better Maps), FUSAM's whole
list, and Liko's whole list (with his PCM loader). One that's on two lists is listed once. Or put in one of your own:
- **A link:** a script's address, a GitHub or GitLab page for one (its raw file is used), or a bookmarklet
  (`javascript:…`, the kind many BC add-ons install by: the script it loads is read out of it).
- **A file** on your computer: pick it with **From a file…**, or drop it anywhere on the window. A link dropped on the
  window works too.
- **Pasted code:** a script somebody sent you as text, with **Paste code…**. It's kept as it is, and updates only if its
  own header says from where.
- Whichever way, you see what it is before it goes in: its name, version and author, where it comes from, the
  addresses its code names, and anything worth knowing (it runs code it downloads, it puts other scripts in the page,
  it isn't meant for the game's site). Nothing is saved or run till you press **Add it**.
- An add-on dropped from its list for a good reason isn't offered or loaded: BC+ (FUSAM dropped it on Dec 16, 2026).
  One put in before stays listed, not loaded, so you can take it out. DOGS and Littlish Club are back (FUSAM put them
  back on Dec 24).
- An add-on you put in by its link that's also on the list counts as the list's one: Add doesn't make a second copy.
- **Clashes:** add-ons that don't get on together (two that answer for you automatically, two that read the chat
  aloud, two trance add-ons, Liko's PCM loading a plugin the client loads too, the same add-on in twice), or one
  missing an add-on it needs, are said on the account's card, while you tick its add-ons, and in bug reports.
  Nothing is switched off for you.
- Userscripts get everything they expect: `GM_getValue`/`GM_setValue` (kept per account, and per add-on), menu
  commands (in the tab's menu and the quick bar), `GM_xmlhttpRequest` (only for add-ons that ask for it), `GM_addStyle`,
  `GM_info` and the rest.
- An add-on that asks for a line of text with the browser's own prompt box (BCOM naming a saved outfit, for one) gets
  the client's own box, which works the same way; one that opens a blank window and writes into it (LSCG's camera
  photo) gets a small window of its own, with nothing of the client's in it.
- Each add-on's storage is locked with a key only that add-on holds. Nothing else in the page can read it.
- Add-ons that load from their own site are always their newest. Userscripts are checked for updates every few hours.
- A file add-on is read fresh every time a window opens, so you can edit it and just reload.
- **Safe mode** opens the game with no add-ons at all.
- **Farm Watcher** for when something goes wrong: a tab's menu has **Record this tab with Farm Watcher…**. It's switched
  on for that account (the tab reloads and signs back in), then the same menu starts, stops and saves a recording of
  what that game saw (chat, beeps, actions, moves, errors) as a text file you read before sharing. Nothing is sent.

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
- The password is locked by the system for your user (Electron's safeStorage: Windows, the Mac's keychain, or a Linux
  desktop's keyring). It never leaves this computer.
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

**Where to get them:** the repo's **Releases** (right side of its GitHub page, "Latest"). Every new version pushed to
GitHub is built and checked on all three systems there, and if everything passes, its installers go up together on one
page that says which file is for which computer.

None of the builds is signed by a paid developer certificate, so each system asks once whether you trust it.

**Windows:** `BC-Client-Setup-….exe` to install, or `BC-Client-…-portable.exe` to run as it is. Windows shows
"Windows protected your PC" the first time: click **More info**, then **Run anyway**.

**Mac:** `arm64` is for Apple's own chips (M1 and later), `x64` for an Intel Mac. `BC-Client-…-mac-arm64.pkg` is a
setup wizard that puts BC Client in Applications; the `.dmg` is the usual Mac way (open it, drag BC Client into
Applications). The first time, macOS says it can't check it: open **System Settings → Privacy & Security**, scroll down
and click **Open Anyway** (on older macOS, right-click it and choose **Open**). After each update, macOS also asks once for
your Mac's password so BC Client can read what it kept in the keychain (its saved passwords): type it and choose
**Always Allow**. (A paid Apple developer certificate would stop both questions; without one, each new version looks like
a different app to macOS.)

**Linux:** `BC-Client-…-linux-amd64.deb` for Ubuntu, Debian, Mint and the like (double-click it, or
`sudo apt install ./BC-Client-….deb`), `BC-Client-…-linux-x86_64.rpm` for Fedora and openSUSE
(`sudo dnf install ./BC-Client-….rpm`). Both put BC Client in your menu and uninstall like anything else.
`BC-Client-…-linux-x86_64.AppImage` runs without installing (make it executable and run it), but on Ubuntu 24 and
newer it can't start its sandbox: use the `.deb` there, which brings the profile it needs.

**Android phone or tablet** (Android 8 and newer): `BC-Client-…-android.apk`. Open it on the phone and install; the
first time, Android asks you to let your browser or Files **install unknown apps** (and if Play Protect asks, **Install
anyway**). Every version carries the same seal, so a newer one installs over it and keeps your accounts. More in
[docs/ANDROID.md](docs/ANDROID.md).

**iPhone or iPad** (iOS 16 and newer): `BC-Client-…-ios-unsigned.ipa`, put on the phone with a sideloading tool
(Sideloadly, AltStore or SideStore) and your own Apple ID. Steps and limits in [docs/IOS.md](docs/IOS.md).

How the builds happen (`.github/workflows/build.yml`): a push to `main` whose `package.json` version has no release yet
builds and checks all three; any other push only looks at the version. A check run without a release: **Actions → Build
→ Run workflow**. (The repo is public, so GitHub's builds cost nothing. Each new version still means new installers for
everybody, so bump it only for something worth handing out.) The Linux
packages can also be made at home under WSL (`npx electron-builder --linux AppImage deb`; the `.rpm` needs `rpm`
installed).

**What differs between them:**
- The client's own shortcuts use ⌘ on a Mac (⌘R, ⌘1–9, ⌘= / - / 0, ⌥⌘I); Ctrl+Tab is Ctrl+Tab everywhere. A Mac gets
  the usual menu bar, with Edit, so copy and paste work in the game.
- A kept password is locked by Windows for your user, by the Mac's keychain, or by a Linux desktop's keyring (GNOME
  Keyring or KWallet). A Linux desktop without a keyring can't lock one, so there the client won't keep it.
- Putting the game you're looking at first in line on the processor is Windows only (Mac and Linux need an
  administrator for that).
- The fast graphics card: Windows and two-chip MacBooks pick it directly; on Linux the client asks Mesa for it
  (DRI_PRIME), and an NVIDIA card with its own offload is set up in the system.

From the source (any system, with Node 22):

```
npm install
npm start
```

| | |
|---|---|
| `npm test` | the pieces that don't need a window (88 checks) |
| `npm run smoke` | the whole client tried for real: opens the game in a tab to its sign-in screen (never signs in), checks hidden and minimized tabs keep drawing, pops a tab out and back, puts in a test add-on, crashes and hangs a game on purpose, starts FUSAM and opens and closes it from the quick bar, a stand-in add-on on the Farm page, the shared fits, the studio's pages as tabs (on a port of its own), the update check on the real game, all in a throwaway data folder (79 checks, about 2 minutes) |
| `npm run check-catalog` | tries every add-on on the client's list: does each address still answer, is it a module or a plain script, is its FUSAM name still on FUSAM's list |
| `npm run demo -- <folder>` | the popular add-ons loaded for real, and a picture of every screen saved in `<folder>` |
| `npm run guide -- <folder>` | the pictures for [docs/GUIDE.md](docs/GUIDE.md): it presses the client's own buttons the way somebody new would, with made-up accounts, and rings what to press next. Copy them into `docs/guide/` |
| `npm run dist` | builds the Windows installer and the portable `.exe` into `dist/` |
| `npm run dist:mac` / `npm run dist:linux` | the Mac `.pkg` and `.dmg` (on a Mac) / the Linux `.AppImage`, `.deb` and `.rpm` (on Linux) |
| `npm run icon` | redraws `build/icon.png` |

## How it's put together

| File | What it does |
|---|---|
| `src/main/main.js` | starts it all: settings, the game-version watch, the update-day flow, add-ons' web requests, the home window's controls, power, alerts, the Mac's menu bar |
| `src/main/platform.js` | what differs between Windows, Mac and Linux |
| `src/main/tabs.js` | the tabs: the strip's order, choosing, popping out and back, the client's own keys |
| `src/main/gamewin.js` | the games: one per account, crash/hang/memory guard, auto relog, rejoin, the tab's menu |
| `src/main/quick.js` | the quick bar's rules: kinds of button, hotkeys, which buttons over which game |
| `src/main/tools.js` | the studio: runs the farm's studio server (from the farm folder, or the pack, fenced), its pages as tabs |
| `src/main/studiopack.js` | (v0.19) the farm's studio as a pack: fetched from the farm's GitHub, each file checked, swapped in whole |
| `src/main/fitstore.js` | the drawn body's fits, kept once for every account |
| `src/main/accounts.js` | accounts and their encrypted passwords |
| `src/main/addons.js` | the add-on manager: list/address/file/pasted, a look before one goes in, kept copies, updates, per-account storage, each add-on's key |
| `src/main/addsource.js` | what was pasted or dropped: bookmarklets, GitHub/GitLab pages to raw files, a web page told from a script, the look at the code |
| `src/main/userscript.js` | reads userscript headers and `@match`, and wraps a userscript with its GM_ functions |
| `src/main/compat.js` | the update check: reads the game's functions, compares versions, ranks the add-ons |
| `src/main/logbook.js` | console errors, crashes and events per account, and which add-on each error came from |
| `src/main/report.js` | the bug report, and the name/number hiding |
| `src/main/hosts.js` | the game's sites and finding its newest version |
| `src/main/hub.js` | a player-hosted chat server's rules: who's in, asks to join, channels, lines, bans, moderators |
| `src/main/servers.js` | the servers this client hosts or is in: the handshake through the game, the direct connections, locked private messages, what's kept |
| `src/main/door.js` | (v0.14) the second way in: the host's door (a small locked web socket server) and a member's knock |
| `src/main/tunnel.js` | (v0.20) Cloudflare's quick tunnel to the door: cloudflared fetched from Cloudflare's GitHub on the host's say-so, checked against GitHub's checksum, run with a home of its own, restarted if it drops |
| `src/main/relay.js` | (v0.21) the player's relay (TURN): Cloudflare's with their own key (a pass asked for a day at a time) or their own server, its secret kept locked; given to the connections window before each new connection |
| `src/main/upnp.js` | (v0.14) asking the router to open the door's port (UPnP), and this home's address (STUN) |
| `src/net/` | the hidden window the direct connections live in (WebRTC), and `seal.js`, the second way in's lock |
| `src/main/translate.js` | (v0.15) translating chat on this computer: getting a language (checked by its fingerprint), the engine in a worker thread (at most three languages loaded), lines through English |
| `src/main/trkeys.js` | (v0.18) your own DeepL or Microsoft key, locked with the computer's safe storage |
| `src/launcher/i18n.js`, `src/launcher/i18n/` | (v0.18) the client's own words in the game's seven languages (`tools/words.js` checks every list has them all; `tools/words-pack.js <code> --missing todo.json` lists what a language still needs, `tools/words-pack.js <code> parts.json…` writes its list; `electron . --langshots <folder> de,fr` takes pictures of Home in each, and says if anything runs over) |
| `src/translate/` | (v0.15) Mozilla's Bergamot translator, unchanged (`engine/`, MPL-2.0, see its [NOTICE](src/translate/NOTICE.md)), our starter for it, the language list (Firefox's, made by `tools/models.js`) and names (`langs.js`); (v0.17) the language spotter (`detect.js`, with Firefox's fastText in `fasttext/`) and the online translator (`online.js`) |
| `src/launcher/chattr.js` | (v0.15) translated lines in the chat panel |
| `src/main/mediafind.js` | a film's own file from a RedGIFs, Pixeldrain or archive.org link |
| `src/launcher/media.js` | what a link is (picture, film, a tube site's player), and which sites show at once |
| `src/game/preload.js` | the bridge in each game page: runs first, puts the helper and the add-ons in at the right moment |
| `src/game/agent.js` | the helper inside the game page: watches (never changes) the game, keeps frames coming when it's hidden, measures add-on costs, carries menus and web requests, signs in and rejoins when asked, the quick bar's doors, add-ons' pages for the Farm page |
| `src/launcher/` | the client's window: the tab strip, the quick bar, Home (accounts, Farm, add-ons, quick bar, studio, health, update check, bug report, settings), and the bar over a popped-out game |
| `docs/` | the v0.2 plan, and the page API for add-ons |
| `src/catalog.json` | the add-ons it knows by name, with their real addresses |
| `mobile/`, `android/` | the phone app: its home screen, and the Android side (game windows, saved passwords, the small window). See [docs/ANDROID.md](docs/ANDROID.md) |
| `mobile/src/chat*.`, `nodeshim.js` | (v0.14) the chat on a phone: the desktop's chat panel and its chat and server code (packed by tools/build-mobile.js) on a stand-in for the computer's files |

Ground rules:
- The game always comes from its own site, unchanged.
- Nothing is sent anywhere by itself.
- Passwords are only the player's own, typed by them, locked by the system (Windows, the Mac's keychain, a Linux keyring).
- The client watches the game; it doesn't change how the game plays. (The one thing it does: keep frames coming to a
  game nobody is looking at.)
