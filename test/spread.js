// the galaxy's shape, on made-up numbers: node test/spread.js
const { spread, STEP } = require('../lib/spread');
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (more === '' ? '' : ' · ' + more)); };
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const TYPES = ['kick', 'snare', 'hat', 'perc', 'fx', 'keys', 'bass', 'vocal', null], KEYS = ['C', 'D', 'F#', 'A', null];
const make = (n) => Array.from({ length: n }, () => {
  const t = Math.floor(rnd() ** 1.6 * TYPES.length), loop = rnd() < 0.3;
  return { u: rnd(), v: rnd(), h: rnd(), r: { _sound: TYPES[t], _kind: loop ? 'loop' : 'oneshot', bpm: loop ? 80 + rnd() * 80 : null, key: KEYS[Math.floor(rnd() * 5)], scale: 'minor', duration: loop ? 2 + rnd() * 8 : rnd() * 3, onsets: Math.floor(rnd() * 40) } };
});
const like = (a, b) => { const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n; let x = 0, y = 0, z = 0; for (let i = 0; i < n; i++) { x += (a[i] - ma) * (b[i] - mb); y += (a[i] - ma) ** 2; z += (b[i] - mb) ** 2; } return x / Math.sqrt(y * z); };
for (const n of [1, 40, 28000]) {
  const pts = make(n), t0 = performance.now(), got = spread(pts), ms = performance.now() - t0;
  check(`${n}: everything has a place`, pts.every((p) => [p.cx, p.cy, p.cz].every(Number.isFinite)), `${got.cells.length} clusters, R ${got.R.toFixed(1)}, H ${got.H.toFixed(1)}, ${Math.round(ms)} ms`);
  let near = 9, lap = 0;
  for (const c of got.cells) c.pts.forEach((a, i) => { for (let j = i + 1; j < c.pts.length; j++) { const b = c.pts[j]; near = Math.min(near, Math.hypot(a.cx - b.cx, a.cy - b.cy, a.cz - b.cz)); } });
  got.cells.forEach((a, i) => { for (let j = i + 1; j < got.cells.length; j++) { const b = got.cells[j]; if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < a.R + b.R) lap++; } });
  check(`${n}: stars keep their distance`, near >= STEP, near.toFixed(3));
  check(`${n}: no cluster in another`, !lap, lap);
  if (n < 1000) continue;
  check('really 3d', got.H > got.R * 0.2 && got.H < got.R * 0.6);
  check('up is bright', like(pts.map((p) => p.h), pts.map((p) => p.cy)) > 0.7, like(pts.map((p) => p.h), pts.map((p) => p.cy)).toFixed(2));
  const hits = pts.filter((p) => p.r._kind === 'oneshot');
  check('out is calm', like(hits.map((p) => p.r.duration), hits.map((p) => Math.hypot(p.cx, p.cz))) > 0.6, like(hits.map((p) => p.r.duration), hits.map((p) => Math.hypot(p.cx, p.cz))).toFixed(2));
  // the best of three: other tests may be keeping this pc busy
  let best = ms;
  for (let i = 0; i < 2; i++) { const p = make(n), t = performance.now(); spread(p); best = Math.min(best, performance.now() - t); }
  check('quick enough', best < 1500, Math.round(best) + ' ms');
}
process.exitCode = bad ? 1 : 0;
