# AnyList for Mac

An unofficial native-feeling macOS desktop app for managing your [AnyList](https://www.anylist.com/)
shopping lists, recipes, and meal plan. Built with Electron on top of the
reverse-engineered [`anylist`](https://github.com/codetheweb/anylist) API library.

> This project is not affiliated with or endorsed by AnyList. It uses an unofficial,
> reverse-engineered API and may break if AnyList changes their backend.

## Features

- **Lists & items** — view all your lists, add items, check/uncheck, edit quantity &
  details, remove items, and "uncheck all". Adding an item reuses an existing
  checked-off item when possible, matching the official clients.
- **Recipes** — browse your recipe box, read full recipes (ingredients, steps,
  nutrition, source), and create / edit / delete recipes.
- **Meal plan** — a month calendar of your meal-planning events; add, edit, and
  remove meals, optionally linked to a recipe and a label.
- **Live sync** — changes made on your phone or the web app appear automatically
  (via AnyList's websocket), shown by the green sync indicator.
- **Native touches** — hidden-inset title bar, system fonts, automatic light/dark
  mode, and credentials stored in the macOS Keychain via Electron `safeStorage`.

## Install

### Homebrew (recommended)

```bash
brew install --cask sth2258/tap/anylist
```

On Homebrew 7+, third-party taps must be trusted first. If you see
"Refusing to load cask ... from untrusted tap", run:

```bash
brew tap sth2258/tap
brew trust sth2258/tap
brew install --cask anylist
```

This adds the tap and installs the app. Because the app is **not notarized**
(it's built without an Apple Developer ID), the cask removes the macOS quarantine
flag so Gatekeeper doesn't block it. If you install the `.dmg` manually instead,
macOS will warn the first time — right-click the app and choose **Open**, or run:

```bash
xattr -dr com.apple.quarantine /Applications/AnyList.app
```

### Manual download

Grab the latest `AnyList-<version>-arm64.dmg` from the
[Releases page](https://github.com/sth2258/anylist-desktop/releases),
open it, and drag **AnyList** to Applications. (Apple Silicon only for now.)

## Running from source

```bash
npm install
npm start
```

Then sign in with your AnyList email and password. Your password is encrypted at
rest using the macOS Keychain (Electron `safeStorage`) and is required so the
underlying library can refresh its access tokens.

## Building

```bash
npm run make-icon   # regenerate build/icon.icns from build/icon.svg (optional)
npm run dist        # build release/AnyList-<version>-arm64.dmg
```

Output goes to `release/` via `electron-builder`. The build is unsigned
(`mac.identity: null`); provide an Apple Developer ID and remove that setting to
produce a signed, notarizable build.

## Architecture

```
src/
  main/
    main.js            Electron entry: window, menu, IPC handlers, live-sync push
    anylist-service.js Wraps the `anylist` library; owns the session; serializes data
    credentials.js     Keychain-backed credential storage (safeStorage)
  preload/
    preload.js         contextBridge: exposes a safe `window.anylist` API
  renderer/
    index.html         App shell (login / splash / app)
    styles.css         macOS-style theming, light & dark
    app.js             All UI: lists, recipes, meal plan, modals, sync
```

The renderer never touches Node or the network directly. It calls
`window.anylist.*`, which forwards over IPC to the main process, where the
`anylist` library runs. All list/item/recipe/event objects are converted to plain
serializable DTOs before crossing the IPC boundary.

## Notes & limitations

- The `anylist` library can't create or delete whole lists, so the app manages
  items within existing lists only.
- If `npm install` is run in an environment that blocks package `postinstall`
  scripts, Electron's binary may not finish downloading. Re-run
  `node node_modules/electron/install.js` (or reinstall Electron) to fix it.

## License

MIT
