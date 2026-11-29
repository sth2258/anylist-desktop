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

## Running

```bash
npm install
npm start
```

Then sign in with your AnyList email and password. Your password is encrypted at
rest using the macOS Keychain (Electron `safeStorage`) and is required so the
underlying library can refresh its access tokens.

### Building a distributable `.app` / `.dmg`

```bash
npm run dist
```

Output goes to `dist/` via `electron-builder`.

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
