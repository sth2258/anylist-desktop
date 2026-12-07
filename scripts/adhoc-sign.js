'use strict';

// electron-builder afterPack hook: ad-hoc sign the packaged app.
//
// We don't have an Apple Developer ID, so the app can't be notarized. An
// ad-hoc signature still gives the bundle a valid, consistent signature,
// which stops macOS from calling a downloaded copy "damaged" (users only see
// the normal "unidentified developer" prompt instead).
//
// By default an ad-hoc signature identifies the app by its exact content hash,
// so every release looks like a brand-new app to the Keychain and the saved
// login (Electron safeStorage) prompts for the Mac password again. Embedding a
// designated requirement based on the bundle identifier keeps that identity
// stable across releases, so "Always Allow" sticks through updates.

const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const bundleId = context.packager.appInfo.id;
  const run = (args) => execFileSync('codesign', args, { stdio: 'inherit' });
  console.log(`  • ad-hoc signing  app=${appPath} requirement=identifier "${bundleId}"`);
  // Sign everything nested (frameworks, helpers) first, then re-sign the outer
  // bundle with the stable requirement.
  run(['--force', '--deep', '--sign', '-', appPath]);
  run(['--force', '--sign', '-', `-r=designated => identifier "${bundleId}"`, appPath]);
  run(['--verify', '--deep', '--strict', appPath]);
};
