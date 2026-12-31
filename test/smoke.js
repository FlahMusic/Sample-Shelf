// the whole app from an empty shelf, in a window nobody sees: scan made-up sounds, map, clicks, playing, stretching,
// converting, searching. run: electron test/smoke.js [out folder]. SHELF = the app to test (default: this folder),
// MODELS = a folder that already has the sound models (else it downloads them, like a first scan does)
const e = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const { sounds } = require('./sounds');

const APP = process.env.SHELF || path.join(__dirname, '..');
const OUT = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('smoke.js')) || path.join(os.tmpdir(), 'shelf-test'));
// windows holds on to these for a moment after a run, so each run clears the ones before it
for (const d of fs.readdirSync(os.tmpdir())) if (/^shelf-(phone-)?\w{6}$/.test(d)) try { if (Date.now() - fs.statSync(path.join(os.tmpdir(), d)).mtimeMs > 600e3) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch { /* next time */ }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-'));
const P = (...a) => path.join(TMP, ...a);
fs.mkdirSync(OUT, { recursive: true });
for (const d of ['data', 'music', 'pack']) fs.mkdirSync(P(d));
const list = sounds(+process.env.EACH || 10);
for (const s of list) { fs.mkdirSync(P('pack', s.type), { recursive: true }); fs.writeFileSync(P('pack', s.type, s.name), s.wav); }
fs.writeFileSync(P('pack', 'broken.wav'), 'not audio');
// something to convert, kept out of the scan's way (skipped folder)
fs.mkdirSync(P('pack', 'mp3s'));
require('child_process').spawnSync(require('../lib/ffmpeg').FFMPEG, ['-v', 'error', '-i', P('pack', 'kick', 'kick 1.wav'), P('pack', 'mp3s', 'a.flac')], { windowsHide: true });
if (process.env.MODELS) fs.cpSync(process.env.MODELS, P('data', 'models'), { recursive: true });
// it starts on a damaged shelf file: the copy from the last good start has to take over
fs.writeFileSync(P('data', 'shelf.json'), '{"roots":["cut of');
fs.writeFileSync(P('data', 'shelf.json.bak'), JSON.stringify({ libDir: P('music', 'Sample Shelf'), roots: [P('pack')], hidden: [], skip: [P('pack', 'mp3s')], prefs: { autoplay: true, view: 'list', toured: true }, setups: {}, files: {} }));

const real = e.BrowserWindow;
let win = null;
const drags = [];
class Hidden extends real {
  constructor(o) {
    super({ ...o, show: false, skipTaskbar: true, width: +(process.env.SIZE||'1440x880').split('x')[0], height: +(process.env.SIZE||'1440x880').split('x')[1], webPreferences: { ...o.webPreferences, backgroundThrottling: false, offscreen: true } });
    win = this;
    this.webContents.startDrag = (d) => drags.push(d.files);
    this.webContents.on('console-message', (ev) => { if (ev.level === 'error') { errors.push(ev.message); console.log('      page: ' + ev.message.slice(0, 300)); } });
  }
  show() {}
  focus() {}
}
const M = require('module'), load = M._load;
M._load = function (n, ...a) { const m = load.call(this, n, ...a); return n === 'electron' ? new Proxy(m, { get: (t, k) => (k === 'BrowserWindow' ? Hidden : t[k]) }) : m; };
e.app.commandLine.appendSwitch('mute-audio');
e.app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
e.app.setPath('userData', P('data'));
e.app.setPath('music', P('music'));

const errors = [], results = [];
const PART = process.env.PART; // 'stars', 'layers' or 'rest': a third of it, so they can run side by side
// what a layer that never came is waiting for
const STUCK = "jam ? JSON.stringify({ parts: partsOf(jam).map((p) => p.rec.name + ' ' + p.level.toFixed(2)), asks: jam.asks.size, wants: [...jam.wants], tune: jam.tune || null, renders: [...procCache].map(([k, v]) => k.slice(0, 30) + (v.then ? ' waiting' : ' done')), failed: [...procFailed.values()], ctx: ctx.state, says: $('#status').textContent }) : 'no layers: ' + $('#status').textContent";
const on = (p) => !PART || PART === p;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (code) => win.webContents.executeJavaScript(code, true);
const until = async (code, secs) => { for (const t = Date.now(); Date.now() - t < secs * 1000; await sleep(150)) if (await ev(code)) return true; return false; };
const check = (name, ok, more = '') => { results.push({ name, ok: !!ok, more: String(more) }); console.log((ok ? 'ok    ' : 'FAIL  ') + name + (more === '' ? '' : ' · ' + more)); };
const shot = async (n) => { await sleep(250); fs.writeFileSync(path.join(OUT, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
const click = async (x, y) => { const a = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }; win.webContents.sendInputEvent({ type: 'mouseMove', ...a }); await sleep(60); win.webContents.sendInputEvent({ type: 'mouseDown', ...a }); await sleep(30); win.webContents.sendInputEvent({ type: 'mouseUp', ...a }); };
const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()) : []);
const spot = (what) => ev(`(() => { const o = ${what}, q = proj(o.x, o.y, o.z), b = canvas.getBoundingClientRect(); return [q[0] + b.left, q[1] + b.top]; })()`);

const key = async (k, ...mods) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: mods }); await sleep(20); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: mods }); await sleep(250); };

async function run() {
  while (!win) await sleep(50);
  if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
  await until("typeof map !== 'undefined' && !!state.settings.roots.length", 20);
  check('opens', await ev("!!document.querySelector('#mapView')"));
  check('a damaged shelf comes back from its copy', fs.existsSync(P('data', 'shelf.damaged.json')) && (await ev('state.settings.roots.length')) === 1);
  const t0 = Date.now();
  await ev('window.shelf.scan({})');
  const N = list.length;
  const tell = setInterval(() => ev("state.all.length + ' in, ' + state.all.filter((r) => r.mx != null).length + ' placed, scanning ' + state.scanning + ', ' + map.progress + ' ' + $('#progLabel').textContent + ' · ' + $('#status').textContent").then((x) => console.log('      ' + x)).catch(() => {}), 8000);
  await until(`state.all.length >= ${N}`, 90);
  await until(`!state.scanning && !map.progress && state.all.filter((r) => r.mx != null).length >= ${N}`, 200);
  clearInterval(tell);
  check('scan finds every sound', await ev(`state.all.filter((r) => !r.error).length === ${N}`), `${await ev('state.all.length')} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  check('a broken file is only marked', await ev('state.all.filter((r) => r.error).length === 1'));
  check('scan writes no audio', files(P('music')).length === 0, files(P('music')).slice(0, 3).join(', '));
  check('sounds told apart', (await ev("state.all.filter((r) => r._sound).length")) >= N * 0.95);
  const bpms = await ev("state.all.filter((r) => r._kind === 'loop').map((r) => [r.name, r.bpm])");
  check('loop tempos', bpms.length === 2 * (+process.env.EACH || 10) && bpms.every(([n, b]) => Math.abs(b - +n.match(/(\d+)bpm/)[1]) < 0.6), bpms.length);
  await shot('list');
  if (on('rest')) {
  await ev("$('#q').value = 'kick'; refilter()");
  check('search', (await ev('state.view.length')) === (+process.env.EACH || 10));
  await ev("$('#q').value = ''; refilter(); document.activeElement.blur()");
  // the arrows after a search start at its first result, and what the search hides isn't selected any more
  await ev("select(20); state.sel = new Set(state.view.slice(-3).map((r) => r.id)); $('#q').value = 'kick'; refilter()");
  const hid = await ev('state.sel.size');
  await key('Down');
  check('arrows start at the first result', await ev('state.cursor === 0 && state.playingId === state.view[0].id'));
  check('hidden sounds let go of', hid === 0, hid);
  await key('Down'); await key('Left');
  check('back to the last one played', await ev('state.cursor === 0 && state.playingId === state.view[0].id'));
  check('the next one is ready', await until('bufs.has(state.view[1].id)', 3));
  await ev("$('#clearFilters').click()"); await sleep(200);
  check('clear also clears the search', await ev("$('#q').value === '' && $('#clearFilters').hidden && state.view.length > 30"));
  // typing in a cell while the sound ends
  await ev("(() => { const i = state.view.findIndex((r) => r.name === 'keys C.wav'); select(i); scrollTo(i); play(state.view[i], { toggle: false }); editCell(state.view[i], pool.find((e) => +e.dataset.i === i && e.style.display !== 'none').children[4]); document.querySelector('.cell-edit').value = 'D'; })()");
  await sleep(1600);
  check('a cell you type in stays', await ev("!state.playingId && document.activeElement.className === 'cell-edit' && document.activeElement.value === 'D'"));
  await key('Enter');
  check('and keeps what you typed', await until("state.all.find((r) => r.name === 'keys C.wav').key === 'D'", 3));
  await key('Z', process.platform === 'darwin' ? 'meta' : 'control');
  check('undo', await until("state.all.find((r) => r.name === 'keys C.wav').key === 'C'", 3));
  check('no made-up keys on drum loops', await ev("state.all.filter((r) => r.name.startsWith('drum loop')).every((r) => !fmtKeyShown(r) && !keyNow(r))"));
  // a short sound ends while the next one is still loading
  await ev("(async () => { const f = (n) => state.all.find((r) => r.name === n); await play(f('hat 1.wav'), { toggle: false }); const was = load; load = async (r) => { await new Promise((ok) => setTimeout(ok, 900)); return was(r); }; try { await play(f('kick 2.wav'), { toggle: false }); } finally { load = was; } })()");
  check('a slow file still plays when the last sound ends', await ev("!!live && live.rec.name === 'kick 2.wav'"));
  // every sound starts at its beginning, also one arrow key after another with the bpm lock on
  await ev("state.prefs.sync = true; state.prefs.syncBpm = 104; lockChanged(); state.filt.oneshot = false; refilter(); select(0); play(state.view[0], { toggle: false })"); await until('live && live.rec === state.view[0]', 8);
  const starts = [];
  for (let i = 1; i < 5; i++) { await sleep(420 + i * 90); await key('Down'); await until(`live && live.rec === state.view[${i}]`, 8); starts.push(await ev('live.rec === state.view[' + i + '] ? live.input0 : -1')); }
  check('arrow keys start each sound at its beginning', starts.every((x) => x === 0), JSON.stringify(starts));
  await ev("state.prefs.sync = false; lockChanged(); state.filt.oneshot = true; refilter(); stop()");
  // the drums filter: all of them, hits or loops, and nothing with a key
  await ev("$('#typeBtn').click(); document.querySelector('#kindSeg [data-v=drums]').click()");
  const dr = await ev("({ n: state.view.length, ok: state.view.every((r) => r._drum || drum(r)), kinds: [...new Set(state.view.map((r) => r._kind))].length, key: $('#keyBtn').hidden, says: $('#typeBtn').textContent, clear: !$('#clearFilters').hidden })");
  await shot('filter-drums');
  await ev("document.querySelector('#drumSeg [data-v=loop]').click()");
  check('drums, and only their loops', dr.n > 0 && dr.ok && dr.kinds === 2 && dr.key && dr.says === 'drums' && dr.clear && await ev("state.view.length > 0 && state.view.every((r) => r._kind === 'loop' && drum(r))"), JSON.stringify(dr));
  await ev("document.querySelector('#kindSeg [data-v=all]').click(); document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; })");
  check('and back to everything', await ev("$('#typeBtn').textContent === 'type' && !$('#keyBtn').hidden && state.view.some((r) => !drum(r))"));
  await ev("$('#bpmBtn').click(); [...document.querySelectorAll('#bpmSteps button')][2].click()");
  check('a bpm range', await ev("state.view.length > 0 && state.view.every((r) => r.bpm >= 100 && r.bpm <= 120)"));
  await ev("[...document.querySelectorAll('#bpmSteps button')][2].click(); $('#bpmBtn').click()");
  }
  if (on('layers')) {
  // layers: two by hand, one tempo, both on the beat. mute, out, clear
  const L = (n) => `state.all.find((r) => r.name.startsWith('${n}'))`;
  await ev(`layer(${L('synth loop 100')})`); await until('jam && jam.parts.size === 1', 20);
  await ev(`layer(${L('drum loop 110')})`);
  const two = await until("jam && jam.parts.size === 2 && [...jam.parts.values()].every((p) => p.level > 0.03)", 25);
  check('two loops layered', two && await ev("jam.bpm === 100 && [...jam.parts.values()].every((p) => Math.abs(p.buf.duration - (p.beats * 60) / 100) < 0.06) && document.querySelectorAll('#jam .part').length === 2"), await ev(STUCK));
  await shot('layers');
  await ev("document.querySelector('#jam .part').click()");
  check('a click mutes a layer', await until("[...jam.parts.values()].filter((p) => p.mute && p.level < 0.02).length === 1", 8), await ev("[...jam.parts.values()].map((p) => p.mute + ' ' + p.level.toFixed(3)).join(', ')"));
  await ev("state.prefs.sync = true; state.prefs.syncBpm = 120; lockChanged()");
  check('layers follow the bpm lock', await until("jam && jam.bpm === 120 && !jam.tune && [...jam.parts.values()].every((p) => Math.abs(p.buf.duration - (p.beats * 60) / 120) < 0.06)", 30), await ev(STUCK));
  // a render that gets dropped on the way is asked for again, the layer stays
  await ev("window._was = processed; window._drops = 0; processed = (r, w) => (_drops++ < 1 ? Promise.resolve(null) : _was(r, w)); state.prefs.syncBpm = 112; lockChanged(); 0");
  check('a dropped render is asked for again', await until('jam && jam.bpm === 112 && !jam.tune', 30) && await ev('jam.parts.size === 2 && _drops > 1'), await ev(STUCK)); await ev('processed = _was; 0');
  await ev("state.prefs.sync = false; lockChanged()"); await until('jam && !jam.tune', 30);
  await ev("document.querySelector('#jam .out').click()"); await sleep(200);
  check('× takes one out', await ev('jam && jam.parts.size === 1'));
  await ev("document.querySelector('#jam .out').click()"); await sleep(200);
  check('the last one out closes the box', await ev("!jam && $('#jam').hidden"));
  // dropped on the box: it goes in. let go of anywhere else: it doesn't
  await ev(`carry([${L('drum loop 110')}])`);
  check('the box shows up for a loop on its way', await ev("!$('#jam').hidden && getComputedStyle($('#jamDrop')).display !== 'none'")); await shot('layers-drop');
  await ev("$('#jamDrop').dispatchEvent(new MouseEvent('mouseup', { bubbles: true, buttons: 0 }))");
  check('dropping a loop layers it', await until('jam && jam.parts.size === 1', 20));
  await ev(`stopJam(); carry([${L('drum loop 110')}]); document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, buttons: 0 }))`); await sleep(300);
  check('letting go elsewhere does nothing', await ev("!jam && !carried && $('#jam').hidden"));

  check('a one-shot on its way shows no empty box', await ev("(() => { carry([state.all.find((r) => r.name === 'kick 2.wav')]); const ok = !carried && $('#jam').hidden; letGoOf(); return ok; })()"));
  // the loop you're listening to goes in: it plays once, not twice
  await ev(`layer(${L('synth loop 100')})`); await until('jam && jam.parts.size === 1', 20);
  await ev(`play(${L('drum loop 110')}, { toggle: false })`); await until("live && live.rec.name.startsWith('drum loop 110')", 15);
  await ev(`layer(${L('drum loop 110')})`);
  check('layering what you hear stops the preview', await until('jam && jam.parts.size === 2', 25) && await ev('!live && !state.playingId'), await ev(STUCK));
  // a sound dragged out to the daw: quiet, nothing lost, a click brings it back
  await ev("ownDrag = true; window.dispatchEvent(new MouseEvent('dragleave', { clientX: -1, clientY: 50, relatedTarget: null }))"); await sleep(500);
  check('out to the daw: quiet, the layers stay', await ev("jam && jam.parts.size === 2 && jam.bus.gain.value < 0.01 && $('#pp').textContent === '▶' && document.querySelectorAll('#jam .part').length === 2"), await ev(STUCK));
  await ev("ownDrag = false; $('#pp').click()"); await sleep(300);
  check('and ▶ brings them back', await ev("jam && jam.parts.size === 2 && jam.bus.gain.value > 0.95 && $('#pp').textContent === '■'"), await ev(STUCK));
  // the last one out while another is on its way, and that one called off: no empty box
  await ev(`stopJam(); layer(${L('synth loop 100')})`); await until('jam && jam.parts.size === 1', 20);
  check('called off, nothing left: the box goes', await ev(`(() => { joinJam(${L('drum loop 110')}); dropPart(jam, ${L('synth loop 100')}.id); joinJam(${L('drum loop 110')}); return !jam && $('#jam').hidden; })()`), await ev(STUCK));
  // jam pressed, then a loop of your own before jam has found its first: all of it goes at your loop's tempo
  await ev(`(() => { const mine = ${L('synth loop 100')}; window._load = load; load = async (r) => { if (r !== mine) await new Promise((ok) => setTimeout(ok, 1500)); return _load(r); }; startJam(); joinJam(mine); })()`);
  await until('jam && !jam.filling && jam.parts.size >= 2', 40);
  check('your loop first: jam goes along with it', await ev(`jam && jam.bpm === 100 && jam.parts.has(${L('synth loop 100')}.id) && partsOf(jam).every((p) => Math.abs(p.buf.duration - (p.beats * 60) / 100) < 0.06)`), await ev(STUCK));
  await ev('load = _load; stopJam()');
  // two kinds that never fit: pressed again it still swaps the others
  await ev("window._hear = hear; window._asked = []; hear = async (k, ...a) => { _asked.push(k); return k === 'drums' || k === 'keys' ? _hear(k, ...a) : null; }; startJam()"); await until('jam && !jam.filling && jam.parts.size >= 1', 40);
  await ev('partsOf(jam).forEach((p) => { p.auto = true; }); jam.none = new Set(PARTS.filter((k) => !partsOf(jam).some((p) => p.kind === k))); _asked = []; startJam()'); await until('jam && !jam.filling', 40);
  check('jam again also swaps when some kinds never fit', await ev("jam && jam.none.size >= 2 && partsOf(jam).every((p) => _asked.includes(p.kind))"), await ev('JSON.stringify([_asked, jam && partsOf(jam).map((p) => p.kind), jam && [...jam.none]])'));
  await ev('hear = _hear; stopJam()');

  // jam: the parts come in on the beat, in one tempo and key, and it stops
  await ev('startJam()');
  await until('jam && jam.parts.size >= 2', 40);
  const j = await ev("jam && { bpm: jam.bpm, key: jam.key, parts: [...jam.parts.values()].map((p) => ({ k: p.kind, n: p.rec.name, beats: p.beats, secs: p.buf.duration, from: p.from })), chips: document.querySelectorAll('#jam .part').length }");
  check('jam', !!j && j.parts.length >= 2 && j.chips === j.parts.length && j.parts.every((p) => Number.isInteger(p.from) && Math.abs(p.secs - (p.beats * 60) / j.bpm) < 0.06), JSON.stringify(j));
  check('jam makes a sound', await until("[...jam.parts.values()].filter((p) => p.level > 0.05).length >= 2", 25), await ev("[...jam.parts.values()].map((p) => p.kind + ' ' + p.level.toFixed(2)).join(', ')"));
  await ev("setMode('map')"); await sleep(1200); await shot('jam');
  // it isn't luck: drums get company every time
  let alone = 0;
  for (let i = 0; i < 4; i++) { await ev('stopJam(); startJam()'); if (!(await until('jam && jam.parts.size >= 2', 30))) alone++; }
  check('every jam comes together', !alone, `${alone} of 4 stayed alone`);
  j.bpm = await ev('jam.bpm');
  await ev("play(state.all.find((r) => r.name === 'drum loop 90bpm.wav'), { toggle: false })"); await until("live && live.rec.name === 'drum loop 90bpm.wav'", 15); await sleep(200);
  const over = await ev('live && { rate: live.rate * live.rec.bpm, off: (() => { const t = ctx.currentTime + 0.5, a = (posAt(live, t) * live.rec.bpm / 60) % 1, b = beatAt(jam, t) % 1, d = Math.abs(a - b); return Math.min(d, 1 - d); })() }');
  check('a loop over the layers goes on their beat', over && Math.abs(over.rate - j.bpm) < 0.01 && over.off < 0.03, JSON.stringify(over));
  // pressed again: other loops, what you put in yourself stays
  await ev("stop(); window._mine = partsOf(jam)[0]; _mine.auto = false; window._auto = partsOf(jam).filter((p) => p.auto).map((p) => p.rec.id); startJam()"); await until('!jam || !jam.filling', 40);
  check('jam again keeps what you put in', await ev('jam && jam.parts.has(_mine.rec.id) && jam.parts.size >= 2'), await ev("JSON.stringify({ was: _auto, now: partsOf(jam).map((p) => p.rec.name) })"));
  // also in the moment before its first beat
  const early = await ev("(() => { stop(); const was = jam.t0; jam.t0 = ctx.currentTime + 0.08; const r = state.all.find((x) => x.name === 'drum loop 90bpm.wav'); startDeck(r, last.buf, false); const t = ctx.currentTime + 1, a = (posAt(live, t) * r.bpm / 60) % 1, b = beatAt(jam, t) % 1, d = Math.abs(a - b); jam.t0 = was; return Math.min(d, 1 - d); })()");
  check('and right as a jam starts', early < 0.03, early);
  await key('Escape'); await key('Escape');
  check('and it stops', await ev("!jam && !live && document.querySelector('#jam').hidden"));
  }
  if (on('rest')) {
  await ev("setAnchor(state.all.find((r) => r.name === 'drum loop 110bpm.wav')); setMode('map')"); await sleep(1200);
  check('everything measured is on the map', (await ev('map.pts.length')) === N, await ev("map.isles.map((i) => i.sound + ' ' + i.n).join(', ')"));
  check('stars keep their distance', await ev('(() => { let m = 9; for (const c of map.cells) for (const a of c.pts) for (const b of c.pts) if (a !== b) m = Math.min(m, Math.hypot(a.cx - b.cx, a.cy - b.cy, a.cz - b.cz)); return m > 0.17; })()'));
  check('it has depth', await ev('(() => { const s = (f) => { const v = map.pts.map(f), m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); }; return Math.min(s((p) => p.cx), s((p) => p.cy) * 2, s((p) => p.cz)) > 0.4; })()'));
  // the side panel is open here, so the map is narrower than it was: nothing may be cut off
  // the shelf file is in use for a moment (a virus scanner): nothing breaks and it's saved a bit later
  const ren = fs.renameSync, db = P('data', 'shelf.json'), held = Date.now() + 1500; let refused = 0;
  fs.renameSync = (a, b) => { if (path.resolve(String(b)) === path.resolve(db) && Date.now() < held) { refused++; throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); } return ren(a, b); };
  const kept = await ev("window.shelf.setOut({ format: 'wav', depth: 24 })").then(() => true, (e) => e.message);
  for (let i = 0; i < 40 && !(refused && JSON.parse(fs.readFileSync(db, 'utf8')).out?.depth === 24); i++) await sleep(200);
  fs.renameSync = ren;
  check('a locked shelf file gets saved a bit later', kept === true && refused > 5 && JSON.parse(fs.readFileSync(db, 'utf8')).out?.depth === 24, `${kept} ${refused}`);
  // left alone it starts to turn by itself, without a touch first
  const y0 = await ev("(() => { window._a = map.anchor; map.anchor = map.hover = null; touched = 0; setMode('list'); setMode('map'); map.anchor = null; return map.cam.yaw; })()"); await sleep(10500);
  // with "reduce motion" on in the system (github's windows has it) it has to hold still instead
  check('left alone it turns slowly', await ev(`still.matches ? map.cam.yaw === ${y0} : Math.abs(map.cam.yaw - ${y0}) > 0.005`), await ev('JSON.stringify({ yaw: map.cam.yaw, since: performance.now() - touched, still: still.matches, hover: !!map.hover, anchor: !!map.anchor })'));
  await ev('touchMap(); setAnchor(_a)'); await sleep(1200);
  check('all of it is on screen', await ev('map.anchor && map.cells.every((c) => { const q = proj(c.x, c.y, c.z), R = (pxScale * c.R) / q[2]; return q[0] - R > -4 && q[0] + R < VW + 4 && q[1] > 0 && q[1] < VH; })'), await ev('VW + " x " + VH'));
  await shot('map');
  await ev("window._c = map.cells.find((c) => c.sound === 'kick')");
  // on a shelf this small the stars are big enough to click from the start: aim between them, at the cluster itself
  const inside = '(() => { const q = proj(_c.x, _c.y, _c.z); return (pxScale * _c.R) / q[2] >= Math.min(VW, VH) * 0.26; })()';
  const glass = () => ev('(() => { const q = proj(_c.x, _c.y + _c.R * 0.1, _c.z), R = (pxScale * _c.R) / q[2], b = canvas.getBoundingClientRect(); for (let r = 0; r < R; r += 2) for (let a = 0; a < 6.3; a += 0.3) { const x = q[0] + Math.cos(a) * r, y = q[1] + Math.sin(a) * r; if (!hit(x, y, 7) && hitCell(x, y) === _c) return [b.left + x, b.top + y]; } return null; })()');
  for (let i = 0; i < 3 && !(await ev(inside)); i++) { const g = await glass(); if (!g) { console.log('      no glass to click'); break; } await click(...g); await sleep(900); if (process.env.DEBUG) console.log('      ' + g, await ev('JSON.stringify({ d: map.cam.dist, home: map.homeDist, a: !!map.anchor, r: _c.R, live: map.cells.includes(_c), at: hitCell(' + g[0] + ' - canvas.getBoundingClientRect().left, ' + g[1] + ' - canvas.getBoundingClientRect().top) === _c })')); }
  check('clicking a cluster goes in', await ev(inside));
  await click(...await spot('_c.pts[3]')); await sleep(900);
  check('clicking a star picks it', await ev('map.anchor === _c.pts[3].r'));
  check('and plays it', await until('last && last.rec === map.anchor', 8));
  check('similar finds its own kind', await ev("map.list.slice(0, 5).filter((r) => r._sound === 'kick').length >= 3"), await ev("map.list.slice(0, 5).map((r) => r.name).join(', ')"));
  check('a pitched sound isn\'t like a drum', await ev("similarTo(state.all.find((r) => r.name === 'keys C.wav')).every((r) => !drum(r))"));
  await shot('pick');
  // dragging turns it, and it holds still once you've touched it
  const cam = () => ev('({ yaw: map.cam.yaw, pitch: map.cam.pitch, dist: map.cam.dist })'), c0 = await cam(), mid = await ev('(() => { const b = canvas.getBoundingClientRect(); return [b.left + b.width / 2, b.top + 90]; })()');
  const wc = win.webContents, mv = (type, x, y) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] });
  const gap = await ev('(() => { const b = canvas.getBoundingClientRect(); for (let y = 80; y < VH - 60; y += 9) for (let x = 40; x < VW - 200; x += 9) if (!hit(x, y, 14) && !hitCell(x, y)) return [b.left + x, b.top + y]; })()') || mid;
  mv('mouseDown', ...gap); for (let i = 1; i <= 8; i++) { mv('mouseMove', gap[0] + i * 15, gap[1] + i * 5); await sleep(20); } await sleep(150); mv('mouseUp', gap[0] + 120, gap[1] + 40); await until('!spin', 5); // stopped before letting go: no flick
  const c1 = await cam(); check('dragging turns the galaxy', Math.abs(c1.yaw - c0.yaw) > 0.1 && Math.abs(c1.dist - c0.dist) < 0.01, JSON.stringify([c0, c1]));
  await sleep(700); const c2 = await cam(); check('and it holds still after', Math.abs(c2.yaw - c1.yaw) < 0.002, await ev('JSON.stringify({ d: ' + (c2.yaw - c1.yaw) + ', since: performance.now() - touched, drag: !!drag, anim: !!anim, glide: !!glide })'));
  // the graphics card resets: the map has to come back by itself
  await ev("window._x = gl.getExtension('WEBGL_lose_context'); _x.loseContext()"); await sleep(400);
  await ev('_x.restoreContext()'); await sleep(900);
  await ev('paint()');
  check('the map survives a graphics reset', await ev("!gl.isContextLost() && canvas.style.visibility === '' && gl.getError() === 0 && (() => { paint(); const b = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, b); let n = 0; for (let i = 3; i < b.length; i += 4) if (b[i]) n++; return n > 2000; })()"));
  await shot('after-reset');
  // a spot with nothing under it
  const empty = await ev('(() => { const b = canvas.getBoundingClientRect(); for (let y = 80; y < VH - 60; y += 9) for (let x = 12; x < VW - 12; x += 9) if (!hit(x, y, 14) && !hitCell(x, y)) return [b.left + x, b.top + y]; })()');
  await click(...empty); await sleep(500);
  check('clicking space lets go', await ev('!map.anchor && !state.sel.size'));
  await ev("$('#recenter').click()"); await sleep(900);
  check('recentre', await ev('Math.abs(map.cam.dist - map.homeDist) < 0.01'));
  await ev("(() => { const r = state.all.find((r) => r.name.startsWith('synth loop 110')); map.tab = 'fits'; setAnchor(r); })()"); await sleep(300);
  check('matches', (await ev('map.list.length')) > 0, await ev("map.list.slice(0, 3).map((r) => r.name).join(', ')"));

  }
  // ---------- stars ----------
  if (on('stars')) {
  await ev("$('#q').blur(); setAnchor(state.all.find((r) => r.name.startsWith('synth loop 105')))"); await ev('goStars()'); await sleep(1900);
  await shot('stars');
  const st = await ev("({ mode: state.mode, n: sky.stars.length, me: sky.a.name, types: [...new Set(sky.stars.map((s) => s.r._sound))], loops: sky.stars.every((s) => s.r._kind === 'loop'), info: sky.stars.every((s) => /\\d/.test(s.el.querySelector('.sb').textContent) && s.el.querySelector('.sl').textContent), lines: sky.edges.length, figs: sky.names.length })");
  check('stars: what goes with a loop, lined up in figures', st.mode === 'stars' && st.n >= 3 && /105/.test(st.me) && st.types.length > 1 && st.loops && st.info && st.lines >= st.n - st.figs, JSON.stringify(st));
  const spotsOk = "(() => { const b = sky.stars.map((s) => s.el.querySelector('span').getBoundingClientRect()), v = skyBox.getBoundingClientRect(); const lap = b.some((p, i) => b.some((q, j) => j > i && p.left < q.right - 2 && q.left < p.right - 2 && p.top < q.bottom - 2 && q.top < p.bottom - 2)); return { lap, out: b.some((p) => p.left < v.left || p.right > v.right || p.bottom > v.bottom || p.top < v.top) }; })()";
  const laid = await ev(spotsOk);
  check('no label on another, none cut off', !laid.lap && !laid.out, JSON.stringify(laid));
  const star = (s) => ev(`(() => { const b = sky.stars.find((s) => ${s}).el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + 18]; })()`);
  await click(...await star('s.r === sky.a'));
  check('a click on a star starts it', await until("jam && jam.parts.size === 1 && [...jam.parts.values()][0].level > 0.03", 10));
  await click(...await star("s.r._sound === 'perc'"));
  check('another one joins on the beat', await until("jam.parts.size === 2 && [...jam.parts.values()].every((p) => p.level > 0.03)", 25), await ev("JSON.stringify([...jam.parts.values()].map((p) => [p.rec.name, p.from, +p.level.toFixed(2)]))"));
  await sleep(600); await shot('stars-jam');
  check('the layers box covers no star', await ev("(() => { const j = $('#jam').getBoundingClientRect(); return sky.stars.every((s) => { const q = s.el.querySelector('span').getBoundingClientRect(); return q.right < j.left || q.left > j.right || q.bottom < j.top || q.top > j.bottom; }); })()"));
  await click(...await star("s.r._sound === 'perc'")); await sleep(900);
  check('a click again mutes it', await ev("(() => { const [k, d] = ['keys', 'drums'].map((x) => [...jam.parts.values()].find((p) => p.kind === x)); return d.mute && d.level < 0.02 && k.level > 0.03; })()"), await ev("[...jam.parts.values()].map((p) => p.kind + ' ' + p.level.toFixed(3)).join(', ')"));
  await shot('stars-mute');
  await click(...await star("s.r._sound === 'perc'")); await sleep(700);
  check('and once more brings it back', await ev("[...jam.parts.values()].every((p) => !p.mute && p.level > 0.03)"));
  // transpose: heard right away through the live shifter, then as a render. the strongest note says how far it moved
  const note = "(() => { const p = [...jam.parts.values()].find((x) => x.kind === 'keys'); const N = 16384, an = ctx.createAnalyser(); an.fftSize = N; p.cut.connect(an); return new Promise((ok) => { const sum = new Float64Array(120); let n = 0; const t = setInterval(() => { const f = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(f); for (let i = 20; i < f.length; i++) { const hz = (i * ctx.sampleRate) / N; if (hz < 180 || hz > 1600) continue; sum[Math.round((69 + 12 * Math.log2(hz / 440)) * 1)] += 10 ** (f[i] / 10); } if (++n > 28) { clearInterval(t); p.cut.disconnect(an); ok([...sum]); } }, 90); }); })()";
  const moved = (a, b) => { let best = 0, top = -1; for (let s = -7; s <= 7; s++) { let c = 0; for (let i = 20; i < 100; i++) c += Math.sqrt((a[i] || 0) * (b[i + s] || 0)); if (c > top) { top = c; best = s; } } return best; };
  const n0 = await ev(note);
  await ev("window._t = performance.now(); state.prefs.transpose = 3; turned(); lockChanged()");
  const quick = await until("[...jam.parts.values()].some((p) => p.by === 3) || [...jam.parts.values()].some((p) => p.semis === 3)", 2);
  await sleep(350);
  const n1 = await ev(note), done = await until("!jam.tune && [...jam.parts.values()].find((p) => p.kind === 'keys').semis === 3", 40);
  await sleep(1500);
  const n2 = await ev(note);
  check('transpose moves a jam right away', quick && moved(n0, n1) === 3, moved(n0, n1));
  check('and stays there once it is rendered', done && moved(n0, n2) === 3 && await ev("[...jam.parts.values()].every((p) => p.by === 0)"), moved(n0, n2) + ' ' + await ev(STUCK));
  check('the drums stay as they are', await ev("[...jam.parts.values()].find((p) => p.kind === 'drums').semis === 0"));
  await ev("state.prefs.transpose = 0; lockChanged()");
  await until("!jam.tune && [...jam.parts.values()].find((p) => p.kind === 'keys').semis === 0 && [...jam.parts.values()].every((p) => p.by === 0)", 40); await sleep(1500);
  check('back to 0', moved(n0, await ev(note)) === 0);
  await ev("(() => { window._b = sky.a; skyAround(sky.stars.find((s) => s.r !== sky.a && s.on !== 'on') ? sky.stars.find((s) => s.r !== sky.a && s.on !== 'on').r : sky.stars[1].r); })()"); await sleep(900);
  check('a new sky keeps what is playing', await ev("sky.a !== _b && jam.parts.size === 2 && [...jam.parts.values()].every((p) => sky.stars.some((s) => s.r === p.rec && s.on === 'on'))"));
  // a muted one stays too, and the dice still plays with layers going
  await ev("mutePart([...jam.parts.keys()][0], true); skyAround(_b)"); await sleep(600);
  check('a muted layer stays when the sky changes', await ev('jam && jam.parts.size === 2 && partsOf(jam).filter((p) => p.mute).length === 1'), await ev(STUCK));
  await ev('state.filt.oneshot = false; refilter(); playRandom()'); const r1 = await until('live && live.rec === sky.a', 15); await ev('playRandom()');
  check('every roll of the dice plays', r1 && await until('live && live.rec === sky.a && state.playingId === sky.a.id', 15) && await ev('jam.parts.size === 2'), await ev(STUCK));
  await ev('state.filt.oneshot = true; refilter()');
  check('the dice skips broken and missing files', await ev("(() => { const was = state.view, real = play, got = []; stop(); play = async (r) => { got.push(r.name); }; state.view = [{ ...was[0], id: 'x1', name: 'broken', error: 'x' }, { ...was[0], id: 'x2', name: 'gone', _gone: true }, was[1]]; const m = state.mode; state.mode = 'list'; for (let i = 0; i < 40; i++) playRandom(); state.mode = m; state.view = was; play = real; refilter(); return got.length === 40 && got.every((n) => n === was[1].name); })()"));
  await key('Escape'); await key('Escape');
  check('and it all stops', await ev('!jam && !live'));
  await ev("$('#jamBtn').click()");
  check('jam picks from the stars', await until("jam && jam.parts.size >= 2", 30));
  await ev('stopJam()');
  await ev("skyAround(state.all.find((r) => r.name === 'kick 2.wav'))"); await sleep(1500); await shot('stars-kick');
  const kk = await ev(spotsOk);
  check('stars for a one-shot', await ev("sky.stars.length > 3 && sky.stars.every((s) => s.r._kind === 'oneshot')") && !kk.lap && !kk.out, JSON.stringify(kk));
  const fr = await ev("(() => { const m = []; for (let i = 0; i < 30; i++) { const t = performance.now(); paintSky(); m.push(performance.now() - t); } return m.sort((a, b) => a - b)[15]; })()");
  // the intro: three tips, all on screen, then never again
  await ev('state.prefs.toured = false; tour()'); const tips = [];
  for (let i = 0; i < 3; i++) { await sleep(350); tips.push(await ev("(() => { const b = $('#tour').getBoundingClientRect(); return !$('#tour').hidden && b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; })()")); if (!i) await shot('intro'); await ev("$('#tourNext').click()"); }
  check('the intro has three tips and ends', tips.every(Boolean) && await ev("$('#tour').hidden && state.prefs.toured === true && !document.querySelector('.lit')"), JSON.stringify(tips));
  // the start screen's scan asks something: the intro waits for the answer
  await ev("window._scan = toggleScan; toggleScan = async () => { $('#scanPop').hidden = false; }; state.prefs.toured = false; $('#startSkip').checked = false; openStart(); $('#startGo').disabled = false; $('#startGo').click()"); await sleep(700);
  const waits = await ev("!$('#scanPop').hidden && $('#tour').hidden"); await ev("$('#scanCancel').click()"); await sleep(600);
  check('the intro waits for the scan question', waits && await ev("!$('#tour').hidden"), String(waits)); await ev("$('#tourSkip').click(); toggleScan = _scan; 0");
  await ev('goStars()'); await sleep(600);
  check('a frame of stars is quick', fr < 8, fr.toFixed(1) + ' ms');
  await ev("$('#keyBtn').click()"); await sleep(300); await shot('filter'); await ev("document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; })");
  }
  if (on('rest')) {

  // stretch + transpose: the file you'd drag, its length and its pitch
  const got = await ev("(async () => { const r = state.all.find((r) => r.name.startsWith('synth loop 100')); const o = await window.shelf.render(r.id, 'test', { rate: 1.25, semis: 3, formant: false, drums: false }); const x = o.chans[0]; let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return { n: x.length / o.rate, was: r.duration, p }; })()");
  check('stretch makes the right length', Math.abs(got.n - got.was / 1.25) < 0.002 && got.p > 0.1, `${got.was.toFixed(2)} s to ${got.n.toFixed(2)} s`);

  const conv = await ev(`window.shelf.convRun('convert', ${JSON.stringify([P('pack', 'mp3s')])})`).catch((x) => ({ error: x.message }));
  check('convert runs only when asked', !conv.error && conv.stats.made === 1 && files(P('music')).every((f) => /converted/.test(f)), JSON.stringify(conv).slice(0, 120));

  await ev("setAnchor(null); setMode('map'); window._ms = []; for (let i = 0; i < 30; i++) { const t = performance.now(); hover({ x: 300 + i * 20, y: 400, on: true }); paint(); _ms.push(performance.now() - t); }");
  const ms = await ev('_ms.sort((a, b) => a - b)[15]');
  check('a frame is quick', ms < 16, ms.toFixed(1) + ' ms');
  // a wrong type fixed by hand stays, also when the file gets renamed
  await ev("(async () => { const r = state.all.find((r) => r.name === 'kick 1.wav'); await edit([r.id], { soundUser: 'fx' }); map.sig = null; refilter(); })()");
  check('a type you set', await ev("map.isles.some((i) => i.sound === 'fx' && i.n === 1)"));
  fs.renameSync(P('pack', 'kick', 'kick 1.wav'), P('pack', 'kick', 'renamed.wav'));
  await ev('window.shelf.scan({})');
  const re = "state.all.find((r) => r.name === 'renamed.wav')";
  await until(`!!${re} && !state.scanning && state.all.some((r) => r._gone)`, 150); await sleep(900);
  check('stays when the file gets renamed', await ev(`${re} && ${re}._sound === 'fx'`), await ev(`JSON.stringify({ in: !!${re}, sound: ${re} && ${re}._sound, scanning: !!state.scanning, gone: state.all.filter((r) => r._gone).length })`));
  check('a missing file steps aside', await ev("state.all.find((r) => r.name === 'kick 1.wav')._gone && !state.view.some((r) => r.name === 'kick 1.wav') && state.view.some((r) => r.name === 'renamed.wav')"));
  await ev("window.shelf.setPrefs({ test: 7 })");
  check('settings are kept', JSON.parse(fs.readFileSync(P('data', 'prefs.json'), 'utf8')).test === 7);
  }
  check('no errors on the page', !errors.length, errors.slice(0, 3).join(' | '));
}
const late = setTimeout(() => { check('finished in time', false); finish(); }, 400e3);
function finish() {
  clearTimeout(late);
  const bad = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ platform: process.platform + ' ' + process.arch, bad, results }, null, 1));
  console.log(bad ? `${bad} failed` : 'all good');
  e.app.once('will-quit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });
  e.app.exit(bad ? 1 : 0);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
require(path.join(APP, 'main.js'));
e.app.whenReady().then(run).catch((x) => check('test ran', false, x.stack)).then(finish);
