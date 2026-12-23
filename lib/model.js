// the sound model, in a process of its own: a graphics driver that falls over can't take the app with it.
// in: { id, mel } -> out: { id, feat } (feat null = it failed). runs on the graphics card (webgpu) when that gives the
// same answers as the cpu and is faster, else on the cpu. on flah's pc: 11 ms a sound in batches of 8 against 195
const os = require('os');
const { FRAMES, MELS, melOf, reduce, SR } = require('./clap');

const BATCH = 8, SIZE = FRAMES * MELS;
const ort = require('onnxruntime-node');
const file = process.argv[2];
let session = null, busy = false;
const queue = [];

async function embed(s, mels) {
  const data = new Float32Array(mels.length * SIZE);
  mels.forEach((m, i) => data.set(m, i * SIZE));
  const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [mels.length, 1, FRAMES, MELS]) });
  const e = res[s.outputNames[0]].data, d = e.length / mels.length;
  return mels.map((_, i) => e.slice(i * d, (i + 1) * d));
}
const like = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };

async function pick() {
  const cpu = await ort.InferenceSession.create(file, { intraOpNumThreads: Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))) });
  let gpu = null;
  try {
    gpu = await ort.InferenceSession.create(file, { executionProviders: ['webgpu'], logSeverityLevel: 3 });
    // a few made-up sounds through both
    const mels = Array.from({ length: BATCH }, (_, k) => melOf(Float32Array.from({ length: SR }, (_, i) => Math.sin((i * (k + 1) ** 2 * 200) / SR) * Math.exp((-i * (k + 1)) / SR) * 0.5)));
    await embed(gpu, mels); // the first run builds its shaders
    let t = performance.now();
    const a = await embed(gpu, mels);
    const tg = (performance.now() - t) / BATCH;
    t = performance.now();
    const b = await embed(cpu, mels.slice(0, 2));
    const tc = (performance.now() - t) / 2;
    if (b.every((e, i) => like(e, a[i]) > 0.999) && tg < tc) { cpu.release(); return ['gpu', gpu]; }
  } catch { /* no usable graphics card */ }
  if (gpu) try { await gpu.release(); } catch { /* going anyway */ }
  return ['cpu', cpu];
}

async function work() {
  if (busy || !session) return;
  busy = true;
  while (queue.length) {
    const jobs = queue.splice(0, BATCH);
    let out;
    try { out = (await embed(session, jobs.map((j) => j.mel))).map(reduce); } catch { out = jobs.map(() => null); }
    jobs.forEach((j, i) => process.send({ id: j.id, feat: out[i] && out[i].every(Number.isFinite) ? out[i] : null }));
  }
  busy = false;
}
process.on('message', (m) => { queue.push(m); work(); });
process.on('disconnect', () => process.exit(0));
pick().then(([on, s]) => { session = s; process.send({ on }); work(); }, (err) => { process.send({ failed: String(err.message || err) }); process.exit(1); });
