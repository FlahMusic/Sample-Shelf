/* global addKey, state, Keys, play, stop, select, scrollTo, fmtBpm, fmtBpmShown, fmtKey, fmtKeyShown, fmtSemis, xposeFor, rateFor, savePrefs, n, rowMenu, dragOut, hearSound, guessed, COLORS, SOUND_NAMES, toggleSound, HOT, keyNow, playsIn, activeSetup, setupIds, progSet, progDone, setStatus, spread, PHONE, jam, drawJam, sky, skyAround, skyStart, buildSky, renderEmpty */
// the galaxy: every sound a star, in clusters of up to 36 that belong together, in an arm for each type. where one sits
// says what it is: round = type, up = bright, out = calm (lib/spread.js). click a cluster = fly in, click a star = it
// plays and becomes the anchor, lines go to its list: similar (by sound) or matches (by key + bpm, and not fighting over
// the same frequencies). nothing picked = every star lit. picked = brightness is how well it goes with the picks (see
// matchField()). the anchor and what goes with it as constellations: the stars page (stars.js)
// up/down steps through the list, shift = 5. left/right = back/forward through what you played.
// drag = turn, right drag = move, wheel = zoom at the pointer, drag off a star = sweep (plays what it passes), ctrl+drag
// (cmd on a mac) a star = drag it out. touch: drag, pinch, tap, hold = menu. it turns slowly until you touch it.
// nothing here may walk every star per frame or per mouse move (that was the lag in 0.4): only the ones needed get
// projected, and the mouse looks at clusters first.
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
  cloud: [], // every shown sample's point, at its cloud spot
  ptOf: new Map(),
  hover: null,
  homeDist: 4,
  R: 1, H: 0.3, cells: [], isles: [], // from spread(): how wide and (half) how tall it is, its clusters and arms
  hoverCell: null,
  history: [],
  hpos: -1,
  zDirty: true,
  progress: '',
  layout: null, // the active setup's own spots { id: [x, y] }, or null = the whole shelf's
  homeAt: [0, 0, 0], // where home looks
  cam: { yaw: 0, pitch: 0.5, dist: 4, t: [0, 0, 0] },
};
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
function keyOff(a, r, fits = map.tab === 'fits') {
  const t = keyOf(a);
  if (!t || drum(a) || (fits && drum(r))) return FREE;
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
    const ko = keyOff(a, r, false); // the slow part: only for ones close enough to matter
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
  renderSide();
  drawMap();
}

// ---------- webgl for the stars, clouds and dust, a 2d canvas on top for lines, rings and labels ----------
const gl = canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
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
let dotProg, puffProg, dl, bl, dotBuf, matchBuf, puffBuf, dustBuf, dustMatch, dustCount = 0, puffCount = 0;
const HALO = 3.4; // a big star's glow reaches this many times its size. a tiny one's 2.1: there are thousands of those, and the glow of each is a pixel or two
// stars: a hot middle, a soft glow that adds light instead of covering, each its own brightness, the brightest with four
// thin rays. a loop has a ring round it, like a planet. mt = how well it matches the picks, -1 = nothing picked.
// far ones are dimmer. the glow of tiny ones is held back, or thousands of them pile up into white
const DOT_GL = [`
attribute vec3 pos; attribute vec3 col; attribute float mt; attribute float ring; attribute float mag;
uniform mat4 mvp; uniform float px; uniform float dpr; uniform vec2 depth; uniform float t;
varying vec3 vCol; varying float vRing; varying float vBig; varying float vMag; varying float vLit; varying float vReach;
void main() {
  gl_Position = mvp * vec4(pos, 1.0);
  float m = max(mt, 0.0);
  float s = px / gl_Position.w * (mt < 0.0 ? 1.0 : mix(0.75, 1.3, m)) * mix(0.72, 1.45, mag);
  s = clamp(s, (mt < 0.0 ? mix(1.0, 2.6, mag) : mix(1.1, 6.0, m)) * dpr, 40.0 * dpr);
  float far = clamp((gl_Position.w - depth.x) / depth.y, 0.0, 1.0);
  vMag = mag; vBig = smoothstep(3.0, 10.0, s / dpr); vRing = ring * smoothstep(5.0, 9.0, s / dpr);
  vReach = mix(2.1, mix(2.5, float(${HALO}), smoothstep(0.35, 0.8, mag)), smoothstep(2.5, 6.0, s / dpr)); // only the bright ones have rays
  gl_PointSize = s * vReach;
  vLit = mix(1.0, 0.42, far) * (1.0 + 0.16 * sin(t * (0.7 + mag) + mag * 90.0)) * mix(0.62, 1.15, mag);
  vCol = mix(col, vec3(0.45, 0.62, 1.0), 0.18 * far);
  if (mt >= 0.0) {
    // a poor match sinks into the backdrop, a good one keeps its colour, the best light up
    vLit *= mix(0.16, 1.25, smoothstep(0.0, 0.6, mt));
    vCol = mix(vec3(0.36, 0.48, 0.72), vCol, smoothstep(0.0, 0.35, mt));
  }
}`, `
precision mediump float;
varying vec3 vCol; varying float vRing; varying float vBig; varying float vMag; varying float vLit; varying float vReach;
void main() {
  vec2 q = (gl_PointCoord - 0.5) * 2.0 * vReach;
  float dd = dot(q, q);
  if (dd > vReach * vReach) discard;
  float lit = vLit;
  if (vReach < 2.2) { // a tiny one: the same light, worked out the short way
    float e = max(0.0, 1.0 - dd / (vReach * vReach)), b = e * e * e, h = b * b * b;
    vec3 k = (vCol * (b * 0.8 + e * 0.05) + mix(vCol, vec3(1.0), 0.85) * h * 0.45) * lit;
    gl_FragColor = vec4(k / max(1.0, max(k.r, max(k.g, k.b))), min(1.0, b * lit * 0.8));
    return;
  }
  float d = sqrt(dd);
  vec3 hue = vCol;
  // no edge anywhere: light that falls off, white hot in the middle and the type's colour round it
  float fade = 1.0 - smoothstep(vReach * 0.5, vReach, d);
  float body = exp(-dd * 1.7) * fade;
  float hot = exp(-dd * 7.5);
  float glow = exp(-d * 1.35) * fade * mix(0.16, 0.60, vBig) * mix(0.5, 1.25, vMag);
  vec2 a = abs(q);
  float ray = max(exp(-a.y * 9.0) * exp(-a.x * 0.95), exp(-a.x * 9.0) * exp(-a.y * 0.95)) * fade * vBig * smoothstep(0.35, 0.85, vMag);
  float orbit = vRing * (1.0 - smoothstep(0.02, 0.09, abs(d - 1.75)));
  vec3 c = hue * body * 0.8 + mix(hue, vec3(1.0), 0.85) * hot * mix(0.45, 1.0, vBig) + hue * (glow + ray * 0.75 + orbit * 0.4);
  c *= lit;
  // a ceiling for all three colours together: it never burns out to white
  c /= max(1.0, max(c.r, max(c.g, c.b)));
  gl_FragColor = vec4(c, min(1.0, body * lit * 0.8));
}`];
// clouds: a breath of the arm's colour round each cluster, big soft ones along the arms and a glow in the middle
const PUFF_GL = [`
attribute vec4 pos; attribute vec4 col;
uniform mat4 mvp; uniform float px; uniform float dim; uniform float most;
varying vec3 vCol; varying float vA;
void main() {
  gl_Position = mvp * vec4(pos.xyz, 1.0);
  float s = px * pos.w * 2.0 / gl_Position.w;
  gl_PointSize = min(s, most);
  vA = col.a * dim * (1.0 - smoothstep(most * 0.55, most, s));
  vCol = col.rgb;
}`, `
precision mediump float;
varying vec3 vCol; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-d * d * 3.2) * (1.0 - smoothstep(0.7, 1.0, d)) * vA;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vCol * a, a * 0.35);
}`];
const locs = (p, as, us) => Object.fromEntries([...as.map((k) => [k, gl.getAttribLocation(p, k)]), ...us.map((k) => [k, gl.getUniformLocation(p, k)])]);
let mostPx = 1000; // the biggest dot this card draws
function glInit() {
  dotProg = program(...DOT_GL); puffProg = program(...PUFF_GL);
  dl = locs(dotProg, ['pos', 'col', 'mt', 'ring', 'mag'], ['mvp', 'px', 'dpr', 'depth', 't']);
  bl = locs(puffProg, ['pos', 'col'], ['mvp', 'px', 'dim', 'most']);
  [dotBuf, matchBuf, puffBuf, dustBuf, dustMatch] = [0, 0, 0, 0, 0].map(() => gl.createBuffer());
  mostPx = Math.min(1000, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1]);
}
if (!gl.isContextLost()) glInit();
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.style.visibility = 'hidden'; });
canvas.addEventListener('webglcontextrestored', () => { glInit(); upload(); uploadClouds(); canvas.style.visibility = ''; drawMap(); });

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const RGB = {};
const rgbOf = (r) => { const c = colorOf(r); return RGB[c] || (RGB[c] = hex(c)); };
// at an arm's edge its colour leans towards the arm next to it, so they flow round. a third at most: the type stays clear
function edgeTints() {
  const l = map.isles, N = l.length;
  l.forEach((i, k) => { for (const c of i.cells) { const s = c.side, far = Math.max(0, Math.abs(s - 0.5) * 2 - 0.55) / 0.45, o = l[(k + (s > 0.5 ? 1 : N - 1)) % N], a = RGB[COLORS[i.sound] || COLORS.none] || hex(COLORS[i.sound] || COLORS.none), b = hex(COLORS[o.sound] || COLORS.none); c.rgb = N < 3 ? null : a.map((v, q) => v + (b[q] - v) * 0.34 * far); } });
}
let dotCount = 0, dotData = new Float32Array(0), matchData = new Float32Array(0);
const WORDS = 8; // numbers per star: where, colour, loop or not, how bright
// how bright a star is by nature: most are small, a few are big. always the same for the same sound
const magOf = (r) => { if (r._mag == null) { let h = 2166136261; for (let i = 0; i < r.id.length; i++) h = Math.imul(h ^ r.id.charCodeAt(i), 16777619); r._mag = (((h ^ (h >>> 15)) >>> 0) / 2 ** 32) ** 2.4; } return r._mag; };
function upload() {
  const k = map.pts.length;
  if (dotData.length < k * WORDS) dotData = new Float32Array(k * WORDS);
  for (let i = 0, o = 0; i < k; i++) {
    const p = map.pts[i], c = (p.cell && p.cell.rgb) || rgbOf(p.r);
    dotData[o++] = p.x; dotData[o++] = p.y; dotData[o++] = p.z; dotData[o++] = c[0]; dotData[o++] = c[1]; dotData[o++] = c[2]; dotData[o++] = isLoop(p.r) ? 1 : 0; dotData[o++] = magOf(p.r);
  }
  dotCount = k;
  if (gl.isContextLost()) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
  gl.bufferData(gl.ARRAY_BUFFER, dotData.subarray(0, k * WORDS), gl.DYNAMIC_DRAW);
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
// the clouds, and the dust: faint stars that aren't sounds, thin along the arms and all round far behind them. what's
// near slides past what's far when it turns: that's most of the depth
function uploadClouds() {
  if (gl.isContextLost()) return;
  const out = [], R = map.R, dust = [];
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rgb = (t) => RGB[COLORS[t] || COLORS.none] || (RGB[COLORS[t] || COLORS.none] = hex(COLORS[t] || COLORS.none));
  out.push(0, 0, 0, R * 0.42, 0.95, 0.62, 0.5, 0.15, 0, 0, 0, R * 0.15, 1, 0.84, 0.56, 0.3);
  const many = map.cells.length, thin = Math.min(1, Math.sqrt(90 / Math.max(1, many))); // many clusters: each cloud is thinner, or the middle burns
  map.cells.forEach((c, i) => {
    const k = rgb(c.sound);
    out.push(c.x, c.y, c.z, c.R * 2.1, k[0], k[1], k[2], 0.12 * thin);
    if (i % Math.max(1, Math.ceil(many / 90)) === 0) out.push(c.x, c.y * 0.6, c.z, Math.max(c.R * 3, R * 0.24), k[0], k[1], k[2], 0.055);
    if (many) for (let d = 0; d < Math.min(6, 1500 / many); d++) {
      const s = c.R * 5, g = () => (rnd() + rnd() - 1) * s;
      dust.push(c.x + g(), c.y + g() * 0.6, c.z + g(), k[0] * 0.5 + 0.3, k[1] * 0.5 + 0.3, k[2] * 0.5 + 0.36, 0, rnd() ** 3 * 0.35);
    }
  });
  for (let i = 0; i < 1400; i++) {
    const y = rnd() * 2 - 1, a = rnd() * 2 * Math.PI, d = R * (4 + rnd() * 5), f = Math.sqrt(1 - y * y), w = rnd();
    dust.push(Math.cos(a) * f * d, y * d, Math.sin(a) * f * d, 0.62 + w * 0.3, 0.74 + w * 0.14, 1, 0, rnd() ** 4 * 0.9);
  }
  puffCount = out.length / 8; dustCount = dust.length / WORDS;
  gl.bindBuffer(gl.ARRAY_BUFFER, puffBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dust), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, dustMatch); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dustCount).fill(-1), gl.STATIC_DRAW);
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
  const f = 1 / Math.tan(FOV / 2), near = 0.05, far = 900;
  const proj = [f / (w / h), 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k]; m[c * 4 + r] = s; }
  return { m, right: x, up: y };
}
// the camera stays on the sounds: what it looks at can't leave them and it can't back off further than a bit past seeing
// all of it, so there's nowhere to get lost. it can go all the way round, and under
const NEAR = 1.1;
const tallView = () => canvas.clientHeight > canvas.clientWidth;
const homeTilt = () => (tallView() ? 1.0 : 0.56); // from the side it's wider than tall, like a screen. a phone stands up
const maxDist = () => map.homeDist * 1.08;
const tilt = (v) => Math.max(-1.4, Math.min(1.4, v));
function inBox(t) {
  const d = Math.hypot(t[0], t[2]), k = d > map.R ? map.R / d : 1;
  return [t[0] * k, Math.max(-map.H, Math.min(map.H, t[1])), t[2] * k];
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
function tween(items, ms = 700) {
  tw = { items, t0: performance.now(), ms };
  drawMap();
}
function stepTween(now) {
  if (!tw) return false;
  const k = Math.min(1, (now - tw.t0) / tw.ms), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  for (const { p, f, t } of tw.items) { p.x = f[0] + (t[0] - f[0]) * e; p.y = f[1] + (t[1] - f[1]) * e; p.z = f[2] + (t[2] - f[2]) * e; }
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
  setHome();
  // turned the short way round, however many times it's been spun
  moveCam({ yaw: Math.round(map.cam.yaw / (2 * Math.PI)) * 2 * Math.PI, pitch: homeTilt(), t: [...map.homeAt], dist: map.homeDist });
}
// the closest the camera can stand (at the usual angle) with all of it on screen, whichever way it's turned
function setHome() {
  const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, f = 1 / Math.tan(FOV / 2), P = homeTilt(), s = Math.sin(P), c = Math.cos(P);
  const top = 1 - (2 * (PHONE ? 50 : 62)) / h, side = 0.97, low = 1 - (2 * (PHONE ? 30 : 44)) / h;
  const edge = map.cells.length > 80 ? 0.92 : 1; // a big one frays out, nothing much is at the very edge
  // what it covers from this far, aimed at this height: up, down and to the side
  const see = (d, at) => {
    let wide = 0, up = -9, down = -9;
    for (let k = 0; k < 24; k++) for (const e of [-0.4, 0.4]) {
      const a = (k / 24) * 2 * Math.PI, x = Math.cos(a) * map.R * edge, z = Math.sin(a) * map.R * edge, y = e * map.H - at;
      const cw = d - z * c - y * s, v = ((y * c - z * s) * f) / cw; // looking at the middle from the front
      if (cw < 0.1) return null;
      wide = Math.max(wide, (Math.abs(x) * f * h) / w / cw); up = Math.max(up, v - top); down = Math.max(down, -v - low);
    }
    return { wide, up, down };
  };
  // the near side takes more of the screen than the far one, so the camera aims a bit under the middle
  const aim = (d) => { let a = -map.H, b = map.H; for (let n = 0; n < 16; n++) { const m = (a + b) / 2, v = see(d, m); if (v && v.up > v.down) a = m; else b = m; } return (a + b) / 2; };
  const fits = (d) => { const v = see(d, aim(d)); return !!v && v.wide <= side && v.up <= 0 && v.down <= 0; };
  let lo = NEAR * 1.6, hi = 800;
  if (map.cells.length && !fits(lo)) { for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; } lo = hi; }
  map.homeDist = lo; map.homeAt = [0, map.cells.length ? aim(lo) : 0, 0];
}
// the map got wider or narrower (the side panel, the window). seeing all of it stays seeing all of it, and a picked
// sound stays on screen
function refit(w, h) {
  if (!map.cloud.length) return;
  const at = anim ? anim.to : glide || map.cam, all = Math.abs(at.dist / map.homeDist - 1) < 0.01 && Math.hypot(at.t[0], at.t[2]) < map.R * 0.02;
  setHome();
  if (all) { if (Math.abs(map.homeDist / at.dist - 1) > 0.002) moveCam({ t: [...map.homeAt], dist: map.homeDist }, 240); return; }
  const p = !anim && map.anchor && map.ptOf.get(map.anchor), q = p && proj(p.x, p.y, p.z);
  if (p && (!q || q[0] < 30 || q[0] > w - 30 || q[1] < 30 || q[1] > h - 30)) centerOn(map.anchor);
}
// move so r sits in the middle, close enough to click round it
function centerOn(r) {
  const p = map.ptOf.get(r);
  if (p) moveCam({ t: [p.x, p.y, p.z], dist: Math.min(map.cam.dist, 4.2) });
}
// into a cluster. from far out to the part of the arm it's in first: a cluster is tiny from there
function goIn(c) {
  const small = screenR(c.x, c.y, c.z, c.R) < (PHONE ? 26 : 22) && map.cells.length > 12;
  moveCam({ t: [c.x, c.y, c.z], dist: small ? Math.min(map.cam.dist * 0.42, distFor(c.R, 0.16)) : distFor(c.R, 0.7) }, 760);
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
    const got = spread(all);
    map.cells = got.cells; map.isles = got.isles; map.R = got.R; map.H = got.H;
    for (const c of map.cells) c.label = cellLabel(c);
    for (const p of all) { p.x = p.cx; p.y = p.cy; p.z = p.cz; p.r._pt = p; }
    map.cloud = all;
    map.ptOf = new Map(all.map((p) => [p.r, p]));
    map.pts = all;
    map.hover = null; map.hoverCell = null; fieldKey = '';
    edgeTints();
    uploadClouds();
    setHome();
    tw = null;
    // what's shown changed size: go look at all of it, unless a sound's picked and still there
    if (!first && Math.abs(wasR - map.R) > wasR * 0.02) { const pa = map.anchor && map.ptOf.get(map.anchor); if (pa) centerOn(map.anchor); else home(); }
    if (first) { anim = null; map.cam = { yaw: 0, pitch: homeTilt(), dist: map.homeDist, t: [...map.homeAt] }; }
    upload();
  }
  map.favs = map.cloud.filter((p) => p.r.fav);
  map.born = map.cloud.filter((p) => p.r._born);
  // the anchor's list follows the filters
  if (map.anchor && state.mode === 'map') { map.list = map.tab === 'similar' ? similarTo(map.anchor) : fitsWith(map.anchor); renderSide(); }
  mapStatus();
  drawMap();
}
// a cluster of loops says its tempo and key when most of it shares them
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

// ---------- drawing ----------
let drawQueued = false;
function drawMap() {
  if (state.mode !== 'map' || drawQueued) return;
  drawQueued = true;
  requestAnimationFrame((now) => {
    drawQueued = false;
    if (lastMouse) { const e = lastMouse; lastMouse = null; hover(e); }
    const a = stepAnim(now), b = stepTween(now), c = stepGlide(now);
    const d = drift(now);
    paint(now);
    if (a || b || c || d || map.flaring || jam) drawMap(); else lastFrame = 0;
  });
}
// it turns by itself, slowly, while nobody's using it: that's when it looks deepest. any move of the mouse stops it at
// once, so a star never slides away from under the pointer. after two minutes alone it rests
const still = matchMedia('(prefers-reduced-motion: reduce)');
const REST = 8000; // turned by hand it stays the way you put it for a while
let touched = 0, driftT = 0, wake = 0;
function drift(now) {
  const quiet = now - touched, on = !still.matches && !drag && !pinch && !anim && !glide && !map.anchor && !map.hover && map.cloud.length && quiet > REST && quiet < 120e3;
  if (on) map.cam.yaw += Math.min(50, now - (driftT || now)) * 0.00003 * Math.min(1, (quiet - REST) / 1500);
  driftT = on ? now : 0;
  return on;
}
function touchMap() {
  touched = performance.now();
  clearTimeout(wake);
  wake = setTimeout(drawMap, REST + 100);
}
let pxScale = 1; // css px per world unit at distance 1
let VM = new Float32Array(16), VW = 1, VH = 1; // the last painted view
const matchSize = (p) => (p.m == null || p.m < 0 ? 1 : 0.75 + 0.55 * p.m);
// a star's radius on screen (without its glow), the same as the shader draws it
const radiusOf = (p) => { const m = magOf(p.r); return Math.min(20, Math.max(p.m == null || p.m < 0 ? 0.5 + 0.8 * m : 0.55 + 2.45 * p.m, ((pxScale * DOT) / p.w / 2) * matchSize(p) * (0.72 + 0.73 * m))); };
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
  const picked = map.anchor && map.ptOf.has(map.anchor) ? 0.45 : 1;
  const attr = (l, size, stride, off) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); };
  // clouds first: they only add a little light, the stars go over them
  gl.useProgram(puffProg);
  gl.uniformMatrix4fv(bl.mvp, false, m);
  gl.uniform1f(bl.px, pxScale * dpr); gl.uniform1f(bl.dim, picked); gl.uniform1f(bl.most, mostPx);
  gl.bindBuffer(gl.ARRAY_BUFFER, puffBuf);
  attr(bl.pos, 4, 32, 0); attr(bl.col, 4, 32, 16);
  gl.drawArrays(gl.POINTS, 0, puffCount);
  gl.disableVertexAttribArray(bl.pos); gl.disableVertexAttribArray(bl.col);
  // then the dust, then the sounds
  gl.useProgram(dotProg);
  gl.uniformMatrix4fv(dl.mvp, false, m);
  gl.uniform1f(dl.dpr, dpr); gl.uniform1f(dl.t, still.matches ? 0 : (now / 1000) % 6283);
  gl.uniform2f(dl.depth, Math.max(0.5, map.cam.dist - map.R * 0.6), map.R * 1.7);
  for (const [buf, mt, count, px] of [[dustBuf, dustMatch, dustCount, pxScale * DOT * dpr * 0.5], [dotBuf, matchBuf, dotCount, pxScale * DOT * dpr]]) {
    if (!count) continue;
    gl.uniform1f(dl.px, px);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    attr(dl.pos, 3, WORDS * 4, 0); attr(dl.col, 3, WORDS * 4, 12); attr(dl.ring, 1, WORDS * 4, 24); attr(dl.mag, 1, WORDS * 4, 28);
    gl.bindBuffer(gl.ARRAY_BUFFER, mt);
    attr(dl.mt, 1, 0, 0);
    gl.drawArrays(gl.POINTS, 0, count);
  }
  for (const l of [dl.pos, dl.col, dl.mt, dl.ring, dl.mag]) gl.disableVertexAttribArray(l);

  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, w, h);
  names(w, h);
  axes();

  // dots on their way to a new spot leave a short trail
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

  const at = (r) => { const p = map.ptOf.get(r); return p && place2(p).w ? p : null; };
  const a = map.anchor;
  const pa = a && at(a);
  // the top picks glow in their own colour, the best ones most
  if (pa) {
    g2.save();
    g2.globalCompositeOperation = 'lighter';
    [a, ...map.list.slice(0, 16)].forEach((r, i) => {
      const q = at(r);
      if (!q) return;
      const R = radiusOf(q) * (i ? 2 : 2.6) + 8, c = colorOf(r);
      const glow = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, R);
      glow.addColorStop(0, c + (i < 9 ? 'b0' : '60')); glow.addColorStop(0.4, c + (i < 9 ? '48' : '22')); glow.addColorStop(1, c + '00');
      g2.fillStyle = glow;
      g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.fill();
    });
    g2.restore();
  }
  // lines from the anchor to its list: the closest matches brightest
  if (pa) {
    map.list.forEach((r, i) => {
      const q = at(r);
      if (!q) return;
      g2.strokeStyle = `rgba(170, 236, 244, ${i < 8 ? 0.42 : i < 16 ? 0.2 : 0.09})`;
      g2.lineWidth = i < 8 ? 1.6 : 1;
      g2.beginPath(); g2.moveTo(pa.sx, pa.sy); g2.lineTo(q.sx, q.sy); g2.stroke();
    });
  }
  map.list.forEach((r, i) => {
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
    if (!p.r.fav || !place2(p).w) continue;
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
    reticle(pa, rad, 0.4, w);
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
// the arms' names from far out, a loop cluster's tempo and key from closer. a ring round the cluster under the pointer
function names(w, h) {
  const k = (map.anchor && map.ptOf.has(map.anchor) ? 0.5 : 1);
  g2.save();
  g2.textAlign = 'center';
  g2.shadowColor = 'rgba(10, 12, 44, 1)'; g2.shadowBlur = 9;
  const out = map.cam.dist / map.homeDist, took = []; // a name that would sit on another one isn't drawn
  if (out > 0.45) for (const i of map.isles) {
    // at the back the arm itself is in the way: the name goes over it
    const p = proj(i.x, i.y, i.z), q = p && proj(i.x, map.H * 1.15 * Math.max(0, Math.min(1, (p[2] - map.cam.dist) / map.R / 0.6)), i.z);
    if (!q || q[0] < 20 || q[0] > w - 20 || q[1] < 16 || q[1] > h - 10) continue;
    // the ones at the back are fainter
    g2.globalAlpha = k * Math.min(1, (out - 0.45) / 0.2) * Math.max(0.45, Math.min(1, 1.15 - (q[2] - map.cam.dist) / map.R / 2));
    g2.font = '400 13px Michroma, Archivo, sans-serif';
    const half = g2.measureText(i.sound).width / 2 + 5;
    if (took.some(([x, y, hw]) => Math.abs(x - q[0]) < hw + half && Math.abs(y - q[1]) < 18)) continue;
    took.push([q[0], q[1], half]);
    g2.fillStyle = COLORS[i.sound] || COLORS.none;
    g2.fillText(i.sound, q[0], q[1] + 4); g2.fillText(i.sound, q[0], q[1] + 4); // twice: the dark round it holds up over stars
  }
  g2.font = '600 11.5px Archivo, sans-serif';
  for (const c of map.cells) {
    if (!c.label) continue;
    const q = proj(c.x, c.y, c.z);
    if (!q || q[0] < 0 || q[0] > w || q[1] < 0 || q[1] > h) continue;
    const R = (pxScale * c.R) / q[2];
    if (R < 40) continue;
    const half = g2.measureText(c.label).width / 2 + 4, ly = q[1] - R - 3;
    if (took.some(([x, y, hw]) => Math.abs(x - q[0]) < hw + half && Math.abs(y - ly) < 14)) continue;
    took.push([q[0], ly, half]);
    g2.globalAlpha = k * Math.min(1, (R - 40) / 14) * 0.95;
    g2.fillStyle = '#dfe6ff';
    g2.fillText(c.label, q[0], ly);
  }
  const c = map.hoverCell, q = c && proj(c.x, c.y, c.z);
  if (q) {
    const R = Math.max(9, (pxScale * c.R) / q[2] + 3);
    g2.shadowBlur = 0; g2.globalAlpha = 0.9; g2.strokeStyle = COLORS[c.sound] || COLORS.none; g2.lineWidth = 1.5;
    g2.beginPath(); g2.arc(q[0], q[1], R, 0, Math.PI * 2); g2.stroke();
  }
  g2.restore();
}
// what up, down, middle and edge mean: only while you turn it
let axisLit = 0;
function axes() {
  const on = drag && drag.mode === 'orbit' && drag.moved && map.cam.dist > map.homeDist * 0.5;
  axisLit += ((on ? 1 : 0) - axisLit) * 0.14;
  if (axisLit < 0.02) { axisLit = 0; return; }
  const a = -map.cam.yaw, R = map.R, H = map.H * 1.25;
  g2.save();
  g2.globalAlpha = axisLit * 0.85; g2.strokeStyle = 'rgba(206, 218, 255, .55)'; g2.fillStyle = '#e8edff'; g2.lineWidth = 1;
  g2.font = '600 12px Archivo, sans-serif'; g2.textAlign = 'center';
  const top = proj(0, H, 0), low = proj(0, -H, 0), mid = proj(0, 0, 0), edge = proj(Math.cos(a) * R, 0, Math.sin(a) * R);
  g2.setLineDash([2, 5]); g2.beginPath();
  if (top && low) { g2.moveTo(top[0], top[1]); g2.lineTo(low[0], low[1]); }
  if (mid && edge) { g2.moveTo(mid[0], mid[1]); g2.lineTo(edge[0], edge[1]); }
  g2.stroke(); g2.setLineDash([]);
  if (top) g2.fillText('bright', top[0], top[1] - 6);
  if (low) g2.fillText('dark', low[0], low[1] + 15);
  if (mid) g2.fillText('punchy', mid[0] - 30, mid[1] - 6);
  if (edge) g2.fillText('calm', edge[0] - 16, edge[1] - 6);
  g2.restore();
  if (!on) drawMap();
}

// a star on the overlay, the same as the shader's: glow, colour, a hot middle. a loop has its ring
function dot2(q, r, rad) {
  const c = colorOf(r), R = rad * HALO, was = g2.globalCompositeOperation;
  g2.globalCompositeOperation = 'lighter';
  const glow = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, R);
  glow.addColorStop(0, c + 'c0'); glow.addColorStop(0.3, c + '58'); glow.addColorStop(1, c + '00');
  g2.fillStyle = glow; g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.fill();
  g2.globalCompositeOperation = was;
  const body = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, rad * 1.5);
  body.addColorStop(0, '#ffffff'); body.addColorStop(0.22, '#f0f4ff'); body.addColorStop(0.45, c); body.addColorStop(1, c + '00');
  g2.fillStyle = body; g2.beginPath(); g2.arc(q.sx, q.sy, rad * 1.5, 0, Math.PI * 2); g2.fill();
  if (isLoop(r) && rad > 2.5) { g2.strokeStyle = c; g2.lineWidth = Math.max(1, rad * 0.09); g2.beginPath(); g2.arc(q.sx, q.sy, rad * 1.75, 0, Math.PI * 2); g2.stroke(); }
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
  g2.fillStyle = 'rgba(30, 40, 96, .92)';
  g2.beginPath(); g2.roundRect(bx, ey - 42, tw2, 38, 14); g2.fill(); g2.stroke();
  g2.fillStyle = '#e8edff'; g2.fillText(line1, bx + 12, ey - 26);
  g2.fillStyle = 'rgba(178, 194, 236, .95)'; g2.fillText(line2, bx + 12, ey - 11);
}

// the star under the pointer: the closest on screen. only once they're big enough to aim at (before that the cluster is
// the thing to click). looks through the clusters near the pointer, not every star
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
// the cluster under the pointer, unless you're already inside it
function hitCell(x, y) {
  if (map.pts !== map.cloud) return null;
  let best = null, bd = Infinity;
  for (const c of map.cells) {
    const q = proj(c.x, c.y, c.z);
    if (!q) continue;
    // of two in line the nearer one, unless the pointer is much more on the other
    const R = Math.max(6, (pxScale * c.R) / q[2]), d = Math.hypot(q[0] - x, q[1] - y), s = d / R + q[2] / map.cam.dist * 0.6;
    if (R < Math.min(VW, VH) * 0.26 && d < R + (PHONE ? 10 : 3) && s < bd) { bd = s; best = c; }
  }
  return best;
}
// the spot under the pointer: as deep as what the camera looks at, or (near) as the closest cluster there
function ground(x, y, near) {
  const { right, up } = matrix(VW, VH), e = eye(), f = unit(sub(map.cam.t, e)), k = Math.tan(FOV / 2);
  const a = ((x / VW) * 2 - 1) * k * (VW / VH), b = (1 - (y / VH) * 2) * k;
  let deep = map.cam.dist;
  if (near) {
    let best = Infinity;
    for (const c of map.cells) { const q = proj(c.x, c.y, c.z); if (!q) continue; const d = Math.hypot(q[0] - x, q[1] - y) - (pxScale * c.R) / q[2]; if (d < 60 && Math.max(0, d) + q[2] * 0.5 < best) { best = Math.max(0, d) + q[2] * 0.5; deep = q[2]; } }
  }
  return e.map((v, i) => v + (f[i] + right[i] * a + up[i] * b) * deep);
}

// ---------- side panel ----------
function renderSide() {
  const a = map.anchor;
  $('#side').hidden = !a;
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
$('#starsBtn').addEventListener('click', () => goStars());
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
  else if (state.mode === 'stars') skyAround(r);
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
  touchMap();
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
  if (e.button === 2 || (e.button === 0 && e.altKey)) { drag = { mode: 'pan', menu: e.button === 2, x, y, x0: x, y0: y, moved: false, p, at: ground(x, y) }; e.preventDefault(); return; }
  if (e.button === 1) e.preventDefault(); else if (e.button !== 0) return;
  // a click that only closes a menu or the settings doesn't let go of anything
  const menu = !$('#settings').hidden || [...document.querySelectorAll('.pop')].some((el) => !el.hidden);
  drag = { mode: e.button === 1 ? 'pan' : p && !touch ? 'sweep' : 'orbit', touch, x, y, x0: x, y0: y, moved: false, last: p && p.r, p, empty: !p && !e.shiftKey && !menu && e.button === 0, at: ground(x, y) };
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
  touchMap();
  lastMouse = { x: spotOn(e)[0], y: spotOn(e)[1], on: e.target === canvas, add: addKey(e), touch: e.pointerType !== 'mouse' };
  drawMap();
});
// once a frame: what the newest pointer position means
function hover(e) {
  const { x, y } = e;
  if (pinch) {
    if (touches.size < 2) return;
    const q = pinchNow(), was = pinch;
    zoomAt(was.d / q.d, ground(was.x, was.y, true), true);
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
      if (!drag.moved) return;
      canvas.style.cursor = 'grabbing'; clearHover();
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
    // sweep: every new star it passes plays, the newest cuts the last
    if (drag.moved && !carried) carry([drag.p.r]);
    const p = hit(x, y);
    if (p && p.r !== drag.last) { drag.last = p.r; audition(p.r); }
  }
  if (!e.on || e.touch) { clearHover(); return; }
  const p = hit(x, y), r = p && p.r, c = r || drag ? null : hitCell(x, y);
  canvas.style.cursor = r ? (e.add ? 'grab' : 'pointer') : c ? 'pointer' : 'default';
  map.hover = r;
  map.hoverCell = c;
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
  map.hoverCell = null;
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
  // let go of on the layers box: the one you grabbed goes in
  if (d.mode === 'sweep' && d.moved && overLayers(e)) { dropOnLayers(); return; }
  if (d.mode === 'sweep' && d.moved && d.last && d.last !== map.anchor) setAnchor(d.last);
  if (d.mode === 'orbit' && d.moved && performance.now() - (d.t || 0) < 60 && Math.abs(d.vy || 0) + Math.abs(d.vp || 0) > 2e-4) { spin = { yaw: d.vy, pitch: -d.vp }; drawMap(); }
  // right-click without dragging on a dot = the usual menu
  if (d.menu && !d.moved && d.p) { pickOnly(d.p.r); drawMap(); rowMenu(d.p.r); }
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
  if (glide.dist > was) { const mid = map.homeAt, f = Math.min(1, (glide.dist - was) / Math.max(1e-6, maxDist() - was)); glide.t = glide.t.map((v, i) => v + (mid[i] - v) * f); }
  else if (g) { const f = 1 - glide.dist / was; glide.t = inBox(glide.t.map((v, i) => v + (g[i] - v) * f)); }
  if (now) { map.cam.dist = glide.dist; map.cam.t = glide.t; glide = null; }
  drawMap();
}
canvas.addEventListener('wheel', (e) => { e.preventDefault(); touchMap(); anim = null; zoomAt(Math.exp(e.deltaY * 0.0016), ground(e.offsetX, e.offsetY, true)); }, { passive: false });
$('#recenter').addEventListener('click', () => home());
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
  document.body.classList.toggle('starmode', mode === 'stars');
  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
  tip.hidden = true;
  if (mode === 'map') {
    // the list's pick becomes the anchor
    if (!map.anchor) { const r = state.byId.get([...state.sel][0]); if (r) map.anchor = r; }
    mapRefilter();
    if (map.anchor) relist(); else renderSide();
    touchMap(); // left alone it starts turning in a moment
  } else if (mode === 'stars') {
    const r = skyStart();
    if (r) skyAround(r); else { sky.a = null; buildSky(); }
    renderEmpty();
  } else {
    render();
    if (state.cursor >= 0) scrollTo(state.cursor);
  }
}
const goStars = () => { setMode('stars'); state.prefs.view = 'stars'; savePrefs(); };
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
  if (state.mode !== 'map') { mapStatus(); if (state.mode === 'stars' && !sky.stars.length) setMode('stars'); return; }
  mapRefilter();
  // stars that got a new spot glide there
  if (!was.size) return;
  const moved = map.cloud.filter((p) => was.has(p.r) && Math.hypot(p.x - was.get(p.r)[0], p.y - was.get(p.r)[1], p.z - was.get(p.r)[2]) > 0.02);
  if (moved.length) tween(moved.map((p) => ({ p, f: was.get(p.r), t: [p.cx, p.cy, p.cz] })));
});
