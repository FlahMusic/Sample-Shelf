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
  try { adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml'); } catch { return []; }
  const xml = adb('shell', 'cat', '/sdcard/ui.xml');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([t]) => {
    const get = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(t) || [, ''])[1], b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(get('bounds'));
    return { text: (get('text') || get('content-desc')).replace(/&#10;/g, ' ').trim(), on: get('enabled') !== 'false', x: b ? (+b[1] + +b[3]) / 2 : 0, y: b ? (+b[2] + +b[4]) / 2 : 0 };
  }).filter((n) => n.text);
}
const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)));
async function find(rx, secs) { for (const t = Date.now(); Date.now() - t < secs * 1000; await sleep(700)) { const n = screen().find((x) => rx.test(x.text)); if (n) return n; } return null; }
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
    adb('shell', 'mkdir', '-p', '/sdcard/Music/pack');
    const dir = path.join(__dirname, '..', 'test-sounds');
    for (const f of fs.readdirSync(dir)) adb('push', path.join(dir, f), '/sdcard/Music/pack/' + f);
    note('start'); start(); note('started'); shot('real-start');
    const add = await find(/^add folder/i, 40);
    check('real app asks for a folder', add);
    if (add) tap(add);
    // through the picker: into Music, into pack, use it, allow it
    let inside = false;
    for (let i = 0; i < 25; i++) {
      await sleep(1200);
      const s = screen(), at = (rx) => s.find((n) => rx.test(n.text) && n.on);
      if (at(/^(another|add another)/i)) break;
      const allow = at(/^allow$/i), use = at(/^use this folder$/i), pack = at(/^pack$/), music = at(/^music$/i);
      if (i < 4 || i % 6 === 0) shot('picker-' + i);
      if (allow) tap(allow);
      else if (inside && use) tap(use);
      else if (pack) { tap(pack); inside = true; }
      else if (music) tap(music);
      else { const menu = at(/^show roots$/i), disk = at(/sdk_gphone|android sdk|internal storage/i); if (disk) tap(disk); else if (menu) tap(menu); }
    }
    const go = await find(/^scan$/i, 15);
    check('a folder from android\'s own picker', go && (await find(/^pack$/, 5)));
    if (go) tap(go);
    const done = await find(/added/, 120);
    check('scans it where it is', done, done && done.text);
    shot('real-scan');
    adb('shell', 'am', 'force-stop', ID);
    await sleep(1000);
    start();
    const tab = await find(/^list$/i, 40);
    if (tab) tap(tab);
    const row = await find(/^bass C\.wav$/, 20);
    check('still there after a restart', row);
    if (row) tap(row);
    await sleep(2500);
    const s = screen(), bad = s.find((n) => /can't play/.test(n.text));
    check('plays from the folder after a restart', row && !bad && s.some((n) => /one-shot/.test(n.text)), bad ? bad.text : '');
    shot('real-restart');
    const share = s.find((n) => /^share$/i.test(n.text));
    if (share) tap(share);
    await sleep(3000);
    const top = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /ResumedActivity/.test(l)) || '';
    check('share opens the share sheet', share && /chooser|resolver|intentresolver/i.test(top), top.trim().slice(0, 120));
    shot('real-share');
  } catch (e) { check('real app test ran', false, e.message.slice(0, 300)); shot('real-stuck'); }
  clearInterval(beat); lc.kill();
  if (lines.some((l) => l.startsWith('FAIL'))) note(sh("adb devices; ps -eo pid,rss,comm | sort -k2 -nr | head -8; sudo dmesg | tail -25; ls -la /tmp/android-* ~/.android/avd 2>/dev/null | head -30"));
  fs.appendFileSync(path.join(out, 'results.txt'), '\n' + lines.join('\n') + '\n');
  process.exit(!lines.some((l) => l.startsWith('FAIL')) ? 0 : 1);
})();
