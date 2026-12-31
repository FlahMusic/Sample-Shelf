// every test on this pc in one go, side by side, hidden: node test/all.js [folder for the screenshots]
// the app in three parts (smoke.js) + the phone app (mobile/). exit 1 when anything fails. no folder = nothing is kept
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const electron = require('electron');
const keep = process.argv[2] && path.resolve(process.argv[2]);
const out = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-all-'));
const models = path.join(process.env.APPDATA || '', 'sample-shelf', 'models'); // already here = no 118 mb download
const env = { ...process.env, EACH: process.env.EACH || '5', ...(!process.env.MODELS && fs.existsSync(models) ? { MODELS: models } : {}) };

const run = (name, exe, args, more) => new Promise((done) => {
  const p = spawn(exe, args, { cwd: root, windowsHide: true, env: { ...env, ...more } });
  let text = '';
  const add = (b) => { text += b; };
  p.stdout.on('data', add); p.stderr.on('data', add);
  p.on('error', (e) => { add(e.message); });
  p.on('close', (n, sig) => {
    const code = n === 0 ? 0 : n || sig || 1;
    const lines = text.split(/\r?\n/), good = lines.filter((l) => /^ok\b/.test(l)).length;
    console.log(`${code ? 'FAIL' : 'ok  '}  ${name}: ${good} checks good`);
    if (code) console.log((lines.filter((l) => /^FAIL/.test(l)).join('\n') || lines.slice(-15).join('\n')).slice(0, 4000));
    done(!code);
  });
});
// one run at a time: they'd share mobile/www
const lock = path.join(os.tmpdir(), 'shelf-all.lock');
async function turn() {
  const free = () => { try { fs.rmSync(lock, { force: true }); } catch { /* windows is still busy with it: the next look gets it */ } };
  for (let odd = 0; ;) {
    let who = 0;
    // windows says EPERM, not EEXIST, while the run before this one is just deleting it
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) { if (!['EEXIST', 'EPERM', 'EBUSY'].includes(e.code) || odd > 30) throw e; }
    try { who = +fs.readFileSync(lock, 'utf8') || 0; } catch { /* gone or busy: look again */ }
    // no number in it: somebody is just writing or deleting it. still none after 30 looks: a leftover
    if (who) { odd = 0; try { process.kill(who, 0); } catch { free(); continue; } } else if (++odd === 30) free();
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  process.on('exit', free);
}
(async () => {
  await turn();
  const phone = async () => !fs.existsSync(path.join(root, 'mobile')) || (await run('phone build', process.execPath, ['mobile/build.js', '--test']) && run('phone', electron, ['mobile/test-here.js', path.join(out, 'phone')]));
  const res = await Promise.all([
    run('stars', electron, ['test/smoke.js', path.join(out, 'stars')], { PART: 'stars' }),
    run('layers + jam', electron, ['test/smoke.js', path.join(out, 'layers')], { PART: 'layers' }),
    run('the rest', electron, ['test/smoke.js', path.join(out, 'rest')], { PART: 'rest' }),
    phone(),
    run('formats', process.execPath, ['test/formats.js']),
    run('convert', process.execPath, ['test/convert.js']),
    run('names', process.execPath, ['test/names.js']),
    run('tempo', process.execPath, ['test/tempo.js']),
    run('galaxy layout', process.execPath, ['test/spread.js']),
    ...(fs.existsSync(path.join(root, '.claude')) ? [run('test gate', process.execPath, ['.claude/hooks/test-gate.test.js'])] : []),
  ]);
  if (!keep) fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(path.join(root, 'mobile', 'www'), { recursive: true, force: true });
  process.exit(res.every(Boolean) ? 0 : 1);
})();
