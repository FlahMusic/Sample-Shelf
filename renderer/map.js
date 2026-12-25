/* global addKey, state, Keys, play, stop, select, scrollTo, fmtBpm, fmtBpmShown, fmtKey, fmtKeyShown, fmtSemis, xposeFor, rateFor, savePrefs, n, rowMenu, dragOut, hearSound, guessed, COLORS, SOUND_NAMES, toggleSound, HOT, keyNow, playsIn, activeSetup, setupIds, progSet, progDone, setStatus, spread, PHONE */
// map view: islands (one per type of sound) of glass bubbles (up to 36 sounds that belong together) of dots.
// lib/spread.js decides who sits where. click a bubble = go in, click a dot = it plays and becomes the anchor, lines go
// to its list: similar (by sound) or matches (by key + bpm, and not fighting over the same frequencies).
// nothing picked = every dot evenly lit. picked = brightness is how well it goes with the picks (see matchField()).
// solo = only the anchor and its list, laid out as a star chart round it (see chart()).
// up/down steps through the list, shift = 5. left/right = back/forward through what you played.
// drag = move the map, drag off a dot = sweep (plays what it passes), ctrl+drag (cmd on a mac) a dot = drag it out,
// right drag (or alt + drag) = turn, wheel = zoom at the pointer. touch: drag, pinch, tap, hold = menu.
// nothing here may walk every dot per frame or per mouse move (that was the lag in 0.4): only the ones needed get
// projected, and the mouse looks at bubbles first.
const canvas = $('#map');
const over = $('#mapOver');
const g2 = over.getContext('2d');
const tip = $('#mapTip');
const known = new Set(); // ids that had a spot when the map was last laid out (new ones flare in)
let knownInit = false;

const map = {
  pts: [], // shown samples that have a spot: { r, x, y, z, sx, sy, w }
  anchor: null,
  tab: 'similar', // or 'fits'
  list: [], // the anchor's list for the current tab
  step: -1,
  maxShift: 2, // semitones a key can be off, for both lists; 6 = any key (remembered in prefs)
  fit: new Map(), // r -> { key: keyOff(), cost } for the current list
  solo: false,
  soloK: 0, // 0 = cloud, 1 = star chart (in between while it moves)
  cloud: [], // every shown sample's point, at its cloud spot
  ptOf: new Map(),
  edges: [], // the star chart's constellation lines (indexes into pts)
  hover: null,
  homeDist: 4,
  R: 1, cells: [], isles: [], // from spread(): the map's radius, its bubbles and islands
  hoverCell: null,
  history: [],
  hpos: -1,
  zDirty: true,
  progress: '',
  layout: null, // the active setup's own spots { id: [x, y] }, or null = the whole shelf's
  cam: { yaw: 0, pitch: 0.98, dist: 4, t: [0, 0, 0] },
};
$('#legend').replaceChildren(...SOUND_NAMES.map((s) => {
  const el = document.createElement('span');
  el.textContent = s;
  el.style.setProperty('--c', COLORS[s]);
  el.dataset.s = s; el.addEventListener('click', () => toggleSound(s));
  return el;
}));
const sound = (r) => r._sound;
// colour = the sound, the same as the list's sound column. loops are drawn as rings
const colorOf = (r) => COLORS[sound(r)] || COLORS.none;
const isLoop = (r) => r._kind === 'loop';
const named = (r) => !!r.key && !guessed(r);
const spotOf = (r) => (map.layout ? map.layout[r.id] || null : r.mx != null ? [r.mx, r.my] : null);

// ---------- features: z-scored so no one number decides closeness ----------
// the sound model's numbers as they are, as typed arrays (z-scoring them made neighbours worse)
function ensureZ() {
  if (!map.zDirty) return;
  map.zDirty = false;
  for (const r of state.all) if (r.feat && !r._z) r._z = Float32Array.from(r.feat);
}
function zdist(a, b) { let s = 0; const K = a.length; for (let k = 0; k < K; k++) { const d = a[k] - b[k]; s += d * d; } return s; }

// ---------- the two lists ----------
// the key or note to compare by: the played key with major/minor, or a one-shot's note
const keyOf = (r) => playsIn(r);
const wrap12 = (s) => { const d = ((s % 12) + 12) % 12; return d > 5 ? d - 12 : d; };
// how far r's key is from the key the anchor plays in, in semitones. 0 = the same key or its relative.
// landing a fifth away (next on the camelot wheel) also works, for half a step more. under the key lock,
// what the lock moves a loop by counts too: a loop moved +1 is a closer fit than one moved +6.
// FREE = the anchor has no key (nothing to go by), null = r has none
// drums go with any key. (in similar only when the picked one is a drum: a pad's list shouldn't fill up with kicks)
const drum = (r) => r._drum || DRUMS.has(r._sound);
const FREE = { shift: 0, moved: 0, cost: 0, fifth: false, free: true };
function keyOff(a, r) {
  const t = keyOf(a);
  if (!t || drum(a) || (map.tab === 'fits' && drum(r))) return FREE;
  const k = keyOf(r);
  if (!k || !t.scale !== !k.scale) return null;
  const x = xposeFor(r);
  const moved = x && x.to ? x.semis : 0;
  const s = t.scale ? Keys.lockShift(k.key, k.scale, t.key, t.scale) : wrap12(Keys.pitchClass(t.key) - Keys.pitchClass(k.key));
  let best = { shift: s, fifth: false, cost: Math.abs(s) };
  if (t.scale) for (const f of [wrap12(s - 5), wrap12(s + 5)]) if (Math.abs(f) + 0.5 < best.cost) best = { shift: f, fifth: true, cost: Math.abs(f) + 0.5 };
  best.moved = moved;
  best.cost += Math.abs(moved);
  return best;
}
// max shift: 0..3 semitones (moved by the lock + still off), 6 = any key, and samples without one
const keyOk = (ko) => map.maxShift >= 6 || (!!ko && (ko.free || Math.abs(ko.shift) + Math.abs(ko.moved) <= map.maxShift));
// tempo in the same units as the key: 12 x octaves of stretch, so a 6% stretch counts about 1 (a 6% speed
// change is about a semitone). bpm sync on: how far it gets stretched; off: within 6% or half / double
function tempoOff(a, r) {
  if (targetBpm()) return r.bpm ? 12 * Math.abs(Math.log2(rateFor(r))) : 12;
  if (!a.bpm || !r.bpm) return null;
  const off = Keys.bpmFit(a.bpm, r.bpm);
  return off == null ? null : 12 * Math.log2(1 + off);
}
// similar: nearest by sound (the CLAP sound model's numbers) among what's shown, same kind as the anchor
// (loops for a loop, one-shots for a one-shot), keys within the max shift
function similarTo(a) {
  ensureZ();
  map.fit = new Map();
  if (!a._z) return [];
  const best = [];
  const K = 32;
  for (const r of state.view) {
    if (r === a || !r._z || r._kind !== a._kind) continue;
    const d = zdist(a._z, r._z);
    if (best.length === K && d >= best[K - 1][0]) continue;
    const ko = keyOff(a, r); // the slow part: only for ones close enough to matter
    if (!keyOk(ko)) continue;
    if (best.length < K) { best.push([d, r, ko]); if (best.length === K) best.sort((x, y) => x[0] - y[0]); }
    else if (d < best[K - 1][0]) { best[K - 1] = [d, r, ko]; best.sort((x, y) => x[0] - y[0]); }
  }
  return best.sort((x, y) => x[0] - y[0]).map(([d, r, ko]) => { map.fit.set(r, { key: ko, cost: d }); return r; });
}
// two sounds in the same part of the spectrum fight each other: up to 1.5 (like a semitone and a half) when they sit at
// the same height, nothing once they're 1.2 octaves apart. br = log2 of the spectral centre
const clash = (a, r) => (a.br == null || r.br == null ? 0.75 : 1.5 * Math.max(0, 1 - Math.abs(a.br - r.br) / 1.2));
// matches: loops that would play together with a loop anchor, by key and bpm (not by sound), and frequencies that leave room.
// best first by semitones off + tempo off (see keyOff, tempoOff); a guessed key a quarter step behind
function fitsWith(a) {
  map.fit = new Map();
  if (a._kind !== 'loop') return [];
  const out = [];
  for (const r of state.view) {
    if (r === a || r._kind !== 'loop') continue;
    const ko = keyOff(a, r);
    if (!keyOk(ko)) continue;
    const to = tempoOff(a, r);
    if (to == null) continue;
    const cost = (ko ? ko.cost : 6) + to + clash(a, r);
    out.push([cost + (ko && !ko.free && !named(r) ? 0.25 : 0), r, ko, cost]);
  }
  out.sort((x, y) => x[0] - y[0]);
  return out.slice(0, 60).map(([, r, ko, cost]) => { map.fit.set(r, { key: ko, cost }); return r; });
}

// ---------- the match field: how well every shown sample goes with what's picked ----------
// picked = the anchor, plus the ones shift-clicked with it. p.m = 0..1, or -1 when nothing's picked.
// similar tab: by sound. each pick's sound distances are scaled by their median (so no one pick decides) and
// averaged, so it's high only where a sample is close to all of them. then ranked among what could go on the
// list (same kind, key within the max shift): e^(-rank / 4% of the same kind), so the closest 1% are near
// full brightness, the closest 4% about a third, past 15% nothing.
// matches tab: key + bpm, the same cost as fitsWith averaged over the loop picks, e^(-cost / 1.2): in key and
// tempo = 1, a semitone off about 0.4
function picks() {
  const a = map.anchor;
  if (!a || !map.ptOf.has(a)) return [];
  const out = [a];
  if (state.sel.size > 1) for (const id of state.sel) { const r = state.byId.get(id); if (r && r !== a && map.ptOf.has(r)) out.push(r); }
  return out.slice(0, 8);
}
let fieldKey = '';
// recomputes only when the picks or what decides a match changed. true = it did (the dots need uploading)
function matchField() {
  const ps = picks();
  const pr = state.prefs;
  const key = [ps.map((r) => r.id).join(','), map.tab, map.maxShift, map.cloud.length, map.layout ? 1 : 0, targetBpm(), pr.lockKey, pr.lockRoot, pr.lockScale, pr.transpose].join('|');
  if (key === fieldKey) return false;
  fieldKey = key;
  const pts = map.cloud;
  if (!ps.length) { for (const p of pts) p.m = -1; return true; }
  for (const p of pts) p.m = 0;
  // a loop without a bpm can't be matched by tempo (unless bpm sync gives it one): left out, not a veto
  const loops = ps.filter((r) => r._kind === 'loop' && (pr.sync || r.bpm));
  if (map.tab === 'fits' && loops.length) {
    for (const p of pts) {
      const r = p.r;
      if (r._kind !== 'loop' || ps.includes(r)) continue;
      let sum = 0;
      for (const a of loops) {
        const ko = keyOff(a, r), to = tempoOff(a, r);
        if (!keyOk(ko) || to == null) { sum = Infinity; break; }
        sum += (ko ? ko.cost : 6) + to + clash(a, r) + (ko && !ko.free && !named(r) ? 0.25 : 0);
      }
      p.m = Math.exp(-sum / loops.length / 1.2);
    }
  } else {
    ensureZ();
    const zs = ps.filter((r) => r._z);
    const kind = ps.every((r) => r._kind === ps[0]._kind) ? ps[0]._kind : null;
    const N = pts.length, sum = new Float32Array(N);
    for (const a of zs) {
      const d = new Float32Array(N), A = a._z;
      for (let i = 0; i < N; i++) { const z = pts[i].r._z; d[i] = z ? zdist(A, z) : Infinity; }
      // the usual distance, from every 32nd one
      const some = d.filter((v, i) => i % Math.max(1, N >> 10) === 0 && v < Infinity).sort();
      const med = some[some.length >> 1] || 1;
      for (let i = 0; i < N; i++) sum[i] += d[i] / med;
    }
    let order = [];
    const mine = new Set(ps);
    if (zs.length) for (let i = 0; i < N; i++) { const r = pts[i].r; if (sum[i] < Infinity && (!kind || r._kind === kind) && !mine.has(r)) order.push(i); }
    const of = order.length;
    // only the closest quarter can matter unless the key rules most of them out: sorting all of it is slow
    if (of > 4000 && map.maxShift >= 6) { const some = Float32Array.from(order.filter((_, i) => i % (of >> 10) === 0), (i) => sum[i]).sort(), cut = some[some.length >> 2]; order = order.filter((i) => sum[i] <= cut); }
    order.sort((x, y) => sum[x] - sum[y]);
    // the key check is the slow part: only the closest ones get it, in order, until they'd be too faint
    const scale = Math.max(8, of * 0.04);
    let k = 0;
    for (const i of order) {
      const f = Math.exp(-k / scale);
      if (f <= 0.02) break;
      if (!ps.every((a) => keyOk(keyOff(a, pts[i].r)))) continue;
      pts[i].m = f; k++;
    }
  }
  for (const r of ps) map.ptOf.get(r).m = 1;
  return true;
}

function setAnchor(r) {
  map.anchor = r;
  map.step = -1;
  relist();
}
function relist() {
  const a = map.anchor;
  map.list = !a ? [] : map.tab === 'similar' ? similarTo(a) : fitsWith(a);
  if (!a) map.fit = new Map();
  if (map.solo) soloLayout(true);
  renderSide();
  drawMap();
}

// ---------- webgl for the dots, bubbles and islands, a 2d canvas on top for lines, rings and labels ----------
const gl = canvas.getContext('webgl', { antialias: !PHONE, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
const DOT = 0.12; // a dot's width in world units (they sit 0.2 apart)
const FOV = (50 * Math.PI) / 180;

function program(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}
// everything that lives on the graphics card. made again if the card resets (a game, a driver update, sleep): without
// that the map stays a white box
let dotProg, bubProg, flatProg, dl, bl, fl, dotBuf, matchBuf, bubBuf, discBuf;
const RIM = 96;
// dots: beads (a loop is a ring), sized by distance. mt = how well it matches the picks, -1 = nothing picked
const DOT_GL = [`
attribute vec3 pos; attribute vec3 col; attribute float mt; attribute float ring;
uniform mat4 mvp; uniform float px; uniform float dpr;
varying vec3 vCol; varying float vM; varying float vRing; varying float vBig;
void main() {
  gl_Position = mvp * vec4(pos, 1.0);
  float m = max(mt, 0.0);
  float s = px / gl_Position.w * (mt < 0.0 ? 1.0 : mix(0.75, 1.3, m));
  gl_PointSize = clamp(s, (mt < 0.0 ? 1.7 : mix(1.4, 8.0, m)) * dpr, 46.0 * dpr);
  vCol = col; vM = mt; vRing = ring * smoothstep(5.0, 8.0, gl_PointSize / dpr); vBig = smoothstep(5.0, 11.0, gl_PointSize / dpr);
}`, `
precision mediump float;
varying vec3 vCol; varying float vM; varying float vRing; varying float vBig;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.82, 1.0, d)) * mix(1.0, smoothstep(0.42, 0.56, d), vRing);
  vec3 hue = vCol;
  if (vM >= 0.0) {
    // a poor match sinks into the backdrop, a good one keeps its colour, the best light up
    a *= mix(0.26, 1.0, smoothstep(0.0, 0.5, vM));
    hue = mix(vec3(0.34, 0.50, 0.62), vCol, smoothstep(0.0, 0.35, vM));
    hue = mix(hue, vec3(1.0), 0.22 * smoothstep(0.6, 1.0, vM));
  }
  // a glass bead: darker rim, light pooling at the bottom, a glint up top. only once it's big enough to see
  float bead = vBig * (1.0 - vRing);
  hue *= 1.0 - 0.36 * d * d * bead;
  hue += vCol * 0.35 * bead * smoothstep(0.42, 0.0, length((gl_PointCoord - vec2(0.5, 0.82)) * vec2(0.8, 1.5)));
  hue = mix(hue, vec3(1.0), 0.8 * bead * smoothstep(0.24, 0.10, length((gl_PointCoord - vec2(0.5, 0.24)) * vec2(0.62, 1.3))));
  if (a < 0.004) discard;
  gl_FragColor = vec4(hue * a, a);
}`];
// bubbles: a rim in the type's colour, a glossy cap, clear in the middle. they fade away as you get inside one
const BUB_GL = [`
attribute vec4 pos; attribute vec4 col;
uniform mat4 mvp; uniform float px; uniform float dpr; uniform float dim;
varying vec3 vCol; varying float vA; varying float vPx;
void main() {
  gl_Position = mvp * vec4(pos.xyz, 1.0);
  float s = px * pos.w * 2.0 / gl_Position.w;
  gl_PointSize = min(s, 1000.0);
  float r = s / dpr;
  vA = smoothstep(5.0, 16.0, r) * mix(1.0, 0.3, smoothstep(170.0, 420.0, r)) * (1.0 - smoothstep(700.0, 960.0, s)) * dim;
  vA = max(vA, col.a * (1.0 - smoothstep(700.0, 960.0, s)));
  vCol = mix(col.rgb, vec3(1.0), col.a * 0.35); vPx = r;
}`, `
precision mediump float;
varying vec3 vCol; varying float vA; varying float vPx;
void main() {
  vec2 q = (gl_PointCoord - 0.5) * 2.0;
  float d = length(q), soft = 3.0 / max(vPx, 6.0);
  if (d > 1.0 || vA < 0.01) discard;
  float edge = 1.0 - smoothstep(1.0 - soft, 1.0, d);
  float rim = smoothstep(0.72, 1.0, d);
  float cap = smoothstep(1.0, 0.75, length((q - vec2(0.0, -0.47)) * vec2(1.35, 2.35))) * (0.55 - 0.6 * (q.y + 0.47));
  float pool = smoothstep(1.0, 0.2, length((q - vec2(0.0, 0.72)) * vec2(1.1, 2.2)));
  vec3 c = vCol * (0.07 + 0.62 * rim * rim + 0.20 * pool) + vec3(0.85, 0.97, 1.0) * (0.26 * max(cap, 0.0) + 0.22 * rim * rim * smoothstep(0.2, -0.9, q.y));
  float a = 0.05 + 0.5 * rim * rim + 0.10 * pool + 0.16 * max(cap, 0.0);
  gl_FragColor = vec4(c, a) * edge * vA;
}`];
const FLAT_GL = [`
attribute vec3 pos; uniform mat4 mvp; uniform vec4 at; varying float vD;
void main() { vD = length(pos.xz); gl_Position = mvp * vec4(pos * at.w + at.xyz, 1.0); }`, `
precision mediump float; uniform vec4 col; uniform float line; varying float vD;
void main() { gl_FragColor = col * mix(0.35 + 0.65 * vD * vD, 1.0, line); }`];
const locs = (p, as, us) => Object.fromEntries([...as.map((k) => [k, gl.getAttribLocation(p, k)]), ...us.map((k) => [k, gl.getUniformLocation(p, k)])]);
function glInit() {
  dotProg = program(...DOT_GL); bubProg = program(...BUB_GL); flatProg = program(...FLAT_GL);
  dl = locs(dotProg, ['pos', 'col', 'mt', 'ring'], ['mvp', 'px', 'dpr']);
  bl = locs(bubProg, ['pos', 'col'], ['mvp', 'px', 'dpr', 'dim']);
  fl = locs(flatProg, ['pos'], ['mvp', 'at', 'col', 'line']);
  [dotBuf, matchBuf, bubBuf, discBuf] = [0, 0, 0, 0].map(() => gl.createBuffer());
  const v = [0, 0, 0];
  for (let i = 0; i <= RIM; i++) v.push(Math.cos((i / RIM) * 2 * Math.PI), 0, Math.sin((i / RIM) * 2 * Math.PI));
  gl.bindBuffer(gl.ARRAY_BUFFER, discBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
}
if (!gl.isContextLost()) glInit();
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.style.visibility = 'hidden'; });
canvas.addEventListener('webglcontextrestored', () => { glInit(); upload(); uploadBubbles(); canvas.style.visibility = ''; drawMap(); });

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const RGB = {};
const rgbOf = (r) => { const c = colorOf(r); return RGB[c] || (RGB[c] = hex(c)); };
let dotCount = 0, dotData = new Float32Array(0), matchData = new Float32Array(0);
function upload() {
  const k = map.pts.length;
  if (dotData.length < k * 7) dotData = new Float32Array(k * 7);
  for (let i = 0, o = 0; i < k; i++) {
    const p = map.pts[i], c = rgbOf(p.r);
    dotData[o++] = p.x; dotData[o++] = p.y; dotData[o++] = p.z; dotData[o++] = c[0]; dotData[o++] = c[1]; dotData[o++] = c[2]; dotData[o++] = isLoop(p.r) ? 1 : 0;
  }
  dotCount = k;
  if (gl.isContextLost()) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  gl.bufferData(gl.ARRAY_BUFFER, dotData.subarray(0, k * 7), gl.DYNAMIC_DRAW);
  dotCount = k;
  uploadMatch();
}
function uploadMatch() {
  if (gl.isContextLost()) return;
  const k = map.pts.length;
  if (matchData.length < k) matchData = new Float32Array(k);
  for (let i = 0; i < k; i++) { const m = map.pts[i].m; matchData[i] = m == null ? -1 : m; }
  gl.bindBuffer(gl.ARRAY_BUFFER, matchBuf);
  gl.bufferData(gl.ARRAY_BUFFER, matchData.subarray(0, k), gl.DYNAMIC_DRAW);
}
function uploadBubbles() {
  if (gl.isContextLost()) return;
  const a = new Float32Array(map.cells.length * 8);
  map.cells.forEach((c, i) => { const k = RGB[COLORS[c.sound] || COLORS.none] || hex(COLORS[c.sound] || COLORS.none); a.set([c.x, c.y + c.R * 0.1, c.z, c.R, k[0], k[1], k[2], c === map.hoverCell ? 1 : 0], i * 8); });
  gl.bindBuffer(gl.ARRAY_BUFFER, bubBuf);
  gl.bufferData(gl.ARRAY_BUFFER, a, gl.DYNAMIC_DRAW);
}

// ---------- camera ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function eye() {
  const { yaw, pitch, dist, t } = map.cam;
  return [t[0] + dist * Math.cos(pitch) * Math.sin(yaw), t[1] + dist * Math.sin(pitch), t[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
}
// column-major, like webgl wants
function matrix(w, h) {
  const e = eye(), t = map.cam.t;
  const z = unit(sub(e, t)), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  const view = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot3(x, e), -dot3(y, e), -dot3(z, e), 1];
  const f = 1 / Math.tan(FOV / 2), near = 0.05, far = 600;
  const proj = [f / (w / h), 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k]; m[c * 4 + r] = s; }
  return { m, right: x, up: y };
}
// the camera stays on the sounds: what it looks at can't leave them, it can't back off further than a bit past seeing
// all of it, and it always looks down at them (from the side they'd hide each other)
const NEAR = 1.3;
const HOMEP = 0.98;
const maxDist = () => (map.solo ? 7 : map.homeDist * 1.08);
const tilt = (v) => Math.max(0.6, Math.min(1.5, v));
function inBox(t) {
  const m = map.solo ? map.chartAt : [0, 0, 0], R = map.solo ? 2.2 : map.R, x = t[0] - m[0], z = t[2] - m[2], d = Math.hypot(x, z), k = d > R ? R / d : 1;
  return [m[0] + x * k, Math.max(m[1] - 0.6, Math.min(m[1] + 0.6, t[1])), m[2] + z * k];
}
// how far back to stand so something R wide fills this much of the shorter side
const distFor = (R, part) => { const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1; return Math.max(NEAR, (h * R) / (Math.tan(FOV / 2) * part * Math.min(w, h))); };
// a smooth move of the camera (centring on a dot, going home)
let anim = null;
function moveCam(to, ms = 520) {
  const from = { ...map.cam, t: [...map.cam.t] };
  anim = { from, to: { ...from, ...to }, t0: performance.now(), ms };
  glide = null; spin = null;
  drawMap();
}
// glide: the camera eases towards where the wheel sent it. spin: an orbit flick carries on and slows down
let glide = null, spin = null, lastFrame = 0;
function stepGlide(now) {
  const dt = Math.min(64, Math.max(1, now - (lastFrame || now - 16)));
  lastFrame = now;
  let moving = false;
  if (glide) {
    const k = 1 - Math.exp(-dt / 70);
    map.cam.dist += (glide.dist - map.cam.dist) * k;
    map.cam.t = map.cam.t.map((v, i) => v + (glide.t[i] - v) * k);
    if (Math.abs(glide.dist - map.cam.dist) < 1e-4 * glide.dist && glide.t.every((v, i) => Math.abs(v - map.cam.t[i]) < 1e-4)) glide = null;
    else moving = true;
  }
  if (spin && !drag) {
    map.cam.yaw -= spin.yaw * dt;
    map.cam.pitch = tilt(map.cam.pitch + spin.pitch * dt);
    const d = Math.exp(-dt / 180);
    spin.yaw *= d; spin.pitch *= d;
    if (Math.abs(spin.yaw) + Math.abs(spin.pitch) < 2e-5) spin = null; else moving = true;
  }
  return moving;
}
// points moving between the cloud and the star chart
let tw = null;
function tween(items, toK, ms = 700) {
  tw = { items, t0: performance.now(), ms, fromK: map.soloK, toK };
  drawMap();
}
function stepTween(now) {
  if (!tw) return false;
  const k = Math.min(1, (now - tw.t0) / tw.ms), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  for (const { p, f, t } of tw.items) { p.x = f[0] + (t[0] - f[0]) * e; p.y = f[1] + (t[1] - f[1]) * e; p.z = f[2] + (t[2] - f[2]) * e; }
  map.soloK = tw.fromK + (tw.toK - tw.fromK) * e;
  upload();
  if (k >= 1) tw = null;
  return !!tw;
}
function stepAnim(now) {
  if (!anim) return false;
  const k = Math.min(1, (now - anim.t0) / anim.ms), e = k * k * k * (k * (k * 6 - 15) + 10);
  const { from, to } = anim;
  map.cam = { yaw: from.yaw + (to.yaw - from.yaw) * e, pitch: from.pitch + (to.pitch - from.pitch) * e, dist: from.dist + (to.dist - from.dist) * e, t: from.t.map((v, i) => v + (to.t[i] - v) * e) };
  if (k >= 1) anim = null;
  return !!anim;
}
// home: all of it in view, from the usual angle
function home() {
  if (map.solo) { soloCam(); return; }
  setHome();
  // turned the short way round, however many times it's been spun
  moveCam({ yaw: Math.round(map.cam.yaw / (2 * Math.PI)) * 2 * Math.PI, pitch: HOMEP, t: [0, 0, 0], dist: map.homeDist });
}
// the closest the camera can stand (at the usual angle) with every island on screen
function setHome() {
  const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, f = 1 / Math.tan(FOV / 2), s = Math.sin(HOMEP), c = Math.cos(HOMEP);
  const top = 1 - (2 * (PHONE ? 50 : 62)) / h, side = 0.96, low = 1 - (2 * (PHONE ? 20 : 40)) / h;
  const fits = (d) => map.isles.every((i) => {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI, x = i.x + Math.cos(a) * i.R, z = i.z + Math.sin(a) * i.R;
      const cw = d - z * c, y = -z * s; // looking at the middle from the front
      if (cw < 0.1 || (Math.abs(x) * f * h) / w / cw > side || (y * f) / cw > top || (-y * f) / cw > low) return false;
    }
    return true;
  });
  let lo = NEAR * 1.6, hi = 500;
  if (map.isles.length && !fits(lo)) { for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; } lo = hi; }
  map.homeDist = lo;
}
// the map got wider or narrower (the side panel, the window). seeing all of it stays seeing all of it, and a picked
// sound stays on screen
function refit(w, h) {
  if (!map.cloud.length || map.solo) return;
  const at = anim ? anim.to : glide || map.cam, all = Math.abs(at.dist / map.homeDist - 1) < 0.01 && Math.hypot(at.t[0], at.t[2]) < map.R * 0.02;
  setHome();
  if (all) { if (Math.abs(map.homeDist / at.dist - 1) > 0.002) moveCam({ t: [0, 0, 0], dist: map.homeDist }, 240); return; }
  const p = !anim && map.anchor && map.ptOf.get(map.anchor), q = p && proj(p.x, p.y, p.z);
  if (p && (!q || q[0] < 30 || q[0] > w - 30 || q[1] < 30 || q[1] > h - 30)) centerOn(map.anchor);
}
// move so r sits in the middle, close enough to click round it
function centerOn(r) {
  const p = map.ptOf.get(r);
  if (p) moveCam({ t: [p.x, p.y, p.z], dist: Math.min(map.cam.dist, 3.4) });
}
// into a bubble. from far out an island first, so it's never a jump into nowhere
function goIn(c) {
  const small = screenR(c.x, c.y, c.z, c.R) < (PHONE ? 17 : 12) && map.isles.length > 1;
  const to = small ? c.isle : c;
  moveCam({ t: [to.x, small ? 0 : c.y, to.z], dist: distFor(to.R, small ? 0.92 : 0.74), pitch: small ? HOMEP : 1.12 }, 620);
}

// ---------- which samples, where ----------
function mapRefilter() {
  const now = performance.now();
  let born = 0;
  for (const r of state.all) {
    if (!spotOf(r) || known.has(r.id)) continue;
    known.add(r.id);
    // staggered, so a batch shimmers in rather than all at once. no more than 400 at a time
    if (knownInit && born < 400) { r._born = now + Math.random() * 1400; born++; }
  }
  knownInit = true;
  const all = [];
  // the same sounds as last time (a new sort order, a lock): everything stays put
  let sig = (map.layout ? 7 : 0);
  for (const r of state.view) { const s = spotOf(r); if (s) { all.push({ r, u: s[0], v: s[1] }); sig = (sig + (r._n || (r._n = Math.floor(Math.random() * 2 ** 40)))) % 2 ** 50; } }
  if (sig !== map.sig || all.length !== map.cloud.length) {
    const first = !map.cloud.length, wasR = map.R;
    map.sig = sig;
    // high to low: the middle 96% of what's shown
    const brs = all.filter((p) => p.r.br != null).map((p) => p.r.br).sort((a, b) => a - b);
    const lo = brs.length ? brs[Math.floor(brs.length * 0.02)] : 0, hi = brs.length ? brs[Math.floor(brs.length * 0.98)] : 1;
    for (const p of all) p.h = p.r.br == null ? 0.5 : Math.min(1, Math.max(0, (p.r.br - lo) / (hi - lo || 1)));
    const got = spread(all, canvas.clientHeight > canvas.clientWidth);
    map.cells = got.cells; map.isles = got.isles; map.R = got.R;
    for (const c of map.cells) c.label = cellLabel(c);
    for (const p of all) { p.x = p.cx; p.y = p.cy; p.z = p.cz; p.r._pt = p; }
    map.cloud = all;
    map.ptOf = new Map(all.map((p) => [p.r, p]));
    map.pts = all;
    map.hover = null; map.hoverCell = null; fieldKey = '';
    uploadBubbles();
    setHome();
    tw = null;
    map.soloK = map.solo ? 1 : 0;
    // what's shown changed size: go look at all of it, unless a sound's picked and still there
    if (!first && !map.solo && Math.abs(wasR - map.R) > wasR * 0.02) { const pa = map.anchor && map.ptOf.get(map.anchor); if (pa) centerOn(map.anchor); else home(); }
    if (first && !map.solo) { anim = null; map.cam = { yaw: 0, pitch: HOMEP, dist: map.homeDist, t: [0, 0, 0] }; }
    if (map.solo) soloLayout(false); else upload();
  }
  map.favs = map.cloud.filter((p) => p.r.fav);
  map.born = map.cloud.filter((p) => p.r._born);
  // the anchor's list follows the filters
  if (map.anchor && state.mode === 'map') { map.list = map.tab === 'similar' ? similarTo(map.anchor) : fitsWith(map.anchor); renderSide(); if (map.solo) soloLayout(false); }
  mapStatus();
  drawMap();
}
// a bubble of loops says its tempo and key when most of it shares them
function cellLabel(c) {
  if (c.kind !== 'loop' || c.pts.length < 3) return '';
  const b = c.pts.map((p) => p.r.bpm).filter(Boolean).sort((x, y) => x - y), out = [];
  if (b.length > c.pts.length * 0.6) { const lo = Math.round(b[Math.floor(b.length * 0.1)]), hi = Math.round(b[Math.floor(b.length * 0.9)]); if (hi - lo <= 14) out.push(lo === hi ? String(lo) : lo + '–' + hi); }
  const k = {};
  for (const p of c.pts) if (p.r.key) { const s = fmtKey(p.r); k[s] = (k[s] || 0) + 1; }
  const top = Object.entries(k).sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] > c.pts.length * 0.5) out.push(top[0]);
  return out.join(' · ');
}

// ---------- solo: the anchor and its list as a star chart ----------
// the anchor sits in the middle. angle = the key's place on the camelot wheel (circle of fifths), the
// anchor's own key straight ahead, so keys that mix well sit side by side (a one-shot's note goes round by
// semitones instead). distance out = how far off: matches = semitones + tempo (the rings are 1, 2, 3, 4),
// similar = sound distance. height = high / low, same as the cloud. samples without a key keep the
// direction they lie in from the anchor in the cloud. lines = the shortest tree joining them all
const fifthsOf = (k) => ((Keys.pitchClass(k.key) + (k.scale === 'minor' ? 3 : 0)) * 7) % 12;
const ringR = (c) => Math.min(2.25, 0.34 + c * 0.42);
function chart(set) {
  const [pa, ...rest] = set;
  const t = keyOf(pa.r);
  const fa = t && t.scale ? fifthsOf(t) : null;
  const at = map.chartAt = [pa.cx, pa.cy, pa.cz]; // the chart opens where the anchor already is
  pa.hx = at[0]; pa.hy = at[1]; pa.hz = at[2];
  const costs = rest.map((p) => { const f = map.fit.get(p.r); return f ? f.cost : 0; });
  let toR = ringR;
  if (map.tab === 'similar') { const lo = Math.min(...costs), hi = Math.max(...costs); toR = (c) => 0.4 + ((c - lo) / (hi - lo || 1)) * 1.7; }
  const slotOf = (r) => {
    if (fa != null && r.key && r.scale) return (fifthsOf({ key: r.key, scale: r.scale }) - fa + 12) % 12;
    if (t && !t.scale && r.key && !r.scale) return (Keys.pitchClass(r.key) - Keys.pitchClass(t.key) + 12) % 12;
    return null;
  };
  const place = (p, ang, R) => { p.hx = at[0] + Math.sin(ang) * R; p.hz = at[2] - Math.cos(ang) * R; p.hy = at[1] + (p.h - pa.h) * 0.8; };
  const groups = new Map();
  rest.forEach((p, i) => {
    p._c = costs[i];
    const s = slotOf(p.r);
    if (s == null) { const dx = p.cx - pa.cx, dz = p.cz - pa.cz; place(p, Math.atan2(dx, -dz), toR(p._c)); return; }
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(p);
  });
  // several in one slot fan out across it (best fit in the middle), a little in and out so they don't line up
  for (const [s, g] of groups) {
    g.sort((x, y) => x._c - y._c);
    const span = (Math.min(28, 7 * (g.length - 1)) * Math.PI) / 180;
    g.forEach((p, j) => {
      const side = j % 2 ? 1 : -1, step = Math.ceil(j / 2);
      const off = g.length > 1 ? (side * step * span) / g.length : 0;
      place(p, (s * Math.PI) / 6 + off, toR(p._c) + ((j % 3) - 1) * 0.03);
    });
  }
  // no two stars on top of each other
  for (let it = 0; it < 60; it++) for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) {
    const p = set[i], q = set[j], want = i ? 0.2 : 0.4, dx = q.hx - p.hx || 1e-3 * (j + 1), dz = q.hz - p.hz, d = Math.hypot(dx, dz);
    if (d >= want) continue;
    const k = (want - d) / d / (i ? 2 : 1);
    q.hx += dx * k; q.hz += dz * k;
    if (i) { p.hx -= dx * k; p.hz -= dz * k; }
  }
  // constellation lines: prim's minimum spanning tree from the anchor
  const nn = set.length, inT = new Array(nn).fill(false), best = new Array(nn).fill(Infinity), par = new Array(nn).fill(-1);
  best[0] = 0;
  map.edges = [];
  for (let it = 0; it < nn; it++) {
    let u = -1;
    for (let i = 0; i < nn; i++) if (!inT[i] && (u < 0 || best[i] < best[u])) u = i;
    inT[u] = true;
    if (par[u] >= 0) map.edges.push([par[u], u]);
    for (let v = 0; v < nn; v++) {
      if (inT[v]) continue;
      const p = set[u], q = set[v];
      const d = (p.hx - q.hx) ** 2 + (p.hy - q.hy) ** 2 + (p.hz - q.hz) ** 2;
      if (d < best[v]) { best[v] = d; par[v] = u; }
    }
  }
}
function soloCam() { moveCam({ t: [...map.chartAt], dist: Math.max(5.4, distFor(2.5, 0.98)), pitch: 0.95 }, 700); }
// lay out (or re-lay out) the star chart. animate = move there from where they are
function soloLayout(animate) {
  const pa = map.anchor && map.ptOf.get(map.anchor);
  if (!pa) { soloOff(); return; }
  const wasAt = map.chartAt;
  const set = [pa, ...map.list.map((r) => map.ptOf.get(r)).filter(Boolean)];
  chart(set);
  if (wasAt && map.soloK > 0.5 && Math.hypot(wasAt[0] - map.chartAt[0], wasAt[2] - map.chartAt[2]) > 0.01) soloCam();
  const before = new Set(map.pts === map.cloud ? [] : map.pts);
  map.pts = set;
  if (animate) tween(set.map((p) => ({ p, f: before.has(p) ? [p.x, p.y, p.z] : [p.cx, p.cy, p.cz], t: [p.hx, p.hy, p.hz] })), 1);
  else { for (const p of set) { p.x = p.hx; p.y = p.hy; p.z = p.hz; } map.soloK = 1; upload(); }
}
function soloOn() {
  if (map.solo || !map.anchor || !map.ptOf.get(map.anchor)) return;
  map.solo = true;
  soloLayout(true);
  soloCam();
  renderSide();
}
function soloOff() {
  if (!map.solo) return;
  map.solo = false;
  const was = map.pts;
  map.pts = map.cloud;
  tween(was.map((p) => ({ p, f: [p.x, p.y, p.z], t: [p.cx, p.cy, p.cz] })), 0);
  if (map.anchor) centerOn(map.anchor); else home();
  renderSide();
}
const toggleSolo = () => { clearHover(); if (map.solo) soloOff(); else soloOn(); };

// ---------- drawing ----------
let drawQueued = false;
function drawMap() {
  if (state.mode !== 'map' || drawQueued) return;
  drawQueued = true;
  requestAnimationFrame((now) => {
    drawQueued = false;
    if (lastMouse) { const e = lastMouse; lastMouse = null; hover(e); }
    const a = stepAnim(now), b = stepTween(now), c = stepGlide(now);
    paint(now);
    if (a || b || c || map.solo || map.flaring || jam) drawMap(); else lastFrame = 0;
  });
}
let pxScale = 1; // css px per world unit at distance 1
let VM = new Float32Array(16), VW = 1, VH = 1; // the last painted view
const soloSize = () => 1 + 0.15 * map.soloK;
const matchSize = (p) => (p.m == null || p.m < 0 ? 1 : 0.75 + 0.55 * p.m);
// a dot's radius on screen, the same as the shader draws it
const radiusOf = (p) => Math.max(p.m == null || p.m < 0 ? 0.85 : 0.7 + 3.3 * p.m, Math.min(23, ((pxScale * DOT * soloSize()) / p.w / 2) * matchSize(p)));
// where a spot is on screen: [x, y, distance]
const proj = (x, y, z) => {
  const m = VM, cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw < 0.06) return null;
  return [(((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw) * 0.5 + 0.5) * VW, (0.5 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / cw) * 0.5) * VH, cw];
};
const place2 = (p) => { const q = proj(p.x, p.y, p.z); if (q) { p.sx = q[0]; p.sy = q[1]; p.w = q[2]; } else p.w = 0; return p; };
const screenR = (x, y, z, R) => { const q = proj(x, y, z); return q ? (pxScale * R) / q[2] : 0; };
function paint(now = performance.now()) {
  const dpr = Math.min(PHONE ? 2 : 3, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || gl.isContextLost()) return;
  for (const c of [canvas, over]) if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const { m } = matrix(w, h);
  const sized = VW !== w || VH !== h;
  VM = m; VW = w; VH = h;
  pxScale = h / 2 / Math.tan(FOV / 2);
  if (sized) refit(w, h);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  if (matchField()) uploadMatch();
  const cloudK = 1 - map.soloK, picked = map.anchor && map.ptOf.has(map.anchor) ? 0.45 : 1;
  const attr = (l, size, stride, off) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); };
  // islands: pools of their colour's light
  if (cloudK > 0.01) {
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(fl.mvp, false, m);
    gl.bindBuffer(gl.ARRAY_BUFFER, discBuf);
    attr(fl.pos, 3, 0, 0);
    for (const i of map.isles) {
      const c = RGB[COLORS[i.sound] || COLORS.none] || hex(COLORS[i.sound] || COLORS.none);
      // once you're on one its edge is off screen: no need for its light
      const near = 1 - Math.min(1, Math.max(0, screenR(i.x, 0, i.z, i.R) / Math.max(w, h) - 0.5) / 0.35);
      if (near <= 0) continue;
      const put = (al, line) => { gl.uniform4f(fl.col, c[0] * al, c[1] * al, c[2] * al, al * 0.8); gl.uniform1f(fl.line, line); };
      gl.uniform4f(fl.at, i.x, -0.1, i.z, i.R);
      put(0.13 * cloudK * picked * near, 0); gl.drawArrays(gl.TRIANGLE_FAN, 0, RIM + 2);
      put(0.4 * cloudK * picked * near, 1); gl.drawArrays(gl.LINE_STRIP, 1, RIM + 1);
    }
    gl.disableVertexAttribArray(fl.pos);
  }
  // dots
  gl.useProgram(dotProg);
  gl.uniformMatrix4fv(dl.mvp, false, m);
  gl.uniform1f(dl.px, pxScale * DOT * soloSize() * dpr);
  gl.uniform1f(dl.dpr, dpr);
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  attr(dl.pos, 3, 28, 0); attr(dl.col, 3, 28, 12); attr(dl.ring, 1, 28, 24);
  gl.bindBuffer(gl.ARRAY_BUFFER, matchBuf);
  attr(dl.mt, 1, 0, 0);
  gl.drawArrays(gl.POINTS, 0, dotCount);
  for (const l of [dl.pos, dl.col, dl.mt, dl.ring]) gl.disableVertexAttribArray(l);
  // bubbles
  if (cloudK > 0.01 && map.cells.length) {
    gl.useProgram(bubProg);
    gl.uniformMatrix4fv(bl.mvp, false, m);
    gl.uniform1f(bl.px, pxScale * dpr); gl.uniform1f(bl.dpr, dpr); gl.uniform1f(bl.dim, cloudK * picked);
    gl.bindBuffer(gl.ARRAY_BUFFER, bubBuf);
    attr(bl.pos, 4, 32, 0); attr(bl.col, 4, 32, 16);
    gl.drawArrays(gl.POINTS, 0, map.cells.length);
    gl.disableVertexAttribArray(bl.pos); gl.disableVertexAttribArray(bl.col);
  }

  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, w, h);
  if (map.soloK < 0.5) names(w, h);

  // stars flying into (or out of) the star chart leave a short trail
  if (tw) {
    g2.save();
    g2.lineCap = 'round';
    for (const { p } of tw.items) {
      if (!place2(p).w) continue;
      const tr = p.trail || (p.trail = []);
      tr.push(p.sx, p.sy);
      if (tr.length > 18) tr.splice(0, 2);
      if (tr.length < 4) continue;
      const c = colorOf(p.r);
      const grad = g2.createLinearGradient(tr[0], tr[1], p.sx, p.sy);
      grad.addColorStop(0, c + '00'); grad.addColorStop(1, c + '70');
      g2.strokeStyle = grad;
      g2.lineWidth = Math.max(1, radiusOf(p) * 0.6);
      g2.beginPath(); g2.moveTo(tr[0], tr[1]);
      for (let i = 2; i < tr.length; i += 2) g2.lineTo(tr[i], tr[i + 1]);
      g2.stroke();
    }
    g2.restore();
    map.trails = tw.items;
  } else if (map.trails) { for (const { p } of map.trails) p.trail = null; map.trails = null; }
  // new sounds arriving (measured during a scan): a thin ring going out
  if (map.born.length) {
    g2.save();
    map.born = map.born.filter((p) => {
      const t = (now - p.r._born) / 1500;
      if (t >= 1) { p.r._born = 0; return false; }
      if (t < 0 || !place2(p).w) return true;
      g2.globalAlpha = (1 - t) ** 2;
      g2.strokeStyle = colorOf(p.r); g2.lineWidth = 1.5;
      g2.beginPath(); g2.arc(p.sx, p.sy, radiusOf(p) + 4 + t * 26, 0, Math.PI * 2); g2.stroke();
      return true;
    });
    g2.restore();
  }
  map.flaring = map.born.length;

  // in solo only the chart's own dots are there
  const chartSet = map.pts === map.cloud ? null : new Set(map.pts);
  const at = (r) => { const p = map.ptOf.get(r); return p && (!chartSet || chartSet.has(p)) && place2(p).w ? p : null; };
  const a = map.anchor;
  const pa = a && at(a);
  if (chartSet) for (const p of map.pts) place2(p);
  if (pa && map.soloK > 0.01) drawChart(pa);
  // the top picks glow in their own colour, the best ones most
  if (pa) {
    g2.save();
    g2.globalCompositeOperation = 'lighter';
    [a, ...map.list.slice(0, 16)].forEach((r, i) => {
      const q = at(r);
      if (!q) return;
      const R = radiusOf(q) * (map.solo ? 1.5 : i ? 2 : 2.6) + 8, c = colorOf(r);
      const glow = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, R);
      glow.addColorStop(0, c + (i < 9 ? 'b0' : '60')); glow.addColorStop(0.4, c + (i < 9 ? '48' : '22')); glow.addColorStop(1, c + '00');
      g2.fillStyle = glow;
      g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.fill();
    });
    g2.restore();
  }
  // lines from the anchor to its list: the closest matches brightest
  if (pa && map.soloK < 0.01) {
    map.list.forEach((r, i) => {
      const q = at(r);
      if (!q) return;
      g2.strokeStyle = `rgba(170, 236, 244, ${i < 8 ? 0.42 : i < 16 ? 0.2 : 0.09})`;
      g2.lineWidth = i < 8 ? 1.6 : 1;
      g2.beginPath(); g2.moveTo(pa.sx, pa.sy); g2.lineTo(q.sx, q.sy); g2.stroke();
    });
  }
  if (!map.solo) map.list.forEach((r, i) => {
    const q = at(r);
    if (!q) return;
    const rad = radiusOf(q);
    dot2(q, r, rad);
    g2.globalAlpha = i < 8 ? 0.9 : i < 16 ? 0.5 : 0.25;
    g2.strokeStyle = colorOf(r);
    g2.lineWidth = i < 8 ? 1.6 : 1.1;
    g2.beginPath(); g2.arc(q.sx, q.sy, rad + 3, 0, Math.PI * 2); g2.stroke();
    g2.globalAlpha = 1;
  });
  // favourites: a gold ring
  g2.strokeStyle = '#ffd45e'; g2.lineWidth = 1.5;
  g2.beginPath();
  for (const p of map.favs) {
    if ((chartSet && !chartSet.has(p)) || !p.r.fav || !place2(p).w) continue;
    const rad = radiusOf(p) + 2.5;
    g2.moveTo(p.sx + rad, p.sy); g2.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
  }
  g2.stroke();
  // selection, anchor, playing, hover
  if (state.sel.size < 2000) for (const id of state.sel) {
    const q = at(state.byId.get(id));
    if (!q) continue;
    g2.strokeStyle = HOT; g2.lineWidth = 2.5;
    g2.beginPath(); g2.arc(q.sx, q.sy, radiusOf(q) + 6, 0, Math.PI * 2); g2.stroke();
  }
  if (pa) {
    const rad = radiusOf(pa) + 2;
    dot2(pa, a, rad);
    reticle(pa, rad, map.solo ? now / 1000 : 0.4, w);
  }
  const pp = state.playingId && at(state.byId.get(state.playingId));
  if (pp) { g2.strokeStyle = HOT; g2.lineWidth = 1.5; g2.setLineDash([3, 3]); g2.beginPath(); g2.arc(pp.sx, pp.sy, radiusOf(pp) + 12, 0, Math.PI * 2); g2.stroke(); g2.setLineDash([]); }
  drawJam(g2, at);
  const hv = map.hover && at(map.hover);
  if (hv) {
    const R = radiusOf(hv) + 4;
    g2.strokeStyle = '#f0fbff'; g2.lineWidth = 2;
    g2.beginPath(); g2.arc(hv.sx, hv.sy, R, 0, Math.PI * 2); g2.stroke();
  }
}
// island names from far out, a loop bubble's tempo and key from closer
function names(w, h) {
  const k = (map.anchor && map.ptOf.has(map.anchor) ? 0.55 : 1) * (1 - 2 * map.soloK);
  g2.save();
  g2.textAlign = 'center';
  g2.shadowColor = 'rgba(4, 18, 40, .8)'; g2.shadowBlur = 6;
  const took = []; // a bubble's name that would sit on another name isn't drawn
  for (const i of map.isles) {
    const q = proj(i.x, 0, i.z), R = q ? (pxScale * i.R) / q[2] : 0;
    if (!q || R > Math.max(w, h) * 0.75) continue;
    const back = proj(i.x + Math.sin(map.cam.yaw) * -i.R, 0, i.z - Math.cos(map.cam.yaw) * i.R);
    if (!back) continue;
    const y = Math.max(PHONE ? 26 : 58, back[1] - 9);
    if (y > q[1]) continue;
    g2.globalAlpha = k;
    g2.font = `400 ${R > 90 ? 14 : 11}px Michroma, Archivo, sans-serif`;
    g2.fillStyle = '#eaf8fb';
    g2.fillText(i.sound, back[0], y);
    took.push([back[0], y, g2.measureText(i.sound).width / 2]);
  }
  g2.font = '600 11.5px Archivo, sans-serif';
  for (const c of map.cells) {
    if (!c.label) continue;
    const q = proj(c.x, c.y, c.z);
    if (!q || q[0] < 0 || q[0] > w || q[1] < 0 || q[1] > h) continue;
    const R = (pxScale * c.R) / q[2];
    if (R < 34) continue;
    const half = g2.measureText(c.label).width / 2 + 4, ly = q[1] - R - 3;
    if (took.some(([x, y, hw]) => Math.abs(x - q[0]) < hw + half && Math.abs(y - ly) < 14)) continue;
    took.push([q[0], ly, half]);
    g2.globalAlpha = k * Math.min(1, (R - 34) / 14) * 0.95;
    g2.fillStyle = '#d6eef6';
    g2.fillText(c.label, q[0], q[1] - R - 3);
  }
  g2.restore();
}

// a dot on the overlay: solid for a one-shot, a ring for a loop
function dot2(q, r, rad) {
  g2.beginPath(); g2.arc(q.sx, q.sy, rad, 0, Math.PI * 2);
  if (isLoop(r)) { g2.strokeStyle = colorOf(r); g2.lineWidth = Math.max(1.5, rad * 0.45); g2.stroke(); }
  else {
    g2.fillStyle = colorOf(r); g2.fill();
    if (rad <= 3) return;
    // the same glass bead the shader draws
    const c = colorOf(r), gr = g2.createRadialGradient(q.sx, q.sy, rad * 0.3, q.sx, q.sy, rad);
    gr.addColorStop(0, 'rgba(6, 26, 52, 0)'); gr.addColorStop(1, 'rgba(6, 26, 52, .38)');
    g2.fillStyle = gr; g2.fill();
    g2.fillStyle = c; g2.globalAlpha *= 0.6; g2.beginPath(); g2.ellipse(q.sx, q.sy + rad * 0.55, rad * 0.55, rad * 0.3, 0, 0, Math.PI * 2); g2.fill(); g2.globalAlpha /= 0.6;
    g2.fillStyle = 'rgba(255, 255, 255, .78)'; g2.beginPath(); g2.ellipse(q.sx, q.sy - rad * 0.52, rad * 0.5, rad * 0.26, 0, 0, Math.PI * 2); g2.fill();
  }
}
// the anchor's sight: two turning rings with gaps, four ticks, and a tag with its name, key and bpm
function reticle(p, rad, t, w) {
  const R = rad + 11;
  g2.save();
  g2.translate(p.sx, p.sy);
  g2.lineWidth = 1.6;
  g2.strokeStyle = 'rgba(124, 240, 216, .95)';
  g2.rotate(t * 0.7);
  for (let i = 0; i < 3; i++) { g2.beginPath(); g2.arc(0, 0, R, (i * 2 * Math.PI) / 3 + 0.25, ((i + 1) * 2 * Math.PI) / 3 - 0.25); g2.stroke(); }
  g2.rotate(-t * 1.4);
  g2.lineWidth = 1; g2.strokeStyle = 'rgba(222,242,242, .6)';
  g2.setLineDash([2, 5]); g2.beginPath(); g2.arc(0, 0, R + 7, 0, Math.PI * 2); g2.stroke(); g2.setLineDash([]);
  g2.rotate(t * 0.7);
  g2.strokeStyle = 'rgba(124, 240, 216, .9)'; g2.lineWidth = 1.4;
  for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; g2.beginPath(); g2.moveTo(Math.cos(a) * (R + 11), Math.sin(a) * (R + 11)); g2.lineTo(Math.cos(a) * (R + 19), Math.sin(a) * (R + 19)); g2.stroke(); }
  g2.restore();
  // tag: up and to the right, flipped left near the edge
  const r = p.r;
  const name = r.name.replace(/\.[^.]+$/, '');
  const line1 = name.length > 34 ? name.slice(0, 33) + '…' : name;
  const line2 = [r.bpm && fmtBpmShown(r) + ' bpm', keyNow(r), r._sound].filter(Boolean).join(' · ');
  g2.font = '600 12px Archivo, sans-serif';
  const tw2 = Math.max(g2.measureText(line1).width, g2.measureText(line2).width) + 24;
  const flip = p.sx + R + 40 + tw2 > w;
  const ex = p.sx + (flip ? -1 : 1) * (R + 26), ey = p.sy - R - 18;
  const bx = flip ? ex - tw2 : ex;
  g2.strokeStyle = 'rgba(124, 240, 216, .8)'; g2.lineWidth = 1;
  g2.beginPath(); g2.moveTo(p.sx + (flip ? -1 : 1) * (R * 0.72), p.sy - R * 0.72); g2.lineTo(ex + (flip ? -12 : 12), ey - 4); g2.stroke();
  g2.fillStyle = 'rgba(10, 38, 66, .92)';
  g2.beginPath(); g2.roundRect(bx, ey - 42, tw2, 38, 14); g2.fill(); g2.stroke();
  g2.fillStyle = '#e4f4f3'; g2.fillText(line1, bx + 12, ey - 26);
  g2.fillStyle = 'rgba(170, 208, 226, .95)'; g2.fillText(line2, bx + 12, ey - 11);
}

// solo: the wheel (rings, key names round the edge), the constellation lines and the brightest stars' names
function drawChart(pa) {
  const k = map.soloK;
  const a = map.anchor, t = keyOf(a);
  const [ox, y, oz] = map.chartAt;
  const ring = (R, style, dash) => {
    g2.strokeStyle = style; g2.setLineDash(dash || []);
    g2.beginPath();
    let first = true;
    for (let i = 0; i <= 96; i++) {
      const ang = (i / 96) * Math.PI * 2, q = proj(ox + Math.sin(ang) * R, y, oz - Math.cos(ang) * R);
      if (!q) { first = true; continue; }
      if (first) g2.moveTo(q[0], q[1]); else g2.lineTo(q[0], q[1]);
      first = false;
    }
    g2.stroke(); g2.setLineDash([]);
  };
  g2.lineWidth = 1;
  const rings = map.tab === 'similar' ? [0.97, 1.53, 2.1] : [1, 2, 3, 4].map(ringR);
  rings.forEach((R, i) => ring(R, `rgba(150, 210, 236, ${(0.32 - i * 0.05) * k})`, i % 2 ? [3, 6] : null));
  // spokes for the 12 slots, and their names
  g2.font = '600 11px Archivo, sans-serif';
  g2.textAlign = 'center';
  const outer = map.tab === 'similar' ? 2.1 : ringR(4);
  for (let s = 0; s < 12; s++) {
    const ang = (s * Math.PI) / 6;
    const q0 = proj(ox + Math.sin(ang) * 0.2, y, oz - Math.cos(ang) * 0.2), q1 = proj(ox + Math.sin(ang) * outer, y, oz - Math.cos(ang) * outer);
    if (q0 && q1) { g2.strokeStyle = `rgba(150, 210, 236, ${0.12 * k})`; g2.beginPath(); g2.moveTo(q0[0], q0[1]); g2.lineTo(q1[0], q1[1]); g2.stroke(); }
    if (!t) continue;
    const ql = proj(ox + Math.sin(ang) * (outer + 0.22), y, oz - Math.cos(ang) * (outer + 0.22));
    if (!ql) continue;
    let label;
    if (t.scale) {
      const f = (fifthsOf(t) + s) % 12, maj = (f * 7) % 12;
      const num = ((f + 7) % 12) + 1;
      label = t.scale === 'minor' ? `${num}A ${fmtKey({ key: Keys.PITCHES[(maj + 9) % 12], scale: 'minor' })}` : `${num}B ${fmtKey({ key: Keys.PITCHES[maj], scale: 'major' })}`;
    } else label = Keys.PITCHES[(Keys.pitchClass(t.key) + s) % 12];
    g2.fillStyle = s === 0 ? `rgba(124, 240, 216, ${k})` : s === 1 || s === 11 ? `rgba(222,242,242, ${0.85 * k})` : `rgba(170, 208, 226, ${0.6 * k})`;
    g2.fillText(label, ql[0], ql[1]);
  }
  // ring numbers (matches: how far off)
  if (map.tab !== 'similar') [1, 2, 3, 4].forEach((c) => { const q = proj(ox + 0.06, y, oz - ringR(c) + 0.02); if (q) { g2.fillStyle = `rgba(170, 208, 226, ${0.7 * k})`; g2.fillText(String(c), q[0] + 8, q[1] - 3); } });
  g2.textAlign = 'left';
  // constellation: thin lines
  if (map.solo && map.pts.length > 1) {
    for (const [wid, col] of [[1, `rgba(222,242,242, ${0.6 * k})`]]) {
      g2.lineWidth = wid; g2.strokeStyle = col;
      g2.beginPath();
      for (const [i, j] of map.edges) {
        const p = map.pts[i], q = map.pts[j];
        if (!p || !q || !p.w || !q.w) continue;
        g2.moveTo(p.sx, p.sy); g2.lineTo(q.sx, q.sy);
      }
      g2.stroke();
    }
    // names of the best 8
    if (k > 0.9) {
      g2.font = '500 11px Archivo, sans-serif';
      const taken = []; // label boxes so far: one that would overlap is left out
      map.list.slice(0, 8).forEach((r, i) => {
        const p = map.ptOf.get(r);
        if (!p || !p.w || !map.pts.includes(p)) return;
        const nm = r.name.replace(/\.[^.]+$/, '');
        const f = map.fit.get(r);
        const off = f && f.key ? offText(f.key) : '';
        const text = (nm.length > 24 ? nm.slice(0, 23) + '…' : nm) + (off ? '  ' + off : '');
        const bx = p.sx + radiusOf(p) + 7, by = p.sy - 8, bw = g2.measureText(text).width, bh = 15;
        if (taken.some((b) => bx < b[0] + b[2] && bx + bw > b[0] && by < b[1] + b[3] && by + bh > b[1])) return;
        taken.push([bx, by, bw, bh]);
        g2.fillStyle = i === map.step ? HOT : 'rgba(222,242,242, .85)';
        g2.fillText(text, bx, p.sy + 4);
      });
    }
  }
}
// how far off, short: "0", "5th", "+2", "5th −1", and what the key lock moves it by
function offText(ko) {
  if (!ko || ko.free) return '';
  const bits = [];
  if (ko.moved) bits.push('lock ' + fmtSemis(ko.moved));
  if (ko.fifth) bits.push('5th' + (ko.shift ? ' ' + fmtSemis(ko.shift) : ''));
  else if (ko.shift || !ko.moved) bits.push(ko.shift ? fmtSemis(ko.shift) : '0');
  return bits.join(' ');
}

// the dot under the pointer: the closest on screen. only once dots are big enough to aim at (before that the bubble is
// the thing to click). looks through the bubbles near the pointer, not every dot
function hit(x, y, slop = 4) {
  let best = null, bd = Infinity;
  const test = (p) => {
    if (!place2(p).w) return;
    const r = radiusOf(p);
    if (r < (PHONE ? 5 : 3.4) && !(p.m > 0.5)) return;
    const d = (p.sx - x) ** 2 + (p.sy - y) ** 2;
    if (d < (r + slop) ** 2 && d < bd) { bd = d; best = p; }
  };
  if (map.pts !== map.cloud) { map.pts.forEach(test); return best; }
  for (const c of map.cells) {
    const q = proj(c.x, c.y, c.z);
    if (!q) continue;
    const R = (pxScale * c.R) / q[2] + slop + 24;
    if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < R * R) c.pts.forEach(test);
  }
  return best;
}
// the bubble under the pointer, unless you're already inside it
function hitCell(x, y) {
  if (map.pts !== map.cloud) return null;
  let best = null, bd = Infinity;
  for (const c of map.cells) {
    const q = proj(c.x, c.y + c.R * 0.1, c.z);
    if (!q) continue;
    const R = (pxScale * c.R) / q[2], d = Math.hypot(q[0] - x, q[1] - y);
    if (R < Math.min(VW, VH) * 0.26 && d < R + (PHONE ? 10 : 3) && d < bd) { bd = d; best = c; }
  }
  return best;
}
// the spot on the map's floor under the pointer
function ground(x, y) {
  const { right, up } = matrix(VW, VH), e = eye(), f = unit(sub(map.cam.t, e)), k = Math.tan(FOV / 2);
  const a = ((x / VW) * 2 - 1) * k * (VW / VH), b = (1 - (y / VH) * 2) * k;
  const d = f.map((v, i) => v + right[i] * a + up[i] * b);
  if (d[1] > -0.05) return null;
  const s = (map.cam.t[1] - e[1]) / d[1];
  return s > 0 && s < 500 ? [e[0] + d[0] * s, map.cam.t[1], e[2] + d[2] * s] : null;
}

// ---------- side panel ----------
function renderSide() {
  const a = map.anchor;
  $('#side').hidden = !a;
  $('#legend').hidden = map.solo; // the wheel's own names are down there
  const solo = $('#soloBtn');
  solo.classList.toggle('on', map.solo);
  solo.disabled = !a || !map.ptOf.get(a);
  document.querySelectorAll('#sideTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === map.tab));
  let empty = '';
  if (a && !map.list.length) {
    if (map.tab === 'fits' && a._kind !== 'loop') empty = 'only loops have matches';
    else if (map.tab === 'fits') empty = !targetBpm() && !a.bpm ? 'needs a bpm' : 'nothing matches';
    else empty = a._z ? 'nothing close' : 'not scanned yet';
  }
  $('#sideEmpty').textContent = empty;
  $('#sideEmpty').hidden = !empty;
  const rows = map.list.map((r, i) => {
    const d = document.createElement('div');
    d.className = 'srow' + (i === map.step ? ' on' : '') + (state.playingId === r.id ? ' playing' : '');
    d.draggable = true;
    d.dataset.i = i;
    d.innerHTML = '<span class="dot"></span><span class="sname"></span><span class="sbpm"></span><span class="skey"></span>';
    d.children[0].style.setProperty('--c', colorOf(r));
    d.children[0].classList.toggle('ring', isLoop(r));
    // names in a pack often start the same: cut from the left so the end shows
    d.children[1].textContent = '\u200e' + (r.fav ? '★ ' : '') + r.name.replace(/\.[^.]+$/, '') + '\u200e';
    d.children[1].title = r.name + '\n' + r.folder;
    d.children[2].textContent = fmtBpmShown(r);
    d.children[3].textContent = keyNow(r);
    d.children[3].classList.toggle('moved', keyNow(r) !== fmtKeyShown(r));
    return d;
  });
  $('#sideList').replaceChildren(...rows);
  if (a) fitSide();
  const on = $('#sideList').children[map.step];
  if (on) on.scrollIntoView({ block: 'nearest' });
}
$('#sideTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  map.tab = b.dataset.tab;
  map.step = -1;
  relist();
});
// the side list's width: drag its left edge (remembered)
const side = $('#side');
// at most what leaves the map 340 px
let sideWas = '';
function setSideW(w) { const want = w + '|' + innerWidth; if (want === sideWas) return; sideWas = want; side.style.width = Math.round(Math.max(260, Math.min(Math.max(260, $('#mapView').clientWidth - 340), w))) + 'px'; }
// wide enough to read the longest name in it. it only ever grows, so the map doesn't jump around as you click
const ruler = document.createElement('canvas').getContext('2d');
let sideWant = 0;
function fitSide() {
  ruler.font = '450 13px Archivo, sans-serif';
  let w = 0;
  for (const r of map.list) w = Math.max(w, ruler.measureText((r.fav ? '★ ' : '') + r.name.replace(/\.[^.]+$/, '')).width);
  sideWant = Math.max(sideWant, state.prefs.sideW || 0, Math.ceil(w) + 172); // 172 = dot, bpm, key, gaps, scrollbar
  setSideW(sideWant);
}
$('#sideGrip').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const right = side.getBoundingClientRect().right;
  $('#sideGrip').classList.add('on');
  const move = (ev) => { setSideW(right - ev.clientX); drawMap(); };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    $('#sideGrip').classList.remove('on');
    state.prefs.sideW = sideWant = side.offsetWidth;
    savePrefs();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});
$('#maxShift').addEventListener('change', (e) => { map.maxShift = state.prefs.maxShift = +e.target.value; savePrefs(); map.step = -1; relist(); });
$('#soloBtn').addEventListener('click', () => toggleSolo());
$('#sideList').addEventListener('mousedown', (e) => {
  const el = e.target.closest('.srow');
  if (!el || e.button !== 0) return;
  stepTo(+el.dataset.i);
});
$('#sideList').addEventListener('dblclick', (e) => { const el = e.target.closest('.srow'); if (el) setAnchor(map.list[+el.dataset.i]); });
$('#sideList').addEventListener('dragstart', (e) => {
  e.preventDefault();
  const el = e.target.closest('.srow');
  if (el) dragOut([map.list[+el.dataset.i]]);
});
$('#sideList').addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.srow');
  if (!el) return;
  const r = map.list[+el.dataset.i];
  pickOnly(r);
  rowMenu(r);
});
$('#rebuildMap').addEventListener('click', async () => {
  const st = activeSetup();
  if (!(st && st.layout ? await window.shelf.setupLayout(st.name, setupIds(st), true) : await window.shelf.rebuildMap())) return;
  map.progress = 'laying out…';
  mapStatus();
});

function mapStatus() {
  $('#mapNote').textContent = state.scanning ? '' : map.progress;
  $('#mapNote').hidden = !$('#mapNote').textContent;
  renderEmpty();
}

// ---------- picking + playing ----------
// select one sample without the list's cursor/range logic
function pickOnly(r) {
  state.sel.clear(); state.sel.add(r.id); state.cur = r;
  const i = state.view.indexOf(r);
  if (i >= 0) { state.cursor = i; state.rangeStart = i; }
}
function audition(r) {
  pickOnly(r);
  play(r, { toggle: false });
  drawMap();
}
function stepTo(i) {
  if (!map.list.length) return;
  map.step = Math.max(0, Math.min(map.list.length - 1, i));
  audition(map.list[map.step]);
  renderSide();
}
// called by play(): what got played goes on the history (unless we're walking the history)
let walking = false;
function mapPlayed(r) {
  if (walking) return;
  if (map.history[map.hpos] === r.id) return;
  map.history = map.history.slice(0, map.hpos + 1);
  map.history.push(r.id);
  if (map.history.length > 200) map.history.shift();
  map.hpos = map.history.length - 1;
}
function walk(d) {
  const i = map.hpos + d;
  const r = state.byId.get(map.history[i]);
  if (!r) return;
  map.hpos = i;
  walking = true;
  if (state.mode === 'map') audition(r);
  else { const at = state.view.indexOf(r); if (at >= 0) { select(at); scrollTo(at); } play(r, { toggle: false }); }
  walking = false;
  map.step = map.list.indexOf(r);
  if (state.mode === 'map') renderSide();
}

// a click on empty space: lets go of the picked sound, the selection and the folder, so every colour is back
function letGo() {
  const d = state.filt.dirs;
  if (!map.anchor && !state.sel.size && !d.size) return;
  state.sel.clear();
  setAnchor(null);
  if (d.size) { d.clear(); refilter(); } else render();
}

// ---------- mouse and touch ----------
let drag = null; // { mode: 'sweep'|'orbit'|'pan', x, y, moved, last, p, at }
let lastMouse = null; // looked at once per frame, however often the mouse reports
const touches = new Map();
let pinch = null, holdT = 0;
const spotOn = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
canvas.addEventListener('pointerdown', (e) => {
  const [x, y] = spotOn(e), touch = e.pointerType !== 'mouse';
  if (touch) {
    e.preventDefault();
    touches.set(e.pointerId, [x, y]);
    canvas.setPointerCapture(e.pointerId);
    clearTimeout(holdT);
    if (touches.size === 2) { drag = null; pinch = pinchNow(); anim = null; glide = null; spin = null; return; }
    if (touches.size > 2) return;
  }
  const p = hit(x, y, touch ? 12 : 4);
  if (e.button === 0 && !touch && addKey(e) && p) {
    // ctrl+drag (cmd+drag on a mac) a dot drags it (or the selection it's in) out to the daw
    if (!state.sel.has(p.r.id)) { pickOnly(p.r); drawMap(); }
    canvas.draggable = true;
    return;
  }
  canvas.draggable = false;
  anim = null; spin = null; glide = null;
  // alt / option + drag does the same as right drag, for trackpads
  if (e.button === 2 || (e.button === 0 && e.altKey)) { drag = { mode: 'orbit', x, y, moved: false, p }; e.preventDefault(); return; }
  if (e.button === 1) e.preventDefault(); else if (e.button !== 0) return;
  // a click that only closes a menu or the settings doesn't let go of anything
  const menu = !$('#settings').hidden || [...document.querySelectorAll('.pop')].some((el) => !el.hidden);
  drag = { mode: p && !touch && e.button === 0 ? 'sweep' : 'pan', touch, x, y, x0: x, y0: y, moved: false, last: p && p.r, p, empty: !p && !e.shiftKey && !menu && e.button === 0, at: ground(x, y) };
  if (touch) { if (p) holdT = setTimeout(() => { if (drag && !drag.moved && drag.p) { drag = null; pickOnly(p.r); drawMap(); rowMenu(p.r); } }, 480); return; }
  if (p && drag.mode === 'sweep') {
    if (e.shiftKey) { state.sel.has(p.r.id) ? state.sel.delete(p.r.id) : state.sel.add(p.r.id); drawMap(); return; }
    clearHover();
    setAnchor(p.r);
    audition(p.r);
  }
});
canvas.addEventListener('dragstart', (e) => {
  e.preventDefault();
  dragOut([...state.sel].map((id) => state.byId.get(id)));
  canvas.draggable = false;
});
const pinchNow = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, a: Math.atan2(b[1] - a[1], b[0] - a[0]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };
window.addEventListener('pointermove', (e) => {
  if (state.mode !== 'map') return;
  if (e.pointerType !== 'mouse') {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, spotOn(e));
  }
  if (!drag && !pinch && e.target !== canvas && !map.hover && !map.hoverCell) return;
  lastMouse = { x: spotOn(e)[0], y: spotOn(e)[1], on: e.target === canvas, add: addKey(e), touch: e.pointerType !== 'mouse' };
  drawMap();
});
// once a frame: what the newest pointer position means
function hover(e) {
  const { x, y } = e;
  if (pinch) {
    if (touches.size < 2) return;
    const q = pinchNow(), was = pinch;
    const g = ground(was.x, was.y);
    zoomAt(was.d / q.d, g, true);
    let turn = q.a - was.a; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    map.cam.yaw += turn;
    const g1 = ground(was.x, was.y), g2n = ground(q.x, q.y);
    if (g1 && g2n) map.cam.t = inBox(map.cam.t.map((v, i) => v + g1[i] - g2n[i]));
    pinch = q;
    return;
  }
  if (drag) {
    const dx = x - drag.x, dy = y - drag.y;
    if (!drag.moved && Math.abs(x - (drag.x0 ?? drag.x)) + Math.abs(y - (drag.y0 ?? drag.y)) > (drag.touch ? 9 : 3)) { drag.moved = true; clearTimeout(holdT); }
    if (drag.mode === 'orbit') {
      map.cam.yaw -= dx * 0.006;
      map.cam.pitch = tilt(map.cam.pitch + dy * 0.006);
      // how fast it's turning, smoothed: let go mid-move and it carries on
      const t = performance.now(), dt = Math.max(1, t - (drag.t || t - 16));
      drag.vy = 0.6 * (drag.vy || 0) + 0.4 * ((dx * 0.006) / dt);
      drag.vp = 0.6 * (drag.vp || 0) + 0.4 * ((-dy * 0.006) / dt);
      drag.t = t;
      drag.x = x; drag.y = y;
      return;
    }
    if (drag.mode === 'pan') {
      // the spot you grabbed stays under the pointer
      const g = drag.moved && ground(x, y);
      if (g && drag.at) map.cam.t = inBox(map.cam.t.map((v, i) => v + drag.at[i] - g[i]));
      if (drag.moved) { canvas.style.cursor = 'grabbing'; clearHover(); }
      return;
    }
    // sweep: every new dot it passes plays, the newest cuts the last
    const p = hit(x, y);
    if (p && p.r !== drag.last) { drag.last = p.r; audition(p.r); }
  }
  if (!e.on || e.touch) { clearHover(); return; }
  const p = hit(x, y), r = p && p.r, c = r || drag ? null : hitCell(x, y);
  canvas.style.cursor = r ? (e.add ? 'grab' : 'pointer') : c ? 'pointer' : 'default';
  map.hover = r;
  if (c !== map.hoverCell) { map.hoverCell = c; uploadBubbles(); }
  if ((!r && !c) || r === map.anchor) { tip.hidden = true; return; } // the anchor has its own tag
  tip.hidden = false;
  if (tip._of !== (r || c)) {
    tip._of = r || c;
    const name = document.createElement('b'), info = document.createElement('div');
    if (r) { name.textContent = r.name; info.textContent = [r._kind === 'loop' ? 'loop' : 'one-shot', r._sound, r.bpm && fmtBpmShown(r) + ' bpm', keyNow(r)].filter(Boolean).join(' · '); }
    else { name.textContent = n(c.pts.length) + ' ' + (c.sound === 'other' ? '' : c.sound + ' ') + (c.kind === 'loop' ? 'loops' : 'one-shots'); info.textContent = c.label; }
    tip.replaceChildren(name, info);
    tip._w = tip.offsetWidth; tip._h = tip.offsetHeight;
  }
  tip.style.transform = `translate(${Math.round(Math.min(x + 14, VW - tip._w - 6))}px, ${Math.round(Math.max(4, y - tip._h - 10))}px)`;
}
function clearHover() {
  tip.hidden = true; map.hover = null; tip._of = null;
  if (map.hoverCell) { map.hoverCell = null; uploadBubbles(); }
}
function letUp(e) {
  if (e.pointerType !== 'mouse') {
    touches.delete(e.pointerId);
    clearTimeout(holdT);
    if (pinch) { if (!touches.size) pinch = null; drag = null; return; }
  }
  if (!drag) return;
  if (lastMouse) { const m = lastMouse; lastMouse = null; hover(m); }
  const d = drag;
  drag = null;
  canvas.draggable = false;
  canvas.style.cursor = 'default';
  if (e.type === 'pointercancel') return;
  if (d.touch && !d.moved && d.p) { setAnchor(d.p.r); audition(d.p.r); return; }
  if (d.empty && !d.moved) {
    const c = hitCell(d.x0, d.y0);
    if (c) { clearHover(); goIn(c); } else letGo();
    return;
  }
  // a sweep ends on the last sound it played: that's the new anchor
  if (d.mode === 'sweep' && d.moved && d.last && d.last !== map.anchor) setAnchor(d.last);
  if (d.mode === 'orbit' && d.moved && performance.now() - (d.t || 0) < 60 && Math.abs(d.vy || 0) + Math.abs(d.vp || 0) > 2e-4) { spin = { yaw: d.vy, pitch: -d.vp }; drawMap(); }
  // right-click without dragging on a dot = the usual menu
  if (d.mode === 'orbit' && !d.moved && e.button === 2 && d.p) { pickOnly(d.p.r); drawMap(); rowMenu(d.p.r); }
}
window.addEventListener('pointerup', letUp);
window.addEventListener('pointercancel', letUp);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerleave', () => { if (!drag) { lastMouse = null; clearHover(); drawMap(); } });
// zoom, with the spot under the pointer staying put. backing off heads for the middle, so all the way out is always
// the whole map, centred
function zoomAt(k, g, now) {
  if (!glide) glide = { dist: map.cam.dist, t: [...map.cam.t] };
  const was = glide.dist;
  glide.dist = Math.max(NEAR, Math.min(maxDist(), was * k));
  if (glide.dist > was) { const mid = map.solo ? map.chartAt : [0, 0, 0], f = Math.min(1, (glide.dist - was) / Math.max(1e-6, maxDist() - was)); glide.t = glide.t.map((v, i) => v + (mid[i] - v) * f); }
  else if (g) { const f = 1 - glide.dist / was; glide.t = inBox(glide.t.map((v, i) => v + (g[i] - v) * f)); }
  if (now) { map.cam.dist = glide.dist; map.cam.t = glide.t; glide = null; }
  drawMap();
}
canvas.addEventListener('wheel', (e) => { e.preventDefault(); anim = null; zoomAt(Math.exp(e.deltaY * 0.0016), ground(e.offsetX, e.offsetY)); }, { passive: false });
$('#recenter').addEventListener('click', () => { if (map.solo) soloOff(); home(); });
canvas.addEventListener('dblclick', (e) => { const p = hit(e.offsetX, e.offsetY); if (p) centerOn(p.r); });
window.addEventListener('resize', () => { if (map.anchor) setSideW(sideWant); drawMap(); });

// ---------- keys (only while the map shows) ----------
function mapKey(e) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!map.anchor) { const r = state.byId.get([...state.sel][0]); if (r) setAnchor(r); else return true; }
    const d = (e.key === 'ArrowDown' ? 1 : -1) * (e.shiftKey ? 5 : 1);
    stepTo(map.step < 0 && d < 0 ? 0 : map.step + d);
    return true;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); walk(e.key === 'ArrowLeft' ? -1 : 1); return true; }
  if (e.key.toLowerCase() === 's' && !addKey(e) && !e.altKey) { e.preventDefault(); toggleSolo(); return true; }
  if (e.key === 'Enter') {
    e.preventDefault();
    const r = map.list[map.step] || state.byId.get([...state.sel][0]);
    if (r) setAnchor(r);
    return true;
  }
  return false;
}

// ---------- switching views ----------
function setMode(mode) {
  state.mode = mode;
  document.body.classList.toggle('mapmode', mode === 'map');
  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
  tip.hidden = true;
  if (mode === 'map') {
    // the list's pick becomes the anchor
    if (!map.anchor) { const r = state.byId.get([...state.sel][0]); if (r) map.anchor = r; }
    mapRefilter();
    if (map.anchor) relist(); else renderSide();
  } else {
    render();
    if (state.cursor >= 0) scrollTo(state.cursor);
  }
}
$('#viewSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === state.mode) return;
  setMode(b.dataset.v);
  state.prefs.view = state.mode;
  window.shelf.setPrefs(state.prefs);
});

// positions arrive from the layout worker
window.shelf.on('map:progress', (m) => {
  if (/^map broke/.test(m.what)) { map.progress = ''; progDone('map'); setStatus(m.what); mapStatus(); return; }
  map.progress = m.what + (m.pct != null ? ` ${m.pct}%` : '');
  // during a scan the bar belongs to the scan, the map just fills in
  if (state.scanning) { map.progress = ''; return; }
  progSet('map:' + m.what, m.what, m.pct != null ? m.pct / 100 : null);
  mapStatus();
});
// heights come in batches while the worker measures
window.shelf.on('map:br', (br) => {
  for (const [id, v] of Object.entries(br)) { const r = state.byId.get(id); if (r) r.br = v; }
});
window.shelf.on('map:done', (m) => {
  for (const [id, v] of Object.entries(m.br || {})) { const r = state.byId.get(id); if (r) r.br = v; }
  map.progress = '';
  map.sig = null; // spots, heights or types changed: lay it out again
  progDone('map');
  if (m.setup) {
    // a setup's own map: only matters if it's the one that's loaded
    const st = activeSetup();
    const fresh = st && st.name === m.setup;
    if (fresh) { st.pos = m.pos; map.layout = m.pos; }
    if (state.mode === 'map') mapRefilter(); else mapStatus();
    return;
  }
  const was = new Map(map.cloud.map((p) => [p.r, [p.x, p.y, p.z]]));
  for (const r of state.all) {
    const p = m.pos[r.id];
    if (p) { r.mx = p[0]; r.my = p[1]; }
    r.soundGuess = m.sound[r.id];
    r._sound = hearSound(r);
  }
  map.progress = '';
  if (state.mode !== 'map') { mapStatus(); return; }
  mapRefilter();
  // stars that got a new spot glide there
  if (map.solo || !was.size) return;
  const moved = map.cloud.filter((p) => was.has(p.r) && Math.hypot(p.x - was.get(p.r)[0], p.y - was.get(p.r)[1], p.z - was.get(p.r)[2]) > 0.02);
  if (moved.length) tween(moved.map((p) => ({ p, f: was.get(p.r), t: [p.cx, p.cy, p.cz] })), 0);
});
