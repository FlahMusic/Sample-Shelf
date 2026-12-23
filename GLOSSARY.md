# sample shelf

An app that gathers flah's samples from the folders he points it at, keeps them findable by bpm, key and kind, and lets him preview and drag them into his DAW in his song's tempo and key.

## The shelf

**Shelf**:
Everything the app knows about, across all scan folders.
_Avoid_: library, database, collection

**Sample**:
One piece of audio on the shelf. The same audio found in two places is one sample.
_Avoid_: file, record, entry

**File**:
Something on disk. Only ever means the thing on disk, never the sample.

**Original**:
A file a sample was found as. The app never changes or deletes it.
_Avoid_: source

**Wav copy**:
A wav the app writes for a sample whose original isn't a wav. Only when "make wav copies" is ticked; off by default.
_Avoid_: converted file, cache

**Scan folder**:
A folder or whole drive the app looks through for samples.
_Avoid_: root, source folder

**Unticked**:
A scan folder whose samples are hidden and which scans skip. Nothing is deleted; ticking it brings them back.
_Avoid_: hidden, disabled

**Skipped**:
A folder inside a scan folder that you unticked in the check. Scans never go in it and nothing in it gets a wav copy. Its samples count as outside your scan folders.
_Avoid_: excluded, ignored

**Check**:
The look a scan takes first: what is new under each folder and how much room its wav copies would take. Nothing is converted.
_Avoid_: survey, estimate

**Folder**:
The folder a file sits in.

**Tree**:
The folders on the left. Picking one shows only what is in it and the folders inside it. Samples outside every scan folder hang off their drive.
_Avoid_: browser, explorer

**Library folder**:
Where the app writes its copies and processed copies. `Music\Sample Shelf` until changed with **change…** (start screen, before scanning, folders panel).
_Avoid_: output folder

**Settings**:
The one place for folders: the scan folders (tick, add folder…, remove), then the "make wav copies" box, the library folder (change…) and, when the box is ticked, the copies' format (wav or aiff; aiff by default on a mac) and bit depth (same as source, 16, 24 or 32 float). Every folder is the same row: icon, name, full path; double-click opens it. Format and depth apply to sounds scanned from then on.
_Avoid_: output (it was its own popover before)

**Copy**:
What scan writes, when "make wav copies" is ticked, for a sound that isn't already in a format the app reads where it is (a pcm wav, or a pcm aiff when copies are aiff). Originals are never touched.
_Avoid_: export, render

**Remove**:
Take samples off the shelf. Their wav copies are deleted; originals never are.
_Avoid_: delete

## What a sample is

**Kind**:
Whether a sample is a loop or a one-shot.
_Avoid_: type

**Loop**:
A phrase meant to repeat in time, with a bpm. At least a bar long, so never under 1 s.

**One-shot**:
A single hit or note (or a held sound), played once.
_Avoid_: hit, shot

**Even volume**:
Playing every sample at about the same loudness while previewing. It never changes the file or what gets dragged out.
_Avoid_: normalise

**Favourite**:
A sample you starred.
_Avoid_: shortlist, like

**Sound**:
What a sample sounds like: kick, snare, hat, perc, bass, keys, vocal, fx.
_Avoid_: type, category

**Drum**:
A sample whose sound is percussion. Drums are never transposed.

**Key**:
A loop's root and scale, e.g. E minor.

**Scale**:
Major or minor.
_Avoid_: mode, quality

**Note**:
The pitch of a one-shot, with no scale. A folder's key never becomes a one-shot's note.
_Avoid_: key (for one-shots)

**Guess**:
A key, note, bpm or sound that wasn't stated in the file name, its tags or by flah: detected, or taken from the folder name. Shown dimmer.
_Avoid_: auto

**Stated**:
Written in the file name or tags, or set by flah. The opposite of a guess.

**Confirm**:
Accept or fix a guessed key, which makes it count as set by you.

## Locking to a song

Names follow other sample browsers (Loopcloud's key lock and sync, ADSR Sample Manager's raw or processed drag), so anyone who knows music software reads them right.

**BPM lock**:
Loops play (and drag out) at one tempo.
_Avoid_: bpm sync (still prefs.sync in code)

**Key lock**:
Loops move to one key and play (and drag out) in it, detected keys too. Drums don't.
_Avoid_: lock key

**Transpose**:
-12 to +12 semitones on everything that plays, on top of the key lock.

**Shift**:
The number of semitones the key lock moves a loop by, from −6 to +5: minor loops to the locked key, major loops to its relative major (and the mirror for a major lock).

**Relative**:
The major and minor keys that share the same notes, e.g. E minor and G major. They get the same shift.

**Processed copy**:
A sound rendered with the bpm lock, key lock and transpose applied (rubber band R3), as a 32-bit float wav in the library folder's `_processed`. Rendered in the background when you pick or play the loop. The preview switches to it once it's ready.
_Avoid_: locked copy, rendered copy

**Key in name**:
A sample whose key (or note) is stated. The filter of the same name shows only them.

## The map

**Map**:
The 3d view where every shown sample is a dot, placed near samples that sound alike across the floor, with high sounds up top and low ones at the bottom. The other view is the list.

**High / low**:
How high a sample sounds: the centre of its spectrum (spectral centroid). The map's height.
_Avoid_: brightness, pitch (that's a note)

**Anchor**:
The sample the side list is built around: the dot last clicked.
_Avoid_: seed, centre

**Picks**:
The anchor, plus any dots shift-clicked with it.

**Match**:
How well a sample goes with the picks, 0 to 1. Similar tab: by sound, close to all of them. Matches tab: by key and bpm. On the map it's the only thing brightness shows; with nothing picked every dot is evenly lit.

**Contours**:
Lines on the map's floor round where the best matches sit, like a height map of the match. Four levels, innermost = best.
_Avoid_: glow, rings

**Similar**:
The samples that sound most like the anchor, nearest first. Lines go from the anchor to them, the closest brightest.

**Matches**:
Loops that would play together with an anchor loop, best first by semitones off plus tempo off. Tempo counts in the same units: a 6% stretch is about 1. Without bpm sync the bpm has to be within 6% (or half / double).
_Avoid_: compatible, fits with

**Semitones off**:
How far a sample's key is from the key the anchor plays in. 0 = the same key or its relative. Landing a fifth away (next on the camelot wheel) works too, for half a step more. Under the key lock, what the lock moves a loop by counts as well.

**Max shift**:
The most semitones off a key can be and still show in similar or matches. 0..3, or any key (which also lets in samples without a key).
_Avoid_: key range, tolerance

**Solo**:
Only the anchor and its list on the map, laid out as a star chart round the anchor.
_Avoid_: focus, isolate

**Star chart**:
Solo's layout. Round the wheel = the key's place on the camelot wheel, the anchor's key straight ahead. Further out = further off (matches: semitones + tempo, rings at 1, 2, 3, 4; similar: sound distance). Height = high / low. Lines = the shortest tree joining them.

**Sweep**:
Dragging across dots so each one plays as the pointer reaches it.

**History**:
The samples played so far, in order, to step back and forward through.

## Setups

**Setup**:
Folders (ticked scan folders and folders picked in the tree), filters, search, bpm lock, key lock and transpose saved under a name, in settings. One with fewer folders gets its own map, laid out over just its samples.
_Avoid_: preset, profile, workspace

**Home**:
The name, top left: no setup, nothing picked or filtered. Ticked scan folders stay as they are.
_Avoid_: whole shelf, reset

**Show all**:
"show unticked folders too" in settings: unticked scan folders show too. Ticking or unticking a folder, or loading a setup, turns it off.

## First run

**Start screen**:
Shown while there are no scan folders: add folders (or drop them on the window), copies or not, scan. Nothing else.
_Avoid_: guide, tutorial, onboarding

**Progress bar**:
The orange bar at the bottom while it scans, generates the map or measures tempo, with % and time left.

**Tempo pass**:
Runs by itself after start and after each scan: every sample whose bpm is a guess (or missing) gets measured again with the beat model. A bpm from the name, tags, a loop file or you is never touched. Pauses while a scan runs.
_Avoid_: re-analysis, rescan
