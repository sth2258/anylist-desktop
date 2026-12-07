'use strict';

const path = require('path');
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const { AnyListService, SessionExpiredError, unwrapSessionError } = require('./anylist-service');
const creds = require('./credentials');

const service = new AnyListService();
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#1e1e1e',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Open external links (e.g. recipe source URLs) in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Push live-sync updates to the renderer.
service.onListsUpdate = (lists) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync:lists-update', lists);
  }
};

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            {
              label: 'Log Out',
              click: async () => {
                await service.logout();
                creds.clearSession();
                if (mainWindow) mainWindow.webContents.send('auth:logged-out');
              },
            },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Refresh',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (mainWindow) mainWindow.webContents.send('app:refresh');
          },
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- IPC handlers ----------------------------------------------------------

function wrap(handler) {
  return async (_event, ...args) => {
    try {
      const data = await handler(...args);
      return { ok: true, data };
    } catch (rawErr) {
      const err = unwrapSessionError(rawErr);
      console.error('IPC error:', err);
      if (err instanceof SessionExpiredError && service.isLoggedIn) {
        // Saved tokens were revoked mid-session: drop them and go to sign-in.
        await service.logout();
        creds.clearSession();
        if (mainWindow) mainWindow.webContents.send('auth:logged-out');
      }
      return { ok: false, error: err.message || String(err) };
    }
  };
}

function registerIpc() {
  ipcMain.handle('auth:status', wrap(async () => ({
    loggedIn: service.isLoggedIn,
    hasStored: creds.hasSession(),
  })));

  // "Keep me signed in" saves session tokens, never the password.
  ipcMain.handle('auth:login', wrap(async ({ email, password, remember }) => {
    creds.clearSession();
    await service.login({ email, password, onSession: remember ? creds.saveSession : null });
    return true;
  }));

  ipcMain.handle('auth:autoLogin', wrap(async () => {
    const session = creds.loadSession();
    if (!session) return false;
    try {
      await service.login({ email: session.email, session, onSession: creds.saveSession });
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        creds.clearSession();
        return false;
      }
      throw err; // e.g. offline: keep the session for next time
    }
    return true;
  }));

  ipcMain.handle('auth:logout', wrap(async () => {
    await service.logout();
    creds.clearSession();
    return true;
  }));

  ipcMain.handle('lists:getAll', wrap(() => service.getLists()));
  ipcMain.handle('items:add', wrap((payload) => service.addItem(payload)));
  ipcMain.handle('items:update', wrap((payload) => service.updateItem(payload)));
  ipcMain.handle('items:remove', wrap((payload) => service.removeItem(payload)));
  ipcMain.handle('items:setCategory', wrap((payload) => service.setItemCategory(payload)));
  ipcMain.handle('lists:uncheckAll', wrap((payload) => service.uncheckAll(payload)));
  ipcMain.handle('lists:deleteItems', wrap((payload) => service.deleteItems(payload)));
  ipcMain.handle('lists:updateSetting', wrap((payload) => service.updateListSetting(payload)));
  ipcMain.handle('favorites:add', wrap((payload) => service.addFavorite(payload)));
  ipcMain.handle('favorites:remove', wrap((payload) => service.removeFavorite(payload)));

  ipcMain.handle('recipes:getAll', wrap(() => service.getRecipes()));
  ipcMain.handle('recipes:save', wrap((dto) => service.saveRecipe(dto)));
  ipcMain.handle('recipes:delete', wrap((identifier) => service.deleteRecipe(identifier)));

  ipcMain.handle('events:getAll', wrap(() => service.getEvents()));
  ipcMain.handle('events:save', wrap((dto) => service.saveEvent(dto)));
  ipcMain.handle('events:delete', wrap((identifier) => service.deleteEvent(identifier)));
}

app.whenReady().then(() => {
  // Earlier versions kept the password (encrypted) on disk; it's no longer used.
  creds.removeLegacyFiles();
  registerIpc();
  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  await service.logout();
});
