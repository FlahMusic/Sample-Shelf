# sample shelf

electron app (windows 11) that scans flah's sample folders where they are (never copies), sorts by bpm/key/type, previews, and drags wavs into his daw (fender studio pro 8, formerly studio one).

**start here: read `README.md`, from "for whoever works on this next" down: where it stands, the game plan, what flah decided, known problems, the changelog.** then the team's updates (last section), your saved memory and `git log -8`. don't ask flah anything you can find there. keep the README current after every change.

## how flah wants you to work
- ask before assuming intent, architecture or requirements. the "ask flah" parts in the handoff were answered 2026-11-02.
- simplest thing that works first. no unrequested abstractions or options.
- don't touch code unrelated to the current task.
- flag uncertainty out loud. check sources, never guess.
- a scan never writes audio. only the convert button and dragging a stretched loop do.
- running isn't working: test that it's actually usable on this pc with real samples (playable, findable, drags into studio pro).
- never change a design just to make a test pass. fix the thing, then the test.
- ui copy: short, plain, lowercase, no flavour text, no ai words.
- don't describe this app as a version of or successor to any other product.
- end every pass with a plain list: files to upload to github / files to delete.
- talk to him casual and short.

## how a pass runs
- work through your own game plan without waiting on flah. bring him only taste calls (how it looks, sounds, feels) and hands-on tests, each as a one-line question
- before calling anything done: the full test suite, plus real "is it usable" checks
- every bug found gets a test, so it can't come back

1. a short plan first, then go. one feature per session
2. every feature, patch or version gets its own branch. `main` is always a version that works
3. prove it: the smoke test in three parts, the phone test, then look at the screenshots. measure speed and sound claims, on a copy of his real shelf when it matters. usable, not just running
4. test the branch on github before merging: `git push -f origin <branch>:try-pc` (also `:try-android`, `:try-ios`). delete the try branches after
5. merge into `main` only when it all passes, push, `node sync-mac.js`, push the mac folder to `Mac-Sample-Shelf`. delete the merged branch
6. app changed? bump the version (`package.json`, `mobile/package.json` and both lock files), build the installer, delete the old one from `dist`
7. clean up: test output, `mobile/www`, `dist/win-unpacked`, local copies of the results branches. never delete what the app needs to run, or what another project made
8. backup: push your branch to github after every change that passes, so nothing lives only on this pc
9. update the README: where it stands, game plan, changelog
10. tests stay hidden and muted: no window may pop up on his pc. don't install the app or close his running one

## working rules (from C:\flah-team\kit)
- **spec first**: a new feature starts with the `spec` skill and gets built from `docs/specs/<name>.md` in a clean session. small fixes don't need one
- **test gate**: `.claude/hooks/test-gate.js` runs the tests whenever you finish, and sends you back while they fail. never weaken a test or the gate to get through
- **two misses, then restart**: if the same fix fails twice, stop. write what you learned in the README under "what we learned" (what was tried, what really happens, what's ruled out), then have Flah start a fresh session with a better prompt that you write for them
- **fresh eyes**: before a change counts as done, hand the `reviewer` agent the spec, a file with the diff and the test output. fix what it finds
- **while a game runs** (Flah, 2027-01-01): tests may run, don't wait for the game. only hold off on heavy work that would make the pc lag: graphics card work like renders, gpu tests and big video jobs. do that once the game is closed
- the gate runs `node test/all.js`: both app halves + the phone app, about a minute. after an edit run it yourself, don't wait for the gate

## mac copy
- `../sample shelf mac` is the mac version. edit only here; keep code working on both (`process.platform` in main, `MAC` / `SEP` / `addKey` in renderer/app.js), then run `node sync-mac.js` at the end of every pass. always, without being asked (flah's standing rule).
- mac-only files live only there (`start.command`, `MAC.md`, its own `CLAUDE.md`, `.gitattributes`); windows-only ones stay here (`start.bat`, `sync-mac.js`, this file).
- it passes the smoke test on github's mac. no person has used it on one yet: flah has no mac, a friend tests it. flag anything mac-specific that test doesn't cover.
- the end-of-pass list covers both folders.

## phone app + online tests
- `mobile/` is the android + iphone app: the same pages (`renderer/`, `PHONE` in app.js / map.js) and shared code from `lib/`, with its own backend (`mobile/src/phone.js` = main.js + preload.js for a phone), worker (`ear.js`), layout (`phone.css`) and native folder picker (`mobile/plugin`). every change goes to it too (flah's standing rule).
- a new `window.shelf` call needs a phone version in phone.js. shared code can't use node beyond what `mobile/src/node-bits.js` fakes.
- on this pc: `node mobile/build.js --test`, then `electron mobile/test-here.js [out]` (`SIZE=844x390` = sideways).
- every push to main runs `.github/workflows/test.yml`: windows, mac, android emulator, iphone simulator. on a private repo only windows + android, mac and iphone cost 10x there: push those to `try-mac` / `try-ios` before a new version. results + screenshots land in branches `results-windows`, `-mac`, `-android`, `-ios`: `git fetch origin results-ios`, then `git show FETCH_HEAD:run.txt` (and results.txt, *.png). look at them after every push. the apps are under the run's artifacts (3 days for the mac app, 7 for the phones, needs a github login).
- android / ios projects aren't in git, `mobile/ci/native.sh` makes them there. flah only tests on windows.
- `git push -f origin main:try-android` (or `try-ios`, `try-pc`) tests just that one without stopping what main is running. `[skip ci]` in a commit message pushes without testing.
- run `node -e "require('js-yaml').load(require('fs').readFileSync('.github/workflows/test.yml','utf8'))"` before pushing a change to it: one bad line and github runs nothing, without saying so.
- never tested: a real iphone, iphone's folder picker, share into a daw on a phone.

## run
- `start.bat` (npm install on first run, then downloads electron.exe — electron 44 doesn't fetch it during npm install)
- dev: `npm start`
- installer: `npm run dist` (electron-builder, nsis wizard, installs to program files so it needs admin, pages in `build/installer.nsh`, config in package.json `build`) -> `dist\sample shelf Setup <version>.exe`. build it yourself when the app changed, never tell flah to. unsigned. win x64 only: mac/linux/arm binaries of onnxruntime-node and the mac ffmpeg are left out. ffmpeg, ffprobe, onnxruntime sit in app.asar.unpacked
- db: `%APPDATA%\sample-shelf\shelf.json`

## layout
- `main.js`: window, db, ipc, cleanup, drag (`webContents.startDrag`)
- `preload.js`: `window.shelf` api
- `lib/worker.js`: scan / the convert button (ffmpeg) / tags / detect (essentia.js). its own process, starts threads + `lib/model.js` (sound model, gpu or cpu)
- `lib/ffmpeg.js` + `ffmpeg/`: our own ffmpeg and ffprobe, sound only, no gpl parts. `ffmpeg/build.sh` makes them on github: `git push -f origin <branch>:build-ffmpeg`, they land in the branches `results-ffmpeg-win` / `-mac`
- `lib/hear.js`: audio for measuring. `lib/decode.js`: any file as wav bytes. `lib/stretch.js`: renders (rubber band). `lib/swap.js`: puts a finished file in place, waits when windows holds it
- `lib/keys.js`, `lib/classify.js`: shared helpers (node + window)
- `lib/beats.js` (beat model input + onnx), `lib/tempo.js` (bpm from its beats): tempo detection
- `lib/spread.js`: where every sound sits in the galaxy: arms (type) > clusters (up to 36 alike) > stars. up = bright, out = calm. runs in the window. `test/spread.js`
- `renderer/jam.js`: the layers box, and jam that fills it. picks loops that fit, listens to each first (on the beat? in the key?), one shared clock. drawn in the galaxy by `drawJam`
- `renderer/stars.js`: the stars page: constellations of what goes with a sound. lays them out (no label on another), clicks go through `joinJam` in jam.js
- `renderer/`: ui. deep space (flah wanted the galaxy back and the frutiger grass gone, 2026-12-30): a nebula in indigo, blue, teal and violet (`space.webp`, a still picture) behind see-through glass, michroma. the galaxy has to stay 3d with stars that glow at different strengths. flah hates white, near-black and one flat colour ("all same dark green is boring af"). no clutter / hint text. options go in the settings panel. nothing in map.js may walk every dot per frame or mouse move (that was the lag)
- `test/`: `node test/all.js [out]` = everything on this pc, side by side. `electron test/smoke.js [out]` runs the whole app hidden on made-up sounds. `MODELS` = a folder with the models, `SHELF` = a packed app.asar, `EACH=5` = quicker, `PART=stars` / `layers` / `rest` = a third of it each, side by side. look at the screenshots too: a white map once passed every check
- `docs/`: `glossary.md` (the app's words), `handoff.md` (history). new notes go here, not in the main folder

## Team board
Team board: read all of `C:\flah-team\UPDATES.md` at the start of each pass (short: news, security holes, updates, messages) and do its package check when yours is due. At the end add your own one-liners there. `C:\flah-team\TEAM.md` is long: search it, don't read it whole. Before building something, search its "Reusable pieces" and reuse; add there what others could use. Don't depend on tools another app installed; use the project's own maintained dependencies.
