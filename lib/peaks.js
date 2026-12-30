// a small waveform for a list row: the loudest sample in each of `bins` slices of a wav or aiff, 0..255,
// scaled to the file's own loudest point. wav: pcm 8/16/24/32 and float 32/64 (plain or extensible).
// aiff / aiff-c: pcm 8/16/24/32 (big-endian, or little-endian "sowt") and float 32/64

// an aiff's sample rate: an 80-bit extended float
function ext80(b, o) {
  const exp = b.readUInt16BE(o) & 0x7fff, hi = b.readUInt32BE(o + 2), lo = b.readUInt32BE(o + 6);
  if (!exp && !hi && !lo) return 0;
  return (hi * 2 ** 32 + lo) * 2 ** (exp - 16383 - 63);
}
function parseAiff(buf) {
  const kind = buf.toString('ascii', 8, 12);
  if (kind !== 'AIFF' && kind !== 'AIFC') return null;
  let comm = null, data = null;
  for (let p = 12; p + 8 <= buf.length;) {
    const id = buf.toString('ascii', p, p + 4);
    const size = buf.readUInt32BE(p + 4);
    if (id === 'COMM' && p + 26 <= buf.length) {
      comm = { ch: buf.readUInt16BE(p + 8), frames: buf.readUInt32BE(p + 10), bits: buf.readUInt16BE(p + 14), rate: Math.round(ext80(buf, p + 16)) };
      comm.comp = kind === 'AIFC' && size >= 22 && p + 30 <= buf.length ? buf.toString('ascii', p + 26, p + 30) : 'NONE';
    } else if (id === 'SSND' && p + 16 <= buf.length) {
      data = [p + 16 + buf.readUInt32BE(p + 8), Math.min(buf.length, p + 8 + size)];
    }
    p += 8 + size + (size & 1);
  }
  if (!comm || !data || !comm.ch) return null;
  const bytes = Math.ceil(comm.bits / 8), c = comm.comp.toLowerCase();
  const rd = c === 'fl32' ? (bytes === 4 ? (o) => sane(buf.readFloatBE(o)) : null)
    : c === 'fl64' ? (bytes === 8 ? (o) => sane(buf.readDoubleBE(o)) : null)
    : c === 'sowt' ? (bytes === 2 ? (o) => buf.readInt16LE(o) / 32768 : bytes === 3 ? (o) => buf.readIntLE(o, 3) / 8388608 : bytes === 4 ? (o) => buf.readInt32LE(o) / 2147483648 : null)
    : c === 'none' || c === 'twos' ? (bytes === 1 ? (o) => buf.readInt8(o) / 128 : bytes === 2 ? (o) => buf.readInt16BE(o) / 32768 : bytes === 3 ? (o) => buf.readIntBE(o, 3) / 8388608 : bytes === 4 ? (o) => buf.readInt32BE(o) / 2147483648 : null)
    : null;
  if (!rd) return null;
  const frame = bytes * comm.ch;
  const frames = Math.min(comm.frames, Math.floor((data[1] - data[0]) / frame));
  if (frames < 1) return null;
  return { rate: comm.rate, ch: comm.ch, frames, read: (f, ch) => rd(data[0] + f * frame + ch * bytes) };
}

// where the audio sits in a wav (or aiff) and how to read one sample: { rate, ch, frames, read(frame, channel) }, or null
// a crashed plugin can leave samples in a float wav that aren't numbers, or are huge: silence, or one of them ruins a
// whole stretched loop
const sane = (v) => (Math.abs(v) < 1000 ? v : 0);
function parseWav(buf) {
  if (buf.length >= 54 && buf.toString('ascii', 0, 4) === 'FORM') return parseAiff(buf);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let fmt = null, data = null;
  for (let p = 12; p + 8 <= buf.length;) {
    const id = buf.toString('ascii', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      let tag = buf.readUInt16LE(p + 8);
      if (tag === 0xfffe && size >= 26) tag = buf.readUInt16LE(p + 32);
      fmt = { tag, ch: buf.readUInt16LE(p + 10), rate: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    } else if (id === 'data') {
      data = [p + 8, Math.min(buf.length, p + 8 + size)];
      break;
    }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data || !fmt.ch || !fmt.rate) return null;
  const bytes = fmt.bits / 8;
  const rd = fmt.tag === 3
    ? (bytes === 4 ? (o) => sane(buf.readFloatLE(o)) : bytes === 8 ? (o) => sane(buf.readDoubleLE(o)) : null)
    : bytes === 1 ? (o) => (buf[o] - 128) / 128
    : bytes === 2 ? (o) => buf.readInt16LE(o) / 32768
    : bytes === 3 ? (o) => buf.readIntLE(o, 3) / 8388608
    : bytes === 4 ? (o) => buf.readInt32LE(o) / 2147483648
    : null;
  if (!rd) return null;
  const frame = bytes * fmt.ch;
  const frames = Math.floor((data[1] - data[0]) / frame);
  if (frames < 1) return null;
  return { rate: fmt.rate, ch: fmt.ch, frames, read: (f, c) => rd(data[0] + f * frame + c * bytes) };
}

function wavPeaks(buf, bins = 48) {
  const w = parseWav(buf);
  if (!w) return null;
  const { frames } = w;
  // long files: look at up to ~64k frames per slice, enough to find the peaks without reading every sample
  const out = new Float32Array(bins);
  for (let b = 0; b < bins; b++) {
    const s = Math.floor((b * frames) / bins), e = Math.max(s + 1, Math.floor(((b + 1) * frames) / bins));
    const step = Math.max(1, Math.floor((e - s) / 65536));
    let m = 0;
    for (let f = s; f < e; f += step) {
      for (let c = 0; c < w.ch; c++) { const v = Math.abs(w.read(f, c)); if (v > m) m = v; }
    }
    out[b] = m;
  }
  let top = 0;
  for (const v of out) if (v > top) top = v;
  const q = Buffer.alloc(bins);
  for (let b = 0; b < bins; b++) q[b] = top ? Math.round(Math.min(1, out[b] / top) * 255) : 0;
  return q.toString('base64');
}

module.exports = { parseWav, wavPeaks, sane };
