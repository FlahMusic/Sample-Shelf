// any sound on the shelf as wav bytes. wavs and aiffs get read as they are, everything else goes through ffmpeg in
// memory, so nothing has to be converted on disk to be played, drawn or stretched.
// studio one loops (.audioloop, .musicloop) are zips with a wav or flac inside
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const { parseWav, sane } = require('./peaks');

const { FFMPEG } = require('./ffmpeg');
const isLoopFile = (f) => /\.(audioloop|musicloop)$/i.test(f);

// -> { ext, data, tempo }
function loopParts(file) {
  let zip = new AdmZip(file);
  let entries = zip.getEntries();
  // musicloop can hold an audioloop inside it
  const nested = entries.find((e) => /\.audioloop$/i.test(e.entryName));
  if (nested) { zip = new AdmZip(nested.getData()); entries = zip.getEntries(); }
  let tempo = null;
  for (const e of entries) {
    if (!/\.xml$/i.test(e.entryName)) continue;
    const t = e.getData().toString('utf8').match(/\btempo\s*=\s*"([\d.]+)"/i);
    if (t && !tempo) tempo = parseFloat(t[1]);
  }
  const audio = entries
    .filter((e) => /\.(wav|flac|aif|aiff)$/i.test(e.entryName))
    .sort((a, b) => b.header.size - a.header.size)[0];
  if (!audio) throw new Error('no audio inside loop file');
  return { ext: path.extname(audio.entryName), data: audio.getData(), tempo: tempo > 20 && tempo < 400 ? tempo : null };
}

// a wav written to a pipe has no sizes in its header: fill them in
function sized(buf) {
  if (!parseWav(buf)) throw new Error('can\'t read this file');
  buf.writeUInt32LE(Math.min(0xffffffff, buf.length - 8), 4);
  for (let p = 12; p + 8 <= buf.length;) {
    const size = buf.readUInt32LE(p + 4);
    if (buf.toString('ascii', p, p + 4) === 'data') { buf.writeUInt32LE(Math.min(0xffffffff, buf.length - p - 8), p + 4); break; }
    p += 8 + size + (size & 1);
  }
  return buf;
}
const args = (input, secs) => ['-v', 'error', ...(secs ? ['-t', String(secs)] : []), '-i', input, '-map', '0:a:0', '-vn', '-c:a', 'pcm_f32le', '-f', 'wav', 'pipe:1'];

// a float wav's broken samples (see sane) become silence before anything plays it: a browser smears them when it resamples
function clean(buf) {
  for (let p = 12, float = false; p + 8 <= buf.length;) {
    const id = buf.toString('latin1', p, p + 4), size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') float = buf.readUInt16LE(p + 22) === 32 && (buf.readUInt16LE(p + 8) === 3 || (size >= 26 && buf.readUInt16LE(p + 8) === 0xfffe && buf.readUInt16LE(p + 32) === 3));
    if (id === 'data') {
      if (float) for (let o = p + 8, end = Math.min(buf.length, p + 8 + size); o + 4 <= end; o += 4) if (!sane(buf.readFloatLE(o))) buf.writeFloatLE(0, o);
      break;
    }
    p += 8 + size + (size & 1);
  }
  return buf;
}
// what can be used as it is: { buf }, or what to feed ffmpeg: { input, stdin }
function direct(file, buf) {
  if (isLoopFile(file)) {
    const { data } = loopParts(file);
    return parseWav(data) ? { buf: clean(data) } : { input: 'pipe:0', stdin: data };
  }
  return buf && parseWav(buf) ? { buf: clean(buf) } : { input: file };
}
const plain = (file) => /\.(wav|wave|bwf|aif|aiff|aifc)$/i.test(file);

async function wavBytes(file) {
  const d = direct(file, plain(file) ? await fs.promises.readFile(file) : null);
  if (d.buf) return d.buf;
  return new Promise((resolve, reject) => {
    const ps = spawn(FFMPEG, args(d.input), { windowsHide: true });
    const out = [];
    let err = '';
    ps.stdout.on('data', (b) => out.push(b));
    ps.stderr.on('data', (b) => { if (err.length < 2000) err += b; });
    ps.on('error', reject);
    ps.on('close', (code) => {
      if (code) return reject(new Error(err.trim().split('\n').pop() || `exit ${code}`));
      try { resolve(sized(Buffer.concat(out))); } catch (e) { reject(e); }
    });
    ps.stdin.on('error', () => {});
    ps.stdin.end(d.stdin);
  });
}
// the same for worker threads. secs = only the start of it
function wavBytesSync(file, secs) {
  const d = direct(file, plain(file) ? fs.readFileSync(file) : null);
  if (d.buf) return d.buf;
  const r = spawnSync(FFMPEG, args(d.input, secs), { input: d.stdin, windowsHide: true, maxBuffer: Infinity });
  if (r.error) throw r.error;
  if (r.status) throw new Error(String(r.stderr).trim().split('\n').pop() || `exit ${r.status}`);
  return sized(r.stdout);
}

module.exports = { isLoopFile, loopParts, wavBytes, wavBytesSync };
