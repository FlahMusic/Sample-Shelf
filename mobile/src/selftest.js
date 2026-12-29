// the online test on a phone (build.js --test): from an empty shelf through scanning, the map, taps, playing,
// stretching and saving, on made-up sounds. the result goes on the page as window.selfTest and through the console
(async () => {
  const results = [], t00 = Date.now();
  const check = (name, ok, more = '') => { results.push({ name, ok: !!ok, more: String(more) }); console.log(`${ok ? 'ok    ' : 'FAIL  '}${name}${more === '' ? '' : ' · ' + more}`); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, secs) => { for (const t = Date.now(); Date.now() - t < secs * 1000; await sleep(120)) { try { if (fn()) return true; } catch { /* not yet */ } } return false; };
  const errors = [];
  window.addEventListener('error', (e) => errors.push(e.message)); window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason && e.reason.message || e.reason)));
  // where it is, every 5 s: tells slow from stuck
  let doing = 'opening';
  const beat = setInterval(() => console.log(`NOW ${((Date.now() - t00) / 1000).toFixed(0)} s ${doing} · ${state.all.length} heard, scanning ${!!state.scanning}, map ${JSON.stringify(map.progress || null)}${errors.length ? ' · ' + errors.slice(-2).join(' / ') : ''}`), 5000);
  const stage = async (s, ms = 0) => { window.selfStage = s; console.log('STAGE ' + s); await sleep(ms && /iPhone/.test(navigator.userAgent) ? 15000 : ms); }; // an iphone simulator is slow at screenshots
  // a tap on the map: the pointer events a finger makes. a made-up finger can't be captured, so that one call is off
  canvas.setPointerCapture = () => {};
  const tap = async (x, y) => { const b = canvas.getBoundingClientRect(), o = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: b.left + x, clientY: b.top + y }; canvas.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 })); await sleep(40); window.dispatchEvent(new PointerEvent('pointerup', o)); canvas.dispatchEvent(new PointerEvent('pointerup', o)); };
  try {
    const { db, files, saveDb, Folders } = window.shelfTest;
    await until(() => state.settings.roots && typeof map !== 'undefined', 20);
    check('opens', !!document.querySelector('#mapView'), `${innerWidth} x ${innerHeight}`);
    check('starts by asking for a folder', await until(() => !$('#start').hidden || !$('#empty').hidden, 5));
    await stage('start', 2500);
    $('#start').hidden = true;
    const list = await (await fetch('test/list.json')).json(), good = list.filter((s) => s.type);
    doing = 'reading the test sounds';
    if (!db.roots.length) {
      // the test's sounds come with the app. on android the real folder picker is tested apart from this
      for (const s of list) s.size = (await (await fetch('test/' + encodeURIComponent(s.name))).arrayBuffer()).byteLength;
      const was = Folders.list;
      const here = async () => ({ files: list.map((s) => ({ path: (s.type ? s.type + '/' : '') + s.name, uri: new URL('test/' + encodeURIComponent(s.name), location.href).pathname, size: s.size, mtime: 1 })) });
      try { Folders.list = here; } catch { /* a native plugin's methods can't be swapped */ }
      if (Folders.list !== here) window.testList = here;
      db.roots.push({ id: 'test', path: '/pack' }); saveDb();
      void was;
    }
    doing = 'starting the scan';
    applySettings(await window.shelf.init());
    const t0 = Date.now();
    await toggleScan();
    doing = 'scanning';
    check('scan finds every sound', await until(() => state.all.length >= list.length && !state.scanning && state.all.filter((r) => r.mx != null).length >= good.length && !map.progress, 240), `${state.all.filter((r) => !r.error).length} in ${((Date.now() - t0) / 1000).toFixed(0)} s · ${state.all.filter((r) => r.error && r.name !== 'broken.wav').slice(0, 2).map((r) => r.error).join(', ')}`);
    check('a broken file is only marked', state.all.filter((r) => r.error).length === 1);
    const own = state.all.filter((r) => /\.(mp3|flac)$/.test(r.name));
    check('mp3 and flac', own.length === 2 && own.every((r) => !r.error && r.feat && Math.abs(r.duration - 0.9) < 0.1), own.map((r) => r.error || r.duration.toFixed(2)).join(', '));
    const loops = state.all.filter((r) => r._kind === 'loop');
    check('loop tempos', loops.length === 10 && loops.every((r) => Math.abs(r.bpm - +r.name.match(/(\d+)bpm/)[1]) < 0.6), loops.length);
    setMode('list'); refilter(); await stage('list', 2500);
    check('rows show', document.querySelectorAll('#list .row').length > 5);
    setMode('map'); await sleep(1200); await stage('map', 2500);
    check('everything measured is on the map', map.pts.length === good.length, map.isles.map((i) => `${i.sound} ${i.n}`).join(', '));
    const c = map.cells.find((x) => x.sound === 'kick');
    const inside = () => { const q = proj(c.x, c.y, c.z); return (pxScale * c.R) / q[2] >= Math.min(VW, VH) * 0.26; };
    for (let i = 0; i < 3 && !inside(); i++) {
      const q = proj(c.x, c.y, c.z), R = (pxScale * c.R) / q[2];
      let at = null;
      for (let r = 0; r < R && !at; r += 2) for (let a = 0; a < 6.3 && !at; a += 0.3) { const x = q[0] + Math.cos(a) * r, y = q[1] + Math.sin(a) * r; if (!hit(x, y, 16) && hitCell(x, y) === c) at = [x, y]; }
      if (!at) goIn(c); else await tap(...at);
      await sleep(900);
    }
    check('tapping a bubble goes in', inside());
    const dot = c.pts[2], q = proj(dot.x, dot.y, dot.z);
    await tap(q[0], q[1]); await sleep(900);
    check('tapping a dot picks that dot', map.anchor === dot.r, map.anchor && map.anchor.name);
    check('and plays it', await until(() => last && last.rec === dot.r, 10), ctx && ctx.state);
    check('live stretcher', !!(decks[0] && decks[0].node), decks[0] && decks[0].node ? '' : 'no audio worklet: waits for renders');
    check('similar finds its own kind', map.list.slice(0, 4).filter((r) => r._sound === 'kick').length >= 2, map.list.slice(0, 4).map((r) => r.name).join(', '));
    // two loops at once, on one beat
    const lp = (s) => state.all.find((r) => r.name.startsWith(s));
    await play(lp('synth loop 100'), { toggle: false }); await hold(); await play(lp('drum loop 110'), { toggle: false }); await until(() => held && live, 5);
    check('hold keeps a loop under the next', held && live && held.deck !== live.deck && Math.abs(live.rate - 100 / 110) < 1e-6, JSON.stringify({ held: held && held.rec.name, live: live && live.rec.name, rate: live && live.rate, to: targetBpm(), decks: decks.length, ctx: ctx.state, says: $('#status').textContent }));
    letHeld(); stop();
    // a jam: drums first, the rest on the beat, all of one length to the bar
    await startJam();
    await until(() => jam && jam.parts.size >= 2 && [...jam.parts.values()].every((p) => p.level > 0.03), 40);
    const j = jam && [...jam.parts.values()];
    check('jam', j && j.length >= 2 && j.every((p) => p.level > 0.03 && p.from % 4 === 0 && Math.abs(p.buf.duration - (p.beats * 60) / jam.bpm) < 0.06), j && j.map((p) => `${p.rec.name} ${p.level.toFixed(2)}`).join(', '));
    const off = [...document.querySelectorAll('#jam, #jam *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > innerWidth + 1); });
    check('its bar fits', !off.length && !!document.querySelector('.part'), off.length);
    await stage('jam', 2500);
    stopJam();
    // stars: a sound and what goes with it. tap = in, tap again = muted
    skyAround(state.all.find((r) => r.name.startsWith('synth loop 105'))); setMode('stars'); await sleep(1800);
    const boxes = sky.stars.map((s) => s.el.querySelector('span').getBoundingClientRect()), room = skyBox.getBoundingClientRect();
    const lap = boxes.some((p, i) => boxes.some((q, k) => k > i && p.left < q.right - 2 && q.left < p.right - 2 && p.top < q.bottom - 2 && q.top < p.bottom - 2)), out = boxes.some((p) => p.left < room.left || p.right > room.right || p.bottom > room.bottom || p.top < room.top);
    check('stars', sky.stars.length >= 3 && sky.edges.length > 0 && !lap && !out, JSON.stringify({ n: sky.stars.length, lap, out, w: room.width, h: room.height }));
    const drumS = sky.stars.find((s) => s.r._drum || drum(s.r));
    sky.stars[0].el.click(); await until(() => jam && jam.t0 != null, 15); if (drumS) drumS.el.click();
    check('two stars play together', await until(() => jam && jam.parts.size === 2 && [...jam.parts.values()].every((p) => p.level > 0.03), 40), jam && [...jam.parts.values()].map((p) => p.rec.name).join(', '));
    if (drumS) { drumS.el.click(); await sleep(900); check('a tap mutes one', jam.parts.get(drumS.r.id).mute && jam.parts.get(drumS.r.id).level < 0.02); drumS.el.click(); }
    await stage('stars', 2500);
    stopJam(); setMode('map'); setAnchor(dot.r); await play(dot.r, { toggle: false });
    await stage('pick', 2500);
    const loop = state.all.find((r) => r.name.startsWith('synth loop 100'));
    const got = await window.shelf.render(loop.id, 'test', { rate: 1.25, semis: 3, formant: false, drums: false });
    let peak = 0; for (const v of got.chans[0]) peak = Math.max(peak, Math.abs(v));
    check('stretch makes the right length', Math.abs(got.chans[0].length / got.rate - loop.duration / 1.25) < 0.002 && peak > 0.1, `${loop.duration.toFixed(2)} s to ${(got.chans[0].length / got.rate).toFixed(2)} s`);
    applyUpdates(await window.shelf.update([loop.id], { fav: true }));
    await sleep(300);
    const kept = await new Promise((ok, no) => { const r = indexedDB.open('shelf'); r.onerror = no; r.onsuccess = () => { const a = r.result.transaction('files').objectStore('files').getAll(); a.onsuccess = () => ok(a.result); a.onerror = no; }; });
    check('the shelf is saved', kept.length === files.size && kept.find((r) => r.id === loop.id).fav === true, kept.length);
    const wide = [...document.querySelectorAll('header > *, #find > *, #player > *, #knobs > *, #recenter, .sidetop > *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1 || b.bottom > innerHeight + 1); });
    check('nothing hangs off the screen', !wide.length, wide.map((e) => e.id || e.className).join(', '));
    const ms = []; for (let i = 0; i < 30; i++) { const t = performance.now(); drawMap(); paint(); ms.push(performance.now() - t); }
    ms.sort((a, b) => a - b); check('a frame is quick', ms[15] < 16, ms[15].toFixed(1) + ' ms');
    openSettings(true); await stage('settings', 2500); openSettings(false);
  } catch (err) { check('test ran', false, err.stack || err); }
  check('no errors on the page', !errors.length, errors.slice(0, 3).join(' | '));
  clearInterval(beat);
  const bad = results.filter((r) => !r.ok).length;
  window.selfTest = { agent: navigator.userAgent, secs: Math.round((Date.now() - t00) / 1000), bad, results };
  console.log('SELFTEST ' + JSON.stringify(window.selfTest));
  await stage('done');
})();
