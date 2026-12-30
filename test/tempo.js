// songs: the tempo must not land on whole steps of the beat model. made-up beats, no model: node test/tempo.js
const { tempoOf, FPS } = require('../lib/tempo');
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
process.exitCode = bad ? 1 : 0;
