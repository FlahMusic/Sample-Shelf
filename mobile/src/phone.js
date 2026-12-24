// the phone's side of window.shelf: what main.js + preload.js are on a pc. files stay where they are: the native part
// (../plugin) lets you pick folders and lists what's in them, everything gets read in place. the shelf itself sits in
// the browser's own database
import { Capacitor, registerPlugin } from '@capacitor/core';
import { change, keep } from '../../lib/patch';

const Folders = window.fakeFolders || registerPlugin('Folders'); // fakeFolders: the test on a pc
const AUDIO = /\.(wav|wave|bwf|aif|aiff|aifc|flac|mp3|ogg|oga|opus|m4a|aac|caf)$/i;
const PLAIN = /\.(wav|wave|bwf|aif|aiff|aifc)$/i;
const MAX = 80e6; // bytes: a phone runs out of memory past that

const heard = {};
const send = (ch, d) => { for (const fn of heard[ch] || []) fn(d); };
const say = (err) => String((err && err.message) || err);
// a short number for a text or some bytes (cyrb53)
function hash(d) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < d.length; i++) { const c = typeof d === 'string' ? d.charCodeAt(i) : d[i]; a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// ---------- what's kept ----------
let store = null;
const db = { roots: [], hidden: [], prefs: {}, setups: {} }; // roots: [{ path, id }], id = the native side's name for it
const files = new Map(), byPath = new Map();
const wait = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
const box = (name, how = 'readwrite') => store.transaction(name, how).objectStore(name);
const saveDb = () => box('kv').put(JSON.parse(JSON.stringify(db)), 'db');
let dirty = new Set(), saving = 0;
function save(id) {
  dirty.add(id);
  if (!saving) saving = setTimeout(flush, 800);
}
function flush() {
  clearTimeout(saving); saving = 0;
  if (!dirty.size || !store) return;
  const b = box('files');
  for (const id of dirty) { const r = files.get(id); if (r) b.put(slimRec(r)); else b.delete(id); }
  dirty = new Set();
}
// the page adds its own fields (_kind, _sound...) to the same objects
const slimRec = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => k[0] !== '_'));
const copy = (r) => slimRec(r);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
const ready = (async () => {
  const req = indexedDB.open('shelf', 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('files', { keyPath: 'id' }); req.result.createObjectStore('kv'); };
  store = await wait(req);
  Object.assign(db, (await wait(box('kv', 'readonly').get('db'))) || {});
  for (const r of await wait(box('files', 'readonly').getAll())) { files.set(r.id, r); byPath.set(r.path, r); }
  // an iphone gives a folder a new address each start
  if (db.roots.length) { const got = await Folders.open({ ids: db.roots.map((r) => r.id) }); for (const r of db.roots) r.base = got.bases[r.id]; }
})();

const settings = () => ({ libDir: '', convDir: '', out: { format: 'wav', depth: 'source' }, roots: db.roots.map((r) => r.path), hidden: db.hidden, prefs: db.prefs, setups: db.setups });
const rootOf = (p) => db.roots.find((r) => p.startsWith(r.path + '/'));
function uriOf(r) {
  if (r.uri) return r.uri;
  const root = rootOf(r.path);
  if (!root || !root.base) throw new Error('that folder isn\'t there any more');
  return root.base.replace(/\/$/, '') + r.path.slice(root.path.length).split('/').map(encodeURIComponent).join('/');
}
async function bytesOf(r) {
  const uri = uriOf(r), res = await fetch(uri.startsWith('http') || uri[0] === '/' ? uri : Capacitor.convertFileSrc(uri));
  // an iphone gives sounds without a status (0). one that is missing fails in the fetch itself
  if (!res.ok && res.status !== 0) throw new Error('can\'t open it');
  return res.arrayBuffer();
}

// ---------- sheets: menus and questions from the bottom of the screen ----------
function sheet(title, detail, items) {
  return new Promise((done) => {
    const bg = document.createElement('div');
    bg.className = 'sheetbg';
    const s = document.createElement('div');
    s.className = 'sheet';
    if (title) { const t = document.createElement('div'); t.className = 'sheettitle'; t.textContent = title; s.append(t); }
    if (detail) { const t = document.createElement('div'); t.className = 'sheetmore'; t.textContent = detail; s.append(t); }
    const end = (v) => { bg.remove(); done(v); };
    for (const [label, v] of items) { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', () => end(v)); s.append(b); }
    const x = document.createElement('button');
    x.className = 'sheetno'; x.textContent = 'cancel'; x.addEventListener('click', () => end(null));
    s.append(x); bg.append(s);
    bg.addEventListener('click', (e) => { if (e.target === bg) end(null); });
    // the finger that opened it is still down: its click mustn't land in here
    bg.style.pointerEvents = 'none';
    setTimeout(() => { bg.style.pointerEvents = ''; }, 350);
    document.body.append(bg);
  });
}
const confirm = (msg, detail, ok) => sheet(msg, detail, [[ok, true]]);
function drop(ids) {
  for (const id of ids) { const r = files.get(id); if (r) byPath.delete(r.path); files.delete(id); save(id); }
  flush();
  return { removed: ids, deleted: 0 };
}

// ---------- workers ----------
class Ear {
  constructor() { this.w = new Worker('ear.js'); this.n = 0; this.ask = new Map(); this.w.onmessage = ({ data }) => { const a = this.ask.get(data.n); if (!a) return; this.ask.delete(data.n); data.error ? a[1](new Error(data.error)) : a[0](data.res); }; this.w.onerror = (e) => { for (const a of this.ask.values()) a[1](new Error(e.message || 'the worker stopped')); this.ask.clear(); }; }
  run(what, arg, move = []) { return new Promise((ok, no) => { this.ask.set(++this.n, [ok, no]); this.w.postMessage({ n: this.n, what, arg }, move); }); }
  stop() { this.w.terminate(); for (const a of this.ask.values()) a[1](new Error('stopped')); this.ask.clear(); }
}
// a file for the workers: wavs and aiffs as they are, the rest decoded here (at 44.1k). secs = only that much of it
async function soundFor(name, bytes, secs) {
  if (PLAIN.test(name)) return [{ bytes }, [bytes]];
  const b = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
  const len = secs ? Math.min(b.length, secs * b.sampleRate) : b.length;
  const chs = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c).slice(0, len));
  // the row's little waveform, over the whole file
  const pk = new Float32Array(48), step = Math.max(1, Math.floor(b.length / 48 / 4096)), d = b.getChannelData(0);
  for (let i = 0; i < b.length; i += step) { const k = Math.min(47, Math.floor((i * 48) / b.length)), v = Math.abs(d[i]); if (v > pk[k]) pk[k] = v; }
  const top = Math.max(...pk) || 1;
  return [{ rate: b.sampleRate, chs, duration: b.duration, pk: btoa(String.fromCharCode(...pk.map((v) => Math.round((v / top) * 255)))) }, chs.map((c) => c.buffer)];
}

// ---------- scanning ----------
let scan = null, found = null;
async function look() {
  const on = db.roots.filter((r) => !db.hidden.includes(r.path)), out = [];
  for (const root of on) {
    const { files: list } = await (TEST && window.testList && root.id === 'test' ? window.testList() : Folders.list({ id: root.id }));
    const got = [];
    for (const f of list) {
      const name = f.path.split('/').pop();
      if (!AUDIO.test(name) || name.startsWith('._')) continue;
      const p = root.path + '/' + f.path, old = byPath.get(p);
      if (old && old.size === f.size && Math.abs(old.mtime - f.mtime) < 1 && (old.feat || old.error)) { if (f.uri) old.uri = f.uri; continue; }
      got.push({ ...f, name, path: p, folder: p.slice(0, -name.length - 1) });
    }
    out.push({ root, files: got });
  }
  return out;
}
async function hearFile(ear, f) {
  const rec = { id: hash(f.path.toLowerCase()), path: f.path, wav: f.path, name: f.name, folder: f.folder, ext: f.name.split('.').pop().toLowerCase(), size: f.size, mtime: f.mtime, uri: f.uri };
  try {
    if (f.size > MAX) throw new Error('too big');
    const bytes = await bytesOf(rec), b = new Uint8Array(bytes);
    rec.qhash = b.length + '-' + hash(b.subarray(0, 65536)) + hash(b.subarray(Math.max(0, b.length - 65536)));
    const [sound, move] = await soundFor(f.name, bytes, 30);
    return await ear.run('listen', { rec, sound }, move);
  } catch (err) {
    // the worker owned the bytes: rec here is still the plain one
    return { ...rec, error: say(err) };
  }
}
async function runScan(groups) {
  const me = (scan = { ears: [], stop: false });
  const todo = groups.flatMap((g) => g.files), stats = { seen: todo.length, done: 0, failed: 0, analysed: 0 };
  const first = ![...files.values()].some((r) => r.mx != null);
  // closed before the full layout at the end: the next start does it
  if (first) { db.mapOwed = true; saveDb(); }
  let onMap = [...files.values()].filter((r) => r.mx != null).length, since = 0;
  const hand = async () => {
    const ear = new Ear();
    me.ears.push(ear);
    for (let f; !me.stop && (f = todo.shift());) {
      const rec = await hearFile(ear, f);
      if (me.stop) return;
      const old = files.get(rec.id);
      if (old) keep(rec, old);
      rec.added = rec.added || Date.now();
      if (old) byPath.delete(old.path);
      files.set(rec.id, rec); byPath.set(rec.path, rec); save(rec.id);
      rec.error ? stats.failed++ : stats.done++;
      send('scan:record', copy(rec));
      send('scan:progress', { stats, current: rec.path });
      if (++since >= Math.max(12, onMap / 4)) { onMap += since; since = 0; layout(false); }
    }
    ear.stop();
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)) }, hand));
  if (me.stop) return;
  scan = null;
  flush();
  send('scan:done', { type: 'done', stats });
  layout(first);
}

// ---------- the map ----------
let mapper = null, after = null;
const slim = (r, pos) => ({ ...slimRec(r), pk: null, mx: pos ? pos[0] : null, my: pos ? pos[1] : null });
function runLayout(items, rebuild, guess, done) {
  const w = new Worker('ear.js');
  const over = () => { w.terminate(); if (mapper === w) { mapper = null; if (after !== null) { const full = after; after = null; layout(full); } } };
  w.onmessage = ({ data: m }) => {
    if (m.type === 'progress') send('map:progress', m);
    else if (m.type === 'done') { done(m); over(); }
    else if (m.error) { send('map:progress', { what: 'map broke: ' + m.error }); over(); }
  };
  w.postMessage({ n: 1, what: 'layout', arg: { items, rebuild, guess } });
  return w;
}
function layout(rebuild) {
  if (mapper) { after = after || rebuild; return false; }
  const items = [...files.values()].filter((r) => r.feat && !r.error);
  if (!items.length || (!rebuild && items.every((r) => r.mx != null))) return false;
  mapper = runLayout(items.map((r) => slim(r, rebuild || r.mx == null ? null : [r.mx, r.my])), rebuild, true, (m) => {
    for (const [id, [x, y]] of Object.entries(m.pos)) { const r = files.get(id); if (r) { r.mx = x; r.my = y; if (m.sound[id]) r.soundGuess = m.sound[id]; else delete r.soundGuess; save(id); } }
    if (rebuild && db.mapOwed) { delete db.mapOwed; flush(); saveDb(); }
    send('map:done', { pos: m.pos, sound: m.sound, br: m.br });
  });
  return true;
}

// ---------- stretched loops: one at a time, the newest ask first ----------
let maker = null, making = false, asks = [], wasm = null;
async function nextRender() {
  if (making || !asks.length) return;
  making = true;
  const a = asks.pop();
  try {
    if (!wasm) wasm = new Uint8Array(await (await fetch('rubberband.wasm')).arrayBuffer());
    maker = maker || new Ear();
    const r = files.get(a.id), [sound, move] = await soundFor(r.name, await bytesOf(r));
    a.ok(await maker.run('render', { sound, opts: a.opts, wasm }, move));
  } catch (err) { a.no(err); }
  making = false;
  nextRender();
}

const none = async () => null;
window.shelf = {
  phone: true,
  platform: Capacitor.getPlatform(),
  init: async () => { await ready; if (!scan && !mapper) layout(!!db.mapOwed); return { ...settings(), records: [...files.values()].map(copy), scanning: !!scan, mapping: !!mapper }; },
  setPrefs: async (p) => { db.prefs = { ...db.prefs, ...p }; saveDb(); return db.prefs; },
  addRoot: async () => {
    const got = await Folders.pick().catch(() => null);
    if (got && got.id && !db.roots.some((r) => r.id === got.id)) {
      let path = '/' + (got.name || 'folder').replace(/\//g, ' ');
      for (let i = 2; db.roots.some((r) => r.path === path); i++) path = '/' + got.name + ' ' + i;
      db.roots.push({ id: got.id, base: got.base, path });
      saveDb();
    }
    return settings();
  },
  removeRoot: async (path) => {
    const ids = [...files.values()].filter((r) => r.path.startsWith(path + '/')).map((r) => r.id);
    if (ids.length && !(await confirm(`remove ${path.slice(1)} and its ${ids.length.toLocaleString()} sounds from the shelf?`, 'your files stay where they are.', 'remove'))) return null;
    const root = db.roots.find((r) => r.path === path);
    db.roots = db.roots.filter((r) => r !== root); db.hidden = db.hidden.filter((x) => x !== path);
    saveDb();
    if (root) Folders.forget({ id: root.id }).catch(() => {});
    return { settings: settings(), res: drop(ids) };
  },
  setHidden: async (list) => { db.hidden = list; saveDb(); return settings(); },
  scanCheck: async () => {
    if (scan) return { ok: false, why: 'already scanning' };
    if (!db.roots.length) return { ok: false, why: 'pick a folder first', needRoots: true };
    try { found = await look(); } catch (err) { return { ok: false, why: say(err) }; }
    return { ok: true, free: null, model: 0, measure: 0, groups: found.map((g) => ({ root: g.root.path, path: g.root.path, fresh: g.files.length })) };
  },
  stopCheck: none,
  scan: async () => { if (scan) return { ok: false, why: 'already scanning' }; const g = found || (await look()); found = null; runScan(g).catch((err) => { scan = null; send('scan:done', { type: 'fatal', error: say(err) }); }); return { ok: true }; },
  stopScan: async () => { if (scan) { scan.stop = true; for (const e of scan.ears) e.stop(); scan = null; flush(); layout(!!db.mapOwed); } return true; },
  update: async (ids, patch) => { const out = ids.map((id) => files.get(id)).filter(Boolean); for (const r of out) { change(r, patch); save(r.id); } flush(); return out.map(copy); },
  remove: async (ids) => ((await confirm(`remove ${ids.length} sound${ids.length === 1 ? '' : 's'} from the shelf?`, 'your files stay where they are.', 'remove')) ? drop(ids) : null),
  prune: async () => drop([...files.values()].filter((r) => !rootOf(r.path)).map((r) => r.id)),
  clear: async () => (files.size && (await confirm(`clear the whole shelf (${files.size.toLocaleString()} sounds)?`, 'your files stay where they are.', 'clear')) ? drop([...files.keys()]) : null),
  contextMenu: async (i) => {
    const v = await sheet(null, null, [
      ['share', 'share'], ...(i.count === 1 && i.measured ? [['show similar on the map', 'similar']] : []), [i.allFav ? 'unfavourite' : 'favourite', 'fav'],
      ['mark as loop', 'loop'], ['mark as one-shot', 'oneshot'], ['sound', 'sound'], ['add tag', 'tag'], ...i.tags.map((t) => ['remove tag ' + t, 'untag:' + t]), ...(i.hasBpm ? [['half bpm', 'half'], ['double bpm', 'double']] : []), ['remove from shelf', 'remove']]);
    if (v === 'sound') return sheet(null, null, [...i.sounds.map((s) => [s, 'sound:' + s]), ['let the app decide', 'sound:']]);
    if (v === 'share') { window.shareSelected(); return null; }
    return v;
  },
  readAudio: async (path) => new Uint8Array(await bytesOf(byPath.get(path))),
  peaks: async (ids) => Object.fromEntries(ids.map((id) => [id, (files.get(id) || {}).pk || null])),
  render: (id, sig, opts) => new Promise((ok, no) => { asks.push({ id, sig, opts, ok, no }); nextRender(); }),
  renderKeep: (keys) => { asks = asks.filter((a) => keys.includes(a.id + '|' + a.sig) || (a.ok(null), false)); },
  // what dragging is on a pc: the phone's share sheet
  drag: async (items) => {
    const uris = [];
    await Folders.tidy();
    for (const f of items) {
      if (typeof f === 'string') { uris.push(uriOf(byPath.get(f))); continue; }
      const b = new Uint8Array(window.wavBytes(f));
      let s = '';
      for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      const r = files.get(f.id);
      uris.push((await Folders.write({ name: `${r.name.replace(/\.[^.]+$/, '')} [${f.label.replace(/[^\w #.-]/g, '')}].wav`, data: btoa(s) })).uri);
    }
    await Folders.share({ uris });
  },
  rebuildMap: async () => layout(true),
  setupSave: async (st) => { db.setups[st.name] = { ...st, pos: null, layout: false }; saveDb(); return db.setups; },
  setupDelete: async (name) => { delete db.setups[name]; saveDb(); return db.setups; },
  setupLayout: async () => false,
  licenses: async () => {
    const t = document.createElement('div');
    t.className = 'licenses';
    t.textContent = await (await fetch('licenses.txt')).text();
    t.addEventListener('click', () => t.remove());
    document.body.append(t);
  },
  on: (ch, fn) => { (heard[ch] = heard[ch] || []).push(fn); },
  pathsOf: () => [], addRoots: async () => settings(), copies: async () => ({ bytes: 0, count: 0 }),
  copiesDrop: none, pickLib: none, openLib: none, openFolder: none, setOut: none, reveal: none,
  convPick: async () => [], convDest: none, convOpen: none, convRun: none, convStop: none,
};
document.addEventListener('DOMContentLoaded', () => {
  document.body.classList.add('phone', 'on-' + Capacitor.getPlatform());
  // android turns a long press into a right-click by itself, an iphone doesn't
  if (Capacitor.getPlatform() === 'ios') {
    const list = document.querySelector('#list');
    let hold = 0;
    const off = () => clearTimeout(hold);
    list.addEventListener('touchstart', (e) => { off(); const t = e.touches[0], at = t.target; hold = setTimeout(() => at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY })), 480); }, { passive: true });
    for (const n of ['touchmove', 'touchend', 'touchcancel']) list.addEventListener(n, off, { passive: true });
  }
});
if (TEST) Object.assign(window, { shelfTest: { db, files, saveDb, Folders } });
