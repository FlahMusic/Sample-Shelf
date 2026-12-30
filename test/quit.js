// the app, hidden, converting a folder: stops it, presses convert again, and closes in the middle. test/convert.js runs it
const e = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const [src, dest] = process.argv.slice(-2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-'));
fs.writeFileSync(path.join(dir, 'shelf.json'), JSON.stringify({ libDir: path.join(dir, 'lib'), convDir: dest, out: { format: 'wav', depth: 16 }, roots: [dest + ' none'], hidden: [], skip: [], prefs: {}, setups: {}, files: {} }));
let win = null;
class Hidden extends e.BrowserWindow {
  constructor(o) { super({ ...o, show: false, skipTaskbar: true, webPreferences: { ...o.webPreferences, backgroundThrottling: false, offscreen: true } }); win = this; }
  show() {}
  focus() {}
}
const M = require('module'), load = M._load;
M._load = function (n, ...a) { const m = load.call(this, n, ...a); return n === 'electron' ? new Proxy(m, { get: (t, k) => (k === 'BrowserWindow' ? Hidden : t[k]) }) : m; };
e.app.commandLine.appendSwitch('mute-audio');
e.app.setPath('userData', dir); e.app.setPath('music', dir);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (c) => win.webContents.executeJavaScript(c, true);
const parts = () => (fs.existsSync(dest) ? fs.readdirSync(dest, { recursive: true }).filter((f) => f.endsWith('.part')).length : 0);
const until = async (f, secs) => { for (const t = Date.now(); Date.now() - t < secs * 1000; await sleep(10)) if (await f()) return true; return false; };
(async () => {
  while (!win) await sleep(50);
  if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
  const ready = () => ev("!document.querySelector('#convGo').disabled && document.querySelector('#convGo').textContent === 'convert'");
  await sleep(500);
  await ev(`convAdd([${JSON.stringify(src)}]); 0`);
  await until(ready, 10);
  await ev("document.querySelector('#convGo').click()"); await until(parts, 10);
  await ev("document.querySelector('#convGo').click()"); // stop
  console.log('again: ' + (await until(ready, 10)));
  await ev("document.querySelector('#convGo').click()"); await until(parts, 10);
  console.log('half files: ' + parts());
  e.app.quit();
})().catch((x) => { console.log(x.message); e.app.exit(1); });
require('..' + '/main.js');
