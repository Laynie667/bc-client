// A game (or a studio page) popped out into a window of its own: its bar on top, the page under it.
/* global S, bcc, drawQuick, drawToolBar, watchStage, $, document, location */
"use strict";

const acct = new URLSearchParams(location.search).get("id") || "";
const draw = (force) => { if (!S) return; if (acct.startsWith("tool:")) drawToolBar($("#quick"), acct); else drawQuick($("#quick"), acct, { popped: true, force }); };
bcc.onChange((s) => { S = s; draw(false); });
bcc.onTabs((t) => { if (S) { S.tabs = t; draw(true); } });
bcc.ask("state").then((s) => { S = s; draw(true); });
const restage = watchStage();
document.fonts && document.fonts.ready.then(() => restage && restage());
