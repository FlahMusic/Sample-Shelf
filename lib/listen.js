// what essentia hears: tempo, key, a one-shot's note, onsets. x = mono floats at 44.1 kHz. the phone app uses these too
const K = require('./keys');

let essentia = null;
function getEssentia() {
  if (!essentia) {
    const { EssentiaWASM, Essentia } = require('essentia.js');
    essentia = new Essentia(EssentiaWASM);
  }
  return essentia;
}

function snapLoopBpm(bpm, dur) {
  // trimmed loops: if a whole number of 4/4 bars fits the detected tempo, use the exact value
  for (const bars of [1, 2, 4, 8, 16, 32]) {
    const exact = (bars * 4 * 60) / dur;
    if (Math.abs(exact - bpm) / bpm < 0.03) return Math.round(exact * 100) / 100;
  }
  return Math.round(bpm * 10) / 10;
}

// a one-shot's note: essentia's yin (fft) pitch per frame, the most common note among confident frames.
// on 476 of flah's one-shots with the note in the name: gives a note on 85%, right on 96% of those
// (the key detector, used before, was right on 88% and always answered)
function noteOf(x) {
  const e = getEssentia();
  const frame = 4096, hop = 2048; // hop 1024 was no more accurate, at twice the time
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const count = {};
  let best = null, frames = 0;
  for (let s = 0; s + frame <= x.length; s += hop) {
    const fr = x.subarray(s, s + frame);
    let rms = 0;
    for (let i = 0; i < frame; i++) rms += fr[i] * fr[i];
    if (Math.sqrt(rms / frame) < peak * 0.03) continue; // about 30 dB under the peak: tail, skip
    const v = e.arrayToVector(fr);
    const w = e.Windowing(v, true, frame, 'hann');
    const sp = e.Spectrum(w.frame, frame);
    const p = e.PitchYinFFT(sp.spectrum, frame, true, 4200, 25, 44100, 1);
    v.delete(); w.frame.delete(); sp.spectrum.delete();
    if (!(p.pitch > 0 && p.pitchConfidence >= 0.8)) continue;
    const m = Math.round(69 + 12 * Math.log2(p.pitch / 440));
    count[m] = (count[m] || 0) + 1;
    frames++;
    if (best == null || count[m] > count[best]) best = m;
  }
  return frames >= 3 ? K.PITCHES[((best % 12) + 12) % 12] : null;
}

// onsets (essentia OnsetRate) in the first 8 s. a phrase has several, a single hit or a held note has 1-2.
// on flah's shelf, 99% of files 2 s+ that their words call loops have 4 or more, 76% of one-shots fewer
function onsetsIn(x) {
  const e = getEssentia();
  const v = e.arrayToVector(x.subarray(0, 44100 * 8));
  try {
    const o = e.OnsetRate(v);
    const n = e.vectorToArray(o.onsets).length;
    o.onsets.delete();
    return n;
  } finally { v.delete(); }
}
const PHRASE = 4;

// phrase = also count onsets: a tempo only sticks when there are enough of them (files whose words don't say)
async function detect(samples, dur, needBpm, needKey, phrase) {
  const e = getEssentia();
  const v = e.arrayToVector(samples);
  const res = {};
  try {
    if (needBpm && dur >= 2) {
      const r = e.RhythmExtractor2013(v, 208, 'multifeature', 40);
      // essentia docs: confidence (1.5, 3.5] = good, below that = not worth showing
      if (r.bpm > 0 && r.confidence > 1.5) res.bpm = snapLoopBpm(r.bpm, dur);
      for (const k of Object.keys(r)) if (r[k] && typeof r[k].delete === 'function') r[k].delete();
      if (res.bpm && phrase) {
        res.onsets = onsetsIn(samples);
        if (res.onsets < PHRASE) delete res.bpm;
      }
    }
    if (needKey) {
      const k = e.KeyExtractor(v);
      const root = K.normRoot(k.key);
      if (root) res.key = { root, scale: k.scale === 'minor' ? 'minor' : 'major' };
    }
  } finally {
    v.delete();
  }
  return res;
}

module.exports = { snapLoopBpm, noteOf, onsetsIn, detect, PHRASE };
