// beats and downbeats with beat this! (CPJKU, ismir 2024, mit licence; the "small0" checkpoint, 2.1M weights,
// onnx export from huggingface ashudesai/songbird-models), run with onnxruntime-node.
// its preprocessing (beat_this/preprocessing.py): 22,050 Hz mono (mean of the channels), stft 1024 / hop 441
// (50 frames a second) with a periodic hann window, centred (reflect pad), magnitude / sqrt(1024), 128 slaney
// mel bands 30 Hz - 11 kHz (no area normalisation), log1p(1000 x). out: beat + downbeat logits per frame.
// lib/tempo.js turns them into a bpm.
const fs = require('fs');

const MODEL = {
  url: 'https://huggingface.co/ashudesai/songbird-models/resolve/813eff2f8a91c564783f6194b062ade2b46a3ed6/small0.onnx',
  sha256: 'c462b064a4033050ca6a5354bf866ff4610ab1fd8f1dec1e494b20b22d870aea',
  size: 10401044,
  file: 'beat-this-small0.onnx',
};

const SR = 22050, FFT = 1024, HOP = 441, MELS = 128, BINS = FFT / 2 + 1;
const MAX = SR * 30; // the first 30 s is plenty for a loop

const hzToMel = (f) => (f >= 1000 ? 15 + Math.log(f / 1000) * (27 / Math.log(6.4)) : (3 * f) / 200);
const melToHz = (m) => (m >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)) : (200 * m) / 3);
const FILTERS = (() => {
  const lo = hzToMel(30), hi = hzToMel(11000);
  const f = Array.from({ length: MELS + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (MELS + 1)));
  const fft = Array.from({ length: BINS }, (_, j) => (j * (SR / 2)) / (BINS - 1));
  return Array.from({ length: MELS }, (_, i) => {
    const w = new Float64Array(BINS);
    let a = BINS, z = 0;
    for (let j = 0; j < BINS; j++) {
      const down = (fft[j] - f[i]) / (f[i + 1] - f[i]);
      const up = (f[i + 2] - fft[j]) / (f[i + 2] - f[i + 1]);
      w[j] = Math.max(0, Math.min(down, up));
      if (w[j] > 0) { a = Math.min(a, j); z = j; }
    }
    return { w, a, z };
  });
})();
const WINDOW = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));

// in-place radix-2 fft
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2;
        const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// x = mono floats at 22,050 Hz -> { data: Float32Array [frames x 128], frames }
function melOf(x) {
  const n = Math.min(x.length, MAX);
  const half = FFT / 2;
  const pad = new Float64Array(n + FFT);
  for (let i = 0; i < n; i++) pad[half + i] = x[i];
  // reflect, like numpy's pad mode "reflect" (short clips reflect back and forth)
  const at = (i) => { if (n === 1) return x[0]; const p = 2 * (n - 1); let k = ((i % p) + p) % p; if (k >= n) k = p - k; return x[k]; };
  for (let i = 1; i <= half; i++) { pad[half - i] = at(i); pad[half + n - 1 + i] = at(n - 1 - i); }
  const frames = 1 + Math.floor(n / HOP);
  const out = new Float32Array(frames * MELS);
  const re = new Float64Array(FFT), im = new Float64Array(FFT), mag = new Float64Array(BINS);
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < FFT; i++) { re[i] = pad[t * HOP + i] * WINDOW[i]; im[i] = 0; }
    fft(re, im);
    for (let j = 0; j < BINS; j++) mag[j] = Math.sqrt(re[j] * re[j] + im[j] * im[j]) / 32;
    for (let m = 0; m < MELS; m++) {
      const { w, a, z } = FILTERS[m];
      let s = 0;
      for (let j = a; j <= z; j++) s += w[j] * mag[j];
      out[t * MELS + m] = Math.log1p(1000 * s);
    }
  }
  return { data: out, frames };
}

let session = null, ort = null;
async function load(file) {
  if (session) return session;
  ort = require('onnxruntime-node');
  session = await ort.InferenceSession.create(file, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  return session;
}

// x = mono 22,050 Hz floats -> { beat, down } logits at 50 per second
async function beatsOf(file, x) {
  const s = await load(file);
  const { data, frames } = melOf(x);
  const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [1, frames, MELS]) });
  const [b, d] = s.outputNames.map((k) => res[k].data);
  return { beat: Float32Array.from(b), down: Float32Array.from(d) };
}

const haveFile = (file) => { try { return fs.statSync(file).size === MODEL.size; } catch { return false; } };

module.exports = { MODEL, SR, melOf, beatsOf, haveFile };
