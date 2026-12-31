// the convert button's worker, run the way main.js does (its own process): node test/convert.js
const { fork } = require('child_process');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
let bad = 0;
const check = (name, ok, got = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} ${got}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-conv-')), src = path.join(dir, 'in'), dest = path.join(dir, 'out');
fs.mkdirSync(src);
// 32-bit wavs, big enough that a stop lands in the middle
function wav(file, secs) {
  const n = 48000 * 2 * 4 * secs, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(48000, 24); b.writeUInt32LE(384000, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 44; i < b.length; i += 4) b.writeInt32LE(((i * 7919) % 65536) * 9999, i);
  fs.writeFileSync(file, b);
}
const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()) : []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { format: 'wav', depth: 16 };
function start(msg) {
  const ps = fork(path.join(__dirname, '..', 'lib', 'worker.js'), [], { serialization: 'advanced', windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const got = new Promise((done) => { ps.on('message', (m) => { if (m.type !== 'progress') done(m); }); ps.on('exit', () => done({ type: 'gone' })); });
  ps.send({ paths: [src], dest, out, ...msg });
  return { ps, got };
}
const busy = async () => { for (let i = 0; i < 1000 && !files(dest).some((f) => f.endsWith('.part') && fs.statSync(path.join(dest, f)).size > 0); i++) await sleep(5); return files(dest).some((f) => f.endsWith('.part')); };
(async () => {
  for (let i = 0; i < 12; i++) wav(path.join(src, `long ${i}.wav`), 60);
  let r = start({ type: 'convert' });
  let mid = await busy(); r.ps.send({ type: 'stop' });
  let m = await Promise.race([r.got, sleep(5000)]); r.ps.kill();
  const at = files(dest).length; await sleep(1500);
  check('stop: caught it halfway, and it says so', mid && m && m.type === 'stopped', m && m.type);
  check('stop leaves no half files, and nothing goes on writing', !files(dest).some((f) => f.endsWith('.part')) && files(dest).length === at, files(dest).join(', '));

  fs.rmSync(dest, { recursive: true, force: true });
  // the real app, hidden, closed in the middle of it (test/quit.js). 0.2 s on a quiet pc, up to 26 s with ten at once
  let said = '';
  const app = spawn(require('electron'), [path.join(__dirname, 'quit.js'), src, dest], { windowsHide: true });
  app.stdout.on('data', (d) => { said += d; }); app.stderr.on('data', () => {});
  const over = await Promise.race([new Promise((ok) => app.on('exit', ok)), sleep(90000).then(() => 'hangs')]);
  if (over === 'hangs') app.kill();
  mid = /half files: [1-9]/.test(said) && over === 0; await sleep(500);
  check('the app closes halfway: no half files either', mid && !files(dest).some((f) => f.endsWith('.part')), `${said.trim().replace(/\s+/g, ' ')} exit: ${over}` + ' ' + files(dest).join(', '));
  check('stopped, it can be pressed again', /again: true/.test(said));

  fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest);
  const st = fs.statfsSync(dest), free = st.bavail * st.bsize;
  r = start({ type: 'convert', keep: free - 30e6 }); m = await r.got; r.ps.kill(); // room for two, not for twelve (11.5 mb each)
  const made = files(dest);
  check('it stops before the drive is full', m.type === 'done' && m.stats.full && made.length >= 1 && made.length <= 4 && !made.some((f) => f.endsWith('.part')), `${made.length} made`);
  r = start({ type: 'convert-check' }); m = await r.got; r.ps.kill();
  check('what is there already needs no more room', Math.abs(m.bytes - (12 - made.length) * 11.52e6) < 2e6, `${(m.bytes / 1e6).toFixed(0)} mb`);
  r = start({ type: 'convert' }); m = await r.got; r.ps.kill();
  check('the next run finishes the rest', m.type === 'done' && !m.stats.full && m.stats.had === made.length && files(dest).length === 12, JSON.stringify(m.stats));
})().catch((e) => { bad++; console.log('FAIL ', e); }).finally(async () => { await sleep(300); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); process.exit(bad ? 1 : 0); });
