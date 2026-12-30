// where every sound sits in the galaxy. the sound model's spots (umap: alike = near) decide what goes together, this
// decides where that is and how much room it gets:
//   round     - its type: three arms of related types side by side, in rainbow order, so the colours run into each other
//   up / down - bright / dark (rec.br)
//   out       - punchy and busy in the middle, calm and long at the edge
// a star is never closer than STEP to the next one, so each can be clicked (or tapped). a cluster is a ball of up to
// FULL sounds of one type and kind that belong together: alike first, then (loops) close in tempo and key.
// used by the window (renderer/map.js), can also be run in node for tests
(() => {
const STEP = 0.2, FULL = 36;
const ORDER = ['kick', 'snare', 'hat', 'perc', 'fx', 'keys', 'bass', 'vocal', 'other']; // round the galaxy, by colour
const ARMS = [['kick', 'snare', 'hat'], ['perc', 'fx', 'keys'], ['bass', 'vocal', 'other']], GAP = 0.36; // GAP: how much of the circle is dark, between the arms
const TWIST = 2.3, TALL = 0.34, CORE = 0.1; // how far an arm winds, half its height and the empty middle (parts of R)
const PC = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
// place on the circle of fifths (a minor key sits with its relative major), as an angle. null = no key
const fifth = (r) => (r.key == null || PC[r.key] == null ? null : ((((PC[r.key] + (r.scale === 'minor' ? 3 : 0)) * 7) % 12) / 12) * 2 * Math.PI);
// the same number from 0 to 1 for the same i every time
const dice = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

// how calm a sound is, as a number to sort by: hits by how long they ring, loops by how few attacks a second they have
const calm = (r) => (r._kind === 'loop' ? -(r.onsets == null ? 3 : r.onsets) / Math.max(0.2, r.duration || 1) : Math.log2(Math.max(0.02, r.duration || 0.3)));
// writes 0..1 on each, by rank
function rank(list, get, put) {
  const s = list.map((p) => [get(p), p]).sort((a, b) => a[0] - b[0]);
  s.forEach(([, p], i) => { p[put] = s.length > 1 ? i / (s.length - 1) : 0.5; });
}

// balls pushed apart until none touch, each pulled back towards where it wants to be. { x, y, z, R, tx, ty, tz }
function settle(cs, gap, rounds) {
  let big = 0;
  for (const c of cs) if (c.R > big) big = c.R;
  for (let it = 0; it < rounds; it++) {
    const pull = 0.12 * (1 - it / rounds);
    for (const c of cs) { c.x += (c.tx - c.x) * pull; c.y += (c.ty - c.y) * pull; c.z += (c.tz - c.z) * pull; }
    cs.sort((a, b) => a.x - b.x);
    let hits = 0;
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i];
      for (let j = i + 1; j < cs.length; j++) {
        const b = cs[j], want = a.R + b.R + gap;
        let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        if (dx > a.R + big + gap) break;
        let d = dx * dx + dy * dy + dz * dz;
        if (d >= want * want) continue;
        d = Math.sqrt(d);
        if (d < 1e-6) { dx = dice(i) - 0.5; dy = dice(j) - 0.5; dz = 0.3; d = Math.hypot(dx, dy, dz); }
        const push = (want - Math.min(d, want) + 1e-3) / 2 / d;
        a.x -= dx * push; a.y -= dy * push; a.z -= dz * push; b.x += dx * push; b.y += dy * push; b.z += dz * push;
        hits++;
      }
    }
    if (!hits && it > rounds / 2) break;
  }
}

// cut a group in half along whatever tells its sounds apart most, until each piece fits a cluster
function cut(list, dims, out) {
  if (list.length <= FULL) { out.push(list); return; }
  let best = 0, bv = -1;
  for (let k = 0; k < dims; k++) {
    let s = 0, q = 0;
    for (const p of list) { s += p.f[k]; q += p.f[k] * p.f[k]; }
    const v = q / list.length - (s / list.length) ** 2;
    if (v > bv) { bv = v; best = k; }
  }
  list.sort((a, b) => a.f[best] - b.f[best]);
  const mid = list.length >> 1;
  cut(list.slice(0, mid), dims, out); cut(list.slice(mid), dims, out);
}

// seats for n stars in a ball: a spiral through it, so there are no rows to see, just wide enough that none are too close
const seats4 = [];
function seatsFor(n) {
  if (seats4[n]) return seats4[n];
  const out = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * ((i * 0.7548776662) % 1)), a = i * Math.PI * (3 - Math.sqrt(5)) + dice(i) * 0.9, d = Math.cbrt((i + 0.4) / n), w = Math.sqrt(1 - y * y);
    out.push([Math.cos(a) * w * d, y * d, Math.sin(a) * w * d]);
  }
  // the ones that ended up close push each other off
  for (let k = 0; k < 40; k++) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = out[i], q = out[j], v = [0, 1, 2].map((x) => q[x] - p[x]), l = Math.hypot(...v), want = 1.5 / Math.cbrt(n);
    if (l < want) for (let x = 0; x < 3; x++) { const m = (v[x] / (l || 1)) * (want - l) * 0.25; p[x] -= m; q[x] += m; }
  }
  let near = Infinity, far = 0;
  for (let i = 0; i < n; i++) { far = Math.max(far, Math.hypot(...out[i])); for (let j = 0; j < i; j++) near = Math.min(near, Math.hypot(out[i][0] - out[j][0], out[i][1] - out[j][1], out[i][2] - out[j][2])); }
  const k = n > 1 ? Math.max(STEP * 1.06 / near, 0.17 * Math.cbrt(n) / far) : 0;
  return (seats4[n] = { at: out.map((p) => p.map((v) => v * k)), R: far * k });
}

// pts: [{ r, u, v, h }] (u, v = the umap spot, h = how high it sounds 0..1). writes cx, cy, cz and cell on each
function spread(pts) {
  const types = new Map();
  for (const p of pts) {
    const t = ORDER.includes(p.r._sound) ? p.r._sound : 'other';
    if (!types.has(t)) types.set(t, []);
    types.get(t).push(p);
  }
  const arms = ORDER.filter((t) => types.has(t)), cells = [], isles = [];
  for (const t of arms) {
    const list = types.get(t), mine = [];
    for (const kind of ['oneshot', 'loop']) {
      const some = list.filter((p) => p.r._kind === kind);
      if (!some.length) continue;
      rank(some, (p) => calm(p.r), 'e');
      for (const p of some) {
        const a = fifth(p.r);
        // how much each thing counts. tempo: half and double time are the same place
        const beat = kind === 'loop' && p.r.bpm ? ((Math.log2(p.r.bpm / 85) % 1) + 1) % 1 : 0.5;
        p.f = [p.u, p.v, p.h * 0.5, p.e * 0.5, a == null ? 0 : Math.cos(a) * 0.09, a == null ? 0 : Math.sin(a) * 0.09, beat * 0.4];
      }
      const out = [];
      cut(some, 7, out);
      for (const ps of out) mine.push({ pts: ps, kind, sound: t });
    }
    const mean = (c, k) => c.pts.reduce((s, p) => s + p[k], 0) / c.pts.length;
    for (const c of mine) {
      c.R = seatsFor(c.pts.length).R + STEP * 0.6;
      c.u = mean(c, 'u'); c.h = mean(c, 'h'); c.e = mean(c, 'e');
    }
    // out and across the arm go by rank, or they'd all crowd in the middle of it
    rank(mine, (c) => c.e, 'out'); rank(mine, (c) => c.u, 'side');
    const isle = { sound: t, n: list.length, cells: mine };
    for (const c of mine) { c.isle = isle; cells.push(c); }
    isles.push(isle);
  }
  // how big it has to be to leave most of it empty
  let room = 0;
  for (const c of cells) room += 4.19 * c.R ** 3;
  let R = Math.max(1.6, Math.cbrt(room / 0.085));
  // a type with more sounds gets a wider arm, but a small one still gets one
  const wide = isles.map((i) => Math.max(1, i.n) ** 0.72 + pts.length ** 0.72 * 0.05), sum = wide.reduce((a, b) => a + b, 0);
  const groups = ARMS.filter((g) => isles.some((i) => g.includes(i.sound))).length, gap = groups > 1 ? (GAP * 2 * Math.PI) / groups : 0;
  let at = 0, arm = -1;
  isles.forEach((isle, i) => {
    const g = ARMS.findIndex((x) => x.includes(isle.sound));
    if (g !== arm) { if (arm >= 0) at += gap; arm = g; }
    const w = (wide[i] / sum) * (2 * Math.PI - gap * groups), from = at;
    at += w;
    isle.a = from + w / 2;
    isle.cells.forEach((c, k) => {
      const d = CORE + (1 - CORE) * c.out ** 0.62;
      // a little ragged at the sides, and it winds up more towards the middle
      const a = from + w * (0.5 + (c.side - 0.5) * 0.94 + (dice(k + i * 991) - 0.5) * 0.14) + TWIST * d ** 0.7;
      c.x = c.tx = Math.cos(a) * d * R; c.z = c.tz = Math.sin(a) * d * R;
      c.y = c.ty = (c.h - 0.5) * 2 * TALL * R * (1 - 0.4 * d * d);
    });
  });
  settle(cells, 0.14, 60);

  R = 0.5;
  let H = 0.3;
  for (const c of cells) { R = Math.max(R, Math.hypot(c.x, c.z) + c.R); H = Math.max(H, Math.abs(c.y) + c.R); }
  cells.forEach((c, no) => {
    // every sound takes the free seat nearest to where it wants to sit: round by key (or by sound, without one), up by h
    const n = c.pts.length, sin = Math.sin(no * 2.4), cos = Math.cos(no * 2.4), W = c.R - STEP * 0.6;
    const seats = seatsFor(n).at.map(([x, y, z]) => [x * cos - z * sin, no % 2 ? y : -y, x * sin + z * cos]);
    const v = c.pts.reduce((s, p) => s + p.v, 0) / n;
    rank(c.pts, (p) => p.h, 'up');
    c.pts.forEach((p, i) => {
      const a = fifth(p.r) ?? Math.atan2(p.v - v, p.u - c.u), d = W * (0.3 + 0.6 * ((i * 0.618) % 1));
      const wx = Math.cos(a) * d, wy = (p.up * 2 - 1) * W * 0.8, wz = Math.sin(a) * d;
      let b = 0, bd = Infinity;
      seats.forEach((s, k) => { if (!s) return; const q = (s[0] - wx) ** 2 + (s[1] - wy) ** 2 + (s[2] - wz) ** 2; if (q < bd) { bd = q; b = k; } });
      const s = seats[b];
      seats[b] = null;
      p.cx = c.x + s[0]; p.cy = c.y + s[1]; p.cz = c.z + s[2];
      p.cell = c; delete p.f; delete p.up;
    });
  });
  // an arm's name goes just past its far end
  for (const i of isles) {
    const far = i.cells.reduce((m, c) => (c.out > m.out ? c : m));
    const a = i.a + TWIST, d = Math.max(Math.hypot(far.x, far.z) + far.R, R * 0.92) + R * 0.06;
    i.x = Math.cos(a) * d; i.z = Math.sin(a) * d; i.y = 0;
  }
  return { cells, isles, R, H };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { spread, STEP, ORDER };
else Object.assign(window, { spread });
})();
