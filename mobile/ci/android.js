// on an android emulator: node ci/android.js self|real <apk> <out folder>
// self = the self test. real = the app you'd install: pick a folder with android's own picker, scan it, start again, play from it
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const follow = require('./log');
const [, , what, apk, out] = process.argv, ID = 'com.flahmusic.sampleshelf';
fs.mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8, timeout: 90e3 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => { try { fs.writeFileSync(path.join(out, n + '.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8, timeout: 30e3 })); } catch (e) { console.log(e.message); } };
const start = () => adb('shell', 'am', 'start', '-W', '-n', `${ID}/.MainActivity`);
// what's on screen: [{ text, x, y }]
function screen() {
  let xml;
  // it gives up while something on screen keeps moving
  try { adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml'); xml = adb('shell', 'cat', '/sdcard/ui.xml'); adb('shell', 'rm', '/sdcard/ui.xml'); } catch { return []; }
  return [...xml.matchAll(/<node [^>]*>/g)].map(([t]) => {
    const get = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(t) || [, ''])[1], b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(get('bounds'));
    return { text: (get('text') || get('content-desc')).replace(/&#10;/g, ' ').trim(), on: get('enabled') !== 'false', x: b ? (+b[1] + +b[3]) / 2 : 0, y: b ? (+b[2] + +b[4]) / 2 : 0 };
  }).filter((n) => n.text);
}
const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)));
// the app's own page, over chrome's debugging port (our own screens move too much for uiautomator)
let ws = null, asked = 0;
const waiting = new Map();
async function page(js) {
  if (!ws) {
    adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + adb('shell', 'pidof', ID).trim());
    const it = (await (await fetch('http://localhost:9222/json')).json()).find((x) => x.type === 'page' && /renderer/.test(x.url));
    if (!it) throw new Error('no page yet');
    const w = new WebSocket(it.webSocketDebuggerUrl);
    await new Promise((ok, no) => { w.onopen = ok; w.onerror = () => no(new Error('no answer from the page')); });
    w.onmessage = ({ data }) => { const m = JSON.parse(data), a = waiting.get(m.id); if (a) { waiting.delete(m.id); a(m.result || {}); } };
    w.onclose = () => { if (ws === w) ws = null; };
    ws = w;
  }
  const id = ++asked;
  const r = await new Promise((ok, no) => { waiting.set(id, ok); setTimeout(() => no(new Error('the page took too long')), 20000); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: js, awaitPromise: true, returnByValue: true, userGesture: true } })); });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result && r.result.value;
}
let why = '';
async function until(js, secs) { for (const t = Date.now(); Date.now() - t < secs * 1000; await sleep(700)) { try { const v = await page(js); if (v) return v; } catch (e) { why = e.message; } } return null; }
(async () => {
  const lines = [];
  const check = (name, ok, more = '') => { lines.push(`${ok ? 'ok    ' : 'FAIL  '}${name}${more ? ' · ' + more : ''}`); console.log(lines[lines.length - 1]); };
  // no "launcher isn't responding" boxes over the app, and let the phone finish starting first
  adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
  await sleep(20000);
  if (what === 'self') {
    adb('install', '-r', apk);
    adb('logcat', '-c');
    const log = spawn('adb', ['logcat', '-v', 'raw', 'Capacitor/Console:*', 'Capacitor:*', 'AndroidRuntime:E', 'chromium:E', '*:S']);
    const first = follow(log, out, shot, 300);
    start();
    const selfOk = await first;
    try { fs.writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'brief').split('\n').filter((l) => /apacitor|chromium|AndroidRuntime|sampleshelf|WebView/.test(l)).slice(-300).join('\n')); } catch (e) { console.log(e.message); }
    process.exit(selfOk ? 0 : 1);
  }

  // the emulator has died in here: what it said last, and whether it ran out of memory
  const sh = (c) => { try { return execFileSync('bash', ['-c', c], { encoding: 'utf8', timeout: 20e3 }); } catch (e) { return String(e.stdout || e.message); } };
  const note = (s) => fs.appendFileSync(path.join(out, 'real.txt'), `${new Date().toISOString().slice(11, 19)} ${s}\n`);
  const lc = spawn('adb', ['logcat', '-v', 'time', '*:W', 'Capacitor/Console:I']);
  lc.stdout.pipe(fs.createWriteStream(path.join(out, 'real-logcat.txt')));
  const beat = setInterval(() => note(sh("adb devices | sed -n 2p; ps -eo rss,pcpu,etime,comm | grep -i qemu; free -m | sed -n 2p").replace(/\s+/g, ' ')), 5000);
  try {
    note('install'); adb('install', '-r', apk);
    // the emulator's own home screen can freeze and put its popup over the app (2026-12-30)
    adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
    adb('shell', 'mkdir', '-p', '/sdcard/Music/pack');
    const dir = path.join(__dirname, '..', 'test-sounds');
    for (const f of fs.readdirSync(dir)) adb('push', path.join(dir, f), '/sdcard/Music/pack/' + f);
    note('start'); start(); note('started'); shot('real-start');
    const add = await until("!$('#start').hidden && !$('#startAdd').disabled", 60);
    check('real app asks for a folder', add, add ? '' : why);
    await page("setTimeout(() => $('#startAdd').click(), 50); 1");
    // through android's picker: into Music, into pack, use it, allow it
    let inside = false;
    for (let i = 0; i < 30; i++) {
      await sleep(1200);
      const s = screen(), at = (rx) => s.find((n) => rx.test(n.text) && n.on);
      const allow = at(/^allow$/i), use = at(/^use this folder$/i), pack = at(/^pack$/), music = at(/^music$/i);
      if (i < 4 || i % 6 === 0) { shot('picker-' + i); note('picker: ' + s.map((n) => n.text).join(' | ').slice(0, 300)); }
      // it froze before that setting was in: its popup sits over the picker. one about our own app stays, that's a real fail
      const hung = s.find((n) => /responding|keeps stopping/i.test(n.text)), shut = at(/^close app$/i);
      if (hung && shut && !/sample.?shelf/i.test(hung.text)) { note('closed: ' + hung.text); tap(shut); }
      else if (allow) tap(allow);
      else if (inside && use) tap(use);
      else if (pack && !inside) { tap(pack); inside = true; }
      else if (music && !inside) tap(music);
      else if (!s.length || (await page('state.settings.roots.length').catch(() => 0))) { if (await page('state.settings.roots.length').catch(() => 0)) break; }
      else { const menu = at(/^show roots$/i), disk = at(/sdk_gphone|android sdk|internal storage/i); if (disk) tap(disk); else if (menu) tap(menu); }
    }
    const roots = await until('state.settings.roots.length && state.settings.roots.join()', 10);
    check('a folder from android\'s own picker', roots, roots || why);
    shot('real-picked');
    await page("$('#startGo').click(); 1");
    const n = fs.readdirSync(dir).length;
    const done = await until(`!state.scanning && state.all.length >= ${n} && state.all.length + ' in, ' + state.all.filter((r) => r.error).length + ' broken'`, 150);
    check('scans it where it is', done === `${n} in, 1 broken`, done || (await page("state.all.length + ' in ' + $('#status').textContent").catch((e) => e.message)));
    shot('real-scan');
    await sleep(2000);
    adb('shell', 'am', 'force-stop', ID); ws = null;
    await sleep(1000);
    start();
    const back = await until('state.all.length', 60);
    check('still there after a restart', back === n, back || why);
    const whole = await until('!map.progress && state.all.filter((r) => !r.error).every((r) => r.mx != null)', 60);
    check('closed early, the map still gets finished', whole, whole ? '' : why);
    const played = await page("(async () => { const r = state.all.find((x) => x.name === 'bass C.wav'); await play(r, { toggle: false }); return live && live.rec === r ? 'yes' : $('#status').textContent || 'nothing played'; })()");
    check('plays from the folder after a restart', played === 'yes', played === 'yes' ? '' : played);
    const heard = await page("last ? Math.max(...last.buf.getChannelData(0).slice(0, 9000).map(Math.abs)) : 0");
    check('and it isn\'t silent', heard > 0.05, heard);
    await sleep(1500);
    shot('real-restart');
    await page("setTimeout(() => $('#share').click(), 50); 1");
    await sleep(4000);
    const top = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /ResumedActivity/.test(l)) || '';
    check('share opens the share sheet', /chooser|resolver|intentresolver/i.test(top), top.trim().slice(0, 120));
    shot('real-share');
  } catch (e) { check('real app test ran', false, e.message.slice(0, 300)); shot('real-stuck'); }
  clearInterval(beat); lc.kill();
  if (lines.some((l) => l.startsWith('FAIL'))) note(sh("adb devices; ps -eo pid,rss,comm | sort -k2 -nr | head -8; sudo dmesg | tail -25; ls -la /tmp/android-* ~/.android/avd 2>/dev/null | head -30"));
  fs.appendFileSync(path.join(out, 'results.txt'), '\n' + lines.join('\n') + '\n');
  process.exit(!lines.some((l) => l.startsWith('FAIL')) ? 0 : 1);
})();
