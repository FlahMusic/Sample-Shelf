// the self test in an iphone simulator: node ci/ios.js <App.app> <out folder>
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const follow = require('./log');
const [, , app, out] = process.argv, ID = 'com.flahmusic.sampleshelf';
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
// every step has a time limit, and says when it ran: a simulator can hang for good
const sim = (...a) => {
  const note = (s) => fs.appendFileSync(path.join(out, 'steps.txt'), `${((Date.now() - t0) / 1000).toFixed(0)} s  ${a[0]} ${s}\n`);
  try { const r = execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', maxBuffer: 1e8, timeout: { bootstatus: 600e3, install: 400e3 }[a[0]] || 120e3 }); note('ok'); return r; } catch (e) { note('FAIL ' + e.message.slice(0, 200)); throw e; }
};
const phones = Object.entries(JSON.parse(sim('list', 'devices', 'available', '-j')).devices).filter(([os]) => os.includes('iOS')).sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true })).flatMap(([os, l]) => l.filter((d) => d.name.startsWith('iPhone')).map((d) => ({ ...d, os })));
const dev = phones[0];
console.log(dev.name, dev.os.split('.').pop());
try { sim('boot', dev.udid); } catch { /* already on */ }
try { sim('bootstatus', dev.udid, '-b'); } catch { /* it may still take the app */ }
sim('install', dev.udid, app);
const shot = (n) => { try { sim('io', dev.udid, 'screenshot', path.join(out, n + '.png')); } catch (e) { console.log(e.message); } };
shot('home'); // the first one takes over a minute
follow(spawn('xcrun', ['simctl', 'launch', '--console-pty', dev.udid, ID]), out, shot, 600).then((ok) => { process.exitCode = ok ? 0 : 1; setTimeout(() => process.exit(), 1500); });
