'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  const res = await ipcRenderer.invoke(channel, payload);
  if (!res || res.ok !== true) {
    throw new Error(res && res.error ? res.error : 'Unknown error');
  }
  return res.data;
}

contextBridge.exposeInMainWorld('anylist', {
  auth: {
    status: () => invoke('auth:status'),
    login: (email, password, remember) => invoke('auth:login', { email, password, remember }),
    autoLogin: () => invoke('auth:autoLogin'),
    logout: () => invoke('auth:logout'),
  },
  lists: {
    getAll: () => invoke('lists:getAll'),
    uncheckAll: (listId) => invoke('lists:uncheckAll', { listId }),
    deleteChecked: (listId) => invoke('lists:deleteItems', { listId, which: 'checked' }),
    deleteAll: (listId) => invoke('lists:deleteItems', { listId, which: 'all' }),
    updateSetting: (listId, key, value) => invoke('lists:updateSetting', { listId, key, value }),
  },
  favorites: {
    add: (listId, name) => invoke('favorites:add', { listId, name }),
    remove: (listId, name) => invoke('favorites:remove', { listId, name }),
  },
  items: {
    add: (listId, name, quantity, details) => invoke('items:add', { listId, name, quantity, details }),
    update: (listId, itemId, changes) => invoke('items:update', { listId, itemId, changes }),
    remove: (listId, itemId) => invoke('items:remove', { listId, itemId }),
    setCategory: (listId, itemId, categoryId) => invoke('items:setCategory', { listId, itemId, categoryId }),
  },
  recipes: {
    getAll: () => invoke('recipes:getAll'),
    save: (dto) => invoke('recipes:save', dto),
    delete: (identifier) => invoke('recipes:delete', identifier),
  },
  events: {
    getAll: () => invoke('events:getAll'),
    save: (dto) => invoke('events:save', dto),
    delete: (identifier) => invoke('events:delete', identifier),
  },
  on: (channel, callback) => {
    const allowed = ['sync:lists-update', 'auth:logged-out', 'app:refresh'];
    if (!allowed.includes(channel)) return () => {};
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
