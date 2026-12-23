# sample shelf on a mac

Same app as the windows one. Nobody has tried it on a mac yet, so this first run is a test.

## first time

1. Install Node.js (the LTS one) from https://nodejs.org
2. Open Terminal, then type `cd ` (with a space) and drag this folder onto the Terminal window. Press return.
3. Type `bash start.command` and press return.

The first start installs packages and downloads Electron (a few minutes, needs internet). After that it starts in a few seconds.

## what to try

- first start asks where your samples are: add a folder (or drop one on the window) → **scan**. does the map fill with stars while it scans?
- click rows: do they play? drag one into Logic / Ableton / Finder. does it land?
- drag the **bpm lock** number, pick a **key lock**, drag **transpose**, then drag a loop out: is it in the new tempo and key?
- **map** view: do the dots show? two-finger drag (or option + drag) turns it, scroll zooms
- cmd-click picks more than one (where windows uses ctrl)
- **settings** (the cog) → tick **make aiff copies**, then scan: do .aif files land in the folder shown (`~/Music/Sample Shelf`), and do they play and drag into Logic? untick it: do mp3s and flacs still play and drag as they are?
- is the orange bar at the bottom filling during a scan?
- map: click a star, then **solo**: do the others fade out and a star chart form round it?
- a minute after start the orange bar should say **measuring tempo · x / y** (it downloads a 10 mb beat model first). does it finish? do loops get a bpm
- map: click a star (shift-click more): do the matches light up and thin contour lines spread on the floor under them? scroll should glide, a quick two-finger turn should keep spinning a bit

## if something goes wrong

Send flah:
- a screenshot
- what Terminal printed
- the mac model, and Apple chip (M1/M2/M3/M4) or Intel

## where things go

- the app's data: `~/Library/Application Support/sample-shelf/shelf.json`
- copies of non-wav files (only if you tick that box): the folder shown under it
