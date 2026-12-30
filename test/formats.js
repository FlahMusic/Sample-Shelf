// can the app's own ffmpeg read what people have, and is it free of gpl parts? node test/formats.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { FFMPEG, FFPROBE } = require('../lib/ffmpeg');
const { wavBytesSync } = require('../lib/decode');
const { parseWav } = require('../lib/peaks');
const { hear } = require('../lib/hear');
const { readChans } = require('../lib/stretch');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-formats-'));
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : ': ' + got}`); };
const ff = (...a) => spawnSync(FFMPEG, ['-v', 'error', ...a], { windowsHide: true, encoding: 'utf8' });

for (const [n, exe] of [['ffmpeg', FFMPEG], ['ffprobe', FFPROBE]]) {
  const r = spawnSync(exe, ['-L'], { windowsHide: true, encoding: 'utf8' });
  check(`${n} is the lgpl one`, /Lesser General Public/.test(r.stdout + r.stderr), (r.error || r.stdout + r.stderr).toString().slice(0, 200));
}
const read = (f) => { try { const w = parseWav(wavBytesSync(f)); let top = 0; for (let i = 0; i < w.frames; i++) top = Math.max(top, Math.abs(w.read(i, 0))); return { secs: w.frames / w.rate, top }; } catch (e) { return { error: e.message }; } };
const loud = (n, f, secs) => { const r = read(f); check(`reads ${n}`, !r.error && r.top > 0.05 && (!secs || Math.abs(r.secs - secs) < 0.06), JSON.stringify(r)); };
const phone = path.join(__dirname, '..', 'mobile', 'src', 'test'); // not in the mac folder
for (const f of fs.existsSync(phone) ? fs.readdirSync(phone) : []) loud(path.extname(f), path.join(phone, f));
for (const f of fs.readdirSync(path.join(__dirname, 'formats'))) loud(path.extname(f), path.join(__dirname, 'formats', f), 0.5);

// half a second of a tone, written the ways a sample pack might
const src = path.join(T, 'tone é ü.wav');
{ const n = 22050, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 0.06) * 12000), 44 + i * 2); fs.writeFileSync(src, b); }
for (const [n, ...a] of [['24-bit wav', '-c:a', 'pcm_s24le', 'a.wav'], ['32-bit float wav', '-c:a', 'pcm_f32le', 'b.wav'], ['aiff', '-c:a', 'pcm_s24be', 'c.aiff'], ['flac', 'd.flac']]) {
  const f = path.join(T, a.pop()), r = ff('-i', src, ...a, f);
  if (r.status) check(`writes ${n}`, false, r.stderr); else loud(n, f, 0.5);
}
// a caf from an iphone: its packet table comes first and is empty (ffmpeg 8.1 calls that broken)
{ const packs = 300, b = Buffer.alloc(8 + 12 + 32 + 12 + 24 + 12 + 4 + packs * 34); let p = 0;
  const tag = (s) => { b.write(s, p); p += 4; }, u32 = (v) => { p = b.writeUInt32BE(v, p); }, u64 = (v) => { p = b.writeBigInt64BE(BigInt(v), p); };
  tag('caff'); u32(0x10000); tag('desc'); u64(32); p = b.writeDoubleBE(44100, p); tag('ima4'); u32(0); u32(34); u32(64); u32(1); u32(0);
  tag('pakt'); u64(24); u64(0); u64(packs * 64 - 20); u32(0); u32(20); tag('data'); u64(4 + packs * 34); u32(0);
  for (let i = 0; i < packs; i++) { b[p + 1] = 40; for (let k = 2; k < 34; k++) b[p + k] = k & 8 ? 0x77 : 0xff; p += 34; }
  const f = path.join(T, 'iphone.caf'); fs.writeFileSync(f, b); loud('caf with an empty packet table', f, packs * 64 / 44100); }
// a crashed plugin's float wav: samples that aren't numbers, or huge. a header with 0 hz
{ const f = path.join(T, 'b.wav'), w = parseWav(fs.readFileSync(f)), b = fs.readFileSync(f), at = b.indexOf('data') + 8;
  [NaN, Infinity, -Infinity, 1e30].forEach((v, i) => b.writeFloatLE(v, at + 4000 + i * 400));
  const g = path.join(T, 'crashed.wav'); fs.writeFileSync(g, b);
  const fine = (d) => d.length === w.frames && d.every((v) => Math.abs(v) < 1.01);
  { const raw = wavBytesSync(g), d = raw.indexOf('data') + 8; let ok = true; for (let o = d; o + 4 <= raw.length; o += 4) if (!(Math.abs(raw.readFloatLE(o)) < 1.01)) ok = false; check('and when played', ok, 'they got through'); }
  check('broken samples are silence when stretched', fine(readChans(g).chans[0]), 'they got through');
  hear(g).then((h) => check('and when measured', fine(h.chs[0]), 'they got through'), (e) => check('and when measured', false, e.message)).then(() => {
    b.writeUInt32LE(0, 24); fs.writeFileSync(g, b); check('0 hz says it can\'t be read', !!read(g).error, 'no error'); done(); }); }
fs.writeFileSync(path.join(T, 'no.mp3'), 'not audio');
check('a broken file says so', !!read(path.join(T, 'no.mp3')).error, 'no error');
function done() { fs.rmSync(T, { recursive: true, force: true }); process.exit(bad ? 1 : 0); }
