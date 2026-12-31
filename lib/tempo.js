// tempo from beat this! activations (50 per second, beat + downbeat logits).
// every tempo is scored by how strongly the model's beats and downbeats land on its grid, nudged towards
// 115 bpm so a half- or double-time pair goes the way loops are usually named.
// - trimmed loop (one of its whole-bar tempos, 1, 2, 3, 4, 6, 8… bars, scores about as well as the best free
//   tempo): that bar tempo, exact.
// - anything else (a loop with a tail, a song, a groove cut anywhere): the best tempo from a 50-220 sweep.
// measured on 220 of flah's loops whose names state the bpm (max 4 per folder): right on 89.5% (drums 93.5%).
// 41 of flah's songs with a bpm in the name, first 30 s, half and double count as right: 24 (13 before 2026-12-31).
// essentia's RhythmExtractor2013, used before: 28%. loops with a tail (simulated): about 44%. HANDOFF round 15.

const FPS = 50;
const VERSION = 'bt4'; // records measured with this get rec.tempo = VERSION
// from this many seconds on, fine-tuning the heard spacing helps. 240 loops cut at odd lengths, exact hits: under 8 s
// 220 without it and 82 with it, from 10 s on it's never worse (36 long loops and 42 songs cut at 11 to 26 s)
const LONG = 10;
const BARS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const W = { beat: 1, down: 1, prior: 1, fit: 0.15, gap: 0.3 };
const sig = (x) => 1 / (1 + Math.exp(-x));

function peaks(a, thr) {
  const p = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] < thr) continue;
    let top = true;
    for (let j = Math.max(0, i - 3); j <= Math.min(a.length - 1, i + 3); j++) if (a[j] > a[i]) { top = false; break; }
    if (top && (!p.length || i - p[p.length - 1] > 1)) p.push(i);
  }
  return p;
}
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

// mean activation on the best-placed grid with this spacing (in frames)
function grid(a, per) {
  let best = 0;
  for (let ph = 0; ph < per; ph += 0.5) {
    let s = 0, n = 0;
    for (let t = ph; t < a.length; t += per) {
      const i = Math.round(t);
      if (i >= a.length) break;
      s += Math.max(a[i], a[i - 1] || 0, a[i + 1] || 0);
      n++;
    }
    if (n && s / n > best) best = s / n;
  }
  return best;
}

// beatLogits, downLogits: arrays at 50/s. dur: the file's length in seconds.
// -> { bpm, sure, stand, trimmed }. sure = mean beat activation on the chosen grid (0..1); stand = how far the
// best grid beats a typical one (worker.js uses both to keep pads and held notes from getting a tempo)
function tempoOf(beatLogits, downLogits, dur) {
  const b = Array.from(beatLogits, sig), d = Array.from(downLogits, sig);
  const score = (bpm) => W.beat * grid(b, (60 * FPS) / bpm) + W.down * grid(d, (240 * FPS) / bpm) - W.prior * Math.log2(bpm / 115) ** 2;

  // free: sweep, then fine-tune the best. stand = how far the best beat grid stands out from a typical one
  // (no nudge in it): a real groove has one tempo that fits far better, a pad or a held note fits none
  let free = null, fs = -Infinity;
  const plain = [];
  for (let bpm = 50; bpm <= 220; bpm += 0.5) {
    const s = score(bpm);
    plain.push(s + W.prior * Math.log2(bpm / 115) ** 2);
    if (s > fs) { fs = s; free = bpm; }
  }
  plain.sort((x, y) => x - y);
  const stand = plain[plain.length - 1] - plain[plain.length >> 1];
  // fine-tune without the nudge: it only picks between half / double, it mustn't pull 120 towards 115
  const plainAt = (bpm) => W.beat * grid(b, (60 * FPS) / bpm) + W.down * grid(d, (240 * FPS) / bpm);
  const fine = (c) => { let best = c, bs = -Infinity; for (let x = c * 0.97; x <= c * 1.03; x += 0.05) { const s = plainAt(x); if (s > bs) { bs = s; best = x; } } return best; };
  free = fine(free); fs = score(free);

  // bar tempos, plus the beat spacing the model hears (and half / double) as the alternatives
  const cand = [];
  // over 40 s it's a song or a long take, not a trimmed loop: no bar tempos
  if (dur <= 40) for (const bars of BARS) { const bpm = (240 * bars) / dur; if (bpm >= 50 && bpm <= 220) cand.push({ bpm, fit: true }); }
  const bp = peaks(b, 0.5);
  if (bp.length >= 3) {
    const ibi = (60 * FPS) / median(bp.slice(1).map((x, i) => x - bp[i]));
    for (const m of [0.5, 1, 2]) { const bpm = ibi * m; if (bpm >= 50 && bpm <= 220 && !cand.some((c) => Math.abs(c.bpm / bpm - 1) < 0.02)) cand.push({ bpm, fit: false }); }
  }
  let bar = null, bs = -Infinity;
  for (const c of cand) { const s = score(c.bpm) + (c.fit ? W.fit : 0); if (s > bs) { bs = s; bar = c; } }
  // a trimmed loop's bar pick scores about as well as the free sweep. a loop with a tail: every bar tempo is off,
  // so its grid falls apart and the free one wins clearly
  const gap = bar ? fs - score(bar.bpm) : Infinity;
  const trimmed = !!bar && gap <= W.gap;
  // the spacing the model hears is counted in whole steps (21 of them = 142.9), so it gets fine-tuned too, but only
  // after it won: before, it beats the right bar tempo of some loops. not on short sounds: too few beats to tune on
  const pick = !trimmed ? { bpm: free, fit: false } : bar.fit || dur < LONG ? bar : { bpm: fine(bar.bpm), fit: false };
  const sure = Math.round(grid(b, (60 * FPS) / pick.bpm) * 100) / 100;
  return { bpm: pick.fit ? Math.round(pick.bpm * 100) / 100 : Math.round(pick.bpm * 10) / 10, sure, stand: Math.round(stand * 100) / 100, trimmed };
}

// does this guessed tempo have to be heard again? bt3 only got the long ones wrong that sit on a whole step
const onStep = (bpm) => [0.5, 1, 2].some((m) => { const n = Math.round((60 * FPS * m) / bpm); return Math.abs((60 * FPS * m) / n - bpm) < 0.051; });
const stale = (r) => r.tempo !== VERSION && !(r.tempo === 'bt3' && !(r.bpm && r.duration >= LONG && onStep(r.bpm)));

module.exports = { tempoOf, stale, FPS, W, VERSION };
