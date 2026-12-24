// your edits to a sample. the phone app uses this too
// patch = { addTags?, removeTag?, bpm?, key?, scale?, kindUser?, xposeUser?, fav? }. scale alone = set major/minor
function change(r, patch) {
  if (patch.addTags) r.tags = [...new Set([...(r.tags || []), ...patch.addTags])];
  if (patch.removeTag) r.tags = (r.tags || []).filter((t) => t !== patch.removeTag);
  if ('bpm' in patch) { r.bpm = patch.bpm; r.bpmSrc = patch.bpm ? 'user' : null; }
  if ('key' in patch) { r.key = patch.key; r.scale = patch.scale || null; r.keySrc = patch.key ? 'user' : null; }
  if ('kindUser' in patch) { if (patch.kindUser) r.kindUser = patch.kindUser; else delete r.kindUser; }
  // just major/minor: keeps the root it has (no root, nothing to set)
  if ('scale' in patch && !('key' in patch) && r.key) { r.scale = patch.scale; r.keySrc = 'user'; }
  if ('xposeUser' in patch) { if (patch.xposeUser) r.xposeUser = patch.xposeUser; else delete r.xposeUser; }
  if ('fav' in patch) { if (patch.fav) r.fav = true; else delete r.fav; }
}
module.exports = { change };
