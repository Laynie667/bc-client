# Player-hosted chat servers, and chat translation (plan, Dec 28)

## Servers: instant messages, pictures, films

Anyone can host a server from their own client, like a Discord server that lives on the host's computer. Members
join with the host's OK, talk in channels and private messages, share pictures and films, and watch together.

### How people connect (peer to peer, introduced through the game)

- **The host's client is the server.** It keeps the member list, the channels and the message history, and it
  holds messages for members who are away until they come back.
- **Connections are direct (WebRTC), client to client.** No port to open on the router, no address to hand out,
  nothing to download. The two clients find a way through their routers with a public "STUN" helper, which only
  tells each one its own outside address.
- **The game does the introductions.** A connection needs a short handshake (an offer and an answer). It goes
  through Bondage Club itself: a hidden message when you're in the same room as the host, or a beep when you're
  friends both ways. The client hides those from the game's chat and beep list. Because the game delivered it,
  the host knows the member number is real: no passwords, no accounts.
- **Joining:** a member asks (from the host's profile in the room, or with an invite they were given); the host,
  or a moderator, sees the ask with the name and member number and lets them in or not. The host's BC blacklist
  counts as a ban.
- **What can't connect directly:** some networks (strict phone carriers, some workplaces, homes far apart or
  sharing one address) block direct connections. Those have a relay (0.21, either side's own) and a second way in
  (0.14: the host's door, or 0.20: Cloudflare's tunnel to it).

### Inside a server

- Channels the host makes (#general to start), each with who may read and post.
- Roles: host, moderators (let people in, kick, ban, delete lines), members.
- Private messages between members, locked end to end (the host's client passes them on but can't read them).
- History kept by the host for as long as the host sets (30 days to start), sent to members as they come back.
- Shows in the chat panel as a tab per server, beside the game's rooms; the same colours, search and log.

### Pictures and films

- **By link:** the visor's trusted hosts open right in the chat (pictures shown, films playable); any other link is
  shown as a plain link until you click it.
- **Watch together:** a film in a channel can be watched in step; play, pause and skip follow whoever started it.
- **Your own files:** sent straight from your computer to the people watching, while you're online. The host
  decides whether the server keeps copies (off to start; on, with a size and time limit), and each sharer decides
  for their own files (live only, or kept).

### Order

1. **Text:** host a server, join with the host's OK, channels, history, away messages, moderators, private messages.
   (Done in 0.10.0.)
2. **Links:** pictures and films by link, watch together. (Done in 0.11.0: the trusted-site list and link rules are
   the visor's; YouTube's player needs the app's id as its Referer to play in a file page, as YouTube asks of apps.)
   0.12.0 widened it: more film sites and kinds, archive.org and Pixeldrain lists to pick from, link start times, and
   YouTube and Vimeo kept in step through their players' own messages (src/launcher/players.js).
   0.12.1, from a live test: a steerer's own play and jumps are no longer swallowed (the film's own player matched its
   moves by count, and quick seeks fold into one), the film box folds to a strip (and by itself when a film ends), and
   a busy room no longer swaps out an open list or half-typed text in the panel.
3. **Own files:** sharing from your computer, the host's keep-or-not setting, each sharer's own. (Done in 0.13.0.)
   The file stays where it is; this client remembers what it shared (servers/shares-<account>.json) and only reads
   it when asked. Its line carries the name, size and kind this client checked (by the file's first bytes, not its
   name) and a little JPEG picture made by the panel. Pieces of 128 KB go over a second data channel ("bccf",
   binary, beside the text one), pulled by whoever opens it, 8 at a time: member to host, host to the sharer, the
   sharer's pieces back the same way (the host only passes on pieces somebody asked for). With "keep copies" on and
   the sharer's yes, the host's client fills its own copy (servers/store/) and serves from it; copies go after the
   host's days, oldest first past the host's room. Each opener keeps a cache (servers/cache/, cleared after 14 days)
   and checks a finished file's first bytes again. An older client on the other end gets "update to 0.13" instead.
4. **The second way in** (port or tunnel), and phones: the server list on the phone, an outbox that sends when the
   server's back, Android staying connected in the background, iPhone only while on screen. (Done in 0.14.0.)
   The door is a WebSocket server in the host's client (src/main/door.js, its own small RFC 6455 side, path /bcc),
   offered only to a member whose offer carries a one-time key (`x`, ECDH P-256): the answer then carries the door's
   addresses (`w`) and the host's one-time key. A member whose straight connection hasn't opened after 8 seconds (1.5
   once the door has worked) knocks with a two-minute ticket, and everything after is sealed (src/net/seal.js:
   AES-GCM, the key from both one-time keys through HKDF, counters for nonces, a wrong seal closes it). UPnP asks the
   router for the port (renewed every 30 minutes, taken back on stop), STUN tells the home's address, a shared
   (CGNAT) address is spotted and said. An old client never sees a door. The outbox keeps up to 50 lines per server
   and sends 8 at a time once it's back. Phones run the same code (see docs/ANDROID.md).
   **0.20.0:** Cloudflare's quick tunnel, for hosts whose internet shares one address between homes (a live test:
   a host behind CGNAT and a member far off never met directly, and the door couldn't be reached). The
   host ticks it under A second way in; src/main/tunnel.js fetches cloudflared from Cloudflare's GitHub releases on
   the host's say-so (the API's `digest` must be a sha256, the file's address must be Cloudflare's own, the size sane;
   streamed to a .part file and kept only if the sha256 matches; a Mac's .tgz unpacked after the check), and runs
   `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>` with a small environment and a HOME of its own,
   reading the trycloudflare.com address from its output, restarting with backoff (5 s, 15 s, 1 min, 5 min) if it
   stops. A new quick tunnel's name isn't routed (or in DNS) at once: in the live test it took from about 2½ minutes
   to over 6, and a resolver asked too early caches the NXDOMAIN (trycloudflare.com's SOA minimum is 60 s, but this
   PC kept saying "not found" for 2½ minutes). So the address is held ("publishing") till a request straight to
   Cloudflare's front door, by its IP with the tunnel's name as SNI and Host, gets the door's own 404 "BC Client"
   (Cloudflare says 530 before then); nothing looks the name up meanwhile. Unrouted after 8 minutes, cloudflared is
   restarted for a new name. A knock in that time gets `wt: 1` in the answer (no `w`), and the member's `cant` is
   "tunnel". In tunnel mode the door binds 127.0.0.1, no UPnP or STUN is asked, and the answer's `w` holds only
   `wss://<tunnel>/bcc`; the seal is unchanged, so Cloudflare passes only sealed bytes. Also: the host keeps knocks
   (offer seen → "connecting", the door → "trying your second way in", then gone on hello or "failed" with a reason
   for 15 minutes), the window is told of each (a note on screen; asks from any account get one too, and both count
   on the server's button with a 🔔); a member whose knock fails is told why (`cant`: "direct", "door" or "nodoor")
   with what would help; and the detached chat window may now ask for the door's settings (it showed the door off
   and couldn't change it).
   **0.21.0:** a relay (TURN), the steadier way for homes that can't meet directly; the tunnel and the door stay as
   other ways in. src/main/relay.js keeps one per client: off, Cloudflare's relay with the player's own TURN key,
   or any TURN server (up to four `turn:`/`turns:` addresses, never port 53, with a user name and password). The key
   secret or password is locked with the system keyring (safeStorage; not kept if it can't be) and shown only by its
   last four letters. For Cloudflare the client POSTs `{"ttl":86400}` to
   `rtc.live.cloudflare.com/v1/turn/keys/<id>/credentials/generate-ice-servers` with the secret as Bearer, keeps the
   pass till two hours before it runs out, and takes three of its addresses (turn 3478 UDP and TCP, turns 443); a
   refused key is said on the panel and Cloudflare isn't asked again for five minutes (a test asks at once). Before
   each new connection (a member dialling, a host taking an offer) servers.js gives the connections window the STUN
   helpers plus the relay (`ice`, only when the list changed); WebRTC still tries direct first and uses the relay
   only when that won't meet. One side's relay is enough: the other side's client reaches it from its own. On open
   the window says which way it went (`path`, from the selected candidate pair: "relay" if either end's candidate
   is a relay), shown as 🛰 beside the host's number. "Test it" (`probe`) has the window ask the relay for an
   address of its own with `iceTransportPolicy: "relay"` and reports how it reached it (UDP, TCP or TLS) or why
   not; nothing else is sent. Phones join through the other side's relay; setting one is on a computer for now.

## Translating chat

- **In the chat panel:** lines in other languages shown in yours, the original a hover away; optionally, what you
  type turned into the room's language before it goes.
- **On your own computer:** Mozilla's free translator (the one in Firefox). It runs inside the client, offline,
  and no chat leaves your computer. Each language is a one-time download of about 15 to 40 MB, fetched when you
  turn that language on.
- **Online services** (DeepL, Google): only if you turn one on and give your own key, since every line would go
  to them.
- **The client's own words** in other languages come after. Add-ons' words are harder: many draw straight onto the
  game's picture, so only some of them could be translated.
- Desktop first; phones later (the translator is heavy for a phone).

**Done in 0.15.0 (Dec 29-30):** lines in other languages shown in yours, on your own computer (Mozilla's Bergamot
translator, 10 languages to and from English, each one fetched only when you click Get; a click on 🌐 shows the
original). **0.16.0 (Dec 30):** what you type, in the language picked for whoever it goes to (suggested from what they
write). **0.17.0 (Dec 30):** online by default (Google; Laynie: "since BC is a online game, why would we need it to work
offline for the chat?"), Firefox's language spotter (58 languages to pick from, any language Google knows read), the
on-computer choice moved to Firefox's own newer files, and phones. **0.18.0:** your own DeepL or Microsoft key (Google
standing in when it can't), and the client's own words in the game's seven languages, starting in the game's. **0.19.0:**
the farm's studio (outfit studio, map studio, trance editor) as a pack anyone can turn on, downloaded from the farm's
GitHub and run fenced (Node's permission model: its own folder and its save folder only, no other programs).
