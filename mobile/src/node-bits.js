// stands in for the parts of node (and the desktop-only packages) that the shared code in ../lib loads but a phone
// never uses
const nope = () => { throw new Error('not on a phone'); };
module.exports = {
  // worker_threads, for lib/layout.js and lib/stretch.js
  isMainThread: true,
  parentPort: { postMessage: (m) => self.postMessage(m), on: () => {} },
  get workerData() { return self.shelfData; },
  // fs: lib/clap.js reads the sound model's pca when it loads
  readFileSync: () => '{"mean":[],"comps":[]}',
  promises: {}, spawn: nope, spawnSync: nope,
  // path
  join: (...a) => a.join('/'), extname: (f) => (/\.[^./]+$/.exec(f) || [''])[0],
  // ffmpeg-static is a path
  replace: () => '',
};
