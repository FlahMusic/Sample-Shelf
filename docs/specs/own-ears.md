# own ears: key, notes and onsets

**what**: our own code finds a loop's key, a one-shot's note and how many hits a sound has. today essentia does that.
**why**: essentia is a borrowed part with a strict license (game plan 1). nothing should get worse for it.

## how it goes
Nothing changes on screen. A scan finds keys and notes like before, on the pc, the mac and the phones. Keys and notes already on a shelf stay as they are.

## done when
Both are measured on the same sounds, old against new, with a stated answer in the name (not the folder alone), at most 6 per folder (key: 20). On 2027-01-01 nearly every loop with its key in the name was a bass loop, from about 15 folders, so keys, chords and melodies get checked on loops made in memory from his named one-shots, in a known key (`made` in `test/ears-shelf.js`). The sounds are read where they are, nothing is copied. Only totals go in the repo, no file names. Essentia gets measured again on these sounds first: that is the bar. Its older numbers in `docs/handoff.md` are from other sets (folder names and tags counted too), so they only say what to expect.
- [ ] key: lands on the right key or its relative (what key lock needs) at least as often as essentia on the same loops, and no type (bass loops, and each kind of made loop) is more than 3 points worse -> measured, numbers in the README (to expect: about 81%, keys 92, vocal 94, bass 48)
- [ ] major / minor and root together: not worse than essentia on the same loops -> measured
- [ ] note: on one-shots with a note in the name it answers as often as essentia and is right as often, 1 point of room on each -> measured (to expect: answers 85%, right on 96% of those)
- [ ] onsets: the "4 or more = a phrase" rule still tells loops from one-shots as well as essentia on the same files of 2 s and up, 2 points of room -> measured (to expect: 99% of named loops have 4 or more, 76% of named one-shots fewer)
- [ ] made-up chord loops in all 12 keys, major and minor, that start and end on the root chord come out right (a bare scale has the same notes as its relative, so that one may be either). every note from C1 to C6 comes out right; silence, noise and a lone click give no note and don't crash -> `test/ears.js`, part of `test/all.js` and the github run
- [ ] not slower than essentia: time per sound over the same 300 sounds -> measured
- [ ] half the sounds are kept apart while tuning, and the numbers above come from those -> written down with the result

## not in this one
- tempo. essentia is also the backup tempo on the pc (before the beat model is downloaded) and the only tempo on a phone. so the package stays until that is done: next spec, run the beat model on the phone too
- hearing keys again that are already on the shelf
- the key shown for drum loops, the lock, anything you see

## how it's built
- `lib/listen.js` keeps its functions (`detect`, `noteOf`, `onsetsIn`), only the inside changes, so `lib/worker.js` and `mobile/src/ear.js` need no edits. shared code: no node-only parts
- one fft for all: `lib/beats.js`, `lib/bright.js` and `lib/clap.js` each have their own of a fixed size. write one that takes any power of two in `lib/fft.js` and use it here only, those three stay untouched
- key: spectrum peaks > 12 notes (tuning corrected, overtones counted less) > compared with 24 key profiles. start from the idea in `C:\generator plugin\src\sound.rs` (fft + krumhansl), then try other published profiles
- note: yin, written from the paper (de cheveigne and kawahara, 2002). onsets: jumps in energy per band
- `test/ears.js` needs its line in both `test/all.js` and `.github/workflows/test.yml`, they list the tests by hand
- write from papers and our own code. never read or paste essentia, libkeyfinder or pitchfinder code (agpl / gpl)
- what could go wrong: bass loops (48% today: many are song sections named after the song's key, no detector can know), major against minor on short loops, tuning to these sounds only

## Flah's calls
- none needed: it's all measured, and he already decided to replace the borrowed parts (2026-12-29)
