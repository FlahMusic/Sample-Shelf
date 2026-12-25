// the sound model, in a process of its own: a graphics driver that falls over can't take the app with it.
// in: { id, mel } -> out: { id, feat } (feat null = it failed). starts on the cpu right away, and moves to the graphics
// card (webgpu) once that has given the same answers faster: trying it can take minutes while a game has the card. on flah's pc: 11 ms a sound in batches of 8 against 195
const os = require('os');
const { FRAMES, MELS, melOf, reduce, SR } = require('./clap');

const BATCH = 8, SIZE = FRAMES * MELS;
const ort = require('onnxruntime-node');
const file = process.argv[2];
let session = null, old = null, busy = false; // old = the cpu one, let go once nothing runs on it
const queue = [];

async function embed(s, mels) {
  const data = new Float32Array(mels.length * SIZE);
  mels.forEach((m, i) => data.set(m, i * SIZE));
  const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [mels.length, 1, FRAMES, MELS]) });
  const e = res[s.outputNames[0]].data, d = e.length / mels.length;
  return mels.map((_, i) => e.slice(i * d, (i + 1) * d));
}
const like = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };

const onCpu = () => ort.InferenceSession.create(file, { intraOpNumThreads: Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))) });
async function tryGpu(cpu) {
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
    if (b.every((e, i) => like(e, a[i]) > 0.999) && tg < tc) return gpu;
  } catch { /* no usable graphics card */ }
  if (gpu) try { await gpu.release(); } catch { /* going anyway */ }
  return null;
}

async function work() {
  if (busy || !session) return;
  busy = true;
  while (queue.length) {
    const jobs = queue.splice(0, BATCH);
    let out;
    const s = session;
    try { out = (await embed(s, jobs.map((j) => j.mel))).map(reduce); } catch { out = jobs.map(() => null); }
    jobs.forEach((j, i) => process.send({ id: j.id, feat: out[i] && out[i].every(Number.isFinite) ? out[i] : null }));
  }
  busy = false;
  if (old) { old.release(); old = null; }
}
process.on('message', (m) => { queue.push(m); work(); });
process.on('disconnect', () => process.exit(0));
onCpu().then(async (cpu) => {
  session = cpu; process.send({ on: 'cpu' }); work();
  const gpu = await tryGpu(cpu);
  if (!gpu) return;
  session = gpu; process.send({ on: 'gpu' });
  if (busy) old = cpu; else cpu.release();
}).catch((err) => { process.send({ failed: String(err.message || err) }); process.exit(1); });
