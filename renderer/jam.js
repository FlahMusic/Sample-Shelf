/* global state, Keys, engine, ctx, master, load, processed, stop, letHeld, held, current, hasKey, named, drum, clash, fmtBpm, fmtKey, fmtSemis, fmtKeyShown, setStatus, idleLater, colorOf, radiusOf, drawMap, render, retime, PHONE, decks, lead, SignalsmithStretch, BLOCK_MS, nowText, last:writable, syncSky, mouseDown:writable */
// layers: loops playing together in one tempo and key, in a box over the page. drag them in, or let jam pick ones that
// fit. a layer comes in on the next beat, × takes it out, a click mutes it. nothing changes unless you do
const PARTS = ['drums', 'bass', 'keys', 'vocal'];
const LEVEL = { drums: 0.85, bass: 0.7, keys: 0.5, vocal: 0.5, other: 0.5 };

let jam = null; // the layers: { bpm, key, t0, parts: Map(sound id -> part), recent: [], busy, asks, bus, timer }, null = none
// part = { kind, auto (jam picked it), rec, beats, buf, out (a render, or null = the file as it is), semis, gain, an, srcs, next (beat), level, mute, by (semitones the live shifter adds) }

// how many beats a loop really is, when it's a whole number of bars. its own tempo: a detected one is fine-tuned to that
function barsOf(r) {
  if (r._kind !== 'loop' || !r.bpm || !r.duration || r.error || r._gone || !r.wav) return null;
  const b = (r.duration * r.bpm) / 60, beats = Math.round(b / 4) * 4;
  if (beats < 4 || beats > 64 || Math.abs(b - beats) / beats > 0.012) return null;
  return { beats, bpm: r.bpmSrc === 'auto' ? (beats * 60) / r.duration : r.bpm };
}
const partsOf = (j) => [...j.parts.values()].sort((a, b) => PARTS.indexOf(a.kind) - PARTS.indexOf(b.kind));
const partOf = (r) => (drum(r) ? 'drums' : PARTS.includes(r._sound) ? r._sound : null);
// what a loop needs to go with the jam: speed, semitones, beats, and what that costs. null = too far off
function fitJam(r, kind, j, any) {
  const own = barsOf(r);
  if (!own) return null;
  let best = null;
  // half and double time count as the same tempo
  for (const k of [1, 0.5, 2]) {
    const beats = own.beats * k, rate = j.bpm / (own.bpm * k), far = 12 * Math.abs(Math.log2(rate)) + (k === 1 ? 0 : 0.5);
    if (beats >= 4 && beats % 4 === 0 && (!best || far < best.far)) best = { beats, rate: Math.abs(rate - 1) < 2e-4 ? 1 : rate, far };
  }
  if (!best || (!any && best.far > 2.6)) return null;
  let semis = 0;
  if (kind !== 'drums') {
    if (!hasKey(r)) { if (!any) return null; } else if (j.key) semis = Keys.lockShift(r.key, r.scale || j.key.scale, j.key.root, j.key.scale);
    if (!any && Math.abs(semis) > 4) return null;
  }
  return { ...best, semis, cost: best.far + Math.abs(semis) * 0.6 + (kind === 'drums' || named(r) ? 0 : 1.5) + (r.bpmSrc === 'auto' ? 1 : 0) + (best.beats > 16 ? 1 : 0) };
}
// what's shown is what it picks from. a part that has nothing there comes from the whole shelf
// skips what already played (or didn't fit) until there's nothing else. tried = not these at all
function pickPart(kind, j, tried) {
  const others = [...j.parts.values()].filter((p) => p.kind !== kind).map((p) => p.rec);
  const up = state.mode === 'stars' ? sky.stars.map((s) => s.r) : []; // on the stars page: from the stars first
  for (const [pool, again] of [[up], [state.view], [state.all], [state.view, true], [state.all, true]]) {
    let best = null, low = Infinity;
    for (const r of pool) {
      if (partOf(r) !== kind || j.parts.has(r.id) || tried.has(r) || (!again && j.recent.includes(r))) continue;
      const f = fitJam(r, kind, j);
      if (!f) continue;
      let c = f.cost + Math.random() * 3;
      for (const o of others) c += clash(o, r) * 0.6;
      if (c < low) { low = c; best = r; }
    }
    if (best) return best;
  }
  return null;
}
// ---------- it listens to a loop before letting it in (the file as it is, so before any stretching) ----------
// beat = how much of its attack lands on 16ths, over what chance would give: 1 = all of it, 0 = no more than chance, null = hardly any
// attacks (a pad). notes = how much of its sound is on each of the 12 notes
function earOf(r, buf, own) {
  if (r._ear && r._ear.bpm === own.bpm) return r._ear;
  const x = buf.getChannelData(0), sr = buf.sampleRate, H = Math.round(sr * 0.005), step = 15 / own.bpm, en = [];
  for (let i = 0; i + H < x.length; i += H) { let s = 0; for (let k = 0; k < H; k++) s += x[i + k] ** 2; en.push(Math.log10(1e-6 + s / H)); }
  let on = 0, all = 0;
  for (let i = 2; i < en.length; i++) {
    const d = en[i] - en[i - 2];
    if (d < 0.5) continue;
    const at = i * 0.005;
    all += d;
    if (Math.abs(at / step - Math.round(at / step)) * step < 0.025) on += d;
  }
  const luck = Math.min(0.95, 0.05 / step), notes = new Float64Array(12), N = 8192, hop = Math.max(N, Math.floor(x.length / 24));
  for (let m = 36; m < 84; m++) {
    const c = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((m - 69) / 12)) / sr);
    for (let a = 0; a + N <= x.length; a += hop) {
      let s1 = 0, s2 = 0;
      for (let k = 0; k < N; k++) { const s0 = x[a + k] * HANN[k] + c * s1 - s2; s2 = s1; s1 = s0; }
      notes[m % 12] += s1 * s1 + s2 * s2 - c * s1 * s2;
    }
  }
  return (r._ear = { bpm: own.bpm, beat: all > 4 ? (on / all - luck) / (1 - luck) : null, notes: [...notes] });
}
const HANN = Float32Array.from({ length: 8192 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 8192));
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
// how much of it is in the jam's key once it's moved there (any old notes: 0.58)
function inKey(notes, semis, key) {
  const all = notes.reduce((s, v) => s + v, 0) || 1, root = Keys.pitchClass(key.root);
  return SCALE[key.scale || 'minor'].reduce((s, n) => s + notes[(((root + n - semis) % 12) + 12) % 12], 0) / all;
}
// 0 = right on. over 1 = not letting it in
function offBy(r, kind, j, buf) {
  const f = fitJam(r, kind, j), ear = earOf(r, buf, barsOf(r));
  const time = ear.beat == null ? 0 : (1 - ear.beat) / (kind === 'drums' ? 0.6 : 0.85);
  return Math.max(time, kind === 'drums' || !j.key ? 0 : (1 - inKey(ear.notes, f.semis, j.key)) / (kind === 'vocal' ? 0.25 : 0.18));
}
// the first one that sounds right, else the closest of the ones it heard. listens to 4 at a time
async function hear(kind, j, keyOfIt) {
  let best = null, low = 2;
  const tried = new Set();
  for (let n = 0; n < 3; n++) {
    const four = [];
    for (let k = 0; k < 4; k++) { const r = pickPart(kind, j, tried); if (!r) break; tried.add(r); four.push(r); }
    const heard = await Promise.all(four.map((r) => load(r).catch(() => null)));
    if (jam !== j || !four.length) break;
    four.forEach((r, i) => {
      if (!heard[i]) return;
      const off = offBy(r, kind, keyOfIt ? { ...j, key: { root: r.key, scale: r.scale || 'minor' } } : j, heard[i]);
      if (off > 1 && !keyOfIt) j.recent.push(r);
      if (off < low) { low = off; best = r; }
    });
    if (low <= 1) break;
  }
  return jam !== j || (kind === 'vocal' && low > 1) ? null : best;
}
const jamShift = () => state.prefs.transpose || 0;
// the transpose moves the tune, not the drums under it
const semisIn = (f, kind) => f.semis + (kind === 'drums' ? 0 : jamShift());
async function makePart(r, kind, j, any) {
  const f = fitJam(r, kind, j, any);
  if (!f) return null;
  const semis = semisIn(f, kind);
  if (f.rate === 1 && !semis) return { kind, rec: r, beats: f.beats, semis, buf: await load(r), out: null };
  const opts = { rate: f.rate, semis, formant: !!r._vocal, drums: !semis && kind === 'drums' };
  const sig = `rb3|${f.rate.toFixed(6)}|${semis}|${opts.formant ? 'f' : ''}${opts.drums ? 'd' : ''}|${r.mtime}`;
  const key = kind === 'drums' || !j.key || !hasKey(r) ? '' : fmtKey({ key: Keys.PITCHES[(((Keys.pitchClass(j.key.root) + jamShift()) % 12) + 12) % 12], scale: j.key.scale });
  const w = { opts, sig, key: r.id + '|' + sig, label: [key, fmtBpm(j.bpm) + 'bpm'].filter(Boolean).join(' ') };
  j.wants.add(w.key);
  try {
    // it can be dropped from the queue by an ask from just before it was wanted here: then it's asked for again
    let got = null;
    for (let n = 0; n < 3 && !got && jam && jam.wants === j.wants; n++) { j.wants.add(w.key); got = await processed(r, w); }
    return got && { kind, rec: r, beats: f.beats, semis, buf: got.buf, out: got };
  } finally { j.wants.delete(w.key); }
}
// its renders stay in line while other sounds get picked
const jamWants = () => (jam ? [...jam.wants] : []);

// ---------- the clock: beats since the jam started ----------
const beatAt = (j, t = ctx.currentTime) => ((t - j.t0) * j.bpm) / 60;
const timeOf = (j, beat) => j.t0 + (beat * 60) / j.bpm;
const nextBar = (j, every = 4) => Math.max(0, Math.ceil((beatAt(j) + 0.35) / every) * every);
// for loops you play over it: they go at its tempo and pick up on its beat
const jamClock = () => jam && jam.t0 != null && { t0: jam.t0, input0: 0, rate: 1, dur: Infinity, loop: true, rec: { bpm: jam.bpm } };

function enter(j, p, beat) {
  p.slot = p.rec.id;
  const old = j.parts.get(p.slot), t = timeOf(j, beat);
  if (old) { leave(old, t); p.mute = old.mute; }
  p.gain = ctx.createGain(); p.cut = ctx.createGain(); p.dry = ctx.createGain(); p.an = ctx.createAnalyser(); p.an.fftSize = 512;
  p.gain.gain.value = loudness(p.buf) * LEVEL[p.kind];
  p.cut.gain.value = p.mute ? 0 : 1;
  p.dry.connect(p.gain); p.gain.connect(p.cut); p.cut.connect(p.an); p.an.connect(j.bus);
  p.srcs = []; p.next = beat; p.level = 0; p.from = beat; p.by = 0;
  j.parts.set(p.slot, p);
  j.recent.push(p.rec);
  while (j.recent.length > 80) j.recent.shift();
  tickJam(j); showJam();
}
function leave(p, t) {
  p.gain.gain.setValueAtTime(p.gain.gain.value, t);
  p.gain.gain.linearRampToValueAtTime(0, t + 0.012);
  for (const s of p.srcs) try { s.stop(t + 0.02); } catch { /* over already */ }
  if (p.node) p.node.schedule({ active: false, output: t + 0.02 });
  p.left = true;
  setTimeout(() => { p.gain.disconnect(); p.an.disconnect(); if (p.node) { p.node.disconnect(); shifters.push(p.node); p.node = null; } }, (t - ctx.currentTime) * 1000 + 300);
}
// quiet, but it keeps its place: back in on the beat, right away
function mutePart(slot, on) {
  const j = jam, p = j && j.parts.get(slot);
  if (!p) return;
  p.mute = on ?? !p.mute;
  p.cut.gain.setTargetAtTime(p.mute ? 0 : 1, ctx.currentTime, 0.008);
  showJam();
}
// ---------- a transpose or a key is heard right away: a live shifter covers for a part until its render is made ----------
const shifters = []; // idle ones. they never go away by themselves, so they get used again
async function bend(j, to) {
  if (!decks[0] || !decks[0].node) return;
  await Promise.all([...j.parts.values()].map(async (p) => {
    const f = fitJam(p.rec, p.kind, { ...to, bpm: j.bpm }, true);
    if (!f || p.left) return;
    const by = semisIn(f, p.kind) - p.semis;
    if (by === p.by) return;
    p.by = by;
    if (by && !p.node) {
      const node = shifters.pop() || await SignalsmithStretch(ctx).then(async (x) => { await x.configure({ blockMs: BLOCK_MS }); return x; });
      if (p.left || jam !== j || p.node) { shifters.push(node); if (p.left || jam !== j) return; }
      else {
        p.node = node; p.wet = ctx.createGain(); p.wet.gain.value = 0;
        node.connect(p.wet); p.wet.connect(p.gain);
        node.dropBuffers();
        node.addBuffers(Array.from({ length: p.buf.numberOfChannels }, (_, c) => p.buf.getChannelData(c)));
        p.fresh = true;
      }
    }
    if (!p.node) return;
    const t = ctx.currentTime + lead, spb = 60 / j.bpm;
    if (p.by && p.fresh) {
      p.fresh = false;
      const from = Math.max(t, timeOf(j, p.from));
      p.node.schedule({ active: true, input: (beatAt(j, from) % p.beats) * spb, output: from, rate: 1, semitones: p.by, formantCompensation: !!p.rec._vocal, loopStart: 0, loopEnd: Math.min(p.buf.duration, p.beats * spb) });
    } else if (p.by) p.node.schedule({ semitones: p.by, output: t });
    else { p.fresh = true; p.node.schedule({ active: false, output: t + 0.08 }); }
    for (const [g, v] of [[p.dry, p.by ? 0 : 1], [p.wet, p.by ? 1 : 0]]) g.gain.setTargetAtTime(v, t, 0.012);
  }));
}
// every pass of a loop starts at its own spot on the beat, so nothing drifts apart however long it goes
function tickJam(j) {
  if (jam !== j || j.t0 == null) return;
  const until = beatAt(j) + (1.6 * j.bpm) / 60, spb = 60 / j.bpm;
  for (const p of j.parts.values()) {
    while (p.next < until) {
      const at = p.next % p.beats, len = p.beats - at, t = timeOf(j, p.next), late = Math.max(0, ctx.currentTime - t);
      const s = ctx.createBufferSource(), g = ctx.createGain(), secs = len * spb;
      s.buffer = p.buf; s.connect(g); g.connect(p.dry);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.002);
      g.gain.setValueAtTime(1, t + secs - 0.004); g.gain.linearRampToValueAtTime(0, t + secs);
      s.start(t + late, at * spb + late, secs - late);
      s.onended = () => { p.srcs.splice(p.srcs.indexOf(s), 1); g.disconnect(); };
      p.srcs.push(s); p.next += len;
    }
    p.an.getFloatTimeDomainData(j.wave);
    let sum = 0;
    for (const v of j.wave) sum += v * v;
    p.level = Math.min(1, Math.max(Math.sqrt(sum / j.wave.length) * 5, p.level * 0.72));
    if (p.el) p.el.style.setProperty('--l', p.level.toFixed(2));
  }
}
const stamp = (j) => [j.bpm, j.key && j.key.root, j.key && j.key.scale, jamShift()].join();
async function newPart(kind, j, first) {
  for (let n = 0; n < 4; n++) {
    const was = stamp(j), r = (!n && first) || await hear(kind, j);
    if (!r || jam !== j) return null;
    const p = await makePart(r, kind, j).catch(() => null);
    if (jam !== j) return null;
    if (p && stamp(j) === was) return p;
  }
  return null;
}
const newJam = () => ({ bpm: 0, key: null, t0: null, parts: new Map(), recent: [], wants: new Set(), wave: new Float32Array(512), busy: new Set(), asks: new Map(), none: new Set() });
// the first part is ready: the clock starts with it
function begin(j, part) {
  stop();
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -8; lim.ratio.value = 12; lim.attack.value = 0.002; lim.release.value = 0.12;
  j.bus = ctx.createGain(); j.bus.gain.value = j.hush ? 0 : 1; j.bus.connect(lim); lim.connect(master); j.lim = lim;
  j.t0 = ctx.currentTime + 0.08; j.sig = stamp(j);
  enter(j, part, 0);
  j.timer = setInterval(() => tickJam(j), 60);
  retime(); render(); drawMap();
}

// a sound went out to the daw: quiet, so nothing plays over it there. the set stays, a click or a key in here brings it back
function hushJam(on) {
  const j = jam;
  if (!j || !!j.hush === on) return;
  j.hush = on;
  if (j.bus) j.bus.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.01);
  showJam();
}
function unhush(e) {
  if (!jam || !jam.hush || (e.target.closest && e.target.closest('#jamStop'))) return;
  hushJam(false);
  if (e.type === 'click' ? e.target.closest && e.target.closest('#pp') : e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); } // ▶ and space only do that
}
window.addEventListener('click', unhush, true);
window.addEventListener('keydown', unhush, true);
// nothing in it and nothing on its way: the box goes
const shutIfEmpty = (j) => { if (!j.parts.size && !j.busy.size && !j.filling) stopJam(); else showJam(); };

// ---------- picked by hand: in, muted, back in ----------
// the + in the player, the l key and dropping a loop on the box
function layer(r) {
  if (!r || r._kind !== 'loop') { setStatus(r ? 'only loops can be layered' : 'pick a loop first'); return; }
  if (jam && (jam.parts.has(r.id) || jam.asks.has(r.id))) { if (jam.parts.has(r.id)) dropPart(jam, r.id); else joinJam(r); return; }
  if (!barsOf(r)) { setStatus(r.bpm ? "it isn't a whole number of bars, so it can't loop in time" : 'it needs a bpm first'); return; }
  joinJam(r);
}
async function joinJam(r) {
  const j = jam || (jam = newJam()), id = r.id;
  hushJam(false);
  if (j.parts.has(id)) { mutePart(id); return; }
  if (j.asks.delete(id)) { j.busy.delete(id); shutIfEmpty(j); return; } // clicked again before it was ready: never mind
  const ask = {}, mine = () => jam === j && j.asks.get(id) === ask, kind = partOf(r) || 'other', p = state.prefs;
  j.asks.set(id, ask); j.busy.add(id); showJam();
  try {
    await engine();
    if (ctx.state !== 'running') await ctx.resume();
    if (!mine()) return;
    // the first one sets the tempo, so it starts right away. the first with a key sets that
    if (!j.bpm) j.bpm = p.sync ? p.syncBpm : barsOf(r).bpm;
    const key = p.lockKey ? { root: p.lockRoot, scale: p.lockScale } : kind !== 'drums' && hasKey(r) ? { root: r.key, scale: r.scale || 'minor' } : null;
    if (!j.key && key) { j.key = key; if (j.sig) j.sig = stamp(j); }
    load(r).then((buf) => { if (!mine() && !(jam === j && j.parts.has(id))) return; last = { rec: r, buf, peaks: null }; nowText(r); render(); }, () => {});
    let part = null;
    for (let n = 0; n < 4; n++) {
      const was = stamp(j);
      part = await makePart(r, kind, j, true);
      if (!mine()) return;
      if (part && stamp(j) === was) break;
      part = null;
    }
    if (!part) throw new Error('it changed too much');
    if (state.playingId === id) stop(); // it was playing by itself: not twice
    if (j.t0 == null) begin(j, part); else enter(j, part, nextBar(j, 1));
  } catch (err) {
    if (!mine()) return;
    setStatus(r._gone ? "the file isn't there any more" : `can't play: ${err.message}`);
    j.asks.delete(id); j.busy.delete(id); shutIfEmpty(j);
  } finally { if (mine()) { j.asks.delete(id); j.busy.delete(id); showJam(); } }
}
function dropPart(j, slot) {
  const p = j.parts.get(slot);
  if (!p) return;
  leave(p, ctx.currentTime + 0.01); j.parts.delete(slot);
  shutIfEmpty(j);
}
// gets the other stars ready one by one while it plays, so they join right away
async function warm(j, recs) {
  if (PHONE) return; // one at a time there: it would hold up the one you tap
  const no = (j.warming = (j.warming || 0) + 1);
  for (const r of recs) {
    while (j.busy.size && jam === j && j.warming === no) await new Promise((ok) => setTimeout(ok, 200));
    if (jam !== j || j.warming !== no) return;
    if (!j.parts.has(r.id) && barsOf(r)) await makePart(r, partOf(r) || 'other', j, true).catch(() => null);
  }
}

// the jam button: fills in what's missing (drums, bass, keys, a vocal) with loops that fit what's there. pressed again:
// other ones for what it picked. what you put in yourself stays
async function startJam() {
  if (jam && (jam.filling || (jam.t0 == null && jam.busy.size))) return;
  const j = jam || (jam = newJam()), p = state.prefs, had = j.parts.size;
  j.filling = true; hushJam(false); showJam();
  const say = (s) => { if (jam !== j) return; if (!j.parts.size) stopJam(); setStatus(s); };
  try {
    await engine();
    if (ctx.state !== 'running') await ctx.resume();
    if (jam !== j) return;
    const mine = (k) => partsOf(j).filter((x) => x.kind === k), missing = PARTS.filter((k) => !mine(k).length);
    const gaps = missing.filter((k) => !j.none.has(k)); // nothing fitted there last time: then it's other ones for the rest
    let todo = gaps.length ? gaps : PARTS.filter((k) => mine(k).every((x) => x.auto));
    if (missing.length === 1 && missing[0] === 'vocal' && had) todo = PARTS.filter((k) => mine(k).every((x) => x.auto)); // often nothing sings in key
    let lead2 = null;
    // you put one in while this was starting: it goes from that one
    const yours = async () => {
      while (jam === j && j.t0 == null && j.asks.size) await new Promise((ok) => setTimeout(ok, 50));
      if (jam === j && j.t0 == null) { j.bpm = 0; j.key = null; }
      return j.t0 != null;
    };
    if (!had) {
      // from the loop that's playing, else from some drums that keep time (with nothing locked: any tempo)
      const seed = state.playingId ? current() : state.mode === 'stars' ? sky.a : null;
      let kind = seed && barsOf(seed) && partOf(seed), first = kind ? seed : null;
      for (const k of ['drums', 'bass', 'keys']) for (const pool of [state.view, state.all]) {
        if (first) break;
        const l = pool.filter((r) => partOf(r) === k && barsOf(r) && (!p.sync || fitJam(r, k, { bpm: p.syncBpm })));
        for (let n = 0; n < 6 && l.length; n++) {
          const r = l.splice(Math.floor(Math.random() * l.length), 1)[0], buf = await load(r).catch(() => null);
          if (jam !== j) return;
          if (!buf) continue;
          first = r; kind = k;
          if (offBy(r, k, { bpm: barsOf(r).bpm, key: null }, buf) <= 1) break;
        }
      }
      if (await yours()) todo = todo.filter((k) => !mine(k).length);
      else {
      if (jam !== j) return;
      if (!first) { say('no loops to jam with'); return; }
      j.bpm = p.sync ? p.syncBpm : barsOf(first).bpm;
      if (p.lockKey) j.key = { root: p.lockRoot, scale: p.lockScale };
      else if (kind !== 'drums' && hasKey(first)) j.key = { root: first.key, scale: first.scale || 'minor' };
      const part = await makePart(first, kind, j, true);
      if (jam !== j) return;
      if (!part) { say("couldn't start it. try again"); return; }
      part.auto = first !== seed;
      if (j.t0 == null) begin(j, part); else enter(j, part, nextBar(j));
      todo = todo.filter((k) => k !== kind);
      }
      if (jam !== j) return;
    }
    // no key yet: it comes from the first bass or keys loop that fits, worked out while the drums play
    for (const k of ['bass', 'keys']) {
      if (j.key) break;
      const r = await hear(k, j, true); // one that really is in the key it says
      if (jam !== j) return;
      if (r && !j.key) { lead2 = r; j.key = { root: r.key, scale: r.scale || 'minor' }; j.sig = stamp({ ...j, bpm: +j.sig.split(',')[0] }); }
    }
    await Promise.all(todo.map(async (k) => {
      const part = await newPart(k, j, lead2 && partOf(lead2) === k ? lead2 : null);
      if (jam !== j) return;
      if (!part) { j.none.add(k); return; }
      j.none.delete(k);
      if (j.parts.has(part.rec.id)) return;
      // the new one takes over from the old one on the same beat
      const beat = nextBar(j), t = timeOf(j, beat);
      for (const x of mine(k)) if (x.auto) { part.mute = x.mute; leave(x, t); j.parts.delete(x.slot); }
      part.auto = true;
      enter(j, part, beat);
    }));
  } catch (err) { say(`couldn't start it: ${err.message}`); }
  finally { j.filling = false; if (jam === j) { if (!j.parts.size && !j.busy.size) stopJam(); else showJam(); } }
}
function stopJam() {
  const j = jam;
  if (!j) return;
  jam = null;
  clearInterval(j.timer); clearTimeout(j.tuning);
  if (j.bus) {
    j.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    setTimeout(() => { for (const p of j.parts.values()) { for (const s of p.srcs) try { s.stop(); } catch { /* over */ } if (!p.left) leave(p, ctx.currentTime); } j.bus.disconnect(); j.lim.disconnect(); }, 200);
  }
  showJam(); render(); drawMap(); retime();
  if (ctx) idleLater();
}
// a lock or the transpose moved: every part gets made again, and they all switch on the same bar
function retuneJam() {
  const j = jam, p = state.prefs;
  if (!j || j.t0 == null) return;
  const bpm = p.sync ? p.syncBpm : j.bpm, key = p.lockKey ? { root: p.lockRoot, scale: p.lockScale } : j.key;
  const sig = stamp({ bpm, key });
  if (sig === j.sig) return;
  j.sig = sig;
  bend(j, { key }).catch(() => {});
  clearTimeout(j.tuning);
  j.tuning = setTimeout(async () => {
    j.tune = sig; showJam();
    const to = { ...j, bpm, key }, were = [...j.parts.values()], made = await Promise.all(were.map((x) => makePart(x.rec, x.kind, to, true).catch(() => null)));
    if (j.tune === sig) j.tune = null;
    if (jam !== j || j.sig !== sig) return;
    const beat = nextBar(j), t = timeOf(j, beat);
    j.bpm = bpm; j.key = key; j.t0 = t - (beat * 60) / bpm;
    for (const m of made) if (m && j.parts.has(m.rec.id)) { m.auto = j.parts.get(m.rec.id).auto; enter(j, m, beat); }
    // one that couldn't be made doesn't carry on at the old tempo. one that came in meanwhile joins again
    for (const x of [...j.parts.values()]) if (!made.includes(x)) { leave(x, t); j.parts.delete(x.slot); if (!were.includes(x)) joinJam(x.rec); }
    showJam();
  }, 350);
}
$('#jamBtn').addEventListener('click', startJam);
$('#jamStop').addEventListener('click', stopJam);
$('#layer').addEventListener('click', () => layer(current()));

// ---------- the box: a line a layer. click = mute, × = out, drag = into the daw ----------
function showJam() {
  const j = jam, r = current();
  if (state.mode === 'stars') syncSky();
  document.body.classList.toggle('jamming', !!j);
  $('#jamBtn').classList.toggle('on', !!j);
  $('#jamBtn').classList.toggle('busy', !!(j && j.filling));
  $('#layer').classList.toggle('on', !!(j && r && j.parts.has(r.id)));
  $('#jam').hidden = !j && !carried;
  const on = !!((j && !j.hush) || state.playingId);
  $('#pp').textContent = on ? '■' : '▶'; document.body.classList.toggle('playing', on);
  $('.jamtop').hidden = !j;
  if (!j) { $('#jamParts').replaceChildren(); return; }
  $('#jamNow').textContent = j.t0 == null ? '' : [fmtBpm(Math.round(j.bpm * 10) / 10), j.key && fmtKey({ key: Keys.PITCHES[(((Keys.pitchClass(j.key.root) + jamShift()) % 12) + 12) % 12], scale: j.key.scale })].filter(Boolean).join(' · ');
  $('#jamNow').classList.toggle('busy', !!j.tune);
  const row = (k, rec, cls) => {
    const el = document.createElement('div');
    el.className = 'part' + cls;
    el.dataset.k = k; el.draggable = !PHONE;
    el.style.setProperty('--c', colorOf(rec));
    el.title = rec.name + (PHONE ? '' : '\nclick = mute. drag = into your daw');
    el.innerHTML = '<i></i><span></span><button class="out" title="take it out">×</button>';
    el.children[1].textContent = rec.name.replace(/\.[^.]+$/, '');
    return el;
  };
  const coming = [...j.asks.keys()].filter((id) => !j.parts.has(id)).map((id) => state.byId.get(id)).filter(Boolean);
  $('#jamParts').replaceChildren(...partsOf(j).map((p) => (p.el = row(p.slot, p.rec, p.mute ? ' mute' : ''))), ...coming.map((x) => row(x.id, x, ' busy')));
}
$('#jamParts').addEventListener('click', (e) => {
  const el = e.target.closest('.part'), j = jam;
  if (!el || !j) return;
  const k = el.dataset.k;
  if (e.target.closest('.out')) { if (j.parts.has(k)) dropPart(j, k); else if (j.asks.has(k)) joinJam(state.byId.get(k)); return; }
  mutePart(k);
});
const jamFile = (p) => (p.out ? { id: p.out.id, sig: p.out.sig, label: p.out.label, rate: p.out.rate, chans: p.out.chans } : p.rec.wav);
// slot = one part, nothing = all that isn't muted
function dragJam(slot) {
  if (!jam) return;
  const parts = slot ? [jam.parts.get(slot)].filter(Boolean) : partsOf(jam).filter((p) => !p.mute);
  if (parts.some((p) => p.by) || jam.tune) { setStatus('rendering… drag it again in a moment'); return; }
  const files = parts.map(jamFile);
  if (!files.length) return;
  if (!PHONE) mouseDown = false; // it stops once it's out of the window
  window.shelf.drag(files);
}
$('#jam').addEventListener('dragstart', (e) => {
  e.preventDefault();
  const el = e.target.closest('.part');
  dragJam(el && el.dataset.k);
});
$('#jamAll').addEventListener('click', () => { if (PHONE) dragJam(); });

// ---------- on the map: its dots joined up, light running round on the beat, a ring off each one as loud as it is ----------
function drawJam(g2, at) {
  const j = jam;
  if (!j || j.t0 == null) return;
  const b = beatAt(j);
  if (b < 0) return;
  const f = b % 1, on = partsOf(j).filter((p) => !p.mute && b >= p.from).map((p) => ({ p, q: at(p.rec) })).filter((x) => x.q);
  g2.save();
  g2.globalCompositeOperation = 'lighter';
  const n = on.length, legs = n > 2 ? n : n - 1;
  for (let i = 0; i < legs; i++) {
    const a = on[i], z = on[(i + 1) % n], ca = colorOf(a.p.rec), cz = colorOf(z.p.rec);
    const gr = g2.createLinearGradient(a.q.sx, a.q.sy, z.q.sx, z.q.sy);
    gr.addColorStop(0, ca); gr.addColorStop(1, cz);
    g2.strokeStyle = gr;
    g2.globalAlpha = 0.16 + 0.3 * (1 - f) ** 2; g2.lineWidth = 7; g2.beginPath(); g2.moveTo(a.q.sx, a.q.sy); g2.lineTo(z.q.sx, z.q.sy); g2.stroke();
    g2.globalAlpha = 0.85; g2.lineWidth = 1.5; g2.stroke();
    // the light: one trip a beat, with a tail
    for (let s = 0; s < 7; s++) {
      const t = f - s * 0.035;
      if (t < 0) break;
      g2.globalAlpha = 0.8 * (1 - s / 7);
      g2.fillStyle = s ? cz : '#f0fffb';
      g2.beginPath(); g2.arc(a.q.sx + (z.q.sx - a.q.sx) * t, a.q.sy + (z.q.sy - a.q.sy) * t, 4.5 - s * 0.45, 0, Math.PI * 2); g2.fill();
    }
  }
  for (const { p, q } of on) {
    const c = colorOf(p.rec), rad = radiusOf(q), R = rad + 10 + p.level * 46;
    const glow = g2.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, R);
    glow.addColorStop(0, c + 'cc'); glow.addColorStop(0.45, c + '50'); glow.addColorStop(1, c + '00');
    g2.globalAlpha = 0.45 + 0.55 * p.level; g2.fillStyle = glow;
    g2.beginPath(); g2.arc(q.sx, q.sy, R, 0, Math.PI * 2); g2.fill();
    // a wave out from it on the beat, a big one on the bar
    const first = Math.floor(b) % 4 === 0;
    g2.globalAlpha = (1 - f) ** 2 * (first ? 0.9 : 0.5); g2.strokeStyle = c; g2.lineWidth = first ? 2.5 : 1.5;
    g2.beginPath(); g2.arc(q.sx, q.sy, rad + 6 + f * (first ? 90 : 42), 0, Math.PI * 2); g2.stroke();
  }
  g2.restore();
}
