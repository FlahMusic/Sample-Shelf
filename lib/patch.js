// your edits to a sample. the phone app uses this too
// patch = { addTags?, removeTag?, bpm?, timesBpm?, key?, scale?, kindUser?, soundUser?, xposeUser?, fav?, back? }.
// scale alone = set major/minor. back = { id: what YOURS was before }, for undo
const YOURS = ['tags', 'fav', 'kindUser', 'soundUser', 'xposeUser', 'bpm', 'bpmSrc', 'key', 'scale', 'keySrc'];
function change(r, patch) {
  if (patch.back) { const was = patch.back[r.id]; if (was) for (const k of YOURS) if (was[k] === undefined) delete r[k]; else r[k] = was[k]; return; }
  if (patch.addTags) r.tags = [...new Set([...(r.tags || []), ...patch.addTags])];
  if (patch.removeTag) r.tags = (r.tags || []).filter((t) => t !== patch.removeTag);
  if ('bpm' in patch) { r.bpm = patch.bpm; r.bpmSrc = patch.bpm ? 'user' : null; }
  if (patch.timesBpm && r.bpm) { r.bpm = Math.round(r.bpm * patch.timesBpm * 100) / 100; r.bpmSrc = 'user'; }
  if ('key' in patch) { r.key = patch.key; r.scale = patch.scale || null; r.keySrc = patch.key ? 'user' : null; }
  if ('kindUser' in patch) { if (patch.kindUser) r.kindUser = patch.kindUser; else delete r.kindUser; }
  if ('soundUser' in patch) { if (patch.soundUser) r.soundUser = patch.soundUser; else delete r.soundUser; }
  // just major/minor: keeps the root it has (no root, nothing to set)
  if ('scale' in patch && !('key' in patch) && r.key) { r.scale = patch.scale; r.keySrc = 'user'; }
  if ('xposeUser' in patch) { if (patch.xposeUser) r.xposeUser = patch.xposeUser; else delete r.xposeUser; }
  if ('fav' in patch) { if (patch.fav) r.fav = true; else delete r.fav; }
}
// a file that gets scanned again keeps what you did to it
function keep(rec, old) {
  for (const k of ['tags', 'fav', 'kindUser', 'soundUser', 'xposeUser', 'added']) if (old[k] !== undefined) rec[k] = old[k];
  if (old.bpmSrc === 'user') { rec.bpm = old.bpm; rec.bpmSrc = 'user'; }
  if (old.keySrc === 'user') { rec.key = old.key; rec.scale = old.scale; rec.keySrc = 'user'; }
}
const edited = (r) => !!((r.tags || []).length || r.fav || r.kindUser || r.soundUser || r.xposeUser || r.bpmSrc === 'user' || r.keySrc === 'user');
module.exports = { change, keep, edited };
