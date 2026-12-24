// map positions, in a worker thread. a rebuild runs umap over every measured sample. otherwise samples
// without a spot go next to their nearest measured neighbours, so the map doesn't move under you
// (umap-js can't add points to a finished layout). also tells what sound a sample is from its audio (see
// "what each one is" below).
// also measures how high or low each sample sounds (the map's height) the first time it sees it.
// a setup's own map runs this on just its samples, without guessing sounds (guess: false)
const { parentPort, workerData } = require('worker_threads');
const { UMAP } = require('umap-js');
const { soundOf, kindOf } = require('./classify');
const { brightness } = require('./bright');

const { items, rebuild, guess = true } = workerData;
const guesses = {};
const D = items[0].feat.length;
const post = (m) => parentPort.postMessage(m);

// sent in batches of 1000, so the height fills in while it measures and isn't lost if the app closes
// (29k samples take ~7 min the first time)
const br = {};
const todoBr = items.filter((r) => r.br === undefined);
let batch = {};
todoBr.forEach((r, n) => {
  try { br[r.id] = brightness(r.wav); } catch { br[r.id] = null; }
  batch[r.id] = br[r.id];
  if ((n + 1) % 1000 === 0) { post({ type: 'br', br: batch }); batch = {}; }
  if (n % 300 === 0) post({ type: 'progress', what: 'measuring high / low', pct: Math.round((100 * n) / todoBr.length) });
});
if (Object.keys(batch).length) post({ type: 'br', br: batch });

// the sound model's numbers as they are (z-scoring them made neighbours worse: 55.8% vs 57.1%)
const X = items.map((r) => Float64Array.from(r.feat));
const dist = (a, b) => { let s = 0; for (let k = 0; k < D; k++) { const d = a[k] - b[k]; s += d * d; } return s; };
// k nearest of `from` (indexes) to point i
function nearest(i, from, k) {
  const best = [];
  for (const j of from) {
    if (j === i) continue;
    const d = dist(X[i], X[j]);
    if (best.length < k) { best.push([d, j]); best.sort((a, b) => a[0] - b[0]); }
    else if (d < best[k - 1][0]) { best[k - 1] = [d, j]; best.sort((a, b) => a[0] - b[0]); }
  }
  return best;
}

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pos = new Array(items.length).fill(null);
const placed = items.map((r, i) => (r.mx != null ? i : -1)).filter((i) => i >= 0);

if (items.length < 4) {
  items.forEach((_, i) => { pos[i] = [0.5 + (rnd() - 0.5) * 0.5, 0.5 + (rnd() - 0.5) * 0.5]; });
} else if (rebuild || placed.length < items.length / 2) {
  // min dist 0.5 (not 0.1): on his shelf 0.1 packed most sounds into one tight blob
  const u = new UMAP({ nComponents: 2, nNeighbors: Math.min(15, items.length - 1), minDist: 0.5, random: rnd });
  post({ type: 'progress', what: 'finding neighbours' });
  const epochs = u.initializeFit(X.map((f) => Array.from(f)));
  for (let e = 0; e < epochs; e++) {
    u.step();
    if (e % 10 === 0) post({ type: 'progress', what: 'laying out', pct: Math.round((100 * e) / epochs) });
  }
  // the middle 98% fills 0..1 (same scale both ways). the few strays past that sit a little outside,
  // so they don't squash everything else into a blob
  const xy = u.getEmbedding();
  const q = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.floor(p * (arr.length - 1))];
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99);
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const c = (v) => Math.min(1.15, Math.max(-0.15, v));
  xy.forEach((p, i) => { pos[i] = [c(0.5 + (p[0] - cx) / span), c(0.5 + (p[1] - cy) / span)]; });
} else {
  for (const i of placed) pos[i] = [items[i].mx, items[i].my];
  const todo = items.map((_, i) => i).filter((i) => !pos[i]);
  todo.forEach((i, n) => {
    const nn = nearest(i, placed, 6);
    let x = 0, y = 0, w = 0;
    for (const [d, j] of nn) { const wt = 1 / (Math.sqrt(d) + 1e-3); x += pos[j][0] * wt; y += pos[j][1] * wt; w += wt; }
    // a little jitter so two near-identical sounds don't sit exactly on top of each other
    pos[i] = [x / w + (rnd() - 0.5) * 0.004, y / w + (rnd() - 0.5) * 0.004];
    if (n % 200 === 0) post({ type: 'progress', what: 'placing new sounds', pct: Math.round((100 * n) / todo.length) });
  });
}

// ---------- what each one is (kick, snare, bass...), by ear ----------
// a word in the file's own name decides. everything else goes by its audio: the 15 samples of the same kind that sound
// closest and do have a word vote, closer ones counting more and common sounds (there are far more keys than vocals)
// counting less. close = the sound model's numbers + how bright it is + how long it is.
// on 1,909 of flah's samples, never compared with their own pack: 82% right (it was 74% with 10 plain votes), and 95%
// when four fifths of the vote agree. so a sample with only a folder's word gets overruled when 90% say otherwise
if (guess) {
  post({ type: 'progress', what: 'telling sounds apart' });
  const kind = items.map((r) => kindOf(r));
  const own = items.map((r) => soundOf(r, true)), word = items.map((r) => soundOf(r));
  const labelled = { loop: [], oneshot: [] }, count = {};
  items.forEach((r, i) => { if (word[i]) { labelled[kind[i]].push(i); count[word[i]] = (count[word[i]] || 0) + 1; } });
  // the model's distances vary by shelf: scaled so two random samples are 1 apart
  let sc = 0;
  for (let n = 0; n < 4000; n++) sc += dist(X[Math.floor(rnd() * items.length)], X[Math.floor(rnd() * items.length)]);
  sc = sc / 4000 || 1;
  // brightness and length go in as two more numbers, weighed the way the test above found best
  const W = D + 2, V = new Float32Array(items.length * W);
  items.forEach((r, i) => {
    for (let k = 0; k < D; k++) V[i * W + k] = X[i][k] / Math.sqrt(sc);
    const b = r.br !== undefined ? r.br : br[r.id];
    V[i * W + D] = (b == null ? 11 : b) * Math.sqrt(0.08);
    V[i * W + D + 1] = Math.log2(Math.max(0.03, r.duration || 1)) * Math.sqrt(0.05);
  });
  const K = 15, sound = {};
  items.forEach((r, i) => {
    if (own[i]) return;
    const nd = new Float64Array(K).fill(Infinity), ni = new Int32Array(K).fill(-1);
    for (const j of labelled[kind[i]]) {
      if (j === i) continue;
      let d = 0;
      for (let a = i * W, b = j * W, e = a + W; a < e; a++, b++) { const z = V[a] - V[b]; d += z * z; if (d >= nd[K - 1]) break; }
      if (d >= nd[K - 1]) continue;
      let at = K - 1;
      while (at > 0 && nd[at - 1] > d) { nd[at] = nd[at - 1]; ni[at] = ni[at - 1]; at--; }
      nd[at] = d; ni[at] = j;
    }
    const got = ni.filter((j) => j >= 0).length;
    if (!got) return;
    const votes = {}, far = nd[got - 1] + 1e-9;
    let all = 0, best = null;
    for (let n = 0; n < got; n++) { const s = word[ni[n]], w = Math.exp((-3 * nd[n]) / far) / count[s] ** 0.6; votes[s] = (votes[s] || 0) + w; all += w; }
    for (const s in votes) if (!best || votes[s] > votes[best]) best = s;
    if (!word[i] || (best !== word[i] && got === K && votes[best] / all > 0.9)) sound[r.id] = best;
  });
  Object.assign(guesses, sound);
}

const out = {};
items.forEach((r, i) => { out[r.id] = [Math.round(pos[i][0] * 10000) / 10000, Math.round(pos[i][1] * 10000) / 10000]; });
post({ type: 'done', pos: out, sound: guesses, br });
