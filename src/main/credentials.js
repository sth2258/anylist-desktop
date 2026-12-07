'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

/**
 * "Keep me signed in" storage.
 *
 * We save the AnyList session tokens (client ID, access token, refresh token)
 * and the account email — never the password. The file is readable only by
 * the current macOS user (mode 0600).
 *
 * Earlier versions stored the password encrypted with Electron safeStorage,
 * whose Keychain key is locked to one exact build of an ad-hoc-signed app, so
 * every update (or every launch, if "Allow" rather than "Always Allow" was
 * clicked) asked for the Mac password. Tokens in a user-only file avoid the
 * Keychain entirely.
 */

const SESSION_FILE = 'session.json';
// Files from earlier versions that hold the password or password-encrypted data.
const LEGACY_FILES = ['credentials.json', '.anylist_credentials'];

function sessionPath() {
  return path.join(app.getPath('userData'), SESSION_FILE);
}

function hasSession() {
  return loadSession() !== null;
}

function loadSession() {
  try {
    const s = JSON.parse(fs.readFileSync(sessionPath(), 'utf8'));
    if (s && s.email && s.clientId && s.accessToken && s.refreshToken) {
      return s;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Failed to read saved session:', err.message);
    }
  }
  return null;
}

function saveSession({ email, clientId, accessToken, refreshToken }) {
  const file = sessionPath();
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ email, clientId, accessToken, refreshToken }), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

function clearSession() {
  try {
    fs.rmSync(sessionPath(), { force: true });
  } catch (err) {
    console.error('Failed to clear saved session:', err.message);
  }
}

/** Remove the password-based files earlier versions left behind. */
function removeLegacyFiles() {
  for (const name of LEGACY_FILES) {
    try {
      fs.rmSync(path.join(app.getPath('userData'), name), { force: true });
    } catch (err) {
      console.error(`Failed to remove legacy ${name}:`, err.message);
    }
  }
}

module.exports = {
  sessionPath,
  hasSession,
  loadSession,
  saveSession,
  clearSession,
  removeLegacyFiles,
};
