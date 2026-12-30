// what a file's name says: tempo, key, sound. node test/names.js
const K = require('../lib/keys'), { soundOf, isDrum } = require('../lib/classify');
let bad = 0;
const is = (what, name, got, want) => { if (got !== want) bad++; console.log(`${got === want ? 'ok  ' : 'FAIL'}  ${what} of ${name}: ${got}${got === want ? '' : ', should be ' + want}`); };
for (const [n, v] of Object.entries({ 'Loop_128_BPM': 128, 'Loop_BPM_128': 128, 'loop 128bpm': 128, 'loop-bpm-128': 128, 'beat 87.5 bpm': 87.5, 'take_12_bpmless': null })) is('tempo', n, K.bpmFromName(n + '.wav'), v);
for (const [n, v] of Object.entries({ 'I Am Here': null, 'Lead Am': 'A', 'Pad_F#m': 'F#', 'Here I_Am_Am': 'A' })) is('key', n, (K.keyFromName(n + '.wav') || {}).root || null, v);
for (const [n, v] of Object.entries({ KiK: 'kick', KIck: 'kick', XFBassPluck: 'bass', KickDrum: 'kick', Kickdrum: 'kick', Snaredrum: 'snare', ClosedHH: 'hat', VocalChop: 'vocal', GuitarLoop: 'keys', SubBass_C: 'bass', '808 Kick': 'kick', '808 Clap': 'snare', '808 C': 'bass', 'Synth Bass': 'bass', 'Synth Lead': 'keys', 'Bass Drum': 'kick', 'Bass Loop': 'bass' })) is('sound', n, soundOf({ name: n + '.wav', folder: '' }, true), v);
is('drum', 'KickDrum', isDrum({ name: 'KickDrum.wav', folder: '' }), true);
process.exitCode = bad ? 1 : 0;
