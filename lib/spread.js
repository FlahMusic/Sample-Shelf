// where every sound sits on the map. the sound model's spots (umap: alike = near) decide what goes together, this
// decides how much room it gets:
//   dot    - never closer than STEP to the next one, so each can be clicked (or tapped)
//   bubble - up to FULL sounds of one type and kind that belong together: alike first, then (loops) close in tempo and
//            key, then as bright as each other. inside, neighbours on the circle of fifths sit side by side
//   island - all the bubbles of one type (kicks, bass...), with open space round it
// flat, apart from a gentle dome in each bubble and bright bubbles floating a touch higher than dark ones.
// used by the window (renderer/map.js), can also be run in node for tests
(() => {
const STEP = 0.2, FULL = 36, C = STEP * 0.59; // C: a sunflower spiral with this constant keeps dots about STEP apart
const ORDER = ['kick', 'bass', 'perc', 'snare', 'hat', 'fx', 'vocal', 'keys', 'other']; // round the map, low sounds next to low ones
const PC = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
// place on the circle of fifths (a minor key sits with its relative major), as an angle. null = no key
const fifth = (r) => (r.key == null || PC[r.key] == null ? null : ((((PC[r.key] + (r.scale === 'minor' ? 3 : 0)) * 7) % 12) / 12) * 2 * Math.PI);
const golden = Math.PI * (3 - Math.sqrt(5));

// circles pushed apart until none touch, each pulled back towards where it wants to be. { x, z, R, tx, tz }
function settle(cs, gap, rounds) {
  const n = cs.length;
  for (let it = 0; it < rounds; it++) {
    const pull = 0.1 * (1 - it / rounds);
    for (const c of cs) { c.x += (c.tx - c.x) * pull; c.z += (c.tz - c.z) * pull; }
    cs.sort((a, b) => a.x - b.x);
    let big = 0;
    for (const c of cs) if (c.R > big) big = c.R;
    let hits = 0;
    for (let i = 0; i < n; i++) {
      const a = cs[i];
      for (let j = i + 1; j < n; j++) {
        const b = cs[j], want = a.R + b.R + gap;
        let dx = b.x - a.x;
        if (dx > a.R + big + gap) break;
        let dz = b.z - a.z;
        if (dz > want || dz < -want) continue;
        let d = Math.sqrt(dx * dx + dz * dz);
        if (d >= want) continue;
        if (d < 1e-6) { dx = Math.cos(i * golden); dz = Math.sin(i * golden); d = 1; }
        const push = (want - Math.min(d, want) + 1e-3) / 2 / d, wa = (2 * b.R * b.R) / (a.R * a.R + b.R * b.R);
        a.x -= dx * push * wa; a.z -= dz * push * wa; b.x += dx * push * (2 - wa); b.z += dz * push * (2 - wa);
        hits++;
      }
    }
    if (!hits && it > rounds / 2) break;
  }
}

// cut a group in half along whatever tells its sounds apart most, until each piece fits a bubble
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

// pts: [{ r, u, v, h }] (u, v = the umap spot, h = how high it sounds 0..1). writes cx, cy, cz and cell on each
function spread(pts, tall) {
  const types = new Map();
  for (const p of pts) {
    const t = p.r._sound || 'other';
    if (!types.has(t)) types.set(t, []);
    types.get(t).push(p);
  }
  const cells = [], isles = [];
  for (const t of ORDER) {
    const list = types.get(t);
    if (!list) continue;
    const mine = [];
    for (const kind of ['oneshot', 'loop']) {
      const some = list.filter((p) => p.r._kind === kind);
      if (!some.length) continue;
      for (const p of some) {
        const a = fifth(p.r);
        // how much each thing counts. tempo: half and double time are the same place
        const beat = kind === 'loop' && p.r.bpm ? ((Math.log2(p.r.bpm / 85) % 1) + 1) % 1 : 0.5;
        p.f = [p.u, p.v, p.h * 0.3, a == null ? 0 : Math.cos(a) * 0.09, a == null ? 0 : Math.sin(a) * 0.09, beat * 0.45];
      }
      const out = [];
      cut(some, 6, out);
      for (const ps of out) mine.push({ pts: ps, kind, sound: t });
    }
    // seats for the bubbles: a honeycomb, filled from the middle out, so an island is round and evenly full. each bubble
    // takes the free seat nearest to its place in the umap (by rank, or the crowded parts would all want one seat).
    // loops keep to the right of one-shots
    const N = mine.length;
    let big = 0;
    for (const c of mine) {
      c.R = C * Math.sqrt(c.pts.length) + STEP * 0.55;
      big = Math.max(big, c.R);
      c.u = c.pts.reduce((s, p) => s + p.u, 0) / c.pts.length; c.v = c.pts.reduce((s, p) => s + p.v, 0) / c.pts.length;
      c.h = c.pts.reduce((s, p) => s + p.h, 0) / c.pts.length;
    }
    const pitch = big * 2 + 0.16, seat = [], span = Math.ceil(Math.sqrt(N)) + 2;
    for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) seat.push([(i + (j & 1) / 2) * pitch, j * pitch * 0.866]);
    seat.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[1] - b[1] || a[0] - b[0]);
    seat.length = N;
    const mx = seat.reduce((s, q) => s + q[0], 0) / N, mz = seat.reduce((s, q) => s + q[1], 0) / N;
    let R = 0;
    for (const q of seat) { q[0] -= mx; q[1] -= mz; R = Math.max(R, Math.hypot(q[0], q[1])); }
    const rank = (key, put) => mine.slice().sort((a, b) => key(a) - key(b)).forEach((c, i) => { c[put] = N > 1 ? (i / (N - 1)) * 2 - 1 : 0; });
    rank((c) => c.u + (c.kind === 'loop' ? 10 : 0), 'tx'); rank((c) => c.v, 'tz');
    for (const c of mine) { // a square of ranks onto a disc
      const x = c.tx, z = c.tz;
      const wx = x * Math.sqrt(1 - (z * z) / 2) * R, wz = z * Math.sqrt(1 - (x * x) / 2) * R;
      let b = 0, bd = Infinity;
      seat.forEach((s, k) => { if (!s) return; const q = (s[0] - wx) ** 2 + (s[1] - wz) ** 2; if (q < bd) { bd = q; b = k; } });
      [c.x, c.z] = seat[b];
      seat[b] = null;
    }
    R += big + 0.22;
    const isle = { sound: t, n: list.length, R, cells: mine };
    for (const c of mine) { c.isle = isle; cells.push(c); }
    isles.push(isle);
  }
  // islands: the biggest in the middle, the rest round it in ORDER, wider than tall (screens are; a phone's is turned)
  if (isles.length > 1) {
    const mid = isles.reduce((a, b) => (b.R > a.R ? b : a)), ring = isles.filter((i) => i !== mid);
    const sx = tall ? 0.5 : 1.7, sz = tall ? 1.7 : 0.45;
    mid.x = mid.z = mid.tx = mid.tz = 0;
    const turn = ring.reduce((s, i) => s + i.R + 1, 0);
    let at = 0;
    for (const i of ring) {
      const a = ((at + (i.R + 1) / 2) / turn) * 2 * Math.PI + Math.PI * 0.75, d = mid.R + i.R + 1;
      at += i.R + 1;
      i.x = Math.cos(a) * d * sx; i.z = Math.sin(a) * d * sz; i.tx = i.x * (tall ? 0.2 : 0.5); i.tz = i.z * (tall ? 0.5 : 0.2);
    }
    settle(isles, 0.8, 200);
    // the middle of the lot is the middle of the map
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of isles) { x0 = Math.min(x0, i.x - i.R); x1 = Math.max(x1, i.x + i.R); z0 = Math.min(z0, i.z - i.R); z1 = Math.max(z1, i.z + i.R); }
    for (const i of isles) { i.x -= (x0 + x1) / 2; i.z -= (z0 + z1) / 2; }
  } else if (isles.length) isles[0].x = isles[0].z = 0;

  let R = 0.5;
  for (const i of isles) R = Math.max(R, Math.hypot(i.x, i.z) + i.R);
  for (const c of cells) {
    c.x += c.isle.x; c.z += c.isle.z; c.y = (c.h - 0.5) * 0.24;
    // every sound takes the free seat nearest to where it wants to sit: round by key (or by sound, without one), out by h
    const n = c.pts.length, seats = [];
    for (let i = 0; i < n; i++) { const d = C * Math.sqrt(i + (n > 1 ? 0.5 : 0)); seats.push([Math.cos(i * golden) * d, Math.sin(i * golden) * d]); }
    const wideC = C * Math.sqrt(n);
    c.pts.forEach((p, i) => {
      const a = fifth(p.r) ?? Math.atan2(p.v - c.v, p.u - c.u), d = wideC * (0.35 + 0.6 * ((i * 0.618) % 1));
      const wx = Math.cos(a) * d, wz = Math.sin(a) * d;
      let b = 0, bd = Infinity;
      seats.forEach((s, k) => { if (!s) return; const q = (s[0] - wx) ** 2 + (s[1] - wz) ** 2; if (q < bd) { bd = q; b = k; } });
      const [sx, sz] = seats[b];
      seats[b] = null;
      p.cx = c.x + sx; p.cz = c.z + sz; p.cy = c.y + c.R * 0.28 * Math.sqrt(Math.max(0, 1 - (sx * sx + sz * sz) / (c.R * c.R)));
      p.cell = c; delete p.f;
    });
  }
  return { cells, isles, R };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { spread, STEP };
else Object.assign(window, { spread });
})();
