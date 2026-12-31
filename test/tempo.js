// songs: the tempo must not land on whole steps of the beat model. made-up beats, no model: node test/tempo.js
const { tempoOf, stale, FPS } = require('../lib/tempo');
let bad = 0;
// beats of a real song are uneven: some faint, some a step early or late, and other hits in between
function song(bpm, secs, seed) {
  let r = seed; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const n = secs * FPS, b = new Array(n).fill(-5), d = new Array(n).fill(-5);
  for (let k = 0; ; k++) {
    const i = Math.round((k * 60 * FPS) / bpm + (rnd() - 0.5) * 5);
    if (i >= n) break;
    if (i >= 0) { b[i] = rnd() * 4 - 2; if (k % 4 === 0) d[i] = rnd() * 3 - 3; }
    const h = Math.round(((k + 0.5) * 60 * FPS) / bpm); if (h < n && rnd() < 0.5) b[h] = rnd() * 2 - 2;
  }
  return [b, d];
}
// every one of these came out on a whole step before 2026-12-30 (142.9 for 73, 136.4 for 135)
for (const [bpm, seed] of [[71, 166299], [73, 15838], [73, 110866], [84, 87109], [99, 87109], [117, 126704], [135, 95028], [146, 182137]]) {
  const got = tempoOf(...song(bpm, 30, seed), 200).bpm, ok = [0.5, 1, 2].some((m) => Math.abs((got * m) / bpm - 1) < 0.006);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${bpm} bpm: ${got}`);
}
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} ${more}`); };
// a short sound with a tail has too few beats to tune on: 120 has to stay 120, not become 116.5
const short = [15838, 126704, 221732, 316760, 380112, 475140].map((seed) => tempoOf(...song(120, 5.3, seed), 5.3).bpm);
check('short sounds keep the tempo the model hears', short.every((x) => x === 120), short.join(' '));
// what's on the shelf already: only long guesses on a whole step get heard again, not all 17,000
const was = (bpm, duration, tempo = 'bt3') => stale({ bpm, duration, tempo });
check('old long guesses on a whole step get heard again', was(142.9, 200) && was(136.4, 200) && was(71.4, 60));
check('10 s is where it starts', was(142.9, 10) && !was(142.9, 9.99));
check('the rest is left alone', !was(142.9, 5) && !was(141.3, 200) && !was(null, 200) && !was(142.9, 200, 'bt4'));
check('never measured or older gets heard', was(null, 5, null) && was(120, 5, 'bt2'));
// a sound on a drive that isn't plugged in must not count as heard, or its wrong tempo stays for good
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-tempo-')), broken = path.join(dir, 'broken.wav');
fs.writeFileSync(broken, 'not a sound');
const job = (id, wav) => ({ id, wav, duration: 200, phrase: false, rec: { name: 'x.wav', folder: '', duration: 200 } });
const w = require('child_process').fork(path.join(__dirname, '../lib/worker.js'), { windowsHide: true, silent: true }), got = {};
const over = (why) => {
  clearTimeout(late); w.kill(); fs.rmSync(dir, { recursive: true, force: true });
  check('a missing file stays unmarked', !!got.gone && !got.gone.tempo, why);
  check("a broken file is marked, so it isn't tried at every start", !!got.broken && !!got.broken.tempo && !!got.broken.tempoError);
  process.exitCode = bad ? 1 : 0;
};
const late = setTimeout(over, 30000, 'no answer');
w.on('message', (m) => { if (m.type === 'patch') got[m.id] = m.patch; else if (m.type === 'done' || m.type === 'fatal') over(m.error); });
w.send({ type: 'tempo', jobs: [job('gone', path.join(dir, 'gone.wav')), job('broken', broken)], beats: 'none' });
