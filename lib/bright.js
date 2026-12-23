// how high or low a sample sounds, for the map's height: the spectral centroid (the "centre of mass" of
// its spectrum) of the first 3 s, as log2 Hz. averaged over frames weighted by loudness, leaving out
// frames more than 40 dB under the loudest. at most 24 frames, spread out. reads wavs directly (no ffmpeg),
// only its first 2 mb (3 s of 96k 24-bit stereo is 1.7 mb)
const fs = require('fs');
const { parseWav } = require('./peaks');
const { wavBytesSync } = require('./decode');

const N = 2048;
const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const REV = new Uint32Array(N);
for (let i = 0, j = 0; i < N; i++) { REV[i] = j; let bit = N >> 1; while (j & bit) { j ^= bit; bit >>= 1; } j |= bit; }

function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = REV[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= N; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < h; j++) {
        const k = i + j + h;
        const vr = re[k] * cr - im[k] * ci, vi = re[k] * ci + im[k] * cr;
        re[k] = re[i + j] - vr; im[k] = im[i + j] - vi;
        re[i + j] += vr; im[i + j] += vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function brightness(file) {
  const fd = fs.openSync(file, 'r');
  let buf;
  try {
    buf = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 2 << 20));
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally { fs.closeSync(fd); }
  return brightOf(parseWav(buf) || parseWav(wavBytesSync(file, 3)));
}
// w = { rate, ch, frames, read(frame, channel) }
function brightOf(w) {
  if (!w) return null;
  const len = Math.min(w.frames, w.rate * 3);
  const re = new Float64Array(N), im = new Float64Array(N);
  const frames = [];
  const count = Math.max(1, Math.min(24, Math.floor(len / N)));
  const step = count > 1 ? (len - N) / (count - 1) : 0;
  for (let f = 0; f < count; f++) {
    const s = Math.round(f * step);
    for (let i = 0; i < N; i++) {
      let v = 0;
      if (s + i < len) for (let c = 0; c < w.ch; c++) v += w.read(s + i, c);
      re[i] = (v / w.ch) * WIN[i]; im[i] = 0;
    }
    fft(re, im);
    let e = 0, fe = 0;
    for (let k = 1; k < N / 2; k++) { const m = Math.hypot(re[k], im[k]); e += m; fe += m * k; }
    if (e > 0) frames.push([e, ((fe / e) * w.rate) / N]);
  }
  if (!frames.length) return null;
  const top = Math.max(...frames.map((f) => f[0]));
  let a = 0, wsum = 0;
  for (const [e, c] of frames) if (e > top * 0.01 && c > 0) { a += e * Math.log2(c); wsum += e; }
  return wsum ? Math.round((a / wsum) * 100) / 100 : null;
}

module.exports = { brightness, brightOf };
