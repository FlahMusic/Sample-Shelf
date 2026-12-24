// the phone's worker: listens to one sound at a time, renders stretched loops, lays out the map.
// the page (phone.js) reads and decodes files, because only a page can decode mp3 and friends
const K = require('../../lib/keys');
const { kindOf, statedKind } = require('../../lib/classify');
const { parseWav, wavPeaks } = require('../../lib/peaks');
const { mono } = require('../../lib/hear');
const { brightOf } = require('../../lib/bright');
const { melOf, MELS } = require('../../lib/clap');
const { noteOf, detect } = require('../../lib/listen');
const { stretchLoop, useWasm } = require('../../lib/stretch');

// how it sounds, as 32 numbers. the desktop app's sound model is a 118 mb download, too much for a phone, so these come
// straight from the spectrum: its shape (16), how each part of it moves (8), how the level falls after the hit (8)
function soundOf32(x) {
  const mel = melOf(x), n = Math.max(1, Math.min(1001, Math.ceil(x.length / 480)));
  const lev = new Float64Array(n), band = Array.from({ length: 16 }, () => new Float64Array(n));
  for (let t = 0; t < n; t++) for (let b = 0; b < 16; b++) {
    let p = 0;
    for (let m = 0; m < MELS / 16; m++) p += 10 ** (mel[t * MELS + b * (MELS / 16) + m] / 10);
    band[b][t] = p; lev[t] += p;
  }
  let top = 0, at = 0, all = 0;
  for (let t = 0; t < n; t++) { all += lev[t]; if (lev[t] > top) { top = lev[t]; at = t; } }
  if (!top) return null;
  const db = (v) => Math.max(-60, 10 * Math.log10(v + 1e-12));
  const out = band.map((b) => (db(b.reduce((s, v) => s + v, 0) / all) + 25) / 60);
  for (let k = 0; k < 8; k++) {
    let s = 0, s2 = 0;
    for (let t = 0; t < n; t++) { const v = db((band[k * 2][t] + band[k * 2 + 1][t]) / top); s += v; s2 += v * v; }
    out.push(Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) / 60);
  }
  for (const d of [2, 5, 10, 20, 40, 80, 160, 320]) out.push(at + d < n ? (db(lev[at + d] / top) + 60) / 120 : 0);
  return out.map((v) => Math.round(v * 1e4) / 1e4);
}

const floats = (w, frames) => ({ rate: w.rate, chs: Array.from({ length: Math.min(2, w.ch) }, (_, c) => { const o = new Float32Array(frames); for (let i = 0; i < frames; i++) o[i] = w.read(i, c); return o; }) });
const wavOf = (bytes) => { const w = parseWav(Buffer.from(bytes)); if (!w) throw new Error('can\'t read this file'); return w; };
const jobs = {
  // rec = what the page knows about the file. sound = { bytes } (a wav or aiff) or { rate, chs, duration } (decoded)
  listen({ rec, sound }) {
    const r = { ...rec };
    let a, pk;
    if (sound.bytes) {
      const w = wavOf(sound.bytes);
      r.duration = w.frames / w.rate; r.sampleRate = w.rate; r.channels = w.ch;
      a = floats(w, Math.min(w.frames, w.rate * 30));
      pk = wavPeaks(Buffer.from(sound.bytes));
    } else {
      r.duration = sound.duration; r.channels = sound.chs.length;
      a = { rate: sound.rate, chs: sound.chs };
      pk = sound.pk;
    }
    a.frames = a.chs[0].length;
    r.pk = pk;
    let bpm = K.bpmFromName(r.name, r.duration);
    r.bpmSrc = bpm ? 'name' : null;
    let key = K.keyFromName(r.name);
    if (!key) { const note = K.noteFromName(r.name); if (note) key = { root: note, scale: null }; }
    r.keySrc = key ? 'name' : null;
    const short = r.duration < 1.5, said = statedKind(r);
    const x = mono(a, 44100);
    if (!bpm && !short && said !== 'oneshot') {
      const d = detect(x, r.duration, true, false, said !== 'loop');
      return Promise.resolve(d).then((got) => { if (got.bpm) { bpm = got.bpm; r.bpmSrc = 'auto'; } if (got.onsets != null) r.onsets = got.onsets; return rest(); });
    }
    return rest();
    async function rest() {
      r.bpm = bpm || null;
      const oneshot = kindOf(r) === 'oneshot';
      if (!oneshot && !key) { key = K.keyFromFolder(r.folder); if (key) r.keySrc = 'folder'; }
      if (!oneshot && !short && (!key || !key.scale)) {
        const d = await detect(x, r.duration, false, true);
        if (d.key && key && !key.scale && key.root === d.key.root) key.scale = d.key.scale;
        else if (d.key && !key) { key = d.key; r.keySrc = 'auto'; }
      }
      if (oneshot && !key) { const note = noteOf(mono(a, 44100, 3)); if (note) { key = { root: note, scale: null }; r.keySrc = 'auto'; } }
      r.key = key ? key.root : null; r.scale = key ? key.scale || null : null;
      r.br = brightOf({ rate: a.rate, ch: a.chs.length, frames: a.frames, read: (i, c) => a.chs[c][i] });
      r.feat = soundOf32(mono(a, 48000, 10));
      return r;
    }
  },
  async render({ sound, opts, wasm }) {
    useWasm(wasm);
    const src = sound.bytes ? (() => { const w = wavOf(sound.bytes); return floats(w, w.frames); })() : sound;
    return { rate: src.rate, chans: await stretchLoop(src.chs, src.rate, opts) };
  },
  // lib/layout.js runs when it's loaded and posts its own messages
  layout(data) { self.shelfData = data; require('../../lib/layout'); return null; },
};
self.onmessage = async ({ data: { n, what, arg } }) => {
  try {
    const res = await jobs[what](arg);
    if (what !== 'layout') self.postMessage({ n, res }, res.chans ? res.chans.map((c) => c.buffer) : []);
  } catch (err) { self.postMessage({ n, error: String((err && err.message) || err) }); }
};
