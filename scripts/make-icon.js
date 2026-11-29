'use strict';

// Renders build/icon.svg to a transparent 1024px PNG using Electron's
// offscreen capture, then the shell script turns it into an .icns.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZE = 1024;
const buildDir = path.join(__dirname, '..', 'build');

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: false },
  });

  const svg = fs.readFileSync(path.join(buildDir, 'icon.svg'), 'utf8');
  const html = `<!doctype html><html><head><meta charset="utf-8">
    <style>html,body{margin:0;padding:0;background:transparent;width:${SIZE}px;height:${SIZE}px;overflow:hidden}
    svg{display:block;width:${SIZE}px;height:${SIZE}px}</style></head>
    <body>${svg}</body></html>`;

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 400));

  const image = await win.webContents.capturePage();
  const png = image.toPNG();
  const out = path.join(buildDir, 'icon-master.png');
  fs.writeFileSync(out, png);
  const sz = image.getSize();
  console.log(`wrote ${out} (${png.length} bytes, ${sz.width}x${sz.height})`);
  app.quit();
});
