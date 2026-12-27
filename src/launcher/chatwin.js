// (v0.9) The chat in a window of its own: the same panel as the one docked beside the game, for every open account.
/* global document, bcc, createChatPanel */
"use strict";
(async () => {
  const panel = createChatPanel(document.getElementById("chat"), { mode: "window" });
  bcc.onChange((s) => { S = s; panel.refresh(); });
  try { S = await bcc.ask("state"); } catch (e) { S = null; }
  panel.refresh();
  panel.focus();
})();
