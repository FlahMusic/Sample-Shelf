/* global addKey, state, Keys, play, stop, select, scrollTo, fmtBpm, fmtBpmShown, fmtKey, fmtKeyShown, fmtSemis, xposeFor, rateFor, savePrefs, n, rowMenu, dragOut, hearSound, guessed, COLORS, SOUND_NAMES, toggleSound, HOT, keyNow, playsIn, activeSetup, setupIds, progSet, progDone, setStatus */
// map view, in 3d: every shown sample placed by how it sounds. across the floor = the sound model's
// neighbours (umap), height = how high or low it sounds (spectral centroid, lib/bright.js). every star is
// evenly lit until something's picked: then brightness = how well it matches the picks, with contour lines
// of that on the floor (see matchField()). same filters, selection, locks and preview as the list.
// click a dot = it becomes the anchor, lines go to its list: similar (by sound) or matches (by key + bpm).
// solo = only the anchor and its list, laid out as a star chart round it (see chart()).
// up/down steps through it, shift = 5. left/right = back/forward through what you played.
// drag on empty space = move the map, drag off a dot = sweep (plays what it passes). ctrl+drag (cmd on a mac) a dot = drag it out. right drag (or
// alt + drag) = orbit, middle (or shift + right) drag = pan, wheel = zoom towards the pointer, double-click = centre on it.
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
  homeDist: 4, homeT: [0, 0, 0],
  history: [],
  hpos: -1,
  zDirty: true,
  progress: '',
  layout: null, // the active setup's own spots { id: [x, y] }, or null = the whole shelf's
  cam: { yaw: 0.6, pitch: 0.42, dist: 4, t: [0, 0, 0] },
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
  for (const r of state.all) if (r.feat) r._z = Float32Array.from(r.feat);
}
const zdist = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) { const d = a[k] - b[k]; s += d * d; } return s; };

// ---------- the two lists ----------
// the key or note to compare by: the played key with major/minor, or a one-shot's note
const keyOf = (r) => playsIn(r);
const wrap12 = (s) => { const d = ((s % 12) + 12) % 12; return d > 5 ? d - 12 : d; };
// how far r's key is from the key the anchor plays in, in semitones. 0 = the same key or its relative.
// landing a fifth away (next on the camelot wheel) also works, for half a step more. under the key lock,
// what the lock moves a loop by counts too: a loop moved +1 is a closer fit than one moved +6.
// FREE = the anchor has no key (nothing to go by), null = r has none
const FREE = { shift: 0, moved: 0, cost: 0, fifth: false, free: true };
function keyOff(a, r) {
  const t = keyOf(a);
  if (!t) return FREE;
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
  if (state.prefs.sync) return r.bpm ? 12 * Math.abs(Math.log2(rateFor(r))) : 12;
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
    const ko = keyOff(a, r);
    if (!keyOk(ko)) continue;
    const d = zdist(a._z, r._z);
    if (best.length < K) { best.push([d, r, ko]); if (best.length === K) best.sort((x, y) => x[0] - y[0]); }
    else if (d < best[K - 1][0]) { best[K - 1] = [d, r, ko]; best.sort((x, y) => x[0] - y[0]); }
  }
  return best.sort((x, y) => x[0] - y[0]).map(([d, r, ko]) => { map.fit.set(r, { key: ko, cost: d }); return r; });
}
// matches: loops that would play together with a loop anchor, by key and bpm (not by sound).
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
    const cost = (ko ? ko.cost : 6) + to;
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
// tempo = 1, a semitone off about 0.4. the floor gets contour lines of it, smoothed (see contours())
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
  const key = [ps.map((r) => r.id).join(','), map.tab, map.maxShift, map.cloud.length, map.layout ? 1 : 0, pr.sync, pr.syncBpm, pr.lockKey, pr.lockRoot, pr.lockScale, pr.transpose].join('|');
  if (key === fieldKey) return false;
  fieldKey = key;
  const pts = map.cloud;
  for (const c of map.contours || []) gl.deleteBuffer(c.buf);
  map.contours = null;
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
        sum += (ko ? ko.cost : 6) + to + (ko && !ko.free && !named(r) ? 0.25 : 0);
      }
      p.m = Math.exp(-sum / loops.length / 1.2);
    }
  } else {
    ensureZ();
    const zs = ps.filter((r) => r._z);
    const kind = ps.every((r) => r._kind === ps[0]._kind) ? ps[0]._kind : null;
    const sum = new Float64Array(pts.length);
    for (const a of zs) {
      const d = new Float64Array(pts.length);
      for (let i = 0; i < pts.length; i++) d[i] = pts[i].r._z ? zdist(a._z, pts[i].r._z) : Infinity;
      const fin = d.filter(Number.isFinite).sort();
      const med = fin[fin.length >> 1] || 1;
      for (let i = 0; i < pts.length; i++) sum[i] += d[i] / med;
    }
    const order = [];
    if (zs.length) for (let i = 0; i < pts.length; i++) {
      const r = pts[i].r;
      if (Number.isFinite(sum[i]) && !ps.includes(r) && (!kind || r._kind === kind)) order.push(i);
    }
    order.sort((x, y) => sum[x] - sum[y]);
    // the key check is the slow part: only the closest ones get it, in order, until they'd be too faint
    const scale = Math.max(8, order.length * 0.04);
    let k = 0;
    for (const i of order) {
      const f = Math.exp(-k / scale);
      if (f <= 0.02) break;
      if (!ps.every((a) => keyOk(keyOff(a, pts[i].r)))) continue;
      pts[i].m = f; k++;
    }
  }
  map.contours = contours(pts);
  for (const r of ps) map.ptOf.get(r).m = 1;
  map.fieldT = performance.now();
  return true;
}
// contour lines of the match field over the floor: every sample's m spread round its spot (a gaussian), so
// the field is how much good match sits there (not the picks themselves), scaled so its peak is 1. then marching squares at four
// levels. -> [{ v, buf, n }], innermost (highest) first
const GRID = 96;
const LEVELS = [0.7, 0.45, 0.25, 0.1];
// which cell edges a level crosses, by which corners are above it (a = 8, b = 4, c = 2, d = 1;
// a b on top, d c below). edges: 0 top, 1 right, 2 bottom, 3 left
const MS = [[], [3, 2], [2, 1], [3, 1], [0, 1], [3, 0, 2, 1], [0, 2], [3, 0], [3, 0], [0, 2], [0, 1, 3, 2], [0, 1], [3, 1], [1, 2], [3, 2], []];
function contours(pts) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.cx); x1 = Math.max(x1, p.cx); z0 = Math.min(z0, p.cz); z1 = Math.max(z1, p.cz); }
  if (!(x1 > x0) || !(z1 > z0)) return null;
  const pad = 0.2;
  x0 -= pad; z0 -= pad;
  const G = GRID, cs = (Math.max(x1 - x0, z1 - z0) + pad) / (G - 1);
  const f = new Float32Array(G * G);
  const R = 7, s2 = 2 * 2.6 * 2.6;
  for (const p of pts) {
    const m = p.m;
    if (!(m > 0)) continue;
    const gx = (p.cx - x0) / cs, gz = (p.cz - z0) / cs, ix = Math.round(gx), iz = Math.round(gz);
    for (let dz = -R; dz <= R; dz++) {
      const j = iz + dz;
      if (j < 0 || j >= G) continue;
      for (let dx = -R; dx <= R; dx++) {
        const i = ix + dx;
        if (i < 0 || i >= G) continue;
        f[j * G + i] += m * Math.exp(-((i - gx) ** 2 + (j - gz) ** 2) / s2);
      }
    }
  }
  let top = 0;
  for (const v of f) top = Math.max(top, v);
  if (top > 0) for (let k = 0; k < f.length; k++) f[k] /= top;
  return LEVELS.map((v) => {
    const seg = [];
    const at = (i, j, e) => {
      const a = f[j * G + i], b = f[j * G + i + 1], c = f[(j + 1) * G + i + 1], d = f[(j + 1) * G + i];
      const t = (p, q) => (v - p) / (q - p || 1e-9);
      const [x, z] = e === 0 ? [i + t(a, b), j] : e === 1 ? [i + 1, j + t(b, c)] : e === 2 ? [i + t(d, c), j + 1] : [i, j + t(a, d)];
      seg.push(x0 + x * cs, FLOOR, z0 + z * cs);
    };
    for (let j = 0; j < G - 1; j++) for (let i = 0; i < G - 1; i++) {
      const k = j * G + i;
      const idx = (f[k] >= v ? 8 : 0) | (f[k + 1] >= v ? 4 : 0) | (f[k + G + 1] >= v ? 2 : 0) | (f[k + G] >= v ? 1 : 0);
      const e = MS[idx];
      for (let s = 0; s < e.length; s++) at(i, j, e[s]);
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(seg), gl.STATIC_DRAW);
    return { v, buf, n: seg.length / 3 };
  });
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

// ---------- 3d: webgl for the dots and the floor, a 2d canvas on top for lines, rings and labels ----------
const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
const SPREAD = 1.5; // the floor runs -SPREAD..SPREAD both ways
const HEIGHT = 2.2; // the cloud this tall
const SIZE = 0.05; // a dot's size in world units
const FOV = (50 * Math.PI) / 180;
const HOME = { yaw: 0.6, pitch: 0.42, dist: 4, t: [0, 0, 0] };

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
// dots: crisp discs (a loop is a ring), sized by distance. nothing picked: all evenly lit. picked: brightness,
// colour and a little size follow how well each one matches (mt = p.m, see matchField). no glow or haze:
// thousands of overlapping glows turned the zoomed-out map into a white blur
const dotProg = program(`
attribute vec3 pos; attribute vec3 col; attribute float mt; attribute float ring;
uniform mat4 mvp; uniform float px; uniform float dpr;
varying vec3 vCol; varying float vM; varying float vRing; varying float vBig;
void main() {
  gl_Position = mvp * vec4(pos, 1.0);
  float m = max(mt, 0.0);
  gl_PointSize = clamp(px / gl_Position.w * 0.46, 6.4 * dpr, 46.0 * dpr) * (mt < 0.0 ? 1.0 : mix(0.7, 1.7, m)) * mix(1.0, 1.15, ring);
  vCol = col; vM = mt; vRing = ring; vBig = smoothstep(4.0, 9.0, gl_PointSize);
}`, `
precision mediump float;
varying vec3 vCol; varying float vM; varying float vRing; varying float vBig;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.78, 1.0, d)) * mix(1.0, smoothstep(0.42, 0.6, d), vRing);
  vec3 hue = vCol;
  if (vM < 0.0) a *= 0.9;
  else {
    // a poor match: sinks into the backdrop. a good one: its own colour, full strength. the best: lit up
    a *= mix(0.3, 1.0, smoothstep(0.0, 0.5, vM));
    hue = mix(vec3(0.30, 0.44, 0.49), vCol, smoothstep(0.0, 0.35, vM));
    hue = mix(hue, vec3(1.0), 0.22 * smoothstep(0.6, 1.0, vM));
  }
  // a gel bead: darker towards the rim, a glint up left. only once it's big enough to see
  float bead = vBig * (1.0 - vRing);
  hue *= 1.0 - 0.28 * d * d * bead;
  hue = mix(hue, vec3(1.0), 0.85 * bead * smoothstep(0.24, 0.05, length(gl_PointCoord - vec2(0.36, 0.3))));
  if (a < 0.004) discard;
  gl_FragColor = vec4(hue * a, a);
}`);
const lineProg = program(`
attribute vec3 pos; uniform mat4 mvp;
void main() { gl_Position = mvp * vec4(pos, 1.0); }`, `
precision mediump float; uniform vec4 col;
void main() { gl_FragColor = col; }`);
const dotBuf = gl.createBuffer();
const gridBuf = gl.createBuffer();
const loc = {
  pos: gl.getAttribLocation(dotProg, 'pos'), col: gl.getAttribLocation(dotProg, 'col'), mt: gl.getAttribLocation(dotProg, 'mt'),
  ring: gl.getAttribLocation(dotProg, 'ring'),
  mvp: gl.getUniformLocation(dotProg, 'mvp'), px: gl.getUniformLocation(dotProg, 'px'), dpr: gl.getUniformLocation(dotProg, 'dpr'),
  lpos: gl.getAttribLocation(lineProg, 'pos'), lmvp: gl.getUniformLocation(lineProg, 'mvp'), lcol: gl.getUniformLocation(lineProg, 'col'),
};
// the floor (a radar: rings and spokes), and the low → high post in the back corner
const FLOOR = -HEIGHT / 2 - 0.03;
const floorLines = [];
{
  const S = SPREAD; // block-scoped: scripts share one global scope
  const R = S * Math.SQRT2, at = (r, a) => [Math.cos(a) * r, FLOOR, Math.sin(a) * r], N = 120;
  for (const r of [0.2, 0.4, 0.6, 0.8, 0.97, 1]) for (let i = 0; i < N; i++) floorLines.push(...at(r * R, (i / N) * 2 * Math.PI), ...at(r * R, ((i + 1) / N) * 2 * Math.PI));
  for (let i = 0; i < 72; i++) { const a = (i / 72) * 2 * Math.PI; floorLines.push(...at((i % 6 ? 0.97 : 0.2) * R, a), ...at(R, a)); }
  floorLines.push(-S, FLOOR, -S, -S, HEIGHT / 2 + 0.03, -S);
  for (let i = 1; i <= 4; i++) { const y = FLOOR + (i / 4) * (HEIGHT + 0.06); floorLines.push(-S, y, -S, -S + 0.08, y, -S); }
}
gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(floorLines), gl.STATIC_DRAW);
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
let dotCount = 0;
function upload() {
  const a = new Float32Array(map.pts.length * 8);
  map.pts.forEach((p, i) => {
    const c = p.rgb || (p.rgb = hex(colorOf(p.r)));
    a.set([p.x, p.y, p.z, c[0], c[1], c[2], p.m == null ? -1 : p.m, isLoop(p.r) ? 1 : 0], i * 8);
  });
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
  dotCount = map.pts.length;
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
  const f = 1 / Math.tan(FOV / 2), near = 0.02, far = 40;
  const proj = [f / (w / h), 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k]; m[c * 4 + r] = s; }
  return { m, right: x, up: y };
}
// the camera stays on the sounds: what it looks at can't leave the box they sit in, it can't back off further than
// a bit past seeing all of it, and never goes under the floor
const NEAR = 0.3;
const far = () => (map.solo ? 6.6 : map.homeDist * 1.15);
const tilt = (v) => Math.max(0.08, Math.min(1.45, v));
const inBox = (t) => { const s = map.solo ? 2.2 : SPREAD, c = (v, k) => Math.max(-k, Math.min(k, v)); return [c(t[0], s), c(t[1], HEIGHT / 2), c(t[2], s)]; };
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
// home: looking at what's shown, from the usual angle, far enough back to see all of it
function home() {
  if (map.solo) { soloCam(); return; }
  const pts = map.pts;
  if (!pts.length) { moveCam({ ...HOME, t: [...HOME.t] }); return; }
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p.x; c[1] += p.y; c[2] += p.z; }
  c.forEach((v, i) => { c[i] = v / pts.length; });
  const d = pts.map((p) => Math.hypot(p.x - c[0], p.y - c[1], p.z - c[2])).sort((a, b) => a - b);
  const reach = d[Math.floor(d.length * 0.95)] || 0.5;
  map.homeT = inBox(c);
  map.homeDist = Math.max(1, Math.min(HOME.dist + 1, reach * 2.6));
  // turned the short way round, however many times it's been spun
  const yaw = HOME.yaw + Math.round((map.cam.yaw - HOME.yaw) / (2 * Math.PI)) * 2 * Math.PI;
  moveCam({ yaw, pitch: HOME.pitch, t: map.homeT, dist: map.homeDist });
}
// move so r sits in the middle, a little closer if it's far out
function centerOn(r) {
  const p = map.pts.find((q) => q.r === r);
  if (!p) return;
  moveCam({ t: [p.x, p.y, p.z], dist: Math.min(map.cam.dist, 1.4) });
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
  const brs = [];
  for (const r of state.view) { const s = spotOf(r); if (s) { all.push({ r, s }); if (r.br != null) brs.push(r.br); } }
  // height: the middle 96% of what's shown fills the cloud top to bottom
  brs.sort((a, b) => a - b);
  const lo = brs.length ? brs[Math.floor(brs.length * 0.02)] : 0, hi = brs.length ? brs[Math.floor(brs.length * 0.98)] : 1;
  for (const p of all) {
    const h = p.r.br == null ? 0.5 : (p.r.br - lo) / (hi - lo || 1);
    p.x = p.cx = (p.s[0] - 0.5) * 2 * SPREAD;
    p.z = p.cz = (p.s[1] - 0.5) * 2 * SPREAD;
    p.y = p.cy = (Math.min(1.08, Math.max(-0.08, h)) - 0.5) * HEIGHT;
    p.r._pt = p;
  }
  map.range = brs.length ? [2 ** lo, 2 ** hi] : null;
  map.cloud = all;
  map.ptOf = new Map(all.map((p) => [p.r, p]));
  map.pts = all;
  tw = null;
  map.soloK = map.solo ? 1 : 0;
  // the anchor's list follows the filters
  if (map.anchor && state.mode === 'map') { map.list = map.tab === 'similar' ? similarTo(map.anchor) : fitsWith(map.anchor); renderSide(); }
  if (map.solo) soloLayout(false); else upload();
  mapStatus();
  drawMap();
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
  pa.hx = 0; pa.hy = pa.cy; pa.hz = 0;
  const costs = rest.map((p) => { const f = map.fit.get(p.r); return f ? f.cost : 0; });
  let toR = ringR;
  if (map.tab === 'similar') { const lo = Math.min(...costs), hi = Math.max(...costs); toR = (c) => 0.4 + ((c - lo) / (hi - lo || 1)) * 1.7; }
  const slotOf = (r) => {
    if (fa != null && r.key && r.scale) return (fifthsOf({ key: r.key, scale: r.scale }) - fa + 12) % 12;
    if (t && !t.scale && r.key && !r.scale) return (Keys.pitchClass(r.key) - Keys.pitchClass(t.key) + 12) % 12;
    return null;
  };
  const place = (p, ang, R) => { p.hx = Math.sin(ang) * R; p.hz = -Math.cos(ang) * R; p.hy = p.cy; };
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
    const span = (Math.min(24, 4 * (g.length - 1)) * Math.PI) / 180;
    g.forEach((p, j) => {
      const side = j % 2 ? 1 : -1, step = Math.ceil(j / 2);
      const off = g.length > 1 ? (side * step * span) / g.length : 0;
      place(p, (s * Math.PI) / 6 + off, toR(p._c) + ((j % 3) - 1) * 0.03);
    });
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
function soloCam() {
  const pa = map.anchor && map.ptOf.get(map.anchor);
  moveCam({ t: [0, pa ? pa.cy : 0, 0], dist: 5.4, pitch: 0.78 }, 700);
}
// lay out (or re-lay out) the star chart. animate = move there from where they are
function soloLayout(animate) {
  const pa = map.anchor && map.ptOf.get(map.anchor);
  if (!pa) { soloOff(); return; }
  const set = [pa, ...map.list.map((r) => map.ptOf.get(r)).filter(Boolean)];
  chart(set);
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
  for (const p of map.cloud) if (!was.includes(p)) { p.x = p.cx; p.y = p.cy; p.z = p.cz; }
  tween(was.map((p) => ({ p, f: [p.x, p.y, p.z], t: [p.cx, p.cy, p.cz] })), 0);
  home();
  renderSide();
}
const toggleSolo = () => (map.solo ? soloOff() : soloOn());

// ---------- drawing ----------
let drawQueued = false;
function drawMap() {
  if (state.mode !== 'map' || drawQueued) return;
  drawQueued = true;
  requestAnimationFrame((now) => {
    drawQueued = false;
    const a = stepAnim(now), b = stepTween(now), c = stepGlide(now);
    paint(now);
    if (a || b || c || map.solo || map.flaring || map.fieldAnim) drawMap(); else lastFrame = 0;
  });
}
let pxScale = 1; // css px per world unit at distance 1
// a dot's radius on screen, the same as the shader draws it. bigger in solo (fewer of them, seen from
// further back), and a little bigger the better it matches the pick
// fewer stars = bigger ones: 1x from 6,000 up, 3x at 75 and below
const crowd = () => Math.max(1, Math.min(3, (6000 / Math.max(1, map.cloud.length)) ** 0.25));
const soloSize = () => (1 + 2 * map.soloK) * crowd();
const matchSize = (p) => (p.m == null || p.m < 0 ? 1 : 0.7 + p.m);
const radiusOf = (p) => Math.max(3.2, Math.min(23, ((pxScale * SIZE * soloSize()) / p.w) * 0.23)) * matchSize(p);
function paint(now = performance.now()) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  for (const c of [canvas, over]) if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const { m } = matrix(w, h);
  pxScale = h / 2 / Math.tan(FOV / 2);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  if (matchField()) upload();
  const lines = (buf, n, r, g, b, al) => {
    gl.uniform4f(loc.lcol, r * al, g * al, b * al, al);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc.lpos);
    gl.vertexAttribPointer(loc.lpos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, n);
    gl.disableVertexAttribArray(loc.lpos);
  };
  gl.useProgram(lineProg);
  gl.uniformMatrix4fv(loc.lmvp, false, m);
  // floor + post (fade out in solo)
  const fl = 0.22 * (1 - map.soloK);
  if (fl > 0.005) lines(gridBuf, floorLines.length / 3, 0.55, 0.80, 0.82, fl * 0.75);
  // the match field's contour lines on the floor, under the dots. they spread out from the best matches
  // when something's picked (innermost first), and fade out in solo
  const since = (now - (map.fieldT || 0)) / 1000;
  map.fieldAnim = !!map.contours && since < 1.4;
  if (map.contours && map.soloK < 0.99) map.contours.forEach((c, i) => {
    const show = Math.min(1, Math.max(0, (since - i * 0.16) / 0.45));
    const al = (0.75 - i * 0.15) * show * (1 - map.soloK);
    const wh = 0.55 - i * 0.18; // inner lines whiter, outer ones seafoam
    if (al > 0.005 && c.n) lines(c.buf, c.n, 0.38 + 0.6 * wh, 0.84 + 0.16 * wh, 0.76 + 0.24 * wh, al);
  });
  // dots
  gl.useProgram(dotProg);
  gl.uniformMatrix4fv(loc.mvp, false, m);
  gl.uniform1f(loc.px, pxScale * SIZE * soloSize() * dpr);
  gl.uniform1f(loc.dpr, dpr);
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  for (const [l, size, off] of [[loc.pos, 3, 0], [loc.col, 3, 12], [loc.mt, 1, 24], [loc.ring, 1, 28]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 32, off); }
  gl.drawArrays(gl.POINTS, 0, dotCount);
  for (const l of [loc.pos, loc.col, loc.mt, loc.ring]) gl.disableVertexAttribArray(l);

  // where every dot is on screen (for the rings, lines and the mouse)
  const proj = (x, y, z) => {
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw < 0.03) return null;
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * w, (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * h, cw];
  };
  for (const p of map.pts) { const q = proj(p.x, p.y, p.z); if (q) { p.sx = q[0]; p.sy = q[1]; p.w = q[2]; } else p.w = 0; }

  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, w, h);
  // the post's labels
  g2.font = '600 11px Archivo, sans-serif';
  g2.fillStyle = 'rgba(158, 192, 198, .85)';
  const top = proj(-SPREAD, HEIGHT / 2 + 0.03, -SPREAD), bot = proj(-SPREAD, FLOOR, -SPREAD);
  if (map.soloK < 0.5) {
    if (top && map.range) g2.fillText('high', top[0] + 6, top[1]);
    if (bot && map.range) g2.fillText('low', bot[0] + 6, bot[1] - 4);
  }

  // stars flying into (or out of) the star chart leave a short trail
  if (tw) {
    g2.save();
    g2.lineCap = 'round';
    for (const { p } of tw.items) {
      if (!p.w) continue;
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
  } else if (map.trails) for (const p of map.pts) p.trail = null;
  map.trails = !!tw;
  // new sounds arriving (measured during a scan): a thin ring going out
  let flaring = 0;
  g2.save();
  for (const p of map.pts) {
    const b = p.r._born;
    if (!b || !p.w) continue;
    const t = (now - b) / 1500;
    if (t >= 1) { p.r._born = 0; continue; }
    flaring++;
    if (t < 0) continue;
    const rad = radiusOf(p), c = colorOf(p.r);
    g2.globalAlpha = (1 - t) ** 2;
    g2.strokeStyle = c; g2.lineWidth = 1.5;
    g2.beginPath(); g2.arc(p.sx, p.sy, rad + 4 + t * 26, 0, Math.PI * 2); g2.stroke();
  }
  g2.restore();
  map.flaring = flaring;

  // picks: a thin dashed line straight down to the floor, so you see which contours sit under them
  if (map.contours && map.soloK < 0.5) {
    g2.save();
    g2.setLineDash([2, 4]); g2.lineWidth = 1;
    g2.strokeStyle = `rgba(222,242,242, ${0.8 * (1 - 2 * map.soloK)})`;
    for (const r of picks()) {
      const p = r._pt, f = p && p.w && proj(p.x, FLOOR, p.z);
      if (!f) continue;
      g2.beginPath(); g2.moveTo(p.sx, p.sy); g2.lineTo(f[0], f[1]); g2.stroke();
      g2.beginPath(); g2.arc(f[0], f[1], 2.5, 0, Math.PI * 2); g2.stroke();
    }
    g2.restore();
  }
  const at = (r) => { const p = r._pt; return p && p.w ? p : null; };
  for (const p of map.pts) p.r._pt = p;
  const a = map.anchor;
  const pa = a && map.pts.includes(a._pt) ? at(a) : null;
  if (pa && map.soloK > 0.01) drawChart(proj, pa, now);
  // the top picks glow in their own colour, the best ones most
  if (pa) {
    g2.save();
    g2.globalCompositeOperation = 'lighter';
    [a, ...map.list.slice(0, 16)].forEach((r, i) => {
      const q = at(r);
      if (!q || !map.pts.includes(q)) return;
      const R = radiusOf(q) * (i ? 3.4 : 4.2) + 8, c = colorOf(r);
      const glow = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, R);
      glow.addColorStop(0, c + (i < 9 ? 'b0' : '60')); glow.addColorStop(0.4, c + (i < 9 ? '48' : '22')); glow.addColorStop(1, c + '00');
      g2.fillStyle = glow;
      g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.fill();
    });
    g2.restore();
  }
  // lines from the anchor to its list: the closest matches brightest
  if (pa && !map.solo && map.soloK < 0.01) {
    map.list.forEach((r, i) => {
      const q = at(r);
      if (!q) return;
      const k = i < 8 ? 0.45 : i < 16 ? 0.22 : 0.1;
      const grad = g2.createLinearGradient(pa.sx, pa.sy, q.sx, q.sy);
      grad.addColorStop(0, `rgba(222,242,242, ${k})`);
      grad.addColorStop(1, `rgba(112, 226, 203, ${k * 0.8})`);
      g2.strokeStyle = grad;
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
  for (const p of map.pts) {
    if (!p.r.fav || !p.w) continue;
    const rad = radiusOf(p) + 2.5;
    g2.moveTo(p.sx + rad, p.sy); g2.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
  }
  g2.stroke();
  // selection, anchor, playing, hover
  for (const id of state.sel) {
    const r = state.byId.get(id); const q = r && map.pts.includes(r._pt) && at(r);
    if (!q) continue;
    g2.strokeStyle = HOT; g2.lineWidth = 2.5;
    g2.beginPath(); g2.arc(q.sx, q.sy, radiusOf(q) + 6, 0, Math.PI * 2); g2.stroke();
  }
  if (pa) {
    const rad = radiusOf(pa) + 2;
    dot2(pa, a, rad);
    reticle(pa, rad, now / 1000, w);
  }
  const pr = state.playingId && state.byId.get(state.playingId);
  const pp = pr && map.pts.includes(pr._pt) && at(pr);
  if (pp) { g2.strokeStyle = HOT; g2.lineWidth = 1.5; g2.setLineDash([3, 3]); g2.beginPath(); g2.arc(pp.sx, pp.sy, radiusOf(pp) + 12, 0, Math.PI * 2); g2.stroke(); g2.setLineDash([]); }
  if (map.hover) {
    const q = map.pts.includes(map.hover._pt) && at(map.hover);
    if (q) {
      const R = radiusOf(q) + 4;
      g2.save();
      g2.strokeStyle = '#e4f4f3'; g2.lineWidth = 1.5;
      g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.stroke();
      g2.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + Math.PI / 4; g2.beginPath(); g2.moveTo(q.sx + Math.cos(a) * (R + 3), q.sy + Math.sin(a) * (R + 3)); g2.lineTo(q.sx + Math.cos(a) * (R + 8), q.sy + Math.sin(a) * (R + 8)); g2.stroke(); }
      g2.restore();
    }
  }
}

// a dot on the overlay: solid for a one-shot, a ring for a loop
function dot2(q, r, rad) {
  g2.beginPath(); g2.arc(q.sx, q.sy, rad, 0, Math.PI * 2);
  if (isLoop(r)) { g2.strokeStyle = colorOf(r); g2.lineWidth = Math.max(1.5, rad * 0.45); g2.stroke(); }
  else {
    g2.fillStyle = colorOf(r); g2.fill();
    if (rad > 3) { g2.fillStyle = 'rgba(255, 255, 255, .85)'; g2.beginPath(); g2.arc(q.sx - rad * 0.28, q.sy - rad * 0.38, rad * 0.26, 0, Math.PI * 2); g2.fill(); }
  }
}
// the anchor's sight: two turning rings with gaps, four ticks, and a tag with its name, key and bpm
function reticle(p, rad, t, w) {
  const R = rad + 11;
  g2.save();
  g2.translate(p.sx, p.sy);
  g2.lineWidth = 1.6;
  g2.strokeStyle = 'rgba(112, 226, 203, .95)';
  g2.rotate(t * 0.7);
  for (let i = 0; i < 3; i++) { g2.beginPath(); g2.arc(0, 0, R, (i * 2 * Math.PI) / 3 + 0.25, ((i + 1) * 2 * Math.PI) / 3 - 0.25); g2.stroke(); }
  g2.rotate(-t * 1.4);
  g2.lineWidth = 1; g2.strokeStyle = 'rgba(222,242,242, .6)';
  g2.setLineDash([2, 5]); g2.beginPath(); g2.arc(0, 0, R + 7, 0, Math.PI * 2); g2.stroke(); g2.setLineDash([]);
  g2.rotate(t * 0.7);
  g2.strokeStyle = 'rgba(112, 226, 203, .9)'; g2.lineWidth = 1.4;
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
  g2.strokeStyle = 'rgba(112, 226, 203, .8)'; g2.lineWidth = 1;
  g2.beginPath(); g2.moveTo(p.sx + (flip ? -1 : 1) * (R * 0.72), p.sy - R * 0.72); g2.lineTo(ex + (flip ? -12 : 12), ey - 4); g2.stroke();
  g2.fillStyle = 'rgba(20, 44, 54, .94)';
  g2.beginPath(); g2.roundRect(bx, ey - 42, tw2, 38, 14); g2.fill(); g2.stroke();
  g2.fillStyle = '#e4f4f3'; g2.fillText(line1, bx + 12, ey - 26);
  g2.fillStyle = 'rgba(158, 192, 198, .95)'; g2.fillText(line2, bx + 12, ey - 11);
}

// solo: the wheel (rings, key names round the edge), the constellation lines and the brightest stars' names
function drawChart(proj, pa, now) {
  const k = map.soloK;
  const a = map.anchor, t = keyOf(a);
  const y = pa.hy;
  const ring = (R, style, dash) => {
    g2.strokeStyle = style; g2.setLineDash(dash || []);
    g2.beginPath();
    let first = true;
    for (let i = 0; i <= 96; i++) {
      const ang = (i / 96) * Math.PI * 2, q = proj(Math.sin(ang) * R, y, -Math.cos(ang) * R);
      if (!q) { first = true; continue; }
      if (first) g2.moveTo(q[0], q[1]); else g2.lineTo(q[0], q[1]);
      first = false;
    }
    g2.stroke(); g2.setLineDash([]);
  };
  g2.lineWidth = 1;
  const rings = map.tab === 'similar' ? [0.97, 1.53, 2.1] : [1, 2, 3, 4].map(ringR);
  rings.forEach((R, i) => ring(R, `rgba(150, 200, 206, ${(0.32 - i * 0.05) * k})`, i % 2 ? [3, 6] : null));
  // spokes for the 12 slots, and their names
  g2.font = '600 11px Archivo, sans-serif';
  g2.textAlign = 'center';
  const outer = map.tab === 'similar' ? 2.1 : ringR(4);
  for (let s = 0; s < 12; s++) {
    const ang = (s * Math.PI) / 6;
    const q0 = proj(Math.sin(ang) * 0.2, y, -Math.cos(ang) * 0.2), q1 = proj(Math.sin(ang) * outer, y, -Math.cos(ang) * outer);
    if (q0 && q1) { g2.strokeStyle = `rgba(150, 200, 206, ${0.12 * k})`; g2.beginPath(); g2.moveTo(q0[0], q0[1]); g2.lineTo(q1[0], q1[1]); g2.stroke(); }
    if (!t) continue;
    const ql = proj(Math.sin(ang) * (outer + 0.22), y, -Math.cos(ang) * (outer + 0.22));
    if (!ql) continue;
    let label;
    if (t.scale) {
      const f = (fifthsOf(t) + s) % 12, maj = (f * 7) % 12;
      const num = ((f + 7) % 12) + 1;
      label = t.scale === 'minor' ? `${num}A ${fmtKey({ key: Keys.PITCHES[(maj + 9) % 12], scale: 'minor' })}` : `${num}B ${fmtKey({ key: Keys.PITCHES[maj], scale: 'major' })}`;
    } else label = Keys.PITCHES[(Keys.pitchClass(t.key) + s) % 12];
    g2.fillStyle = s === 0 ? `rgba(112, 226, 203, ${k})` : s === 1 || s === 11 ? `rgba(222,242,242, ${0.85 * k})` : `rgba(158, 192, 198, ${0.6 * k})`;
    g2.fillText(label, ql[0], ql[1]);
  }
  // ring numbers (matches: how far off)
  if (map.tab !== 'similar') [1, 2, 3, 4].forEach((c) => { const q = proj(0.06, y, -ringR(c) + 0.02); if (q) { g2.fillStyle = `rgba(158, 192, 198, ${0.7 * k})`; g2.fillText(String(c), q[0] + 8, q[1] - 3); } });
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

// the dot under the pointer: closest on screen, the nearer one if two overlap
function hit(x, y) {
  let best = null, bd = Infinity;
  for (const p of map.pts) {
    if (!p.w) continue;
    const dx = p.sx - x, dy = p.sy - y, r = radiusOf(p) + 4;
    const d = dx * dx + dy * dy;
    if (d > r * r) continue;
    const score = d + p.w * 4;
    if (score < bd) { bd = score; best = p; }
  }
  return best;
}

// ---------- side panel ----------
function renderSide() {
  const a = map.anchor;
  $('#side').hidden = !a;
  const solo = $('#soloBtn');
  solo.classList.toggle('on', map.solo);
  solo.disabled = !a || !map.ptOf.get(a);
  document.querySelectorAll('#sideTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === map.tab));
  let empty = '';
  if (a && !map.list.length) {
    if (map.tab === 'fits' && a._kind !== 'loop') empty = 'only loops have matches';
    else if (map.tab === 'fits') empty = !state.prefs.sync && !a.bpm ? 'needs a bpm' : 'nothing matches';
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
function setSideW(w) { side.style.width = Math.round(Math.max(260, Math.min(Math.max(260, $('#mapView').clientWidth - 340), w))) + 'px'; }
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
  state.sel.clear(); state.sel.add(r.id);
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
  audition(r);
  walking = false;
  map.step = map.list.indexOf(r);
  renderSide();
}

// a click on empty space: lets go of the picked sound, the selection and the folder, so every colour is back
function letGo() {
  const d = state.filt.dirs;
  if (!map.anchor && !state.sel.size && !d.size) return;
  state.sel.clear();
  setAnchor(null);
  if (d.size) { d.clear(); refilter(); } else render();
}

// ---------- mouse ----------
let drag = null; // { mode: 'sweep'|'orbit'|'pan', x, y, moved, last, p }
canvas.addEventListener('mousedown', (e) => {
  const x = e.offsetX, y = e.offsetY;
  const p = hit(x, y);
  if (e.button === 0 && addKey(e) && p) {
    // ctrl+drag (cmd+drag on a mac) a dot drags it (or the selection it's in) out to the daw
    if (!state.sel.has(p.r.id)) { pickOnly(p.r); drawMap(); }
    canvas.draggable = true;
    return;
  }
  canvas.draggable = false;
  anim = null; spin = null; glide = null;
  // alt / option + drag does the same as right drag, for trackpads
  if (e.button === 1 || ((e.button === 2 || (e.button === 0 && e.altKey)) && e.shiftKey)) { drag = { mode: 'pan', x, y, moved: false, p }; e.preventDefault(); return; }
  if (e.button === 2 || (e.button === 0 && e.altKey)) { drag = { mode: 'orbit', x, y, moved: false, p }; e.preventDefault(); return; }
  if (e.button !== 0) return;
  // a click that only closes a menu or the settings doesn't let go of anything
  const menu = !$('#settings').hidden || [...document.querySelectorAll('.pop')].some((el) => !el.hidden);
  drag = { mode: p ? 'sweep' : 'pan', x, y, moved: false, last: p && p.r, empty: !p && !e.shiftKey && !menu };
  if (p) {
    if (e.shiftKey) { state.sel.has(p.r.id) ? state.sel.delete(p.r.id) : state.sel.add(p.r.id); drawMap(); return; }
    setAnchor(p.r);
    audition(p.r);
  }
});
canvas.addEventListener('dragstart', (e) => {
  e.preventDefault();
  dragOut([...state.sel].map((id) => state.byId.get(id)));
  canvas.draggable = false;
});
window.addEventListener('mousemove', (e) => {
  if (state.mode !== 'map') return;
  const b = canvas.getBoundingClientRect();
  const x = e.clientX - b.left, y = e.clientY - b.top;
  if (drag) {
    const dx = x - drag.x, dy = y - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.mode === 'orbit') {
      map.cam.yaw -= dx * 0.006;
      map.cam.pitch = tilt(map.cam.pitch + dy * 0.006);
      // how fast it's turning, smoothed: let go mid-move and it carries on
      const t = performance.now(), dt = Math.max(1, t - (drag.t || t - 16));
      drag.vy = 0.6 * (drag.vy || 0) + 0.4 * ((dx * 0.006) / dt);
      drag.vp = 0.6 * (drag.vp || 0) + 0.4 * ((-dy * 0.006) / dt);
      drag.t = t;
      drag.x = x; drag.y = y;
      drawMap();
      return;
    }
    if (drag.mode === 'pan') {
      const { right, up } = matrix(b.width, b.height);
      const k = (map.cam.dist * 2 * Math.tan(FOV / 2)) / b.height;
      map.cam.t = inBox(map.cam.t.map((v, i) => v - right[i] * dx * k + up[i] * dy * k));
      drag.x = x; drag.y = y;
      drawMap();
      return;
    }
    // sweep: every new dot it passes plays, the newest cuts the last
    const p = hit(x, y);
    if (p && p.r !== drag.last) { drag.last = p.r; audition(p.r); }
  }
  if (e.target !== canvas) { if (map.hover) { map.hover = null; tip.hidden = true; drawMap(); } return; }
  const p = hit(x, y);
  const r = p && p.r;
  canvas.style.cursor = r ? (addKey(e) ? 'grab' : 'pointer') : drag && drag.mode !== 'sweep' ? 'grabbing' : 'default';
  if (r !== map.hover) { map.hover = r; drawMap(); }
  if (!r) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.replaceChildren();
  const name = document.createElement('b'); name.textContent = r.name;
  const bits = [r._kind === 'loop' ? 'loop' : 'one-shot', r._sound, r.bpm && fmtBpmShown(r) + ' bpm', keyNow(r)].filter(Boolean);
  const info = document.createElement('div'); info.textContent = bits.join(' · ');
  tip.append(name, info);
  tip.style.left = Math.min(x + 14, b.width - tip.offsetWidth - 6) + 'px';
  tip.style.top = Math.max(4, y - tip.offsetHeight - 10) + 'px';
});
window.addEventListener('mouseup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  canvas.draggable = false;
  if (d.empty && !d.moved) { letGo(); return; }
  // a sweep ends on the last sound it played: that's the new anchor
  if (d.mode === 'sweep' && d.moved && d.last && d.last !== map.anchor) setAnchor(d.last);
  if (d.mode === 'orbit' && d.moved && performance.now() - (d.t || 0) < 60 && Math.abs(d.vy || 0) + Math.abs(d.vp || 0) > 2e-4) { spin = { yaw: d.vy, pitch: -d.vp }; drawMap(); }
  // right-click without dragging on a dot = the usual menu
  if (d.mode === 'orbit' && !d.moved && e.button === 2 && d.p) { pickOnly(d.p.r); drawMap(); rowMenu(d.p.r); }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mouseleave', () => { if (!drag) { map.hover = null; tip.hidden = true; drawMap(); } });
// wheel zooms; zooming in over a dot also heads towards it, so you can fly into a cluster
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  anim = null;
  const k = Math.exp(e.deltaY * 0.0012);
  if (!glide) glide = { dist: map.cam.dist, t: [...map.cam.t] };
  const was = glide.dist;
  glide.dist = Math.max(NEAR, Math.min(far(), glide.dist * k));
  // backing off heads for the middle, so all the way out is always the whole map, centred
  if (glide.dist > was) { const mid = map.solo ? [0, map.cam.t[1], 0] : map.homeT, f = Math.min(1, (glide.dist - was) / Math.max(1e-6, far() - was)); glide.t = glide.t.map((v, i) => v + (mid[i] - v) * f); }
  const p = k < 1 && hit(e.offsetX, e.offsetY);
  if (p) { const f = Math.min(0.5, (1 - k) * 1.6); glide.t = glide.t.map((v, i) => v + ([p.x, p.y, p.z][i] - v) * f); }
  drawMap();
}, { passive: false });
$('#recenter').addEventListener('click', () => { if (map.solo) soloOff(); else home(); });
canvas.addEventListener('dblclick', (e) => { const p = hit(e.offsetX, e.offsetY); if (p) centerOn(p.r); else home(); });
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
  if (state.mode === 'map') mapRefilter();
});
window.shelf.on('map:done', (m) => {
  for (const [id, v] of Object.entries(m.br || {})) { const r = state.byId.get(id); if (r) r.br = v; }
  map.progress = '';
  progDone('map');
  if (m.setup) {
    // a setup's own map: only matters if it's the one that's loaded
    const st = activeSetup();
    const fresh = st && st.name === m.setup;
    if (fresh) { st.pos = m.pos; map.layout = m.pos; }
    if (state.mode === 'map') mapRefilter(); else mapStatus();
    if (fresh) home();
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
  if (map.solo || !was.size) { if (!was.size) home(); return; }
  const moved = map.cloud.filter((p) => was.has(p.r) && Math.hypot(p.x - was.get(p.r)[0], p.y - was.get(p.r)[1], p.z - was.get(p.r)[2]) > 0.02);
  if (moved.length) tween(moved.map((p) => ({ p, f: was.get(p.r), t: [p.cx, p.cy, p.cz] })), 0);
});
