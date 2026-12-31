const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Worker } = require('worker_threads');
const { fork } = require('child_process');
const K = require('./lib/keys');
const { kindOf, statedKind } = require('./lib/classify');
const crypto = require('crypto');
const { wavPeaks, parseWav } = require('./lib/peaks');
const { change, keep, edited } = require('./lib/patch');
const { wavBytes } = require('./lib/decode');
const { swap, isLocked } = require('./lib/swap');
const { VERSION: ANA, MODEL } = require('./lib/clap');
const { MODEL: BEATS } = require('./lib/beats');
const { stale } = require('./lib/tempo');

const DB_FILE = path.join(app.getPath('userData'), 'shelf.json');
const PREFS_FILE = path.join(app.getPath('userData'), 'prefs.json'); // on its own: a volume change shouldn't rewrite the whole shelf
// hidden = scan folders that are unticked: their files stay on the shelf but don't show, and scans skip them
// skip = folders inside scan folders that you unticked before a scan: never scanned
let db = { libDir: null, roots: [], hidden: [], skip: [], prefs: { autoplay: true, sync: false, syncBpm: 120 }, setups: {}, files: {} };
// what the converter makes: wav or aiff (aiff by default on a mac), bit depth "source" / 16 / 24 / 32
const outOf = () => { const o = db.out || {}; return { format: o.format || (process.platform === 'darwin' ? 'aiff' : 'wav'), depth: o.depth || 'source' }; };
let win = null;
let worker = null;
let mapper = null; // map layout worker
let saveTimer = null;

// the shelf file, or the copy from the last good start if it's damaged. a damaged one gets put aside, never written over
function readShelf() {
  for (const f of [DB_FILE, DB_FILE + '.bak']) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') continue;
      // it's there but won't open (in use?): starting empty would write over it
      dialog.showErrorBox("can't open your shelf", `${f}\n${err.message}`);
      app.exit(1); return null;
    }
    try {
      const got = JSON.parse(text);
      if (!got || !got.files) throw new Error('not a shelf');
      if (f === DB_FILE && Object.keys(got.files).length) fs.copyFile(f, f + '.bak.tmp', (err) => { if (!err) fs.rename(f + '.bak.tmp', f + '.bak', () => {}); });
      return got;
    } catch { if (f === DB_FILE) fs.renameSync(f, path.join(path.dirname(f), 'shelf.damaged.json')); }
  }
  return null;
}
function load() {
  db = Object.assign(db, readShelf());
  try { db.prefs = { ...db.prefs, ...JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) }; } catch {}
  delete db.allDrives; // gone: add a drive as a folder instead
  // entries from before "added" existed: stamp them with when the shelf was first made
  let first = Date.now();
  try { first = fs.statSync(DB_FILE).birthtimeMs || first; } catch {}
  for (const r of Object.values(db.files)) if (!r.added) r.added = first;
  // numbers from an older way of measuring don't compare with new ones: those samples get measured again,
  // and leave the map until then
  for (const r of Object.values(db.files)) if (r.ana !== ANA && r.feat) { delete r.feat; delete r.mx; delete r.my; delete r.soundGuess; }
  rereadBpm(); // first: loop or one-shot depends on it, and folder keys only go to loops
  rereadKeys();
  // "._" macOS metadata files got onto older shelves as unreadable entries. scans skip them now
  const junk = Object.values(db.files).filter((r) => r.name.startsWith('._')).map((r) => r.id);
  if (junk.length) drop(junk);
  // copies older versions made that a later scan took for sounds of their own: the original's entry is the one to keep
  // (only the entry goes, not the file. ones you tagged or changed stay)
  const made = new Set(Object.values(db.files).filter((r) => r.wav && r.wav !== r.path).map((r) => r.wav.toLowerCase()));
  const twice = Object.values(db.files).filter((r) => r.wav === r.path && made.has(r.path.toLowerCase()) && !edited(r)).map((r) => r.id);
  if (twice.length) drop(twice);
  // a copy that's been deleted: back to the original
  for (const r of Object.values(db.files)) if (r.wav && r.wav !== r.path && !fs.existsSync(r.wav) && fs.existsSync(r.path)) r.wav = r.path;
}
// keys from file/folder names get re-read every start, so parser fixes reach old records without a rescan.
// a record whose only key came from a name the parser no longer believes gets detected again next scan
// one-shots never take a folder's key (it says nothing about one hit); "C3"-style notes in names count
function rereadKeys() {
  for (const r of Object.values(db.files)) {
    if (r.error || r.keySrc === 'tag' || r.keySrc === 'user') continue;
    const note = K.noteFromName(r.name);
    const fromName = K.keyFromName(r.name) || (note && { root: note, scale: null });
    const k = fromName || (kindOf(r) === 'loop' ? K.keyFromFolder(r.folder) : null);
    if (k) {
      // only the root came from the name: keep a detected scale if it was about the same root
      if (k.scale || r.key !== k.root) r.scale = k.scale;
      r.key = k.root;
      r.keySrc = fromName ? 'name' : 'folder';
    } else if (r.keySrc === 'name' || r.keySrc === 'folder') {
      r.key = null; r.scale = null; r.keySrc = null; r.redetect = true;
    }
  }
}
// same for a bpm read from the name: a lone number has to fit the length now. one that doesn't gets
// its tempo detected again next scan
function rereadBpm() {
  for (const r of Object.values(db.files)) {
    if (r.error || r.bpmSrc !== 'name') continue;
    const v = K.bpmFromName(r.name, r.duration);
    if (v) r.bpm = v;
    else { r.bpm = null; r.bpmSrc = null; r.redetect = true; }
  }
}
let lastSave = Date.now(), quitting = false;
function save(now) {
  clearTimeout(saveTimer);
  const write = (again = 0) => {
    lastSave = Date.now();
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    // still in use after a moment (a virus scanner reading it): the old one is fine, it goes again in 2 s
    try { swap(tmp, DB_FILE); } catch (err) {
      if (!isLocked(err) || quitting || again > 20) throw err;
      clearTimeout(saveTimer); saveTimer = setTimeout(write, 2000, again + 1);
    }
  };
  // during a long scan records never stop coming, so also write at least every 30s
  if (now || Date.now() - lastSave > 30000) write(); else saveTimer = setTimeout(write, 1500);
}

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

// sounds you changed whose file is gone, by their audio. worked out once per scan
let moved = null;
function movable() {
  if (!moved) moved = new Map(Object.values(db.files).filter((r) => r.qhash && edited(r) && !fs.existsSync(r.path)).map((r) => [r.qhash, r]));
  return moved;
}
// which files aren't there right now (deleted, moved, or on a drive that isn't plugged in): the list dims those
async function checkGone() {
  const gone = [], tops = new Map(), all = Object.values(db.files);
  const there = (p) => fs.promises.access(p).then(() => true, () => false);
  for (const r of all) { const t = path.parse(r.path).root; if (!tops.has(t)) tops.set(t, await there(t)); }
  for (let i = 0; i < all.length; i += 64) await Promise.all(all.slice(i, i + 64).map(async (r) => { if (!tops.get(path.parse(r.path).root) || !(await there(r.wav || r.path))) gone.push(r.id); }));
  send('gone', gone);
}

// keep what the user typed in when a file gets re-scanned
function merge(rec) {
  const prev = db.files[rec.id];
  // moved or renamed: the same audio, and the old file isn't there any more
  const old = prev || (rec.qhash && movable().get(rec.qhash));
  if (old) keep(rec, old);
  // the file changed since an older version copied it: that copy is out of date
  if (prev && prev.wav && prev.wav !== prev.path && rec.wav === rec.path && !Object.values(db.files).some((r) => r.id !== rec.id && r.wav === prev.wav)) fs.rm(prev.wav, { force: true }, () => {});
  rec.tags = rec.tags || [];
  rec.added = rec.added || Date.now();
  db.files[rec.id] = rec;
  return rec;
}

// remove entries; delete the wav copies older versions made for them (never an original file)
function drop(ids) {
  const gone = new Set(ids);
  const inUse = new Set();
  for (const r of Object.values(db.files)) {
    if (gone.has(r.id)) continue;
    if (r.wav) inUse.add(r.wav.toLowerCase());
    inUse.add(r.path.toLowerCase());
  }
  let deleted = 0;
  for (const id of gone) {
    const r = db.files[id];
    if (!r) continue;
    if (r.wav && r.wav !== r.path && !inUse.has(r.wav.toLowerCase())) {
      try {
        fs.rmSync(r.wav, { force: true });
        deleted++;
        inUse.add(r.wav.toLowerCase());
        const dir = path.dirname(r.wav);
        if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      } catch {}
    }
    try { fs.rmSync(path.join(procDir(), hashOf(id)), { recursive: true, force: true }); } catch {}
    delete db.files[id];
  }
  save(true);
  return { removed: [...gone], deleted };
}

// same audio in two places is one sample
const samples = (ids) => new Set(ids.map((id) => db.files[id].qhash || id)).size;

const under = (p, root) => {
  const rel = path.relative(root, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// where stretched loops go when they're dragged out
// (scans skip that folder, so if it holds a scan folder they get their own folder inside it)
function libOf() {
  const lib = db.libDir || path.join(app.getPath('music'), 'Sample Shelf');
  return db.roots.some((r) => r.toLowerCase() === lib.toLowerCase() || under(r, lib)) ? path.join(lib, 'stretched loops') : lib;
}
async function pickLib() {
  const r = await dialog.showOpenDialog(win, {
    title: 'pick a folder for stretched loops',
    defaultPath: libOf(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  db.libDir = r.filePaths[0];
  db.libDir = libOf();
  save(true);
  return db.libDir;
}

async function confirm(message, detail, okLabel) {
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: [okLabel, 'cancel'], defaultId: 1, cancelId: 1, message, detail });
  return r.response === 0;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 820, minWidth: 900, minHeight: 460,
    backgroundColor: '#1c2450',
    title: 'Sample Shelf',
    // the header is the title bar. windows draws its buttons on top at the right, in the header's colours;
    // a mac keeps its three buttons at the left, inside the header
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 17 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#1c2450', symbolColor: '#e6f4f8', height: 50 } }),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

const settings = () => ({ libDir: libOf(), convDir: convDir(), out: outOf(), roots: db.roots, hidden: db.hidden, prefs: db.prefs, setups: db.setups });

ipcMain.handle('init', () => ({ ...settings(), records: Object.values(db.files), scanning: !!worker, mapping: !!(mapper || setupMapper) }));
ipcMain.handle('pick-lib', () => pickLib());
ipcMain.handle('set-out', (_e, o) => {
  const cur = outOf();
  db.out = { format: o.format === 'aiff' ? 'aiff' : o.format === 'wav' ? 'wav' : cur.format, depth: ['source', 16, 24, 32].includes(o.depth) ? o.depth : cur.depth };
  save(true);
  return outOf();
});
ipcMain.handle('open-lib', () => { fs.mkdirSync(libOf(), { recursive: true }); shell.openPath(libOf()); return true; });
ipcMain.handle('open-folder', (_e, p) => (db.roots.includes(p) ? shell.openPath(p) : false));
ipcMain.handle('set-prefs', (_e, prefs) => { db.prefs = { ...db.prefs, ...prefs }; fs.writeFileSync(PREFS_FILE + '.tmp', JSON.stringify(db.prefs)); swap(PREFS_FILE + '.tmp', PREFS_FILE); return db.prefs; });

ipcMain.handle('add-root', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'add a folder to scan', properties: ['openDirectory', 'multiSelections'] });
  return addRoots(r.canceled ? [] : r.filePaths);
});
function addRoots(dirs) {
  for (const f of dirs) {
    if (!db.roots.includes(f)) db.roots.push(f);
    db.hidden = db.hidden.filter((x) => x !== f);
  }
  save(true);
  return settings();
}
// folders dropped on the window
ipcMain.handle('add-roots', (_e, dirs) => addRoots(dirs.filter((d) => { try { return path.isAbsolute(d) && fs.statSync(d).isDirectory(); } catch { return false; } })));
ipcMain.handle('licenses', () => shell.openPath(path.join(!app.isPackaged ? __dirname : process.platform === 'darwin' ? process.resourcesPath : path.dirname(process.execPath), 'THIRD-PARTY.txt')));
// removing a folder takes its files off the shelf too (unless another folder still holds them)
ipcMain.handle('remove-root', async (_e, root) => {
  const rest = db.roots.filter((x) => x !== root);
  const ids = Object.values(db.files).filter((r) => under(r.path, root) && !rest.some((o) => under(r.path, o))).map((r) => r.id);
  const n = samples(ids);
  if (ids.length && !(await confirm(`remove ${root} and its ${n.toLocaleString()} sample${n === 1 ? '' : 's'} from the shelf?`, 'any wav copies made for them get deleted too. your original files stay where they are.', 'remove'))) return null;
  db.roots = rest;
  db.hidden = db.hidden.filter((x) => x !== root);
  let res = { removed: [], deleted: 0 };
  if (ids.length) res = drop(ids); else save(true);
  return { settings: settings(), res };
});
ipcMain.handle('set-hidden', (_e, hidden) => { db.hidden = hidden.filter((x) => db.roots.includes(x)); save(true); return settings(); });

function scanRoots() {
  if (process.env.SHELF_ROOTS) return process.env.SHELF_ROOTS.split(';'); // dev/testing only
  return db.roots.filter((x) => !db.hidden.includes(x));
}
const underSkip = (p) => db.skip.some((x) => p.toLowerCase() === x.toLowerCase() || under(p, x));
// on the shelf but not in a scan folder (or in one you skipped)
const outside = (r) => !db.roots.some((root) => under(r.path, root)) || underSkip(r.path);

// before a scan: what's new under each folder, plus free space
let surveyor = null;
ipcMain.handle('scan-check', async () => {
  if (worker || surveyor) return { ok: false, why: 'already scanning' };
  const roots = scanRoots();
  if (!roots.length) return { ok: false, why: db.roots.length ? 'tick a folder to scan' : 'pick a folder to scan first', needRoots: true };
  const lib = app.getPath('userData');
  const free = await freeOn(lib);
  surveyor = startWorker();
  const res = await new Promise((resolve) => {
    surveyor.stopped = () => resolve({ type: 'stopped' });
    surveyor.on('message', (m) => {
      if (m.type === 'progress') send('scan:progress', { stats: { seen: m.seen }, checking: true });
      else resolve(m);
    });
    surveyor.on('error', (err) => resolve({ type: 'fatal', error: String(err) }));
    surveyor.postMessage({ type: 'survey', libDir: libOf(), ...knownFiles(true), roots });
  });
  if (surveyor) surveyor.terminate();
  surveyor = null;
  if (res.type === 'stopped') return { ok: false };
  if (res.type === 'fatal') return { ok: false, why: 'check broke: ' + res.error.split('\n')[0] };
  for (const g of res.groups) g.skipped = underSkip(g.path);
  // already on the shelf, not measured with the sound model yet: the scan does them after the folders
  const measure = Object.values(db.files).filter((r) => r.ana !== ANA && r.wav && !r.error).length;
  return { ok: true, ...res, free, drive: path.parse(lib).root, skip: db.skip, model: haveModel() ? 0 : MODEL.size, measure, ana: ANA };
});
// lib/worker.js runs as a process of its own: stopping one is clean whatever it's in the middle of, and if a sound or a
// model breaks it, the app stays up. (stopping threads that were inside a model took the whole app down)
function startWorker() {
  const ps = fork(path.join(__dirname, 'lib', 'worker.js'), [], { serialization: 'advanced', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  let ended = false;
  const failed = [];
  const fail = (err) => { if (ended) return; ended = true; for (const fn of failed) fn(err); };
  ps.on('error', fail);
  ps.on('exit', (code) => fail(new Error('the scanner stopped (' + code + ')')));
  return {
    on: (ev, fn) => { if (ev === 'error') failed.push(fn); else ps.on(ev, (m) => { if (!ended) fn(m); }); },
    postMessage: (m) => ps.send(m),
    terminate: async () => { ended = true; ps.kill(); },
  };
}

ipcMain.handle('stop-check', () => { if (surveyor) surveyor.stopped(); return true; });

// models, downloaded once into the app's folder (not the library folder), checked against their sha256:
// the sound model for the map (MODEL, 118 mb, at the first scan) and the beat model for tempo (BEATS, 10 mb,
// quietly in the background on start)
const fileOf = (m) => path.join(app.getPath('userData'), 'models', m.file);
const have = (m) => { try { return fs.statSync(fileOf(m)).size === m.size; } catch { return false; } };
const modelFile = () => fileOf(MODEL);
const haveModel = () => have(MODEL);
async function download(m, onPct) {
  const part = fileOf(m) + '.part';
  try {
    fs.mkdirSync(path.dirname(part), { recursive: true });
    const res = await fetch(m.url);
    if (!res.ok) throw new Error('http ' + res.status);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(part);
    let got = 0, last = 0;
    for await (const chunk of res.body) {
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      got += chunk.length;
      if (onPct && Date.now() - last > 300) { last = Date.now(); onPct(Math.round((100 * got) / m.size)); }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    if (hash.digest('hex') !== m.sha256) throw new Error('download came out wrong');
    swap(part, fileOf(m));
    return null;
  } catch (err) {
    fs.rmSync(part, { force: true });
    return String(err.message || err);
  }
}
let downloading = false;
async function getModel() {
  if (haveModel()) return true;
  downloading = true;
  const err = await download(MODEL, (pct) => send('scan:progress', { model: pct }));
  downloading = false;
  if (err) send('scan:progress', { modelError: err });
  return !err;
}

// ---------- tempo pass: samples whose tempo the old detector guessed (or didn't find) get the beat model ----------
// runs on its own after start and after each scan, a few workers side by side, and pauses while a scan runs.
// a tempo from the name, tags, a loop file or you is never touched
const guessedTempo = (r) => !r.bpmSrc || r.bpmSrc === 'auto';
function tempoJobs() {
  const jobs = [];
  for (const r of Object.values(db.files)) {
    if (r.error || !r.wav || !stale(r) || !guessedTempo(r) || r.acidOneShot || r.kindUser === 'oneshot' || !(r.duration >= 2)) continue;
    const said = statedKind(r);
    if (said === 'oneshot' || !fs.existsSync(r.wav)) continue;
    jobs.push({ id: r.id, wav: r.wav, duration: r.duration, phrase: said !== 'loop' && r.kindUser !== 'loop', rec: { name: r.name, folder: r.folder, ext: r.ext, duration: r.duration, bpm: r.bpm, bpmSrc: r.bpmSrc, acidOneShot: r.acidOneShot, kindUser: r.kindUser, key: r.key, scale: r.scale, keySrc: r.keySrc } });
  }
  return jobs;
}
let tempoers = [];
function stopTempo() { for (const w of tempoers) w.terminate(); tempoers = []; }
async function tempoPass() {
  if (tempoers.length || worker || surveyor) return;
  if (!have(BEATS)) {
    if (tempoPass.trying) return;
    tempoPass.trying = true;
    const err = await download(BEATS);
    tempoPass.trying = false;
    if (err) { console.warn('beat model:', err); return; } // offline: old tempos stay, tried again next start
    if (worker || surveyor) return;
  }
  const jobs = tempoJobs();
  if (!jobs.length) return;
  const total = jobs.length;
  let done = 0, last = 0;
  const n = Math.max(1, Math.min(6, Math.floor(os.cpus().length / 3)));
  const parts = Array.from({ length: n }, (_, i) => jobs.filter((_, k) => k % n === i));
  send('tempo:progress', { done, total });
  for (const part of parts) {
    const w = startWorker();
    tempoers.push(w);
    w.on('message', (m) => {
      if (m.type === 'patch') {
        const r = db.files[m.id];
        // only if it's still a guess (you may have set it meanwhile)
        if (r && guessedTempo(r)) {
          // a key you set (or one from the name) meanwhile stays
          if ('keySrc' in m.patch && ['tag', 'name', 'user'].includes(r.keySrc)) { delete m.patch.key; delete m.patch.scale; delete m.patch.keySrc; }
          Object.assign(r, m.patch);
          send('scan:record', { id: r.id, wav: r.wav, mtime: r.mtime, bpm: r.bpm, bpmSrc: r.bpmSrc, bpmSure: r.bpmSure, onsets: r.onsets, tempo: r.tempo, key: r.key, scale: r.scale, keySrc: r.keySrc });
        }
        done++;
        if (Date.now() - last > 500) { last = Date.now(); save(); send('tempo:progress', { done, total }); }
      } else if (m.type === 'done' || m.type === 'fatal') {
        if (m.type === 'fatal') console.warn('tempo pass:', m.error);
        w.terminate();
        over();
      }
    });
    w.on('error', (err) => { console.warn('tempo pass:', err); over(); });
    w.postMessage({ type: 'tempo', jobs: part, beats: fileOf(BEATS) });
  }
}

// what the worker needs to know about the shelf: unchanged files get skipped, and so do copies older versions made
// all = also files waiting to be detected again (they count as on the shelf, for the check)
function knownFiles(all) {
  const model = haveModel();
  const known = {};
  const copies = [];
  for (const [id, r] of Object.entries(db.files)) {
    if (r.wav && r.wav !== r.path) copies.push(r.wav.toLowerCase());
    if (r.redetect && !all) continue; // not "known" = processed again
    known[id] = { path: r.path, size: r.size, mtime: r.mtime, error: r.error, wav: r.wav, qhash: r.qhash };
    // not measured for the map yet, or a detected tempo whose onsets weren't counted: the worker does
    // that after it's walked the folders
    if (((model && r.ana !== ANA) || (r.bpmSrc === 'auto' && r.onsets == null && statedKind(r) !== 'loop')) && !r.error && r.wav) {
      known[id].need = { wav: r.wav, name: r.name, folder: r.folder, ext: r.ext, duration: r.duration, bpm: r.bpm, bpmSrc: r.bpmSrc, acidOneShot: r.acidOneShot, kindUser: r.kindUser, keySrc: r.keySrc, ana: r.ana, onsets: r.onsets };
    }
  }
  return { known, copies };
}

// ---------- the converter: files or folders you pick or drop, written as wav / aiff into one folder ----------
const convDir = () => db.convDir || path.join(app.getPath('music'), 'converted');
async function freeOn(dir) {
  for (let d = dir; d; d = path.dirname(d) === d ? null : path.dirname(d)) {
    try { const st = await fs.promises.statfs(d); return st.bavail * st.bsize; } catch {}
  }
  return null;
}
let converter = null;
const goodPaths = (list) => (list || []).filter((p) => typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p));
ipcMain.handle('conv-pick', async (_e, folders) => {
  const r = await dialog.showOpenDialog(win, { title: folders ? 'pick folders to convert' : 'pick files to convert', properties: [folders ? 'openDirectory' : 'openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('conv-dest', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'where the converted files go', defaultPath: convDir(), properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0]) { db.convDir = r.filePaths[0]; save(true); }
  return convDir();
});
ipcMain.handle('conv-open', () => { fs.mkdirSync(convDir(), { recursive: true }); shell.openPath(convDir()); return true; });
// step 'convert-check' = how many and about how big, 'convert' = do it. a newer ask replaces a running check
let convNo = 0;
ipcMain.handle('conv-run', async (_e, step, list) => {
  if (converter) { if (converter.step === 'convert') return null; converter.stopped(); }
  const mine = ++convNo;
  const ps = startWorker();
  let ended;
  const me = converter = { step, stopped: null, ended: new Promise((ok) => { ended = ok; }) };
  const res = await new Promise((resolve) => {
    // converting: the worker clears its half files first, and gets 5 seconds for it
    me.stopped = () => { if (step !== 'convert') return resolve({ type: 'stopped' }); ps.postMessage({ type: 'stop' }); setTimeout(resolve, 5000, { type: 'stopped' }); };
    ps.on('message', (m) => { if (m.type === 'progress') send('conv:progress', m); else resolve(m); });
    ps.on('error', (err) => resolve({ type: 'fatal', error: String(err) }));
    ps.postMessage({ type: step === 'convert' ? 'convert' : 'convert-check', paths: goodPaths(list), dest: convDir(), out: outOf() });
  });
  ps.terminate();
  if (mine === convNo) converter = null;
  ended();
  return { ...res, free: await freeOn(convDir()) };
});
ipcMain.handle('conv-stop', () => { if (converter) converter.stopped(); return true; });

// ---------- copies older versions made of everything that wasn't a wav ----------
// a copy can go when every sample on it still has its original (then that gets used instead). a copy whose
// original is gone, or on a drive that isn't plugged in, stays: it's the only one there is
function oldCopies() {
  const by = new Map(), originals = new Set();
  for (const r of Object.values(db.files)) {
    originals.add(r.path.toLowerCase());
    if (r.wav && r.wav !== r.path) { const k = r.wav.toLowerCase(); if (!by.has(k)) by.set(k, { file: r.wav, recs: [] }); by.get(k).recs.push(r); }
  }
  return [...by].filter(([k, c]) => !originals.has(k) && c.recs.every((r) => fs.existsSync(r.path))).map(([, c]) => c);
}
async function sizeOf(copies) {
  let bytes = 0, count = 0;
  for (let i = 0; i < copies.length; i += 64) await Promise.all(copies.slice(i, i + 64).map((c) => fs.promises.stat(c.file).then((s) => { bytes += s.size; count++; }, () => {})));
  return { bytes, count };
}
ipcMain.handle('copies', () => sizeOf(oldCopies()));
ipcMain.handle('copies-drop', async () => {
  if (worker) return { why: 'wait for the scan to finish' };
  const list = oldCopies(), { bytes, count } = await sizeOf(list);
  if (!count) return { count: 0, bytes: 0, ids: [] };
  if (!(await confirm(`delete ${count.toLocaleString()} duplicates? frees ${(bytes / 1e9).toFixed(1)} gb`, "an older version of this app made them. your own samples stay where they are. a song that uses one of the duplicates won't find it any more.", 'delete duplicates'))) return null;
  if (worker) return { why: 'wait for the scan to finish' };
  const ids = [], dirs = new Set();
  let gone = 0;
  for (let i = 0; i < list.length; i += 64) {
    await Promise.all(list.slice(i, i + 64).map(async (c) => {
      try { await fs.promises.rm(c.file, { force: true }); } catch { return; } // in use: it stays, and so does its entry
      for (const r of c.recs) { if (r.pkw === r.wav + ':' + r.mtime) r.pkw = r.path + ':' + r.mtime; r.wav = r.path; ids.push(r.id); }
      dirs.add(path.dirname(c.file));
      gone++;
    }));
    save();
  }
  for (const d of dirs) { try { fs.rmdirSync(d); } catch {} } // only empty ones go
  save(true);
  return { count: gone, left: list.length - gone, bytes, ids };
});

// skip / unskip = folders from the check you unticked / ticked
ipcMain.handle('scan', async (_e, opts = {}) => {
  if (worker || downloading) return { ok: false, why: 'already scanning' };
  const roots = scanRoots();
  if (!roots.length) return { ok: false, why: db.roots.length ? 'tick a folder to scan' : 'pick a folder to scan first', needRoots: true };
  db.libDir = libOf();
  save(true);
  const low = (a) => (a || []).map((x) => x.toLowerCase());
  const unskip = low(opts.unskip);
  db.skip = [...new Set([...db.skip.filter((x) => !unskip.includes(x.toLowerCase())), ...(opts.skip || [])])];
  save(true);
  // no model (offline?): scan anyway, the map numbers come next scan
  const model = (await getModel()) ? modelFile() : null;
  if (tempoers.length) { stopTempo(); send('tempo:progress', { paused: true }); }
  onMap = Object.values(db.files).filter((r) => r.mx != null).length;
  sinceMap = 0;
  firstMap = !onMap;
  if (firstMap) db.mapOwed = true;
  moved = null;
  worker = startWorker();
  worker.on('message', (m) => {
    if (m.type === 'record') { send('scan:record', merge(m.rec)); save(); if (m.rec.feat) liveMap(); }
    else if (m.type === 'patch') {
      const r = db.files[m.id];
      if (r) { Object.assign(r, m.patch); send('scan:record', r); save(); if (m.patch.feat) liveMap(); }
    }
    else if (m.type === 'progress') send('scan:progress', m);
    else if (m.type === 'done' || m.type === 'fatal') {
      save(true);
      send('scan:done', m);
      worker.terminate(); worker = null;
      endMap();
      tempoPass();
      checkGone();
    }
  });
  worker.on('error', (err) => { send('scan:done', { type: 'fatal', error: String(err) }); worker = null; });
  worker.postMessage({ type: 'scan', libDir: db.libDir, ...knownFiles(), roots, skip: db.skip, model, beats: have(BEATS) ? fileOf(BEATS) : null });
  return { ok: true };
});

ipcMain.handle('stop-scan', async () => {
  if (worker) { await worker.terminate(); worker = null; save(true); endMap(); tempoPass(); }
  return true;
});

// while a scan runs the map gets laid out as it goes: at the first 12 sounds, then every time it's grown by a
// quarter. a first scan ends with one full layout over everything (db.mapOwed until that's done: closed too early, the
// next start does it)
let onMap = 0, sinceMap = 0, firstMap = false, layoutAfter = null;
function liveMap() {
  if (++sinceMap < Math.max(12, onMap / 4) || mapper) return;
  onMap += sinceMap;
  sinceMap = 0;
  layout(false);
}
function endMap() { if (mapper) layoutAfter = firstMap; else layout(firstMap); firstMap = false; }

// map positions. rebuild = lay everything out again; otherwise only samples without a spot get one.
// the worker also measures high / low (rec.br) for samples that don't have it yet
const slim = (r, pos) => ({ id: r.id, feat: r.feat, wav: r.wav, br: r.br, mx: pos ? pos[0] : null, my: pos ? pos[1] : null, name: r.name, folder: r.folder, ext: r.ext, duration: r.duration, bpm: r.bpm, bpmSrc: r.bpmSrc, acidOneShot: r.acidOneShot, kindUser: r.kindUser });
function runLayout(items, rebuild, guess, done) {
  const w = new Worker(path.join(__dirname, 'lib', 'layout.js'), { workerData: { items, rebuild, guess } });
  w.on('message', (m) => {
    if (m.type === 'progress') { send('map:progress', m); return; }
    for (const [id, v] of Object.entries(m.br)) if (db.files[id]) db.files[id].br = v;
    if (m.type === 'br') { save(false); send('map:br', m.br); return; }
    done(m);
  });
  w.on('error', (err) => send('map:progress', { what: 'map broke: ' + String(err.message || err) }));
  return w;
}
const SOUNDS = 2; // how sounds get told apart (lib/layout.js): a shelf from before gets them worked out again
function layout(rebuild) {
  if (mapper) return false;
  const items = Object.values(db.files).filter((r) => r.feat && !r.error);
  if (!items.length || (!rebuild && db.sounds === SOUNDS && items.every((r) => r.mx != null && r.br !== undefined))) return false;
  mapper = runLayout(items.map((r) => slim(r, rebuild || r.mx == null ? null : [r.mx, r.my])), rebuild, true, (m) => {
    for (const [id, [x, y]] of Object.entries(m.pos)) { const r = db.files[id]; if (r) { r.mx = x; r.my = y; } }
    for (const r of Object.values(db.files)) { if (m.sound[r.id]) r.soundGuess = m.sound[r.id]; else delete r.soundGuess; }
    db.sounds = SOUNDS;
    if (rebuild) delete db.mapOwed;
    save(true);
    send('map:done', { pos: m.pos, sound: m.sound, br: m.br });
  });
  mapper.on('exit', () => {
    mapper = null;
    if (layoutAfter !== null) { const full = layoutAfter; layoutAfter = null; layout(full); }
  });
  return true;
}

// setups: saved folders, filters, search, bpm sync / key lock, and their own map (laid out over just their
// samples, so a few packs fill the whole map)
let setupMapper = null;
ipcMain.handle('setup-save', (_e, setup) => {
  const old = db.setups[setup.name];
  db.setups[setup.name] = { ...setup, pos: old && old.pos ? old.pos : null };
  save(true);
  return db.setups;
});
ipcMain.handle('setup-delete', (_e, name) => { delete db.setups[name]; save(true); return db.setups; });
// ids = the samples in the setup's folders. keeps spots it has, places new samples next to their neighbours
ipcMain.handle('setup-layout', (_e, name, ids, rebuild) => {
  const st = db.setups[name];
  if (!st || setupMapper) return false;
  const pos = (!rebuild && st.pos) || {};
  const items = ids.map((id) => db.files[id]).filter((r) => r && r.feat && !r.error);
  if (!items.length) { st.pos = {}; save(true); send('map:done', { setup: name, pos: {}, br: {} }); return true; }
  if (!rebuild && items.every((r) => pos[r.id] && r.br !== undefined)) return false;
  setupMapper = runLayout(items.map((r) => slim(r, pos[r.id])), rebuild, false, (m) => {
    st.pos = m.pos;
    save(true);
    send('map:done', { setup: name, pos: m.pos, br: m.br });
  });
  setupMapper.on('exit', () => { setupMapper = null; });
  return true;
});

ipcMain.handle('rebuild-map', () => layout(true));

// row waveforms: worked out the first time a row shows, kept with the sample until its wav changes
ipcMain.handle('peaks', async (_e, ids) => {
  const out = {};
  let changed = false;
  await Promise.all(ids.map(async (id) => {
    const r = db.files[id];
    if (!r || !r.wav) return;
    const tag = r.wav + ':' + r.mtime;
    if (r.pk !== undefined && r.pkw === tag) { out[id] = r.pk; return; }
    try { r.pk = wavPeaks(await wavBytes(r.wav)); } catch { r.pk = null; }
    r.pkw = tag;
    changed = true;
    out[id] = r.pk;
  }));
  if (changed) save();
  return out;
});

ipcMain.handle('update', (_e, ids, patch) => {
  const out = ids.map((id) => db.files[id]).filter(Boolean);
  for (const r of out) change(r, patch);
  save();
  return out;
});

ipcMain.handle('remove', async (_e, ids) => {
  if (!ids.length) return null;
  const n = samples(ids);
  const ok = await confirm(`remove ${n} sample${n === 1 ? '' : 's'} from the shelf?`, 'any wav copies made for them get deleted too. your original files stay where they are. if they sit inside a scan folder they come back next scan.', 'remove');
  return ok ? drop(ids) : null;
});

ipcMain.handle('prune', async () => {
  if (!db.roots.length) return { removed: [], deleted: 0, why: 'add a folder first' };
  const ids = Object.values(db.files).filter(outside).map((r) => r.id);
  if (!ids.length) return { removed: [], deleted: 0 };
  const n = samples(ids);
  const ok = await confirm(`remove ${n} sample${n === 1 ? '' : 's'} that aren't in your scan folders?`, 'that counts folders you skipped. any wav copies of them get deleted too. originals stay where they are.', 'remove');
  return ok ? drop(ids) : null;
});

ipcMain.handle('clear', async () => {
  const ids = Object.keys(db.files);
  if (!ids.length) return { removed: [], deleted: 0 };
  const ok = await confirm(`clear the whole shelf (${samples(ids)} samples)?`, 'every wav copy this app made gets deleted, and your tags and fixes are gone. originals stay where they are.', 'clear');
  return ok ? drop(ids) : null;
});

ipcMain.handle('context-menu', (_e, info) => new Promise((resolve) => {
  let picked = null;
  const pick = (a) => () => { picked = a; };
  const n = info.count;
  const menu = Menu.buildFromTemplate([
    { label: 'show in explorer', click: pick('reveal'), enabled: n === 1 },
    { label: 'show similar on the map', click: pick('similar'), enabled: n === 1 && !!info.measured },
    { label: info.allFav ? 'unfavourite (f)' : 'favourite (f)', click: pick('fav') },
    { type: 'separator' },
    { label: n > 1 ? `mark ${n} as loop` : 'mark as loop', click: pick('loop') },
    { label: n > 1 ? `mark ${n} as one-shot` : 'mark as one-shot', click: pick('oneshot') },
    { label: 'let the app decide loop/one-shot', click: pick('autokind') },
    { label: 'sound', submenu: [...info.sounds.map((s) => ({ label: s, type: 'checkbox', checked: s === info.sound, click: pick('sound:' + s) })), { type: 'separator' }, { label: 'let the app decide', click: pick('sound:') }] },
    { type: 'separator' },
    { label: 'add tag', click: pick('tag') },
    ...(info.tags.length ? [{ label: 'remove tag', submenu: info.tags.map((t) => ({ label: t, click: pick('untag:' + t) })) }] : []),
    { type: 'separator' },
    { label: 'set major', click: pick('major'), enabled: !!info.hasRoot },
    { label: 'set minor', click: pick('minor'), enabled: !!info.hasRoot },
    { type: 'separator' },
    { label: 'half bpm', click: pick('half'), enabled: !!info.hasBpm },
    { label: 'double bpm', click: pick('double'), enabled: !!info.hasBpm },
    { type: 'separator' },
    { label: 'key lock', submenu: [
      { label: 'always moves it', click: pick('xposeOn') },
      { label: 'never moves it', click: pick('xposeOff') },
      { label: 'auto (not drums)', click: pick('xposeAuto') },
    ] },
    { type: 'separator' },
    { label: n > 1 ? `remove ${n} from shelf` : 'remove from shelf', click: pick('remove') },
  ]);
  menu.popup({ window: win, callback: () => setTimeout(() => resolve(picked), 0) });
}));

const dragIcon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'drag.png'));
// items: file paths, or processed renders to write first ({ id, sig, label, rate, chans })
ipcMain.on('drag', (e, items) => {
  const files = items.map((f) => { if (typeof f === 'string') return f; try { return writeProcessed(f); } catch { return null; } });
  const ok = files.filter((f) => f && fs.existsSync(f));
  if (!ok.length) return;
  e.sender.startDrag({ file: ok[0], files: ok, icon: dragIcon });
});

ipcMain.on('reveal', (_e, file) => shell.showItemInFolder(file));

// processed copies: a loop rendered in the bpm sync / key lock settings, for "drag processed".
// 32-bit float (a stretched loop can go a little past full scale). <library>/_processed/<sample>/<settings>/<name> [E min 128bpm].wav
const procDir = () => path.join(db.libDir || app.getPath('userData'), '_processed');
const hashOf = (s) => crypto.createHash('md5').update(s).digest('hex').slice(0, 10);
const procFile = (id, sig, label) => {
  const r = db.files[id];
  if (!r) throw new Error('not on the shelf');
  const name = r.name.replace(/\.[^.]+$/, '') + ` [${label.replace(/[^\w #.-]/g, '')}].wav`;
  return path.join(procDir(), hashOf(id), hashOf(sig), name);
};
// written when it's dragged (a few ms for a loop), reused after that
// a 32-bit float wav: header + interleaved samples
function floatWav(rate, ch, data) {
  const frames = data.length / ch;
  const head = Buffer.alloc(58);
  head.write('RIFF', 0); head.writeUInt32LE(50 + frames * ch * 4, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(18, 16);
  head.writeUInt16LE(3, 20); head.writeUInt16LE(ch, 22); head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * ch * 4, 28); head.writeUInt16LE(ch * 4, 32); head.writeUInt16LE(32, 34); head.writeUInt16LE(0, 36);
  head.write('fact', 38); head.writeUInt32LE(4, 42); head.writeUInt32LE(frames, 46);
  head.write('data', 50); head.writeUInt32LE(frames * ch * 4, 54);
  return Buffer.concat([head, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]);
}
function writeProcessed({ id, sig, label, rate, chans }) {
  const f = procFile(id, sig, label);
  if (fs.existsSync(f)) return f;
  const ch = chans.length, frames = chans[0].length;
  const data = new Float32Array(frames * ch);
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) data[i * ch + c] = chans[c][i];
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', floatWav(rate, ch, data));
  swap(f + '.tmp', f);
  return f;
}

// stretch + transpose renders (lib/stretch.js), up to 3 at a time. the newest ask goes first; asks nobody
// needs any more get dropped, also halfway through
const renderers = [];
let renderJobs = [];
let renderNo = 0;
ipcMain.handle('render', (_e, id, sig, opts) => new Promise((resolve, reject) => {
  const r = db.files[id];
  if (!r || !r.wav) { reject(new Error('not on the shelf')); return; }
  renderJobs.push({ job: ++renderNo, id, sig, file: r.wav, opts, resolve, reject });
  nextRender();
}));
ipcMain.on('render-keep', (_e, keep) => {
  const want = new Set(keep);
  renderJobs = renderJobs.filter((j) => { if (want.has(j.id + '|' + j.sig)) return true; j.resolve(null); return false; });
  for (const w of [...renderers]) {
    const j = w.now;
    if (!j || want.has(j.id + '|' + j.sig)) continue;
    renderers.splice(renderers.indexOf(w), 1);
    w.now = null;
    w.th.terminate();
    j.resolve(null);
  }
  nextRender();
});
function nextRender() {
  while (renderJobs.length) {
    let w = renderers.find((x) => !x.now);
    if (!w) {
      if (renderers.length >= Math.max(1, Math.min(3, os.cpus().length - 2))) return;
      w = { now: null, th: new Worker(path.join(__dirname, 'lib', 'stretch.js')) };
      const done = (fn) => { const j = w.now; w.now = null; if (j) fn(j); nextRender(); };
      w.th.on('message', (m) => done((j) => (m.error ? j.reject(new Error(m.error)) : j.resolve({ rate: m.rate, chans: m.chans }))));
      w.th.on('error', (err) => { if (renderers.includes(w)) renderers.splice(renderers.indexOf(w), 1); done((j) => j.reject(err)); });
      renderers.push(w);
    }
    w.now = renderJobs.pop();
    w.th.postMessage({ job: w.now.job, file: w.now.file, opts: w.now.opts });
  }
}

// preview bytes for the audio engine. only wavs that are on the shelf
// the player can't decode aiff, so an aiff gets handed over as a float wav
ipcMain.handle('read-audio', async (_e, file) => {
  if (!Object.values(db.files).some((r) => r.wav === file)) throw new Error('not on the shelf');
  const buf = await wavBytes(file);
  if (buf.toString('ascii', 0, 4) !== 'FORM') return buf;
  const w = parseWav(buf);
  if (!w) throw new Error('can\'t read this aiff');
  const data = new Float32Array(w.frames * w.ch);
  for (let i = 0; i < w.frames; i++) for (let c = 0; c < w.ch; c++) data[i * w.ch + c] = w.read(i, c);
  return floatWav(w.rate, w.ch, data);
});

app.whenReady().then(() => { load(); createWindow(); win.webContents.once('did-finish-load', () => { layout(!!db.mapOwed); setTimeout(tempoPass, 3000); setTimeout(checkGone, 1500); }); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  // windows ends the worker with the app, so a convert gets to clear its half files first (5 seconds at most)
  if (converter && converter.step === 'convert') { e.preventDefault(); converter.ended.then(() => app.quit()); converter.stopped(); return; }
  quitting = true;
  stopTempo(); for (const w of renderers) w.th.terminate(); if (worker) worker.terminate(); if (converter) converter.stopped(); if (mapper) mapper.terminate(); if (setupMapper) setupMapper.terminate(); save(true);
});
