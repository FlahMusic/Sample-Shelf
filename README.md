# sample shelf

finds the samples in your folders, sorts them by bpm, key and sound, and lays them out as a galaxy.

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
| `renderer` | everything you see: list, galaxy, stars, layers |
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

## galaxy
switch **list / galaxy / stars** up top. same search, filters, preview and locks in all three.
- every star is a sound. where it sits says what it's like: **round** = its type, three arms in rainbow order. **up / down** = bright / dark. **middle / edge** = punchy and busy / calm and long. alike sounds sit in clusters of up to 36, a loop has a ring
- near ones sound alike (its first 10 s go through a sound model, CLAP: laion clap-htsat-unfused, apache-2.0, run with onnxruntime. 32 numbers per sample, laid out with umap). on 3,355 of your samples with a sound word in the name, the 10 nearest from **other** packs share the sound 57% of the time (the hand-made features before: 39%, chance: 13%). the bigger CLAP models were no better and twice as slow. colours = sound (kick, snare, hat, perc, bass, keys, vocal, fx), loops are rings
- sound comes from name/folder words. the rest get a guess from their nearest labelled neighbours. checked on your shelf with other packs only as neighbours: right 64% of the time (one-shots: kick 84%, snare 84%, hat 84%, bass 70%, perc 47%)
- click a cluster to fly in, a star to play it: it becomes the centre. the side list shows **similar** (nearest by sound, rings in the galaxy) or **matches** (loops whose key sits next to it on the camelot wheel and whose bpm is within 6% or half/double; with a lock on, that half is skipped). ↑↓ steps through the list and plays each one (shift = 5), ←→ goes back/forward through what you played, enter makes the current one the centre
- click empty space: lets go of the sound, the selection and the folder, everything's lit again
- drag = turn, wheel = zoom to the pointer, right-drag = move, **recenter** = home. drag across stars to hear them. ctrl+drag a star (or drag a row in the side list) into studio pro. left alone it turns slowly by itself
- it fills in while a scan runs. the first scan downloads the model once (118 mb, into the app's own folder, checked against its sha256). new sounds get placed next to their neighbours so the map doesn't move; settings → more → rebuild the galaxy lays it all out again (~1 min)
- speed: about 36 ms a sound on flah's pc (3060 laptop), so 30,000 take about 20 minutes. half the cpu's threads (8 at most) read and measure, the sound model runs on the graphics card if it gives the same answers as the cpu, else on the cpu. before 0.2 it was about 400 ms

## stars
one sound in the middle and what goes with it as constellations, a figure for each type of sound, in its colour. every star shows its bpm, key and length. the brighter, the better it fits.
- click a loop: it plays. click more and they join in on the beat, in one tempo and key. click again = muted, again = back in. a one-shot plays once over it
- **matches** = loops that fit by key and tempo, **similar** = close by sound. the arrow = other ones (what's playing stays)
- double-click a star: its own sky. drag a star into your daw. the jam button picks a drum, bass, keys and vocal star for you

## filters
three buttons in the search box, each turns teal and says what's picked. they stack with each other and the search:
- **type**: all / loops / drums / one-shots, then only the sounds that make sense for it. drums has hits / loops. ★ = favourites
- **key**: any number of keys. "keys that fit too" adds the ones next to them
- **bpm**: a range with one click, or type your own

the **dice** (or R) plays a random one of what's shown and goes there.

loop vs one-shot: under 1 s is always a one-shot (a bar at 240 bpm is 1 s). then the closest "loop" / "one shot" / "hit" word in the name or folders wins, then studio one loop files and stated tempos count as loops, then anything under 2 s is a one-shot. longer files are loops only if the detector finds a solid tempo **and** 4+ onsets in the first 8 s (a phrase, not one held note): 99% of files your words call loops have that many, 76% of one-shots fewer. right-click to set it yourself.

drum loops don't show a key the app heard in them, and drums go with any key in **similar** (when you picked a drum) and **matches**.

★ favourites: click the star on a row (or press F). they get a ring on the map.

## playing
the bar at the bottom: click the waveform to play from there. drag the name (or a row) into your daw: you get what you hear, stretched and transposed. space plays/stops, enter plays from the top, esc stops.

- **bpm lock**: loops play at one tempo, pitch stays. drag the number up / down, double-click to type, click = on / off
- **key lock**: loops move to one key. minor loops go to it, major loops to its relative major, always the smallest shift. detected keys count too. drums stay as they are (right-click → key lock to change that)
- **transpose**: -12 to +12 semitones on everything, on top of the key lock. drag up / down, double-click = 0

every sound starts at its beginning. over layers a loop waits for their next beat, so it's in time.

- **layers**: drag a loop towards the bottom left and a see-through box shows up: drop it in and it keeps looping. or press the stack button (L). all in one tempo and key, they follow the bpm lock, key lock and transpose. click a layer = muted, × = out, drag it = into your daw. the arrow drags out all of them
- **jam** fills the box for you: drums, bass, keys and a vocal that fit what's in there. press it again for other ones, what you put in yourself stays. nothing changes by itself

teal = changed. the small number under it is what it was. a bpm that was detected at half or double: right-click → half / double bpm. a wrong key: double-click it. a wrong sound (a kick filed as fx): right-click → sound. your fixes, stars and tags stay through rescans, also when a file gets moved or renamed. ctrl+z takes back the last change.

how it stretches: it starts right away on a live stretcher (signalsmith), while the full quality version renders in the background (rubber band 3.3, R3 engine; the thin teal line under the waveform). then it switches over by itself, and that render is the exact file you drag. drum loops with only a tempo change get the original attack of every hit back. vocals keep their formants. drag sooner and it goes out once it's done, as long as you keep holding.

## cleanup
settings → more → "remove samples outside these folders" drops everything outside your scan folders (unticked ones still count as yours). "clear shelf" wipes everything. select rows + delete removes those. removing only ever deletes the wav copies this app made, never your originals.

dimmed = the file isn't there right now (deleted, moved, or its drive isn't plugged in).

the shelf file (`shelf.json`) gets copied to `shelf.json.bak` at every start. if it ever comes up damaged, the copy takes over and the damaged one is kept as `shelf.damaged.json`.

## search
`kick` `-vocal` `bpm:120` `bpm:120-128` `bpm:>140` `key:Am` `key:F#` `scale:minor` `tag:dark` `ext:audioloop` `len:<2`

## keys
space play/stop · ↑ ↓ next sound · R random · L layer it · F star. those are all you need. also: enter from the top · esc stop · page up/down / home / end move · ← → back / forward through what you played · ctrl+z undo · double-click bpm/key to fix · / search

words used in the app: see `docs/glossary.md`

## phone
`mobile/` is the android and iphone app: same galaxy, list and stretch engine. pick a folder and it reads your sounds where they are. share a sound (or a stretched loop) to any other app. on a phone, sounds get told apart by simple spectrum numbers instead of the sound model.

every push gets built and tested on github (the actions tab), the apps are there to download: android .apk, mac .dmg, iphone .ipa (unsigned).

# for whoever works on this next
any person or ai should be able to carry on from here without asking flah. rules and the code map are in `CLAUDE.md`. keep this current after every change.

## where it stands (2027-01-01)
- `main` and the installer in `dist` = 0.9.2. nothing half done on it
- 0.9.2 is: electron and package updates, nothing else changed
- 0.9.1 is: better tempos for songs
- 0.9.0 is: the galaxy, layers, short settings, three filter buttons, the intro. spec: `docs/specs/galaxy.md`
- three pages: **list**, **galaxy** (3d, clusters of glowing stars), **stars** (constellations round one sound). one search box with **type / key / bpm** and a dice. player with bpm lock, key lock, transpose, jam and layer. the **layers** box floats over the page. **convert** and the cog top right
- a frame of the galaxy takes 13 ms with flah's 28,000 sounds on the built-in graphics chip (it was 49 before tiny stars got a cheap version), up to 27 deep inside it

## where I stopped
2027-01-01, claude, branch `own-ears` (`main` = 0.9.2, finished).
- **done**: 0.9.2 is out (updates): all tests good here, on github's windows, mac, android and iphone. the spec for our own key, note and onset finder is written: `docs/specs/own-ears.md`
- **half done, branch `own-ears`**: only `test/ears-shelf.js` so far (measures old against new on the real shelf, prints totals). no app code changed yet. essentia on the tuning half: named loops right or relative 35 of 42 (41 are bass), notes: answers 93.2%, right 97.4%, onsets: loops with 4+ 64 of 74, one-shots with fewer 9 of 12. `ONLY=made` (loops made from his one-shots, for the keys and chords his names don't cover) didn't finish in 55 s: find out why first
- **next step**: with no game running, one `node test/all.js`, then go on with `docs/specs/own-ears.md`. it doesn't need his answers
- **waiting on flah**: closing the other tabs so the project folders can move into `C:\flah plugins` (this session does that move: paths to `C:\flah-team`, `C:\jungle jim` and `C:\generator plugin` change then) · does the galaxy look right · dragging one layer into studio pro: the rest goes quiet but stays, right? · should one-shots also wait for the next beat over layers (now only loops do) · stretch A or B (`Music\stretch test`) · `mix-peaks` clips (`Music\mix pass\Sample Shelf`) · dead sounds stepping off by themselves (yes or no)
- **traps**: `stretch-swap` and `mix-peaks` are from before the galaxy: merge `main` into them first. one full test run at a time. E: is read only. his tracks never go to openai: the ears (`C:\flah-team\kit\listen`, about $2 of $10 used) only get sounds the app makes from made-up loops
- **mix pass**: noizyboi, Jungle Jim's and Slimehedron's website still owe results. then flah gets one plain list per project: what changed, which clips to listen to

## game plan, in this order
1. replace the parts that don't allow a closed app, each on its own branch. ffmpeg is done (0.8.1). the stretch is finished on branch `stretch-swap` and waits for flah's ears (clips in `Music\stretch test`, A now, B new). then key, notes and onsets (`docs/specs/own-ears.md`), then the tempo on phones and the backup tempo on the pc, and only then can essentia go. the list is under "License sweep" on the team board
   the next version also gets, if flah picks it by ear, branch `mix-peaks` (convert turns down mp3s louder than full scale, clips in `Music\mix pass\Sample Shelf`). `mix-peaks` is only on his pc until he picks
2. dead sounds step off the shelf by themselves (needs his yes)
3. a vst3 (idea, needs his yes): start with a bare test plugin that reads the bpm, plays a sound and drags one wav into studio pro

## what flah decided, don't reopen
- the github repo stays public (2026-12-30). so no keys, no personal stuff and none of his music in it
- a scan never copies, moves or converts. no wav copies, no duplicates, no wasted disk space (old versions filled 26 gb)
- setup: a normal installer with welcome / folder / shortcuts / finish, into program files. first start only asks where the samples are. then three one-line tips on the real buttons, with a tick to skip them (2026-12-30). nothing longer, show don't tell
- options live behind the cog. no "match my song" or "drag processed": you always drag out what you hear
- key lock moves every loop with a key, guessed ones too, but not drums. transpose moves everything, but in the layers not the drums
- click empty space on the map = let go of everything. zoom and movement stay near the sounds, recenter button up top
- the galaxy is 3d with glowing stars of different brightness. he hated it flat (2026-12-30). where a star sits means something, colours flow by type, and there's room to click
- layers: a see-through box, drag in, × out, follows the locks. nothing changes by itself
- every sound starts at its beginning when you move through the list
- settings and keys: only what you need, the rest folded under more
- stars: shaped like real constellations, bpm / key / length on every star, colour = type, click = in / mute
- right side list as wide as its longest name when there's room
- look: see `renderer/` under layout. he turned down: grey y2k, black, white, plain seafoam, one flat dark green, the frutiger aero grass
- windows, mac, android and iphone all stay up to date. flah only tests on windows
- beatboxing search was tried and dropped: it found real kicks 2% of the time

## known problems
- `npm audit` still names electron-builder's own tools (`tar`, `minimatch`, and the `semver` inside app-builder-lib). they only run while building and aren't in the app. electron-builder 26 asks for `tar` 7 and the fix is only in 8, so don't force it: look again when electron-builder 27 is out of alpha (2027-01-01)
- android test screenshots show faint leftovers of the player behind the page while a jam plays. could be the emulator, nobody has checked a real phone
- phones match similar sounds worse than pc (no sound model there), and drum loops can land under keys
- about 18% of the sounds without a type in their name get the wrong one; some detected keys are wrong too
- the first scan on a pc waits on a 118 mb download
- 107 sounds on flah's shelf are dead (files deleted 2026-12-24). offered: drop dead ones by itself. no answer yet

## never checked by a person
dragging loops, stars and layers into studio pro · how the stretch and jam sound · a real mac, android or iphone · iphone's folder picker

## what we learned
- look for a running game before testing (2027-01-01, the full run failed on time 6 times that day, always with the game on, the last two with only a measuring script added to 0.9.2. it passed once with the game on, at 15:38). with path of exile 2 open a render takes 1.7 s instead of 0.6, and three test windows next to it had layers waiting 25 s for one and failing 3 checks. the same part alone, game still on: all 31 good. it looks like the unexplained waiting of 2026-12-30 below, but why it gets that long isn't known. the same crowding pushed the galaxy layout from 0.2 s over its 1.5 s limit. so: no build or other tests while the full run or the gate is going. 15 minutes later, with the game holding the graphics card at 100%, a rust build and another project's tests going, a scan of 36 sounds took over 290 s and 14 checks failed on time. ruled out: the update itself (same code: all good in 2 minutes before the crowd, on github, and again in 164 s at 15:38). in one of those runs "the app closes halfway" in `test/convert.js` hung, never again after: if it hangs on a quiet pc it's a real bug
- the mac branch's 0.9.0 commit really held 0.8.2 (fixed with 0.9.1). after pushing it, check `git show origin/Mac-Sample-Shelf:package.json` and `git diff main origin/Mac-Sample-Shelf -- lib renderer main.js`
- github sometimes has no mac free and cancels a run before it starts, without results. push again
- while a file is being deleted, windows answers EPERM to anyone who opens it, not "exists" or "gone". two test runs right after each other tripped on that, and a lock that can't be read isn't a dead one (`turn` in `test/all.js`)
- fine-tuning a tempo needs about 10 s of sound. on 240 named loops cut at odd lengths, exact hits under 8 s went from 220 to 82 with it, from 10 s on it only helps. the first check used whole named loops, and those never reach that code: check that a test really goes through what changed (2026-12-31)
- `hear` only reads the first 30 s, so its length isn't the file's length. feeding that to `tempoOf` made nearly every song 128
- a file that isn't there must never be marked as measured: with a drive unplugged its old numbers would stay for good
- windows can lock a file right after it's written (virus scanner, indexer), then renaming it fails. use `swap` in `lib/swap.js` for that, never a bare rename
- the tests never layered a loop while it was already playing, so it played twice and nobody noticed. test the way it gets used: listen first, then layer
- the layers box covered stars in 23 of 25 full skies. its corner stays free now
- one test run on 2026-12-30 had three checks waiting on a render for 25 to 40 s, in two windows at once. never came back in 6 runs after, also not with four at once. a render takes 0.6 s, 2.8 s with every core swamped, and the pc didn't sleep. cause unknown. found while looking: a render dropped from the queue made its layer vanish, now it's asked for again. if it happens again the check prints what it's waiting for
- laying out 28,000 stars took 1.2 s, over 4 on a busy pc: whole sorts just to find a middle. 0.1 s now
- eight jams from flah's own samples against 93 of his tracks (measured, 2026-12-30): balance inside his range on all but 6 of 56 spots, -17 lufs, no clipping. the layer levels stay. the audio model heard which of two takes was in time, both ways round
- with 28,000 stars the glow is what costs frames, not the count: antialiasing off, a small glow with cheap math for the tiny ones
- ffmpeg is only gpl because of its extras. built without them it's lgpl, reads every sound the old one did and is 9 mb instead of 83 (2026-12-29)
- electron-builder ignores `build.files` when `win.files` or `mac.files` only hold `!` lines: it packs the whole project. each system has its full list now, and `test/packed.js` stops a build that holds anything else
- ffmpeg 8.1 can't open caf files whose packet table comes first and is empty (iphone sounds). 8.0 can. `test/formats.js` checks it
- the key finder (essentia) on 107 clips of slimehedron's song engine, 12 keys x 9 scales, true key known: root right 101 times, root and major / minor 93. openai's audio model got 9 roots, the same as guessing (2026-12-30)
- when the app closes, windows kills its workers on the spot, before they can clean up. so the app waits for a running convert first (`before-quit` in main.js). `test/quit.js` closes the real app halfway
- `spawn` gives a null exit code when a program gets killed: count that as failed

## changelog
newest first, each line says which ai made it from 0.9.0 on (before that: claude). every round up to 0.5.0 in detail: `docs/handoff.md`
- 0.9.2 (2027-01-01, claude): electron 44.13.4 and security updates (`semver` in the app, the rest in build tools and the phone app's tools). nothing else changed
- 0.9.1 (2026-12-31, claude): songs and long loops get a better tempo: 24 of 41 of flah's songs right, was 13. short sounds stay the same. the ones on the shelf that were off get heard again by themselves (95 on flah's, half a minute). a sound on an unplugged drive waits for its turn instead of being skipped for good
- 0.9.0 (2026-12-30, claude): the map is a 3d galaxy again with glowing stars, over a nebula instead of the grass. layers replace hold and the old jam: drag loops in, × out. type, key and bpm each got a button, drums got their own filter, the dice sits next to the search. short settings, five keys. an intro of three tips you can skip. every sound starts at its beginning, also with the bpm lock on. dragging a layer into the daw keeps the others (quiet, a click brings them back). a virus scanner holding the shelf file for a moment no longer stops a scan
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
