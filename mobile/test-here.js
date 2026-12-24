// the phone app's self test on this pc, in a phone-sized window nobody sees: electron mobile/test-here.js [out folder]
// (after: node mobile/build.js --test). not a phone: the folder picker and sharing only get tested online
const e = require('electron');
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const WWW = path.join(__dirname, 'www'), OUT = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('.js')) || path.join(os.tmpdir(), 'shelf-phone'));
// windows holds on to these for a moment after a run, so each run clears the ones before it
for (const d of fs.readdirSync(os.tmpdir())) if (/^shelf-(phone-)?\w{6}$/.test(d)) try { if (Date.now() - fs.statSync(path.join(os.tmpdir(), d)).mtimeMs > 600e3) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch { /* next time */ }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-phone-'));
const [W, H] = (process.env.SIZE || '390x844').split('x').map(Number);
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', webp: 'image/webp', woff2: 'font/woff2' };
fs.mkdirSync(OUT, { recursive: true });
e.app.setPath('userData', TMP);
e.app.commandLine.appendSwitch('mute-audio');
e.app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const server = http.createServer((q, s) => { const f = path.join(WWW, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (err, b) => { s.writeHead(err ? 404 : 200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream' }); s.end(b || ''); }); });
e.app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const w = new e.BrowserWindow({ show: false, skipTaskbar: true, useContentSize: true, width: W, height: H, webPreferences: { offscreen: true, backgroundThrottling: false } });
  let done = false;
  const shot = async (n) => fs.writeFileSync(path.join(OUT, n + '.png'), (await w.webContents.capturePage()).toPNG());
  w.webContents.on('console-message', async (ev) => {
    const m = ev.message;
    if (m.startsWith('SELFTEST ')) { const r = JSON.parse(m.slice(9)); fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(r, null, 1)); console.log(r.bad ? `${r.bad} failed` : 'all good', `(${r.secs} s)`); done = r; } else if (m === 'STAGE done') finish(done && !done.bad ? 0 : 1); else if (m.startsWith('STAGE ')) setTimeout(() => shot(m.slice(6)).catch(() => {}), 1200); else console.log(m);
  });
  const finish = (code) => { server.close(); e.app.once('will-quit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* windows still holds it */ } }); e.app.exit(code); };
  setTimeout(async () => { console.log('FAIL  took too long'); await shot('stuck').catch(() => {}); finish(1); }, 280e3);
  w.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
});
