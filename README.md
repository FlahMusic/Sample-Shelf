# sample shelf

finds the samples in your folders, sorts them by bpm, key and sound, and lays them out on a map.

## run it
double-click `start.bat`. first run installs stuff (needs node.js from nodejs.org).

## installer
`npm run dist` makes `dist\sample shelf Setup <version>.exe`. copy that one file to any windows pc and run it. no node needed. it's a normal setup: welcome, folder, shortcuts, finish. installs to `C:\Program Files\sample shelf`, so windows asks for permission first. windows warns about it the first time ("windows protected your pc") because it isn't signed: more info → run anyway.

## where things live
| | |
|---|---|
| `dist` | the installer, windows only. always just the newest one |
| `start.bat` / `start.command` | run it without installing (windows / mac) |
| `main.js`, `preload.js` | the window, your shelf file, dragging |
| `lib` | scanning, bpm, key, sound types, stretching |
| `renderer` | everything you see: list, map, stars, jam |
| `mobile` | the android and iphone app |
| `test` | the automatic test |
| `docs` | the words used in the app, and the history of what was built and why |
| `build` | the icon and setup pictures |

the mac folder is a copy, made by `sync-mac.js`: change things in the windows folder only. `node_modules` is downloaded stuff, `npm install` brings it back.
your shelf is saved in `%APPDATA%\sample-shelf` (windows). stretched loops you dragged out are in `Music\Sample Shelf`.

## what it does
- scans the folders you pick in **settings** (the cog, top right). add a whole drive (like `D:\`) to scan all of it. skips Windows, recycle bin, system folders
- untick a folder to hide its files (nothing gets deleted, scans skip it). tick it again and they're back. the trash icon takes the folder and its files off the shelf
- everything stays where it is and plays and drags as it is, whatever the format. a scan never copies or converts anything.
- **convert** (top right): drop or pick files or folders, get wav or aiff in the folder you choose. it says how big it gets first. originals are only read.
- copies made by old versions (0.1): settings → **delete duplicates** clears them. ones whose original is gone stay
- same file in two places = shown once
- converted files keep sample rate, channels and bit depth unless you pick one. lossy files (mp3/ogg/aac) come out 16-bit
- studio one .audioloop / .musicloop: audio gets pulled out of the loop file, tempo kept
- a bare number in a name ("Juno 106", "Perc 117") only counts as bpm when the length is within 25 ms of a whole number of bars at it. "128bpm" / "bpm128" always count
- bpm/key: file tags, then file name, then (loops only) folder name, then detected. anything not stated in the name, tags or by you is a guess and shows dimmer
- keys in names: `Am`, `F#m`, `C minor`, `Eb_Maj`, `KeyOfEm`, `Key of Bb`. a bare capital M isn't read as major (that's FM / AM synth names). notes with an octave (`C3`, `F#1`) count as a stated note
- one-shots get a note, not a key: from the name, else detected (yin pitch). on 476 one-shots with the note in the name it answered 85% of the time and was right on 96% of those. no confident pitch = no note
- no tempo detection on files under 1.5s
- rescans only touch new or changed files
- scan checks first: how many new sounds each folder has. it asks when a folder looks like a program's or holds songs

## license
free software, GNU AGPL 3.0 or later (`LICENSE`). what it's built on and those licenses: `THIRD-PARTY.txt`. the stretch engine (rubber band, GPL) and the key detection (essentia, AGPL) need that: if you share the app, share the source with it.

## can't decode
.rx2 / .rex / .rcy, .soundx, .ncw — proprietary, ffmpeg can't read them. scan reports how many it skipped. macOS `._` files (metadata that comes along with packs made on a mac) aren't audio and get skipped.

## map
switch **list / map / stars** up top. same search, filters, preview and locks in all three.
- each sound type is an island, made of bubbles of up to 36 samples that belong together (sound, how high, key, bpm). click an island or a bubble to go in
- every shown sample is a dot, near ones that sound alike (its first 10 s go through a sound model, CLAP: laion clap-htsat-unfused, apache-2.0, run with onnxruntime. 32 numbers per sample, laid out with umap). on 3,355 of your samples with a sound word in the name, the 10 nearest from **other** packs share the sound 57% of the time (the hand-made features before: 39%, chance: 13%). the bigger CLAP models were no better and twice as slow. colours = sound (kick, snare, hat, perc, bass, keys, vocal, fx), loops are rings
- sound comes from name/folder words. the rest get a guess from their nearest labelled neighbours. checked on your shelf with other packs only as neighbours: right 64% of the time (one-shots: kick 84%, snare 84%, hat 84%, bass 70%, perc 47%)
- click a dot: it becomes the centre. the side list shows **similar** (nearest by sound, circles on the map) or **matches** (loops whose key sits next to it on the camelot wheel and whose bpm is within 6% or half/double; with a lock on, that half is skipped). ↑↓ steps through the list and plays each one (shift = 5), ←→ goes back/forward through what you played, enter makes the current one the centre
- click empty space: lets go of the sound, the selection and the folder, everything's lit again
- drag across dots to hear them. ctrl+drag a dot (or drag a row in the side list) into studio pro. drag empty space to move, right-drag to turn, wheel to zoom, **recenter** up top to go home
- the map fills in while a scan runs. the first scan downloads the model once (118 mb, into the app's own folder, checked against its sha256). new sounds get placed next to their neighbours so the map doesn't move; settings → rebuild map lays it all out again (~1 min)
- speed: about 36 ms a sound on flah's pc (3060 laptop), so 30,000 take about 20 minutes. half the cpu's threads (8 at most) read and measure, the sound model runs on the graphics card if it gives the same answers as the cpu, else on the cpu. before 0.2 it was about 400 ms

## stars
one sound in the middle and what goes with it as constellations, a figure for each type of sound, in its colour. every star shows its bpm, key and length. the brighter, the better it fits.
- click a loop: it plays. click more and they join in on the beat, in one tempo and key. click again = muted, again = back in. a one-shot plays once over it
- **matches** = loops that fit by key and tempo, **similar** = close by sound. the arrow = other ones (what's playing stays)
- double-click a star: its own sky. drag a star into your daw. J or the jam button picks a drum, bass, keys and vocal star for you

## filters
the **filter** button in the search box: all / loops / one-shots, ★ favourites, any number of keys, sounds, a bpm range. they all stack with the search box. a filter that's on turns teal and says what's picked.

loop vs one-shot: under 1 s is always a one-shot (a bar at 240 bpm is 1 s). then the closest "loop" / "one shot" / "hit" word in the name or folders wins, then studio one loop files and stated tempos count as loops, then anything under 2 s is a one-shot. longer files are loops only if the detector finds a solid tempo **and** 4+ onsets in the first 8 s (a phrase, not one held note): 99% of files your words call loops have that many, 76% of one-shots fewer. right-click to set it yourself.

drum loops don't show a key the app heard in them, and drums go with any key in **similar** (when you picked a drum) and **matches**.

★ favourites: click the star on a row (or press F). they get a ring on the map.

## playing
the bar at the bottom: click the waveform to play from there. drag the name (or a row) into your daw: you get what you hear, stretched and transposed. space plays/stops, enter plays from the top, esc stops.

- **bpm lock**: loops play at one tempo, pitch stays. drag the number up / down, double-click to type, click = on / off
- **key lock**: loops move to one key. minor loops go to it, major loops to its relative major, always the smallest shift. detected keys count too. drums stay as they are (right-click → key lock to change that)
- **transpose**: -12 to +12 semitones on everything, on top of the key lock. drag up / down, double-click = 0

- **hold** (the two arrows, or H): the loop that's playing keeps going while you try others over it. loops you pick meanwhile play at its tempo, on its beat, and drag out like that. press it again to let go
- **jam** (or J): your own loops playing together, picked to fit: drums first, then bass, keys and vocals come in on the bar, all in one tempo and key. every 8 bars one part changes. click a part = muted, its pin = it stays, its arrow = another one, drag it (or the button at the end for all of them) into your daw. it picks from what's shown, starts from the loop that's playing, and follows the bpm lock, key lock and transpose. a transpose is heard right away, and leaves the drums as they are

teal = changed. the small number under it is what it was. a bpm that was detected at half or double: right-click → half / double bpm. a wrong key: double-click it. a wrong sound (a kick filed as fx): right-click → sound. your fixes, stars and tags stay through rescans, also when a file gets moved or renamed. ctrl+z takes back the last change.

how it stretches: it starts right away on a live stretcher (signalsmith), while the full quality version renders in the background (rubber band 3.3, R3 engine; the thin teal line under the waveform). then it switches over by itself, and that render is the exact file you drag. drum loops with only a tempo change get the original attack of every hit back. vocals keep their formants. drag sooner and it goes out once it's done, as long as you keep holding.

## cleanup
settings → "remove samples outside these folders" drops everything outside your scan folders (unticked ones still count as yours). "clear shelf" wipes everything. select rows + delete removes those. removing only ever deletes the wav copies this app made, never your originals.

dimmed = the file isn't there right now (deleted, moved, or its drive isn't plugged in).

the shelf file (`shelf.json`) gets copied to `shelf.json.bak` at every start. if it ever comes up damaged, the copy takes over and the damaged one is kept as `shelf.damaged.json`.

## search
`kick` `-vocal` `bpm:120` `bpm:120-128` `bpm:>140` `key:Am` `key:F#` `scale:minor` `tag:dark` `ext:audioloop` `len:<2`

## keys
space play/stop · enter from the top · esc stop · arrows / page up/down / home / end move · ← → back / forward through what you played · H hold · J jam · S stars · ctrl+z undo · T tag selected · F star selected · double-click bpm/key to fix · alt-click tag to remove · drag rows into your DAW · right-click: show in explorer, loop/one-shot, sound, tags, set major/minor, transposing, remove · delete removes selected

words used in the app: see `docs/glossary.md`

## phone
`mobile/` is the android and iphone app: same map, list and stretch engine. pick a folder and it reads your sounds where they are. share a sound (or a stretched loop) to any other app. on a phone, sounds get told apart by simple spectrum numbers instead of the sound model.

every push gets built and tested on github (the actions tab), the apps are there to download: android .apk, mac .dmg, iphone .ipa (unsigned).

# for whoever works on this next
any person or ai should be able to carry on from here without asking flah. rules and the code map are in `CLAUDE.md`. keep this current after every change.

## where it stands (2026-12-30)
- version 0.8.2, on `main`. passes on windows, mac, android and iphone (github's machines). installer: `dist\sample shelf Setup 0.8.2.exe`
- three pages: **list**, **map** (islands > bubbles > dots), **stars** (constellations round one sound). one search box with one **filter** button. player with bpm lock, key lock, transpose, hold. **jam** plays loops together. **convert** and the cog top right
- the last app change was stars + jam by hand + instant transpose in a jam

## game plan, in this order
1. replace the parts that don't allow a closed app, each on its own branch. ffmpeg is done (0.8.1). the stretch is finished on branch `stretch-swap` and waits for flah's ears (clips in `Music\stretch test`, A now, B new). then key, notes and tempo. the list is under "License sweep" on the team board
   0.8.3 also gets branch `song-tempo` (tempo of songs, 21 of 33 right instead of 12, loops the same) and, if flah picks it by ear, `mix-peaks` (convert turns down mp3s louder than full scale, clips in `Music\mix pass\Sample Shelf`). `mix-peaks` is only on his pc until he picks
2. dead sounds step off the shelf by themselves (needs his yes)
3. a vst3 (idea, needs his yes): start with a bare test plugin that reads the bpm, plays a sound and drags one wav into studio pro

## what flah decided, don't reopen
- a scan never copies, moves or converts. no wav copies, no duplicates, no wasted disk space (old versions filled 26 gb)
- setup: a normal installer with welcome / folder / shortcuts / finish, into program files. first start only asks where the samples are. no tutorial, show don't tell
- options live behind the cog. no "match my song" or "drag processed": you always drag out what you hear
- key lock moves every loop with a key, guessed ones too, but not drums. transpose moves everything, but in a jam not the drums
- click empty space on the map = let go of everything. zoom and movement stay near the sounds, recenter button up top
- map: room to click matters more than density. grouped by how it sounds first, then bpm, key, and what won't clash in frequency
- stars: shaped like real constellations, bpm / key / length on every star, colour = type, click = in / mute
- right side list as wide as its longest name when there's room
- look: see `renderer/` under layout. he turned down: grey y2k, black, white, plain seafoam, one flat dark green
- windows, mac, android and iphone all stay up to date. flah only tests on windows
- beatboxing search was tried and dropped: it found real kicks 2% of the time

## known problems
- android test screenshots show faint leftovers of the player behind the page while a jam plays. could be the emulator, nobody has checked a real phone
- phones match similar sounds worse than pc (no sound model there), and drum loops can land under keys
- about 18% of the sounds without a type in their name get the wrong one; some detected keys are wrong too
- the first scan on a pc waits on a 118 mb download
- 107 sounds on flah's shelf are dead (files deleted 2026-12-24). offered: drop dead ones by itself. no answer yet

## never checked by a person
dragging loops, stars and jam parts into studio pro · how the stretch and jam sound · a real mac, android or iphone · iphone's folder picker

## what we learned
- ffmpeg is only gpl because of its extras. built without them it's lgpl, reads every sound the old one did and is 9 mb instead of 83 (2026-12-29)
- electron-builder ignores `build.files` when `win.files` or `mac.files` only hold `!` lines: it packs the whole project. each system has its full list now, and `test/packed.js` stops a build that holds anything else
- ffmpeg 8.1 can't open caf files whose packet table comes first and is empty (iphone sounds). 8.0 can. `test/formats.js` checks it
- the key finder (essentia) on 107 clips of slimehedron's song engine, 12 keys x 9 scales, true key known: root right 101 times, root and major / minor 93. openai's audio model got 9 roots, the same as guessing (2026-12-30)
- when the app closes, windows kills its workers on the spot, before they can clean up. so the app waits for a running convert first (`before-quit` in main.js). `test/quit.js` closes the real app halfway
- `spawn` gives a null exit code when a program gets killed: count that as failed

## changelog
newest first. every round up to 0.5.0 in detail: `docs/handoff.md`
- 0.8.2 (2026-12-30): convert always leaves 1 gb free on the drive, and stopping it or closing the app halfway leaves no half files behind. a wav with broken samples in it (a crashed plugin) no longer kills the whole stretched loop or plays them. file names like `KickDrum`, `ClosedHH`, `808 Kick`, `Synth Bass` and `Loop_128_BPM` get read right (393 sounds on flah's shelf), and "I Am ..." isn't A minor anymore
- 0.8.1 (2026-12-29): our own small ffmpeg for windows and mac. same sound, a smaller app
- 2026-12-29: one command for all tests (`node test/all.js`), a test gate, a spec skill and a reviewer for claude. no change in the app
- 0.8.0 (2026-12-29): the stars page, jam by hand with mute, transpose heard right away in a jam, one search box with one filter button
- 0.7.0, 0.7.1 (2026-12-24): jam: your loops play together in one tempo and key
- 0.6.0 to 0.6.3 (2026-12-24): fix a sound's type, undo, hold, a damaged shelf comes back, dead files dimmed, the map fits any window size
- 0.5.0, 0.5.1 (2026-12-24): bubble map, the frutiger aero look, much faster map and search, the phone app, tests on github
- 0.4.0 (2026-12-24): scans never copy, the convert button, better sound types
- 0.3.0, 0.3.1 (2026-12-23): neo y2k look, installs to program files
- 0.2.0 to 0.2.2 (2026-12-23): setup wizard, the cog, transpose, key lock fixed, faster scans
