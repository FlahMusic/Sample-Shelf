// reads what the self test says while it runs: screenshots at each stage, the result at the end
const fs = require('fs'), path = require('path');
module.exports = function follow(child, out, shot, secs) {
  // (stopping closes the app: only after the last screenshot)
  return new Promise((end) => {
    const lines = [], raw = [];
    let part = '', over = false;
    const stop = (why) => {
      if (over) return;
      over = true; clearTimeout(late);
      const bad = lines.filter((l) => l.startsWith('FAIL')).length;
      const text = [...lines, why || (bad ? `${bad} failed` : 'all good')].join('\n');
      fs.writeFileSync(path.join(out, 'results.txt'), text + '\n');
      fs.writeFileSync(path.join(out, 'device.log'), raw.slice(-600).join('\n'));
      console.log(text);
      child.kill();
      end(!why && !bad);
    };
    const late = setTimeout(() => { shot('stuck'); stop('FAIL  took too long'); }, secs * 1000);
    const eat = (d) => {
      part += d;
      const all = part.split(/\r?\n/);
      part = all.pop();
      for (const l of all) {
        raw.push(l.slice(0, 500));
        const m = /(ok {4}|FAIL {2}|STAGE )(.*?)( -- From line| - From line|$)/.exec(l);
        if (!m || l.includes('SELFTEST')) continue;
        if (m[1] !== 'STAGE ') lines.push(m[1] + m[2]);
        else if (m[2].startsWith('done')) setTimeout(stop, 1500);
        else setTimeout(() => shot(m[2].trim().split(/\W/)[0]), 1000);
      }
    };
    child.stdout.on('data', eat);
    if (child.stderr) child.stderr.on('data', eat);
    child.on('error', (e) => stop('FAIL  ' + e.message));
  });
};
