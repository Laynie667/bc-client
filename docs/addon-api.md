# Showing your add-on on the client's Farm page

Inside BC Client, every game page has `window.__bccAgent`. It is frozen and can't be replaced. In a plain browser it
isn't there, so always check for it first. Three calls let an add-on show itself on the client's Farm page and send
desktop alerts:

```js
const A = window.__bccAgent;
if (A && A.provide) {
  A.provide("MyAddon", {             // id: letters, digits, _ . - (up to 40)
    name: "My Add-on", version: "1.2.0",
    acts: [["refresh", "Refresh now"]],                    // buttons: [name, label]
    state: () => ({                                        // a little status, as cards of rows
      badge: "on",
      cards: [{ title: "Status", kind: "ok", rows: [["Mood", "happy", "ok"], ["Count", "3"]], note: "small print" }],
    }),
    settings: () => [                                      // what can be changed from the client
      { key: "enabled", type: "bool", label: "On", value: true, group: "Main", help: "…" },
      { key: "mode", type: "choice", label: "Mode", value: "soft", choices: [["soft", "Soft"], ["hard", "Hard"]] },
      { key: "level", type: "number", label: "Level", value: 2, min: 0, max: 5 },
      { key: "name", type: "text", label: "Pet name", value: "pet" },
      { key: "reset", type: "button", label: "Reset" },
      { key: "strict", type: "bool", label: "Strict", value: true, locked: true, why: "your keyholder locked it" },
    ],
    set: (key, value) => ({ ok: true }),                   // or { ok: false, why: "…" }; may return a promise
    act: (name) => ({ ok: true }),
  });
  A.changed("MyAddon");                                    // something moved: send the status again soon
  A.notify("MyAddon", { title: "Milked", body: "…", kind: "info", important: false, tag: "milk" });
}
```

## Rules

- **What you hand over is yours to choose.** Keep anything private out of it: logs, diagnostics, other people's
  details. The client keeps none of it on disk. It lives in memory and is gone when the game closes.
- **`set()` is the only way in.** The client calls it when the player changes a setting on the Farm page, and nothing
  else calls it. Check the change as you would in your own panel. Mark locked settings `locked: true` with a `why`.
  The client refuses those before they reach you, and shows the reason. Your own `set()` should refuse them too.
- **Values are checked first.** Numbers are clamped to `min` and `max`. A choice must be one of its `choices`. Text is
  cut to 400 characters.
- **Sizes have limits.** Up to 16 cards of 40 rows each, 200 settings and 12 buttons. Longer text is cut.
- **The status is read every couple of seconds.** It is only sent when it changes. Call `changed()` to send it
  sooner. Keep `state()` and `settings()` cheap.
- **Alerts.** Each add-on can send at most 8 a minute. Sending an alert with the same `tag` as an earlier one replaces
  that one in the list. An alert reaches the desktop when the player isn't looking at that game, or always when it is
  marked `important` (unless the player turned that off). The player can mute your alerts, or keep what they say off
  the desktop.
