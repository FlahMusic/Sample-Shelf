// the stretch + transpose for processed copies: rubber band 3.3 with its best engine (R3, "finer"), offline, so it
// sees the whole loop before it renders. runs as a worker: reads any sound on the shelf, posts back float samples
const { parentPort, isMainThread } = require('worker_threads');
const fs = require('fs');
const { parseWav } = require('./peaks');
const { wavBytesSync } = require('./decode');

const OFFLINE = 0, TOGETHER = 0x10000000, FORMANT = 0x01000000, FINER = 0x20000000;

let rb = null, wasm = null;
const useWasm = (bytes) => { wasm = bytes; }; // the phone app can't read it off a disk
async function load() {
  if (rb) return rb;
  const { RubberBandInterface } = require('rubberband-wasm');
  const bytes = wasm || fs.readFileSync(require.resolve('rubberband-wasm/dist/rubberband.wasm'));
  rb = await RubberBandInterface.initialize(await WebAssembly.compile(bytes));
  return rb;
}

// chans: Float32Array per channel -> the same, outN = round(n / rate) samples long
async function stretch(chans, sr, { rate, semis, formant }) {
  const api = await load();
  const n = chans[0].length, ch = chans.length;
  const st = api.rubberband_new(sr, ch, OFFLINE | FINER | TOGETHER | (formant ? FORMANT : 0), 1 / rate, 2 ** (semis / 12));
  const BLOCK = 4096;
  const ptrs = api.malloc(ch * 4);
  const bufs = chans.map((_, c) => { const p = api.malloc(BLOCK * 4); api.memWritePtr(ptrs + c * 4, p); return p; });
  const total = Math.round(n / rate);
  const out = chans.map(() => new Float32Array(total));
  let got = 0;
  const pull = () => {
    for (let have; (have = api.rubberband_available(st)) > 0;) {
      const k = api.rubberband_retrieve(st, ptrs, Math.min(have, BLOCK));
      if (!k) break;
      const keep = Math.min(k, total - got);
      if (keep > 0) for (let c = 0; c < ch; c++) out[c].set(api.memReadF32(bufs[c], keep), got);
      got += Math.max(0, keep);
    }
  };
  const feed = (fn, each) => {
    for (let i = 0; i < n; i += BLOCK) {
      const k = Math.min(BLOCK, n - i);
      for (let c = 0; c < ch; c++) api.memWrite(bufs[c], chans[c].subarray(i, i + k));
      fn.call(api, st, ptrs, k, i + k >= n ? 1 : 0);
      if (each) each();
    }
  };
  try {
    api.rubberband_set_expected_input_duration(st, n);
    feed(api.rubberband_study);
    feed(api.rubberband_process, pull);
    pull();
  } finally {
    api.rubberband_delete(st);
    bufs.forEach((p) => api.free(p)); api.free(ptrs);
  }
  return out;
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
module.exports = { stretch, stretchLoop, readChans, useWasm };
