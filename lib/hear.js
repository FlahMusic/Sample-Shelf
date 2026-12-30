// audio for measuring: the first 30 s of a file as floats, read once and resampled here as needed.
// pcm wavs and aiffs are read straight off the disk (starting ffprobe + ffmpeg for each took 60-150 ms a sound),
// everything else goes through ffmpeg once
const fs = require('fs');
const { spawn } = require('child_process');
const { FFMPEG } = require('./ffmpeg');
const { parseWav, sane } = require('./peaks');

const SECS = 30;

// a wav's chunks without reading its audio. null = not a plain pcm / float wav (ffprobe + ffmpeg take it)
// tagged = it carries id3 tags, so ffprobe should read those
function wavInfo(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const b = Buffer.alloc(48);
    if (size < 44 || fs.readSync(fd, b, 0, 12, 0) < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
    let fmt = null, data = null, tagged = false;
    for (let p = 12; p + 8 <= size;) {
      fs.readSync(fd, b, 0, 48, p);
      const id = b.toString('latin1', 0, 4), len = b.readUInt32LE(4);
      if (id === 'fmt ') {
        let tag = b.readUInt16LE(8);
        if (tag === 0xfffe && len >= 26) tag = b.readUInt16LE(32);
        fmt = { tag, ch: b.readUInt16LE(10), rate: b.readUInt32LE(12), bits: b.readUInt16LE(22) };
      } else if (id === 'data') { if (!data) data = [p + 8, Math.min(len, size - p - 8)]; } else if (id.toLowerCase() === 'id3 ') tagged = true;
      p += 8 + len + (len & 1);
    }
    if (!fmt || !data || !fmt.ch || fmt.ch > 2 || fmt.rate < 8000) return null;
    const ok = fmt.tag === 1 ? [8, 16, 24, 32].includes(fmt.bits) : fmt.tag === 3 && fmt.bits === 32;
    const frames = ok ? Math.floor(data[1] / ((fmt.bits / 8) * fmt.ch)) : 0;
    return frames ? { ...fmt, at: data[0], frames, tagged } : null;
  } finally { fs.closeSync(fd); }
}

function readWav(file, w, secs) {
  const n = Math.min(w.frames, Math.ceil(w.rate * secs)), step = w.bits / 8;
  const ab = new ArrayBuffer(n * step * w.ch), buf = Buffer.from(ab);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, w.at); } finally { fs.closeSync(fd); }
  const chs = Array.from({ length: w.ch }, () => new Float32Array(n));
  const src = w.tag === 3 ? new Float32Array(ab) : w.bits === 16 ? new Int16Array(ab) : w.bits === 32 ? new Int32Array(ab) : new Uint8Array(ab);
  for (let c = 0; c < w.ch; c++) {
    const o = chs[c];
    if (w.tag === 3) for (let i = 0, k = c; i < n; i++, k += w.ch) o[i] = sane(src[k]);
    else if (w.bits === 24) for (let i = 0, k = c * 3; i < n; i++, k += w.ch * 3) o[i] = ((src[k] << 8 | src[k + 1] << 16 | src[k + 2] << 24) >> 8) / 8388608;
    else if (w.bits === 8) for (let i = 0, k = c; i < n; i++, k += w.ch) o[i] = (src[k] - 128) / 128;
    else { const g = w.bits === 16 ? 1 / 32768 : 1 / 2147483648; for (let i = 0, k = c; i < n; i++, k += w.ch) o[i] = src[k] * g; }
  }
  return { rate: w.rate, chs };
}

function decode(file, secs) {
  return new Promise((resolve, reject) => {
    const ps = spawn(FFMPEG, ['-v', 'error', '-t', String(secs), '-i', file, '-map', '0:a:0', '-vn', '-c:a', 'pcm_f32le', '-f', 'wav', 'pipe:1'], { windowsHide: true });
    const out = [];
    let err = '';
    ps.stdout.on('data', (b) => out.push(b));
    ps.stderr.on('data', (b) => { if (err.length < 2000) err += b; });
    ps.on('error', reject);
    ps.on('close', (code) => {
      const w = code ? null : parseWav(Buffer.concat(out));
      if (!w) return reject(new Error(err.trim().split('\n').pop() || 'no audio in it'));
      resolve({ rate: w.rate, chs: Array.from({ length: w.ch }, (_, c) => { const o = new Float32Array(w.frames); for (let i = 0; i < o.length; i++) o[i] = w.read(i, c); return o; }) });
    });
  });
}

async function hear(file, secs = SECS) {
  const w = /\.(wav|wave|bwf)$/i.test(file) ? wavInfo(file) : null;
  const a = w ? readWav(file, w, secs) : await decode(file, secs);
  return { ...a, frames: a.chs[0].length };
}

// windowed-sinc resampling with one filter per output phase (kaiser, 16 zero crossings a side)
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const i0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
const tables = new Map();
function table(from, to) {
  const key = from + '>' + to;
  if (tables.has(key)) return tables.get(key);
  const g = gcd(from, to), L = to / g, M = from / g;
  const cut = Math.min(1, to / from) * 0.97, half = Math.ceil(16 / cut), taps = 2 * half;
  const f = new Float32Array(L * taps), norm = i0(9);
  for (let p = 0; p < L; p++) {
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const x = k - half + 1 - p / L, u = x / half;
      const v = Math.abs(u) >= 1 ? 0 : (x === 0 ? cut : Math.sin(Math.PI * cut * x) / (Math.PI * x)) * (i0(9 * Math.sqrt(1 - u * u)) / norm);
      f[p * taps + k] = v; sum += v;
    }
    for (let k = 0; k < taps; k++) f[p * taps + k] /= sum;
  }
  const t = { L, M, half, taps, f };
  tables.set(key, t);
  return t;
}
function resample(x, from, to) {
  if (from === to) return x;
  const { L, M, half, taps, f } = table(from, to);
  const n = Math.ceil((x.length * L) / M), out = new Float32Array(n), last = x.length;
  let at = 0, p = 0;
  for (let i = 0; i < n; i++) {
    const s = at - half + 1, o = p * taps;
    let v = 0;
    if (s >= 0 && s + taps <= last) for (let k = 0; k < taps; k++) v += x[s + k] * f[o + k];
    else for (let k = 0; k < taps; k++) { const j = s + k; if (j >= 0 && j < last) v += x[j] * f[o + k]; }
    out[i] = v;
    p += M; while (p >= L) { p -= L; at++; }
  }
  return out;
}

// the first `secs` as one channel at `rate`. stereo is (l + r) x 0.707, what ffmpeg's -ac 1 gives in floats (the shelf's
// numbers so far were measured that way); mean = a plain average
function mono(a, rate, secs = SECS, mean = false) {
  const n = Math.min(a.frames, Math.ceil(a.rate * secs)), c = a.chs.length;
  let x = a.chs[0].subarray(0, n);
  if (c > 1) {
    const g = mean ? 1 / c : c === 2 ? Math.SQRT1_2 : 1 / c, o = new Float32Array(n);
    for (const ch of a.chs) for (let i = 0; i < n; i++) o[i] += ch[i] * g;
    x = o;
  }
  return resample(x, a.rate, rate);
}

module.exports = { hear, wavInfo, mono, resample };
