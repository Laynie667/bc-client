# BC Client on iPhone and iPad

The iPhone app is the Android app's twin: the same home screen, the same accounts kept apart (iOS 17 or later), the
same add-ons loaded before the game, saved passwords in the phone's own keychain. It loads the official game from the
game's own site, like the desktop.

## Getting it on your phone

Apple only lets apps from its App Store, or apps signed for your own phone, run on an iPhone. The BC Client isn't in
the App Store, so you sign it for your phone yourself with a free sideloading tool. It's done from a computer, once,
then refreshed now and then.

1. Download `BC-Client-…-ios-unsigned.ipa` from the latest release (or a run's Artifacts on the iOS workflow).
2. Install a sideloading tool on your computer and follow its own steps to put an `.ipa` on your phone:
   - **Sideloadly** (Windows or Mac): plug the phone in, drop the `.ipa` on it, sign in with your Apple ID.
   - **AltStore** or **SideStore**: an app on the phone that signs and refreshes for you.
3. On the phone: Settings → General → VPN & Device Management → trust your Apple ID's profile. On iOS 16 and later,
   also Settings → Privacy & Security → Developer Mode → on (the phone restarts).

**With a free Apple ID** an app signed this way runs for **7 days**, then needs signing again (AltStore and SideStore
do it by themselves while your computer's around; with Sideloadly, drop the `.ipa` on it again). A free Apple ID
also allows only 3 sideloaded apps at once. A paid Apple Developer account makes it a year.

Your Apple ID is only ever given to the sideloading tool, never to the BC Client.

## What's different from Android

- **In the background.** iOS pauses apps a little while after you leave them. A game you keep connected stays
  connected as long as iOS allows, and signs back in when you come back to the app. A bot is best kept on a computer.
- **No small window** (picture in picture) for the game: iOS only gives that to videos.
- **Upright, like a handheld** (v0.22) works the same (Settings → "Which way up", or the ⋯ menu): the room on top, the
  chat docked under it with its big buttons and quick replies.
- **Alerts you can answer** (v0.22): whispers, beeps, private messages and your name come with a Reply (press and hold
  the alert, or pull it down). As with the chat, it only reaches the game while iOS still has it running.
- **No chat bubble**: floating bubbles are Android's.
- **Away** (v0.22): the away bubble and away note, for a game kept connected, as long as iOS keeps it running.
- **No battery page.** "The app's settings" opens the iPhone's own settings for the app (notifications and the like).
- **iOS 16** can't keep accounts apart: they share one sign-in. iOS 17 and later keep each account in its own space.
- **The chat** (v0.14, the ⋯ menu → Chat) is the same as Android's, but it only works while the app's on screen: iOS
  stops it when you leave the app, and it reconnects when you're back (lines you said meanwhile wait and go then).
