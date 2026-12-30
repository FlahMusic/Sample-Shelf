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
require('child_process').spawnSync(String(require('ffmpeg-static')).replace('app.asar', 'app.asar.unpacked'), ['-v', 'error', '-i', P('pack', 'kick', 'kick 1.wav'), P('pack', 'mp3s', 'a.flac')], { windowsHide: true });
if (process.env.MODELS) fs.cpSync(process.env.MODELS, P('data', 'models'), { recursive: true });
// it starts on a damaged shelf file: the copy from the last good start has to take over
fs.writeFileSync(P('data', 'shelf.json'), '{"roots":["cut of');
fs.writeFileSync(P('data', 'shelf.json.bak'), JSON.stringify({ libDir: P('music', 'Sample Shelf'), roots: [P('pack')], hidden: [], skip: [P('pack', 'mp3s')], prefs: { autoplay: true, view: 'list' }, setups: {}, files: {} }));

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
const PART = process.env.PART; // 'stars' or 'rest': half of it, so two can run side by side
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
  if (PART !== 'stars') {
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
  // hold: two loops at once, one tempo, on the same beat
  await ev("(async () => { const f = (n) => state.all.find((r) => r.name.startsWith(n)); await play(f('synth loop 100'), { toggle: false }); await hold(); await play(f('drum loop 110'), { toggle: false }); })()");
  await sleep(700);
  const both = await ev("held && live ? (() => { const t = ctx.currentTime + 0.1, b = (p) => posAt(p, t) * p.rec.bpm / 60 % 1; const d = Math.abs(b(held) - b(live)); return { rate: live.rate, off: Math.min(d, 1 - d), decks: held.deck !== live.deck }; })() : null");
  check('hold keeps a loop under the next', both && both.decks && Math.abs(both.rate - 100 / 110) < 1e-6 && both.off < 0.02, JSON.stringify(both));
  await shot('hold');
  await key('Escape'); await key('Escape');
  check('and lets go', await ev('!held && !live'));

  // jam: the parts come in on the beat, in one tempo and key, and it stops
  await ev('startJam()');
  await until('jam && jam.parts.size >= 2', 40);
  const j = await ev("jam && { bpm: jam.bpm, key: jam.key, parts: [...jam.parts.values()].map((p) => ({ k: p.kind, n: p.rec.name, beats: p.beats, secs: p.buf.duration, from: p.from })), chips: document.querySelectorAll('#jam .part').length }");
  check('jam', !!j && j.parts.length >= 2 && j.chips === j.parts.length && j.parts.every((p) => p.from % 4 === 0 && Math.abs(p.secs - (p.beats * 60) / j.bpm) < 0.06), JSON.stringify(j));
  check('jam makes a sound', await until("[...jam.parts.values()].filter((p) => p.level > 0.05).length >= 2", 25), await ev("[...jam.parts.values()].map((p) => p.kind + ' ' + p.level.toFixed(2)).join(', ')"));
  await ev("setMode('map')"); await sleep(1200); await shot('jam');
  // it isn't luck: drums get company every time
  let alone = 0;
  for (let i = 0; i < 4; i++) { await ev('stopJam(); startJam()'); if (!(await until('jam && jam.parts.size >= 2', 30))) alone++; }
  check('every jam comes together', !alone, `${alone} of 4 stayed alone`);
  j.bpm = await ev('jam.bpm');
  await ev("play(state.all.find((r) => r.name === 'drum loop 90bpm.wav'), { toggle: false })"); await sleep(500);
  const over = await ev('live && { rate: live.rate * live.rec.bpm, off: (() => { const t = ctx.currentTime + 0.5, a = (posAt(live, t) * live.rec.bpm / 60) % 1, b = beatAt(jam, t) % 1, d = Math.abs(a - b); return Math.min(d, 1 - d); })() }');
  check('a loop over a jam goes on its beat', over && Math.abs(over.rate - j.bpm) < 0.01 && over.off < 0.03, JSON.stringify(over));
  // also in the moment before its first beat
  const early = await ev("(() => { stop(); const was = jam.t0; jam.t0 = ctx.currentTime + 0.08; const r = state.all.find((x) => x.name === 'drum loop 90bpm.wav'); startDeck(r, last.buf, false); const t = ctx.currentTime + 1, a = (posAt(live, t) * r.bpm / 60) % 1, b = beatAt(jam, t) % 1, d = Math.abs(a - b); jam.t0 = was; return Math.min(d, 1 - d); })()");
  check('and right as a jam starts', early < 0.03, early);
  await key('Escape'); await key('Escape');
  check('and it stops', await ev("!jam && !live && document.querySelector('#jam').hidden"));
  await ev("setMode('list')");
  await ev("setMode('map')"); await sleep(900);
  check('everything measured is on the map', (await ev('map.pts.length')) === N, await ev("map.isles.map((i) => i.sound + ' ' + i.n).join(', ')"));
  check('dots keep their distance', await ev('(() => { let m = 9; for (const c of map.cells) for (const a of c.pts) for (const b of c.pts) if (a !== b) m = Math.min(m, Math.hypot(a.cx - b.cx, a.cz - b.cz)); return m > 0.17; })()'));
  // the side panel is open here, so the map is narrower than it was: nothing may be cut off
  check('every island is on screen', await ev('map.anchor && map.isles.every((i) => { const q = proj(i.x, 0, i.z), R = (pxScale * i.R) / q[2]; return q[0] - R > -4 && q[0] + R < VW + 4 && q[1] > 0 && q[1] < VH; })'), await ev('VW + " x " + VH'));
  await shot('map');
  await ev("window._c = map.cells.find((c) => c.sound === 'kick')");
  // on a shelf this small the dots are big enough to click from the start: aim between them, at the bubble itself
  const inside = '(() => { const q = proj(_c.x, _c.y, _c.z); return (pxScale * _c.R) / q[2] >= Math.min(VW, VH) * 0.26; })()';
  const glass = () => ev('(() => { const q = proj(_c.x, _c.y + _c.R * 0.1, _c.z), R = (pxScale * _c.R) / q[2], b = canvas.getBoundingClientRect(); for (let r = 0; r < R; r += 2) for (let a = 0; a < 6.3; a += 0.3) { const x = q[0] + Math.cos(a) * r, y = q[1] + Math.sin(a) * r; if (!hit(x, y, 7) && hitCell(x, y) === _c) return [b.left + x, b.top + y]; } return null; })()');
  for (let i = 0; i < 3 && !(await ev(inside)); i++) { const g = await glass(); if (!g) { console.log('      no glass to click'); break; } await click(...g); await sleep(900); if (process.env.DEBUG) console.log('      ' + g, await ev('JSON.stringify({ d: map.cam.dist, home: map.homeDist, a: !!map.anchor, r: _c.R, live: map.cells.includes(_c), at: hitCell(' + g[0] + ' - canvas.getBoundingClientRect().left, ' + g[1] + ' - canvas.getBoundingClientRect().top) === _c })')); }
  check('clicking a bubble goes in', await ev(inside));
  await click(...await spot('_c.pts[3]')); await sleep(900);
  check('clicking a dot picks that dot', await ev('map.anchor === _c.pts[3].r'));
  check('and plays it', await until('last && last.rec === map.anchor', 8));
  check('similar finds its own kind', await ev("map.list.slice(0, 5).filter((r) => r._sound === 'kick').length >= 3"), await ev("map.list.slice(0, 5).map((r) => r.name).join(', ')"));
  check('a pitched sound isn\'t like a drum', await ev("similarTo(state.all.find((r) => r.name === 'keys C.wav')).every((r) => !drum(r))"));
  await shot('pick');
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
  await ev("$('#recenter').click()"); await sleep(800);
  check('recentre', await ev('Math.abs(map.cam.dist - map.homeDist) < 0.01'));
  await ev("(() => { const r = state.all.find((r) => r.name.startsWith('synth loop 110')); map.tab = 'fits'; setAnchor(r); })()"); await sleep(300);
  check('matches', (await ev('map.list.length')) > 0, await ev("map.list.slice(0, 3).map((r) => r.name).join(', ')"));

  }
  // ---------- stars ----------
  if (PART !== 'rest') {
  await ev("$('#q').blur(); setAnchor(state.all.find((r) => r.name.startsWith('synth loop 105')))"); await key('S'); await sleep(1900);
  await shot('stars');
  const st = await ev("({ mode: state.mode, n: sky.stars.length, me: sky.a.name, types: [...new Set(sky.stars.map((s) => s.r._sound))], loops: sky.stars.every((s) => s.r._kind === 'loop'), info: sky.stars.every((s) => /\\d/.test(s.el.querySelector('.sb').textContent) && s.el.querySelector('.sl').textContent), lines: sky.edges.length, figs: sky.names.length })");
  check('stars: what goes with a loop, lined up in figures', st.mode === 'stars' && st.n >= 3 && /105/.test(st.me) && st.types.length > 1 && st.loops && st.info && st.lines >= st.n - st.figs, JSON.stringify(st));
  const spotsOk = "(() => { const b = sky.stars.map((s) => s.el.querySelector('span').getBoundingClientRect()), v = skyBox.getBoundingClientRect(); const lap = b.some((p, i) => b.some((q, j) => j > i && p.left < q.right - 2 && q.left < p.right - 2 && p.top < q.bottom - 2 && q.top < p.bottom - 2)); return { lap, out: b.some((p) => p.left < v.left || p.right > v.right || p.bottom > v.bottom || p.top < v.top) }; })()";
  const laid = await ev(spotsOk);
  check('no label on another, none cut off', !laid.lap && !laid.out, JSON.stringify(laid));
  const star = (s) => ev(`(() => { const b = sky.stars.find((s) => ${s}).el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + 18]; })()`);
  await click(...await star('s.r === sky.a'));
  check('a click on a star starts it', await until("jam && jam.sky && jam.parts.size === 1 && [...jam.parts.values()][0].level > 0.03", 10));
  await click(...await star("s.r._sound === 'perc'"));
  check('another one joins on the beat', await until("jam.parts.size === 2 && [...jam.parts.values()].every((p) => p.level > 0.03)", 25), await ev("JSON.stringify([...jam.parts.values()].map((p) => [p.rec.name, p.from, +p.level.toFixed(2)]))"));
  await sleep(600); await shot('stars-jam');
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
  check('and stays there once it is rendered', done && moved(n0, n2) === 3 && await ev("[...jam.parts.values()].every((p) => p.by === 0)"), moved(n0, n2));
  check('the drums stay as they are', await ev("[...jam.parts.values()].find((p) => p.kind === 'drums').semis === 0"));
  await ev("state.prefs.transpose = 0; lockChanged()");
  await until("!jam.tune && [...jam.parts.values()].find((p) => p.kind === 'keys').semis === 0 && [...jam.parts.values()].every((p) => p.by === 0)", 40); await sleep(1500);
  check('back to 0', moved(n0, await ev(note)) === 0);
  await ev("(() => { window._b = sky.a; skyAround(sky.stars.find((s) => s.r !== sky.a && s.on !== 'on') ? sky.stars.find((s) => s.r !== sky.a && s.on !== 'on').r : sky.stars[1].r); })()"); await sleep(900);
  check('a new sky keeps what is playing', await ev("sky.a !== _b && jam.parts.size === 2 && [...jam.parts.values()].every((p) => sky.stars.some((s) => s.r === p.rec && s.on === 'on'))"));
  await key('Escape'); await key('Escape');
  check('and it all stops', await ev('!jam && !live'));
  await ev("$('#jamBtn').click()");
  check('jam picks from the stars', await until("jam && jam.sky && jam.parts.size >= 2", 30));
  await ev('stopJam()');
  await ev("skyAround(state.all.find((r) => r.name === 'kick 2.wav'))"); await sleep(1500); await shot('stars-kick');
  const kk = await ev(spotsOk);
  check('stars for a one-shot', await ev("sky.stars.length > 3 && sky.stars.every((s) => s.r._kind === 'oneshot')") && !kk.lap && !kk.out, JSON.stringify(kk));
  const fr = await ev("(() => { const m = []; for (let i = 0; i < 30; i++) { const t = performance.now(); paintSky(); m.push(performance.now() - t); } return m.sort((a, b) => a - b)[15]; })()");
  check('a frame of stars is quick', fr < 8, fr.toFixed(1) + ' ms');
  await ev("$('#filterBtn').click()"); await sleep(300); await shot('filter'); await ev("document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; })");
  }
  if (PART !== 'stars') {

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
