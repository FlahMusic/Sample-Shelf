// the test gate: claude can't finish while the project's tests fail. a claude code Stop hook, set up in .claude/settings.json.
// what to run is in .claude/test-gate.json:
//   test:    list of commands, run at the same time. each one is a list: [program, ...arguments].
//   dir:     where to run them, from the project folder (default ".")
//   ignore:  files that can change without a new test run (regex list, default: .md files and .claude/)
//   minutes: longest a run may take (default 9, settings.json gives up at 10)
//   tries:   failed tries in a row before it lets go, saying out loud that the tests fail (default 4)
// nothing changed since the last pass = no new run. what it remembers is in .git/test-gate.json, never committed
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const ROOT = process.env.CLAUDE_PROJECT_DIR || path.join(__dirname, '..', '..');
const say = (o) => { process.stdout.write(JSON.stringify(o)); };
let cfg, dir, memo, state = {};
const save = () => fs.writeFileSync(memo, JSON.stringify(state, null, 1));

function git(...a) { return execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 }); }
// every file git knows or would add, by content
function mark() {
  const skip = (cfg.ignore || ['\\.md$', '(^|/)\\.claude/']).map((r) => new RegExp(r, 'i'));
  const h = crypto.createHash('sha1').update(JSON.stringify(cfg));
  for (const f of [...new Set(git('ls-files', '-co', '--exclude-standard', '-z').split('\0'))].sort()) {
    if (!f || skip.some((r) => r.test(f))) continue;
    h.update('\0' + f + '\0');
    try { h.update(fs.readFileSync(path.join(dir, f))); } catch { h.update('gone'); }
  }
  return h.digest('hex');
}
function run(cmd) {
  const [exe, ...args] = cmd;
  return new Promise((done) => {
    let text = '', late = false;
    // .\ or / in the name = a program inside the project
    const p = spawn(/[\\/]/.test(exe) && !path.isAbsolute(exe) ? path.join(dir, exe) : exe, args, { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = setTimeout(() => {
      late = true;
      if (process.platform === 'win32') try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* it ended */ } else p.kill('SIGKILL');
    }, (cfg.minutes || 9) * 60e3);
    const add = (b) => { text = (text + b).slice(-200000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const end = (code) => {
      clearTimeout(t);
      done({ cmd: cmd.join(' '), ok: code === 0 && !late, why: late ? 'took too long' : `exit ${code}`, text });
    };
    p.on('error', (e) => { add(e.message); end(-1); });
    p.on('close', end);
  });
}
// the lines that say what broke, or else the end of it
function gist(text) {
  const l = text.split(/\r?\n/).filter((x) => x.trim());
  const bad = l.filter((x) => /\b(fail(ed|ure|s)?|error|not ok|assert\w*|panicked)\b|✗|✘/i.test(x));
  return (bad.length ? bad.slice(0, 15) : l.slice(-15)).map((x) => x.slice(0, 300)).join('\n');
}

(async () => {
  let who = '';
  try { who = JSON.parse(fs.readFileSync(0, 'utf8')).session_id || ''; } catch { /* run by hand */ }
  const file = path.join(ROOT, '.claude', 'test-gate.json');
  if (!fs.existsSync(file)) return say({ systemMessage: 'test gate: no .claude/test-gate.json, nothing was tested' });
  cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  dir = path.resolve(ROOT, cfg.dir || '.');
  if (!Array.isArray(cfg.test) || !cfg.test.length || !cfg.test.every(Array.isArray)) throw new Error('"test" in .claude/test-gate.json has to be a list of commands, each one a list');
  memo = path.resolve(dir, git('rev-parse', '--git-dir').trim(), 'test-gate.json');
  try { state = JSON.parse(fs.readFileSync(memo, 'utf8')); } catch { /* first time */ }
  const now = mark();
  if (state.passed === now) return;
  if (state.who !== who) state.misses = 0; // a new session starts counting at one
  const t0 = Date.now();
  const res = await Promise.all(cfg.test.map(run));
  const bad = res.filter((r) => !r.ok), secs = Math.round((Date.now() - t0) / 1000);
  if (!bad.length) {
    state = { passed: now, at: new Date().toISOString(), secs };
    save();
    return say({ systemMessage: `test gate: passed (${secs} s)` });
  }
  state = { who, passed: null, misses: (state.misses || 0) + 1, failedAt: new Date().toISOString(), why: bad.map((r) => `${r.cmd}: ${r.why}`) };
  const n = state.misses, most = cfg.tries || 4;
  if (n >= most) state.misses = 0;
  save();
  const what = bad.map((r) => `${r.cmd} (${r.why})\n${gist(r.text)}`).join('\n\n');
  if (n >= most) return say({ systemMessage: `test gate: STILL FAILING after ${n} tries, this is not done\n${what}` });
  say({ decision: 'block', reason: `The tests fail, so this isn't finished (try ${n} of ${most}). Fix the cause, never the test or this gate just to get past it.${n > 1 ? ' If the same fix has now failed twice: stop trying, write what you learned in the README under "what we learned", and tell Flah it needs a fresh session, with the prompt for it. Say plainly that the tests fail.' : ''}\n\n${what}` });
})().catch((e) => say({ decision: 'block', reason: `The test gate itself broke, so nothing was tested: ${e.message}` }));
