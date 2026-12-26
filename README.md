# Nook 🏠

A cozy, lightweight extension for Brave and Chrome.

- **Spaces**: one click opens a saved tab group (work, college, anything). It saves itself as you add or close tabs; close it and it waits, ready to reopen.
- **YouTube that remembers**: a ＋ Save button above every video title, and YouTube queues that survive closing the browser. One list you can drag around, or sort by newest, oldest or views. A 🗑 Bin catches anything you remove by mistake.
- **Movies**: search a movie on Google and Nook offers to save it. Tap one for its own page: poster, story, cast and pictures.
- **Alt+N** opens Nook as a big panel over whatever page you're on.

No account, and your data stays in your browser.

## Install
1. Download `Nook.zip` from [the latest release](https://github.com/harshmishra312/Nook/releases/latest) and unzip it somewhere it can stay, such as `Documents\Nook`.
2. Open `brave://extensions` (or `chrome://extensions`), turn on **Developer mode**, click **Load unpacked** and pick the `Nook` folder.
3. Open the `updater` folder inside it and double-click **Turn on auto-updates**.

From then on Nook updates itself: the updater checks GitHub when you sign in and every 3 hours, copies a new version into the folder, and Nook reloads itself. Your spaces, videos and movies stay. **Turn off auto-updates** removes it again.

Don't move the folder after loading it: the browser remembers Nook by its folder, so a moved copy starts empty (⚙ → Backup → Export first if you need to).

## Optional keys (free)
- **TMDB key**: more posters and scenes on movie pages. ⚙ → More posters & scenes.
- **YouTube Data API key**: view counts for every saved video. ⚙ → YouTube view counts.

Each key is personal: get your own instead of sharing one.

## Publishing a new version
Raise `version` in `manifest.json`, write `CHANGES.md`, commit, and push a tag such as `v1.6.0`. The release workflow packages `Nook.zip` and publishes it; everyone's updater picks it up.

## Credits
Movie details from Wikipedia and Wikidata. This product uses the TMDB API but is not endorsed or certified by TMDB.
