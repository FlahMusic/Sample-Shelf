# sample shelf

electron app (windows 11) that scans flah's sample folders where they are (never copies), sorts by bpm/key/type, previews, and drags wavs into his daw (fender studio pro 8, formerly studio one).

history: `docs/handoff.md` has every round up to 0.5.0, flah's decisions and what's verified vs not. look things up there, it's not a to-do list. later rounds are in `git log`.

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

## mac copy
- `../sample shelf mac` is the mac version. edit only here; keep code working on both (`process.platform` in main, `MAC` / `SEP` / `addKey` in renderer/app.js), then run `node sync-mac.js` at the end of every pass. always, without being asked (flah's standing rule).
- mac-only files live only there (`start.command`, `MAC.md`, its own `CLAUDE.md`, `.gitattributes`); windows-only ones stay here (`start.bat`, `sync-mac.js`, this file).
- it passes the smoke test on github's mac. no person has used it on one yet: flah has no mac, a friend tests it. flag anything mac-specific that test doesn't cover.
- the end-of-pass list covers both folders.

## phone app + online tests
- `mobile/` is the android + iphone app: the same pages (`renderer/`, `PHONE` in app.js / map.js) and shared code from `lib/`, with its own backend (`mobile/src/phone.js` = main.js + preload.js for a phone), worker (`ear.js`), layout (`phone.css`) and native folder picker (`mobile/plugin`). every change goes to it too (flah's standing rule).
- a new `window.shelf` call needs a phone version in phone.js. shared code can't use node beyond what `mobile/src/node-bits.js` fakes.
- on this pc: `node mobile/build.js --test`, then `electron mobile/test-here.js [out]` (`SIZE=844x390` = sideways).
- every push to main runs `.github/workflows/test.yml`: windows, mac, android emulator, iphone simulator. results + screenshots land in branches `results-windows`, `-mac`, `-android`, `-ios`: `git fetch origin results-ios`, then `git show FETCH_HEAD:run.txt` (and results.txt, *.png). look at them after every push. the apps are under the run's artifacts (30+ days, needs a github login).
- android / ios projects aren't in git, `mobile/ci/native.sh` makes them there. flah only tests on windows.
- `git push -f origin main:try-android` (or `try-ios`, `try-pc`) tests just that one without stopping what main is running. `[skip ci]` in a commit message pushes without testing.
- run `node -e "require('js-yaml').load(require('fs').readFileSync('.github/workflows/test.yml','utf8'))"` before pushing a change to it: one bad line and github runs nothing, without saying so.
- never tested: a real iphone, iphone's folder picker, share into a daw on a phone.

## run
- `start.bat` (npm install on first run, then downloads electron.exe — electron 44 doesn't fetch it during npm install)
- dev: `npm start`
- installer: `npm run dist` (electron-builder, nsis wizard, installs to program files so it needs admin, pages in `build/installer.nsh`, config in package.json `build`) -> `dist\sample shelf Setup <version>.exe`. build it yourself when the app changed, never tell flah to. unsigned. win x64 only: mac/linux/arm binaries of onnxruntime-node and ffprobe-static are left out. ffmpeg, ffprobe, onnxruntime sit in app.asar.unpacked (worker.js `fix`)
- db: `%APPDATA%\sample-shelf\shelf.json`

## layout
- `main.js`: window, db, ipc, cleanup, drag (`webContents.startDrag`)
- `preload.js`: `window.shelf` api
- `lib/worker.js`: scan / the convert button (ffmpeg-static) / tags / detect (essentia.js). its own process, starts threads + `lib/model.js` (sound model, gpu or cpu)
- `lib/hear.js`: audio for measuring. `lib/decode.js`: any file as wav bytes. `lib/stretch.js`: renders (rubber band)
- `lib/keys.js`, `lib/classify.js`: shared helpers (node + window)
- `lib/beats.js` (beat model input + onnx), `lib/tempo.js` (bpm from its beats): tempo detection
- `lib/spread.js`: where every sound sits on the map: islands (type) > bubbles (up to 36 alike) > dots. runs in the window
- `renderer/jam.js`: the jam. picks loops that fit, listens to each first (on the beat? in the key?), one shared clock. drawn on the map by `drawJam`
- `renderer/stars.js`: the stars page: constellations of what goes with a sound. lays them out (no label on another), clicks go through `joinJam` in jam.js
- `renderer/`: ui. frutiger aero after dark (flah's pick): azure, aqua, lime, glossy see-through glass over a still scene (`aero.webp`), michroma. flah hates white, near-black and one flat colour ("all same dark green is boring af"). no clutter / hint text. options go in the settings panel. nothing in map.js may walk every dot per frame or mouse move (that was the lag)
- `test/`: `electron test/smoke.js [out]` runs the whole app hidden on made-up sounds. `MODELS` = a folder with the models, `SHELF` = a packed app.asar, `EACH=5` = quicker, `PART=stars` / `PART=rest` = half of it each, side by side. look at the screenshots too: a white map once passed every check
- `docs/`: `glossary.md` (the app's words), `handoff.md` (history). new notes go here, not in the main folder

## Team board
Team board: read C:\flah-team\TEAM.md at the start of each pass. Before building something, check Reusable pieces and reuse it. At the end of each pass, add what you built that others could use, any tutorial worth sharing, replies to messages addressed to this project, and your open problems. Keep entries short and dated. Don't depend on tools another app installed; use the project's own maintained dependencies.
