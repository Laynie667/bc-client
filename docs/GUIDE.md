# BC Client, step by step

Setting up your accounts and add-ons, with pictures. To install the client first, see
[Running it](../README.md#running-it) in the README (the installers are on the
[Releases page](https://github.com/Laynie667/bc-client/releases/latest)).

The pictures come from a test copy with made-up accounts ("Main" and "Alt"). The button to press next is ringed in
yellow. A Mac looks the same, except that its shortcuts use ⌘.

1. [Your first account](#1-your-first-account)
2. [More accounts](#2-more-accounts)
3. [Add-ons from the client's list](#3-add-ons-from-the-clients-list)
4. [Which account uses which](#4-which-account-uses-which)
5. [FUSAM](#5-fusam)
6. [Add-ons of your own](#6-add-ons-of-your-own)
7. [Good to know](#7-good-to-know)

## 1. Your first account

The client opens on **Home**, at the **Accounts** page. Press **Add an account**.

![The Accounts page with no accounts yet, and the Add an account button](guide/01-accounts-empty.png)

Give the account a name. The name is only for you (it's what its tab is called), so anything works: your character's
name, "Main", "Farm bot". Leave **Game site** on the usual one.

Everything under **Signing back in** is optional. Fill it in only if you want the client to sign you back in after a drop
or a crash. Then it needs your account name and password, which it locks with Windows (or the Mac's keychain, or Linux's
keyring). They never leave your computer. Leave both empty and you sign in yourself every time, the same as in a
browser. Press **Add**.

![The Add an account form with the name Main typed in](guide/02-add-account.png)

The account is on the list. Press **Open**.

![The account Main on the list, with its Open button](guide/03-one-account.png)

It opens in a tab of its own, on the game's own sign-in screen. Sign in there the way you always do. The client loads the
official game from the game's own site, the same as a browser.

The bar above the game shows which account this is, where it is (here, on the sign-in screen) and which add-ons loaded.
On its right are **Close**, **Pop out** (moves it into a window of its own) and **⋯** for more.

![An account's tab: the bar on top and the game's sign-in screen under it](guide/12-game-tab.png)

## 2. More accounts

Add each one the same way, with **Add an account**. Every account keeps its own storage, so you can be signed in on all
of them at once, each in its own tab. **Settings** changes an account later (its name, signing back in, and so on). The
**↑ ↓** buttons set the order of the tabs.

![Two accounts, Main and Alt, with the Settings button ringed](guide/04-two-accounts.png)

An open account gets more buttons: **Show** (go to its tab), **Pop out**, **Reload**, **Safe mode** (reload with no
add-ons) and **Close**. Popping a tab out, or putting it back, doesn't reload the game.

![Main open on the sign-in screen, with its Pop out button ringed](guide/13-account-open.png)

To move between tabs: **Ctrl+Tab** and **Ctrl+Shift+Tab**, or **Ctrl+1** to **Ctrl+8** (**⌘1** to **⌘8** on a
Mac). Click the **Home** tab to get back to these pages.

## 3. Add-ons from the client's list

Go to **Add-ons**. Further down the page is the client's own list of well-known add-ons. Press **Add** on the ones you
want.

![The client's list of add-ons, with BCX's Add button ringed](guide/05-addons-list.png)

What you've added shows at the top, under **Yours**. Tick which accounts use each one under **Used by**. In the
picture, Main uses all three and Alt only uses BCX.

![The Yours table: FUSAM, BCX and LSCG, with a Main and an Alt tick box for each](guide/06-addons-used-by.png)

A change takes effect the next time that account opens or reloads.

## 4. Which account uses which

You can also choose from the **Accounts** page. Each account lists the add-ons it uses. Press **Choose…** next to them.

![The Accounts page listing each account's add-ons, with Alt's Choose button ringed](guide/07-accounts-with-addons.png)

Tick the ones this account should load, then press **Save**.

![The Add-ons for Alt window with a tick box for each add-on](guide/08-choose-addons.png)

## 5. FUSAM

If you'd rather pick add-ons the way you always have, add **FUSAM** and tick it for the account. Then use FUSAM's
**Addon Manager** button, at the top of the game's sign-in screen (ringed in the picture of the game's tab above) and on
the game's main Preferences page.

An add-on can be both on FUSAM and in the client, like BCX in the pictures. If you switch it on in FUSAM, FUSAM's copy
loads and the client leaves its own copy off, so it never loads twice.

## 6. Add-ons of your own

Anything that isn't on the list goes in under **Add one of your own** on the **Add-ons** page. The box takes:
- the address of a script (`https://….user.js` or `….js`),
- a GitHub or GitLab page for one (the client uses the raw file),
- a bookmarklet, the `javascript:…` kind people paste into the address bar (the client reads out which script it loads).

Put it in and press **Look at it**.

![A GitHub page address in the link box, and the Look at it button](guide/09-add-by-link.png)

Before anything goes in, you see what it is: its name, version and author, where it comes from, its size, how it's kept
and updated, and which web addresses its code mentions. Anything worth knowing is pointed out too. In this picture, the
client spotted that the link was for an add-on already on its own list, so it adds it the list's way. Press **Add it**,
or **Cancel** if it isn't what you expected.

![The look before an add-on goes in: name, version, author, where it's from, size and addresses](guide/10-look-before-adding.png)

Two more ways in:
- **From a file…** picks a `.js` file on your computer. It's read fresh every time a window opens, so you can edit it.
  You can also **drop** a `.js` file, or a link, anywhere on the client's window.
- **Paste code…** is for a script somebody sent you as text. Paste it, press **Look at it**, then **Add it**.

![The Paste code window with a small userscript pasted in](guide/11-paste-code.png)

However it went in, tick which accounts use it, as in [step 3](#3-add-ons-from-the-clients-list).

Only add things you trust: an add-on can do anything in the game that you can.

## 7. Good to know

- **Safe mode** opens or reloads an account with no add-ons at all. Use it when an add-on stops the game from working.
- **Update check:** when the game puts out a new version, this page says which of your add-ons might be broken.
- **Health** shows memory, crashes, and how much time each add-on takes, for every open window.
- **Bug report** puts together what an add-on's author or the game's people need to fix something: versions, your
  add-ons, recent errors (and which add-on threw them) and crashes. Nothing is sent anywhere: you read it, change what you
  like, then copy or save it.
- Each account's add-on settings stay with that account.
