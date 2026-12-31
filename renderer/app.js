/* global spread, Keys, kindOf, isDrum, isVocal, soundOf, SignalsmithStretch, map, mapRefilter, drawMap, renderSide, mapPlayed, mapKey, mapStatus, setMode, relist, centerOn, jam, sky, skyStart, skyAround, buildSky, syncSky, starPlay, goStars */
const $ = (s) => document.querySelector(s);
const PITCH_IDX = Object.fromEntries(Keys.PITCHES.map((p, i) => [p, i]));
// the map's sound colours
const COLORS = { kick: '#ff6b5e', snare: '#ffa63f', hat: '#ffe45c', perc: '#9be04a', bass: '#a98bff', keys: '#3fc1ff', vocal: '#ff78c8', fx: '#45ddc0', loop: '#5fdc84', none: '#8fb0c4' };
const HOT = '#7cf0d8';
// what waveforms are drawn in: seafoam to ice blue to violet, left to right
const shine = (g, w) => { const s = g.createLinearGradient(0, 0, w, 0); s.addColorStop(0, '#5fdcc3'); s.addColorStop(0.55, '#55aee6'); s.addColorStop(1, '#9c8af2'); return s; };
const SOUND_NAMES = ['kick', 'snare', 'hat', 'perc', 'bass', 'keys', 'vocal', 'fx'];
// windows paths use \, a mac's use /. the tree and folder matching build keys with this
const MAC = window.shelf.platform === 'darwin';
// the phone app (../mobile): same pages, its own window.shelf
const PHONE = !!window.shelf.phone;
const SEP = MAC || PHONE ? '/' : '\\';
const ROW = PHONE ? 46 : 34; // same as --row in the css
// the "add to the selection" key: ctrl on windows, cmd on a mac (ctrl-click is right-click there)
const addKey = (e) => (MAC ? e.metaKey : e.ctrlKey);
// names sort like people read them: "kick 2" before "kick 10"
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const state = {
  all: [],
  byId: new Map(),
  view: [],
  sort: { key: 'name', dir: 1 },
  sel: new Set(),
  rangeStart: -1, // where a shift-click range starts
  cursor: -1,
  playingId: null,
  mode: 'list', // or 'map', 'stars'
  scanning: false,
  settings: { roots: [], hidden: [], libDir: null },
  scanRoot: null, // folder the scan is in right now
  prefs: { autoplay: true, sync: false, syncBpm: 120, lockKey: false, lockRoot: 'A', lockScale: 'minor', view: 'map', volume: 0.8, even: true, tree: true, transpose: 0 },
  filt: { loop: true, oneshot: true, drums: false, fav: false, named: false, near: false, keys: new Set(), sounds: new Set(), bpmMin: null, bpmMax: null, dirs: new Set() },
  setups: {},
  treeOpen: new Set(),
  treeSig: '',
};

// ---------- audio engine (signalsmith stretch) ----------
// two stretch nodes ("decks"). each play goes to the idle one so the old one can fade out with no gap
let ctx = null;
let decks = [];
let lead = 0; // how far ahead to schedule so the node's latency is covered
let live = null; // { deck, rec, t0, input0, rate, dur, loop, timer }

let master = null; // volume
let last = null; // { rec, buf, peaks } of the last sound played, for the waveform
let playToken = 0;
let idleTimer = null;
let engineReady = null;
const FADE = 0.03;
// stft block length. the 120 ms default plays bass ~4.5 cents sharp on average (max 7) on flah's bass loops;
// 240 ms brings it to ~1 (max 2.6), with drum pre-echo about the same (-17.6 vs -18.1 dB). costs ~60 ms more start delay
const BLOCK_MS = 240;

function engine() {
  if (!engineReady) engineReady = (async () => {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = state.prefs.volume ** 2;
    master.connect(ctx.destination);
    // load the worklet from the package file instead of its default blob: url, so the csp stays 'self'
    SignalsmithStretch.moduleUrl = new URL('../node_modules/signalsmith-stretch/SignalsmithStretch.js', location.href).href;
    for (let i = 0; i < 2; i++) {
      const node = ctx.audioWorklet ? await SignalsmithStretch(ctx) : null; // some phones don't have it: play() waits for the render then
      if (node) await node.configure({ blockMs: BLOCK_MS });
      const gain = ctx.createGain();
      gain.gain.value = 0;
      if (node) node.connect(gain);
      gain.connect(master);
      decks.push({ node, gain });
    }
    // latency() is input + output latency; only the output part needs covering.
    // measured on this pc: half of it starts sounds with nothing cut off
    if (decks[0].node) lead = (await decks[0].node.latency()) / 2 + 0.01;
  })();
  return engineReady;
}

async function decode(r) {
  const bytes = await window.shelf.readAudio(r.wav);
  const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  // broken samples (see sane in lib/peaks.js) are silence here too: a huge one would be very loud
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) if (!(Math.abs(d[i]) < 1000)) d[i] = 0; }
  return buf;
}

// decoded sounds: the newest few, plus the next and previous one while you step through, so the arrows don't wait for a file
const bufs = new Map(); // id -> { sig, buf (a promise) }
function load(r) {
  const sig = r.wav + '|' + r.mtime, had = bufs.get(r.id);
  bufs.delete(r.id);
  const it = had && had.sig === sig ? had : { sig, buf: decode(r) };
  bufs.set(r.id, it);
  it.buf.catch(() => { if (bufs.get(r.id) === it) bufs.delete(r.id); });
  while (bufs.size > 10) bufs.delete(bufs.keys().next().value);
  return it.buf;
}
let aheadT = 0;
function ahead() {
  clearTimeout(aheadT);
  aheadT = setTimeout(() => {
    const [l, i] = state.mode === 'map' ? [map.list, map.step] : [state.view, state.cursor];
    // long ones aren't worth the memory
    for (const r of [l[i - 1], l[i + 1]]) if (r && r.wav && !r.error && !r._gone && r.duration < 30) load(r).catch(() => {});
  }, 60);
}

// where in the source file a playing sound is at audio time t
function posAt(p, t) {
  const pos = p.input0 + Math.max(0, t - p.t0) * p.rate;
  return p.loop ? pos % p.dur : pos;
}

function fadeOut(p, t) {
  clearTimeout(p.timer);
  const g = p.deck.gain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0, t + FADE);
  if (p.src) p.src.stop(t + FADE);
  else p.deck.node.schedule({ active: false, output: t + FADE });
}

// already rendered: play that. until then the live stretcher covers for it (rougher, but it starts right away)
function readyRender(r) { const w = wantProcessed(r), made = w && procCache.get(w.key); return (made && made.buf) || null; }
// keepPos: same file carries on from where it is (used when switching between plain and stretched).
// at: start this many seconds into the file (seek, or 0 = from the top)
function startDeck(r, buf, keepPos, at) {
  clearTimeout(idleTimer);
  if (ctx.state !== 'running') ctx.resume();
  const rate = rateFor(r);
  const semis = semisFor(r);
  // nothing to stretch or shift: play the file as is. no stretcher colour, and it starts sooner
  const plain = rate === 1 && semis === 0;
  const hq = plain ? null : readyRender(r);
  let t0 = ctx.currentTime + (plain || hq ? 0.02 : lead);
  const loop = r._kind === 'loop';
  // every sound starts at its beginning. over layers a loop waits for their next beat, so it's in time
  let input0 = 0;
  if (at != null) input0 = Math.max(0, Math.min(at, buf.duration - 0.01));
  else if (keepPos && live) input0 = posAt(live, t0);
  else if (loop && r.bpm && jamClock()) t0 = timeOf(jam, Math.max(0, Math.ceil(beatAt(jam, t0) - 0.02)));
  const deck = decks.find((d) => !(live && live.deck === d));
  if (live) fadeOut(live, t0);
  live = voice(r, buf, deck, t0, input0, keepPos ? FADE : 0.004); // same sound carrying on: a real crossfade
  if (!last || last.buf !== buf) last = { rec: r, buf, peaks: null };
  waveLoop();
  if (!loop) {
    const p = live, token = playToken;
    // over. if the next one is loading meanwhile, that one isn't called off
    p.timer = setTimeout(() => { if (live !== p) return; if (token === playToken) stop(); else live = null; }, (t0 - ctx.currentTime + (buf.duration - input0) / rate) * 1000 + 50);
  }
}
// one sound going on one deck
function voice(r, buf, deck, t0, input0, fade) {
  const rate = rateFor(r), semis = semisFor(r), loop = r._kind === 'loop';
  const plain = rate === 1 && semis === 0, hq = plain ? null : readyRender(r);
  let src = null;
  if (plain || hq) {
    src = ctx.createBufferSource();
    src.buffer = hq || buf;
    src.loop = loop;
    src.connect(deck.gain);
    src.start(t0, hq ? Math.min(input0 / rate, hq.duration - 0.001) : input0);
  } else {
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    deck.node.dropBuffers();
    deck.node.addBuffers(chans);
    // vocals keep their formants when shifted, so they don't go chipmunk
    deck.node.schedule({ active: true, input: input0, output: t0, rate, semitones: semis, formantCompensation: r._vocal, loopStart: 0, loopEnd: loop ? buf.duration : 0 });
  }
  const g = deck.gain.gain;
  g.cancelScheduledValues(0);
  g.setValueAtTime(0, ctx.currentTime);
  g.setValueAtTime(0, t0);
  g.linearRampToValueAtTime(evenGain(buf), t0 + fade);
  return { deck, src, buf, rec: r, t0, input0, rate, semis, dur: buf.duration, loop };
}

// nothing playing for a while: suspend so the two stretch nodes stop using cpu
function idleLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!live && !jam && ctx) ctx.suspend(); }, 5000);
}

// ---------- formatting ----------
const fmtBpm = (b) => (b == null ? '' : Number.isInteger(b) ? String(b) : String(Math.round(b * 100) / 100));
const fmtKey = (r) => (r.key ? r.key + (r.scale === 'minor' ? 'm' : '') : '');
// a key or note that isn't stated in the file name (or its tags, or by you) is a guess: it shows dimmer
const guessed = (r) => r.keySrc === 'auto' || r.keySrc === 'folder';
const DRUMS = new Set(['kick', 'snare', 'hat', 'perc']);
// a key the app heard in a drum loop means nothing
const hasKey = (r) => !!r.key && !(r._drum && r._kind === 'loop' && r.keySrc === 'auto');
const fmtKeyShown = (r) => (!hasKey(r) ? '' : r._kind === 'oneshot' ? r.key || '' : fmtKey(r));
const fmtBpmShown = (r) => (r.bpm == null ? '' : String(Math.round(r.bpm * 10) / 10));
const fmtLen = (d) => {
  if (!d && d !== 0) return '';
  if (d < 60) return d.toFixed(d < 10 ? 1 : 0) + 's';
  const m = Math.floor(d / 60); const s = Math.round(d % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};
const n = (x) => x.toLocaleString();
const keyId = (root, scale) => `${root}|${scale}`;
const keyLabel = (root, scale) => root + (scale === 'minor' ? 'm' : '');

// ---------- search box ----------
function tokenize(q) {
  const out = [];
  const re = /(-?)(\w+:)?("([^"]*)"|\S+)/g;
  let m;
  while ((m = re.exec(q))) {
    const neg = m[1] === '-';
    const field = m[2] ? m[2].slice(0, -1).toLowerCase() : null;
    let val = m[4] !== undefined ? m[4] : m[3];
    if (field) val = val.replace(/^"|"$/g, '');
    out.push({ neg, field, val: val.toLowerCase(), raw: val });
  }
  return out;
}
function numTest(spec) {
  let m;
  if ((m = spec.match(/^([\d.]+)-([\d.]+)$/))) { const a = +m[1], b = +m[2]; return (v) => v != null && v >= a && v <= b; }
  if ((m = spec.match(/^>=?([\d.]+)$/))) { const a = +m[1]; return (v) => v != null && v >= a; }
  if ((m = spec.match(/^<=?([\d.]+)$/))) { const a = +m[1]; return (v) => v != null && v <= a; }
  if ((m = spec.match(/^([\d.]+)$/))) { const a = +m[1]; return (v) => v != null && Math.abs(v - a) < 0.5; }
  return () => false;
}
function keyTest(raw) {
  const m = raw.trim().match(/^([A-Ga-g])([#b♯♭]?)\s*(major|minor|maj|min|m|M)?$/);
  if (!m) return () => false;
  const root = Keys.normRoot(m[1] + m[2]);
  const scale = m[3] ? Keys.normScale(m[3]) : null;
  return (r) => hasKey(r) && r.key === root && (!scale || r.scale === scale);
}

// most specific folder wins: an unticked folder inside a ticked one stays hidden, and the other way round
const rootPrefix = (root) => { const l = root.toLowerCase(); return /[\\/]$/.test(l) ? l : l + SEP; };
function rootMatcher() {
  const list = state.settings.roots.map((root) => [rootPrefix(root), root]).sort((a, b) => b[0].length - a[0].length);
  return (p) => { for (const [pre, root] of list) if (p.startsWith(pre)) return root; return null; };
}
function hiddenTest() {
  // show all: unticked scan folders show too
  if (state.prefs.showAll || !state.settings.hidden.length) return null;
  const match = rootMatcher();
  const off = new Set(state.settings.hidden);
  return (r) => off.has(match(r._pl));
}

function buildFilter() {
  const tests = [];
  const hid = hiddenTest();
  if (hid) tests.push((r) => !hid(r));
  const f = state.filt;
  // checkboxes: both on or both off = everything
  if (f.loop !== f.oneshot) { const want = f.loop ? 'loop' : 'oneshot'; tests.push((r) => r._kind === want); }
  if (f.fav) tests.push((r) => r.fav);
  if (f.named) tests.push((r) => r.key && !guessed(r));
  if (f.drums) tests.push((r) => (r._drum || DRUMS.has(r._sound)) && !(r.duration > 60)); // whole songs aren't drums
  if (f.sounds.size) tests.push((r) => f.sounds.has(r._sound));
  if (f.dirs.size) { const dirs = [...f.dirs]; tests.push((r) => dirs.some((d) => r._pl.startsWith(d))); }
  if (f.keys.size) {
    // keys that fit too: the relative one is in already, this adds the ones a fifth away
    const want = [...f.keys].map((k) => k.split('|')), fits = (r, [root, scale]) => { const d = Keys.lockShift(r.key, r.scale || scale, root, scale); return d === 0 || Math.abs(wrap12(d)) === 5; };
    tests.push((r) => hasKey(r) && (f.keys.has(keyId(r.key, r.scale)) || (!r.scale && want.some(([root]) => root === r.key)) || (f.near && want.some((w) => fits(r, w)))));
  }
  if (f.bpmMin != null) tests.push((r) => r.bpm != null && r.bpm >= f.bpmMin);
  if (f.bpmMax != null) tests.push((r) => r.bpm != null && r.bpm <= f.bpmMax);

  for (const t of tokenize($('#q').value)) {
    let fn;
    switch (t.field) {
      case 'bpm': { const nt = numTest(t.val); fn = (r) => nt(r.bpm); break; }
      case 'len': case 'length': { const nt = numTest(t.val); fn = (r) => nt(r.duration); break; }
      case 'key': fn = keyTest(t.raw); break;
      case 'scale': { const s = Keys.normScale(t.val); fn = (r) => r.scale === s; break; }
      case 'sound': fn = (r) => !!r._sound && r._sound.startsWith(t.val); break;
      case 'tag': fn = (r) => (r.tags || []).some((x) => x.toLowerCase().includes(t.val)); break;
      case 'ext': case 'type': fn = (r) => r.ext === t.val.replace(/^\./, ''); break;
      default: {
        const word = t.field ? `${t.field}:${t.val}` : t.val;
        fn = (r) => r._hay.includes(word);
      }
    }
    tests.push(t.neg ? (r) => !fn(r) : fn);
  }
  return (r) => tests.every((fn) => fn(r));
}

// what it is: what you said, a word in its own name, else what the audio says, else a word in its folders
// (the audio only speaks up against a folder's word when it's sure, see lib/layout.js)
const hearSound = (r) => r.soundUser || soundOf(r, true) || r.soundGuess || r._soundWord || null;
function prep(r) {
  r._pl = r.path.toLowerCase();
  r._hay = `${r.name} ${r.folder} ${(r.tags || []).join(' ')}`.toLowerCase();
  r._kind = kindOf(r);
  r._drum = r.soundUser ? DRUMS.has(r.soundUser) : isDrum(r);
  r._vocal = r.soundUser ? r.soundUser === 'vocal' : isVocal(r);
  r._soundWord = soundOf(r);
  r._sound = hearSound(r);
}

function sortFn() {
  const { key, dir } = state.sort;
  const get = {
    name: (r) => r._nameAt,
    bpm: (r) => r.bpm,
    key: (r) => (r.key ? PITCH_IDX[r.key] * 2 + (r.scale === 'minor' ? 1 : 0) : null),
    duration: (r) => r.duration,
    kind: (r) => r._kind,
    sound: (r) => r._sound,
    folder: (r) => r._folderAt,
    added: (r) => r.added,
  }[key];
  return (a, b) => {
    const x = get(a), y = get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  };
}

// names and folders in reading order, worked out once and kept as numbers: comparing the words themselves on every
// key press took 100+ ms on a 28k shelf. also how many places each file is in
let orderSig = '', dupes = new Map(), there = new Set();
function order() {
  const sig = state.all.length + '|' + state.orderV;
  if (sig === orderSig) return;
  orderSig = sig;
  const rank = (get, put) => {
    const at = new Map([...new Set(state.all.map(get))].sort(natural.compare).map((s, i) => [s, i]));
    for (const r of state.all) r[put] = at.get(get(r));
  };
  rank((r) => r.name, '_nameAt'); rank((r) => r.folder, '_folderAt');
  dupes = new Map(); there = new Set(state.all.filter((r) => r.qhash && !r._gone).map((r) => r.qhash));
  for (const r of state.all) if (r.qhash) dupes.set(r.qhash, (dupes.get(r.qhash) || 0) + 1);
}
// the shelf in the list's order. name, folder and length don't change under you, so those are kept between searches
let kept = null, keptSig = '';
function sorted() {
  const { key, dir } = state.sort;
  if (!['name', 'folder', 'duration', 'added'].includes(key)) return state.all.slice().sort(sortFn());
  const sig = orderSig + '|' + key + dir;
  if (sig !== keptSig) { kept = state.all.slice().sort(sortFn()); keptSig = sig; }
  return kept;
}
function refilter() {
  const f = buildFilter();
  order();
  // same file in two places = one row
  const seen = new Set();
  state.view = sorted().filter(f).filter((r) => {
    r._dupes = r.qhash ? dupes.get(r.qhash) - 1 : 0;
    if (!r.qhash) return true;
    if (seen.has(r.qhash) || (r._gone && there.has(r.qhash))) return false; // gone from here, but it's somewhere else too
    seen.add(r.qhash);
    return true;
  });
  // you stay on the sound you were on. not in there any more: the arrows start at the top
  state.cursor = state.cur ? state.view.indexOf(state.cur) : -1;
  state.rangeStart = state.cursor;
  // nothing you can't see stays picked, except what's in the player
  if (state.sel.size) { const on = current(), see = new Set(state.view.map((r) => r.id)); for (const id of state.sel) if (!see.has(id) && !(on && on.id === id)) state.sel.delete(id); }
  document.querySelectorAll('.head [data-sort]').forEach((el) => {
    el.classList.toggle('asc', el.dataset.sort === state.sort.key && state.sort.dir === 1);
    el.classList.toggle('desc', el.dataset.sort === state.sort.key && state.sort.dir === -1);
  });
  $('#spacer').style.height = state.view.length * ROW + 'px';
  renderEmpty();
  const fl = state.filt;
  $('#clearFilters').hidden = !(fl.loop !== fl.oneshot || fl.drums || fl.fav || fl.named || fl.keys.size || fl.sounds.size || fl.bpmMin != null || fl.bpmMax != null || fl.dirs.size || $('#q').value.trim());
  render();
  renderTree();
  if (state.mode === 'map') mapRefilter();
  if (state.mode === 'stars') { if (!sky.a || !state.byId.has(sky.a.id)) sky.a = skyStart(); buildSky(); }
  const v = state.view.length;
  // status strip: shown · on the shelf · hidden. same audio in two places is one sample
  const hid = hiddenTest();
  const shown = new Map(); // sample -> has a copy in a ticked folder
  for (const r of state.all) { const k = r.qhash || r.id; shown.set(k, shown.get(k) || !(hid && hid(r))); }
  const shelf = shown.size;
  let hidden = 0;
  for (const s of shown.values()) if (!s) hidden++;
  $('#count').textContent = n(v);
  $('#count').title = `${n(shelf)} on the shelf` + (hidden ? `, ${n(hidden)} in unticked folders` : '');
  filterTint();
}

// ---------- rows (only the visible ones exist) ----------
const list = $('#list');
const pool = [];
function rowEl(i) {
  let el = pool[i];
  if (!el) {
    el = document.createElement('div');
    el.className = 'row';
    el.draggable = true;
    el.innerHTML = '<div class="play">▶</div><div class="name"></div><div class="wave"><canvas></canvas></div><div class="num bpm"></div><div class="keyc"></div><div class="num len"></div><div class="snd"></div><div class="folder"></div><div class="star">★</div>';
    list.appendChild(el);
    pool[i] = el;
  }
  return el;
}
const srcLabel = (s) => ({ auto: 'detected, could be off (double-click to confirm or fix)', name: 'from file name', folder: 'from folder name, could be off (double-click to confirm or fix)', tag: 'from file tags', user: 'set by you' }[s] || '');

function render() {
  queueProcessed();
  if (state.mode === 'map') { drawMap(); return; }
  if (state.mode === 'stars') { syncSky(); return; }
  const top = list.scrollTop;
  const h = list.clientHeight;
  const first = Math.max(0, Math.floor(top / ROW) - 4);
  const last = Math.min(state.view.length, Math.ceil((top + h) / ROW) + 4);
  let used = 0;
  for (let i = first; i < last; i++) {
    const r = state.view[i];
    const el = rowEl(used++);
    el.style.display = '';
    el.style.top = i * ROW + 'px';
    el.dataset.i = i;
    el.classList.toggle('sel', state.sel.has(r.id));
    el.classList.toggle('playing', state.playingId === r.id);
    el.classList.toggle('err', !!(r.error || r._gone));
    const busy = editing && editing.el === el; // a cell you're typing in isn't drawn over
    if (busy && editing.r !== r) editing.drop();
    const c = el.children;
    c[0].textContent = state.playingId === r.id ? '■' : r.error ? '!' : '▶';
    c[1].replaceChildren(r.name, ...(r.tags || []).map((t) => { const s = document.createElement('span'); s.className = 'chip'; s.textContent = t; return s; }));
    c[1].title = r._gone ? `the file isn't there: ${r.path}` : r.error ? `couldn't read: ${r.error}` : r._dupes ? `${r.name}\nsame file is in ${r._dupes} other place${r._dupes > 1 ? 's' : ''}, shown once` : r.name;
    drawRowWave(c[2].firstChild, r, state.sel.has(r.id) || state.playingId === r.id);
    // what it plays at now: the locks and the transpose show here, in teal
    const rate = rateFor(r), semis = semisFor(r);
    if (!(busy && editing && editing.cell === c[3])) c[3].textContent = rate !== 1 ? fmtBpm(targetBpm()) : fmtBpmShown(r);
    c[3].className = 'num bpm ' + (rate !== 1 ? 'moved' : r.bpmSrc === 'auto' ? 'auto' : '');
    c[3].title = rate !== 1 ? 'was ' + fmtBpmShown(r) : srcLabel(r.bpmSrc);
    if (!(busy && editing && editing.cell === c[4])) c[4].textContent = keyNow(r);
    c[4].className = 'keyc ' + (semis && r.key ? 'moved' : guessed(r) ? 'auto' : '');
    c[4].title = semis ? `was ${fmtKeyShown(r)} (${fmtSemis(semis)})` : srcLabel(r.keySrc);
    c[5].textContent = fmtLen(r.duration);
    c[6].textContent = r._sound || ''; c[6].style.setProperty('--c', COLORS[r._sound] || 'transparent');
    c[7].textContent = '\u200e' + folderName(r.folder) + '\u200e';
    c[7].title = r.folder;
    c[8].className = 'star' + (r.fav ? ' on' : '');
  }
  for (let j = used; j < pool.length; j++) pool[j].style.display = 'none';
  askPeaks();
}
list.addEventListener('scroll', () => requestAnimationFrame(render));
window.addEventListener('resize', () => requestAnimationFrame(render));

// ---------- row waveforms: worked out by main the first time a row shows, then kept ----------
const pkWant = new Set();
let pkTimer = 0;
function askPeaks() {
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].style.display === 'none') continue;
    const r = state.view[+pool[i].dataset.i];
    if (r && r.pk === undefined && !r._pkReq && r.wav && !r.error) { r._pkReq = true; pkWant.add(r.id); }
  }
  if (pkWant.size && !pkTimer) pkTimer = setTimeout(fetchPeaks, 60);
}
async function fetchPeaks() {
  const ids = [...pkWant].slice(0, 10);
  ids.forEach((id) => pkWant.delete(id));
  try {
    const got = await window.shelf.peaks(ids);
    for (const id of ids) { const r = state.byId.get(id); if (r) r.pk = got[id] ?? null; }
  } catch { /* no waveform for these */ }
  pkTimer = 0;
  if (state.mode === 'list') render();
  if (pkWant.size) pkTimer = setTimeout(fetchPeaks, 0);
}
function drawRowWave(cv, r, lit) {
  const sig = r.id + (lit ? '+' : '') + (r.pk ? 1 : 0);
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  if (cv._sig === sig && cv.width === Math.round(w * dpr)) return;
  cv._sig = sig;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!r.pk) { g.fillStyle = 'rgba(222, 242, 242, .2)'; g.fillRect(0, h / 2 - 0.5, w, 1); return; }
  if (!r._pk) r._pk = Uint8Array.from(atob(r.pk), (ch) => ch.charCodeAt(0));
  const bins = r._pk.length, bw = w / bins;
  g.fillStyle = shine(g, w); g.globalAlpha = lit ? 1 : 0.55;
  for (let b = 0; b < bins; b++) {
    const a = Math.max(0.5, (r._pk[b] / 255) * (h / 2 - 1));
    g.fillRect(b * bw, h / 2 - a, Math.max(1, bw - 0.6), a * 2);
  }
}

// ---------- folder tree: picked folders (and everything in them) ----------
const dirKey = (p) => p.toLowerCase().replace(/[\\/]+$/, '') + SEP;
// what samples outside every scan folder hang off: their drive on windows (C:), the top folder on a mac (/Users)
const topOf = (folder) => (SEP === '/' ? '/' + (folder.split('/').filter(Boolean)[0] || '') : folder.split(/[\\/]/)[0]);
let tree = [];
function buildTree() {
  const match = rootMatcher();
  const hid = hiddenTest();
  const tops = new Map();
  const node = (name, key, flag) => ({ name, key, kids: new Map(), ids: new Set(), direct: 0, ...flag });
  for (const root of state.settings.roots) tops.set(dirKey(root), node(folderName(root), dirKey(root), { root: true }));
  for (const r of state.all) {
    if (hid && hid(r)) continue;
    const root = match(r._pl);
    // samples outside every scan folder (from an older scan) hang off their drive
    const base = root ? root.replace(/[\\/]+$/, '') : topOf(r.folder);
    const k0 = dirKey(base);
    let at = tops.get(k0);
    if (!at) { at = node(base, k0, { other: true }); tops.set(k0, at); }
    const sample = r.qhash || r.id;
    at.ids.add(sample);
    for (const part of r.folder.slice(base.length).split(/[\\/]/).filter(Boolean)) {
      const k = at.key + part.toLowerCase() + SEP;
      let kid = at.kids.get(k);
      if (!kid) { kid = node(part, k); at.kids.set(k, kid); }
      kid.ids.add(sample);
      at = kid;
    }
    at.direct++;
  }
  // a folder holding nothing but one folder shows as one row: "Packs\Drums" instead of two levels
  const done = (n) => {
    let name = n.name, cur = n;
    while (!cur.root && cur.kids.size === 1 && !cur.direct) { cur = [...cur.kids.values()][0]; name += SEP + cur.name; }
    return { name, key: cur.key, root: !!n.root, other: !!n.other, count: n.ids.size, kids: [...cur.kids.values()].map(done).sort((x, y) => natural.compare(x.name, y.name)) };
  };
  const all = [...tops.values()].filter((t) => t.root || t.ids.size);
  tree = all.filter((t) => t.root).concat(all.filter((t) => !t.root).sort((x, y) => natural.compare(x.name, y.name))).map(done);
  if (tree.length === 1 && !state.treeOpen.size) state.treeOpen.add(tree[0].key);
}
function renderTree() {
  if (!state.prefs.tree) return;
  const sig = state.all.length + '|' + state.settings.roots.join('|') + '|' + state.settings.hidden.join('|') + '|' + !!state.prefs.showAll;
  if (sig !== state.treeSig) { state.treeSig = sig; buildTree(); }
  const out = [];
  const walk = (node, depth) => {
    const el = document.createElement('div');
    el.className = 'tnode' + (node.root ? ' root' : '') + (state.filt.dirs.has(node.key) ? ' on' : '');
    el.style.paddingLeft = 6 + depth * 12 + 'px';
    el.dataset.k = node.key;
    const open = state.treeOpen.has(node.key);
    el.innerHTML = '<span class="tw"></span><span class="tn"></span><span class="tc"></span>';
    el.children[0].textContent = node.kids.length ? (open ? '▼' : '▶') : '';
    el.children[1].textContent = node.name;
    el.children[2].textContent = n(node.count);
    el.title = node.name;
    out.push(el);
    if (open) for (const k of node.kids) walk(k, depth + 1);
  };
  let other = false;
  for (const t of tree) {
    if (t.other && !other) { other = true; const h = document.createElement('div'); h.className = 'treesub'; h.textContent = 'outside your scan folders'; out.push(h); }
    walk(t, 0);
  }
  if (!tree.length) { const el = document.createElement('div'); el.className = 'treenone'; el.textContent = 'no folders yet'; out.push(el); }
  $('#treeList').replaceChildren(...out);
}
const findNode = (k, nodes = tree) => { for (const t of nodes) { if (t.key === k) return t; const f = findNode(k, t.kids); if (f) return f; } return null; };
$('#treeList').addEventListener('click', (e) => {
  const el = e.target.closest('.tnode');
  if (!el) return;
  const k = el.dataset.k;
  const tw = el.querySelector('.tw');
  if (tw.textContent && (e.target === tw || e.clientX <= tw.getBoundingClientRect().right + 2)) { state.treeOpen.has(k) ? state.treeOpen.delete(k) : state.treeOpen.add(k); renderTree(); return; }
  const node = findNode(k);
  // click = only this folder, opened (again = everything, and it closes). ctrl-click = add it to the picked
  // ones, or take it off. the arrow (or the space left of it) only opens / closes
  const d = state.filt.dirs;
  if (addKey(e)) d.has(k) ? d.delete(k) : d.add(k);
  else if (d.has(k) && d.size === 1) { d.clear(); state.treeOpen.delete(k); }
  else { d.clear(); d.add(k); }
  if (d.has(k) && node && node.kids.length) state.treeOpen.add(k);
  list.scrollTop = 0;
  refilter();
});
function showTree(on) {
  state.prefs.tree = on;
  document.body.classList.toggle('notree', !on);
  $('#treeBtn').classList.toggle('on', on);
  if (on) renderTree();
  requestAnimationFrame(render);
}
// hiding the tree also lets go of its folder, so nothing stays filtered out of sight
$('#treeBtn').addEventListener('click', () => {
  const on = !state.prefs.tree;
  showTree(on); savePrefs();
  if (!on && state.filt.dirs.size && !PHONE) { state.filt.dirs.clear(); refilter(); }
});

// ---------- even volume: every sound at about the same loudness ----------
// the loudest 50 ms of the sound goes to about -16 dBFS rms, never past full scale, at most 4x up or down
const evenCache = new WeakMap();
const evenGain = (buf) => (state.prefs.even ? loudness(buf) : 1);
function loudness(buf) {
  let g = evenCache.get(buf);
  if (g) return g;
  const ch = [];
  for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
  const win = Math.max(1, Math.round(buf.sampleRate * 0.05));
  let top = 0, peak = 0;
  for (let s = 0; s < ch[0].length; s += win) {
    let sum = 0;
    const e = Math.min(ch[0].length, s + win);
    for (let j = s; j < e; j++) for (const d of ch) { const v = d[j]; sum += v * v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
    top = Math.max(top, sum / ((e - s) * ch.length));
  }
  const rms = Math.sqrt(top);
  g = rms > 1e-5 ? Math.min(4, Math.max(0.25, 0.158 / rms), peak > 0 ? 0.98 / peak : 4) : 1;
  evenCache.set(buf, g);
  return g;
}
$('#even').addEventListener('change', (e) => {
  state.prefs.even = e.target.checked;
  savePrefs();
  if (live) live.deck.gain.gain.setTargetAtTime(evenGain(live.buf), ctx.currentTime, 0.03);
});

// ---------- random: play one from what's shown ----------
function playRandom() {
  const l = [];
  state.view.forEach((r, i) => { if (r.wav && !r.error && !r._gone) l.push(i); }); // a broken or missing one would be silence
  if (!l.length) return;
  const i = l[Math.floor(Math.random() * l.length)], r = state.view[i];
  select(i);
  if (state.mode === 'map') { map.anchor = r; map.step = -1; centerOn(r); relist(); }
  else if (state.mode === 'stars') skyAround(r); // it plays by itself there too: a click on its star layers it
  else scrollTo(i);
  play(r, { toggle: false });
}
$('#rnd').addEventListener('click', playRandom);

// ---------- selection + playback ----------
const rowIndex = (e) => { const el = e.target.closest('#list .row'); return el ? +el.dataset.i : -1; };

function select(i, e) {
  const r = state.view[i];
  if (!r) return;
  if (e && e.shiftKey && state.rangeStart >= 0) {
    state.sel.clear();
    const [a, b] = [Math.min(state.rangeStart, i), Math.max(state.rangeStart, i)];
    for (let k = a; k <= b; k++) state.sel.add(state.view[k].id);
  } else if (e && addKey(e)) {
    state.sel.has(r.id) ? state.sel.delete(r.id) : state.sel.add(r.id);
    state.rangeStart = i;
  } else {
    state.sel.clear(); state.sel.add(r.id); state.rangeStart = i;
  }
  state.cursor = i; state.cur = r;
  render();
}

// the tempo loops play at: the bpm lock's, else the layers'
const targetBpm = () => (state.prefs.sync ? state.prefs.syncBpm : jamClock() ? jam.bpm : null);
function rateFor(r) {
  const to = targetBpm();
  if (!to || r._kind !== 'loop' || !r.bpm) return 1;
  const rate = to / r.bpm;
  return rate >= 0.25 && rate <= 4 ? rate : 1;
}
// what the key lock does to a loop: { semis, to }, or { off: why it stays as it is }. a detected key counts like a
// stated one, and a loop with only a root ("C") is taken to be in the lock's own scale
function xposeFor(r) {
  const p = state.prefs;
  if (!p.lockKey || r._kind !== 'loop') return null;
  if (r.xposeUser === 'off') return { off: 'never' };
  if (r._drum && r.xposeUser !== 'on') return { off: 'drums' };
  if (!r.key) return { off: 'no key' };
  const scale = r.scale || p.lockScale;
  const to = Keys.lockedKey(scale, p.lockRoot, p.lockScale);
  return { semis: Keys.lockShift(r.key, scale, p.lockRoot, p.lockScale), to: { key: to.root, scale: to.scale } };
}
// the key lock's move plus the transpose. the transpose moves everything: loops, one-shots, drums
function semisFor(r) { const x = xposeFor(r); return ((x && x.semis) || 0) + (state.prefs.transpose || 0); }
// the key it plays in now
function playsIn(r) {
  if (!hasKey(r)) return null;
  const x = xposeFor(r), k = x && x.to ? x.to : { key: r.key, scale: r.scale };
  return { key: Keys.PITCHES[(((Keys.pitchClass(k.key) + (state.prefs.transpose || 0)) % 12) + 12) % 12], scale: k.scale };
}
function keyNow(r) { const k = playsIn(r); return !k ? '' : r._kind === 'oneshot' ? k.key : fmtKey(k); }
const fmtSemis = (s) => (s > 0 ? '+' + s : s < 0 ? '−' + -s : '0');
const current = () => state.byId.get(state.playingId) || (last && last.rec) || null;
// the three controls: the big number is what you get, the small one under it what it was (or why it can't)
function knobs() {
  const p = state.prefs, r = current(), loop = r && r._kind === 'loop';
  const put = (id, on, val, sub) => {
    const el = $(id);
    el.classList.toggle('on', on);
    el.children[1].textContent = val; el.children[2].textContent = sub || '';
  };
  put('#kBpm', p.sync, p.sync ? fmtBpm(p.syncBpm) : (r && (rateFor(r) !== 1 ? fmtBpm(targetBpm()) : fmtBpmShown(r))) || '–', (p.sync || (r && rateFor(r) !== 1)) && r ? (!loop ? 'one-shot' : !r.bpm ? 'no bpm' : rateFor(r) !== 1 ? 'was ' + fmtBpmShown(r) : '') : '');
  const x = r && xposeFor(r);
  put('#kKey', p.lockKey, p.lockKey ? fmtKey({ key: p.lockRoot, scale: p.lockScale }) : (r && fmtKeyShown(r)) || '–', p.lockKey && r ? (!loop ? 'one-shot' : x.off || (x.semis ? 'was ' + fmtKeyShown(r) : '')) : '');
  put('#kPitch', !!p.transpose, fmtSemis(p.transpose || 0), r && p.transpose && semisFor(r) !== p.transpose ? 'total ' + fmtSemis(semisFor(r)) : '');
}
function nowText(r) {
  document.body.classList.add('picked');
  $('#pname').textContent = r.name;
  $('#pmeta').textContent = [r._kind === 'loop' ? 'loop' : 'one-shot', r._sound, fmtLen(r.duration)].filter(Boolean).join(' · ');
  knobs();
  showProc();
}

function stop() {
  playToken++;
  if (live) { fadeOut(live, ctx.currentTime); live = null; idleLater(); }
  state.playingId = null; const on = !!(jam && !jam.hush); $('#pp').textContent = on ? '■' : '▶'; document.body.classList.toggle('playing', on); render(); drawWave();
  if (state.mode === 'map') renderSide();
}
// at: seconds into the file to start from (seek, or 0 = from the top, no in-time swap)
async function play(r, { toggle = true, at = null } = {}) {
  if (!r || !r.wav || r.error) return;
  if (toggle && state.playingId === r.id) { stop(); return; }

  const token = ++playToken;
  state.playingId = r.id;
  $('#pp').textContent = '■'; document.body.classList.add('playing');
  nowText(r);
  render();
  mapPlayed(r);
  if (state.mode === 'map') renderSide();
  try {
    await engine();
    if (ctx.state !== 'running') await ctx.resume();
    const buf = last && last.rec === r ? last.buf : await load(r);
    const w = decks[0].node ? null : wantProcessed(r);
    if (w) await processed(r, w);
    if (token !== playToken) return; // something else got picked while this loaded
    r._gone = false;
    startDeck(r, buf, false, at);
    ahead();
  } catch (err) {
    if (token !== playToken) return;
    setStatus(r._gone ? "the file isn't there any more" : `can't play: ${err.message}`);
    stop();
  }
}

function scrollTo(i) {
  const top = i * ROW;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
}

list.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.target.closest('.cell-edit')) return;
  const i = rowIndex(e);
  if (i < 0) return;
  if (e.target.classList.contains('chip')) { addToSearch(`tag:${quote(e.target.textContent)}`); return; }
  if (e.target.classList.contains('star')) { setFav([state.view[i]], !state.view[i].fav); return; }
  if (e.target.closest('.play')) { select(i); play(state.view[i]); return; }
  if (state.sel.has(state.view[i].id) && state.sel.size > 1 && !e.shiftKey && !addKey(e)) return; // keep group for dragging
  select(i, e);
  if (state.prefs.autoplay && !e.shiftKey && !addKey(e)) play(state.view[i], { toggle: false });
});
list.addEventListener('click', (e) => {
  const i = rowIndex(e);
  if (i >= 0 && !e.shiftKey && !addKey(e) && !e.target.closest('.play') && !e.target.classList.contains('chip') && state.sel.size > 1) select(i);
});
list.addEventListener('dblclick', (e) => {
  const i = rowIndex(e);
  if (i < 0) return;
  const cell = e.target.closest('.bpm, .keyc');
  if (cell) editCell(state.view[i], cell);
  else if (!state.prefs.autoplay) play(state.view[i]);
});
list.addEventListener('contextmenu', (e) => {
  const i = rowIndex(e);
  if (i < 0) return;
  if (!state.sel.has(state.view[i].id)) select(i);
  rowMenu(state.view[i]);
});
// right-click menu for the selection (r = the one clicked). the list and the map both use it
async function rowMenu(r) {
  const ids = [...state.sel];
  const action = await window.shelf.contextMenu({ count: ids.length, hasRoot: ids.some((id) => state.byId.get(id)?.key), hasBpm: ids.some((id) => state.byId.get(id)?.bpm), measured: r.mx != null, allFav: ids.every((id) => state.byId.get(id)?.fav), sounds: SOUND_NAMES, sound: r._sound, tags: [...new Set(ids.flatMap((id) => state.byId.get(id)?.tags || []))] });
  if (!action) return;
  if (action === 'reveal') window.shelf.reveal(r.wav || r.path);
  else if (action === 'similar' && state.mode === 'stars') skyAround(r, 'similar');
  else if (action === 'similar') { map.anchor = r; map.tab = 'similar'; map.step = -1; if (state.mode !== 'map') { setMode('map'); state.prefs.view = 'map'; savePrefs(); } centerOn(r); relist(); }
  else if (action === 'loop' || action === 'oneshot') { await edit(ids, { kindUser: action }); refilter(); }
  else if (action.startsWith('sound:')) { await edit(ids, { soundUser: action.slice(6) || null }); map.sig = null; refilter(); }
  else if (action === 'tag') openTagger();
  else if (action.startsWith('untag:')) await edit(ids, { removeTag: action.slice(6) });
  else if (action === 'autokind') { await edit(ids, { kindUser: null }); refilter(); }
  else if (action === 'xposeOn' || action === 'xposeOff' || action === 'xposeAuto') {
    await edit(ids, { xposeUser: action === 'xposeOn' ? 'on' : action === 'xposeOff' ? 'off' : null });
    retime();
  }
  else if (action === 'half') scaleBpm(0.5);
  else if (action === 'double') scaleBpm(2);
  else if (action === 'fav') favSelected();
  else if (action === 'remove') removeSelected();
  else if (action === 'major' || action === 'minor') { await edit(ids, { scale: action }); retime(); }
}

// native drag out to studio one / explorer
list.addEventListener('dragstart', (e) => {
  e.preventDefault();
  const i = rowIndex(e);
  if (i < 0) return;
  if (!state.sel.has(state.view[i].id)) select(i);
  dragOut([...state.sel].map((id) => state.byId.get(id)));
});
// the preview stops when something gets dragged out, so it doesn't play over the daw.
// what you hear is what goes out: stretched / transposed when the locks or the transpose change it. one that's still rendering holds the drag until it's
// done, it never swaps in the original. let go too early = drag it again once it says ready.
// main writes a render to a file only when it gets dragged, so picking loops doesn't fill the disk
let mouseDown = false;
window.addEventListener('mousedown', () => { mouseDown = true; }, true);
window.addEventListener('mouseup', () => { mouseDown = false; }, true);
let dragNo = 0, dragKeys = [];
async function dragOut(recs) {
  const no = ++dragNo;
  if (!PHONE) carry(recs);
  const ok = recs.filter((r) => r && r.wav && !r.error && !r._gone);
  if (!ok.length) { if (recs.some((r) => r && r._gone)) setStatus("the file isn't there any more"); return; }
  const wants = ok.map((r) => wantProcessed(r));
  const inMemory = (w) => { const got = procCache.get(w.key); return got && got.chans; };
  let files;
  if (wants.every((w) => !w || inMemory(w))) files = ok.map((r, i) => (wants[i] ? forDrag(procCache.get(wants[i].key)) : r.wav));
  else {
    dragKeys = wants.filter(Boolean).map((w) => w.key);
    setStatus(PHONE ? 'rendering…' : 'rendering, keep holding…');
    try {
      const got = await Promise.all(ok.map((r, i) => (wants[i] ? processed(r, wants[i]) : r.wav)));
      if (no !== dragNo) return;
      if (got.some((g) => !g)) { setStatus('settings changed while it rendered. drag it again'); return; }
      files = got.map((g) => (g.chans ? forDrag(g) : g));
    } catch (err) { setStatus(`couldn't render it: ${err.message}`); return; }
    finally { if (no === dragNo) dragKeys = []; }
    if (!mouseDown && !PHONE) { setStatus('ready. drag it again'); return; }
    setStatus('');
  }
  stop();
  mouseDown = false; // windows takes the mouse from here, the mouseup never comes back
  window.shelf.drag(files);
}
const forDrag = ({ id, sig, label, rate, chans }) => ({ id, sig, label, rate, chans });

// ---------- processed loops: rendered in the background (lib/stretch.js) when picked or played ----------
// what plays switches to the render as soon as it's done, so what you hear is the file you drag.
// renders stay in memory: the newest 24, or about 6 minutes of sound
const procCache = new Map(); // key -> { id, sig, label, rate, chans, buf } or a promise of it
const PROC_KEEP = 24, PROC_SECONDS = 360;
function wantProcessed(r) {
  if (!r || !r.wav || r.error) return null;
  const rate = rateFor(r), semis = semisFor(r);
  if (rate === 1 && semis === 0) return null;
  const key = semis ? keyNow(r) || fmtSemis(semis) : r.key && !guessed(r) ? fmtKeyShown(r) : '';
  const bpm = rate !== 1 ? targetBpm() : r.bpm;
  const label = [key, bpm ? fmtBpm(bpm) + 'bpm' : ''].filter(Boolean).join(' ');
  // drum hits keep their original attack. breaks often don't say drums in the name, so the detected sound counts too
  const opts = { rate, semis, formant: !!r._vocal, drums: !semis && (r._drum || ['kick', 'snare', 'hat', 'perc'].includes(r._sound)) };
  // rb3 = the engine, so copies made by an older one don't get reused
  const sig = `rb3|${rate.toFixed(6)}|${semis}|${opts.formant ? 'f' : ''}${opts.drums ? 'd' : ''}|${r.mtime}`;
  return { opts, sig, label, key: r.id + '|' + sig };
}
function processed(r, w) {
  let v = procCache.get(w.key);
  if (v) return v.then ? v : Promise.resolve(v);
  v = (async () => {
    await engine();
    const got = await window.shelf.render(r.id, w.sig, w.opts);
    if (!got) return null; // dropped from the queue
    return { id: r.id, sig: w.sig, label: w.label, ...got, buf: await toBuffer(got) };
  })().then((got) => {
    procCache.delete(w.key);
    if (got) procCache.set(w.key, got);
    const mem = [...procCache].filter(([, x]) => x.chans);
    let secs = mem.reduce((s, [, x]) => s + x.buf.duration, 0);
    while (mem.length > 1 && (mem.length > PROC_KEEP || secs > PROC_SECONDS)) { const [k, x] = mem.shift(); procCache.delete(k); secs -= x.buf.duration; }
    return got;
  }, (err) => { procCache.delete(w.key); procFailed.set(w.key, err.message); throw err; });
  procCache.set(w.key, v);
  return v;
}
const procFailed = new Map(); // key -> why, so a file that can't render isn't tried over and over
// decodeAudioData resamples to the sound card's rate properly. playing a 44.1k buffer at 48k doesn't
function wavBytes({ rate, chans }) {
  const ch = chans.length, len = chans[0].length;
  const b = new DataView(new ArrayBuffer(44 + len * ch * 4));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); b.setUint32(4, 36 + len * ch * 4, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true);
  b.setUint16(20, 3, true); b.setUint16(22, ch, true); b.setUint32(24, rate, true); b.setUint32(28, rate * ch * 4, true);
  b.setUint16(32, ch * 4, true); b.setUint16(34, 32, true); str(36, 'data'); b.setUint32(40, len * ch * 4, true);
  const d = new Float32Array(b.buffer, 44);
  for (let c = 0; c < ch; c++) for (let i = 0, s = chans[c]; i < len; i++) d[i * ch + c] = s[i];
  return b.buffer;
}
const toBuffer = (got) => ctx.decodeAudioData(wavBytes(got));
// the playing loop first, then the selected ones. anything else still waiting its turn gets dropped
let procTimer = 0;
function queueProcessed() {
  clearTimeout(procTimer);
  showProc();
  if (!(targetBpm() || state.prefs.lockKey || state.prefs.transpose)) return;
  procTimer = setTimeout(() => {
    const ids = [state.playingId, ...[...state.sel].filter((id) => !(jam && jam.parts.has(id))).slice(0, 12)];
    const todo = [...new Set(ids)].map((id) => state.byId.get(id)).map((r) => [r, wantProcessed(r)]).filter(([, w]) => w);
    window.shelf.renderKeep([...todo.map(([, w]) => w.key), ...dragKeys, ...jamWants()]);
    // the newest ask renders first, so the most wanted one goes last
    for (const [r, w] of todo.reverse()) {
      if (procCache.has(w.key) || procFailed.has(w.key)) continue;
      processed(r, w).then((got) => { if (got) useRender(r, w); showProc(); }, (err) => { showProc(); setStatus(`couldn't render ${r.name}: ${err.message}`); });
    }
    showProc();
  }, 120);
}
// its render is ready while it plays on the live stretcher: carry on in the render from the same spot
function useRender(r, w) {

  if (!live || live.src || live.rec !== r) return;
  const now = wantProcessed(r);
  if (now && now.key === w.key) startDeck(r, live.buf, true);
}
// the line under the waveform: the full-quality version is being made
function showProc() {
  const r = current(), el = $('#render');
  const w = r && wantProcessed(r), got = w && procCache.get(w.key), bad = w && procFailed.has(w.key);
  el.hidden = !w || !!(got && got.chans) || (!state.playingId && !!jam);
  el.className = bad ? 'bad' : '';
  el.title = bad ? procFailed.get(w.key) : '';
}
$('#pinfo').addEventListener('dragstart', (e) => { e.preventDefault(); const r = current(); if (r) dragOut([r]); });

const quote = (s) => (/\s/.test(s) ? `"${s}"` : s);
function addToSearch(tok) {
  const q = $('#q');
  if (!q.value.split(/\s+/).includes(tok)) q.value = (q.value.trim() + ' ' + tok).trim();
  refilter();
}

// ---------- editing ----------
let editing = null; // the bpm / key cell being typed in: { r, el (its row), cell, drop }
function editCell(r, cell) {
  if (editing) return;
  const isBpm = cell.classList.contains('bpm');
  const input = document.createElement('input');
  input.className = 'cell-edit';
  input.value = isBpm ? fmtBpm(r.bpm) : fmtKey(r);
  input.placeholder = isBpm ? '120' : 'Am';
  cell.replaceChildren(input);
  input.focus(); input.select();
  let done = false;
  editing = { r, el: cell.parentElement, cell, drop: () => { done = true; editing = null; } };
  const finish = async (commit) => {
    if (done) return; done = true; editing = null;
    if (commit) {
      const v = input.value.trim();
      let patch = null;
      if (isBpm) {
        const b = v === '' ? null : parseFloat(v);
        if (v === '' || (b > 20 && b < 400)) patch = { bpm: b };
      } else if (v === '') patch = { key: null };
      else { const k = Keys.keyFromTag(v); if (k) patch = { key: k.root, scale: k.scale }; }
      if (patch) { await edit([r.id], patch); refilter(); return; }
    }
    render();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

// favourites: a star, and the "favourites" filter
async function setFav(recs, on) {
  await edit(recs.map((r) => r.id), { fav: on });
  if (state.filt.fav) refilter();
  if (state.mode === 'map') { drawMap(); renderSide(); }
}
function favSelected() {
  const recs = [...state.sel].map((id) => state.byId.get(id)).filter(Boolean);
  if (recs.length) setFav(recs, !recs.every((r) => r.fav));
}
// ½× / 2×: fixes a tempo that came out at double or half. on the selected loops, else the playing one
async function scaleBpm(f) {
  let recs = [...state.sel].map((id) => state.byId.get(id)).filter((r) => r && r.bpm && r._kind === 'loop');
  if (!recs.length && state.playingId) recs = [state.byId.get(state.playingId)].filter((r) => r && r.bpm && r._kind === 'loop');
  if (!recs.length) { setStatus('select a loop with a bpm first'); return; }
  await edit(recs.map((r) => r.id), { timesBpm: f });
  refilter(); retime();
  setStatus(recs.length === 1 ? `${recs[0].name}: ${fmtBpm(recs[0].bpm)} bpm` : `${recs.length} loops ${f < 1 ? 'halved' : 'doubled'}`);
}
$('#fFav').addEventListener('click', () => { state.filt.fav = !state.filt.fav; refilter(); });
$('#fNamed').addEventListener('change', (e) => { state.filt.named = e.target.checked; refilter(); });

// every change you make to a sound goes through here, so ctrl+z can take it back
const YOURS = ['tags', 'fav', 'kindUser', 'soundUser', 'xposeUser', 'bpm', 'bpmSrc', 'key', 'scale', 'keySrc'];
const undos = [];
async function edit(ids, patch) {
  const back = {};
  for (const id of ids) { const r = state.byId.get(id); if (r) back[id] = Object.fromEntries(YOURS.filter((k) => r[k] !== undefined).map((k) => [k, r[k]])); }
  undos.push(back);
  if (undos.length > 50) undos.shift();
  applyUpdates(await window.shelf.update(ids, patch));
}
async function undo() {
  const back = undos.pop();
  if (!back) { setStatus('nothing to undo'); return; }
  applyUpdates(await window.shelf.update(Object.keys(back), { back }));
  map.sig = null; refilter(); retime();
  setStatus('undone');
}

function applyUpdates(recs) {
  for (const r of recs || []) {
    const cur = state.byId.get(r.id);
    if (cur) { Object.assign(cur, r); for (const k of YOURS) if (!(k in r)) delete cur[k]; prep(cur); }
  }
  render();
}

async function removeSelected() {
  const ids = [...state.sel];
  if (!ids.length) return;
  dropLocal(await window.shelf.remove(ids));
}
function dropLocal(res) {
  if (!res) return;
  if (res.why) { setStatus(res.why); return; }
  const gone = new Set(res.removed);
  if (state.playingId && gone.has(state.playingId)) stop();
  state.all = state.all.filter((r) => !gone.has(r.id));
  for (const id of gone) { state.byId.delete(id); state.sel.delete(id); }
  refilter();
  setStatus(`removed ${n(gone.size)} · deleted ${n(res.deleted)} wav cop${res.deleted === 1 ? 'y' : 'ies'}`);
}

function openTagger() {
  if (!state.sel.size) return;
  const inp = $('#taginput');
  inp.value = '';
  inp.placeholder = `add tags to ${state.sel.size} — comma between`;
  $('#tagger').hidden = false; inp.focus();
}
$('#taginput').addEventListener('keydown', async (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { $('#tagger').hidden = true; return; }
  if (e.key !== 'Enter') return;
  const tags = e.target.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  $('#tagger').hidden = true;
  if (tags.length) await edit([...state.sel], { addTags: tags });
});
$('#tagger').addEventListener('mousedown', (e) => { if (e.target.id === 'tagger') $('#tagger').hidden = true; });
list.addEventListener('mousedown', async (e) => {
  if (!e.altKey || !e.target.classList.contains('chip')) return;
  e.stopImmediatePropagation();
  const i = rowIndex(e);
  await edit([state.view[i].id], { removeTag: e.target.textContent });
}, true);

// ---------- what's shown: type, key and bpm, each with its own little menu ----------
const LOOP_SOUNDS = ['perc', 'bass', 'keys', 'vocal', 'fx']; // drum loops hardly ever say more than "drums"
const kindNow = () => { const f = state.filt; return f.drums ? 'drums' : f.loop === f.oneshot ? 'all' : f.loop ? 'loop' : 'oneshot'; };
$('#kindSeg').addEventListener('click', (e) => {
  const v = e.target.dataset.v, f = state.filt;
  if (!v) return;
  f.drums = v === 'drums'; f.loop = v !== 'oneshot'; f.oneshot = v === 'all' || v === 'oneshot' || v === 'drums';
  // what doesn't go with it is let go of: no melodies in drums, no keys on them
  if (f.drums) { for (const s of f.sounds) if (!DRUMS.has(s)) f.sounds.delete(s); f.keys.clear(); f.named = false; showControls(); }
  refilter();
});
$('#drumSeg').addEventListener('click', (e) => {
  const v = e.target.dataset.v;
  if (!v) return;
  state.filt.loop = v !== 'oneshot'; state.filt.oneshot = v !== 'loop';
  refilter();
});
// each button says what's picked in it
function filterTint() {
  const f = state.filt, kind = kindNow(), part = f.loop === f.oneshot ? 'all' : f.loop ? 'loop' : 'oneshot';
  document.querySelectorAll('#kindSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === kind));
  document.querySelectorAll('#drumSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === part));
  $('#drumSeg').hidden = !f.drums;
  document.querySelectorAll('#soundGrid button').forEach((b) => { b.hidden = f.drums ? !DRUMS.has(b.dataset.s) : kind === 'loop' && !LOOP_SOUNDS.includes(b.dataset.s) && !f.sounds.has(b.dataset.s); });
  $('#fFav').classList.toggle('on', f.fav);
  const put = (id, name, says) => { $(id).classList.toggle('on', !!says); $(id).textContent = says || name; };
  put('#typeBtn', 'type', [f.fav ? '★' : '', f.sounds.size ? [...f.sounds].join(' ') : f.drums ? 'drums' : '', part === 'loop' ? 'loops' : part === 'oneshot' ? (f.drums ? 'hits' : 'one-shots') : ''].filter(Boolean).join(' '));
  put('#keyBtn', 'key', [[...f.keys].map((k) => keyLabel(...k.split('|'))).join(' ') + (f.keys.size && f.near ? ' +' : ''), f.named ? 'in name' : ''].filter(Boolean).join(' '));
  put('#bpmBtn', 'bpm', f.bpmMin != null && f.bpmMax != null ? (f.bpmMin === f.bpmMax ? String(f.bpmMin) : f.bpmMin + '–' + f.bpmMax) : f.bpmMin != null ? f.bpmMin + '+' : f.bpmMax != null ? '–' + f.bpmMax : '');
  $('#keyBtn').hidden = f.drums;
  document.querySelectorAll('#bpmSteps button').forEach((b) => b.classList.toggle('on', +b.dataset.a === f.bpmMin && +b.dataset.b === f.bpmMax));
}
for (const [btn, pop] of [['#typeBtn', '#typePop'], ['#keyBtn', '#keyPop'], ['#bpmBtn', '#bpmPop']]) $(btn).addEventListener('click', (e) => { e.stopPropagation(); togglePop($(pop), $(btn)); });
for (const [a, b] of [[60, 80], [80, 100], [100, 120], [120, 130], [130, 150], [150, 180]]) {
  const el = document.createElement('button');
  el.textContent = a + '–' + b; el.dataset.a = a; el.dataset.b = b;
  el.addEventListener('click', () => { const f = state.filt, on = f.bpmMin === a && f.bpmMax === b; f.bpmMin = on ? null : a; f.bpmMax = on ? null : b; showControls(); refilter(); });
  $('#bpmSteps').append(el);
}
$('#fNear').addEventListener('change', (e) => { state.filt.near = e.target.checked; refilter(); });
function readBpm(el) { const v = parseFloat(el.value); return v > 0 ? v : null; }
let bTimer;
for (const id of ['#bpmMin', '#bpmMax']) {
  $(id).addEventListener('input', () => {
    clearTimeout(bTimer);
    bTimer = setTimeout(() => { state.filt.bpmMin = readBpm($('#bpmMin')); state.filt.bpmMax = readBpm($('#bpmMax')); refilter(); }, 150);
  });
}

// key picker: 12 major on top, 12 minor below, pick as many as you want
const grid = $('#keyGrid');
for (const scale of ['major', 'minor']) {
  for (const root of Keys.PITCHES) {
    const b = document.createElement('button');
    b.textContent = keyLabel(root, scale);
    b.dataset.k = keyId(root, scale);
    b.addEventListener('click', () => {
      const k = b.dataset.k;
      state.filt.keys.has(k) ? state.filt.keys.delete(k) : state.filt.keys.add(k);
      syncKeys(); refilter();
    });
    grid.appendChild(b);
  }
}
function syncKeys() {
  grid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', state.filt.keys.has(b.dataset.k)));
}

// sound picker: kick, snare, hat... as many as you want
const sgrid = $('#soundGrid');
for (const snd of SOUND_NAMES) {
  const b = document.createElement('button');
  b.textContent = snd;
  b.dataset.s = snd; b.style.setProperty('--c', COLORS[snd]);
  b.addEventListener('click', () => toggleSound(snd));
  sgrid.appendChild(b);
}
function toggleSound(snd) {
  const f = state.filt.sounds;
  f.has(snd) ? f.delete(snd) : f.add(snd);
  syncSounds(); refilter();
}
function syncSounds() {
  const f = state.filt.sounds;
  sgrid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', f.has(b.dataset.s)));
}

function togglePop(pop, btn) {
  const open = pop.hidden;
  document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  if (!open) return;
  pop.hidden = false;
  placePop(pop, btn);
  pop._btn = btn;
}
// next to its button, on whichever side has room, always inside the window
function placePop(pop, btn) {
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  const below = r.bottom + 8 + h <= window.innerHeight - 8;
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  pop.style.top = Math.max(8, below ? r.bottom + 8 : r.top - 8 - h) + 'px';
}
window.addEventListener('resize', () => document.querySelectorAll('.pop:not(.modal)').forEach((p) => { if (!p.hidden && p._btn) placePop(p, p._btn); }));
// everything that isn't finding or playing sounds sits in one panel behind the cog
function openSettings(on = true) {
  document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  if (on) { renderFolders(); renderOut(); renderSetups(); renderCopies(); }
  $('#settings').hidden = !on;
  $('#cog').classList.toggle('on', on);
}
$('#cog').addEventListener('click', () => openSettings($('#settings').hidden));
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.pop') && !e.target.closest('.pick, #kKey, #convBtn')) document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  if (!e.target.closest('#settings, #cog, .pop') && !$('#settings').hidden) openSettings(false);
});

$('#clearFilters').addEventListener('click', () => {
  loadSetup(null);
});

// ---------- preview settings ----------
function savePrefs() { window.shelf.setPrefs(state.prefs); }
$('#autoplay').addEventListener('change', (e) => { state.prefs.autoplay = e.target.checked; savePrefs(); });
function lockChanged() { savePrefs(); render(); retime(); knobs(); if (state.mode === 'map' && map.anchor) relist(); }
// the key lock's picker: a key turns it on, off turns it off
const lockGrid = $('#lockGrid');
for (const scale of ['major', 'minor']) {
  for (const root of Keys.PITCHES) {
    const b = document.createElement('button');
    b.textContent = keyLabel(root, scale);
    b.addEventListener('click', () => { Object.assign(state.prefs, { lockRoot: root, lockScale: scale, lockKey: true }); $('#lockKeyPop').hidden = true; lockChanged(); });
    lockGrid.appendChild(b);
  }
}
$('#lockOff').addEventListener('click', () => { state.prefs.lockKey = false; $('#lockKeyPop').hidden = true; lockChanged(); });
$('#kKey').addEventListener('click', () => {
  const p = state.prefs;
  lockGrid.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', p.lockKey && Keys.PITCHES[i % 12] === p.lockRoot && (i < 12 ? 'major' : 'minor') === p.lockScale));
  togglePop($('#lockKeyPop'), $('#kKey'));
});

// a number you drag up and down. px = how far per step. click and double-click do their own thing
function dragNumber(el, { get, set, px, click, dbl }) {
  let from = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.tagName === 'INPUT') return;
    el.setPointerCapture(e.pointerId);
    from = { y: e.clientY, v: get(), moved: false, at: null };
  });
  el.addEventListener('pointermove', (e) => {
    if (!from) return;
    const dy = from.y - e.clientY;
    if (!from.moved && Math.abs(dy) < 4) return;
    from.moved = true;
    const v = from.v + Math.round(dy / px);
    if (v !== from.at) { from.at = v; set(v); }
  });
  const end = () => { if (!from) return; const f = from; from = null; if (f.moved) lockChanged(); else if (click) click(); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  if (dbl) el.addEventListener('dblclick', dbl);
}
const clampBpm = (v) => Math.max(20, Math.min(400, v));
const turned = () => { knobs(); render(); retime(); };
dragNumber($('#kBpm'), {
  px: 3,
  get: () => { const r = current(), p = state.prefs; return Math.round(!p.sync && r && r.bpm ? r.bpm : p.syncBpm); },
  set: (v) => { Object.assign(state.prefs, { syncBpm: clampBpm(v), sync: true }); turned(); },
  click: () => { state.prefs.sync = !state.prefs.sync; lockChanged(); },
  dbl: () => {
    const el = $('#kBpm'), i = document.createElement('input');
    i.value = fmtBpm(state.prefs.syncBpm);
    el.append(i); i.focus(); i.select();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true; i.remove();
      const v = parseFloat(i.value);
      if (ok && v >= 20 && v <= 400) { Object.assign(state.prefs, { syncBpm: v, sync: true }); lockChanged(); }
    };
    i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    i.addEventListener('blur', () => finish(true));
  },
});
dragNumber($('#kPitch'), {
  px: 9,
  get: () => state.prefs.transpose || 0,
  set: (v) => { state.prefs.transpose = Math.max(-12, Math.min(12, v)); turned(); },
  dbl: () => { state.prefs.transpose = 0; lockChanged(); },
});
// bpm or key lock changed: the playing loop follows without restarting
function retime() {
  retuneJam();
  const r = state.playingId && state.byId.get(state.playingId);
  queueProcessed();
  if (r) nowText(r); // may still be loading; startDeck picks up the new settings then
  if (!live || live.rec !== r) return;
  const rate = rateFor(r);
  const semis = semisFor(r);
  if (rate === live.rate && semis === live.semis) return;
  const w = wantProcessed(r);
  const made = w && procCache.get(w.key);
  if (!live.deck.node && w && !(made && made.buf)) { processed(r, w).then((got) => { if (got) retime(); }, () => {}); return; }
  if (live.src || !w || (made && made.buf)) { startDeck(r, live.buf, true); return; } // plain or rendered <-> live stretcher
  const t = ctx.currentTime + lead;
  live.input0 = posAt(live, t);
  live.t0 = t;
  live.rate = rate;
  live.semis = semis;
  live.deck.node.schedule({ rate, semitones: semis, output: t });
}

// ---------- player strip: waveform with playhead, click to play from there, volume ----------
const wave = $('#wave');
const wg = wave.getContext('2d');
let waveRaf = 0;
// per column: the loudest sample, the average level, and how bright it's drawn (lows darker, highs lighter)
function peaksOf(buf, cols) {
  const ch = [];
  for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
  const len = ch[0].length;
  const pk = new Float32Array(cols), rms = new Float32Array(cols), col = new Array(cols);
  const aL = 1 - Math.exp((-2 * Math.PI * 180) / buf.sampleRate), aM = 1 - Math.exp((-2 * Math.PI * 2500) / buf.sampleRate);
  const most = Math.max(64, Math.floor(3e6 / cols)); // long songs: the colour reads part of each column
  let lo = 0, mi = 0;
  for (let i = 0; i < cols; i++) {
    const a = Math.floor((i * len) / cols), e = Math.floor(((i + 1) * len) / cols);
    let m = 0, sum = 0, eL = 0, eM = 0, eH = 0;
    for (let j = a; j < e; j++) for (const d of ch) { const v = Math.abs(d[j]); if (v > m) m = v; }
    const stop = Math.min(e, a + most);
    for (let j = a; j < stop; j++) {
      let x = 0;
      for (const d of ch) x += d[j];
      x /= ch.length;
      lo += aL * (x - lo); mi += aM * (x - mi);
      const M = mi - lo, H = x - mi;
      sum += x * x; eL += lo * lo; eM += M * M; eH += H * H;
    }
    // highs carry less energy than lows at the same loudness, so they count for more
    const l = Math.sqrt(eL), d = Math.sqrt(eM) * 1.5, h = Math.sqrt(eH) * 3.2, t = Math.max(l, d, h) || 1;
    col[i] = Math.min(1, 0.5 + 0.2 * (d / t) ** 2 + 0.35 * (h / t) ** 2);
    pk[i] = m; rms[i] = Math.sqrt(sum / Math.max(1, stop - a));
  }
  return { pk, rms, col, length: cols, img: null, hot: null };
}
// drawn once per sound and size (navy, and teal for what's played), then just copied every frame
function waveImage(p, W, H, dpr, hot) {
  const have = hot ? p.hot : p.img;
  if (have && have.height === H) return have;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), mid = H / 2;
  let top = 0;
  for (const v of p.pk) top = Math.max(top, v);
  const k = (mid - 2 * dpr) / (top || 1);
  g.fillStyle = hot ? shine(g, W) : '#8db9d2';
  for (let x = 0; x < W; x++) {
    const a = Math.max(0.5 * dpr, p.pk[x] * k), b = Math.min(a, p.rms[x] * k * 1.25);
    g.globalAlpha = p.col[x] * 0.5; g.fillRect(x, mid - a, 1, a * 2);
    g.globalAlpha = p.col[x]; g.fillRect(x, mid - b, 1, b * 2);
  }
  if (hot) p.hot = c; else p.img = c;
  return c;
}
// the player's waveform: sharp at the screen's own pixels, bar ticks when the bpm is known, and a hover line with the time under the pointer
let waveHover = -1;
function drawWave() {
  const dpr = window.devicePixelRatio || 1;
  const cw = wave.clientWidth, ch = wave.clientHeight;
  if (!cw) return;
  const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
  if (wave.width !== W || wave.height !== H) { wave.width = W; wave.height = H; }
  wg.setTransform(1, 0, 0, 1, 0, 0);
  wg.clearRect(0, 0, W, H);
  const mid = H / 2;
  wg.fillStyle = 'rgba(222, 242, 242, .2)';
  wg.fillRect(0, Math.round(mid), W, Math.max(1, Math.round(dpr)));
  if (!last) return;
  if (!last.peaks || last.peaks.length !== W) last.peaks = peaksOf(last.buf, W);
  const dur = last.buf.duration;
  // beats and bars, where the tempo is known (as it plays, so stretched loops line up too)
  const bpm = last.rec.bpm;
  if (bpm && dur > 0.5) {
    const beat = 60 / bpm, n = Math.floor(dur / beat + 1e-6);
    if (W / n > 5 * dpr) for (let i = 1; i <= n; i++) {
      const x = Math.round((i * beat * W) / dur);
      if (i % 4) continue;
      wg.fillStyle = 'rgba(222, 242, 242, .14)';
      wg.fillRect(x, 0, Math.max(1, Math.round(dpr)), H);
    }
  }
  const playing = live && live.rec === last.rec;
  const at = playing ? posAt(live, Math.max(ctx.currentTime, live.t0)) / live.dur : -1;
  const cut = at * W;
  const c0 = playing ? Math.max(0, Math.min(W, Math.floor(cut))) : 0;
  if (c0 < W) wg.drawImage(waveImage(last.peaks, W, H, dpr), c0, 0, W - c0, H, c0, 0, W - c0, H);
  if (c0 > 0) wg.drawImage(waveImage(last.peaks, W, H, dpr, true), 0, 0, c0, H, 0, 0, c0, H);
  if (playing) { wg.fillStyle = '#e4f4f3'; wg.fillRect(Math.round(cut), 0, Math.max(1, Math.round(dpr)), H); }
  if (waveHover >= 0) {
    const x = Math.round(waveHover * dpr);
    wg.fillStyle = 'rgba(222, 242, 242, .45)';
    wg.fillRect(x, 0, Math.max(1, Math.round(dpr)), H);
    const t = (waveHover / cw) * dur;
    const label = t >= 60 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : t.toFixed(2) + ' s';
    wg.font = `600 ${Math.round(11 * dpr)}px Archivo, sans-serif`;
    const tw = wg.measureText(label).width + 8 * dpr;
    const lx = x + tw + 6 * dpr > W ? x - tw - 3 * dpr : x + 3 * dpr;
    wg.fillStyle = 'rgba(10, 38, 66, .94)'; wg.fillRect(lx, 2 * dpr, tw, 15 * dpr);
    wg.fillStyle = '#e4f4f3'; wg.fillText(label, lx + 4 * dpr, 13.5 * dpr);
  }
}
function waveLoop() {
  cancelAnimationFrame(waveRaf);
  const tick = () => {
    drawWave();
    if (live) waveRaf = requestAnimationFrame(tick);
  };
  tick();
}
new ResizeObserver(() => { requestAnimationFrame(drawWave); setTimeout(drawWave, 160); }).observe(wave); // twice: the first can land before the new size is on screen
wave.addEventListener('mousemove', (e) => { waveHover = e.offsetX; if (!live) drawWave(); });
wave.addEventListener('mouseleave', () => { waveHover = -1; if (!live) drawWave(); });
wave.addEventListener('mousedown', (e) => {
  if (!last) return;
  const at = (e.offsetX / wave.clientWidth) * last.buf.duration;
  // same sound playing: carry on from there. otherwise play the last sound from there
  if (live && live.rec === last.rec) startDeck(last.rec, last.buf, false, at);
  else play(last.rec, { toggle: false, at });
});
$('#pp').addEventListener('click', () => { if (state.playingId) stop(); else if (jam) stopJam(); else if (state.mode === 'stars' && sky.a) starPlay(last && sky.stars.some((s) => s.r === last.rec) ? last.rec : sky.a); else play(last ? last.rec : state.view[state.cursor]); });
$('#vol').addEventListener('input', (e) => {
  state.prefs.volume = +e.target.value;
  if (master) master.gain.setTargetAtTime(state.prefs.volume ** 2, ctx.currentTime, 0.02);
  savePrefs();
});
window.addEventListener('resize', () => { if (last) { last.peaks = null; drawWave(); } });

// nothing on the shelf, or a scan whose first stars aren't on the map yet: the radar
function renderEmpty() {
  const waiting = state.scanning && (!state.all.length || (state.mode === 'map' && !map.cloud.length));
  $('#empty').hidden = !waiting && state.all.length > 0;
  $('#emptyBtn').hidden = waiting;
}

// ---------- folders popover ----------
const TRASH = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const folderName = (root) => root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root;
const FOLDER = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.2h8.5A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>';
// every folder in the panel is the same row: [tick] folder icon, name with the full path under it, then what's on
// the right. double-click opens it
function folderText(el, dir) {
  el.querySelector('.rname').textContent = folderName(dir);
  el.querySelector('.rinfo').textContent = '‎' + dir + '‎';
  el.querySelector('.rinfo').title = dir;
}
function renderFolders() {
  const s = state.settings;
  const match = rootMatcher();
  const counts = new Map();
  for (const r of state.all) { const root = match(r._pl); if (root) (counts.get(root) || counts.set(root, new Set()).get(root)).add(r.qhash || r.id); }
  const rows = s.roots.map((root) => {
    const off = s.hidden.includes(root);
    const d = document.createElement('div');
    d.className = 'rootrow' + (off ? ' off' : '');
    d.title = 'double-click to open it';
    d.innerHTML = '<input type="checkbox" title="ticked = scanned and shown"><span class="ficon">' + FOLDER + '</span><div><div class="rname"></div><div class="rinfo"></div></div><span class="rcount"></span><button class="ghost" title="remove this folder and its samples from the shelf">' + TRASH + '</button>';
    const [box, , , count, del] = d.children;
    box.checked = !off;
    folderText(d, root);
    d.addEventListener('dblclick', (e) => { if (!e.target.closest('input, button')) window.shelf.openFolder(root); });
    const c = counts.has(root) ? counts.get(root).size : 0;
    count.textContent = state.scanRoot === root ? 'scanning…' : n(c);
    box.addEventListener('change', () => setHidden(box.checked ? s.hidden.filter((x) => x !== root) : [...s.hidden, root]));
    del.addEventListener('click', async (e) => {
      e.preventDefault();
      const res = await window.shelf.removeRoot(root);
      if (!res) return;
      applySettings(res.settings);
      if (res.res.removed.length) dropLocal(res.res); else refilter();
      renderFolders();
    });
    return d;
  });
  $('#rootList').replaceChildren(...rows);
  $('#prune').disabled = !s.roots.length;
}
async function setHidden(list) {
  setShowAll(false);
  applySettings(await window.shelf.setHidden(list));
  refilter();
  renderFolders();
}
function setShowAll(on) {
  state.prefs.showAll = on;
  $('#showAll').checked = on;
  savePrefs();
}
$('#showAll').addEventListener('change', (e) => { setShowAll(e.target.checked); refilter(); });
function applySettings(s) { if (s) state.settings = { ...state.settings, ...s }; }
$('#addRoot').addEventListener('click', async () => { applySettings(await window.shelf.addRoot()); refilter(); renderFolders(); });

// a folder with a change… button, clicking its name opens it
function whereRow(el, label, open, change) {
  el.innerHTML = '<span class="ficon">' + FOLDER + '</span><div title="open it"><div class="rname"></div><div class="rinfo"></div></div><button class="pill">change…</button>';
  el.querySelector('div').addEventListener('click', open);
  el.querySelector('button').addEventListener('click', async (e) => { e.stopPropagation(); await change(); renderOut(); });
  el._label = label;
}
whereRow($('#loopWhere'), 'stretched loops go here', () => window.shelf.openLib(), async () => { const d = await window.shelf.pickLib(); if (d) state.settings.libDir = d; });
whereRow($('#convWhere'), 'converted files go here', () => window.shelf.convOpen(), async () => { state.settings.convDir = await window.shelf.convDest(); convCheck(); });
function renderOut() {
  const s = state.settings, o = s.out || {};
  for (const [el, dir] of [[$('#loopWhere'), s.libDir], [$('#convWhere'), s.convDir]]) { folderText(el, dir || ''); el.querySelector('.rname').textContent = el._label; }
  document.querySelectorAll('#outFormat button').forEach((b) => b.classList.toggle('on', b.dataset.v === o.format));
  document.querySelectorAll('#outDepth button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(o.depth)));
}
// wav copies from before (0.1 made one of everything): one button to get the room back
async function renderCopies() {
  const b = $('#copiesDrop'), c = await window.shelf.copies();
  b.hidden = !c.count;
  b.textContent = `delete ${n(c.count)} duplicates · ${size(c.bytes)}`;
}
$('#copiesDrop').addEventListener('click', async () => {
  const b = $('#copiesDrop');
  b.disabled = true;
  const res = await window.shelf.copiesDrop();
  b.disabled = false;
  if (!res) return;
  if (res.why) { setStatus(res.why); return; }
  for (const id of res.ids) { const r = state.byId.get(id); if (r) r.wav = r.path; }
  setStatus(`${size(res.bytes)} freed` + (res.left ? ` · ${n(res.left)} in use, still there` : ''));
  renderCopies();
});

// ---------- convert: files or folders you pick or drop, written as wav or aiff into one folder ----------
const conv = { paths: [], check: null, busy: null, ask: 0 }; // busy = 'check' | 'convert'
function openConv() {
  openSettings(false);
  document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  renderOut(); renderConv();
  togglePop($('#convPop'), $('#convBtn'));
}
function convAdd(paths) {
  if (!paths.length || conv.busy === 'convert') return;
  conv.paths = [...new Set([...conv.paths, ...paths])];
  convCheck();
}
async function convCheck() {
  if (!conv.paths.length || conv.busy === 'convert') { renderConv(); return; }
  const mine = ++conv.ask;
  conv.busy = 'check'; conv.check = null; conv.said = '';
  renderConv();
  const c = await window.shelf.convRun('convert-check', conv.paths);
  if (mine !== conv.ask) return;
  conv.busy = null;
  if (c && c.type === 'checked') conv.check = c; else if (c && c.type === 'fatal') conv.said = "couldn't read those";
  renderConv();
}
function renderConv() {
  const c = conv.check, [big, small] = $('#convDrop').children, run = conv.busy === 'convert';
  const names = conv.paths.length === 1 ? folderName(conv.paths[0]) : `${n(conv.paths.length)} picked`;
  const full = c && c.free != null && c.bytes > c.free - 1e9;
  big.textContent = run ? 'converting…' : conv.paths.length ? names : 'drop files or folders here';
  small.textContent = conv.busy === 'check' ? 'checking…' : conv.said || (c ? (c.count ? `${n(c.count)} file${c.count === 1 ? '' : 's'} · about ${size(c.bytes)}` + (full ? ' · not enough room' : '') : 'nothing to convert') + (c.same ? ` · ${n(c.same)} already ${state.settings.out.format}` : '') : '');
  $('#convClear').hidden = !conv.paths.length || run;
  for (const s of ['#convFiles', '#convFolder']) $(s).disabled = run;
  $('#convPop').classList.toggle('run', run);
  $('#convGo').textContent = run ? 'stop' : 'convert';
  $('#convGo').disabled = !run && !(c && c.count && !full);
  if (!run) $('#convBtn').textContent = 'convert';
}
$('#convBtn').addEventListener('click', (e) => { e.stopPropagation(); if ($('#convPop').hidden) openConv(); else $('#convPop').hidden = true; });
$('#convFiles').addEventListener('click', async () => convAdd(await window.shelf.convPick(false)));
$('#convFolder').addEventListener('click', async () => convAdd(await window.shelf.convPick(true)));
$('#convClear').addEventListener('click', () => { conv.ask++; window.shelf.convStop(); Object.assign(conv, { paths: [], check: null, busy: null, said: '' }); renderConv(); });
$('#convGo').addEventListener('click', async () => {
  if (conv.busy === 'convert') { window.shelf.convStop(); return; }
  conv.busy = 'convert'; conv.said = '';
  renderConv();
  const r = await window.shelf.convRun('convert', conv.paths);
  conv.busy = null; conv.check = null;
  const s = r && r.stats;
  conv.said = !r || r.type === 'fatal' ? 'that broke, try again' : r.type === 'stopped' ? 'stopped' : (s.full ? 'stopped, the drive is almost full · ' : '') + `${n(s.made)} converted` + (s.had ? ` · ${n(s.had)} were there already` : '') + (s.failed ? ` · ${n(s.failed)} couldn't be read` : '');
  const said = conv.said;
  if (r && r.type === 'done' && !s.full) conv.paths = [];
  renderConv();
  setStatus(said);
  // stopped early: count what's left, so convert can be pressed again
  if (conv.paths.length) { await convCheck(); if (conv.paths.length && !conv.busy && !conv.said) { conv.said = said; renderConv(); } }
});
window.shelf.on('conv:progress', (m) => {
  if (conv.busy !== 'convert') return;
  $('#convBtn').textContent = Math.floor((100 * m.done) / Math.max(1, m.total)) + '%';
  $('#convDrop').children[1].textContent = `${n(m.done)} / ${n(m.total)}`;
});
async function setOut(change) { applySettings({ out: await window.shelf.setOut({ ...state.settings.out, ...change }) }); renderOut(); convCheck(); }
$('#outFormat').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && conv.busy !== 'convert') setOut({ format: b.dataset.v }); });
$('#outDepth').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && conv.busy !== 'convert') setOut({ depth: b.dataset.v === 'source' ? 'source' : +b.dataset.v }); });
$('#prune').addEventListener('click', async () => dropLocal(await window.shelf.prune()));
$('#clearAll').addEventListener('click', async () => dropLocal(await window.shelf.clear()));

// ---------- setups: folders, filters, search and the locks, saved under a name. each gets its own map ----------
// which samples a setup's folders hold (ticked scan folders, then the folders picked in the tree)
function setupIds(st) {
  const match = rootMatcher();
  const off = new Set(st.hidden);
  const dirs = st.dirs || [];
  return state.all.filter((r) => !off.has(match(r._pl)) && (!dirs.length || dirs.some((d) => r._pl.startsWith(d)))).map((r) => r.id);
}
const activeSetup = () => (state.prefs.setup && state.setups[state.prefs.setup]) || null;
function snapshot(name) {
  const f = state.filt, p = state.prefs;
  const st = {
    name,
    hidden: state.prefs.showAll ? [] : [...state.settings.hidden],
    dirs: [...f.dirs],
    filt: { loop: f.loop, oneshot: f.oneshot, drums: f.drums, near: f.near, fav: f.fav, named: f.named, keys: [...f.keys], sounds: [...f.sounds], bpmMin: f.bpmMin, bpmMax: f.bpmMax },
    q: $('#q').value,
    lock: { sync: p.sync, syncBpm: p.syncBpm, lockKey: p.lockKey, lockRoot: p.lockRoot, lockScale: p.lockScale, transpose: p.transpose || 0 },
  };
  // its own map only when its folders leave something out
  st.layout = st.dirs.length > 0 || st.hidden.length > 0;
  return st;
}
// filters, search box and lock controls show what's in state
function showControls() {
  const f = state.filt;
  $('#fNamed').checked = f.named; $('#fNear').checked = f.near;
  $('#bpmMin').value = f.bpmMin ?? ''; $('#bpmMax').value = f.bpmMax ?? '';
  syncKeys(); syncSounds();
  knobs();
}
async function loadSetup(st) {
  state.prefs.setup = st ? st.name : null;
  const f = state.filt;
  if (st) {
    Object.assign(f, { drums: false, near: false, ...st.filt, keys: new Set(st.filt.keys), sounds: new Set(st.filt.sounds), dirs: new Set(st.dirs) });
    $('#q').value = st.q || '';
    Object.assign(state.prefs, st.lock);
    setShowAll(false); // a setup's own folders count
    applySettings(await window.shelf.setHidden(st.hidden));
  } else {
    // home: the ticked folders as they are, nothing picked or filtered. the locks stay as they are
    Object.assign(f, { loop: true, oneshot: true, drums: false, near: false, fav: false, named: false, bpmMin: null, bpmMax: null, keys: new Set(), sounds: new Set(), dirs: new Set() });
    $('#q').value = '';
  }
  for (const d of f.dirs) state.treeOpen.add(d);
  map.layout = st && st.layout ? st.pos || {} : null;
  showControls();
  lockChanged();
  list.scrollTop = 0;
  refilter();
  home();
  if (st && st.layout && (await window.shelf.setupLayout(st.name, setupIds(st), false))) { map.progress = 'laying out this setup…'; mapStatus(); }
}
// home: ticked folders, no setup, nothing picked or filtered
$('#homeBtn').addEventListener('click', () => { document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; }); loadSetup(null); });
function renderSetups() {
  const cur = state.prefs.setup || null;
  const row = (st) => {
    const d = document.createElement('div');
    d.className = 'rootrow setuprow' + ((st ? st.name : null) === cur ? ' cur' : '');
    d.innerHTML = '<div><div class="rname"></div></div>' + (st ? '<button class="ghost" title="delete this setup">' + TRASH + '</button>' : '');
    const text = d.firstChild;
    text.firstChild.textContent = st ? st.name : 'home';
    d.addEventListener('click', async (e) => {
      if (e.target.closest('button')) {
        state.setups = await window.shelf.setupDelete(st.name);
        if (cur === st.name) { state.prefs.setup = null; map.layout = null; savePrefs(); refilter(); }
        renderSetups();
        return;
      }
      openSettings(false);
      await loadSetup(st);
      savePrefs();
    });
    return d;
  };
  $('#setupList').replaceChildren(...Object.values(state.setups).sort((a, b) => natural.compare(a.name, b.name)).map(row));
  $('#setupName').value = cur || '';
}
async function saveSetup() {
  const name = $('#setupName').value.trim().slice(0, 60);
  if (!name) { $('#setupName').focus(); return; }
  state.setups = await window.shelf.setupSave(snapshot(name));
  const st = state.setups[name];
  state.prefs.setup = name;
  savePrefs();
  map.layout = st.layout ? st.pos || {} : null;
  renderSetups();
  refilter();
  if (st.layout && (await window.shelf.setupLayout(name, setupIds(st), false))) { map.progress = 'laying out this setup…'; mapStatus(); }
  setStatus(`saved "${name}"`);
}
$('#setupSave').addEventListener('click', saveSetup);
$('#setupName').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') saveSetup(); });

// ---------- keyboard ----------
const MOVES = { ArrowDown: 1, ArrowUp: -1, PageDown: 'page', PageUp: '-page', Home: 'home', End: 'end' };
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  const typing = tag === 'INPUT' && !['checkbox', 'range'].includes(document.activeElement.type);
  if (e.key === 'Escape') {
    // closes what's open first; with nothing open it stops the preview
    const open = [...document.querySelectorAll('.pop')].filter((p) => !p.hidden);
    open.forEach((p) => { p.hidden = true; });
    if (document.activeElement === $('#q') && $('#q').value) { $('#q').value = ''; refilter(); return; }
    if (typing) { document.activeElement.blur(); return; }
    if (!$('#settings').hidden) { openSettings(false); return; }
    if (!open.length) { if (live) stop(); else stopJam(); }
    return;
  }
  // tabbed onto a button or a tick: space and enter press it
  if ((e.key === ' ' || e.key === 'Enter') && document.activeElement.matches('button:focus-visible, input[type=checkbox]:focus-visible, select:focus-visible')) return;
  if (addKey(e) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); return; }
  if (state.mode === 'map' && (!typing || document.activeElement === $('#q')) && mapKey(e)) return;
  const mv = MOVES[e.key];
  const inSearch = document.activeElement === $('#q');
  if (mv && (!typing || (inSearch && typeof mv === 'number')) && state.mode === 'list') {
    e.preventDefault();
    if (!state.view.length) return;
    const page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1);
    const to = { page: state.cursor + page, '-page': state.cursor - page, home: 0, end: state.view.length - 1 }[mv] ?? state.cursor + mv;
    const i = Math.max(0, Math.min(state.view.length - 1, to));
    const wasPlaying = !!state.playingId;
    select(i, e.shiftKey ? e : null);
    scrollTo(i);
    if (state.prefs.autoplay || wasPlaying) play(state.view[i], { toggle: false });
    return;
  }
  if (typing) { if (e.key === 'Enter') document.activeElement.blur(); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); walk(e.key === 'ArrowLeft' ? -1 : 1); return; }
  if (e.key === ' ') { e.preventDefault(); if (state.mode === 'stars' || (jam && !state.playingId)) $('#pp').click(); else play(state.view[state.cursor] || current()); }
  else if (e.key === 'Enter') { e.preventDefault(); play(state.view[state.cursor], { toggle: false, at: 0 }); }
  else if (e.key.toLowerCase() === 'l' && !addKey(e)) { e.preventDefault(); layer(current()); }


  else if (e.key.toLowerCase() === 'f' && !addKey(e)) { e.preventDefault(); favSelected(); }
  // a mac's delete key is backspace
  else if (e.key === 'Delete' || (MAC && e.key === 'Backspace')) { e.preventDefault(); removeSelected(); }
  else if (e.key.toLowerCase() === 'r' && !addKey(e)) { e.preventDefault(); playRandom(); }
  else if (e.key === '/' || (addKey(e) && e.key.toLowerCase() === 'f')) { e.preventDefault(); $('#q').focus(); }
  else if (addKey(e) && e.key.toLowerCase() === 'a') { e.preventDefault(); state.sel = new Set(state.view.map((r) => r.id)); render(); }
});

let qTimer;
$('#q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(() => { refilter(); if (state.cursor < 0) list.scrollTop = 0; else if (state.mode === 'list') scrollTo(state.cursor); }, 120); });
document.querySelectorAll('.head [data-sort]').forEach((el) => el.addEventListener('click', () => {
  const k = el.dataset.sort;
  state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : (k === 'added' ? -1 : 1) };
  refilter();
}));

// ---------- scanning ----------
let statusTimer = 0;
function setStatus(t) {
  const el = $('#status');
  el.textContent = t; el.title = t;
  el.classList.remove('gone');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.classList.add('gone'), 7000);
}
function setScanning(on) {
  state.scanning = on;
  renderEmpty();
  if (state.mode === 'map') mapStatus();
  $('#scan').textContent = on ? 'stop' : 'scan';
  $('#scan').classList.toggle('on', on);
  if (!on) { progDone('scan'); progDone('check'); progDone('model'); }
}

// ---------- the progress line: scanning, then generating the map, with the time left ----------
// stage = what's running ("scan", "map:laying out"...). time left = how fast the last 45 s went
const prog = { stage: null, label: '', frac: null, hist: [], total: null };
function progSet(stage, label, frac) {
  if (prog.stage !== stage) { prog.stage = stage; prog.hist = []; }
  prog.label = label;
  prog.frac = frac == null ? null : Math.max(0, Math.min(1, frac));
  if (prog.frac != null) {
    const now = Date.now();
    prog.hist.push([now, prog.frac]);
    while (prog.hist.length > 2 && now - prog.hist[0][0] > 45000) prog.hist.shift();
  }
  renderProg();
}
// phase = the part before ":" ("map" ends every map stage)
function progDone(phase) { if (prog.stage && prog.stage.split(':')[0] === phase) { prog.stage = null; renderProg(); } }
const dur = (s) => (s < 60 ? 'almost done' : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
function progEta() {
  const h = prog.hist;
  if (prog.frac == null || h.length < 2) return '';
  const [t0, f0] = h[0], [t1, f1] = h[h.length - 1];
  if (t1 - t0 < 5000 || f1 <= f0) return '';
  return dur(((1 - f1) * (t1 - t0)) / (f1 - f0) / 1000);
}
// the first number in the label counts up to its new value instead of jumping
const tick = { stage: null, from: 0, to: 0, t0: 0, raf: 0 };
const NUM_RE = /\d[\d,]*/;
function tickLabel() {
  const m = prog.label.match(NUM_RE);
  if (!m) { $('#progLabel').textContent = prog.label; return; }
  const k = Math.min(1, (performance.now() - tick.t0) / 450), e = 1 - (1 - k) ** 3;
  $('#progLabel').textContent = prog.label.replace(NUM_RE, n(Math.round(tick.from + (tick.to - tick.from) * e)));
  tick.raf = k < 1 ? requestAnimationFrame(tickLabel) : 0;
}
function renderProg() {
  const el = $('#prog');
  el.hidden = !prog.stage;
  if (!prog.stage) return;
  const m = prog.label.match(NUM_RE), v = m ? +m[0].replace(/,/g, '') : 0;
  if (tick.stage !== prog.stage) { tick.stage = prog.stage; tick.from = tick.to = v; }
  else if (v !== tick.to) {
    const k = Math.min(1, (performance.now() - tick.t0) / 450);
    tick.from = tick.from + (tick.to - tick.from) * (1 - (1 - k) ** 3);
    tick.to = v;
  }
  tick.t0 = performance.now();
  cancelAnimationFrame(tick.raf);
  tickLabel();
  $('#progEta').textContent = progEta();
  $('#scanStop').hidden = !/^(scan|check)/.test(prog.stage);
  el.classList.toggle('vague', prog.frac == null);
  $('#progFill').style.width = prog.frac == null ? '' : (prog.frac * 100).toFixed(1) + '%';
}
const MODEL_BYTES = 117528416;
const size = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' gb' : Math.max(1, Math.round(b / 1e6)) + ' mb');
// pressing scan first checks what's new. it only asks when a folder looks like a program's or holds songs, or there's
// no room for the sound model
let checking = false, check = null;
async function toggleScan() {
  if (state.scanning) { await window.shelf.stopScan(); setScanning(false); setStatus('stopped'); return; }
  if (checking) { await window.shelf.stopCheck(); return; }
  checking = true;
  $('#scan').textContent = 'checking…';
  progSet('check', 'checking folders', null);
  const c = await window.shelf.scanCheck();
  checking = false;
  progDone('check');
  $('#scan').textContent = 'scan';
  if (!c.ok) {
    setStatus(c.why || 'stopped');
    if (c.needRoots) { if (state.settings.roots.length) openSettings(); else openStart(); }
    return;
  }
  check = c;
  for (const g of c.groups) g.on = !g.skipped && !g.program && !g.factory && !g.long;
  const tight = c.free != null && c.model > 0 && c.free < c.model + 5e8;
  if (!tight && !c.groups.some((g) => !g.skipped && (g.program || g.factory || g.long))) { startScan(); return; }
  renderCheck();
  openSettings(false);
  $('#scanPop').hidden = false;
}
const checkFresh = () => check.groups.reduce((s, g) => s + (g.on ? g.fresh : 0), 0);
function renderCheck() {
  const c = check;
  const rows = c.groups.sort((a, b) => a.on - b.on || b.fresh - a.fresh).map((g) => {
    const d = document.createElement('label');
    d.className = 'rootrow' + (g.on ? '' : ' off');
    d.innerHTML = '<input type="checkbox"><div><div class="rname"></div><div class="rinfo"></div></div><span class="rcount"></span>';
    const [box, text, count] = d.children;
    box.checked = g.on;
    text.firstChild.textContent = g.path === g.root ? folderName(g.root) + ' (loose files)' : folderName(g.path);
    const why = g.program ? 'has program files' : g.factory ? 'an instrument\'s samples or preset previews?' : g.long ? `long files, songs or mixes? (${Math.round(g.median / 60)} min each)` : g.skipped ? 'skipped before' : '';
    text.lastChild.innerHTML = why ? '<span class="why"></span>' : '';
    if (why) text.lastChild.firstChild.textContent = '‎' + why + '‎'; else text.lastChild.textContent = '‎' + g.path + '‎';
    text.title = g.path;
    count.textContent = `${n(g.fresh)} new`;
    box.addEventListener('change', () => { g.on = box.checked; d.classList.toggle('off', !g.on); checkSummary(); });
    return d;
  });
  $('#scanList').replaceChildren(...rows);
  checkSummary();
}
function checkSummary() {
  const c = check, fresh = checkFresh(), full = c.free != null && c.free < c.model;
  $('#scanSum').textContent = `${n(fresh)} new sound${fresh === 1 ? '' : 's'}`;
  $('#scanFree').textContent = full ? `not enough room for the sound model (${size(c.model)}) on ${c.drive}` : '';
  $('#scanGo').disabled = full;
}
async function startScan(opts) {
  // how many sounds this scan works through, for the bar (new ones + ones measured for the map)
  prog.total = check ? checkFresh() + check.measure : null;
  $('#scan').textContent = 'starting…';
  check = null;
  if (!state.all.length && state.mode !== 'map') { setMode('map'); state.prefs.view = 'map'; savePrefs(); } // watch it fill
  const r = await window.shelf.scan(opts);
  $('#scan').textContent = 'scan';
  if (!r.ok) { setStatus(r.why); return; }
  setScanning(true); setStatus(''); progSet('scan', 'starting', null);
  applySettings(await window.shelf.init());
}
$('#scan').addEventListener('click', () => { openSettings(false); toggleScan(); });
$('#scanStop').addEventListener('click', () => toggleScan());
$('#scanGo').addEventListener('click', () => {
  $('#scanPop').hidden = true;
  startScan({ skip: check.groups.filter((g) => !g.on).map((g) => g.path), unskip: check.groups.filter((g) => g.on && g.skipped).map((g) => g.path) });
});
$('#scanCancel').addEventListener('click', () => { $('#scanPop').hidden = true; });
$('#emptyBtn').addEventListener('click', (e) => { e.stopPropagation(); openStart(); });

function statLine(s) {
  return `${n(s.done)} added` + (s.analysed ? ` · ${n(s.analysed)} measured` : '') + (s.failed ? ` · ${n(s.failed)} couldn't be read` : '');
}
let pending = null;
window.shelf.on('scan:record', (rec) => {
  if (rec.feat) map.zDirty = true;
  state.orderV = (state.orderV || 0) + 1;
  const cur = state.byId.get(rec.id);
  if (cur) {
    const stale = cur.wav !== rec.wav || cur.mtime !== rec.mtime;
    Object.assign(cur, rec);
    if (rec.feat) cur._z = null;
    if (stale) { cur.pk = undefined; cur._pk = null; cur._pkReq = false; }
    prep(cur);
  }
  else if (rec.path) { prep(rec); state.all.push(rec); state.byId.set(rec.id, rec); }
  else return; // a tempo update for a sample this window hasn't loaded yet (it reloaded): init brings it
  if (!pending) pending = setTimeout(function again() { if (editing) { pending = setTimeout(again, 700); return; } pending = null; refilter(); }, 700);
});
window.shelf.on('gone', (ids) => {
  const set = new Set(ids);
  for (const r of state.all) r._gone = set.has(r.id);
  state.orderV = (state.orderV || 0) + 1;
  if (!editing) refilter();
});
window.shelf.on('scan:progress', (m) => {
  if (m.checking) { progSet('check', `checking folders · ${n(m.stats.seen)} files`, null); return; }
  if (m.model != null) { progSet('model', `downloading the sound model · ${size(MODEL_BYTES)}`, m.model / 100); return; }
  if (m.modelError) { progDone('model'); setStatus(`couldn't get the sound model (${m.modelError}). scanning anyway, the map gets its sounds next scan`); return; }
  const s = m.stats, did = s.done + s.failed + s.analysed;
  progSet('scan', prog.total ? `${n(Math.min(did, prog.total))} / ${n(prog.total)}` : `${n(did)} sounds`, prog.total ? did / prog.total : null);
  const root = m.current ? rootMatcher()(m.current.toLowerCase()) : null;
  if (root !== state.scanRoot) { state.scanRoot = root; if (!$('#settings').hidden) renderFolders(); }
});
// the tempo pass (main.js tempoPass): runs by itself after start and after scans
window.shelf.on('tempo:progress', (m) => {
  if (m.paused || m.end) { progDone('tempo'); return; }
  if (prog.stage && prog.stage !== 'tempo') return; // a scan or the map has the bar
  progSet('tempo', `tempo ${n(m.done)} / ${n(m.total)}`, m.total ? m.done / m.total : null);
});
window.shelf.on('scan:done', (m) => {
  setScanning(false);
  state.scanRoot = null;
  if (!$('#settings').hidden) renderFolders();
  refilter();
  if (m.type === 'fatal') { setStatus('scan broke: ' + m.error.split('\n')[0]); return; }
  const cd = Object.entries(m.stats.cantDecode || {}).map(([k, v]) => `${n(v)} .${k}`).join(', ');
  setStatus('done · ' + statLine(m.stats) + (cd ? ` · skipped ${cd} (can't decode)` : ''));
});

// ---------- start: which folders, then scan. shows when there are no folders yet ----------
function openStart() {
  document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  renderStart();
  $('#start').hidden = false;
  startSky();
}
function renderStart() {
  $('#startRoots').replaceChildren(...state.settings.roots.map((root) => {
    const d = document.createElement('div');
    d.className = 'rootrow';
    d.innerHTML = '<span class="ficon">' + FOLDER + '</span><div><div class="rname"></div><div class="rinfo"></div></div><button class="ghost" title="remove">×</button>';
    folderText(d, root);
    d.querySelector('button').addEventListener('click', async () => { const res = await window.shelf.removeRoot(root); if (!res) return; applySettings(res.settings); if (res.res.removed.length) dropLocal(res.res); renderStart(); });
    return d;
  }));
  const any = state.settings.roots.length > 0;
  $('#startAdd').textContent = any ? 'add another…' : 'add folder…';
  $('#startAdd').classList.toggle('primary', !any);
  $('#startGo').classList.toggle('primary', any);
  $('#startGo').disabled = !any;
}
$('#startAdd').addEventListener('click', async () => { applySettings(await window.shelf.addRoot()); renderStart(); });
$('#startClose').addEventListener('click', () => { $('#start').hidden = true; });
$('#startGo').addEventListener('click', async (e) => {
  e.stopPropagation();
  $('#start').hidden = true; refilter();
  if ($('#startSkip').checked) { state.prefs.toured = true; savePrefs(); }
  if (!state.scanning && !checking) await toggleScan();
  // the scan may ask something first: the intro waits for the answer
  while (!$('#scanPop').hidden) await new Promise((ok) => setTimeout(ok, 200));
  if (!state.prefs.toured && $('#start').hidden) tour();
});

// ---------- the intro: three short tips, each next to the thing itself ----------
const TIPS = [
  { at: () => $('#mapWrap'), mid: true, say: PHONE ? 'every star is a sound. drag to turn, pinch to zoom, tap to play' : 'every star is a sound. drag to turn, scroll to zoom, click to play' },
  { at: () => $('#picks'), say: PHONE ? 'pick a type, a key or a bpm' : 'pick a type, a key or a bpm. the dice plays a random one' },
  { at: () => $('#jamBtn'), say: PHONE ? 'the stack button by the bpm layers a loop. jam does it for you' : 'drag loops out to layer them. jam does it for you' },
];
let tip3 = 0;
function tour(i = 0) {
  document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; });
  openSettings(false);
  const box = $('#tour'), it = TIPS[i];
  document.querySelectorAll('.lit').forEach((el) => el.classList.remove('lit'));
  if (!it) { box.hidden = true; state.prefs.toured = true; savePrefs(); return; }
  tip3 = i;
  if (!i) { setMode('map'); state.prefs.view = 'map'; }
  if (PHONE && i === 2) document.body.classList.add('picked'); // its player only shows once something's picked
  box.hidden = false;
  box.querySelector('p').textContent = it.say;
  $('#tourDots').textContent = i + 1 + ' / ' + TIPS.length;
  $('#tourNext').textContent = i === TIPS.length - 1 ? 'done' : 'next';
  const el = it.at(), r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  if (!it.mid) el.classList.add('lit');
  const x = r.left + r.width / 2 - w / 2, y = it.mid ? r.bottom - h - 28 : r.bottom + 14 + h < innerHeight ? r.bottom + 14 : r.top - h - 14;
  box.style.left = Math.max(10, Math.min(innerWidth - w - 10, x)) + 'px'; box.style.top = Math.max(10, y) + 'px';
}
$('#tourNext').addEventListener('click', () => tour(tip3 + 1));
$('#tourSkip').addEventListener('click', () => tour(TIPS.length));
$('#showIntro').addEventListener('click', () => tour());
window.addEventListener('resize', () => { if (!$('#tour').hidden) tour(tip3); });
// folders dropped anywhere on the window get added. with the convert panel open (or on its button) they get converted,
// and so do loose files
let ownDrag = false; // a row dragged out of here isn't a folder coming in
window.addEventListener('dragstart', () => { ownDrag = true; });
window.addEventListener('mousedown', () => { ownDrag = false; letGoOf(); });
// what's being dragged, for the layers box: it shows up while a loop is on its way
let carried = null, outT = 0;
function carry(recs) { const l = recs.filter((r) => r && r._kind === 'loop'); if (!l.length) return; carried = l; document.body.classList.add('carrying'); showJam(); }
function letGoOf() { if (!carried) return; carried = null; document.body.classList.remove('carrying'); $('#jam').classList.remove('over'); showJam(); }
const overLayers = (e) => !!(e.target.closest && e.target.closest('#jam'));
function dropOnLayers() { const l = carried || []; letGoOf(); dragNo++; if ($('#status').textContent.startsWith('rendering')) setStatus(''); for (const r of l.slice(0, 6)) if (!(jam && jam.parts.has(r.id))) layer(r); }
// let go before it left as a file (it was still rendering): the same thing
window.addEventListener('mouseup', (e) => { if (!carried) return; if (overLayers(e)) dropOnLayers(); else letGoOf(); });
window.addEventListener('mousemove', (e) => { if (!carried) return; if (!e.buttons) letGoOf(); else $('#jam').classList.toggle('over', overLayers(e)); });
window.addEventListener('dragover', (e) => { clearTimeout(outT); $('#jam').classList.toggle('over', !!carried && overLayers(e)); });
// out of the window with it: it's going to the daw, so nothing here plays over that
window.addEventListener('dragleave', (e) => { if (ownDrag && !e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)) { clearTimeout(outT); outT = setTimeout(() => { hushJam(true); letGoOf(); }, 150); } });
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  if (carried && overLayers(e)) { dropOnLayers(); return; }
  letGoOf();
  if (ownDrag || !e.dataTransfer.files.length) return;
  const files = [...e.dataTransfer.files], paths = window.shelf.pathsOf(files); // read now: the drop is gone after an await
  const toConv = () => { if ($('#convPop').hidden) openConv(); convAdd(paths); };
  if (!$('#convPop').hidden || e.target.closest?.('#convBtn')) { toConv(); return; }
  const had = state.settings.roots.length;
  applySettings(await window.shelf.addRoots(files));
  if (state.settings.roots.length === had) { if ($('#start').hidden && files.some((f) => /\.[a-z0-9]{2,9}$/i.test(f.name))) toConv(); return; }
  refilter();
  if ($('#start').hidden) { renderFolders(); renderOut(); openSettings(); } else renderStart();
});
// behind it: liquid chrome, slowly moving (webgl, drawn at up to 1100 px wide, and stopped once the start screen closes)
function startSky() {
  const c = $('#startSky'), g = c.getContext('webgl', { alpha: true, premultipliedAlpha: true });
  if (!g) return;
  const p = g.createProgram();
  for (const [type, src] of [[g.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'], [g.FRAGMENT_SHADER, `
precision highp float; uniform vec2 r; uniform float t;
float ball(vec3 p, float i, float s) {
  vec3 c = vec3(sin(t * 0.31 + i * 2.1) * 2.1, cos(t * 0.23 + i * 1.7) * 0.95, sin(t * 0.27 + i) * 0.5);
  return length(p - c) - s;
}
float mixd(float a, float b) { float h = clamp(0.5 + 0.5 * (b - a) / 0.75, 0.0, 1.0); return mix(b, a, h) - 0.75 * h * (1.0 - h); }
float map(vec3 p) {
  float d = ball(p, 0.0, 0.62);
  d = mixd(d, ball(p, 1.0, 0.48)); d = mixd(d, ball(p, 2.0, 0.55)); d = mixd(d, ball(p, 3.0, 0.36)); d = mixd(d, ball(p, 4.4, 0.44));
  return d;
}
// what the chrome mirrors: a white sky, thin dark bands at the horizon, silver below with a little seafoam and violet
vec3 room(vec3 d) {
  float y = d.y + 0.10 * sin(d.x * 2.6 + 0.6) + 0.05 * sin(d.x * 6.0 - d.z * 4.0);
  vec3 c = mix(vec3(0.70, 0.82, 0.92), vec3(1.0), smoothstep(0.08, 0.5, y));
  c = mix(c, vec3(0.55, 0.68, 0.80), smoothstep(0.10, 0.0, abs(y - 0.66)) * 0.7);
  c = mix(c, vec3(0.10, 0.20, 0.29), smoothstep(0.13, 0.02, y));
  c = mix(c, vec3(0.80, 0.90, 0.93), smoothstep(-0.05, -0.16, y));
  c = mix(c, vec3(0.42, 0.88, 0.80), smoothstep(-0.16, -0.34, y) * 0.75);
  c = mix(c, vec3(0.22, 0.36, 0.48), smoothstep(0.09, 0.0, abs(y + 0.50)) * 0.85);
  c = mix(c, vec3(0.90, 0.95, 0.98), smoothstep(-0.55, -0.80, y));
  c = mix(c, vec3(0.72, 0.68, 0.98), smoothstep(0.3, 0.95, abs(d.x)) * 0.35);
  return c;
}
void main() {
  vec2 u = (gl_FragCoord.xy * 2.0 - r) / r.y;
  vec3 o = vec3(0.0, 0.0, 5.0), d = normalize(vec3(u, -2.4));
  // near = how close the ray came, in pixels: a soft edge instead of steps
  float z = 2.2, h = 1.0, near = 1e3, px = 2.0 / (r.y * 2.4), hit = 0.0, zn = z;
  for (int i = 0; i < 64; i++) {
    h = map(o + d * z);
    float q = h / (px * z);
    if (q < near) { near = q; zn = z; }
    if (q < 0.4) { hit = 1.0; break; }
    if (z > 8.0) break;
    z += h * 0.85;
  }
  float a = hit > 0.5 ? 1.0 : 1.0 - smoothstep(0.4, 1.8, near);
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec3 p = o + d * (hit > 0.5 ? z : zn); vec2 e = vec2(0.01, 0.0);
  vec3 n = normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
  vec3 c = room(reflect(d, n));
  c = mix(c, vec3(0.88, 0.96, 1.0), pow(1.0 - max(dot(n, -d), 0.0), 4.0) * 0.55);
  c += 0.8 * pow(max(dot(reflect(d, n), normalize(vec3(-0.5, 0.75, 0.6))), 0.0), 60.0);
  c = min(c, 1.0);
  gl_FragColor = vec4(c * 0.62 * a, a);
}`]]) {
    const s = g.createShader(type);
    g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) { console.error(g.getShaderInfoLog(s)); return; }
    g.attachShader(p, s);
  }
  g.linkProgram(p); g.useProgram(p);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const a = g.getAttribLocation(p, 'a');
  g.enableVertexAttribArray(a); g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let was = 0;
  const frame = (now) => {
    if ($('#start').hidden) return;
    if (!still) requestAnimationFrame(frame);
    if (now - was < 30) return;
    was = now;
    const k = Math.min(1, 1100 / Math.max(1, c.clientWidth)), w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; g.viewport(0, 0, w, h); }
    g.uniform2f(g.getUniformLocation(p, 'r'), w, h); g.uniform1f(g.getUniformLocation(p, 't'), still ? 2 : 2 + now / 1000);
    g.drawArrays(g.TRIANGLES, 0, 3);
  };
  requestAnimationFrame(frame);
}
$('#licenses').addEventListener('click', () => window.shelf.licenses());

// ---------- phone: a share button instead of dragging, settings fill the screen ----------
function shareSelected() { dragOut([...state.sel].map((id) => state.byId.get(id))); }
if (PHONE) {
  const share = document.createElement('button');
  share.id = 'share'; share.title = 'share';
  share.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M8 7.5 12 3.5l4 4M6 11H5v9h14v-9h-1"/></svg>';
  share.addEventListener('click', () => { const r = current(); if (r) dragOut([r]); });
  const knobRow = document.createElement('div');
  knobRow.id = 'knobs';
  knobRow.append($('#layer'), $('#kBpm'), $('#kKey'), $('#kPitch'));
  $('#player').append(knobRow, share);
  $('header').append($('#jamBtn'));
  const x = document.createElement('button');
  x.id = 'settingsX'; x.textContent = '×'; x.addEventListener('click', () => openSettings(false));
  $('#settings').prepend(x);
  $('#pinfo').draggable = false;
  document.addEventListener('click', (e) => { if (!e.target.closest('#tree, #treeBtn') && state.prefs.tree) { state.prefs.tree = false; showTree(false); savePrefs(); } });
}

// ---------- boot ----------
(async () => {
  // map.js loads after this file: wait for it
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
  // on a mac: room for its window buttons, and help / tips say cmd where windows says ctrl
  if (MAC) {
    document.body.classList.add('mac');
    const walk = (el) => { for (const c of el.childNodes) { if (c.nodeType === 3) c.textContent = c.textContent.replace(/\bctrl\b/g, 'cmd'); else walk(c); } };
    walk($('#settings'));
    document.querySelectorAll('[title]').forEach((el) => { el.title = el.title.replace(/\bctrl\b/g, 'cmd'); });
  }
  const init = await window.shelf.init();
  applySettings(init);
  state.prefs = { ...state.prefs, ...(init.prefs || {}), ...(PHONE ? { tree: false, volume: 1 } : {}) };
  $('#autoplay').checked = state.prefs.autoplay;
  // max shift (semitones); before it there was an "only matching key" box: off = any key
  map.maxShift = state.prefs.maxShift ?? (state.prefs.matchKey === false ? 6 : 2);
  if (state.prefs.sideW) setSideW(state.prefs.sideW);
  $('#maxShift').value = String(map.maxShift);
  knobs();
  state.all = init.records;
  for (const r of state.all) { prep(r); state.byId.set(r.id, r); }
  state.setups = init.setups || {};
  const st = activeSetup();
  if (st) { Object.assign(state.filt, { ...st.filt, keys: new Set(st.filt.keys), sounds: new Set(st.filt.sounds), dirs: new Set(st.dirs) }); $('#q').value = st.q || ''; showControls(); map.layout = st.layout ? st.pos || {} : null; for (const d of st.dirs) state.treeOpen.add(d); }
  else state.prefs.setup = null;
  setScanning(init.scanning);
  $('#vol').value = state.prefs.volume;
  $('#even').checked = state.prefs.even;
  $('#showAll').checked = !!state.prefs.showAll;
  showTree(state.prefs.tree !== false);
  if (init.mapping) { map.progress = 'laying out…'; progSet('map:', 'map', null); }
  if (init.scanning) progSet('scan', 'scanning', null);
  syncKeys();
  syncSounds();
  refilter();
  setMode(['list', 'stars'].includes(state.prefs.view) ? state.prefs.view : 'map');
  if (!state.settings.roots.length && !state.all.length) openStart();
  else if (!state.prefs.toured && state.all.length) tour();
})();
