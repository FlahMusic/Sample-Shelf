// does the gate do its job? on a made-up project in the temp folder: node .claude/hooks/test-gate.test.js
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-')), gate = path.join(__dirname, 'test-gate.js');
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : ': ' + JSON.stringify(got)}`); };
const put = (f, s) => fs.writeFileSync(path.join(T, f), s);
const stop = (session = 'a') => { const r = spawnSync(process.execPath, [gate], { input: JSON.stringify({ session_id: session }), env: { ...process.env, CLAUDE_PROJECT_DIR: T }, encoding: 'utf8', windowsHide: true }); return r.stdout ? JSON.parse(r.stdout) : {}; };
const blocked = (r) => r.decision === 'block';
const runs = () => fs.readFileSync(path.join(T, 'runs.log'), 'utf8').length;
const CFG = '{"test":[["node","t.js"]]}', LOG = "require('fs').appendFileSync('runs.log','x');";
try {
  spawnSync('git', ['init', '-q', T], { windowsHide: true });
  fs.mkdirSync(path.join(T, '.claude')); put('.gitignore', 'runs.log\n');
  let r = stop(); check('no config: says nothing was tested', !blocked(r) && /nothing was tested/.test(r.systemMessage), r);
  put('.claude/test-gate.json', CFG); put('t.js', LOG);
  r = stop(); check('good tests let it finish', /passed/.test(r.systemMessage), r);
  r = stop(); check('nothing changed: no new run', !r.decision && runs() === 1, r);
  put('notes.md', 'hi'); stop(); check('notes don\'t count as a change', runs() === 1, runs());
  put('new.js', '1'); stop(); check('a new file does', runs() === 2, runs());
  put('t.js', `${LOG}console.log('FAIL the thing');process.exit(1)`);
  r = stop(); check('a failing test blocks, and says which', blocked(r) && /FAIL the thing/.test(r.reason) && /try 1 of 4/.test(r.reason), r);
  r = stop(); check('second miss brings up the restart rule', blocked(r) && /failed twice/.test(r.reason), r);
  r = stop('b'); check('another session starts at one', /try 1 of 4/.test(r.reason), r);
  stop('b'); stop('b'); r = stop('b'); check('lets go after four, and says it fails', !r.decision && /STILL FAILING/.test(r.systemMessage), r);
  r = stop('b'); check('and blocks again next time', blocked(r), r);
  put('t.js', 'setInterval(() => {}, 1000)'); put('.claude/test-gate.json', CFG.replace('{', '{"minutes":0.03,'));
  r = stop('c'); check('a stuck test counts as failed', blocked(r) && /too long/.test(r.reason), r);
  put('.claude/test-gate.json', '{"test":"npm test"}');
  r = stop('d'); check('a wrong config blocks', blocked(r) && /gate itself broke/.test(r.reason), r);
} finally { fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
process.exit(bad ? 1 : 0);
