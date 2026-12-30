// (v0.9) The chat in a window of its own: the same panel as the one docked beside the game, for every open account.
/* global document, bcc, createChatPanel, BccI18n */
"use strict";
(async () => {
  const panel = createChatPanel(document.getElementById("chat"), { mode: "window" });
  bcc.onChange((s) => { S = s; BccI18n.follow(S); panel.refresh(); });
  try { S = await bcc.ask("state"); } catch (e) { S = null; }
  BccI18n.follow(S);   // (v0.18) the client's language
  panel.refresh();
  panel.focus();
})();
