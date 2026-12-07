<p align="center">
  <img src="docs/icon.png" width="120" alt="AnyList for Mac icon" />
</p>

<h1 align="center">AnyList for Mac</h1>

<p align="center">
  A clean, fast, native-feeling Mac app for your <a href="https://www.anylist.com/">AnyList</a>
  shopping lists, recipes, and meal plan — right in your menu bar's reach, no browser tab required.
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/sth2258/anylist-desktop?label=download&sort=semver" alt="Latest release" />
  <img src="https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon)-111" alt="Platform" />
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License" />
</p>

<p align="center">
  <img src="docs/screenshot-lists.png" width="840" alt="AnyList for Mac — shopping list grouped by aisle" />
</p>

---

## Install

Have [Homebrew](https://brew.sh)? One line:

```bash
brew install --cask sth2258/tap/anylist
```

> On **Homebrew 7+** you may be asked to trust the tap first. If you see
> *"Refusing to load cask … from untrusted tap"*, run:
> ```bash
> brew tap sth2258/tap
> brew trust sth2258/tap
> brew install --cask anylist
> ```

**Prefer to click?** Download the latest `.dmg` from the
[**Releases page**](https://github.com/sth2258/anylist-desktop/releases/latest),
open it, and drag **AnyList** into your Applications folder.

> **Apple Silicon (M1/M2/M3/M4) Macs only** for now.

Then open **AnyList**, sign in with your AnyList email and password, and you're set.

---

## What you can do

### 🛒 Shop by aisle
Your lists, grouped into the same categories you see in AnyList — Produce, Dairy,
Bakery and the rest — in your store's aisle order. Tap to check things off and
tweak quantities.

- **Smart add box** — start typing and it suggests things you've crossed off,
  your favorites, and recent items. Arrow keys + Return to pick one; keep typing
  to add the next.
- **Favorites & recents** — star anything you buy often, then add it back in one
  click from the **Favorites** or **Recent** tab.
- **Move between aisles** — right-click any item → **Move to Category**, or pick
  a new category in its edit sheet.
- **List menu (⋯)** — Uncheck All Items, Hide Crossed-Off Items, Delete
  Crossed-Off Items, Delete All Items, and **List Settings** (hide categories,
  hide crossed-off items, manual or A–Z sorting, category set). Settings sync to
  your phone too. Right-click a list in the sidebar for the same menu.

### 📖 Your recipe box
<p>
  <img src="docs/screenshot-recipes.png" width="760" alt="Recipe collection" />
</p>

Browse every recipe with cook times and ratings at a glance, read the full recipe
(ingredients, steps, notes, source link), and add or edit your own.

### 📅 Plan the week
<p>
  <img src="docs/screenshot-mealplan.png" width="760" alt="Meal planning calendar" />
</p>

A proper month calendar of your meal plan. Add a meal to any day, link it to a
recipe, and color-code it with your AnyList labels.

### 🔄 Always in sync
Add milk on your phone and it shows up here instantly — changes sync live both
ways, so the app is always current.

---

## Is my account safe?

- **Your password is never saved.** It's sent only to AnyList's own servers when
  you sign in. "Keep me signed in" saves just AnyList's sign-in tokens, in a file
  only your Mac user account can read. Sign out (AnyList menu → Log Out) to
  delete them.
- **It's open source.** Every line of what runs is in this repository, so you can
  see exactly what it does.
- **It's unofficial.** This app isn't made by or affiliated with AnyList; it talks
  to the same service your phone app does. (More on that at the bottom.)

---

## Good to know

**"Apple can't verify / the app is from an unidentified developer."**
The app isn't notarized by Apple (that needs a paid developer account). The
Homebrew install handles this for you automatically. If you installed the `.dmg`
by hand, try to open AnyList once, then go to **System Settings → Privacy &
Security**, scroll down and click **Open Anyway**. Or run this once:

```bash
xattr -dr com.apple.quarantine /Applications/AnyList.app
```

**Updating**

```bash
brew upgrade --cask sth2258/tap/anylist
```

Or download the newest `.dmg` from [Releases](https://github.com/sth2258/anylist-desktop/releases/latest).

**One small limit:** you can manage everything *inside* your lists, recipes and
meal plan here, but creating or deleting a whole *list* still needs the official
AnyList app (a limit of the underlying API).

---

## FAQ

**Does this cost anything?** No — it's free and open source. You'll still need an
AnyList account (the free tier works).

**Will it mess up my data?** It uses the same API as the official apps and edits
go straight to your AnyList account, so your phone, web, and this app all stay in
agreement.

**Intel Mac?** Not yet — the current build is Apple Silicon only.

---

<details>
<summary><b>For developers</b></summary>

Built with [Electron](https://www.electronjs.org/) on top of the reverse-engineered
[`anylist`](https://github.com/codetheweb/anylist) API library.

### Run from source

```bash
npm install
npm start
```

### Build

```bash
npm run make-icon   # regenerate build/icon.icns from build/icon.svg (optional)
npm run dist        # build release/AnyList-<version>-arm64.dmg
```

The build is ad-hoc signed by `scripts/adhoc-sign.js` (an `afterPack` hook), so
it has a valid signature but isn't notarized. To ship a notarizable build, supply
an Apple Developer ID, set `mac.identity`, and drop the hook.

### Project layout

```
src/
  main/
    main.js            Electron entry: window, menu, IPC handlers, live-sync push
    anylist-service.js Wraps the anylist library; owns the session; serializes data
    credentials.js     "Keep me signed in" token storage (no password)
  preload/preload.js   contextBridge: exposes a safe window.anylist API
  renderer/            UI: index.html, styles.css, app.js (lists, recipes, meal plan)
```

The renderer never touches Node or the network directly — it calls `window.anylist.*`,
which forwards over IPC to the main process where the `anylist` library runs. All
data is converted to plain serializable objects before crossing the IPC boundary.

### Releasing a new version

1. Bump `version` in `package.json`, `npm run dist`.
2. `gh release create vX.Y.Z release/AnyList-X.Y.Z-arm64.dmg`.
3. Update `version` + `sha256` in the cask at
   [`sth2258/homebrew-tap`](https://github.com/sth2258/homebrew-tap).

</details>

---

## Disclaimer

This project is **not affiliated with, authorized, or endorsed by AnyList**. It
relies on an unofficial, reverse-engineered API and could stop working if AnyList
changes their backend. Use it at your own discretion.

## License

[MIT](LICENSE) © sth2258
