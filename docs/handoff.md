# handoff: audio engine, sound map, audition, key/bpm lock, daw sync

history, oldest first. the two prototype files it names (`map-examples.html`, `sound-map-prototype.js`) were deleted 2026-12-29, git still has them.

for claude code. read this whole file first (and `CLAUDE.md` for how flah works), then ask flah the **ask flah** questions before building those parts. each one has a suggested default.

## what flah wants (his words, cleaned up)
1. **switch between views:** a toggle up top between the list we have now and a map view. same filters, search, selection and preview settings in both.
2. **map view:** sounds placed by how they sound (option 3 in `docs/map-examples.html`). loops that fit by key + bpm get linked.
3. **arrow through "circles" of similar loops:** pick a loop, then up/down steps through the most similar sounds, nearest first. each one plays right away at the locked bpm (and key, see 5), so he can swap loops fast in the song's tempo.
4. **drag and drop is the whole point:** whatever's selected, in list or map, drags straight into the daw as a wav. one or many.
5. **key + bpm lock:** e.g. lock 128 bpm + E minor. every loop still shows, but plays (and drags) stretched to 128 and transposed: minor loops to E minor, major loops to the relative major (G major).
6. **better stretch quality:** he picked **signalsmith stretch** over the current chromium stretch.
7. **daw sync if it's not a ridiculous amount of work.** otherwise typing the bpm up top is fine. optional, do last.
8. **new look:** pastel colours like his own slimehedron site, and chunkier popover menus (folder picker etc.) like the menus in aria labs' upcycle. see section 0.

## what we're after vs XO (so you know the target)
XO (XLN Audio) is the reference flah likes for the map feel. sources: XLN support "interface overview", musicradar review, attack magazine review, everything recording review (links at the bottom).

**how XO's map works (as documented):**
- it "identifies one-shot drum samples" and lays them out by similarity (XLN support). musicradar says the layout uses t-SNE.
- dots are coloured by instrument type (e.g. red kicks, blue snares). zoomable, scrollable.
- **drag-to-sweep:** holding and dragging the pointer plays and selects every dot it passes over (musicradar). that's the main way you browse.
- **similarity list:** the closest-sounding samples to the selected one (musicradar says 15). left/right steps through it, shift jumps 5, up/down goes back through recently played history, and "refresh" rebuilds it around the current sample (XLN support).
- **kit similarity:** left/right moves all 8 slots' lists at once, swapping the whole kit for similar sounds. hot-swap works while the beat plays.
- filters: name, type, folder, plus frequency, length and "drumminess" sliders (musicradar; XLN's page confirms length and favourites). any filter change updates the map and the lists.
- none of the sources mention key or bpm detection, loops, or tempo-stretching. it's built around drum one-shots.

**XO's weak spots (per reviews):** search/filter can pause for a few seconds, the filter pop-up gets in the way, 8 slots only, 16-step A/B patterns only, no batch stem export (musicradar, everything recording).

**where sample shelf should be stronger:**
- loops **and** one-shots, every format he has (incl. studio one loop files), in one place.
- key + bpm + scale on everything, with a key/bpm **lock** that stretches and transposes to his song. XO doesn't do this, and it's the core reason this app exists.
- drag-out of plain wavs (rendered in key/tempo when locked) into any daw. free, his own.
- fast filtering. don't repeat XO's multi-second pauses: filter in memory, redraw the canvas only.

**where we're weaker (be honest with flah about these):**
- no proven sound analysis yet. XO's type detection is praised in reviews ("very impressive", musicradar). ours is basic MFCC + umap and has only been tested on synthetic sounds. measure it on his library.
- no sequencer or kit (that's the optional last pass).
- standalone app, not a plugin. no host sync except the optional MIDI-clock tempo follow.
- first analysis of a big library takes minutes (prototype timings above).

**steal these XO ideas (fold into sections 3–4):**
- **drag-to-sweep audition on the map.** this clashes with "drag a dot = drag-out to daw". **ask flah** which gets the plain drag. suggestion: plain drag on the map = sweep (like XO); drag-out from the selected dot with ctrl held, or from the list/selection strip. pick one and make it obvious.
- **history:** back/forward through recently auditioned sounds.
- **refresh:** rebuild the similarity list around the current sound (same as making it the new anchor).
- **shift + up/down jumps 5.** note: flah asked for **up/down** to step through similar sounds, so keep that. use left/right for history (the reverse of XO). **confirm with flah.**
- extra filters later: length (already), plus a "tonal ↔ noisy" slider (e.g. from spectral flatness), similar to XO's drumminess.

## what sample shelf is today
electron 44 app in `C:\flah plugins\sample shelf`. scans folders the user picks, converts any non-wav to wav copies in a library folder (ffmpeg-static), reads bpm/key from tags → file name → auto-detect (essentia.js), lists everything with search, filters (loops/one-shots, several keys, bpm range), tags, preview (auto-play, "sync to ___ bpm" via `<audio>` `playbackRate` + `preservesPitch`), and native drag-out (`webContents.startDrag`).

record fields: `id, path, name, folder, ext, size, mtime, qhash, wav, duration, sampleRate, channels, bpm, bpmSrc, key, scale, keySrc, acidOneShot, tags[], kindUser, added, error`.

## facts already checked (with sources)
- **chromium's built-in stretch** (current preview) is WSOLA and mutes extreme rates (chromium `media/filters/audio_renderer_algorithm.h`). fine for small nudges, smears on big ones.
- **signalsmith stretch web:** npm `signalsmith-stretch` 1.3.2 (published 2025-06-27), MIT licence (qt's attribution page). official web release using WASM + AudioWorklet, ships `.js` (UMD) and `.mjs`. api per its README (**verify against the installed package**):
  - `SignalsmithStretch(audioContext, ?channelOptions)` → Promise of an AudioNode with extra methods
  - `addBuffers([chan0Float32, chan1Float32])`, `dropBuffers()`, `start(?when)`, `stop(?when)`, `latency()`, `configure({blockMs, intervalMs, splitComputation, preset: 'default'|'cheaper'})`, `setUpdateInterval(seconds, cb)`
  - `schedule({ active, input, output, rate, semitones, tonalityHz, formantSemitones, formantCompensation, formantBaseHz, loopStart, loopEnd })`. `output` is in audio-context time and the node compensates for its own latency, so schedule a little ahead. `loopStart`/`loopEnd` loop a section of the input.
- **ffmpeg on flah's pc** (`node_modules/ffmpeg-static/ffmpeg.exe`) contains librubberband (grepped on his machine). ffmpeg's rubberband filter has no engine option and "Finer" isn't in the binary, so it's rubber band's older R2 engine. only a fallback now.
- **rubber band R3** is "substantially higher-quality" than R2, at higher cpu (v3.0.0 announcement). not used unless signalsmith export fails.
- **sound map prototype** (`docs/sound-map-prototype.js`, in the cloud on linux): essentia.js 0.1.3 MFCC + centroid + zcr mean/std (31 numbers) → z-score → umap-js 1.4.0. 100% same-type neighbours on 115 synthetic sounds (**easy case**). ~50 ms per one-shot, ~425 ms per loop (first 3 s). exact essentia call signatures are in the file. delete every essentia vector or wasm leaks.
- **studio pro MIDI clock:** sent to "external instruments" (Options → External Devices, MIDI Clock checkbox), per the fender studio pro manual "set up your midi devices".
- **windows 11 midi services** has built-in loopback ports that work for MIDI 1.0/2.0 apps including web midi. rolling out in phases to retail windows 11, so it may not be on his pc yet (microsoft windows experience blog, 2026-02-17). fallback: loopMIDI (free).
- no evidence studio one / studio pro supports ableton link.
- studio pro fills a clip's "file tempo" automatically when it can read a tempo from the file. sound on sound's example is studio one's own audioloop. nothing found on acid wav tempo, so pre-rendered wavs are the safe way to land in tempo.

## spec

### 0. look + menus
the current ui is dark grey. flah wants it pastel, using **his own** slimehedron site (https://flahmusic.github.io/Slimehedron/) as the colour source, with menus that work like the popover menus in upcycle (https://arialabs.io/upcycle, first screenshot "Folders").

**colours and shapes: copy these from slimehedron's live css** (read from the site on 2026-10-29; they're flah's own design, safe to reuse):
```css
--bg1:#e3d4ff; --bg2:#c4f0e2; --bg3:#ffd3e7; --bg4:#cfe2ff; --bg5:#fff0cf;
--ink:#463b66; --ink-soft:#73619f; --accent:#b388f0;
--mint:#9fe6cf; --lav:#c4a9f5; --peach:#ffc0a8; --sky:#a6c8ff; --pink:#ffb6d6; --yellow:#ffe39c;
--card:rgba(240,232,253,.80); --card-brd:rgba(255,255,255,.62); --panel-solid:#ece4fa;
--panel:linear-gradient(180deg,rgba(245,239,254,.97),rgba(231,221,249,.97));
--cream:linear-gradient(180deg,#fefcff 0%,#f3ecfd 52%,#e6dbf8 100%);
--ring:rgba(160,150,200,.45); --edge:rgba(98,72,156,.40); --lip:rgba(255,255,255,.92);
--radius:clamp(10px, 8px + 0.6vmin, 18px);
--shadow:0 14px 34px rgba(54,36,104,.30);
--depth:0 4px 0 var(--edge), 0 8px 16px rgba(54,36,104,.22), inset 0 2px 1px var(--lip), inset 0 -4px 8px rgba(110,80,170,.16);
--depthUp:0 6px 0 var(--edge), 0 12px 22px rgba(54,36,104,.26), inset 0 2px 1px var(--lip), inset 0 -4px 8px rgba(110,80,170,.16);
--depthIn:0 1px 0 var(--edge), 0 2px 5px rgba(54,36,104,.24), inset 0 3px 7px rgba(110,80,170,.26);
```
- font: slimehedron uses **Quicksand** (google font, SIL open font licence). bundle the font file in the app so it works offline. no cdn.
- buttons/cards: pastel fill, `--depth` shadow, `--depthUp` on hover, `--depthIn` when pressed or on. rounded `--radius`. text in `--ink`.
- colour jobs (suggested, **ask flah**): loops = mint, one-shots = peach; map types kick = pink, snare = peach, hat = sky, perc = yellow, loop = mint, vocal = lav; selection = lav tint; playing = accent. the key/bpm lock bar gets its own tint so it's obvious when it's on.
- **contrast:** body text must hit at least 4.5:1 against what it sits on. check every text/background pair (`--ink-soft` on the lighter pastels especially) and darken the text, not the pastel, if it fails.
- auto/guess values (detected bpm/key) still need to look different from tagged ones. use `--ink-soft` or italics, not grey on pastel.

**menus, the upcycle-style part:** take the interaction, not the art. upcycle's menus are popovers anchored to a big button, with a clear title, a checklist, and one big action at the bottom. apply that to:
- **folders popover** (replaces the current folders panel): title "folders". each row = a checkbox (include/exclude), folder name, the path or status under it ("scanning…", "1,204 files"), and a trash icon to remove it. "enable all" button top right. big "add folder or drive" button at the bottom. **ask flah:** should unticking a folder just hide its files from the list/map without deleting anything? suggest yes. that's a new per-folder `enabled` flag in the db, and scans skip disabled folders.
- **bottom status strip:** counts like "7,053 / 15,027 in selected folders · 372,349 total".
- the same popover style for the key picker, the lock settings and help.
- **don't copy** upcycle's wordmark, illustrations, folder-shaped button art, thick black cartoon outlines or exact layout. sample shelf should look like flah's stuff (slimehedron), not like upcycle. don't describe it as a version of upcycle anywhere, in ui copy or docs.

**ask flah before building:**
- light pastel only, or keep a dark mode toggle? (suggest: light only, simplest)
- app name: the claude project is now called "SAMPLIT". rename the app (window title, header, package `productName`) or keep "sample shelf"?
- does he want any of his hand-drawn slimehedron art (slime character, crayon sky) in the app? **never** swap his hand-drawn art for flat vector stand-ins. use his actual art files or none.

**test:** screenshot the list, the map, the folders popover and the lock bar, show flah, and check contrast. make sure nothing got harder to read than the current dark ui (he already complained once that the dark one was too hard to read).

### 1. audio engine → signalsmith (do this first, everything else sits on it)
- `npm install signalsmith-stretch@1.3.2` (pin the version).
- replace the `<audio>` preview in `renderer/app.js` with web audio: one `AudioContext`, decode the selected `rec.wav` (`decodeAudioData`), `addBuffers` per channel, then `schedule({ active: true, rate, semitones, loopStart, loopEnd })`.
  - getting the bytes: either `fetch(fileUrl)` (the CSP in `renderer/index.html` will need `connect-src file:`) or have main read the file and send an ArrayBuffer over ipc. pick whichever works cleanly with `sandbox: true` and say which.
  - loading the worklet in electron from a `file://` page: check how the package loads its AudioWorklet module (inline blob vs separate file) and make it work with the current CSP. **flag what you changed.**
- `rate = lockBpm / rec.bpm` for loops with a bpm when bpm lock is on, else 1. `semitones` from the key lock (section 5), else 0. one-shots: rate 1.
- loops loop while auditioning; one-shots play once.
- **in-time swap:** when stepping to the next loop while one plays, start the new one at the same beat position: `beats = inputPos * old.bpm / 60`, `newInput = (beats % newBeats) * 60 / new.bpm`, using `schedule({ input, output })` a short time ahead. keep two nodes and switch between them so there's no gap.
- delete the old `playbackRate` / `preservesPitch` code once this works. don't leave two engines.
- **test:** stretch a loop 124 → 128 and 124 → 90, transpose ±5. compare by ear against the current chromium preview and tell flah honestly how it sounds. check cpu on his laptop (MSI GE76, i7-12700H) while arrowing quickly. try `preset: 'cheaper'` only if it struggles.

### 2. list / map toggle
- two-option toggle in the header: `list` · `map`. remember the last one.
- both views read the same filtered/sorted records and the same selection. selecting in one shows in the other.
- keyboard, auto-play, lock settings and drag-out behave the same in both.

### 3. map
- **features:** compute in `lib/worker.js` after conversion, from `rec.wav` decoded by ffmpeg to mono f32 44.1k (the decode pattern is already in `detect()`). cap at 3 s. store `rec.feat` (4 decimals). only recompute when the file changes. one-time backfill for existing records, with progress.
- **positions:** z-score + umap over all records with `feat`, in a worker thread, seeded rng. store `rec.mx, rec.my`. "rebuild map" button. until the next rebuild, put new points at the average position of their nearest neighbours (umap-js can't place new points onto an existing map). tell flah.
- **types / colours:** name/folder words first (kick, bd, snare, sd, clap, hat, hh, ride, crash, perc, tom, 808, bass, keys, vox/vocal, fx; loops via `lib/classify.js`), then label the rest by majority vote of their k nearest labeled neighbours in feature space. **report accuracy on flah's library.**
- **drawing:** canvas 2D. wheel = zoom, drag empty space = pan, quadtree/grid hit testing, hover = name · bpm · key. drag a **dot** = native drag-out. keep that separate from panning.
- **links:** selected loop → lines to loops that fit by key + bpm (section 7 rules). when the key lock is on every loop gets transposed to fit, so key links are moot. **ask flah:** with the lock on, show links by bpm only, or hide them?

### 4. "circles" audition
- selecting anything makes it the **anchor**. its neighbours come from **feature space** (not 2D map distance), nearest first.
- **up/down** steps through that neighbour list: selects it, plays it (if auto-play is on, through the engine with the current lock), highlights it on the map. the anchor stays put.
- draw rings around the anchor on the map (nearest 8 / 16 / 32) so "circles" is literal.
- **enter** or clicking a dot = new anchor.
- **ask flah:** should the neighbour list only include loops that fit by key + bpm? suggest a checkbox "only matching key", default **off** (with the key lock on, everything fits anyway).
- **ask flah:** does he want the same up/down-through-similar in the list view, or only on the map?

### 5. key + bpm lock (transpose lock)
ui: up top, next to the bpm box: `lock key` checkbox + a key picker (12 roots × major/minor). the existing "sync to ___ bpm" becomes the bpm half of the lock.

rules:
- target minor key T (e.g. E minor). minor loops → T. major loops → T's **relative major** (E minor → G major). if he locks a major key, it's the mirror: major → that key, minor → its relative minor.
- shift = (targetRoot − loopRoot) mod 12, mapped to the range −6..+5 (smallest move; A minor → E minor is −5, not +7). quality drops the further it moves.
- **useful property:** a key and its relative get the same shift (C major → G major = −5, A minor → E minor = −5). so the common detection mix-up between relative major/minor does no harm. a key that's wrong by a fifth still does.
- stretch and transpose in **one** pass (`rate` + `semitones` together), never two.
- `formantCompensation: true` for vocals (anything tagged or labeled vox/vocal), so shifted vocals don't go chipmunk. **verify** it sounds right on a real vocal chop.
- **don't transpose drums.** drum loops (words: drum, beat, top, perc, hat, kick, break, groove; or map type) get tempo only. drum one-shots (kick, snare, hat, clap, perc, cymbal) get nothing. right-click override per file. **ask flah** to confirm the default (suggest: drums never transpose).
- **pitched one-shots** (808, bass, keys/stab, synth, vocal chop): **ask flah** whether they should be tuned to the lock key's root, or just get their note tagged. if tuning: detect the note with essentia (pick a pitch algorithm, e.g. yin-family, and **verify on real 808s**, since sub-heavy one-shots are hard), then shift to the nearest root. if tagging: show the note, no shift.
- **mode, ask flah:** `exact` = everything goes to the target key or its relative. `gentle` = leave loops already in a key that blends (same, relative, ±1 on the camelot wheel) and only shift the ones that clash, which means fewer artifacts. suggest default **exact**, since that's what he described.
- **no key** on a loop: leave it alone, show a "no key" badge. **auto-detected** key (`keySrc === 'auto'`): still shift, but mark it so he knows it's a guess.
- list/map show `A min → E min · −5` on shifted rows.

### 6. drag-out (must be rock solid)
- from list rows and map dots, single or multi-select, same `ipcMain.on('drag')` → `startDrag({ file, files, icon })`.
- **when bpm or key lock is on, drag a rendered copy at the locked bpm/key** (flah asked for it to stay stretched).
  - render with the **same signalsmith engine** in an `OfflineAudioContext`, so what he drags is what he heard. **verify** the package's worklet runs in an OfflineAudioContext in electron 44. if it doesn't, fall back to ffmpeg `rubberband=tempo=..:pitch=2^(semitones/12)` (R2, so lower quality) and **tell flah**.
  - write the wav in main: same sample rate and channels as the source, 24-bit, to `<libDir>/_rendered/<name> [<key> <bpm>bpm].wav`. reuse it if it already exists.
  - **drag has to start instantly.** you can't render inside `dragstart`, so pre-render the selected file(s) in the background on select while a lock is on. if a render isn't ready, drag the original and show one line: "locked copy not ready, dragged original".
  - "clear shelf" and remove must delete `_rendered` copies too.
- **test in studio pro 8 on his pc:** drag 1 loop, 3 loops at once, a one-shot, a map dot, and a locked copy onto tracks and onto empty space. check they land as audio, right length, right key. **this has never been tested.**

### 7. key + bpm match rules (links, "only matching key", gentle mode)
- camelot: minor 1A..12A = Abm Ebm Bbm Fm Cm Gm Dm Am Em Bm F#m C#m; major 1B..12B = B F# Db Ab Eb Bb F C G D A E (normalise spellings with `lib/keys.js`, e.g. Db = C#).
- match = same key, same number other letter (relative), or ±1 number same letter (12 wraps to 1). source: mixedinkey.com/workflows/how-to-use-the-camelot-wheel/
- bpm: within a tolerance % (slider, default 6% — **flah's call, that number is a guess**), optional half/double time (mixgraph.io/learn/bpm-guide).

### 8. daw sync (optional, do last)
- **cheapest:** typing the bpm (already there).
- **suggested, moderate work:** follow studio pro's tempo via MIDI clock. studio pro → external instrument with MIDI Clock ticked → windows midi services loopback (or loopMIDI) → electron web midi (`navigator.requestMIDIAccess()`, allow `midi` in `session.setPermissionRequestHandler`). clock `0xF8` = 24 per quarter note → bpm = 60000 / (avg ms per tick × 24), averaged over 1–2 beats. "follow daw" checkbox makes the bpm box read-only and live.
  - **unknowns to test:** whether studio pro sends clock while stopped or only while playing, how much the averaged tempo jitters, and whether chromium's web midi sees the loopback port on his windows build.
  - tempo only. don't sync previews to studio pro's transport this round.
- **skip:** ableton link (no support found). **not now:** a JUCE VST3 version (flah has JUCE + VS 2022 + CMake in `C:\flah plugins`, but it's basically a second app).

## pass 1 status (2026-10-29): built, measured, not yet ear-tested by flah
- `signalsmith-stretch` 1.3.2 installed, pinned. `<audio>` / `playbackRate` / `preservesPitch` code is gone.
- bytes: main reads the wav (`read-audio` ipc, only wavs on the shelf) → `decodeAudioData`. `fetch` can't do `file://` in chromium, and the sandboxed preload has no fs.
- worklet: package defaults to a `blob:` url. we set `SignalsmithStretch.moduleUrl` to the package file instead, so csp only gained `script-src 'self' 'wasm-unsafe-eval'` (wasm is inlined base64, compiled in the worklet). `media-src file:` dropped.
- api gotcha (from the package source): every `schedule()` deletes all segments scheduled after `currentTime`. so you can't queue start + stop on one node. one-shots get stopped by a js timer.
- lead: `latency()` = input + output, 0.12 s on default preset. measured: half of it (+10 ms) starts sounds with nothing cut off. `cheaper` preset has *higher* latency (0.14 s), so default stays.
- measured on flah's pc (muted capture): pitch holds at 440 Hz stretched 124→128 and →90. ±5 st lands within ~5 cents. tempo right. in-time swap within ±6 ms of the grid. arrowing 60 real loops at 150 ms each with stretching: ui stalls ≤10 ms, 2–4% of total cpu, ~1% holding one loop, ~0 after 5 s idle (context suspends).
- full songs (2–5 min wavs, 40–60 MB) take 0.3–0.8 s to start (read + decode whole file). short samples 20–100 ms. streaming via repeated `addBuffers` would fix it; not built.
- `OfflineAudioContext` + the worklet works in electron 44 (renders 7–10 s in ~0.2 s). output can overshoot 0 dBFS slightly, so pass 4 should write float or leave headroom. start alignment offline not checked yet.
- the stretcher isn't transparent at rate 1 (kick attack peak −1 dB, ~40 ms extra tail). if flah hears it on one-shots, bypass it when rate 1 + 0 st.
- how it was tested: launch `electron.exe . --remote-debugging-port=9333`, run page scripts over CDP `Runtime.evaluate` (app.js top-level `let`s like `live`, `decks`, `ctx` are reachable), capture deck output through a ScriptProcessor into a muted gain. note: an occluded window gets 1 s timer throttling, which wrecks timing tests; bring the window to front.

## decisions from flah (2026-11-02, all suggested answers accepted)
short form of q1–q31 from the grilling rounds:
- engine: keep signalsmith default preset (pending his ear test). bypass the stretcher at rate 1 with no transpose (done). full-song start delay ok for now. in-time swap only with sync on.
- look: light pastel only. name stays "sample shelf". his art: `slimelogo.png` in the header, `minis/violet.png` on the empty screen (copied into `renderer/art/`). colours as section 0 suggests.
- folders: untick = hide, scans skip it, cleanup treats unticked as still his. trash = remove the folder and its files (confirm). "scan all drives" dropped (add `C:\` as a folder). wav-copies path, prune and clear shelf sit quietly under the big add button.
- header: no list|map toggle until pass 5.
- key lock: drums never transpose (right-click override). pitched one-shots show the note only (italic, "note" label), no tuning yet. exact mode. fix "KeyOfEm"-style name parsing in pass 3.
- drag-out: locked copies as 32-bit float wavs (the stretcher overshoots 0 dBFS slightly).
- map: plain drag = sweep (plays everything it passes, newest cuts the last), ctrl+drag a dot = drag-out. up/down = similar (shift = 5), left/right = history. circles on the map only. "only matching key" default off. links are bpm-only while key-locked. bpm tolerance 6% + half/double time.
- later: midi-clock tempo last and optional. no step sequencer. pass order as below.

## pass 2 status (2026-11-02): built, screenshot-checked, not yet seen by flah
- stretcher bypass: plain `AudioBufferSourceNode` on the same deck when rate is 1. one-shots start in ~19 ms (was ~70), kick attack exact. switching plain ↔ stretched mid-loop (sync tick) stays on the beat. plain → stretched in-time swap within ±5 ms.
- look: quicksand bundled (`renderer/fonts/`, OFL.txt alongside, unicode ranges copied from google fonts' css). slimehedron tokens in `style.css`. **`--ink-soft` fails 4.5:1 on most pastels** (2.6–4.4), so secondary text uses `--soft: #63548b` (worst case 4.76, 6.3 on the list sheet). every text/surface pair checked with alpha compositing. still lower contrast than the old dark ui's dim text (~10:1), but passes AA everywhere.
- folders: `db.hidden` = unticked roots. the most specific root wins (an unticked subfolder inside a ticked one stays hidden). status strip: "x shown · y on the shelf · z in unticked folders", deduped by qhash. tested in a throwaway profile (`--user-data-dir` works in electron 44).
- test gotcha: bash heredocs on this machine collapse `\\` to `\`. write page scripts that contain windows paths with the file tool, not a heredoc.

## pass 3 status (2026-11-02): key lock built and tone-tested, list view
- **name parser was mostly wrong.** of 321 keys read from names, 258 were "FM Brass" / "AM Sequences" read as F/A major via a bare capital "M". now: no bare "M"; single "m" only right after an uppercase letter; `[\s_-]` allowed before maj/min words; "KeyOfEm" / "Key of Bb" (no suffix = major). 16 hand cases pass.
- **folder keys added** (nearest 3 folders, source `folder`). where name and folder both have a key they agree 184/184 on his shelf.
- `rereadKeys()` in main re-reads name/folder keys on every start, so parser fixes reach old records without a rescan. records that lose a false name key get `redetect` and are processed again on the next scan (their wav copy is reused). dry run on his db: 258 cleared + redetect, 339 auto→name, 170 auto→folder, 525 none→name/folder (mostly one-shot notes).
- **auto key accuracy, measured** on 479 of his loops whose names/folders state the key: the lock shift is right (exact or relative) **53%** of the time with essentia's default `bgate` profile. other profiles: shaath 52, braw 51, edma/temperley/krumhansl 49, diatonic 48, edmm 42. so the profile stays. caveat: 462 of the 479 are bass loops; only 17 others, too few to judge.
- drum words (`classify.js isDrum`): drum, perc, hat, kick, snare, clap, cymbal, ride, crash, tom, shaker, conga, bongo, tambourine. **not** break / groove / fill / beat: on his shelf those are mostly bass loop section names. pitched words win when closer (closest decisive word, like `kindOf`). 1,061 of 7,493 loops come out as drums, none with bass/KeyOf in the path. edge case: "Percussion-Hybrid-Mallet Maker" (pitched) reads as drums; right-click fixes it.
- lock maths in `keys.js` (`lockShift`, `lockedKey`): 11 cases checked. tone tests in the real engine: A min → E min, C maj → G maj, drums untouched (plain), lock + bpm in one pass, lock toggles follow a playing loop with no restart, overrides, vocal `formantCompensation` passed.
- per-file override `xposeUser: 'on'|'off'` (right-click), kept across rescans (tested with a changed file in a throwaway profile).
- **signalsmith pitch accuracy problem (unresolved, flah's call):** offline renders of tones, spectral peak measured (goertzel, agrees with zero-crossings within 0.2 cents):
  - buffer mode (what we use) adds a near-constant +0.45 Hz even with no shift: +14.5 cents at 55 Hz, +7 at 110, +4 at 196, +1.5 at 440. live-input mode at 0 shift is exact, so this comes from the web wrapper calling `seek()` every 128-sample quantum.
  - the shift itself is off at low pitch even in live mode (+15 to +22 cents at 110–196 Hz for −5/−6). cause in the C++: peaks are moved by a whole-band offset taken from an energy-weighted band centre (`findPeaks` / `updateOutputMap`), so coarse bins bias low notes.
  - harmonic-rich bass (12-harmonic saw) shows the same: 7–15 cents.
  - tried: 128-aligned block/interval (no better), longer blocks (worse), varispeed + live-mode correction (better for key shifts, worse for tempo-only lows). none fixes it.
  - rubberband R2 via ffmpeg (offline only): within ~2 cents except 55 → 41 Hz (−31.5).
  - npm 1.3.2 is the latest release.
- shelf has 1,695 `._*` macOS AppleDouble files as unreadable records ("Invalid data found"). not audio. not fixed: flah to decide (suggest the scan skips `._*`).
- csp note: an `OfflineAudioContext` render needs `SignalsmithStretch.moduleUrl` set first (`engine()` does it), or the worklet tries `blob:` and the csp blocks it. pass 4 must call `engine()` (or set the url) before rendering.

## round 3 decisions + work (2026-11-03)
words are in `GLOSSARY.md` (sample, scan folder, library folder, unticked, kind, sound, key vs note, guess, confirm, lock, transpose, shift, anchor). ui copy follows it: "lock bpm", "kind" column, "library folder", "samples" in counts and dialogs. internal names (prefs.sync, db.hidden) unchanged.
- **q33 changed by flah:** guessed (auto-detected) keys do NOT transpose. "guess" badge, plays as is. confirming or fixing the key (double-click, Enter) sets it as yours and it transposes. right-click "transpose with the key lock" still forces it.
- q43: right-click "set major / set minor" (keeps the root, keySrc becomes user). tested: "All I want Is You 120 A#" → Bb min, −6.
- q34: scans skip `._` files. existing ones are removed on start (1,695 on his shelf: 29,611 → 27,916 on a db copy).
- q37: folder rows and confirm dialogs count samples (one per qhash), matching the status strip. q44: strip counts a sample as unticked only when every copy is.
- q42: one-shots show "C note", not a key.
- q40: code's shift-click `state.anchor` renamed `rangeStart`; "anchor" is the circles centre only.
- **q32 still open (flah A/Bs in studio pro).** pitch measured on real bass with a log-spectrum alignment method (validated: original vs itself 0.0, exact resample −0.2 / mean 0.1 over 10 loops). 10 of his bass loops, E min lock at 128, mean |error| / max in cents, bass band 30–400 Hz:
  - signalsmith block 120 ms (default): 4.5 / 7.1 transposed, 2.9 / 4.1 tempo only. always sharp.
  - block 240 ms: 1.3 / 2.6, tempo only 1.1 / 3.8. block 320: 1.0 / 2.8, 0.9 / 2.8.
  - one loop vs rubberband R2: +2.8 cents.
  - drum transients (pre-echo in the 25 ms before hits, 8 real drum loops): original −22.9 dB, block 120 −18.1, 240 −17.6, 320 −16.9. block size barely matters next to stretching itself.
  - **the engine now uses `BLOCK_MS = 240`** (preview and future renders, so drag = what you heard). latency 0.24 s, preview start for stretched sounds ~123 ms (plain sounds still ~19 ms). start-cut rechecked at 240: nothing cut, lands within 2.5 ms of schedule. tones: C maj → G maj now 0.7 cents (was +10). cpu while arrowing unchanged (1–4%).
  - the synthetic sine results (0.45 Hz offset in buffer mode, peak-centroid bias) are still true for pure tones; on real music the bigger block fixes it.
  - A/B files for flah (16-bit): scratchpad `renders/ab/` (signalsmith 120 ms, 240 ms, rubberband). if 240 is still sharp to his ear over an in-tune bass, use rubberband for dragged copies only.
- key profiles, name-only truth (359 loops, 342 bass): bgate 57%, shaath 57, edma 55, braw 55, temperley 54, krumhansl 54, diatonic 52, edmm 41 (lock shift right = exact or relative). a made-up profile name throws, so edma/edmm are real names that ran. his named-key loops are almost all live bass; there are only 17 others, too few to judge edm-tuned profiles fairly.
- tests against his library now run on a copy of his db (`--user-data-dir` = a scratch profile), because his own copy of the app was open on the real profile.
- **detected keys lean C:** 48% of 6,811 detected loop keys are C (named keys: 15% C). mostly NI preset previews (`.nksf.ogg`, 2,324 of them, 84% C, probably demoed in C). the rest are still 30% C. key `strength` tracks accuracy on named-key loops (0.6: 8% right, 0.7: 42%, 0.8: 62%, 0.9: 66%), but C guesses aren't weaker (median 0.80 vs 0.71). the worker doesn't store strength.
- **bpm from bare numbers:** 1,441 of 1,852 name bpms come from the lone 60–200 number rule. check: does the length fit whole 4/4 bars at that bpm? explicit "120bpm"/"[119]" names fit 98%; bare numbers 84% overall, `.nksf` previews 6% (their numbers are preset names: "Radio 80", "62 STEWKEY"), others 88%. misfits are multisample note numbers and velocities ("piano-67 G3", "…-048 C2 127"), model names ("CP-70"), take numbers.
- **auto bpm accuracy** (RhythmExtractor2013 + snap, same as the worker; 209 loops with trusted name bpms, max 4 per folder): right 28%, half/double/3:2 6%, other wrong 9%, no confident tempo 57%. of those it gives a tempo: 65% right, 14% half/double, 21% wrong. drum loops: right on only 5/86 (mostly no confident tempo).
- shell gotcha: this machine's Bash tool collapses `\\` in inline `node -e` scripts too, not only heredocs. regexes in test scripts go in files written with the file tool.

## suggested passes (one at a time, check in with flah after each)
1. signalsmith engine swap in the existing list view (section 1)
2. new look + folders popover + status strip (section 0). early, so everything after is built in the new style
3. key + bpm lock + transpose rules (section 5), list view only
4. locked drag-out + studio pro drag tests (section 6)
5. list/map toggle + features + backfill + map drawing + dot drag (sections 2–3)
6. circles audition (section 4)
7. type labels/colours + accuracy check + key/bpm links (sections 3, 7)
8. optional: MIDI-clock tempo follow (section 8)
9. later, only if flah wants it: XO-style 8-lane step sequencer with kit hot-swap and MIDI drag-out

## reference links
- XO: https://support.xlnaudio.com/hc/en-us/articles/16920363887645-Interface-Overview · https://www.musicradar.com/reviews/xln-audio-xo · https://www.attackmagazine.com/reviews/gear-software/xln-audio-xo/ · https://everythingrecording.com/review-xln-audio-xo/
- upcycle (menu reference only): https://arialabs.io/upcycle
- slimehedron (colour source, flah's own): https://flahmusic.github.io/Slimehedron/

## still unverified from earlier passes
- real studio one `.audioloop` / `.musicloop` internals. the code treats them as zips (per sound on sound) and reads `tempo="..."` from xml. never checked against a real file, and key isn't read from them. ask flah for one of each.
- `.rx2/.rex/.rcy`, `.soundx`, `.ncw` are skipped (ffmpeg can't decode them).
- windows-specific paths (drive letters, long paths, junction skipping) only tested on linux.

## round 4 (2026-11-04): map view, ? on guesses, one-shot notes, player strip
flah: "don't guess the key of any loop or one shot. if it's not stated, detect it and put a ? next to it. did you get rid of map mode? i want the list like now plus a map to see related sounds that could work together, still with the key/bpm lock. look at competitors (XO etc) and clean up the small usability stuff."
- the map was never in the app (it was only the `docs/` prototype, planned for passes 5–7). built now.
- **? = guess:** a key, note or bpm not stated in the file name, tags or by flah gets a `?` (`A min?`, `C?`, `124?`). folder keys count as guesses too (flah's wording: "stated clearly in the filename"), so under the key lock they play as is ("as is" badge) until confirmed. glossary updated.
- **one-shot notes:** notes with an octave in names (`C3`, `F#1`, `D#0-2`; capitals only, no negative octaves so "B-3" organ isn't a B) are stated (`keys.noteFromName`, 3,703 one-shots on his shelf). otherwise essentia `PitchYinFFT` (frame 4096, hop 2048, min 25 Hz, max 4.2 kHz, frames within 30 dB of the peak, confidence ≥ 0.8, most common rounded note, ≥ 3 frames). measured on 476 named-note one-shots (max 3 per folder): answers 85%, right 96% of those. the old path (KeyExtractor on one-shots ≥ 1.5 s) was right 88% and always answered, so drums and IRs got fake notes. folder keys never go on one-shots. 808s weren't in the truth set (few state an octave note): **untested on sub-heavy hits.**
- **features** (`lib/features.js`, plain js, ~10–20 ms per file plus ~50 ms ffmpeg decode): first 3 s mono 44.1k, frames 2048 / hop 1024 hann, 13 mfcc (40 mel bands to 11 kHz), centroid, zcr, flatness; mean + spread over non-silent frames (within 60 dB of the loudest), log length, log time to peak = 34 numbers, stored as `rec.feat`, `rec.ana` = version.
  - neighbour check on 2,884 word-labelled samples (max 6 per folder, same-folder neighbours excluded): 10 nearest share the sound 44% (chance 14%). kick 60, snare 62, hat 59, loop bass 69, keys 55, perc 22, bass 24, vocal 28.
  - tried and dropped (no gain): no mfcc0, + envelope points, cosine, weighting, LDA trained on half the folders (38–39% held out vs 39% raw). hand features plateau here; a pretrained audio embedding would be the next step (not tried).
- **sound guesses** (`lib/layout.js`): words first (`classify.soundOf`), else the most common word-sound of the 10 nearest labelled samples of the same kind. held out by folder: right 66% on one-shots (kick 74, snare 80, hat 70, keys 86, fx 55, vocal 45, bass 29, perc 24). shown with `?`. guessed sounds don't count as drums for the transpose rule (words only).
- **layout:** umap-js 1.4.0 (MIT, pinned), 15 neighbours, min dist 0.5 (0.1 packed his shelf into one blob), seeded, in a worker thread, ~54 s for 28k. positions 0..1 (`rec.mx`, `rec.my`). after a scan only samples without a spot get placed (weighted mean of the 6 nearest in feature space, tiny jitter) so the map doesn't move; "rebuild map" redoes it. a re-processed file loses its spot and gets placed again.
- **scan:** new files are measured as they're processed. samples already on the shelf get measured after the walk (`known[id].need`, patches). first time on his shelf ~20 min.
- **map ui** (`renderer/map.js`): list | map switch in the header (remembered). canvas, dots coloured by sound (loops mint, per the colour jobs flah accepted), wheel zoom, right/middle drag pan, double-click empty = fit. click a dot = anchor. side list: **similar** (32 nearest by sound among what's shown, rings on the map: 1–8 strong, 9–16, 17–32 faint; "only matching key" checkbox) or **fits with** (loops, camelot same/relative/fifth + bpm within 6% or half/double; key half skipped with the key lock on, bpm half skipped with the bpm lock on and sorted by least stretch). ↑↓ steps + plays (shift 5), ←→ history, enter = new anchor. plain drag = sweep, ctrl+drag a dot = drag out, side rows drag out too. hover tooltip. right-click on a dot or row = the usual menu; list right-click "show similar on the map".
- **usability from competitor research** (sononym manual: upper panel + shortcuts pages; xo reviews; adsr sample manager, splice, loopcloud feature pages): player strip with waveform + playhead, click to play from there (sononym, adsr), volume (sononym), esc stops, enter plays from the top (sononym's retrigger key), page up/down + home/end (sononym lists), preview stops when dragging out (sononym's "stop playback when dragging file"), history back/forward (xo). not built, asked: favourites, play random, half/double-time button (splice), manual pitch ±st (splice/adsr), pause when the app loses focus (sononym option).

## round 5 (2026-11-04): check before scanning, loop vs one-shot, CLAP for the map, favourites, ½× / 2×
flah: "all yes (Q51–Q55). a one-shot is a blip, a loop is a phrase so it's longer, a 1–2 s rule would help. before converting, show what size it'll be: you converted ~28 gb incl. game files and vst plugin stuff I didn't intend, I don't have much space. make sure the map is sonically sound, not guesswork. look into open source projects we can use."
- **where the 28 gb came from** (his real db, read only): 15,954 wav copies, 27.9 gb, almost all outside his scan folder (Sample Packs), from an older whole-drive scan: Arturia preset previews/samples in ProgramData (~13 gb, ogg), Serum 2 multisamples (4.3 gb, flac), DJ mix / album mp3s (6.8 gb), Steam + game soundtracks, ComfyUI templates. ogg previews blow up ~14× as 24-bit wav.
- **check before scanning** (worker `survey`, ipc `scan-check`): walks the scan folders, groups by their own subfolders, counts new/changed files, probes up to 12 files per folder and type (duration × rate × channels × bytes) and scales by file size. Sample Packs: 6.81 gb estimated vs 6.79 gb probing every file, in 1.7 s. flags: a folder holding exe/dll/vst3/aax/clap/pak/uasset/... = "has program files"; median length > 150 s = "long files, songs or mixes?". flagged folders start unticked; unticked = `db.skip`, never walked again, counted as "outside" for remove. free space via `fs.statfs` on the library drive. asks when copies ≥ 50 mb, the model needs downloading, ≥ 500 samples need measuring, a folder is flagged, or < 5 gb would be left. shows the gb of copies for samples outside the folders with a remove button (the existing prune, now also covering skipped folders).
- **folder walk** was `fs.opendir`'s async iterator: 8+ min for 316k files in ProgramData. now `readdirSync` + `statSync` in the worker thread (async stat was 5 ms each under load vs 0.1 ms sync): 327k files in 27 s with the cpu busy. scans use the same walk.
- **loop vs one-shot:** under 1 s always a one-shot. bare numbers in names (Q52) only count as bpm when the length is within 25 ms of whole 4/4 bars at it (817/823 lone numbers in loop-worded files pass; "Juno 106", "Texture Perc 117", "Mallet Maker-073" no longer do). re-read on start like keys; failing ones get `redetect`. no words + detected tempo now also needs 4+ onsets (essentia OnsetRate, first 8 s): files their words call loops have 4+ 99% of the time, one-shots fewer 76% (median 1). pads/drones/preset previews lose their fake tempo and get a note. existing records get the onset count in the backfill (`rec.onsets`).
- **map sound model:** CLAP audio encoder (laion/clap-htsat-unfused, apache-2.0; onnx by Xenova, pinned revision c28f288, sha256 checked; 118 mb downloaded once to userData/models) via onnxruntime-node 1.30.0. preprocessing reimplemented in `lib/clap.js` (48 kHz, 10 s repeatpad, hann 1024/480, 64 slaney mels 50–14k, dB): identical to transformers.js (0.0000 dB max diff, cosine 1.00000 on 5 files). 512-d unit embedding → fixed pca to 32 (`lib/clap-pca.json`, from 3,355 of his samples, 85% of variance), compared as is (z-scoring cost 1.3 points). `lib/features.js` removed, `ana` = 2: old numbers are dropped on start and re-measured.
  - test (3,355 word-labelled samples, ≤300 per kind+sound spread over packs, neighbours only from other packs): 10 nearest share the sound — hand features 39.0%, CLAP 54.7% (pca-32 57%), chance 12.8%. neighbour-vote guess right 48.9% → 63.6%. one-shots: kick 84, snare 84, hat 84, bass 70, vocal 66, perc 47, keys 56, fx 50. larger_clap_general 54.9%, larger_clap_music_and_speech 54.6%, both 2× slower: not worth it. text zero-shot (prompts per sound) only 47%: not used. hand features added next to CLAP: no gain.
  - speed: ~0.5 s a sound for the model on his 20-thread cpu, best at 2 threads; parallel runs don't add throughput (memory bound). fp16 / int8 versions no faster. end to end in the app 91 sounds in ~85 s incl. download.
- **favourites (Q53):** star on rows (click, or F), "★ favourites" filter, gold ring on the map, star in the side list, menu item. kept across rescans.
- **½× / 2× (Q54):** next to lock bpm; halves/doubles the bpm of the selected loops (or the playing one), stored as set by you.
- other: start.bat now runs npm install when any dependency folder is missing (it only did on a fresh copy, so new packages never arrived). "ClosedHat"/"OpenHat" names read as hats. a boot race (map.js not loaded yet) fixed. side list names cut from the left.
- **not done / open:** Q32 (Studio Pro A/B of bass stretch) still open. 808 notes still untested. the sound guess for loops is weak (perc/snare/kick loops are rare in the test set).

## round 6 (2026-11-05): 16-bit copies of lossy files, factory folders flagged
flah: "q56 yes, q57 yes".
- **Q56:** mp3/ogg/aac copies are written 16-bit (`pcmCodecFor`, was 24). the check estimates with the same rule: Sample Packs 4.81 gb estimated vs 4.79 exact (was 6.8 at 24-bit). null test on real files vs the decoded source: arturia .nksf.ogg previews -70 dB (24-bit -112); a loud dj-mix mp3 -64.6 dB at both 16 and 24, since its 208k samples past full scale clip either way (float wav would keep them at 2x the room; not done).
- **Q57:** the check flags a folder (unticked) when half or more of its new files are an instrument's own samples (the same name at 3+ notes in one folder, digits ignored) or preset previews (`*.nksf.ogg` etc., or inside `.previews`). measured on his folders: serum multisample and arturia/autosampled instrument folders 0.67–1.00, sample packs, drum kits and serum's one-shot Samples 0–0.22. as the check groups them: Serum 2 Presets\Multisamples flagged, its Samples/Impulses/Tables not; every arturia instrument folder flagged (also program files); Sample Packs nothing.
- not done: a tuned 808 pack named "808 C1 / D1 / E1" would be flagged too (tick it to scan).

## round 7 (2026-11-07): console look, folder tree, row waveforms, sound filter, transport deck
flah: "compare to how XO and other popular similar plugins are set up, make ours match so the annoying QoL stuff is out of the way. then make it better and personalised. graphics like the phantasy star online episode I & II menus, retrofuturistic y2k, with visual touches. don't need the slime logos anymore. professional, badass, futuristic, still useful."
- **look replaces "light pastel only" (round 2 decision, changed by flah):** dark navy glass windows with a light-blue double frame and a lit top edge, cyan cursor bar on the selected row / tree node, amber for locks and values you set (was bold pink), gold stars, blinking ▶ on the playing row, faint grid + scanlines behind everything (static css, no cost while playing), slow-spinning ring emblem in the header, radar sweep on the empty screen. fonts: Exo 2 (ui) and Share Tech Mono (numbers, keys, counts), both OFL, licences next to them in `renderer/fonts/`. quicksand and both slime pngs are gone. the header is the title bar (`titleBarStyle: 'hidden'` + `titleBarOverlay`, windows draws its buttons in the header colour, drag the header to move). colours are my own take on that era, nothing copied from the game: no logos, icons or fonts from it.
- **what the others do that we didn't** (checked: waves cosmos (attack magazine, plugin boutique: list / waveform / map views, a waveform next to every result), sononym (manual: explore panel, natural sorting, preview while stepping), atlas 2 (audiocipher: hover / map play, random), xo reviews (type colours + type filter), splice / loopcloud (random, sync in the player)):
  - **waveform in every row** (cosmos, splice, loopcloud, adsr). main reads the wav the first time a row shows (`lib/peaks.js`: pcm 8/16/24/32, float 32/64, extensible; checked on all 7), 48 peaks scaled to the file's own top, stored as `rec.pk` (base64) with `rec.pkw = wav:mtime` so a re-made wav gets a new one. 20 rows in well under a second.
  - **sound column + sound filter** (xo type colours/filter, splice instrument filter). "+ sound" picker next to "+ key", the map's legend picks the same sounds, `sound:kick` in the search box. guessed sounds italic with `?` like keys.
  - **folder tree** on the left (sononym explore, adsr, loopcloud, xo's folder filter). pick a folder = only it and what's inside; again = everything. a folder that only holds one folder shows as one row (`Users\Flah`). samples outside every scan folder hang off their drive under "outside your scan folders" (his db: all 27.9k samples are there, from the old whole-drive scan, nothing has been scanned in `Sample Packs` yet). hide it with ‹ (also lets go of its folder).
  - **natural sort** ("kick 2" before "kick 10", sononym's option) for names and folders.
  - **random**: shuffle button or `r` plays one from what's shown, in the list or on the map (splice, atlas).
  - **even volume** (new, ours): preview plays the loudest 50 ms of each sound at about -16 dBFS rms, never past full scale, 0.25–4x. checked on 12 real sounds: loud wav loops 0.35–0.42x, quiet preset previews ~1.1x. preview only, never the file or the drag.
  - **transport deck:** auto-play, random, even volume, lock bpm, ½× / 2×, lock key moved from the filter bar into the player panel, so the top bar is only what's shown (fits one line at 1320 px) and the bottom is how it plays (splice / loopcloud put sync in the player too).
- tested on a copy of his db in a throwaway profile (his app stayed open): screenshots of list, playing row, sound filter, tree, map (fake spots, his copy has no map numbers yet), empty screen. no page errors. **not checked:** how it looks on a 4k / 150% scaled screen, drag from the new layout into studio pro (drag code untouched), map with real spots.

## round 8 (2026-11-20): drag processed, 3d map, key in name, setups, standard names
flah: "surely u can tell if u drag an audio file into a folder u can open it and analyze if it stays transposed. make this a checkbox, sometimes i just want the raw, i dont trust your transpose algo compared to serato sample. make the sample map a 3d spectrum, connect dots cleaner. prioritize confirmed keys in the filename (shine brighter, filter by just those). global save/load top left for different setups (a map of a few folders, not my whole C). make the settings standard like XO etc, use traditional terminology."
answers (asked): 3d = sound cloud on the floor + height = high/low; lines only from the selected sound; setups remember folders, filters + search, bpm sync + key lock, own map layout; drag processed ticked by default.
- **names** (checked: Loopcloud help "key lock" + "sync"; ADSR Sample Manager product page "drag raw or processed"; Splice "copy modified sample"): lock bpm → **bpm sync**, lock key → **key lock**, new **drag processed** checkbox, fits with → **matches**. glossary updated. internal names (prefs.sync, prefs.lockKey) unchanged.
- **drag processed** (section 6, built): selected loops get rendered in the background with the same signalsmith settings (block 240 ms) in an OfflineAudioContext, kept in memory (last 12), written only when dragged: 32-bit float, the file's own sample rate, `<library>/_processed/<sample hash>/<settings hash>/<name> [E min 128bpm].wav`, reused after. remove / clear shelf delete a sample's `_processed` folder. not ready = drags the original + one status line. one-shots never get processed (the lock doesn't touch them).
  - the loop is padded with a second of its own end in front and its own start behind (the package's read window doesn't wrap at loopEnd, see its process()), then cut; the first 15 ms crossfade from the render past the end, so the copy loops without a jump.
  - offline the node already makes up for its own latency: clicks land 0-3 ms from schedule at rate 0.73-1.5 and ±5 st (measured), so no offset.
  - `decodeAudioData` on the preview context resamples to the sound card rate (48k); renders decode in an OfflineAudioContext at `rec.sampleRate` instead.
  - **measured on 10 of his loops** (E min 128 lock; scratchpad `t/analyze.js`: ffmpeg decode, 2-cent log-spectrum alignment with whitening, onset-envelope alignment): pitch shift within 2 cents of target on all 8 transposed (−6..+5 st), length = whole bars at 128 exactly (±1 sample), beat alignment 0-25 ms (5 ms hops), wrap jump at or under the 99th-percentile sample step (was 4-50x before the crossfade), source rates kept (44.1/48k). the alignment method itself checked against ffmpeg asetrate shifts (exact; a −147 cent offset on 48k files was the test's own resample assumption).
  - real windows drag: a scripted mouse drag from a row started a shell drag (drag image with the file path), but the drop landed on the app, and the retry was cut short because flah was using the window. **studio pro drop of a processed copy still untested.**
- **3d map** (`renderer/map.js`, raw webgl + a 2d canvas on top): floor = the umap spots as before, height = high / low = spectral centroid of the first 3 s (`lib/bright.js`, log2 Hz as `rec.br`, ≤24 frames, reads the wav directly, 2.7 ms a file warm, ~10 min for his 29.5k the first time; measured in the layout worker). medians on his named samples: kick 431 Hz, bass 501, keys 1.6k, vocal 1.6k, snare 3.8k, hat 8.2k, loop bass 169. height fills with the middle 96% of what's shown. right drag = orbit, middle / shift+right = pan, wheel = zoom (towards the dot under the pointer), double-click dot = centre, empty = home (frames what's shown). plain drag = sweep and ctrl+drag = drag out, as before. lines go from the anchor to its list (top 8 brightest); the rings stay. dots drawn with premultiplied blending (glow adds light, covers nothing), no depth sort.
- **key in name**: filter checkbox (stated key or note: name, tags, set by you) and on the map those dots are 1.6x with a glow; others dimmer.
- **setups** (top left button, popover): saves ticked folders, tree picks (tree now takes ctrl-click for more than one folder), filters, search, bpm sync + key lock. a setup that leaves folders out gets its own umap over just its samples (`db.setups[name].pos`, own worker, no sound guessing), new samples placed next to neighbours when loaded; "rebuild map" rebuilds the loaded setup's map. "whole shelf" = every folder ticked, no picks or filters, locks kept. tested in a second copy: save → whole shelf → load restores all of it; 629-sample setup laid out over the full floor.
- disk: renders stay in memory so arrowing through loops writes nothing; only dragged ones land on disk (studio pro may reference the file where it is, so nothing auto-deletes them).

## round 9 (2026-11-20): matches use keys, key checkbox on both lists, wider side list, easier tree
flah: "the menu on the side needs to expand out easier (both: tree and side list). matches only has tempo, the matching key checkbox should be on both. not sure what u are using to find similar or match, match has all kinds of diff keys."
- why matches had every key: with the key lock on, the key half was skipped on purpose (round 3 decision: everything gets transposed). but guessed keys and drums play as is under the lock, so they really didn't fit. now **matches** compares the key each loop **plays in** (`playedKey`: the lock's target if it gets transposed, else its own key) on the camelot wheel (same, relative, a fifth), plus bpm within 6% / half / double (or least stretch with bpm sync on). key in name sorts before guessed keys at the same fit. **similar** = nearest by the CLAP sound model, unchanged; its key filter now uses played keys too.
- **only matching key** is on both tabs, one setting, remembered (`prefs.matchKey`, default on). unticked on matches = tempo only.
- a line under the tabs says what each list is based on. the side list's key column shows the key it plays in (`→A min` when moved there).
- side list: drag its left edge to resize, 260-760 px, remembered (`prefs.sideW`).
- tree: the arrow and the space left of it open / close a folder; clicking a picked folder again lets go of it and closes it.
- checked in a copy (E min bass loop anchor): matches = 60 in E min; key lock A min = 60 all playing in A min; box unticked = mixed keys at ~96 bpm; similar + box = B min / E min.

## round 10 (2026-11-20): mac version
flah: "make a mac compatible version of the latest version, keep them both maintained similarly but in diff folders." answers: copy + sync script; no mac, a friend tests.
- the code is shared: `main.js` picks the window chrome by `process.platform` (mac: `hiddenInset` with its buttons at the left, header padded via `body.mac`); preload passes `platform`; renderer has `MAC`, `SEP` (path separator for tree / folder keys, `topOf` = drive on windows, top folder like `/Users` on a mac) and `addKey` (ctrl on windows, cmd on a mac, since ctrl-click is right-click there). mac: backspace removes, help and tooltips say cmd. both: alt / option + drag orbits the map (trackpads), alt+shift pans.
- `node sync-mac.js` copies everything to `../sample shelf mac` except windows-only files, and deletes files removed here. mac-only there: `start.command` (npm install, electron download via its install.js, start via cli.js), `MAC.md` (steps for the tester), `CLAUDE.md`, `.gitattributes` (start.command stays LF: git here has autocrlf on).
- checked: windows unchanged (tree, matches tests rerun, no page errors). the tree code run in node with mac paths builds the right folders and picks. start.command passes `bash -n` and has LF endings. **never run on a mac.** unknowns: ffmpeg-static / onnxruntime-node binaries on apple silicon (both list darwin arm64 builds, unverified), drag-out into mac daws, trackpad feel on the 3d map.

### round 11: flat map on his real shelf
- cause: his real db had no heights (br) yet. measuring 29.5k files takes ~7 min cold (14.6 ms/file), and the worker only sent them at the very end, so closing the app early lost them all and every dot sat at mid height. the test profiles never showed it because they'd already been measured.
- fix: lib/layout.js posts `{type:'br'}` every 1000 files; main saves them and sends `map:br`; the map fills in height live. tested on 9.8k of his files: saved 6000 → 7000 → 8000 while running.
- more room: floor ±1.5 (was ±1, `SPREAD`), cloud 2.2 tall (was 1.3), dot size unchanged, home view a bit further out.

### round 12: guide, scan button, progress bar, star look, solo, semitone scoring
- flah asked: first-run guide with a hide box; scan button green / seafoam frame / navy text, obvious; neon orange progress bar at the bottom with "generating map" + time left; retro-futuristic look; push the map; related sounds as a constellation when you only look at them; matches by key + bpm logic (1-2 semitones off beats +6).
- his answers: solo = star chart round the anchor (angle = camelot, out = how far off, height = high/low); "only matching key" became max shift (0, ±1, ±2, ±3, any; default ±2; old pref off = any); scan text dark on green.
- scoring (map.js keyOff / tempoOff): semitones to the anchor's played key (relative = 0), a fifth-away landing for +0.5, plus what the key lock moves it by. tempo = 12 x log2(stretch), so 6% ≈ 1. matches cost = key + tempo, guessed key +0.25 in the sort. one-shots compare notes by semitones. an anchor with no key = keys don't count.
- solo: chart() + prim's spanning tree for the lines; tween between cloud and chart (700 ms); stars 3x bigger in solo; draw loop runs only in solo (twinkle, turning sight). s toggles it.
- map look: sky of 2600 stars at infinity (follows the eye), nebula css behind, stars with halos, key-in-name ones with 4 spikes, a turning sight + name tag on the anchor.
- progress (app.js prog*): stages scan / check / model / map:<what>, time left from the last 45 s. the scan total comes from the pre-scan check (new + to measure); without a check it's a sweeping bar.
- guide (app.js GUIDE): 5 cards, ring follows the target (into the folders popup), steps you do move on by themselves. pref guideOff.
- tested in a 9.8k-sample copy of his shelf: no page errors; guide steps + ring placement; bar label/%; solo on matches (C# min bass: 0s first, then 5ths, then ±1), similar, key lock (all within the shift), any key, a one-shot by note, leaving solo restores 9,654.
- not tested: a real first scan from empty with the guide; the bar's time left over a real long scan (math only); anything on a mac.

### round 13: colours, output (format + bit depth), home button
- colours: the map painted every loop "loop green", the list by sound, so they disagreed (and loop green ~ keys teal). now colour = the sound everywhere; loops are rings (shader `ring` attribute, overlay dot2(), side list .dot.ring). legend lost "loops", got "ring = loop".
- output popover (header): copies go to (pick / open), wav | aiff (default aiff on a mac), bit depth same as source | 16 | 24 | 32 float. db.out, ipc set-out / open-lib. only new copies; old ones stay.
- worker: OUT, codecFor() (le for wav, be for aiff), copies .aif when aiff, pcm aiff sources used as is when copies are aiff, the pre-scan size check uses the chosen depth.
- reading aiff: lib/peaks.js parseWav handles FORM/AIFF/AIFC (none/twos/sowt/fl32/fl64), so waveforms + high/low work. the player can't decode aiff: read-audio hands an aiff over as a float wav (floatWav in main, shared with processed copies).
- scan with no copy folder opens output instead of a bare folder dialog. guide got a step for it (6 cards).
- home button (house icon) = loadSetup(null). the setups button now says "setups" or the setup's name.
- tested: ffmpeg aiff s16/s24/s32/f32be; parse of aiff = wav at every depth (rate, frames, samples, peaks, brightness); processFile mp3 -> 16-bit aiff / 24-bit aiff / 32 float wav; aiff kept as is on aiff; an aiff record plays (decoded 1.000 s, 48k); output buttons save; home clears filters; guide step rings output then pick.
- not tested: a full real scan with aiff copies; dragging an .aif into studio pro / logic.

### round 14: home keeps your ticks, show all
- flah: home shouldn't tick every folder on its own; add a "show all" box that bypasses the ticked folders.
- home = loadSetup(null) without setHidden([]): clears setup, filters, search, tree picks; ticks stay.
- show all (header box, pref showAll): hiddenTest() returns null, so list, tree, map and the count ignore unticks. ticking/unticking a folder or loading a setup turns it off; saving a setup while it's on saves no unticks (what you see).
- tested in the 9.8k copy: untick a folder -> 9,623; filter + home -> 9,623, search cleared, untick kept; show all -> 9,654 list + map, pref saved; ticking a folder turns it off; a setup turns it off.

### round 15: tempo + key detection measured, beat model, visuals
- flah: "build the best tempo/key detector available on open source", "crank up the visuals", "smooth, futuristic, intuitive, no extra steps". his answers: free / never sold (non-commercial weights ok); download the models; visuals: map, motion, waveforms + player, scan + progress.
- truth sets from his shelf (30,149 files now): 468 loops with a stated key (name / folder / tag, max 6 per folder: keys 184, vocal 150, bass 119, fx 13), 220 loops with a stated bpm that fits whole bars (max 4 per folder, 93 drums), 136 pads / hits / drones (no tempo).
- **key: nothing beat what we have.** essentia KeyExtractor default (bgate, frame 4096): lock-right 81% (keys 92, vocal 94, bass 48). keysh (dmckean44/keysh, cnn, reports mixed-in-key level on giantsteps, weights cc by-nc-sa) on his loops: 33% (tonic fine, major/minor mixed up on short loops, 39% parallel errors). other essentia profiles / bigger frames / 36-bin hpcp: all worse (59-71). bass note histograms (yin) + profiles: ≤49% on bass. the bass misses are mostly song-section loops (bridge on the IV etc.) labelled with the song's key, so no detector can know. key code unchanged.
- **tempo: beat this! (cpjku, ismir 2024, mit), small0 checkpoint** (10 mb onnx, huggingface ashudesai/songbird-models @813eff2, sha256 checked). lib/beats.js = its preprocessing in js (22,050 mono mean, stft 1024/441, 128 slaney mels 30-11k, log1p(1000x)); js output = python librosa output on 220/220 bpms. lib/tempo.js = bpm from beat + downbeat activations: grid score per tempo, nudge to 115 (log2 squared) for half/double only, trimmed loops snap to whole-bar tempos (files ≤ 40 s), else a 50-220 sweep fine-tuned without the nudge.
- results on the 220: **right 89.5%** (drums 93.5, others 86.6), half/double 6.8. essentia RhythmExtractor2013 as the shelf ran it: 28% (57% no confident tempo; drums 3%). essentia with no confidence cut + bar snap: 66%. weights cross-checked by pack (2-fold): 89.5 cv. small0 = final0 (80 mb) within noise, so small. loops with a tail (simulated): ~44%.
- unnamed files (words don't say loop) need 4+ onsets, sure ≥ 0.3 (beat strength on its grid) and stand ≥ 0.25 (best tempo vs a typical one): 6% of the 136 pads / hits / drones still get one before the onsets rule; 172 of 220 loops would pass.
- **no extra steps:** main.js downloads the beat model quietly on start (10 mb), then the tempo pass (tempoPass) re-measures every sample whose bpm is auto or missing (not one-shots by words / user, ≥ 2 s), 6 workers (cpus / 3), patches stream to the window (scan:record), orange bar "measuring tempo · x / y". pauses for a scan, picks up after. rec.tempo = 'bt3' marks done. new scans use the beat model in processFile when it's there (essentia if not). his shelf: ~18,200 samples, ~15-20 min one time.
- visuals: map glow (stars drawn again at half size, blurred at half + quarter, added on top), depth haze (far stars fainter / bluer, off in solo), camera glides (wheel zoom eases, orbit flick keeps spinning, eased moves 520 ms), trails when stars fly into / out of solo, new sounds flare in (ring + flash, staggered, ≤ 400 at once), hover ring glows with ticks, solo stars 2x bigger (were ~1.5 px). player: waveform at device pixels with gradient + glow on what's played, beat / bar ticks from the bpm, playhead with a light trail, hover line + time; the deck's frame glows with the level (analyser before the volume knob). rows: gradient waveforms. popovers glide in / out (@starting-style + display allow-discrete), list <-> map fade up, selection flash. progress: bright head on the fill, a light sweeping the track, numbers count up. scan button: a sheen passes now and then; scanning = amber with moving stripes and a pulse. prefers-reduced-motion turns the motion off.
- full pass on a copy of his shelf (30,149 files): 18,202 measured in 15 min (6 workers). tempos now on 1,824 of them: 1,314 gained one, 2,563 lost the old guess (mostly synth preset previews and held instrument notes: pads, choir "sus", multisample notes; a few arpeggio demos and one full song too), 319 changed, 191 the same. bpm spread peaks at 120 (preset previews are rendered at 120). a scan of 10 of his loops renamed "loop take n" (bpm hidden): 10 / 10 right, mp3 conversion included.
- when a tempo appears or goes, a guessed key follows the new kind like a scan does (loop: folder key, else detected; one-shot: detected note). a stated key is never touched. tested both ways on pads and loops.
- not tested: the tempo pass on a mac; the full pass end to end on his real shelf (tested on a copy, see below); how the glow looks on a weaker gpu.


### round 16: installer, folders panel, map without glow
- installer: electron-builder (nsis, one-click per user, unsigned) via `npm run dist` -> `dist\sample shelf Setup 0.1.0.exe` (185 mb). win x64 only: mac / linux / arm binaries of onnxruntime-node and ffprobe-static left out; ffmpeg, ffprobe, onnxruntime unpacked from the asar (worker.js `fix`). app name stays sample-shelf, so it shares %APPDATA%\sample-shelf with start.bat. tested: the built app on a fresh profile downloads both models, scans 10 loops (tempo bt3, key, sound print). the installer itself wasn't run here (it would install on his pc).
- flah: the guide's output step was confusing (a dimmed panel with only "pick" lit, next to "open"; the output button looked unclickable). "standardize the file management layouts", "we aren't reinventing the wheel pointing at folders". the map's bloom when zoomed out "makes my eyes bleed": more clarity, "more mathematically complex and interesting", brightness only for how well sounds match what you pick. his pick for the structure: match contours.
- **folders panel**: output's popover and button are gone, merged into folders. scan these (tick, folder icon, name / full path, count, remove; add folder…; tick all) + copies go to (same row, browse…) + format + bit depth + prune / clear. every folder row looks the same; double-click opens it (ipc open-folder, only for a scan folder; open-lib for the copies). panels are solid now (the list showed through at .88).
- copies default to Music\Sample Shelf (libOf() in main): no folder dialog before the first scan, browse… changes it. the guide is 5 cards again (start, folders, scan, the bar, the map); the scan card says where copies go. when the guide's target sits in a panel, the whole panel stays lit (guideHole) and the ring marks the button; the card keeps clear of every open panel.
- **map**: no bloom, halos, spikes, twinkle, haze or sky. dots are crisp discs / rings, normal alpha. nothing picked: all evenly lit (.78). picked (anchor + shift-clicked, up to 8): p.m = match, 0..1 (matchField). similar: sound distance per pick / its median, averaged, ranked among same kind + key within max shift, e^(-rank / 4%). matches: fitsWith's cost averaged over the loop picks with a bpm, e^(-cost / 1.2), any pick that rules it out = 0. alpha .16-1, grey-blue -> own colour -> a touch whiter, size .85-1.45x.
- **contours**: the match (not the picks) splatted on a 96x96 floor grid (gaussian 2.6 cells), scaled to its peak, marching squares at .7 / .45 / .25 / .1, drawn as gl lines on the floor under the dots, innermost whiter, spreading out over ~1 s after a pick, gone in solo. dashed drop lines from the picks to the floor. a pick costs ~60-120 ms on 28k samples (key checks only on the closest, colour cached).
- overlay: trails thinner, no additive blend; new sounds get just the ring (no flash); no shadow glow on hover / reticle; solo lines single thin.
- legend "bright = matches the pick"; "key in name" no longer changes the map (the filter stays).
- tested on the 28.7k copy: zoomed out = readable dots, no blowout; kick loop, snare one-shot, keys loop on matches; two picks that fit (45 loops lit, contours round them); two that don't (nothing lit, honest); solo; fresh profile guide steps 1-3 with the panel lit and card placement; a scan with no copies folder set uses Music\Sample Shelf.
- not tested: how it looks on his screen over time (all checks were screenshots), a mac.

### round 17 (2026-12-21): real renders for stretch + transpose, new player
- flah: "more intuitive, graphically impressive, badass", "transpose and bpm flex higher quality... on the level of serato... without a bunch of aliasing. useable files, not preview fodder".
- **engine for processed copies: rubber band 3.3 R3** (`rubberband-wasm` 3.3.0, wasm, so no native binary per platform), offline, in `lib/stretch.js` (worker). ffmpeg's rubberband filter can't do it: no engine option, R2 only.
- measured (4 kinds of his loops + test tones): signalsmith doesn't move the top end when transposing (18 kHz +5 st stayed at 18 kHz; -4 st wasn't at 14.3k either), and is up to 17 cents off on low sines. R3: 0-1 cents, tone above nyquist gone (-85 dB). R3's weak spot: sidebands about -45 dB round a pure 5 kHz sine (signalsmith cleaner there).
- **drums, tempo only (`keepHits`)**: every stretcher smeared hits (energy just before a hit -50 dB in the originals, about -30 after, all three engines). each hit now gets its original samples back (28 ms before to 55 ms in) at its new spot: -50.6 dB, timing sd 0.47 ms, clicks match the source 1.0. used when the name says drums or the sound (guessed too) is kick / snare / hat / perc, and there's no transpose.
- playback: live signalsmith first, then a crossfade to the render at the same spot (`useRender`). main queues renders (3 workers, newest first) and kills ones nobody wants any more (`render-keep`): arrowing 25 loops at 60 ms went from 25 s to 3.7 s for the last one.
- drag never falls back to the original any more: it waits for the render while the button is held, else "ready. drag it again".
- processed copies' hash starts with `rb3`, so old signalsmith copies aren't reused (they stay on disk).
- player: 84 px waveform coloured by lows / mids / highs, big bpm + key readouts (amber when changed), drag button with state, ½× / 2× moved next to the sample's bpm, typing a sync bpm turns sync on. map side list: two lines, whole names. list: no sideways overflow, narrow layouts.
- licence: rubber band is GPL-2.0-or-later. sharing the app means sharing its source under a compatible licence. essentia.js (AGPL-3.0) already asked for that. LICENSE added in round 18.
- not tested: a real drop into studio pro (the os drag was stubbed), how it sounds to flah, anything on a mac.

### round 18 (2026-12-22): no guide, copies optional, live map, real setup, licenses
- flah: the one-click setup "feels like a keylogger" (wants next pages, folder, finish page). the guide is too long winded: "show not tell", less friction. converting must be a choice. nothing copyrighted that could bite him when he shares it.
- **the guide is gone.** start screen instead (`#start`, only with no scan folders): add folder… / drop folders on the window, "make wav copies" box + its folder, scan. help is a key list now.
- **copies are off by default** (`db.out.convert`), for existing shelves too; copies already made stay in use. without a copy `r.wav === r.path`, whatever the format. `lib/decode.js` turns any file into wav bytes in memory (ffmpeg pipe; loop files get unzipped) for playing, waveforms, stretching and height. `r.wav` may therefore be an mp3: read it with wavBytes, never parseWav(readFile). ticking the box later: the next scan only makes the missing copies (`copyOnly`).
- a library folder that is, or holds, a scan folder would get that folder skipped: libOf() then uses `sample shelf copies` inside it.
- **live map** (`liveMap` in main): laid out at the first 12 measured sounds, then at every +25%. a first scan ends with a full layout. stars glide to new spots. first scan opens the map; radar until the first stars. fewer stars are drawn bigger (`crowd`).
- "before scanning" only asks for flagged folders, 1 gb+ of copies, or a nearly full drive. it has the copies box and folder too.
- **setup**: assisted nsis, `build/installer.nsh` (pages and words), icon + artwork in `build/`. just for this user, no admin. own folder page, because the builder's can't check the folder: updating and uninstalling empty the app's folder, so it refuses one that has other files in it (the default library folder is called Sample Shelf too).
- **licenses**: everything used is open source. app is AGPL-3.0-or-later (essentia.js is AGPL, rubber band GPL-2.0-or-later). LICENSE + THIRD-PARTY.txt ship in the install folder, help > licenses opens it. add new packages to THIRD-PARTY.txt. node-wav's test audio is left out of the build. loose end: the rubberband-wasm wrapper just says "GPLv2", without "or later", which on paper doesn't mix with AGPL-3.0. asking its author would settle it.
- tested (hidden, fresh profile, 110 of his files: wav aif caf flac m4a mp3 + 2 made-up .audioloop): scan with copies off writes nothing; bpm same as his shelf on all, key on all but one; play, waveform, stretch and drag from every format; copies on later = 52 made, map untouched.
- not tested: real drops into studio pro of non-wav files, a mac, a very big first scan with the live map.

### round 19 (2026-12-22): new look, one settings panel, key lock fixed, transpose, ~11x faster scans
- flah: "way too cluttered", hates the blue glass look, fonts and boxes. wants minimalist y2k euro. **no new boxes, glows, hints or labels.** colours: graphite, silver, one orange (= playing, on, changed). archivo + michroma (OFL). everything that isn't finding or playing sounds goes behind the cog.
- **key lock did nothing on ~80% of loops**: it skipped detected keys. now it moves every loop with a key except drums. measured from the audio that comes out: +3 asked, +3.0 heard, live and rendered.
- **transpose** (`prefs.transpose`): `semisFor` = key lock + transpose, on one-shots and drums too. `xposeFor` is the lock only and returns `{ off }` when it can't. `playsIn` / `keyNow` = the key you hear.
- drag processed is gone: a drag always gives what you hear.
- menus open on the side that has room (`placePop`): the key picker used to hang off the bottom of the window.
- **scan**: `lib/worker.js` is a process now (`startWorker` in main), it starts up to 8 hands (threads) and `lib/model.js` (a process, webgpu or cpu). `lib/hear.js` reads wavs without ffmpeg / ffprobe and resamples. never terminate a thread that may be inside onnx: that crashed the app on stop. directml gave wrong numbers on the intel gpu, which is why model.js compares with the cpu first.
- checked on 900 of his files against the shelf: bpm same on all, key on 895, map numbers 0.9998+ alike. 60 wavs: 394 ms each before; 36 now once it's going. no gpu: 65 ms for the model.
- not tested: a full 30k scan, a mac, real drops into studio pro.

### 0.2.1 (2026-12-23): click empty space on the map to let go
- `letGo` in map.js: clears the anchor, the selection and the picked folders. not on a drag, a shift-click, or a click that closes a menu. what's playing keeps playing, other filters stay.

### 0.2.2 (2026-12-23): light look
- flah on the graphite + orange look: "pitch black", steps back. asked for: sleek, minimalist, **lighter colours with seafoam teal accents**. so: soft white, navy type, teal = playing / on / changed, no orange. tokens at the top of style.css, HOT + COLORS in app.js, the map's own colours in map.js, window colours in main.js, installer art in `build/`.
- sound colours are darker now so they show on white. keys went from teal to blue so they don't mix with the accent.

### 0.3.0 (2026-12-23): neo-y2k look
- flah on the flat white + teal look: "boring". asked for cool, sleek, futurist, pointed at the neo-y2k aesthetic (the wiki and adobe stock pages both refuse automated reads, so this was built from other write-ups, not from those pictures).
- three floating shells on a gradient; chrome player with a ring that turns while it plays (`body.playing`); sunk screens for search, waveform and the locks; gel = on. materials are css variables at the top of style.css (`--chrome`, `--ring`, `--gel`, `--glass`, `--screen`, `--sunk`).
- waveforms run seafoam to blue to violet (`shine` in app.js). map: bead dots, radar floor instead of the square grid. start screen: raymarched liquid chrome (`sky()`), stops when the screen closes.
- the player's waveform went blank after a resize while stopped: redrawn by a ResizeObserver now, one frame later (drawing inside the observer didn't show).

### 0.3.1 (2026-12-24): installs to program files
- flah: appdata is a weird, hard to find spot. nsis `perMachine: true` -> `C:\Program Files\sample shelf`, asks for admin once. setup removes the old per-user copy itself (builder template: uninstallOldVersion HKEY_CURRENT_USER). shelf data stays in `%APPDATA%\sample-shelf`.

### 0.4.0 (2026-12-24): no copies, dusk look, easier map
- flah: 26 gb in Music\Sample Shelf. all of it was wav copies from the 0.1 scan on 2026-10-26, and 2,142 of them had later been scanned in as sounds of their own. scans don't write audio at all now; load() drops the doubled entries and points entries back at their originals when a copy is gone.
- converter: `convertCheck` / `convertAll` in worker.js, panel `#convPop`. written as .part then renamed, reruns skip what's there.
- sound types: `lib/layout.js` "what each one is". 82% against 74% before on 1,909 samples never compared with their own pack. `db.sounds` = which way they were worked out.
- look: light was "burning my eyes": dusk seafoam blues, nothing white, nothing near-black. dots over twice the size, top 16 picks glow.
- map: drag on empty space moves it, camera can't leave the sounds or zoom past them, recenter button, side list grows to its longest name.

### 0.5.0 (2026-12-24): bubble map, frutiger aero, speed
- lag, measured on flah's 28k shelf: every mouse move tested all dots (8.5 ms, now ~1), every frame projected all of them (25 ms, now 0.2), every search re-sorted names as words (158 ms, now ~65).
- map: `lib/spread.js` replaces raw umap spots. bubbles are cut from umap + brightness + tempo (half = double) + circle of fifths. bubble mates sound 1.7x closer than random sounds of the same type, tempo gap 0.07 octaves against 0.17. dots never closer than 0.18.
- matches: + clash(): up to 1.5 when two loops' spectral centres are within 1.2 octaves.
- contour lines, radar floor and low / high post are gone.
- webgl context loss (gpu reset) left the map white for good: glInit() again on restore.
- background: drawn once by a script, shipped as `renderer/aero.webp`.

### phone app + online tests (2026-12-24)
- capacitor 9. files are read in place through its `_capacitor_content_` (android) and `_capacitor_file_` (ios) addresses. the shelf sits in indexeddb.
- no sound model on phones (118 mb): 32 spectrum numbers instead (ear.js `soundOf32`). 10 nearest from other folders are the same sound: 42%, the model gets 59%, chance is about 15% (827 of flah's samples, 7 kinds). tempo is essentia's, not the beat model.
- shared now: `lib/listen.js` (essentia, was in worker.js), `lib/patch.js` (your edits, was in main.js).
