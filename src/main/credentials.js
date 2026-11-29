'use strict';

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

/**
 * Stores the AnyList email/password encrypted at rest using Electron's
 * safeStorage (backed by the macOS Keychain). The password is required so the
 * anylist library can decrypt its cached token file and refresh tokens.
 */
function credentialsPath() {
  return path.join(app.getPath('userData'), 'credentials.json');
}

function hasStoredCredentials() {
  return fs.existsSync(credentialsPath());
}

function saveCredentials({ email, password }) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure storage is not available on this system.');
  }
  const payload = JSON.stringify({ email, password });
  const encrypted = safeStorage.encryptString(payload);
  fs.writeFileSync(credentialsPath(), encrypted);
}

function loadCredentials() {
  if (!hasStoredCredentials()) {
    return null;
  }
  try {
    const encrypted = fs.readFileSync(credentialsPath());
    const decrypted = safeStorage.decryptString(encrypted);
    return JSON.parse(decrypted);
  } catch (err) {
    console.error('Failed to load stored credentials:', err.message);
    return null;
  }
}

function clearCredentials() {
  try {
    if (hasStoredCredentials()) {
      fs.unlinkSync(credentialsPath());
    }
    // Also remove the anylist token cache file.
    const tokenFile = path.join(app.getPath('userData'), '.anylist_credentials');
    if (fs.existsSync(tokenFile)) {
      fs.unlinkSync(tokenFile);
    }
  } catch (err) {
    console.error('Failed to clear credentials:', err.message);
  }
}

module.exports = {
  credentialsPath,
  hasStoredCredentials,
  saveCredentials,
  loadCredentials,
  clearCredentials,
};
