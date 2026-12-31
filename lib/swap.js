// puts a finished file in place of the old one. on windows a virus scanner or an indexer can hold a fresh file for a
// moment, and then the rename fails: it waits a little and tries again, 0.7 s at most
const fs = require('fs');
const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);
const isLocked = (err) => LOCKED.has(err && err.code);
const nap = new Int32Array(new SharedArrayBuffer(4));
function swap(from, to) {
  for (let wait = 10; ; wait *= 2) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (!isLocked(err) || wait > 400) throw err;
      Atomics.wait(nap, 0, 0, wait);
    }
  }
}
module.exports = { swap, isLocked };
