// the self test in an iphone simulator: node ci/ios.js <App.app> <out folder>
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const follow = require('./log');
const [, , app, out] = process.argv, ID = 'com.flahmusic.sampleshelf';
fs.mkdirSync(out, { recursive: true });
const sim = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', maxBuffer: 1e8 });
const phones = Object.entries(JSON.parse(sim('list', 'devices', 'available', '-j')).devices).filter(([os]) => os.includes('iOS')).sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true })).flatMap(([os, l]) => l.filter((d) => d.name.startsWith('iPhone')).map((d) => ({ ...d, os })));
const dev = phones[0];
console.log(dev.name, dev.os.split('.').pop());
try { sim('boot', dev.udid); } catch { /* already on */ }
sim('bootstatus', dev.udid, '-b');
sim('install', dev.udid, app);
const shot = (n) => { try { sim('io', dev.udid, 'screenshot', path.join(out, n + '.png')); } catch (e) { console.log(e.message); } };
follow(spawn('xcrun', ['simctl', 'launch', '--console-pty', dev.udid, ID]), out, shot, 420).then((ok) => { process.exitCode = ok ? 0 : 1; setTimeout(() => process.exit(), 1500); });
