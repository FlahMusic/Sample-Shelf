// background worker: walks drives, reads tags, detects bpm/key/note, measures sound for the map.
// a scan runs one of these to walk the folders, which starts more of them ("hands") to do the sounds side by side,
// and one process for the sound model (lib/model.js)
const wt = require('worker_threads');
const { Worker } = wt;
// the app starts this as a process, a scan starts its hands as threads: same messages either way
const parentPort = wt.parentPort || (process.send && { postMessage: (m) => process.send(m), on: (ev, fn) => process.on(ev, fn) });
if (!wt.parentPort && process.send) process.on('disconnect', () => process.exit(0));
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, fork } = require('child_process');
const K = require('./keys');
const { kindOf, statedKind } = require('./classify');
const { SR: CLAP_SR, melOf, VERSION: ANA } = require('./clap');
const { SR: BEAT_SR, beatsOf } = require('./beats');
const { tempoOf, VERSION: TEMPO } = require('./tempo');
const { FFMPEG, isLoopFile, loopParts } = require('./decode');
const { brightOf } = require('./bright');
const { hear, wavInfo, mono } = require('./hear');

// packaged binaries: electron puts them in app.asar.unpacked when built
const fix = (p) => p.replace('app.asar', 'app.asar.unpacked');
const FFPROBE = fix(require('ffprobe-static').path);

const AUDIO_EXT = new Set([
  'wav', 'wave', 'bwf', 'aif', 'aiff', 'aifc', 'flac', 'mp3', 'mp2', 'ogg', 'oga', 'opus',
  'm4a', 'aac', 'alac', 'wma', 'caf', 'w64', 'rf64', 'wv', 'ape', 'au', 'snd', 'voc', 'amr',
  'ac3', 'mka', 'tta', 'dsf', 'dff',
]);
const ZIP_EXT = new Set(['audioloop', 'musicloop']); // studio one: zip with wav/flac inside
const CANT_DECODE = new Set(['rx2', 'rex', 'rcy', 'soundx', 'ncw']); // proprietary, ffmpeg can't read

const SKIP_DIRS = new Set([
  'windows', '$recycle.bin', 'system volume information', 'node_modules', '.git',
  '$windows.~bt', '$windows.~ws', 'recovery', 'msocache', '_processed',
]);

let essentia = null;
function getEssentia() {
  if (!essentia) {
    const { EssentiaWASM, Essentia } = require('essentia.js');
    essentia = new Essentia(EssentiaWASM);
  }
  return essentia;
}

const ext = (p) => path.extname(p).slice(1).toLowerCase();
const idOf = (p) => crypto.createHash('sha1').update(p.toLowerCase()).digest('hex').slice(0, 16);

function run(cmd, args, { binary = false } = {}) {
  return new Promise((resolve, reject) => {
    const ps = spawn(cmd, args, { windowsHide: true });
    const out = [];
    let err = '';
    ps.stdout.on('data', (d) => out.push(d));
    ps.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    ps.on('error', reject);
    ps.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim().split('\n').pop() || `exit ${code}`));
      const buf = Buffer.concat(out);
      resolve(binary ? buf : buf.toString('utf8'));
    });
  });
}

// ---------- walking ----------

async function listRoots() {
  if (process.platform !== 'win32') return ['/'];
  const roots = [];
  for (const L of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    try { await fsp.access(`${L}:\\`); roots.push(`${L}:\\`); } catch {}
  }
  return roots;
}

// sync calls (this is its own thread, nothing waits on it): on 316k files in ProgramData, opendir's async
// iterator took 8+ min, async readdir 28-110 s, and each async stat 5 ms against 0.1 ms sync
async function* walk(dir, skipAbs) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // permission denied: skip it
  const subdirs = [];
  for (const e of list) {
    const full = path.join(dir, e.name);
    // symlinks/junctions are skipped on purpose (windows has junction loops)
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name.toLowerCase())) continue;
      if (skipAbs.some((s) => full.toLowerCase() === s)) continue;
      subdirs.push(full);
    } else if (e.isFile() && !e.name.startsWith('._')) { // "._" = macOS metadata next to the real file, not audio
      yield full;
    }
  }
  for (const sd of subdirs) yield* walk(sd, skipAbs);
}

// ---------- tags ----------

// a plain wav's own header says it all: no need to start ffprobe
function quickProbe(file) {
  if (!/\.(wav|wave|bwf)$/i.test(file)) return null;
  const w = wavInfo(file);
  if (!w || w.tagged) return null;
  const fl = w.tag === 3;
  return { codec: fl ? 'pcm_f32le' : w.bits === 8 ? 'pcm_u8' : `pcm_s${w.bits}le`, sampleFmt: fl ? 'flt' : '', bits: w.bits, sampleRate: w.rate, channels: w.ch, duration: w.frames / w.rate, tags: {} };
}
async function probe(file) {
  const out = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-select_streams', 'a:0', file]);
  const j = JSON.parse(out);
  const s = (j.streams || [])[0];
  if (!s) throw new Error('no audio stream');
  const tags = {};
  for (const src of [j.format && j.format.tags, s.tags]) {
    if (src) for (const [k, v] of Object.entries(src)) tags[k.toLowerCase()] = v;
  }
  return {
    codec: s.codec_name,
    sampleFmt: s.sample_fmt,
    bits: parseInt(s.bits_per_raw_sample || s.bits_per_sample || '0', 10),
    sampleRate: parseInt(s.sample_rate, 10),
    channels: s.channels,
    duration: parseFloat(s.duration || (j.format && j.format.duration) || '0'),
    tags,
  };
}

// ACID chunk: tempo is a float32 at byte 20, flags bit 0 = one-shot
function readAcid(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(12);
    fs.readSync(fd, head, 0, 12, 0);
    if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') { fs.closeSync(fd); return null; }
    const size = fs.fstatSync(fd).size;
    let pos = 12;
    const ch = Buffer.alloc(8);
    while (pos + 8 <= size) {
      fs.readSync(fd, ch, 0, 8, pos);
      const id = ch.toString('ascii', 0, 4);
      const len = ch.readUInt32LE(4);
      if (id === 'acid' && len >= 24) {
        const b = Buffer.alloc(24);
        fs.readSync(fd, b, 0, 24, pos + 8);
        fs.closeSync(fd);
        const oneShot = (b.readUInt32LE(0) & 1) === 1;
        const tempo = b.readFloatLE(20);
        return { oneShot, tempo: !oneShot && tempo > 20 && tempo < 400 ? tempo : null };
      }
      pos += 8 + len + (len & 1);
    }
    fs.closeSync(fd);
  } catch {}
  return null;
}

function tagBpm(tags) {
  for (const k of ['tbpm', 'bpm', 'tempo']) {
    const v = parseFloat(tags[k]);
    if (v > 20 && v < 400) return v;
  }
  return null;
}
function tagKey(tags) {
  for (const k of ['tkey', 'initialkey', 'key']) {
    const r = K.keyFromTag(tags[k]);
    if (r) return r;
  }
  return null;
}

// ---------- studio one loops ----------

// { audioPath (temp file), tempo }: ffmpeg wants a real file to read more than once
function unpackLoop(file, tmpDir) {
  const { ext: x, data, tempo } = loopParts(file);
  const out = path.join(tmpDir, crypto.randomBytes(6).toString('hex') + x);
  fs.writeFileSync(out, data);
  return { audioPath: out, tempo };
}
// run fn on a sample's audio; a loop file that has no copy gets unpacked for it first
async function withAudio(file, fn) {
  if (!isLoopFile(file)) return fn(file);
  const { audioPath } = unpackLoop(file, os.tmpdir());
  try { return await fn(audioPath); } finally { fs.rm(audioPath, { force: true }, () => {}); }
}

// ---------- conversion ----------

const LOSSLESS = new Set(['flac', 'alac', 'wavpack', 'ape', 'tta', 'mlp', 'truehd']);

function pcmCodecFor(p) {
  if (p.codec.startsWith('pcm_')) {
    if (/f64|f32|flt|dbl/.test(p.codec) || /flt|dbl/.test(p.sampleFmt)) return 'pcm_f32le';
    if (p.bits && p.bits <= 8) return 'pcm_s16le';
    if (p.bits && p.bits <= 16) return 'pcm_s16le';
    if (p.bits && p.bits <= 24) return 'pcm_s24le';
    return 'pcm_s32le';
  }
  if (LOSSLESS.has(p.codec)) {
    if (/flt|dbl/.test(p.sampleFmt)) return 'pcm_f32le';
    if (p.bits && p.bits <= 16) return 'pcm_s16le';
    if (p.bits && p.bits <= 24) return 'pcm_s24le';
    return 'pcm_s32le';
  }
  return 'pcm_s16le'; // lossy (mp3/ogg/aac...): the encoder already threw out far more than 16-bit loses, and 24 costs a third more room
}

// what the converter writes: wav or aiff; "source" keeps the source's depth (lossy files become 16-bit),
// or 16 / 24 / 32 (32 = float). scans never write audio: every file is used where it is
let OUT = { format: 'wav', depth: 'source' };
function codecFor(p) {
  const d = OUT.depth === 'source' ? pcmCodecFor(p).slice(4, 7) : { 16: 's16', 24: 's24', 32: 'f32' }[OUT.depth] || 's24';
  return `pcm_${d}${OUT.format === 'aiff' ? 'be' : 'le'}`;
}
const bytesOf = (codec) => ({ s16: 2, s24: 3 }[codec.slice(4, 7)] || 4);
async function convert(src, p, outFile) {
  try { await run(FFMPEG, [
    '-v', 'error', '-y', '-i', src, '-map', '0:a:0', '-vn',
    '-c:a', codecFor(p), '-ar', String(p.sampleRate), '-ac', String(p.channels),
    ...(OUT.format === 'aiff' ? ['-f', 'aiff'] : ['-rf64', 'auto', '-f', 'wav']), '-map_metadata', '0', outFile,
  ]); } catch (err) { fs.rmSync(outFile, { force: true }); throw err; }
}

// ---------- detection ----------

function snapLoopBpm(bpm, dur) {
  // trimmed loops: if a whole number of 4/4 bars fits the detected tempo, use the exact value
  for (const bars of [1, 2, 4, 8, 16, 32]) {
    const exact = (bars * 4 * 60) / dur;
    if (Math.abs(exact - bpm) / bpm < 0.03) return Math.round(exact * 100) / 100;
  }
  return Math.round(bpm * 10) / 10;
}

// tempo with beat this (lib/beats.js + lib/tempo.js). phrase = the words don't say loop: then it needs 4+ onsets,
// a clear beat (sure 0.3+) and one tempo that stands out (0.25+), so pads, held notes, hits and drones don't get a
// made-up tempo (on 136 of flah's pads / hits / drones: 6% still get one, before the onsets rule; 173 of 220 named
// loops would pass). a = the audio (lib/hear.js).
// -> { bpm, sure, onsets } (bpm null = no tempo)
let beatsFile = null;
const SURE = 0.3, STAND = 0.25;
async function tempoWith(a, dur, phrase) {
  const res = { bpm: null };
  if (phrase) {
    res.onsets = onsetsIn(mono(a, 44100, 8));
    if (res.onsets < PHRASE) return res;
  }
  const b = await beatsOf(beatsFile, mono(a, BEAT_SR, 30, true));
  const t = tempoOf(b.beat, b.down, dur);
  if (!t || (phrase && (t.sure < SURE || t.stand < STAND))) return res;
  return { ...res, bpm: t.bpm, sure: t.sure };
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

// what the sound model needs for the map (its 32 numbers come from lib/model.js), how high or low it sounds, and a
// note for one-shots whose name doesn't state one
let measuring = false; // the sound model is there. set by the scan
function analyse(a, wantNote) {
  const note = wantNote ? noteOf(mono(a, 44100, 3)) : undefined;
  const br = brightOf({ rate: a.rate, ch: a.chs.length, frames: a.frames, read: (i, c) => a.chs[c][i] });
  return { note, br, mel: measuring ? melOf(mono(a, CLAP_SR, 10)) : null };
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

// ---------- per file ----------

// fast "same file?" fingerprint: size + first and last 64KB. reads ~128KB instead of the whole file.
function quickHash(file, size) {
  const h = crypto.createHash('sha1').update(String(size));
  const fd = fs.openSync(file, 'r');
  try {
    const n = Math.min(65536, size);
    const a = Buffer.alloc(n);
    fs.readSync(fd, a, 0, n, 0);
    h.update(a);
    if (size > n) {
      const b = Buffer.alloc(n);
      fs.readSync(fd, b, 0, n, size - n);
      h.update(b);
    }
  } finally { fs.closeSync(fd); }
  return h.digest('hex').slice(0, 20);
}

// -> { rec, mel }
async function processFile({ file, st, qhash, tmpDir }) {
  const e = ext(file);
  const rec = {
    id: idOf(file), path: file, name: path.basename(file), folder: path.dirname(file),
    ext: e, size: st.size, mtime: st.mtimeMs, qhash,
  };
  let mel = null;
  let src = file;
  let loop = null;
  try {
    if (ZIP_EXT.has(e)) { loop = unpackLoop(file, tmpDir); src = loop.audioPath; }
    const quick = quickProbe(src);
    const hearing = quick ? null : hear(src);
    if (hearing) hearing.catch(() => {});
    const p = quick || (await probe(src));
    rec.duration = p.duration; rec.sampleRate = p.sampleRate; rec.channels = p.channels;

    rec.wav = file; // where the audio is read from: the file itself

    // bpm: loop file / tag / acid chunk / filename, else detect
    const acid = readAcid(src);
    rec.acidOneShot = !!(acid && acid.oneShot);
    let bpm = (loop && loop.tempo) || tagBpm(p.tags) || (acid && acid.tempo);
    rec.bpmSrc = bpm ? 'tag' : null;
    if (!bpm) { bpm = K.bpmFromName(rec.name, p.duration); if (bpm) rec.bpmSrc = 'name'; }
    let key = (loop && loop.key) || tagKey(p.tags);
    rec.keySrc = key ? 'tag' : null;
    if (!key) { key = K.keyFromName(rec.name); if (key) rec.keySrc = 'name'; }
    if (!key) { const note = K.noteFromName(rec.name); if (note) { key = { root: note, scale: null }; rec.keySrc = 'name'; } }
    const folderKey = key ? null : K.keyFromFolder(rec.folder);

    // tempo: none on short hits, it's noise there
    const short = (acid && acid.oneShot) || p.duration < 1.5;
    try {
      const a = await (hearing || hear(src));
      const said = statedKind({ ...rec, duration: p.duration });
      // words that say it's a hit: no tempo to look for
      if (!bpm && !short && said !== 'oneshot') {
        // words already say loop: keep the tempo whatever the onsets
        const phrase = said !== 'loop';
        const d = beatsFile && p.duration >= 2 ? await tempoWith(a, p.duration, phrase) : await detect(mono(a, 44100), p.duration, true, false, phrase);
        if (beatsFile) rec.tempo = TEMPO;
        if (d.onsets != null) rec.onsets = d.onsets;
        if (d.bpm) { bpm = d.bpm; rec.bpmSrc = 'auto'; }
      }
      rec.bpm = bpm || null;
      rec.duration = p.duration;
      // loops get a key (folder name, else the key detector). one-shots get a note: the name's, else detected.
      // a folder's key says nothing about one hit inside it
      const oneshot = kindOf(rec) === 'oneshot';
      if (!oneshot && !key && folderKey) { key = folderKey; rec.keySrc = 'folder'; }
      if (!oneshot && !short && (!key || !key.scale)) {
        const d = await detect(mono(a, 44100), p.duration, false, true);
        if (d.key) {
          if (key && !key.scale && key.root === d.key.root) key.scale = d.key.scale;
          else if (!key) { key = d.key; rec.keySrc = 'auto'; }
        }
      }
      const m = analyse(a, oneshot && !key);
      rec.br = m.br;
      mel = m.mel;
      if (m.note) { key = { root: m.note, scale: null }; rec.keySrc = 'auto'; }
    } catch (err) { rec.detectError = String(err.message || err); }
    rec.bpm = bpm || null;
    rec.key = key ? key.root : null;
    rec.scale = key ? key.scale : null;
  } catch (err) {
    rec.error = String(err.message || err).split(': ').pop().slice(0, 300);
  } finally {
    if (loop) fs.rm(loop.audioPath, { force: true }, () => {});
  }
  return { rec, mel };
}

// an older sample: measure it, and give one-shots a note unless their name, tags or you stated one.
// the key detector's guess (or a folder's key) on a one-shot gives way to the detected note, or to nothing.
// a detected tempo on a file whose words don't call it a loop needs 4+ onsets too now, or it goes
const backfill = (r) => withAudio(r.wav, (wav) => backfillFrom(r, wav));
async function backfillFrom(r, wav) {
  const patch = {};
  const a = await hear(wav);
  if (r.bpmSrc === 'auto' && r.onsets == null && statedKind(r) !== 'loop') {
    patch.onsets = onsetsIn(mono(a, 44100, 8));
    if (patch.onsets < PHRASE) Object.assign(patch, { bpm: null, bpmSrc: null });
  }
  const now = { ...r, ...patch };
  const stated = r.keySrc === 'tag' || r.keySrc === 'name' || r.keySrc === 'user';
  const oneshot = kindOf(now) === 'oneshot';
  if (r.ana === ANA && (!oneshot || kindOf(r) === 'oneshot')) return { patch };
  const m = analyse(a, oneshot && !stated);
  patch.br = m.br;
  if (oneshot && !stated) Object.assign(patch, { key: m.note || null, scale: null, keySrc: m.note ? 'auto' : null });
  return { patch, mel: m.mel };
}

// ---------- main loop ----------

// unchanged since last time = nothing to do (same test the scan uses)
const unchanged = (prev, st) => prev && prev.size === st.size && Math.abs(prev.mtime - st.mtimeMs) < 1 && !prev.error && (!prev.wav || fs.existsSync(prev.wav));

// the model process: ask(mel) -> its 32 numbers, or null
function startModel(file) {
  const ps = fork(path.join(__dirname, 'model.js'), [file], { serialization: 'advanced', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const waiting = new Map();
  let n = 0, gone = false;
  const end = () => { gone = true; for (const done of waiting.values()) done(null); waiting.clear(); };
  ps.on('message', (m) => { if (m.id != null && waiting.has(m.id)) { waiting.get(m.id)(m.feat); waiting.delete(m.id); } });
  ps.on('exit', end);
  ps.on('error', end);
  return {
    ask: (mel) => new Promise((done) => { if (gone || !mel) return done(null); const id = ++n; waiting.set(id, done); ps.send({ id, mel }, (err) => { if (err && waiting.delete(id)) done(null); }); }),
    stop: () => { if (!gone) ps.kill(); },
  };
}

// the hands: each does two sounds at a time (one can wait on ffmpeg while the other gets worked out)
function startHands(count, setup) {
  const waiting = new Map(), hands = [];
  let n = 0;
  for (let i = 0; i < count; i++) {
    const h = { w: new Worker(__filename), busy: new Set() };
    h.w.on('message', (m) => { const j = waiting.get(m.n); if (!j) return; waiting.delete(m.n); h.busy.delete(m.n); m.error ? j.reject(new Error(m.error)) : j.resolve(m.res); });
    // one that breaks fails only the sounds it had
    h.w.on('error', (err) => { hands.splice(hands.indexOf(h), 1); for (const k of h.busy) { waiting.get(k).reject(err); waiting.delete(k); } });
    h.w.postMessage({ type: 'hand', ...setup });
    hands.push(h);
  }
  return {
    size: count * 2,
    run: (job) => new Promise((resolve, reject) => {
      if (!hands.length) return reject(new Error('the scan threads stopped'));
      const h = hands.reduce((a, b) => (b.busy.size < a.busy.size ? b : a));
      waiting.set(++n, { resolve, reject });
      h.busy.add(n);
      h.w.postMessage({ type: 'job', n, job });
    }),
    stop: () => Promise.all(hands.map((h) => h.w.terminate())),
  };
}
const handJob = (j) => (j.kind === 'backfill' ? backfill(j.r) : processFile(j));

async function scan({ libDir, known, roots, copies, skip, model, beats }) {
  const old = new Set(copies); // copies older versions made: not samples of their own
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-'));
  const skipAbs = [path.resolve(libDir).toLowerCase(), ...(skip || []).map((x) => path.resolve(x).toLowerCase())];
  const scanRoots = roots && roots.length ? roots : await listRoots();
  const stats = { seen: 0, audio: 0, done: 0, skipped: 0, failed: 0, analysed: 0, cantDecode: {} };
  const done = new Set(); // processed in full this scan
  // half the cpu's threads, 8 at most: the pc stays usable
  const hands = startHands(Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))), { beats: beats || null, measuring: !!model });
  const brain = model ? startModel(model) : null;
  const limit = hands.size + 16; // some more wait on the model
  const active = new Set();
  let lastPost = 0;
  const progress = (current) => {
    const now = Date.now();
    if (now - lastPost > 250) { lastPost = now; parentPort.postMessage({ type: 'progress', stats, current }); }
  };

  for (const root of scanRoots) {
    for await (const file of walk(root, skipAbs)) {
      stats.seen++;
      const e = ext(file);
      if (CANT_DECODE.has(e)) { stats.cantDecode[e] = (stats.cantDecode[e] || 0) + 1; continue; }
      if (!AUDIO_EXT.has(e) && !ZIP_EXT.has(e)) { if (stats.seen % 2000 === 0) progress(file); continue; }
      if (old.size && old.has(file.toLowerCase())) continue;
      stats.audio++;
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      const prev = known[idOf(file)];
      if (unchanged(prev, st)) {
        stats.skipped++;
        // older entries have no fingerprint yet: add one without redoing the file
        if (!prev.qhash) {
          try { parentPort.postMessage({ type: 'patch', id: idOf(file), patch: { qhash: quickHash(file, st.size) } }); } catch {}
        }
        progress(file); continue;
      }
      done.add(idOf(file));
      let qhash = null;
      try { qhash = quickHash(file, st.size); } catch { /* can't open it: the job says why */ }
      const job = hands.run({ kind: 'file', file, st: { size: st.size, mtimeMs: st.mtimeMs }, qhash, tmpDir }).then(async ({ rec, mel }) => {
        const feat = mel && await brain.ask(mel);
        if (feat) { rec.feat = feat; rec.ana = ANA; }
        return rec;
      }, (err) => ({ id: idOf(file), path: file, name: path.basename(file), folder: path.dirname(file), ext: e, size: st.size, mtime: st.mtimeMs, qhash, error: String(err.message || err).slice(0, 300) }));
      const posted = job.then((rec) => {
        if (rec.error) stats.failed++; else stats.done++;
        parentPort.postMessage({ type: 'record', rec });
        progress(file);
      });
      active.add(posted);
      posted.finally(() => active.delete(posted));
      if (active.size >= limit) await Promise.race(active);
    }
  }
  // samples already on the shelf that haven't been measured for the map yet (main marks them with "need")
  for (const [id, prev] of Object.entries(known)) {
    if (!prev.need || done.has(id) || !prev.wav || !fs.existsSync(prev.wav)) continue;
    const job = hands.run({ kind: 'backfill', r: prev.need }).then(async ({ patch, mel }) => {
      const feat = mel && await brain.ask(mel);
      if (feat) Object.assign(patch, { feat, ana: ANA });
      stats.analysed++;
      parentPort.postMessage({ type: 'patch', id, patch });
      progress(prev.path);
    }, () => { stats.analysed++; });
    active.add(job);
    job.finally(() => active.delete(job));
    if (active.size >= limit) await Promise.race(active);
  }
  await Promise.all(active);
  await hands.stop();
  if (brain) brain.stop();
  fs.rm(tmpDir, { recursive: true, force: true }, () => {});
  parentPort.postMessage({ type: 'done', stats });
}

// ---------- before a scan: what's new ----------

// a folder holding any of these is a program's (plugin, game, app), not a sample pack
const PROGRAM_EXT = new Set(['exe', 'dll', 'msi', 'sys', 'vst', 'vst3', 'aaxplugin', 'component', 'clap', 'pak', 'uasset', 'pyd', 'jar', 'bank', 'wem', 'pck']);
const SAMPLE_PROBES = 12; // files probed per folder (survey) or type (converter) to work out the rest

// an instrument's own samples: the same name at 3+ notes in one folder ("Piano 01 A#2", "Choir_Ah_A1_1").
// preset previews: "Lead.nksf.ogg", or anything in a .previews folder.
// on flah's pc: serum/arturia/autosampled instrument folders 0.67-1.00 of their files, sample packs and drum kits 0-0.22
const NOTE = /(^|[^a-z0-9#])([a-g](?:#|b|s|sharp)?)[ _-]?(-?[0-9])(?=$|[^a-z0-9])/gi;
const PREVIEW = /\.(nksf|nksfx|fxp|fxb|h2p|vital|serumpreset|vstpreset|nmsv|ksd|adg|adv)\.[a-z0-9]+$|[\\/]\.previews[\\/]/i;
function factoryShare(files) {
  const fam = new Map(), keys = new Map();
  for (const f of files) {
    const stem = path.basename(f).replace(/\.[^.]+$/, '');
    const ns = [...stem.matchAll(NOTE)];
    if (!ns.length) continue;
    const n = ns[ns.length - 1];
    const k = path.dirname(f).toLowerCase() + '|' + (stem.slice(0, n.index) + '#' + stem.slice(n.index + n[0].length)).replace(/\d+/g, '0').toLowerCase();
    keys.set(f, k);
    (fam.get(k) || fam.set(k, new Set()).get(k)).add((n[2] + n[3]).toLowerCase());
  }
  let hit = 0;
  for (const f of files) if (PREVIEW.test(f) || (keys.has(f) && fam.get(keys.get(f)).size >= 3)) hit++;
  return files.length ? hit / files.length : 0;
}

const spread = (a, n) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.floor((i * a.length) / n)]));
// a few at a time, in order
async function batches(jobs, limit) { for (let i = 0; i < jobs.length; i += limit) await Promise.all(jobs.slice(i, i + limit).map((j) => j())); }
const PROBERS = Math.max(2, Math.min(6, os.cpus().length - 1));

// new files under each scan folder's own folders (one level down). nothing written
async function survey({ libDir, known, copies, roots }) {
  const old = new Set(copies);
  const skipAbs = libDir ? [path.resolve(libDir).toLowerCase()] : [];
  const groups = new Map();
  let seen = 0, last = 0;
  for (const root of roots) {
    for await (const file of walk(root, skipAbs)) {
      seen++;
      if (Date.now() - last > 250) { last = Date.now(); parentPort.postMessage({ type: 'progress', seen }); }
      const top = path.relative(root, file).split(path.sep)[0];
      const key = top === path.basename(file) ? root : path.join(root, top);
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { path: key, root, fresh: 0, have: 0, program: false, all: [] }));
      const e = ext(file);
      if (PROGRAM_EXT.has(e)) { g.program = true; continue; }
      if ((!AUDIO_EXT.has(e) && !ZIP_EXT.has(e)) || (old.size && old.has(file.toLowerCase()))) continue;
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      if (unchanged(known[idOf(file)], st)) g.have++; else { g.fresh++; g.all.push(file); }
    }
  }
  const out = [];
  for (const g of groups.values()) {
    if (!g.fresh) continue;
    const durs = [];
    await batches(spread(g.all, SAMPLE_PROBES).map((f) => () => probe(f).then((p) => durs.push(p.duration), () => {})), PROBERS);
    durs.sort((a, b) => a - b);
    const med = durs.length ? durs[Math.floor(durs.length / 2)] : 0;
    out.push({ path: g.path, root: g.root, fresh: g.fresh, have: g.have, program: g.program, factory: factoryShare(g.all) >= 0.5, long: med > 150, median: Math.round(med) });
  }
  parentPort.postMessage({ type: 'survey', seen, groups: out });
}

// ---------- the converter: files and folders you pick, written as wav or aiff into one folder ----------
// originals are only read. a folder keeps its own subfolders
const BOX = { wav: /^(wav|wave|bwf)$/, aiff: /^(aif|aiff|aifc)$/ };
function convertList(paths, dest) {
  const list = [], skipAbs = [path.resolve(dest).toLowerCase()];
  const add = (file, base) => { const e = ext(file); if (AUDIO_EXT.has(e) || ZIP_EXT.has(e)) list.push({ file, sub: path.relative(base, path.dirname(file)), e }); };
  return (async () => {
    for (const p of paths) {
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      // a whole drive has no name of its own to put its files under
      if (st.isDirectory()) { const base = path.dirname(p) === p ? p : path.dirname(p); for await (const f of walk(p, skipAbs)) add(f, base); } else add(p, path.dirname(p));
    }
    const seen = new Set();
    return list.filter((x) => { const k = x.file.toLowerCase(); return !seen.has(k) && seen.add(k); });
  })();
}
// already what's asked for: nothing to do. (a wav's own header says it, an aiff is only sure at "original")
function already(x) {
  if (!BOX[OUT.format].test(x.e)) return false;
  if (OUT.format === 'aiff') return OUT.depth === 'source';
  const w = wavInfo(x.file);
  if (!w) return false;
  return OUT.depth === 'source' || (OUT.depth === 32 ? w.tag === 3 && w.bits === 32 : w.tag !== 3 && w.bits === OUT.depth);
}
async function convertCheck({ paths, dest, out }) {
  OUT = out;
  const all = await convertList(paths, dest), todo = all.filter((x) => !already(x));
  const byExt = {};
  for (const x of todo) { const g = (byExt[x.e] = byExt[x.e] || { files: [], bytes: 0 }); g.files.push(x.file); try { g.bytes += fs.statSync(x.file).size; } catch {} }
  let bytes = 0;
  for (const [e, g] of Object.entries(byExt)) {
    let est = 0, src = 0;
    if (!ZIP_EXT.has(e)) await batches(spread(g.files, SAMPLE_PROBES).map((f) => () => probe(f).then((p) => { est += p.duration * p.sampleRate * p.channels * bytesOf(codecFor(p)); src += fs.statSync(f).size; }, () => {})), PROBERS);
    bytes += src ? (est / src) * g.bytes : g.bytes * (ZIP_EXT.has(e) ? 2 : 10);
  }
  parentPort.postMessage({ type: 'checked', count: todo.length, same: all.length - todo.length, bytes: Math.round(bytes) });
}
async function convertAll({ paths, dest, out }) {
  OUT = out;
  const todo = (await convertList(paths, dest)).filter((x) => !already(x));
  const x = OUT.format === 'aiff' ? '.aif' : '.wav';
  const taken = new Set();
  for (const t of todo) {
    // two sources with one name ("kick.mp3", "kick.flac"): the second gets a number, the same one every time
    const base = path.join(dest, t.sub, path.basename(t.file, path.extname(t.file)));
    let o = base + x;
    for (let n = 2; taken.has(o.toLowerCase()); n++) o = `${base} (${n})${x}`;
    taken.add(o.toLowerCase());
    t.out = o;
  }
  const stats = { made: 0, had: 0, failed: 0 };
  let done = 0, last = 0;
  const one = (t) => async () => {
    let loop = null;
    // written under another name first, so a stopped run never leaves half a file that looks whole
    const part = t.out + '.part';
    try {
      if (path.resolve(t.out).toLowerCase() === path.resolve(t.file).toLowerCase()) throw new Error('that is the original');
      if (fs.existsSync(t.out)) stats.had++; // converted before
      else {
        fs.mkdirSync(path.dirname(t.out), { recursive: true });
        if (isLoopFile(t.file)) loop = unpackLoop(t.file, os.tmpdir());
        const src = loop ? loop.audioPath : t.file;
        await convert(src, await probe(src), part);
        fs.renameSync(part, t.out);
        stats.made++;
      }
    } catch (err) { stats.failed++; stats.why = String(err.message || err).slice(0, 200); fs.rmSync(part, { force: true }); } finally { if (loop) fs.rmSync(loop.audioPath, { force: true }); }
    done++;
    if (Date.now() - last > 150) { last = Date.now(); parentPort.postMessage({ type: 'progress', done, total: todo.length }); }
  };
  const jobs = todo.map(one);
  await Promise.all(Array.from({ length: PROBERS }, async () => { while (jobs.length) await jobs.shift()(); }));
  parentPort.postMessage({ type: 'done', stats });
}

// the tempo pass: samples already on the shelf whose tempo was guessed (or not found) by the old detector.
// jobs = [{ id, wav, duration, phrase }]. posts a patch per sample, then done
async function tempoPass({ jobs, beats }) {
  beatsFile = beats;
  let done = 0;
  for (const j of jobs) {
    let patch = { tempo: TEMPO };
    try {
      if (fs.existsSync(j.wav)) await withAudio(j.wav, async (wav) => {
        const a = await hear(wav);
        const t = await tempoWith(a, j.duration, j.phrase);
        patch = { ...patch, bpm: t.bpm, bpmSrc: t.bpm ? 'auto' : null, bpmSure: t.sure ?? null };
        if (t.onsets != null) patch.onsets = t.onsets;
        // gaining or losing a tempo can make it a loop or a one-shot: a guessed key follows, the way a scan does it
        // (loops: the folder's key, else detected; one-shots: a detected note). a stated key stays
        const was = kindOf(j.rec), now = kindOf({ ...j.rec, ...patch });
        const stated = ['tag', 'name', 'user'].includes(j.rec.keySrc);
        if (was !== now && !stated) {
          let key = null, src = null;
          if (now === 'loop') {
            key = K.keyFromFolder(j.rec.folder); src = key ? 'folder' : null;
            if (!key) { const d = await detect(mono(a, 44100), j.duration, false, true); if (d.key) { key = d.key; src = 'auto'; } }
          } else {
            const note = noteOf(mono(a, 44100, 3));
            if (note) { key = { root: note, scale: null }; src = 'auto'; }
          }
          Object.assign(patch, { key: key ? key.root : null, scale: key ? key.scale : null, keySrc: src });
        }
      });
    } catch (err) { patch.tempoError = String(err.message || err).slice(0, 200); }
    parentPort.postMessage({ type: 'patch', id: j.id, patch, done: ++done });
  }
  parentPort.postMessage({ type: 'done' });
}

if (parentPort) {
  parentPort.on('message', (msg) => {
    const fail = (err) => parentPort.postMessage({ type: 'fatal', error: String(err.stack || err) });
    if (msg.type === 'hand') { beatsFile = msg.beats; measuring = msg.measuring; }
    if (msg.type === 'job') handJob(msg.job).then((res) => parentPort.postMessage({ type: 'did', n: msg.n, res }, res && res.mel ? [res.mel.buffer] : []), (err) => parentPort.postMessage({ type: 'did', n: msg.n, error: String(err.message || err) }));
    if (msg.type === 'scan') scan(msg).catch(fail);
    if (msg.type === 'survey') survey(msg).catch(fail);
    if (msg.type === 'convert-check') convertCheck(msg).catch(fail);
    if (msg.type === 'convert') convertAll(msg).catch(fail);
    if (msg.type === 'tempo') tempoPass(msg).catch(fail);
  });
}

module.exports = { pcmCodecFor, snapLoopBpm, factoryShare, setOut: (o) => { OUT = o; } };
