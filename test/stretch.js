// is a stretched loop fit to use? measured on made-up sounds: node test/stretch.js
const { stretch, stretchLoop, resample } = require('../lib/stretch');
const SR = 44100;
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}`); };
const NOTES = [110, 220.5, 277.2, 329.6, 1318, 2637];
const tones = (fs, secs) => { const o = new Float32Array(SR * secs); for (const f of fs) for (let i = 0; i < o.length; i++) o[i] += 0.7 / fs.length * Math.sin(2 * Math.PI * f * i / SR); return o; };
// what's left when the notes that should be there are taken out, in db
function dirt(x, fs) {
  const n = 16384, a = x.length * 0.3 | 0, win = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
  const r = win.map((w, i) => w * x[a + i]), all = r.reduce((s, v) => s + v * v, 0);
  for (let pass = 0; pass < 3; pass++) for (const f of fs) {
    let c = 0, s = 0; const w = 2 * Math.PI * f / SR;
    for (let i = 0; i < n; i++) { c += r[i] * Math.cos(w * i); s += r[i] * Math.sin(w * i); }
    c /= n / 4; s /= n / 4;
    for (let i = 0; i < n; i++) r[i] -= win[i] * (c * Math.cos(w * i) + s * Math.sin(w * i));
  }
  return 10 * Math.log10(r.reduce((s, v) => s + v * v, 0) / all);
}
(async () => {
  for (const [rate, semis] of [[1.15, 0], [0.8, 0], [1, 3], [1, -5], [0.85, -2], [1.2, 7]]) {
    const [x] = await stretch([tones(NOTES, 3)], SR, { rate, semis });
    const d = dirt(x, NOTES.map((f) => f * 2 ** (semis / 12)));
    check(`a chord at x${rate}, ${semis} semitones stays clean`, d < -45 && x.length === Math.round(SR * 3 / rate), `${d.toFixed(0)} db`);
  }
  // 15 khz up a fifth lands above what 44.1k can hold: it has to go, not fold back down
  const hi = resample(tones([15000], 2), 2 ** (7 / 12), SR).slice(5000, -5000);
  const left = 10 * Math.log10(hi.reduce((s, v) => s + v * v, 0) / hi.length + 1e-20);
  check('no aliasing', left < -80, `${left.toFixed(0)} db`);
  // hits land where they should, as tight as they were
  let seed = 7; const noise = () => (seed = seed * 16807 % 2147483647) / 1073741824 - 1;
  const drums = new Float32Array(SR * 2);
  for (let h = 0; h < 8; h++) for (let i = 0; i < 2000; i++) drums[h * SR / 4 + 500 + i] = noise() * Math.exp(-i / 300) * 0.8;
  for (const [rate, semis] of [[1.2, 0], [0.8, 0], [1.1, 4]]) {
    const [x] = await stretchLoop([drums], SR, { rate, semis, drums: true });
    let off = 0;
    for (let h = 0; h < 8; h++) { const to = Math.round((h * SR / 4 + 500) / rate); let i = to - 1500; while (i < to + 1500 && Math.abs(x[Math.max(0, i)]) < 0.15) i++; off = Math.max(off, Math.abs(i - to) / SR * 1000); }
    check(`hits at x${rate}, ${semis} semitones are on time`, off < 4, `${off.toFixed(1)} ms off at most`);
  }
  // the end runs into the start: no click where a loop goes round
  const f = 220, loop = tones([f], 2), [l] = await stretchLoop([loop], SR, { rate: 1.13, semis: 0 }), n = l.length;
  let step = 0; for (let i = 1; i < n; i++) step = Math.max(step, Math.abs(l[i] - l[i - 1]));
  check('no click at the seam', Math.abs(l[0] - l[n - 1]) < step * 1.5, `${Math.abs(l[0] - l[n - 1]).toFixed(4)} where a normal step is ${step.toFixed(4)}`);
  // a sung note with its vowel at 800 hz, moved up: the note goes up, the vowel stays (or it sounds like a chipmunk)
  const sung = new Float32Array(SR * 2); { const w = 2 * Math.PI * 800 / SR, q = 0.985; let a = 0, b = 0; for (let i = 0; i < sung.length; i++) { const y = (i % 294 ? 0 : 0.3) + 2 * q * Math.cos(w) * a - q * q * b; b = a; a = y; sung[i] = y; } }
  const vowel = (x) => { let e = 0, m = 0; for (let f = 150; f < 2400; f += 10) { let c = 0, s = 0; for (let i = 0; i < 8192; i++) { const v = x[20000 + i], p = 2 * Math.PI * f * i / SR; c += v * Math.cos(p); s += v * Math.sin(p); } e += c * c + s * s; m += f * (c * c + s * s); } return m / e; };
  const was = vowel(sung), kept = vowel((await stretchLoop([sung], SR, { rate: 1, semis: 5, formant: true }))[0]), moved = vowel((await stretchLoop([sung], SR, { rate: 1, semis: 5 }))[0]);
  check('a voice keeps its vowels', Math.abs(kept - was) < 80 && moved - was > 150, `${was.toFixed(0)} hz, kept ${kept.toFixed(0)}, without it ${moved.toFixed(0)}`);
  // one place names a render, so the player and the jam share them and nothing old gets reused
  const page = ['app', 'jam', 'stars'].map((f) => require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', f + '.js'), 'utf8')).join('');
  check('one name for a render', page.split('renderSig(').length === 3 && !/rb3\|/.test(page), page.split('renderSig(').length - 1);
  const two = await stretchLoop([loop, loop.map((v) => v / 2)], SR, { rate: 0.9, semis: -3, formant: true });
  check('stereo stays in balance', Math.abs(two[1][9000] * 2 - two[0][9000]) < 0.01 && !two.some((d) => d.some(Number.isNaN)), (two[1][9000] / two[0][9000]).toFixed(3));
  const tiny = await stretchLoop([new Float32Array(300).fill(0.1)], SR, { rate: 1.5, semis: 12 });
  check('a tiny sound doesn\'t break it', tiny[0].length === 200, `${tiny[0].length} samples`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL ', e); process.exit(1); });
