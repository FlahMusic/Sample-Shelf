// how well the key, note and onset finder does on a real shelf, old against new. only reads, and only prints totals.
// node test/ears-shelf.js [essentia|own] [tune|test] [threads], ONLY=key / made / note / onsets for one of them
// the answers come from file names. a folder is either for tuning or for testing, never both.
// hardly any loop but bass has its key in the name, so 'made' plays named one-shots as chords, bass and melody in a
// known key, some with a drum loop over it. in memory only
const fs = require('fs'), path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const K = require('../lib/keys'), { kindOf, statedKind, isDrum, soundOf } = require('../lib/classify');

const few = (list, most, cap) => {
  const by = {}, out = [];
  for (const r of list) { const n = (by[r.folder] = (by[r.folder] || 0) + 1); if (n <= most) out.push(r); }
  const step = Math.max(1, out.length / cap); // spread over the whole shelf, not the first folders
  return out.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)).slice(0, cap);
};
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; h ^= h >>> 13; return Math.imul(h, 0x5bd1e995) >>> 0; };
// what to play: a key, four chords, who plays them. all from one seed, so old and new hear the same
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const WAYS = { major: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 0], [5, 3, 0, 4], [1, 4, 0, 0], [0, 3, 0, 4]], minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 6], [0, 5, 3, 4], [5, 6, 0, 0], [0, 3, 0, 6]] };
function made(seed, shots, drums) {
  let s = (seed + 1) * 7919; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, one = (l) => l[Math.floor(rnd() * l.length)];
  for (let i = 0; i < 5; i++) rnd();
  const root = Math.floor(rnd() * 12), scale = rnd() < 0.5 ? 'minor' : 'major', sc = SCALES[scale], way = one(WAYS[scale]), beat = 60 / (80 + rnd() * 80);
  // an instrument = a folder: every note comes from its nearest named one
  const band = () => { const f = one(shots).folder; return shots.filter((x) => x.folder === f); };
  const parts = one(['chords', 'chords', 'bass', 'melody', 'chords bass', 'chords melody', 'chords bass melody', 'bass melody']), notes = [];
  const put = (who, deg, at, len, oct, gain, sharp = 0) => { const pc = (root + sc[((deg % 7) + 7) % 7] + sharp) % 12, near = who.map((x) => ({ x, d: ((pc - x.pc + 18) % 12) - 6 })).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]; notes.push({ file: near.x.file, d: near.d + oct * 12, at, len, gain }); };
  const A = band(), B = band(), C = band();
  way.forEach((deg, bar) => {
    const t = bar * 4 * beat, lead = scale === 'minor' && deg === 4 && rnd() < 0.5 ? 1 : 0; // the major five of harmonic minor
    if (parts.includes('chords')) for (const h of rnd() < 0.5 ? [0] : [0, 2]) [0, 2, 4, ...(rnd() < 0.3 ? [6] : [])].forEach((k) => put(A, deg + k, t + h * beat, 2 * beat, 0, 0.5, k === 2 ? lead : 0));
    if (parts.includes('bass')) for (let b = 0; b < 4; b++) if (rnd() < 0.7 || !b) put(B, rnd() < 0.7 || !b ? deg : one([deg + 4, deg + 2, deg + 1]), t + b * beat, beat, -1, 0.8);
    if (parts.includes('melody')) for (let b = 0; b < 8; b++) if (rnd() < 0.6) put(C, rnd() < 0.6 ? deg + one([0, 2, 4]) : Math.floor(rnd() * 7), t + (b * beat) / 2, beat / 2, 0, 0.6);
  });
  return { job: 'made', want: { root: K.PITCHES[root], scale }, sound: parts, notes, secs: 16 * beat, drum: drums.length && rnd() < 0.4 ? one(drums) : null, cents: rnd() < 0.3 ? rnd() * 60 - 30 : 0 };
}
function jobs(half) {
  const db = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'sample-shelf', 'shelf.json'), 'utf8'));
  const all = Object.values(db.files).filter((r) => r.wav && r.duration && !r.error && ((hash(r.folder) >>> 8) % 2 === 0) === (half === 'tune') && fs.existsSync(r.wav)).sort((a, b) => hash(a.name) - hash(b.name));
  const pick = (r, job, want) => ({ job, want, file: r.wav, dur: r.duration, sound: soundOf(r) || '?' });
  const bare = (r) => statedKind({ name: r.name, folder: r.folder });
  const shots = few(all.filter((r) => K.noteFromName(r.name) && kindOf(r) === 'oneshot' && !isDrum(r) && r.duration >= 0.5), 24, 1500).map((r) => ({ file: r.wav, pc: K.pitchClass(K.noteFromName(r.name)), folder: r.folder, sound: soundOf(r) || '?' }));
  const drums = few(all.filter((r) => kindOf(r) === 'loop' && isDrum(r)), 3, 60).map((r) => r.wav);
  return [
    ...Array.from({ length: 300 }, (_, i) => made(i + (half === 'tune' ? 0 : 1000), shots, drums)),
    ...few(all.filter((r) => { const k = K.keyFromName(r.name); return k && k.scale && kindOf(r) === 'loop' && !isDrum(r) && r.duration >= 1.5; }), 20, 1000).map((r) => pick(r, 'key', K.keyFromName(r.name))),
    ...few(all.filter((r) => K.noteFromName(r.name) && kindOf(r) === 'oneshot' && !isDrum(r)), 6, 500).map((r) => pick(r, 'note', K.noteFromName(r.name))),
    ...few(all.filter((r) => r.duration >= 2 && bare(r) === 'loop'), 6, 250).map((r) => pick(r, 'onsets', 'loop')),
    ...few(all.filter((r) => r.duration >= 2 && bare(r) === 'oneshot'), 6, 250).map((r) => pick(r, 'onsets', 'oneshot')),
  ];
}

if (isMainThread) {
  const [who = 'own', half = 'tune', threads = '4'] = process.argv.slice(2);
  const only = process.env.ONLY, all = jobs(half), list = only ? all.filter((j) => j.job === only) : all, res = [];
  let next = 0, live = 0;
  const end = () => {
    const of = (...j) => res.filter((r) => j.includes(r.job) && !r.error), pct = (a, b) => `${a}/${b} ${b ? ((100 * a) / b).toFixed(1) : '-'}%`;
    const count = (l, f) => pct(l.filter(f).length, l.length), ms = (l) => (l.reduce((s, r) => s + r.ms, 0) / (l.length || 1)).toFixed(1) + ' ms each';
    const lock = (r) => r.got && [0, 1].includes(K.keyRelation(r.want.root, r.want.scale, r.got.root, r.got.scale));
    const note = of('note'), ons = of('onsets'), said = note.filter((r) => r.got);
    console.log(`${who}, ${half} half, ${res.filter((r) => r.error).length} unreadable`);
    for (const job of ['key', 'made']) {
      const key = of(job);
      console.log(`${job.padEnd(6)} right or relative ${count(key, lock)} | exact ${count(key, (r) => r.got && r.got.root === r.want.root && r.got.scale === r.want.scale)} | ${ms(key)}`);
      for (const s of [...new Set(key.map((r) => r.sound))].sort()) console.log(`       ${s}: ${count(key.filter((r) => r.sound === s), lock)}`);
    }
    console.log(`note   answers ${pct(said.length, note.length)} | right ${count(said, (r) => r.got === r.want)} | ${ms(note)}`);
    console.log(`onsets loops with 4+ ${count(ons.filter((r) => r.want === 'loop'), (r) => r.got >= 4)} | one-shots with fewer ${count(ons.filter((r) => r.want === 'oneshot'), (r) => r.got < 4)} | ${ms(ons)}`);
  };
  for (let t = 0; t < +threads; t++) {
    const w = new Worker(__filename, { workerData: { who } });
    const give = () => { if (next < list.length) w.postMessage(list[next++]); else { w.terminate(); if (!--live) end(); } };
    live++; w.on('message', (r) => { res.push(r); give(); }); give();
  }
} else {
  const { hear, mono } = require('../lib/hear');
  const ears = require(process.env.EARS || '../lib/listen');
  const shots = new Map();
  const shot = async (f) => { if (!shots.has(f)) { const x = mono(await hear(f, 4), 44100, 4); let p = 1e-6; for (const v of x) p = Math.max(p, Math.abs(v)); shots.set(f, x.map((v) => v / p)); } return shots.get(f); };
  async function play(j) {
    const o = new Float32Array(Math.round(j.secs * 44100));
    for (const n of j.notes) {
      const x = await shot(n.file), q = 2 ** ((n.d + j.cents / 100) / 12), at = Math.round(n.at * 44100), len = Math.min(n.len * 44100, (x.length - 2) / q, o.length - at);
      for (let i = 0; i < len; i++) { const p = i * q, k = p | 0; o[at + i] += (x[k] + (x[k + 1] - x[k]) * (p - k)) * n.gain * Math.min(1, (len - i) / 400); }
    }
    if (j.drum) { const d = await shot(j.drum); for (let i = 0; i < o.length; i++) o[i] += d[i % d.length] * 0.5; }
    let p = 1e-6; for (const v of o) p = Math.max(p, Math.abs(v));
    return o.map((v) => (v / p) * 0.8);
  }
  parentPort.on('message', async (j) => {
    try {
      const a = j.file && await hear(j.file);
      const x = j.job === 'made' ? await play(j) : mono(a, 44100, j.job === 'note' ? 3 : j.job === 'onsets' ? 8 : undefined), t = performance.now();
      const got = ['key', 'made'].includes(j.job) ? (await ears.detect(x, j.dur || j.secs, false, true)).key : j.job === 'note' ? ears.noteOf(x) : ears.onsetsIn(x);
      parentPort.postMessage({ ...j, notes: 0, got, ms: performance.now() - t });
    } catch (e) { parentPort.postMessage({ ...j, error: e.message }); }
  });
}
