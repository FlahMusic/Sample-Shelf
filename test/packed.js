// runs after electron-builder packs the app and stops the build when the wrong things are in it
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
exports.default = async ({ appOutDir, electronPlatformName }) => {
  const mac = electronPlatformName === 'darwin';
  const res = mac ? path.join(appOutDir, fs.readdirSync(appOutDir).find((f) => f.endsWith('.app')), 'Contents', 'Resources') : path.join(appOutDir, 'resources');
  const all = asar.listPackage(path.join(res, 'app.asar')).map((f) => f.replace(/\\/g, '/').slice(1));
  const top = new Set(all.map((f) => f.split('/')[0]));
  const want = ['ffmpeg', 'lib', 'main.js', 'node_modules', 'package.json', 'preload.js', 'renderer'];
  const odd = [...top].filter((f) => !want.includes(f)), gone = want.filter((f) => !top.has(f));
  const ff = fs.readdirSync(path.join(res, 'app.asar.unpacked', 'ffmpeg')).sort().join(' ');
  if (odd.length || gone.length || ff !== `COPYING.LGPLv2.1 ${mac ? 'mac' : 'win'}`) throw new Error(`packed wrong. shouldn't be in there: ${odd.join(', ') || '-'}. missing: ${gone.join(', ') || '-'}. ffmpeg: ${ff}`);
  if (mac) for (const f of ['ffmpeg', 'ffprobe']) fs.accessSync(path.join(res, 'app.asar.unpacked', 'ffmpeg', 'mac', f), fs.constants.X_OK);
  console.log(`  • packed right: ${all.length} files`);
};
