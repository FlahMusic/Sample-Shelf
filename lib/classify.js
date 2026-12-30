// loop vs one-shot. shared by main (node) and the window.
// order: your manual pick > under 1 s is always a one-shot > closest name/folder word > studio one loop file /
// acid flag > stated tempo > under 2 s > a detected tempo (the detector only keeps one on files with 4+ onsets)

const ONESHOT_RE = /one[\s_-]?shots?|\bhits?\b|\bshots?\b/i;
const LOOP_RE = /loops?\b/i;

// what the name, folders, file type or a stated tempo say. null = they don't say
function statedKind(r) {
  // name first, then parent folder, then grandparent... closest label wins
  const parts = [r.name.replace(/\.[^.]+$/, '')].concat(String(r.folder).split(/[\\/]/).filter(Boolean).reverse().slice(0, 4));
  for (const p of parts) {
    const os = ONESHOT_RE.test(p);
    const lp = LOOP_RE.test(p);
    if (os && !lp) return 'oneshot';
    if (lp && !os) return 'loop';
  }
  if (r.ext === 'audioloop' || r.ext === 'musicloop') return 'loop';
  if (r.acidOneShot) return 'oneshot';
  if (r.bpmSrc === 'tag' || r.bpmSrc === 'name' || r.bpmSrc === 'user') return 'loop';
  return null;
}

function kindOf(r) {
  if (r.kindUser) return r.kindUser;
  // a loop is at least a bar: 1 s is one bar at 240 bpm
  if (r.duration != null && r.duration < 1) return 'oneshot';
  const said = statedKind(r);
  if (said) return said;
  if (r.duration != null && r.duration < 2) return 'oneshot';
  // longer files: rhythmic enough for the detector to trust a tempo = loop, otherwise one-shot
  return r.bpm ? 'loop' : 'oneshot';
}

// drums vs pitched, for the key lock (drums never get transposed). closest decisive word wins, like kindOf.
// "break", "groove", "fill", "beat" aren't decisive: on flah's shelf they're mostly bass loop names (song sections)
const word = (w) => new RegExp(`(?:^|[^a-z])(?:${w})(?![a-z])`, 'i');
const DRUM_RE = word('drums?|percussions?|percs?|hi-?hats?|hats?|kicks?|snares?|claps?|cymbals?|rides?|crash(?:es)?|toms?|shakers?|congas?|bongos?|tambourines?');
const PITCHED_RE = word('bass(?:es)?|subs?|808s?|keys|piano|synths?|pads?|leads?|chords?|guitars?|gtr|vocals?|vox|voices?|strings?|brass|melod(?:y|ies)|arps?|plucks?|bells?|choirs?|organs?|horns?|stabs?');
const VOCAL_RE = word('vocals?|vox|voices?|choirs?|sings?|singing|acapellas?|a cappellas?');
// "KickDrum" and "ClosedHH" are two words
const split = (s) => s.replace(/([a-z])([A-Z][A-Za-z])/g, '$1 $2').replace(/([A-Z]{2})([A-Z][a-z])/g, '$1 $2');
const parts = (r) => [split(r.name.replace(/\.[^.]+$/, ''))].concat(String(r.folder).split(/[\\/]/).filter(Boolean).reverse().slice(0, 4));

function isDrum(r) {
  for (const p of parts(r)) {
    const d = DRUM_RE.test(p);
    const t = PITCHED_RE.test(p);
    if (d && !t) return true;
    if (t && !d) return false;
  }
  return false;
}
const isVocal = (r) => parts(r).some((p) => VOCAL_RE.test(p)) || (r.tags || []).some((t) => VOCAL_RE.test(t));

// sound from name/folder words: closest part wins, and inside one part the word that comes first.
// "bass drum" is a kick, so it's checked as its own word before "bass"
const SOUND_RE = [
  ['kick', word('kicks?|kick ?drums?|kik|bd|bass ?drums?')],
  ['snare', word('snares?|snare ?drums?|sd|claps?|rims?(?:hots?)?|snaps?')],
  ['hat', word('hi-?hats?|hh|hats?|(?:closed|open)[ _-]?hats?|cymbals?|rides?|crash(?:es)?')],
  ['perc', word('percs?|percussions?|toms?|shakers?|congas?|bongos?|tambourines?|cowbells?|claves?|woodblocks?|triangles?')],
  ['bass', word('bass(?:es|line)?|subs?|808s?(?![ _-]?(?:kicks?|snares?|claps?|hats?|hi-?hats?|toms?|cowbells?|rims?|percs?)(?![a-z]))|reese')],
  ['vocal', VOCAL_RE],
  ['keys', word('keys|piano|rhodes|synths?(?![ _-]?bass)|pads?|leads?|chords?|guitars?|gtr|strings?|brass|melod(?:y|ies)|arps?|plucks?|bells?|organs?|horns?|stabs?|mallets?|marimbas?|flutes?|violins?|cellos?|sax|trumpets?|kalimbas?')],
  ['fx', word('fx|sfx|risers?|sweeps?|impacts?|whoosh(?:es)?|uplifters?|downlifters?|transitions?|foley|textures?|atmos(?:phere)?s?|ambiences?|noises?')],
];
// own = only the file's own name, not its folders
function soundOf(r, own) {
  for (const p of own ? parts(r).slice(0, 1) : parts(r)) {
    let best = null, at = Infinity;
    for (const [s, rx] of SOUND_RE) { const m = rx.exec(p); if (m && m.index < at) { best = s; at = m.index; } }
    if (best) return best;
  }
  return null;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { kindOf, statedKind, isDrum, isVocal, soundOf };
else Object.assign(window, { kindOf, statedKind, isDrum, isVocal, soundOf });
