// makes www/ from the desktop app's pages: node build.js [--test]
// --test adds the made-up sounds and the self test (src/selftest.js), for the online tests only
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const up = (...a) => path.join(__dirname, '..', ...a), here = (...a) => path.join(__dirname, ...a), out = (...a) => here('www', ...a);
const TEST = process.argv.includes('--test');

const NODE_BITS = /^(fs|path|worker_threads|child_process|ffmpeg-static|adm-zip|crypto)$/;
const bits = { name: 'node bits', setup(b) {
  b.onResolve({ filter: NODE_BITS }, () => ({ path: here('src', 'node-bits.js') }));
  // essentia's index also loads its plots and models. only these two are needed
  b.onResolve({ filter: /^essentia\.js$/ }, () => ({ path: 'essentia', namespace: 'pick' }));
  b.onLoad({ filter: /.*/, namespace: 'pick' }, () => ({ resolveDir: up('node_modules'), contents: "exports.EssentiaWASM = require('essentia.js/dist/essentia-wasm.umd.js').EssentiaWASM; exports.Essentia = require('essentia.js/dist/essentia.js-core.umd.js');" }));
} };

(async () => {
  fs.rmSync(out(), { recursive: true, force: true });
  fs.cpSync(up('renderer'), out('renderer'), { recursive: true });
  for (const f of ['keys', 'classify', 'spread']) { fs.mkdirSync(out('lib'), { recursive: true }); fs.copyFileSync(up('lib', f + '.js'), out('lib', f + '.js')); }
  fs.mkdirSync(out('node_modules', 'signalsmith-stretch'), { recursive: true });
  fs.copyFileSync(up('node_modules', 'signalsmith-stretch', 'SignalsmithStretch.js'), out('node_modules', 'signalsmith-stretch', 'SignalsmithStretch.js'));
  fs.copyFileSync(up('node_modules', 'rubberband-wasm', 'dist', 'rubberband.wasm'), out('renderer', 'rubberband.wasm'));
  fs.copyFileSync(up('THIRD-PARTY.txt'), out('renderer', 'licenses.txt'));
  fs.copyFileSync(here('src', 'phone.css'), out('renderer', 'phone.css'));

  const common = { bundle: true, minify: true, target: ['chrome100', 'safari16'], logLevel: 'warning', nodePaths: [up('node_modules')] };
  await esbuild.build({ ...common, entryPoints: [here('src', 'ear.js')], outfile: out('renderer', 'ear.js'), platform: 'browser', plugins: [bits], define: { __dirname: '"/"', 'require.resolve': 'String', global: 'self' }, inject: [here('src', 'buffer.js')] });
  await esbuild.build({ ...common, entryPoints: [here('src', 'phone.js')], outfile: out('renderer', 'phone.js'), define: { TEST: String(TEST) }, loader: { '.txt': 'text' } });
  if (TEST) {
    const { sounds } = require('../test/sounds');
    const dir = out('renderer', 'test');
    fs.mkdirSync(dir);
    const list = sounds(5);
    for (const s of list) fs.writeFileSync(path.join(dir, s.name), s.wav);
    // these the phone has to decode itself
    for (const name of fs.readdirSync(here('src', 'test'))) { fs.copyFileSync(here('src', 'test', name), path.join(dir, name)); list.push({ type: 'keys', name }); }
    fs.writeFileSync(path.join(dir, 'broken.wav'), 'not audio');
    fs.writeFileSync(path.join(dir, 'list.json'), JSON.stringify([...list.map(({ type, name, loop, bpm }) => ({ type, name, loop, bpm })), { type: '', name: 'broken.wav' }]));
    fs.copyFileSync(here('src', 'selftest.js'), out('renderer', 'selftest.js'));
  }

  // the desktop page, with the phone's backend in front and its layout on top
  let html = fs.readFileSync(up('renderer', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const swap = (a, b) => { if (html.split(a).length !== 2) throw new Error('index.html changed: ' + a); html = html.replace(a, () => b); };
  swap('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">');
  swap("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; style-src 'self'", "default-src 'self' capacitor://localhost https://localhost; script-src 'self' capacitor://localhost 'wasm-unsafe-eval'; img-src 'self' capacitor://localhost data:; style-src 'self' capacitor://localhost");
  swap('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="phone.css">');
  swap('<script src="../lib/keys.js"></script>', '<script src="phone.js"></script>\n<script src="../lib/keys.js"></script>');
  if (TEST) swap('<script src="map.js"></script>', '<script src="map.js"></script>\n<script src="selftest.js"></script>');
  fs.writeFileSync(out('renderer', 'index.html'), html);
  // capacitor opens www/index.html
  fs.writeFileSync(out('index.html'), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=renderer/index.html"><body style="background:#123a5e">');
  const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
  console.log(`www: ${(size(out()) / 1e6).toFixed(1)} mb${TEST ? ' (test)' : ''}`);
})().catch((e) => { console.error(e); process.exit(1); });
