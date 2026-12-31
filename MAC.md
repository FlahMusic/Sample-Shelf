# sample shelf on a mac

Same app as the windows one. It passes its automatic test on a real mac, but nobody has used it on one yet.

## first time

1. Install Node.js (the LTS one) from https://nodejs.org
2. Open Terminal, then type `cd ` (with a space) and drag this folder onto the Terminal window. Press return.
3. Type `bash start.command` and press return.

The first start installs packages and downloads Electron (a few minutes, needs internet). After that it starts in a few seconds.

## what to try

- first start asks where your samples are: add a folder (or drop one on the window) → **scan**. does the map fill with stars while it scans?
- click rows: do they play? drag one into Logic / Ableton / Finder. does it land?
- drag the **bpm lock** number, pick a **key lock**, drag **transpose**, then drag a loop out: is it in the new tempo and key?
- **galaxy** view: do the stars show? click a cluster, then a star: does it fly in and play? drag turns it, two-finger drag moves it, scroll zooms
- drag a loop to the bottom left: does the layers box show up and take it?
- cmd-click picks more than one (where windows uses ctrl)
- **convert** (top right) → drop a folder in, press convert: do .aif files land in the folder shown (`~/Music/converted`), and do they play and drag into Logic? mp3s and flacs on the shelf should play and drag as they are
- is the teal line up top filling during a scan?
- map: click a star, then **solo**: do the others fade out and a star chart form round it?
- a minute after start the teal line should say **measuring tempo · x / y** (it downloads a 10 mb beat model first). does it finish? do loops get a bpm
- map: click a star (shift-click more): do the matches light up? scroll should glide, a quick two-finger turn should keep spinning a bit

## if something goes wrong

Send flah:
- a screenshot
- what Terminal printed
- the mac model, and Apple chip (M1/M2/M3/M4) or Intel

## where things go

- the app's data: `~/Library/Application Support/sample-shelf/shelf.json`
- files made with the convert button: the folder shown there
