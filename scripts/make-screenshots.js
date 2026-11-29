'use strict';

// Renders the real renderer with mock data and captures PNG screenshots of each
// view for the README. Dev-only; not shipped in the app.
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const W = 1180;
const H = 800;
const outDir = path.join(__dirname, '..', 'docs');
const harness = 'file://' + path.join(__dirname, '..', '.preview', 'shots.html');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();

async function capture(win, name) {
  await sleep(500);
  const img = await win.webContents.capturePage();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, name), img.toPNG());
  console.log('wrote', name, img.getSize());
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light';
  const win = new BrowserWindow({
    width: W,
    height: H,
    useContentSize: true,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: { offscreen: false },
  });

  await win.loadURL(harness);
  await sleep(700);
  await capture(win, 'screenshot-lists.png');

  await win.webContents.executeJavaScript(
    "document.querySelector('[data-view=\"recipes\"]').click()"
  );
  await capture(win, 'screenshot-recipes.png');

  await win.webContents.executeJavaScript(
    "document.querySelector('[data-view=\"mealplan\"]').click()"
  );
  await capture(win, 'screenshot-mealplan.png');

  app.quit();
});
