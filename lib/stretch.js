// the stretch + transpose for processed copies: signalsmith stretch, offline, for the tempo and our own resampler for
// the pitch. runs as a worker: reads any sound on the shelf, posts back float samples
const { parentPort, isMainThread } = require('worker_threads');
const { parseWav } = require('./peaks');
const { wavBytesSync } = require('./decode');

// how much sound it looks at at once: long keeps held notes clean, short keeps drums tight
const LOOK = 0.16, LOOK_DRUMS = 0.08;
let engine = null;
const load = () => (engine = engine || require('./signalsmith')());

// tempo only. chans: Float32Array per channel -> the same, round(n / rate) samples long. formants: moves the vowels, not the notes
async function slide(chans, sr, rate, look, formants) {
  const m = await load();
  const n = chans[0].length, ch = chans.length, total = Math.round(n / rate), BLOCK = 1024;
  m._configure(ch, Math.round(look * sr), Math.round(look * sr / 4), 0);
  m._reset();
  m._setTransposeSemitones(0, 0.5);
  m._setFormantSemitones(12 * Math.log2(formants), 0);
  m._setFormantBase(0);
  const ahead = m._inputLatency(), late = m._outputLatency();
  const size = Math.ceil(Math.max(ahead + late * rate, BLOCK * rate, BLOCK)) + 8;
  const at = m._setBuffers(ch, size);
  const mem = (i, len) => new Float32Array(m.HEAP8.buffer, at + i * size * 4, len); // it can move
  const feed = (from, to) => {
    for (let c = 0; c < ch; c++) {
      const v = mem(c, to - from), a = Math.max(0, from), b = Math.min(n, to);
      v.fill(0);
      if (b > a) v.set(chans[c].subarray(a, b), a - from);
    }
  };
  const until = (o) => Math.round((o + late) * rate) + ahead; // how far in it has to have heard for output o
  let pos = until(0);
  feed(0, pos);
  m._seek(pos, rate);
  const out = chans.map(() => new Float32Array(total));
  for (let o = 0; o < total; o += BLOCK) {
    const k = Math.min(BLOCK, total - o), to = until(o + k);
    feed(pos, to);
    m._process(to - pos, k);
    pos = to;
    for (let c = 0; c < ch; c++) out[c].set(mem(c + ch, k), o);
  }
  return out;
}

// reads a sound k times as fast: k > 1 = higher and shorter. windowed sinc, and what would land above the top is
// taken out first, so nothing folds back (aliasing)
function resample(d, k, total) {
  const cut = Math.min(1, 1 / k) * 0.95, half = 48 / cut, FINE = 512, n = d.length;
  const bessel = (x) => { let s = 1, t = 1; for (let i = 1; i < 30; i++) { t *= (x / 2 / i) ** 2; s += t; } return s; };
  const tab = new Float32Array(Math.ceil(half * FINE) + 2), top = bessel(10);
  for (let i = 0; i < tab.length; i++) {
    const x = i / FINE, u = x / half, a = Math.PI * x * cut;
    tab[i] = u >= 1 ? 0 : cut * (i ? Math.sin(a) / a : 1) * bessel(10 * Math.sqrt(1 - u * u)) / top;
  }
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * k, b = Math.min(n - 1, Math.floor(p + half));
    let s = 0;
    for (let j = Math.max(0, Math.ceil(p - half)); j <= b; j++) {
      const q = Math.abs(p - j) * FINE, t = q | 0;
      s += d[j] * (tab[t] + (tab[t + 1] - tab[t]) * (q - t));
    }
    out[i] = s;
  }
  return out;
}

// chans: Float32Array per channel -> the same, outN = round(n / rate) samples long. a transpose is made longer or
// shorter first and then read faster or slower: that stays cleaner than the engine's own pitch shift
async function stretch(chans, sr, { rate, semis, formant, drums }) {
  const k = 2 ** ((semis || 0) / 12);
  const out = await slide(chans, sr, rate / k, drums ? LOOK_DRUMS : LOOK, formant ? 1 / k : 1);
  return semis ? out.map((d) => resample(d, k, Math.round(chans[0].length / rate))) : out;
}

// a loop: it gets 0.4 s of its own end in front and its own start behind, so the stretcher hears it going round.
// the padding is cut off after, and the first 15 ms fade in from what came right after the end, so the last sample
// runs straight into the first
async function stretchLoop(chans, sr, o) {
  const n = chans[0].length;
  const pad = Math.min(n, Math.round(sr * 0.4));
  const ext = chans.map((d) => { const e = new Float32Array(n + 2 * pad); e.set(d.subarray(n - pad), 0); e.set(d, pad); e.set(d.subarray(0, pad), pad + n); return e; });
  const all = await stretch(ext, sr, o);
  const outN = Math.round(n / o.rate), skip = Math.round(pad / o.rate);
  const X = Math.min(Math.round(sr * 0.015), outN, all[0].length - skip - outN);
  const out = all.map((d) => {
    const r = d.slice(skip, skip + outN);
    for (let i = 0; i < X; i++) { const g = i / X; r[i] = d[skip + outN + i] * (1 - g) + r[i] * g; }
    return r;
  });
  if (o.drums && !o.semis) keepHits(chans, out, sr, o.rate);
  return out;
}

// where hits start: the level (above 150 Hz, 1 ms steps) jumps to 4x what it was just before
function hitsOf(chans, sr) {
  const n = chans[0].length, h = Math.max(1, Math.round(sr / 1000)), m = Math.floor(n / h);
  const a = Math.exp(-2 * Math.PI * 150 / sr);
  const e = new Float32Array(m);
  for (const d of chans) {
    let lp = 0;
    for (let i = 0; i < m * h; i++) { lp = d[i] + a * (lp - d[i]); const y = d[i] - lp; e[(i / h) | 0] += y * y; }
  }
  let top = 0;
  for (let i = 0; i < m; i++) { e[i] = Math.sqrt(e[i] / h); if (e[i] > top) top = e[i]; }
  const hits = [];
  for (let i = 0; i < m; i++) {
    if (e[i] < top * 0.08 || (hits.length && i * h - hits[hits.length - 1] < sr * 0.045)) continue;
    let was = 0, k = 0;
    for (let j = Math.max(0, i - 24); j < i - 1; j++) { was += e[j]; k++; }
    if (!k || e[i] > 4 * was / k) hits.push(i * h);
  }
  return hits;
}
// drums, tempo only: any stretcher blurs the front of a hit. so each one gets its original samples back, from just
// before it to ~50 ms in, at its exact new spot. the stretched sound fills what's between
function keepHits(src, out, sr, rate) {
  const n = src[0].length, outN = out[0].length;
  const hits = hitsOf(src, sr);
  const FIN = Math.round(sr * 0.004);
  for (let k = 0; k < hits.length; k++) {
    const at = hits[k], to = Math.round(at / rate);
    const before = k ? to - Math.round(hits[k - 1] / rate) : to;
    const after = (k + 1 < hits.length ? Math.round(hits[k + 1] / rate) : outN) - to;
    const pre = Math.min(Math.round(sr * 0.028), Math.floor(before * 0.35), at);
    const post = Math.min(Math.round(sr * 0.055), Math.floor(after * 0.6), n - at);
    const fin = Math.min(FIN, pre), fout = Math.floor(post * 0.45);
    for (let i = -pre; i < post; i++) {
      const g = i < fin - pre ? (i + pre) / fin : i > post - fout ? (post - i) / fout : 1;
      for (let c = 0; c < src.length; c++) out[c][to + i] = src[c][at + i] * g + out[c][to + i] * (1 - g);
    }
  }
}

function readChans(file) {
  const w = parseWav(wavBytesSync(file));
  if (!w) throw new Error('can\'t read this file');
  const chans = Array.from({ length: w.ch }, () => new Float32Array(w.frames));
  for (let c = 0; c < w.ch; c++) for (let i = 0; i < w.frames; i++) chans[c][i] = w.read(i, c);
  return { rate: w.rate, chans };
}

if (!isMainThread && parentPort) {
  parentPort.on('message', async ({ job, file, opts }) => {
    try {
      const src = readChans(file);
      const chans = await stretchLoop(src.chans, src.rate, opts);
      parentPort.postMessage({ job, rate: src.rate, chans }, chans.map((c) => c.buffer));
    } catch (err) { parentPort.postMessage({ job, error: err.message }); }
  });
}
module.exports = { stretch, stretchLoop, resample, readChans };
