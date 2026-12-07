'use strict';

// electron-builder afterPack hook: ad-hoc sign the packaged app.
//
// We don't have an Apple Developer ID, so the app can't be notarized. An
// ad-hoc signature still gives the bundle a valid, consistent signature,
// which stops macOS from calling a downloaded copy "damaged" (users only see
// the normal "unidentified developer" prompt instead).

const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  console.log(`  • ad-hoc signing  app=${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
};
