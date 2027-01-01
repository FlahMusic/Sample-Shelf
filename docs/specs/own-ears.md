# own ears: key, notes and onsets

**what**: our own code finds a loop's key, a one-shot's note and how many hits a sound has. today essentia does that.
**why**: essentia is a borrowed part with a strict license (game plan 1). nothing should get worse for it.

## how it goes
Nothing changes on screen. A scan finds keys and notes like before, on the pc, the mac and the phones. Keys and notes already on a shelf stay as they are.

## done when
Both are measured on the same sounds, old against new, with a stated answer in the name (not the folder alone), at most 6 per folder. The sounds are read where they are, nothing is copied. Only totals go in the repo, no file names.
- [ ] key: lands on the right key or its relative (what key lock needs) at least as often as essentia on the same loops, and no type (bass, keys, vocal) is more than 3 points worse -> measured, numbers in the README. essentia had 81% of 468 loops: keys 92, vocal 94, bass 48
- [ ] major / minor and root together: not worse than essentia on the same loops -> measured
- [ ] note: answers on at least 85% of one-shots with a note in the name and is right on at least 96% of those -> measured
- [ ] onsets: the "4 or more = a phrase" rule still tells loops from one-shots: 99% of named loops have 4 or more, 76% of named one-shots fewer -> measured, 2 points of room
- [ ] made-up chords, scales and tones in all 12 keys, major and minor, and every note from C1 to C6 come out right; silence, noise and a lone click give no note and don't crash -> `test/ears.js`, part of `test/all.js` and the github run
- [ ] not slower than essentia: time per sound over the same 300 sounds -> measured
- [ ] half the sounds are kept apart while tuning, and the numbers above come from those -> written down with the result

## not in this one
- tempo. essentia is also the backup tempo on the pc (before the beat model is downloaded) and the only tempo on a phone. so the package stays until that is done: next spec, run the beat model on the phone too
- hearing keys again that are already on the shelf
- the key shown for drum loops, the lock, anything you see

## how it's built
- `lib/listen.js` keeps its functions (`detect`, `noteOf`, `onsetsIn`), only the inside changes, so `lib/worker.js` and `mobile/src/ear.js` need no edits. shared code: no node-only parts
- one fft for all: `lib/beats.js` and `lib/bright.js` each have their own of a fixed size. write one that takes any power of two in `lib/fft.js` and use it here only, those two stay untouched
- key: spectrum peaks > 12 notes (tuning corrected, overtones counted less) > compared with 24 key profiles. start from the idea in `C:\generator plugin\src\sound.rs` (fft + krumhansl), then try other published profiles
- note: yin, written from the paper (de cheveigne and kawahara, 2002). onsets: jumps in energy per band
- write from papers and our own code. never read or paste essentia, libkeyfinder or pitchfinder code (agpl / gpl)
- what could go wrong: bass loops (48% today: many are song sections named after the song's key, no detector can know), major against minor on short loops, tuning to these sounds only

## Flah's calls
- none needed: it's all measured, and he already decided to replace the borrowed parts (2026-12-29)
