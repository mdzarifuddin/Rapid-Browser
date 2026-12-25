# Rapid Browser

A browser for Windows (Chromium, Electron 45) and Android (GeckoView, the Firefox engine) with built-in ad blocking, adult-site blocking, a VPN, a download manager and separate profiles.

Download from the releases page: https://github.com/mdzarifuddin/Rapid-Browser/releases
- Windows: `Rapid-Browser-Setup-<version>.exe`
- Android 8 or newer, 64-bit ARM: `Rapid-Browser-<version>-android.apk`. See [Android](#android).

Both apps update themselves from those releases.

Last updated: 22 December 2026, version 0.1.1.

## What is new in 0.1.1
- Automatic updates for Windows and Android, with a note at the top right.
- Every start is fresh: last time's tabs do not come back unless you turn that on.
- VPN over Tor can change country every 5 minutes, or stay fixed.
- Print preview like Chrome's.
- "Add to Chrome" works on the Chrome Web Store itself; store extensions update by themselves.
- Profile backup and restore, and bookmarks and passwords to and from other browsers.
- Pop-ups that sites open by themselves are closed unseen, and a list of 49,000 more annoyance rules (newsletters, cookie notices, chat boxes).
- Text can be selected, copied and right-clicked on every site.
- Drop a link on the bookmarks bar or the star to bookmark it.
- Pages start loading sooner; picture blur is off by default.

## What is done (Windows)

### Blocking and safety
- **Ads and trackers**: banners, promoted posts, pop-ups and video ads (EasyList and uBlock rules, updated daily), plus your own filters.
- **Paid parts inside YouTube videos** are skipped, using times from the SponsorBlock community. More kinds can be turned on in Settings.
- **Adult sites are always blocked.** There is no switch, allow list or PIN that opens them. Checks, in order:
  1. about 83,000 listed sites, including the 1,000 most visited
  2. words in the address, and endings such as `.xxx`
  3. the Cloudflare family filter, for sites on no list
  4. words on the page itself
  - The same checks apply with the VPN on, in private windows, to downloads, and to pages opened through Google Translate, web archives or web proxies. SafeSearch is forced on Google, Bing, DuckDuckGo, Brave and Yahoo.
- **Naked pictures and videos can be blurred** by a model that runs on this PC. It is **off by default** (pages load faster without it); turn it on in Settings, Family protection. Turning it on needs no PIN; turning it off or copying blurred pictures does.
- **Trust sign** in the address bar: green shield for well-known sites, lock for other encrypted sites, red warning for look-alike or unencrypted ones.
- HTTPS first, tracking codes removed from links, permission questions per site, encrypted cookies, sandboxed pages, no Node access from pages, hardened app file.

### Pop-ups and copying
- **Pop-ups a site opens by itself** (newsletter, sign-up, offers, "allow notifications") are hidden before they are drawn, and the site's own close button is pressed behind the scenes, so the page carries on as if you had closed it. Scrolling is unlocked again if the site locked it. Boxes you open yourself, sign-in boxes, captchas and boxes with no close button are left alone. Settings, Ads and privacy, **Close pop-ups that sites open by themselves** turns it off. It follows the shield, so a site with ads allowed also keeps its pop-ups.
- Fanboy's Annoyance List is added to the ad rules: cookie notices, newsletter boxes, chat and social widgets.
- **Text on any site can be selected, copied and right-clicked**, even where the site blocks it. The site's copy, selection and right-click blockers are skipped on ordinary text, and copying gives the text itself, not an added "Read more at…". Typing fields and web apps that handle copying themselves (Google Docs, Drive, Gmail, Figma, Notion, Office, Slack, Discord and similar) are left as they are.
- Sites that require an account (they send you to their sign-in page) still need one; Rapid does not get around sign-ins.

### Passwords and permissions
- Rapid offers to save a sign-in after it worked, then fills it in and signs in by itself (once per site after each start, so a wrong password does not loop).
- The PIN is asked once after each start and after Windows was locked. Seeing, copying or deleting a password always needs it. The first save makes you create the PIN.
- Passwords are encrypted by Windows for your Windows account and stay on this PC. They are filled only into the exact site, over an encrypted connection, never into frames. Deleting the PIN file makes them unreadable instead of open.
- Camera, microphone, location and notification answers are remembered per site. Cut them later from the site sign in the address bar or Settings, Site permissions; a running camera stops at once.

### VPN
- **Free, Tor**: one click, no account. Two ways:
  - **Change every 5 min** (the default): moves to another fast country (US, Germany, Netherlands, France, UK, Sweden, Switzerland, Canada, Singapore, Japan) every 5 minutes, without restarting Tor, so pages never pause. Countries that answer fastest are chosen more often; one that does not answer is skipped for 30 minutes. The panel shows a countdown and **Change now**. Sites you are signed in to may ask you to sign in again after a change.
  - **Fixed**: stays on one country (the current one when you switch, or the one you pick).
- **My VPN service**: open a WireGuard file from Proton VPN, Mullvad and others. Faster. The key is stored encrypted.
- The toolbar shows the connected country; the panel shows the country and the address that sites see.
- If the tunnel drops, pages stop instead of using your real address. Site names are not looked up outside the tunnel, and video calls cannot reveal the real address.

### Downloads
- Up to 16 connections per file. It starts with 8, adds more only when that is faster, and uses fewer when a server refuses.
- Pause and resume, also after a restart or many days later. An expired link is renewed by itself when possible; otherwise click the download again on its page and it carries on.
- Carries on by itself after the internet comes back. Checks that the file on the server is still the same one.
- **Videos** from YouTube, Facebook, X and many other sites: a small download icon on the video opens a popup with every resolution (best first) and MP3, then shows the progress right there. The toolbar icon offers the same plus M4A.
- **YouTube playlists**: save the whole list in its own folder, best quality, 720p or MP3. Two videos are saved at a time and the rest wait, also after a restart. Up to 500 videos; private and removed ones are left out.

### Updates
- Rapid looks for a new version 20 seconds after it starts and then every 4 hours, and downloads it in the background.
- When the download is done, a small note appears at the top right of each window: **Restart now**, **Later** or the X. A closed note does not come back for that version. If you don't restart, the new version is installed the next time Rapid closes.
- Settings, About shows the version and has **Check for updates**.
- New versions come from the GitHub releases of `mdzarifuddin/Rapid-Browser`, which must stay public. The copy installed before auto update existed (the first 0.1.0) has no updater: install the next version once by hand.

### Backup and moving
- Settings, **Backup and move**: one file with the profile's bookmarks, history, saved passwords, site permissions, extension list and settings, locked with a password you choose (scrypt and AES-256-GCM). Restore it on this or another PC: it adds to what is there and deletes nothing, and extensions download again from the store. Site sign-ins (cookies) are not included.
- For other browsers: bookmarks as an HTML file, passwords as a CSV file in the format Chrome, Edge, Brave and Firefox import. Passwords CSV files from those browsers (and Bitwarden) can be imported too. Anything with passwords needs the PIN.

### Speed
- Well-known sites (about 34,000) open without waiting for the family DNS check; other sites are checked once a week and the answer is remembered between starts. Measured on the development PC, a page's request now starts after 4 to 20 ms instead of 50 to 70 ms; on slow networks the old wait could reach 2.5 seconds, or 8 with the VPN on.
- While you type an address, and the moment you press a link, Rapid already connects to that site.
- Blur is off by default, so pictures show at once.

### Everyday use
- Every start is fresh: the tabs from last time do not come back. Settings, Search and start, **Reopen my tabs at start** turns that back on.
- New tab page laid out like Brave's: ads blocked, clock, recently visited sites above the search box. The toolbar follows Brave's order too. The name, logo and background are Rapid's own.
- Every menu entry and setting has an icon, the right-click menu included.
- **Print preview** (`Ctrl+P`, the menu, or a site's own print button): the pages beside the choices, as in Chrome. Printer or Save as PDF, pages (such as `1-5, 8`), copies, portrait or landscape, colour or black and white, paper size, pages per sheet, margins, scale, two-sided, headers and footers, background graphics, and the Windows print dialog for anything else.
- Tabs, pinned tabs, reopen closed tabs, private windows, find in page, zoom (`Ctrl` with `+`, `-`, `0` or the mouse wheel), light and dark mode.
- Live search hints and recent searches. Several profiles, each with its own sign-ins.
- Bookmark import from Chrome, Edge, Brave, Firefox or a file. The bookmarks bar is filled with as many whole bookmarks as fit, the most used first, and the rest are under the three dots. `Ctrl+Shift+B` shows or hides it.
- Page translation to English. Volume and speed remembered for each site. Double-click the sides of a YouTube video to move 10 seconds. Picture in picture with `Alt+P`.
- Bookmark folders start closed, show how many bookmarks they hold, and remember which ones you opened. Site logos are fetched from the sites themselves, so they are there before the first visit.
- **Drag a link to bookmark it**: drop a link from any page on the bookmarks bar (it lands where you drop it) or on the star. An empty bar says so.
- **Drag to rearrange**: bookmarks on the bar, and bookmarks and folders on the Bookmarks page (drop on a folder to put them inside). Once you drag something on the bar, it keeps your order instead of the most used first.
- **Chrome extensions straight from the Chrome Web Store**: click Add to Chrome (the store shows "Add to Rapid Browser") on the store page, confirm, done. Pasting a store link on the Extensions page also works. Store extensions update by themselves at start and every 5 hours.
- Extension icons sit on the toolbar, up to six. Drag one to move it, or drop it on the extensions button to put it away; it stays installed, and the pin in the extensions panel brings it back.
- An address you open always wins, even when the page you are leaving moves itself along at that moment, as TikTok does.
- **Memory**: tabs sleep after 10 minutes, at most 6 stay awake (3 when the PC is short of memory), and the picture checker starts only when there are pictures. Measured once each on the development PC:

  | | Before | After |
  |---|---|---|
  | New tab only | 776 MB | 277 MB |
  | Eight sites open | 1574 MB | 1472 MB |
  | The same, 5 minutes later | 1564 MB | 1311 MB |

- Closing: the engine sometimes stayed in memory for over 30 seconds after the window closed (1 of 5 tries). It is now ended within about 5 seconds.

## Android

### Done, and tried on an emulator
- Ads and trackers blocked by uBlock Origin, which installs itself. Adult sites always blocked by the same lists and rules as on Windows, also with the VPN on. With blur turned on (it is off by default), unchecked pictures stay blurred until the model on the phone clears them.
- Bookmark import from a file, folders closed at first, bookmarks bar filled with whole items and the rest under the three dots, real logos, light and dark mode.
- Hold and drag to rearrange bookmarks (on the bar and in the list) and extensions (in the list). The order is remembered.
- Passwords encrypted and behind a PIN, automatic sign-in after a restart, screen hidden from screenshots. Permissions remembered and removable.
- Profiles, private tabs, search hints, recent sites above the search box, translation to English, save as PDF.
- Downloads with up to 16 connections. Pause, resume and carrying on after the app was killed gave files identical to the original.
- YouTube: small download icon on the video, qualities from 144p to 2160p and MP3, double tap to move 10 seconds, full screen, small window, sound in the background.
- VPN over Tor with the country shown. Extensions from Mozilla's store (tried with Dark Reader).
- Memory: 934 MB in total with eight heavy sites open, measured once.

### Written but not tried yet
- Everything on a real phone. The emulator ran the same code built for a PC processor.
- A WireGuard file, skipping sponsored parts, volume remembered per site, pinch zoom, downloading a whole playlist to the end (the choices are shown correctly).
- How many nude pictures the blur misses, and signing in with real accounts.

### Updates inside the app
- Rapid checks the same GitHub releases 20 seconds after it starts and every 4 hours, downloads the new APK in the background and checks it is the same app, a newer version and signed with the same key. A note at the top right offers **Install** or **Later**; Settings has **Check for updates**. Android itself always shows its install screen, and the first time asks to allow Rapid to install apps. This has not been tried yet, because no newer release exists so far.

### Not possible or not done
- Not in the Play Store; Android asks before installing from a file.
- YouTube sometimes asks to "confirm you're not a bot", mostly with a VPN on.

### Building it
- Needs JDK 17 or newer and the Android SDK. `sh android/b.sh :app:assembleRelease` builds for phones; add `-Pemulator` for a PC emulator. Output goes to `%LOCALAPPDATA%\RapidAndroidBuild`.
- The signing key is outside the project, in `.rapid-android` in the Windows user folder. **Back that folder up**: without it, new versions cannot be installed over the old one. Never share it.

## What is not done (Windows)
- **Code signing.** Windows SmartScreen warns when the installer runs, until a paid certificate is added.
- **Netflix, Spotify and other protected (DRM) playback**, which needs a Google Widevine licence. Such video cannot be downloaded either.
- Live password sync between PCs (a backup file moves them instead), a phishing site list, and third-party cookie blocking.

## Known limits
- No browser can block 100% of ads or adult sites, or promise that nobody can ever hack or track you. New sites appear daily; the later checks catch many of them.
- Adult blocking works only inside Rapid. Another browser on the same PC is not covered. For the whole PC or home, set the router's DNS to `1.1.1.3`.
- Because adult blocking has no override, a normal site blocked by mistake can only be fixed in the code: add it to `NOT_ADULT` in `src/shared/family.ts` for a list mistake.
- The blur model makes mistakes. On 160 everyday photos it blurred 4 wrongly. How many nude pictures it misses has not been measured.
- Tor is slow, and some sites refuse it. A VPN hides your address, not who you are on sites you sign in to.
- Saving videos is against the terms of YouTube and some other sites. Save only what you have the right to keep. Sites change often, so a video may fail until the tool updates.
- Password filling covers ordinary and two-step sign-in forms, and is tested on a local test site. Unusual forms may need typing. Someone who can run programs under your own Windows account can still get at the passwords, as in other browsers, so lock Windows when you leave.
- Some Chrome extensions do not fully work.
- Signing in to Google, Facebook and others has not been tested with a real account. The sign-in pages open.

## Commands
- `npm install`, then `npm run dev`: build and open the browser
- `npm test`: rule and storage tests
- `npm run test:e2e`: drives the real browser beside the screen, needs internet
- `node scripts/update-lists.mjs`: refresh the block lists shipped with the app
- `node tests/e2e/memory.mjs`: measure memory use
- `npm run dist`: create the Windows installer in `dist/`
- `npm run release`: publishes one GitHub release `v<version>` with the Windows installer (its `.blockmap` and `latest.yml` included) and `Rapid-Browser-<version>-android.apk`, so both apps update themselves. Raise `version` in `package.json` first; the Android version follows it. Needs a `GH_TOKEN` environment variable with a token that can write to the repository, and the Android signing key in `.rapid-android`; it builds the APK first and publishes nothing if that fails.
- `node tests/e2e/update.mjs`: checks the update note with a pretend version
- `node tests/e2e/print.mjs`, `backup.mjs`, `droplink.mjs`, `popups.mjs`, `copytext.mjs`, `vpnrotate.mjs` and `webstore.mjs`: print preview, backup and restore, dropping links, pop-up closing, copying text, VPN country changes and installing from the store (the last two need internet)

## Layout
- `src/main`: windows, tabs, profiles, blocking (`protection.ts`), `vpn.ts`, `downloads.ts`, `video.ts`, `passwords.ts`, `updater.ts`, `print.ts`, `backup.ts`, PIN, extensions
- `src/preload/page.ts` and `parts.ts`: run isolated in each page: blur, ad hiding, pop-up closing, copy unblocking, print button, sponsor skipping, video button, translation
- `src/renderer`: toolbar, settings and other built-in pages, and the picture classifier
- `src/shared`: rules with no Electron code, unit tested
- `android`: the Android app (`Updater.kt` for its updates); `android/ext` holds the part that runs in pages
- `scripts/release.mjs`: builds and publishes a release for both apps
- `resources`: bundled lists and VPN programs
- `vendor/unzip`: small replacement for `adm-zip`, which has known security holes
- `build/logo.svg`: the logo; `build/icon.png` is drawn from it

## Before selling or publishing
- SponsorBlock data is CC BY-NC-SA 4.0: non-commercial use only without permission.
- EasyList, Fanboy's Annoyance List and uBlock filters are GPL/CC BY-SA. Known sites: Majestic Million, CC BY 3.0.
- Adult lists: StevenBlack/hosts and 4skinSkywalker (MIT), Bon-Appetit/porn-domains (CC BY-SA 4.0, so `adult-extra.txt` is too).
- Tor (BSD) and wireproxy (ISC) ship with the app; their licences are in `resources/vpn`. "Tor" is a trademark of the Tor Project, which does not endorse this app.
- yt-dlp and FFmpeg (GPL build) are fetched on first use from their official GitHub releases and checked before running.
- Android: uBlock Origin and youtubedl-android are GPL 3, so the Android app as a whole must be offered under GPL 3 with its source. GeckoView is MPL 2.0.

## Changelog

### v0.1.2 (2026-12-25)
- Security: the blocked and error/problem pages render an attacker-controlled URL from
  their query string yet received the full IPC API; they are now limited to a
  `go` / `http:continue` allowlist.
- Security: fixed the navigation guard that treated an empty tab URL (a fresh
  `about:blank` popup) as internal, which could let a blank popup reach `rapid://`,
  `file://` or `chrome://`. Only a real `rapid://` URL is internal now.
- typecheck + build + 22 unit tests green.
