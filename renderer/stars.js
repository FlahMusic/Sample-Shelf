/* global $, state, map, jam, ctx, PHONE, COLORS, HOT, DRUMS, Keys, n, play, stop, stopJam, joinJam, dropPart, dragJam, warm, partOf, barsOf, partsOf, beatAt, startJam, similarTo, keyOff, keyOk, tempoOff, clash, named, current, dragOut, rowMenu, pickOnly, fmtBpmShown, fmtKeyShown, keyNow, fmtLen, hasKey, guessed, setStatus, mapPlayed */
// the stars page: one sound and the ones that go with it, as constellations. a figure = one type of sound, in its colour.
// the brighter a star, the better it goes with the one in the middle. click a loop = it joins the jam, again = muted
// (see joinJam). a one-shot plays once over it. double-click = that one goes in the middle
const skyBox = $('#starView'), skyCv = $('#sky'), sk = skyCv.getContext('2d'), skyEls = $('#skyStars');
const sky = { a: null, tab: null, page: 0, stars: [], figs: [], edges: [], W: 0, H: 0, born: 0, sig: '' };
const BOX = PHONE ? { w: 112, h: 62 } : { w: 164, h: 68 }; // a star with its label
const isOn = (r) => { const p = jam && jam.sky && jam.parts.get(r.id); return p ? (p.mute ? 'mute' : 'on') : jam && jam.busy.has(r.id) ? 'busy' : ''; };
const canJoin = (r) => r._kind === 'loop' && !!barsOf(r);

// ---------- which sounds ----------
// matches: loops by key, tempo and room in the frequencies, the best few of each type. similar: the closest by sound
function skyPick(a, room) {
  const byType = (list, per, types) => {
    const g = new Map();
    for (const it of list) { const t = it.r._sound || 'loop'; if (!g.has(t)) g.set(t, []); g.get(t).push(it); }
    // the middle one's own type always has a figure, then the types with the best match
    const own = a._sound || 'loop', order = [...g.keys()].sort((x, y) => (y === own) - (x === own) || g.get(x)[0].c - g.get(y)[0].c).slice(0, types);
    let more = false;
    const out = order.map((t) => { const l = g.get(t), at = (sky.page * per) % Math.max(1, l.length); if (l.length > per) more = true; return { type: t, list: l.slice(at, at + per) }; });
    return { out, more };
  };
  if (sky.tab === 'fits') {
    const list = [];
    for (const r of state.view) {
      if (r === a || r._kind !== 'loop' || r._gone || !barsOf(r)) continue;
      const ko = keyOff(a, r, true);
      if (!keyOk(ko)) continue;
      const to = tempoOff(a, r);
      if (to == null) continue;
      list.push({ r, c: (ko ? ko.cost : 6) + to + clash(a, r) + (ko && !ko.free && !named(r) ? 0.25 : 0) });
    }
    list.sort((x, y) => x.c - y.c);
    const types = Math.max(2, Math.min(5, Math.round(room / 4)));
    return byType(list, Math.max(2, Math.floor(room / Math.min(types, new Set(list.map((x) => x.r._sound || 'loop')).size || 1))), types);
  }
  const fit = map.fit, near = similarTo(a, false);
  map.fit = fit;
  const at = near.length > room ? (sky.page * room) % near.length : 0;
  const cut = near.slice(at, at + room).map((r, i) => ({ r, c: i }));
  // mostly one type: figures of up to 6, nearest first
  const out = byType(cut, room, 5).out.flatMap((f) => { const o = []; const k = Math.ceil(f.list.length / 6) || 1, per = Math.ceil(f.list.length / k); for (let i = 0; i < f.list.length; i += per) o.push({ type: f.type, list: f.list.slice(i, i + per) }); return o; });
  return { out, more: near.length > room };
}

// ---------- where they sit ----------
// like the real ones: each figure is a wandering line with a branch or two, now and then closed into a bowl. it tries
// a few skies and keeps the one with the fewest crossings and nothing on top of anything
const rngOf = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hashOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h; };
const cross2 = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)); return a !== c && a !== d && b !== c && b !== d && o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b); };
function lineHits(a, b, s) { // does the line a-b run through a star's label
  const x0 = s.x - BOX.w * 0.4, x1 = s.x + BOX.w * 0.4, y0 = s.y + 12, y1 = s.y + BOX.h - 16;
  for (let i = 1; i < 12; i++) { const x = a.x + ((b.x - a.x) * i) / 12, y = a.y + ((b.y - a.y) * i) / 12; if (x > x0 && x < x1 && y > y0 && y < y1) return true; }
  return false;
}
function skyLayout(figs, W, H, seed) {
  const top = PHONE ? 80 : 88, L = BOX.w / 2 + 6, X1 = W - L, Y1 = H - BOX.h + 8;
  let best = null, low = Infinity;
  for (let t = 0; t < 44; t++) {
    const rnd = rngOf(seed + t * 7919), stars = [], edges = [], turn = rnd() * 6.283, others = figs.length - 1;
    figs.forEach((f, g) => {
      const an = turn + ((g - 1) / Math.max(1, others)) * 6.283 + (rnd() - 0.5) * 0.5;
      let x = W / 2 + (g ? Math.cos(an) * W * 0.33 : (rnd() - 0.5) * 40), y = (top + Y1) / 2 + (g ? Math.sin(an) * (Y1 - top) * 0.36 : (rnd() - 0.5) * 30), dir = rnd() * 6.283;
      const mine = [];
      f.list.forEach((it, i) => {
        if (i) {
          // on from the last one, or a branch off an earlier one
          const from = i > 2 && rnd() < 0.28 ? mine[Math.floor(rnd() * (mine.length - 1))] : mine[mine.length - 1];
          dir += (rnd() - 0.5) * 2.1;
          const step = BOX.w * (0.62 + rnd() * 0.75);
          x = from.x + Math.cos(dir) * step; y = from.y + Math.sin(dir) * step * 0.72;
        }
        const s = { r: it.r, x, y, g, i, air: rnd() * 0.62 }; // how much room it likes round it: no two the same
        mine.push(s); stars.push(s);
      });
    });
    const heart = stars[0], hx = heart.x, hy = heart.y;
    for (let it = 0; it < 130; it++) {
      const cs = figs.map(() => [0, 0, 0]);
      for (const s of stars) { const c = cs[s.g]; c[0] += s.x; c[1] += s.y; c[2]++; }
      for (const s of stars) { const c = cs[s.g], k = 0.012; s.x += (c[0] / c[2] - s.x) * k; s.y += (c[1] / c[2] - s.y) * k; }
      for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) {
        const p = stars[i], q = stars[j], far = (p.g === q.g ? 6 : 30) + (it < 90 ? (p.air + q.air) * BOX.h * 0.6 : 0), dx = q.x - p.x || 0.01, dy = q.y - p.y || 0.01;
        const ox = BOX.w + far - Math.abs(dx), oy = BOX.h + far - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        // apart the short way, and always a bit sideways too, so they don't stack up in rows and columns
        const flat = ox / BOX.w < oy / BOX.h, mx = (Math.sign(dx) * ox) / (flat ? 2.2 : 7), my = (Math.sign(dy) * oy) / (flat ? 7 : 2.2);
        p.x -= mx; q.x += mx; p.y -= my; q.y += my;
      }
      heart.x += (hx - heart.x) * 0.3; heart.y += (hy - heart.y) * 0.3;
      // room to spare: the whole sky opens up into it
      if (it === 88) for (const [k, lo, hi, most] of [['x', L, X1, 1.5], ['y', top, Y1, 1.45]]) {
        const v = stars.map((s) => s[k]), a = Math.min(...v), b = Math.max(...v), f = Math.min(most, (hi - lo) / Math.max(1, b - a)), c = (a + b) / 2, to = f >= most ? Math.max(lo + ((b - a) * f) / 2, Math.min(hi - ((b - a) * f) / 2, c)) : (lo + hi) / 2;
        if (f > 1) for (const s of stars) s[k] = to + (s[k] - c) * f;
      }
      for (const s of stars) { s.x = Math.max(L, Math.min(X1, s.x)); s.y = Math.max(top, Math.min(Y1, s.y)); }
    }
    let bad = 0;
    // each figure's lines: the shortest way to join it up
    figs.forEach((f, g) => {
      const m = stars.filter((s) => s.g === g), inn = new Set([m[0]]), mine = [];
      while (inn.size < m.length) {
        let b = null, d = Infinity;
        for (const p of inn) for (const q of m) { if (inn.has(q)) continue; const e = Math.hypot(p.x - q.x, (p.y - q.y) * 1.3); if (e < d) { d = e; b = [p, q]; } }
        inn.add(b[1]); mine.push({ a: b[0], b: b[1], g });
        bad += Math.max(0, d / BOX.w - 2) * 40;
        // dead level or straight up looks ruled, not grown
        const lean = Math.abs(Math.sin(2 * Math.atan2(b[1].y - b[0].y, b[1].x - b[0].x)));
        bad += Math.max(0, 0.36 - lean) * 90;
      }
      // the bowl: one more short line that closes a loop of four or more
      if (m.length > 4 && rnd() < 0.6) {
        const hop = (p, q) => { let ring = [p], seen = new Set(ring), k = 0; while (ring.length) { if (ring.includes(q)) return k; k++; ring = ring.flatMap((z) => mine.filter((e) => e.a === z || e.b === z).map((e) => (e.a === z ? e.b : e.a))).filter((z) => !seen.has(z) && seen.add(z)); } return 0; };
        let b = null, d = BOX.w * 1.5;
        for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) { const e = Math.hypot(m[i].x - m[j].x, m[i].y - m[j].y); if (e < d && hop(m[i], m[j]) >= 3 && !stars.some((s) => s !== m[i] && s !== m[j] && lineHits(m[i], m[j], s))) { d = e; b = [m[i], m[j]]; } }
        if (b) mine.push({ a: b[0], b: b[1], g });
      }
      // and it bends on the way
      for (const e of mine) for (const o of mine) if (e !== o && (e.b === o.a)) { const v = Math.abs((e.b.x - e.a.x) * (o.b.y - o.a.y) - (e.b.y - e.a.y) * (o.b.x - o.a.x)) / (Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) * Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) || 1); bad += Math.max(0, 0.2 - v) * 60; }
      edges.push(...mine);
    });
    for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) { const ox = BOX.w - Math.abs(stars[i].x - stars[j].x), oy = BOX.h - Math.abs(stars[i].y - stars[j].y); if (ox > 4 && oy > 4) bad += 60 + (400 * Math.min(ox, oy)) / BOX.h; }
    for (let i = 0; i < edges.length; i++) { for (let j = i + 1; j < edges.length; j++) if (cross2(edges[i].a, edges[i].b, edges[j].a, edges[j].b)) bad += 130; for (const s of stars) if (s !== edges[i].a && s !== edges[i].b && lineHits(edges[i].a, edges[i].b, s)) bad += 30; }
    if (bad < low) { low = bad; best = { stars, edges, bad }; }
  }
  // each figure's name: over whichever of its stars has the room
  best.names = figs.map((f, g) => {
    let at = null, d = Infinity;
    for (const s of best.stars) {
      if (s.g !== g) continue;
      const y = s.y - 27;
      let c = s.y * 0.01 + (y < top - 34 ? 500 : 0);
      for (const o of best.stars) if (o !== s && Math.abs(o.x - s.x) < BOX.w * 0.75 && y > o.y - 20 && y < o.y + BOX.h + 6) c += 100;
      for (const e of best.edges) if (e.a === s || e.b === s) { const o = e.a === s ? e.b : e.a; if (o.y < s.y - 8 && Math.abs(o.x - s.x) < Math.abs(o.y - s.y) * 1.6) c += 40; }
      if (c < d) { d = c; at = { x: s.x, y }; }
    }
    return { ...at, type: f.type };
  });
  return best;
}

// ---------- a new sky ----------
function skyAround(r, tab) {
  if (r !== sky.a) { sky.page = 0; sky.tab = null; }
  sky.a = map.anchor = r; map.step = -1;
  if (tab) { sky.tab = tab; sky.page = 0; }
  buildSky();
}
// which one's in the middle when you come in: the picked one, else what played last, else any loop that others go with
function skyStart() {
  const ok = (r) => r && !r.error && !r._gone && r.wav;
  const r = [map.anchor, state.byId.get([...state.sel][0]), current(), sky.a].find((x) => ok(x) && state.byId.get(x.id) === x);
  if (r) return r;
  const l = state.view.filter((x) => ok(x) && canJoin(x) && x.key), any = l.length ? l : state.view.filter(ok);
  return any[Math.floor(Math.random() * any.length)] || null;
}
function buildSky() {
  if (state.mode !== 'stars') return;
  const a = sky.a, W = skyBox.clientWidth, H = skyBox.clientHeight;
  $('#skyTop').hidden = !a;
  if (!a || !W || !H) { sky.stars = []; sky.edges = []; sky.names = []; skyEls.replaceChildren(); drawSky(); return; }
  const loops = a._kind === 'loop';
  if (!sky.tab) sky.tab = canJoin(a) ? 'fits' : 'similar';
  $('#skyTabs').hidden = !loops;
  document.querySelectorAll('#skyTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === sky.tab));
  const room = Math.max(4, Math.min(PHONE ? 11 : 21, Math.floor((W * (H - 70)) / (BOX.w * BOX.h * 2.5)) - 1));
  const { out, more } = skyPick(a, room);
  $('#skyMore').hidden = !more;
  const own = a._sound || 'loop', figs = out.map((f) => ({ ...f, list: f.list.filter((x) => x.r !== a) }));
  let mine = figs.find((f) => f.type === own);
  if (mine) figs.splice(figs.indexOf(mine), 1); else mine = { type: own, list: [] };
  mine.list = [{ r: a, c: -1 }, ...mine.list.slice(0, 6)];
  figs.unshift(mine);
  // what's going in the jam stays up there when the rest changes. muted ones that left it are done
  const here = new Set(figs.flatMap((f) => f.list.map((x) => x.r)));
  if (jam && jam.sky) for (const p of partsOf(jam)) {
    if (here.has(p.rec)) continue;
    if (p.mute) { dropPart(jam, p.slot); continue; }
    const t = p.rec._sound || 'loop', f = figs.find((x) => x.type === t);
    if (f) f.list.splice(f === mine ? 1 : 0, 0, { r: p.rec, c: 0 }); else figs.push({ type: t, list: [{ r: p.rec, c: 0 }] });
  }
  const got = skyLayout(figs, W, H, hashOf(a.id + sky.tab + sky.page));
  // brightness: how well it goes, over all of them. few bright ones, most of them dimmer, like the real thing
  const cost = new Map(figs.flatMap((f) => f.list.map((x) => [x.r, x.c]))), rank = [...cost.keys()].sort((x, y) => cost.get(x) - cost.get(y));
  const was = new Map(sky.stars.map((s) => [s.r, s]));
  sky.stars = got.stars.map((s) => { const k = rank.indexOf(s.r) / Math.max(1, rank.length - 1), o = was.get(s.r); return { ...s, fx: o ? o.nx : s.x, fy: o ? o.ny : s.y, nx: s.x, ny: s.y, fresh: !o, mag: s.r === a ? 1 : 0.88 - 0.5 * k ** 0.7, ph: (hashOf(s.r.id) >>> 0) % 628 / 100, el: o && o.el }; });
  const of = new Map(got.stars.map((s, i) => [s, sky.stars[i]]));
  sky.edges = got.edges.map((e) => ({ a: of.get(e.a), b: of.get(e.b), c: COLORS[figs[e.g].type] || COLORS.none }));
  sky.names = got.names; sky.bad = got.bad; sky.W = W; sky.H = H; sky.born = performance.now();
  skyEls.replaceChildren(...sky.stars.map((s) => {
    const el = s.el || document.createElement('button');
    if (!s.el) { el.className = 'st'; el.draggable = !PHONE; el.innerHTML = '<span><b></b><em><i class="sb"></i><i class="sk"></i><i class="sl"></i></em></span>'; el.style.setProperty('--c', COLORS[s.r._sound] || COLORS.none); }
    el.style.width = BOX.w + 'px'; el.style.transform = `translate(${Math.round(s.x - BOX.w / 2)}px, ${Math.round(s.y - 18)}px)`;
    s.el = el; el._s = s;
    return el;
  }));
  syncSky();
  drawSky();
  if (jam && jam.sky) warm(jam, rank);
}
// names without what's written under them anyway
const shortName = (r) => {
  const s = r.name.replace(/\.[^.]+$/, ''), c = s.replace(/\.(nksf|nksn)$/i, '').replace(/[_]+/g, ' ').replace(/(^|[\s\-([])(\d{2,3}(\.\d+)?\s?bpm|bpm\s?\d{2,3})(?=$|[\s\-)\]])/ig, '$1').replace(/\(\s*\)|\[\s*\]/g, '').replace(/\s{2,}/g, ' ').replace(/^[\s\-]+|[\s\-]+$/g, '');
  return c || s;
};
// what the labels say and which ones are in, muted or on their way
function syncSky() {
  for (const s of sky.stars) {
    const r = s.r, on = isOn(r), [b, info] = s.el.firstChild.children, [bp, k, l] = info.children;
    s.on = on;
    s.el.className = 'st' + (on ? ' ' + on : '') + (r === sky.a ? ' me' : '') + (state.playingId === r.id ? ' playing' : '');
    b.textContent = '\u200e' + (r.fav ? '★ ' : '') + shortName(r) + '\u200e';
    bp.textContent = r._kind === 'loop' ? fmtBpmShown(r) : ''; k.textContent = keyNow(r); l.textContent = fmtLen(r.duration);
    k.classList.toggle('moved', keyNow(r) !== fmtKeyShown(r));
    s.el.title = `${r.name}\n${r.folder}`;
    s.el.setAttribute('aria-pressed', on === 'on');
  }
  drawSky();
}

// ---------- drawing ----------
const sprites = {};
function sprite(c) { // a star: glow, a hot middle and four thin rays
  if (sprites[c]) return sprites[c];
  const cv = document.createElement('canvas'); cv.width = cv.height = 192;
  const x = cv.getContext('2d'), M = 96, put = (r, stops) => { const g = x.createRadialGradient(M, M, 0, M, M, r); stops.forEach(([o, s]) => g.addColorStop(o, s)); x.fillStyle = g; x.beginPath(); x.arc(M, M, r, 0, 7); x.fill(); };
  x.globalCompositeOperation = 'lighter';
  put(96, [[0, c + '90'], [0.18, c + '48'], [0.45, c + '16'], [1, c + '00']]);
  for (const v of [0, 1]) {
    x.save(); x.translate(M, M); if (v) x.rotate(Math.PI / 2);
    const g = x.createLinearGradient(-88, 0, 88, 0); g.addColorStop(0, c + '00'); g.addColorStop(0.5, '#ffffffe0'); g.addColorStop(1, c + '00');
    x.fillStyle = g; x.beginPath(); x.moveTo(-88, 0); x.quadraticCurveTo(-8, -2, 0, -5); x.quadraticCurveTo(8, -2, 88, 0); x.quadraticCurveTo(8, 2, 0, 5); x.quadraticCurveTo(-8, 2, -88, 0); x.fill(); x.restore();
  }
  put(26, [[0, '#ffffff'], [0.42, '#ffffff'], [0.62, c], [1, c + '00']]);
  return (sprites[c] = cv);
}
let dust = null; // the far stars and a faint milky band, painted once
function dustFor(W, H, dpr) {
  if (dust && dust._k === W + 'x' + H + '@' + dpr) return dust;
  dust = document.createElement('canvas'); dust.width = W * dpr; dust.height = H * dpr; dust._k = W + 'x' + H + '@' + dpr;
  const x = dust.getContext('2d'), rnd = rngOf(20); x.scale(dpr, dpr);
  const mid = (u) => H * (0.78 - 0.56 * u + 0.08 * Math.sin(u * 7));
  for (let i = 0; i < 26; i++) { const u = i / 25, px = u * W, py = mid(u), R = 70 + rnd() * 90, g = x.createRadialGradient(px, py, 0, px, py, R); g.addColorStop(0, 'rgba(120, 190, 235, .05)'); g.addColorStop(1, 'rgba(120, 190, 235, 0)'); x.fillStyle = g; x.fillRect(px - R, py - R, 2 * R, 2 * R); }
  for (let i = 0; i < (W * H) / 2600; i++) {
    const band = rnd() < 0.5, px = rnd() * W, py = band ? mid(px / W) + (rnd() + rnd() + rnd() - 1.5) * 130 : rnd() * H, big = rnd() ** 7;
    x.fillStyle = `rgba(${rnd() < 0.3 ? '255, 236, 205' : '205, 234, 255'}, ${0.16 + rnd() * 0.3 + big * 0.3})`; x.beginPath(); x.arc(px, py, 0.45 + big * 1.1, 0, 7); x.fill();
  }
  return dust;
}
let skyRaf = 0, skyLast = 0;
const still = matchMedia('(prefers-reduced-motion: reduce)');
function drawSky() { if (state.mode === 'stars' && !skyRaf) skyRaf = requestAnimationFrame(skyFrame); }
function skyFrame(now) {
  skyRaf = 0;
  if (state.mode !== 'stars') return;
  const busy = jam || now - sky.born < 1500;
  // nothing playing: they only twinkle, a few frames a second is plenty
  if (busy || now - skyLast > 70) { skyLast = now; paintSky(now); }
  if (busy || (sky.stars.length && !still.matches)) drawSky();
}
const ease = (k) => 1 - (1 - Math.max(0, Math.min(1, k))) ** 3;
function paintSky(now = performance.now()) {
  const W = skyBox.clientWidth, H = skyBox.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (!W || !H) return;
  if (skyCv.width !== Math.round(W * dpr) || skyCv.height !== Math.round(H * dpr)) { skyCv.width = Math.round(W * dpr); skyCv.height = Math.round(H * dpr); }
  sk.setTransform(dpr, 0, 0, dpr, 0, 0);
  sk.clearRect(0, 0, W, H);
  sk.drawImage(dustFor(W, H, dpr), 0, 0, W, H);
  const age = still.matches ? 9e9 : now - sky.born, go = ease(age / 650), b = jam && jam.t0 != null ? beatAt(jam) : -1, f = b >= 0 ? b % 1 : 0, pulse = b >= 0 ? (1 - f) ** 2 : 0;
  for (const s of sky.stars) { s.nx = s.fx + (s.x - s.fx) * go; s.ny = s.fy + (s.y - s.fy) * go; const p = s.on === 'on' && jam && jam.parts.get(s.r.id); s.lv = p ? p.level : 0; s.R = 4 + s.mag * 6; }
  // the lines draw themselves in, one after the other
  sk.lineCap = 'round';
  sky.edges.forEach((e, i) => {
    const k = ease((age - 260 - i * 22) / 480);
    if (k <= 0) return;
    const { a, b: z } = e, dx = z.nx - a.nx, dy = z.ny - a.ny, d = Math.hypot(dx, dy) || 1, ga = a.R + 7, gz = z.R + 7;
    if (d < ga + gz + 4) return;
    const x0 = a.nx + (dx / d) * ga, y0 = a.ny + (dy / d) * ga, x1 = a.nx + (dx / d) * (ga + (d - ga - gz) * k), y1 = a.ny + (dy / d) * (ga + (d - ga - gz) * k);
    const both = a.on === 'on' && z.on === 'on', one = a.on === 'on' || z.on === 'on';
    sk.strokeStyle = e.c;
    if (both) { sk.globalAlpha = 0.16 + 0.26 * pulse; sk.lineWidth = 7; sk.beginPath(); sk.moveTo(x0, y0); sk.lineTo(x1, y1); sk.stroke(); }
    sk.globalAlpha = both ? 0.95 : one ? 0.7 : 0.46; sk.lineWidth = both ? 1.8 : 1.2;
    sk.beginPath(); sk.moveTo(x0, y0); sk.lineTo(x1, y1); sk.stroke();
    // light runs out from a star that's playing, once a beat
    if (one && b >= 0) for (const [p, q] of both ? [[[x0, y0], [x1, y1]]] : a.on === 'on' ? [[[x0, y0], [x1, y1]]] : [[[x1, y1], [x0, y0]]]) for (let t = 0; t < 6; t++) {
      const u = f - t * 0.035; if (u < 0) break;
      sk.globalAlpha = (both ? 0.85 : 0.5 * (1 - f)) * (1 - t / 6); sk.fillStyle = t ? e.c : '#f0fffb';
      sk.beginPath(); sk.arc(p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, 3 - t * 0.35, 0, 7); sk.fill();
    }
  });
  // the stars
  for (const s of sky.stars) {
    const c = COLORS[s.r._sound] || COLORS.none, x = s.nx, y = s.ny, mute = s.on === 'mute', on = s.on === 'on';
    const tw = still.matches ? 1 : 1 + 0.07 * Math.sin(now / 700 + s.ph) + 0.04 * Math.sin(now / 263 + s.ph * 3), come = s.fresh ? ease((age - 80) / 520) : 1;
    if (mute) { sk.globalAlpha = 0.75; sk.strokeStyle = c; sk.lineWidth = 1.6; sk.beginPath(); sk.arc(x, y, s.R * 0.8, 0, 7); sk.stroke(); continue; }
    const D = s.R * 9.4 * tw * come * (on ? 1.25 + s.lv * 0.75 : 1);
    sk.globalAlpha = come * (on ? 1 : 0.62 + 0.38 * s.mag);
    sk.drawImage(sprite(c), x - D / 2, y - D / 2, D, D);
    if (on && b >= 0) {
      const bar = Math.floor(b) % 4 === 0;
      sk.globalAlpha = pulse * (bar ? 0.85 : 0.45); sk.strokeStyle = c; sk.lineWidth = bar ? 2 : 1.3;
      sk.beginPath(); sk.arc(x, y, s.R + 6 + f * (bar ? 46 : 24), 0, 7); sk.stroke();
    }
    if (s.on === 'busy') { sk.globalAlpha = 0.95; sk.strokeStyle = HOT; sk.lineWidth = 2; const t = now / 260; sk.beginPath(); sk.arc(x, y, s.R + 8, t, t + 4.2); sk.stroke(); }
    if (s.r === sky.a) { sk.globalAlpha = 0.8 * come; sk.strokeStyle = HOT; sk.lineWidth = 1.3; sk.beginPath(); sk.arc(x, y, s.R + 5, 0, 7); sk.stroke(); }
  }
  // what each figure is
  sk.textAlign = 'center'; sk.font = `400 ${PHONE ? 10 : 12}px Michroma, Archivo, sans-serif`;
  const nk = ease((age - 500) / 500);
  for (const nm of sky.names || []) { sk.globalAlpha = nk * 0.95; sk.fillStyle = COLORS[nm.type] || COLORS.none; sk.fillText(nm.type, nm.x, nm.y); }
  sk.globalAlpha = 1;
}

// ---------- clicks ----------
function starPlay(r) {
  if (r._kind === 'loop' && canJoin(r)) { state.sel.clear(); state.cur = r; joinJam(r); mapPlayed(r); if (jam && jam.sky) warm(jam, sky.stars.map((s) => s.r).sort((x, y) => (y === sky.a) - (x === sky.a))); }
  else { pickOnly(r); play(r, { toggle: r._kind === 'loop' }); }
}
// the jam button here: the middle one with the best star of every other part
function jamSky() {
  if (!sky.a) return;
  const has = new Set(), pick = [];
  for (const s of [...sky.stars].sort((x, y) => y.mag - x.mag)) { const k = canJoin(s.r) && partOf(s.r); if (!k || has.has(k)) continue; has.add(k); pick.push(s.r); }
  if (pick.length < 2) { startJam(); return; } // nothing up here to jam with
  pick.sort((x, y) => (y === sky.a) - (x === sky.a));
  for (const r of pick) joinJam(r);
  if (jam) warm(jam, sky.stars.map((s) => s.r));
}
const starOf = (e) => { const el = e.target.closest('.st'); return el && el._s; };
skyEls.addEventListener('click', (e) => { const s = starOf(e); if (s && !(PHONE && Date.now() - heldAt < 700)) starPlay(s.r); });
skyEls.addEventListener('dblclick', (e) => { const s = starOf(e); if (s && s.r !== sky.a) skyAround(s.r); });
const skyMenu = (r) => { state.sel.clear(); state.sel.add(r.id); state.cur = r; rowMenu(r); };
skyEls.addEventListener('contextmenu', (e) => { e.preventDefault(); const s = starOf(e); if (s && !PHONE) skyMenu(s.r); });
skyEls.addEventListener('dragstart', (e) => { e.preventDefault(); const s = starOf(e); if (!s) return; if (jam && jam.parts.has(s.r.id)) dragJam(s.r.id); else dragOut([s.r]); });
// a phone: hold a star for its menu
let starT = 0, heldAt = 0;
skyEls.addEventListener('pointerdown', (e) => { const s = starOf(e); clearTimeout(starT); if (s && PHONE) starT = setTimeout(() => { heldAt = Date.now(); skyMenu(s.r); }, 480); });
for (const k of ['pointerup', 'pointercancel', 'pointermove']) skyEls.addEventListener(k, (e) => { if (k !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 4) clearTimeout(starT); });
$('#skyTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.tab !== sky.tab) skyAround(sky.a, b.dataset.tab); });
$('#skyMore').addEventListener('click', () => { sky.page++; buildSky(); });
let skyT = 0;
new ResizeObserver(() => { clearTimeout(skyT); if (state.mode === 'stars' && (skyBox.clientWidth !== sky.W || skyBox.clientHeight !== sky.H)) skyT = setTimeout(buildSky, 90); }).observe(skyBox);
