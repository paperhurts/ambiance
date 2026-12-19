# Across the Lake: plan

## Context

A new scene for Ambiance, `grounds` ("Across the Lake", kicker "The grounds"): the castle seen at
night from the far shore of its lake. It is the view from the tower rooms turned round. It is for
winding down: slow, quiet, nothing sudden, and it has an arc (dusk to deep night over 45 minutes,
windows going out one by one). The brief asks for it in 3D and HD, built the way the waterfall is
(survey the place once, then a light picture each frame), with every sound a real recording.

This is the plan as agreed, kept as a checklist. The work is on the branch `across-the-lake`
(every push to `main` deploys, so it goes in by pull request). A review is added at the end.

## What I found that shapes the plan

- `world.js` + `waterfall3d.js` already do the survey design: four RGBA8 textures written at once
  (WebGL 2), a strip at a time with fences, the painting shown as a cover while the shader builds.
- The pacer (`class Pacer`) lives inside `storm3d.js` and isn't exported.
- The sound engine's `ramp` driver (0 to 1, then holds) is exactly the "night going on" driver.
  Shots emit a `shot` event with their time, which is how owls can cross the moon when they call.
- Beds can only be placed with a left-right `pan` today; `space` works for shots only.
- A 3D scene is registered in `createPainting` in `visuals.js`, and needs a painting in `PAINTINGS`
  to fall back to.
- "Save all" and the service worker's audio cache both read the manifest and the scene list, so
  new sounds are covered without extra work. Only the new JS file must be added to the shell list.
- `ffmpeg` and `numpy` are on this PC, so `tools/build_audio.py` runs here.
- The repo has no `package.json`, so `tools/check.mjs` only finds Playwright where it is installed
  in a folder above the repo (or at the path a cloud session has it). One line in it builds a file
  path in a way that only works on Linux.

## Decisions

- **Checks:** `tools/check.mjs` runs on the development machine: Playwright is installed in the
  folder above the repo (Node looks in parent folders), and the path line is fixed for Windows.
- **Sound and view:** the sound stays on the shore whichever vantage is showing.
- **Sleep timer:** with a timer shorter than what's left of the night, the night hurries so the
  last lights go out just before the sound fades. Otherwise it takes 45 minutes.

## Files

| File | Change |
|---|---|
| `site/js/grounds3d.js` | **new**: `Grounds3D extends World`, the survey shader, the per-frame shader, vantages, the dissolve |
| `site/js/world.js` | `Pacer` moves here from `storm3d.js` (unchanged); the frame cap reads `?fps=`; `TAU` etc. reused |
| `site/js/storm3d.js` | imports `Pacer` from `world.js`. Nothing else. |
| `site/js/waterfall3d.js` | **not touched** |
| `site/js/visuals.js` | **new** `class Grounds extends Painting` (the fallback and the cover); registered in `PAINTINGS` and in `createPainting` |
| `site/js/scenes.js` | the `grounds` scene (after `study`, before `afloat`); its new sounds added to Blank Canvas |
| `site/js/engine.js` | three small additions, listed under "Sound" |
| `site/js/app.js` | a "View" row of chips in the Mix sheet for scenes with `views`; wallpaper mode |
| `site/js/art.js` | the scene's card (`thumbs.grounds`), icons `reeds` and `fox` |
| `site/css/app.css` | wallpaper mode (no interface, no cursor) |
| `site/sw.js` | `js/grounds3d.js` in `SHELL_FILES` |
| `tools/sources/grounds.json` | **new**: the new recordings, with listen-check notes |
| `tools/check.mjs` | the Windows path fix; a `stills` mode that holds the scene at dusk, deep night, rain and each vantage and saves a picture of each |
| `README.md` | the scene's row, the file list, a paragraph under "The scenes in three dimensions", the credits note |
| `tasks/todo.md` | **new**: this plan as a checklist, with a review at the end |

## The place

One world in metres, shared by every vantage. You stand at the origin on the near shore looking
down the lake (+z); +x is to your right.

- **The castle** on a crag about 55 m high at the far shore, 480 m off, dropping sheer into the
  water. About 14 towers of different heights and girths with steep conical slate roofs, curtain
  walls with battlements between them, a great hall with a row of tall pointed windows facing the
  lake, a square clock tower with a spire, a many-arched viaduct running off to the left across an
  inlet, and a boathouse at the foot of the cliff with a zigzag of steps cut up the rock. All
  signed-distance shapes, laid out in tables at the top of the file as the waterfall's trees are.
- **Windows**: placed on a grid round each tower and along the hall; a random number decides
  whether a cell has one. Each window keeps its own number from 1 to 255, which sets both its
  flicker and when it goes out: hall windows get low numbers (out first), tower rooms the middle,
  one high room gets 255 (never out). The hut's window and the boathouse lantern are windows too.
- **The far side**: the forest on the right flank (a field of pine-shaped cones, so it holds up
  from near and far), the hut at its edge with one window and a chimney, lawns, hills, and faint
  mountains as layered ridgelines.
- **The near shore**: pebbles, reed clumps, a plank jetty on posts and a rowing boat on a rope.
- **The lake** is the plane y = 0. Nothing about its surface is surveyed: it's all per-frame.

## The survey (once per vantage and screen size)

Four RGBA8 textures, as the waterfall has. For every pixel:

- its own colour, which way it faces, and how open it is to the sky (so the per-frame pass can
  light it from a moon that moves and a twilight that fades)
- how far off it is (16 bits)
- whether it's sky, land or water. A water pixel keeps all of the above for **what the water
  mirrors there** (a second ray, sent up off the lake), and how far it is from the waterline.
- which window it belongs to (the window's number), and how much of the pixel is glass
- how much it moves: reeds, the boat and its rope (the trick the waterfall's leaves use)
- how much of the pixel a solid edge covers against the sky, so the silhouette isn't jagged.
  Rays through the castle's and the near shore's bounding boxes are sent four to a pixel.

Sky rays, far ridgelines and open water are worked out without marching, so the slow part is only
the castle and the foreground. Strips, fences and the uniform-bound loops are done as in the
waterfall (those are what took its shader build from thirty seconds to three).

## The picture (thirty times a second)

Everything that changes lives here, as uniforms and a little noise:

- **Light**: twilight (fading) and moonlight (moving) on the surveyed colour and facing.
- **Windows**: lit, flickering very slightly, or out, from the window's number and the night.
- **Haloes**: a quarter-size picture of the lights alone is drawn each frame and blurred by the
  chip's own mip-maps, then laid back over. Wider in rain.
- **The sky**: gradient, stars that twinkle, a faint Milky Way, the moon with thin cloud crossing
  it, a shooting star now and then.
- **The lake**: slow swell and small ripples bend where each water pixel looks into the mirrored
  survey, which smears every lit window down the water and makes it wobble; the moon's glitter
  path toward you; mist lying low, thicker at the shores; a thin lapping line on the pebbles; and
  every few minutes a long slow V far out.
- **Moving things**: owls crossing near the moon when the owl layer calls; bats round the towers
  early on; once in a long while a tiny flyer over the towers; the hut's thread of smoke; the boat
  riding the swell; the reeds stirring with the wind and reeds sliders.
- **Rain** (the Rain slider): rings on the near water, the far water roughened, thicker cloud,
  a dimmer moon, streaks close to you, wider haloes, the far shore sinking into murk.
- A very slow, tiny sway of the whole view, done by shifting where the survey is read.

## The night going on

`drivers: { night: { ramp: 2700, sleep: true } }`. The picture reads the same number the sound does.

| Night | 0 (dusk) | 0.3 | 0.6 | 1 (deep night, held) |
|---|---|---|---|---|
| Sky | blue hour, first stars | afterglow gone | Milky Way showing | full stars |
| Moon | just over the far hills, warm | climbing | | high, white, short broad glitter |
| Windows | nearly all lit | great hall dark | a scatter of tower rooms | one, high up |
| Bats | out | gone | | |
| Voices | faint | fading | gone | |
| Owls | few | | | most |

## Vantages

1. **The shore**, by the jetty (default). 2. **By the hut**, up the hillside at the forest's edge,
the castle nearer and side-on with the lake below. 3. **The viaduct**, looking down the length of
the lake past the castle (built last; dropped if the shader gets too heavy, and noted).

- Each has its own survey. Never more than two are held at once (about 21 MB each on a phone).
- On its own the view changes every 10 to 15 minutes of the scene's clock: the next survey starts
  about 90 seconds before, in the background while the picture keeps moving, then a 10-second
  dissolve (the same shader drawn twice and blended; twice the work only while it lasts).
- The Mix sheet gets a row of chips: Wander (default), The shore, By the hut, The viaduct. A pick
  surveys at once, dissolves when ready, and is remembered (`view:grounds`).
- The painting has one view; the chips are hidden when the painting is what's showing.

## Size and pace

- Survey at the screen's full size as `World.resize` gives it (pixel ratio up to 2), capped at
  1.3 MP on phones as the waterfall is, and 4.2 MP on desktop so a 2560 x 1440 screen is surveyed whole.
- The per-frame pass draws at a size the `Pacer` steers (stored as `grounds3d:px`), reading the
  full-size survey. Changing it needs no new survey. Desktop sits at full size.
- If it can't keep up at the smallest size, or WebGL 2 is missing, or the context is lost and not
  handed back: the painting.

## The painting (`?gl=off`, lost contexts, and the cover while the survey builds)

`class Grounds extends Painting`, the shore view only, built with the helpers the tower rooms use
(`layer`, `vgrad`, `hills`, `treeline`): sky, twinkling stars, moon and glitter, the castle as a
silhouette from the same tower table, windows that follow the night, the reflection, mist, forest
and hut, shore, jetty, boat, owls on their calls, rain when it's up.

## Sound

`gain` and levels get set from renders. az 0 is ahead, + is right.

| id | Label | Type | Recordings | Starts at | Where |
|---|---|---|---|---|---|
| `shore` | Water on the stones | bed | **new** `grounds/shore`; `pond/water` until it's in | 0.6 | all round |
| `wind` | Wind over the moor | bed | `snow/wind`, `mansion/wind` | 0.25 | all round, wandering |
| `reeds` | Reeds stirring | bed | **new** `grounds/reeds` | 0.2 | left, low, 4 m |
| `jetty` | The jetty and the boat | shots | **new** `grounds/jetty`, `grounds/boat` | 0.3 | right, low, 2 to 6 m |
| `owls` | Owls in the grounds | shots | `castle/tawny-owl` | 0.4 | ahead, 80 to 220 m, more as night goes on |
| `diver` | A diver on the loch | shots | **new** `grounds/diver` | 0.15, rare | left, 300 to 600 m |
| `toll` | The clock tower | shots | `castle/toll` | 0.3 | ahead, 300 to 600 m |
| `voices` | Voices from the castle | bed | `castle/feast-1` only | 0.25 | ahead, far, muffled hard, gone by night 0.65 |
| `music` | Music from an open window | shots | the calm pieces in `castle/*-music` (not the Toccata or the Mountain King) | 0 | ahead, far, muffled |
| `hut` | The hut's fire | bed | `mansion/fire` | 0.1 | far right, muffled |
| `rain` | Rain on the lake | bed | **new** `grounds/rain`; else `storm/rain` muffled | 0 | all round |
| `fox` | A fox in the forest | shots | **new** `grounds/fox` | 0 | right flank, 200 to 400 m |

Engine additions (`engine.js`), each a few lines:

1. A bed may have `space` (a fixed panner, binaural in headphones mode); `setHeadphones` updates
   live ones. Used by reeds, voices and the hut's fire.
2. A `ramp` driver with `sleep: true` hurries to finish before a sleep timer that ends sooner.
3. Nothing else unless the bell sounds flat across the water in the render; then a single late,
   duller echo for shots (`echo`), and I'll say so.

## New recordings

Order of preference as the brief gives it. Each candidate gets a listen-check (loudness, what's in it, what sticks out) in
`tools/sources/grounds.json` before `python tools/build_audio.py grounds`.

Nothing below has been listened to yet: licences and details are from each recording's own page.

**Already in the app and reused here (no new sources):** the tawny owls (all five CC BY-NC-SA,
**NC**), one of the four bell strokes (`castle/toll-2`, CC BY-NC 3.0, **NC**), and some of the
music (CC BY-NC-SA, **NC**). `castle/feast-1` is public domain.

**The diver** (xeno-canto calls it Black-throated Loon). Of 157 recordings there, one is not NC.
Wikimedia Commons has none.

| Pick order | Recording | Licence | Notes |
|---|---|---|---|
| 1 | XC803905, Grégoire Chauvot, Sweden, midnight, 2:02 | CC0 | rated C, so it depends on the listen |
| 2 | XC1167859, Stanislas Wroza, 2:39, the only one labelled "wail" | CC BY-NC-SA 4.0, **NC** | rated B, omni mic, no background listed |
| 3 | XC67284, Patrik Åberg, Sweden, dusk, 1:09 | CC BY-NC-SA 3.0, **NC** | rated A; a song thrush behind |
| 4 | XC1167822, Stanislas Wroza, 1:19 | CC BY-NC-SA 4.0, **NC** | rated A, omni mic |

If the CC0 one is good enough once it's far off and quiet, the diver adds no NC source. If not,
it adds one or two **NC** recordings. Several of the best-rated are no-derivatives and so unusable.

**The fox.** All four first choices are free of NC:

| Pick order | Recording | Licence | Notes |
|---|---|---|---|
| 1 | aporee 66735/77176, Peter Cusack, Suffolk, 3 a.m.: "distant fox barks in the small hours" | Public Domain Mark | some distant traffic and a tone noted in the file name |
| 2 | aporee 43800/67802, david m, N. Yorkshire: "very distant dog fox ... tawny owl" | CC BY 3.0 | 6 minutes to pick from |
| 3 | Wikimedia Commons, British Library W1CDR0001529 BD12, 1977: "Red Fox barks" | CC BY-SA 4.0 | 43 s |
| 4 | XC1180078, Christian Kahle | CC0 | may be screams, not barks: only if it isn't |

**The shore, reeds, jetty, boat and rain.** All from the radio aporee archive on archive.org, in
pick order. Only one candidate is NC, and it's a third choice.

| Layer | Recording | Licence | Notes |
|---|---|---|---|
| Shore | 67438/78046, alas23/sala, Lake Garda: "lake waves playing on the stones", 194 s WAV | Public Domain Mark | daytime, on a promenade |
| Shore | 68336/79125, alas23/sala, Lake Duriai, Lithuania: mics "amongst stones", 225 s WAV | Public Domain Mark | file name says windy |
| Shore | 65087/75179, georgescastagne, Lac du Bourget: wavelets on a pebble spit, 312 s WAV | CC BY 3.0 | distant boats |
| Reeds | 65191/75288, maciej janasik, Poland: common reeds humming in the wind, 265 s | Public Domain Mark | nothing noted against it |
| Reeds | 62750/72188, alas23/sala, Lithuania: "amongst the reeds", 221 s WAV | Public Domain Mark | distant drones |
| Reeds | 74026/86593, Peter Cusack, Suffolk: reeds hissing in a gusty wind, 427 s | Public Domain Mark | a gate creaks somewhere in it |
| Jetty | 61584/70831, nomosrec, Mallorca: creaks of a wooden floating dock, 74 s WAV | Public Domain Mark | short |
| Jetty | 67768/78447, a pontoon creaking, Boulogne, 315 s WAV | Public Domain Mark | a seaport |
| Boat | 40403/46142, abyssence: "Midnight at the canoe pontoon", wooden craft knocking on each other and the wharf, on a lake, 23 min | Public Domain Mark | a scops owl far off; canoes, not a rowing boat |
| Boat | 50499/57593, Kay Westhues: boats knocking against a pier, 74 s | Public Domain Mark | a marina; may not be wooden boats |
| Rain | 49057/55889, Sneberbechev, Estonia: "soft rain drops over lake", 151 s WAV | Public Domain Mark | very faint rain, hand-held |
| Rain | 48359/55010, Rastislav Gulasa: light rain on the Morava river, 140 s | CC BY 3.0 | a river, so current may be in it |
| Rain | 53380/60991, Tomasz Pizio: light rain at a pond, from a bridge, 668 s WAV | CC BY-NC-SA 3.0, **NC** | the best on paper; used only if the two above fail |

- No free recording of a lake shore **at night** turned up; these are daytime. If none listens
  clean, `pond/water` stays.
- Rain on open water was the hard one. If none of the three is steady enough, the layer uses
  `storm/rain` muffled, which is already in the app.
- Freesound has CC0 recordings that fit well on paper (a lake shore at 3 a.m., a small wooden
  pier, rain on a lake), but it isn't on the brief's list and needs a login to download. I'd only
  use it if you say so.
- pdsounds.org, which the brief lists as a source, is now a parked domain.

**So the NC count for new recordings is: none certain, the diver likely (one or two), rain on the
lake possible (one).** I'll list exactly what was picked, with licences, at the check-in.

## Wallpaper mode (last, separable)

It fits cleanly: `?wallpaper=grounds` opens that scene's picture with a `wallpaper` class on the
body (no interface, no cursor), starts no sound until a click, skips the idle and dim timers, and
`&fps=15` lowers the frame cap in `World.start`. If any part turns out not to be clean it's left
out and noted in the review.

## Steps

**0. Set up**
- [x] Branch `across-the-lake`; `tasks/todo.md` from this plan
- [x] Playwright reachable from the repo; path fix in `check.mjs`; `check.mjs ui` passes on `main` as it stands

**1. Sound**
- [x] Download and listen-check the candidates; write `tools/sources/grounds.json`; build
- [x] The three engine additions
- [x] The `grounds` scene in `scenes.js`; its sounds in Blank Canvas
- [x] `check.mjs render grounds 120` at dusk and with `@night=1`; look for spikes; set levels

**2. The painting and the wiring**
- [x] `class Grounds` in `visuals.js`; the card and icons in `art.js`
- [x] The scene opens, plays and saves offline as a painting

**3. The place in 3D: the shore**
- [x] `Pacer` to `world.js`
- [x] Survey shader: castle, crag, far side, near shore, windows, mirrored ray, edges
- [x] Per-frame shader: light, windows, sky, lake, mist, grade
- [x] The night driver through all of it
- [x] **Check in with you before going further: stills at dusk and deep night, and the recordings picked with their licences**

**4. What moves, and rain**
- [x] Owls on their calls, bats, the flyer, shooting stars, the wake, smoke, boat, reeds
- [x] Rain

**5. Vantages**
- [x] By the hut; the viaduct
- [x] Background survey, the dissolve, the Mix sheet's View chips
- [x] The pacer; giving up to the painting

**6. Wallpaper mode**

**7. Finish**
- [x] `sw.js`, README
- [x] Everything under "Checking it" below
- [x] Review section in `tasks/todo.md`
- [x] Commit, push the branch, open the pull request (no personal details, no session links). Merging is yours.

## Checking it

- `node tools/check.mjs ui shots/`: no console errors; the new scene's phone-size picture looks right.
- `node tools/check.mjs render grounds 120 out.wav`, then a short script over the WAV for
  half-second loudness: nothing more than a few dB over the bed. Again with `@night=1`, with
  `rain=0.6`, and with `diver`, `fox` and `music` turned up.
- `node tools/check.mjs stills grounds shots/`: dusk, deep night, rain up, each vantage, in
  `?gl=soft`; and the painting with `?gl=off`. I look at every one.
- In the Browser pane (launch config `ambiance`, port 5160) on the real graphics chip: full size on
  desktop, the dissolve, a resize, the View chips, `?wallpaper=grounds&fps=15`.
- `node tools/check.mjs offline grounds`: plays again with the network cut. "Save all" count includes the new files.
- Storm at Sea and Forest Waterfall opened once each, since `Pacer` moved.
- **Yours to do:** 30 frames a second on the phone at the shore vantage (launch config
  `ambiance-lan`). I'll add the pacer's size and frame time to `window.ambiance.painting` so it can
  be read off, but I can't measure a real phone from here.

## Risks

- The survey shader's first build could be slow on Windows. The waterfall's fixes apply, and the
  painting covers the wait.
- A castle is all hard edges, which show jaggies in a way leaves don't. Hence four rays a pixel
  there; if that makes the phone's survey too slow, two.
- A good recording may not exist for every new layer. Each has a stand-in already in the app
  (`pond/water`, `sea/creak`, `storm/rain`); the diver and fox are off or low by default anyway.

## Review

### What was built

- `site/js/grounds3d.js`: the place (castle, crag, viaduct, boathouse, hut, forest, jetty, boat, reeds), surveyed once
  per vantage into four textures, and a per-frame pass that lights it and puts back everything that moves.
- The night: one `night` driver (45 minutes, or sooner with a shorter sleep timer) read by both the sound and the
  picture. Windows go out by number, the moon climbs, twilight drains off the stone, the stars and the Milky Way come out.
- Three vantages (the shore, the knoll above the hut, the viaduct), each surveyed behind the picture that's showing and
  dissolved to; "Look from" chips in the Mix sheet; the choice is remembered.
- A painted fallback of the shore view in `visuals.js`, which also covers the first survey.
- Twelve sound layers; thirty new recordings in `tools/sources/grounds.json`.
- Wallpaper mode: `?wallpaper=grounds` (works for any scene), with `&fps=15`.

### Where it differs from the plan

- **The jetty runs straight out on the right and the boat swings on its rope beyond its end.** As first laid out it
  crossed the middle of the water and hid the castle's reflection, which is the heart of the picture.
- **The "by the hut" vantage is on the knoll's bare shoulder above the hut**, looking across the bay. Two lower spots
  were tried first; from them the crag hid most of the castle. The moon is not in frame from there.
- **The forest stands back from the knoll's lake side**, to leave that view open.
- **Rain on the lake uses a non-commercial recording** (Tomasz Pizio, radio aporee, CC BY-NC-SA 3.0). The two freely
  licensed candidates were unusable (one near-silent, one with birdsong throughout). Delete the two `grounds/rain`
  entries and rebuild to fall back to `storm/rain`, muffled.
- **The diver needed no NC recording**: the one CC0 recording on xeno-canto (XC803905) was clean enough. Its credit
  was checked against its own page.
- **No echo was added for the bell.** Distance, air and the scene's reverb place it; the engine got only the two
  additions planned (a bed with a place; a ramp that hurries for a sleep timer).
- **Edges at the lake.** A pale outline showed where the jetty, boat and rope met the water: the picture pass was
  blending survey pixels across the line between lake and not-lake. It now reads distance and kind whole from the
  nearest pixel, and everything else too on that line.
- **Tools.** `tools/check.mjs` needed two path fixes for Windows, not one, and gained the `stills` mode and the event
  times in `render`. `tools/build_audio.py` had a bug on Windows that removed every existing sound file from the working
  copy when it ran (it compared paths with different slashes); they were restored from git and the comparison fixed.
  It also reads and writes UTF-8 now, and can take one channel of a recording (`only_channel`).

### What was checked, and what it showed

- `node tools/check.mjs ui`: every scene opens and plays, no console errors.
- `node tools/check.mjs offline grounds`: plays again with the network cut.
- Renders of the mix (dusk, deep night, rain up, and seven and fifteen minutes with the bell, diver and music in):
  median about -30 dBFS; the loudest half-second 4.6 to 5.6 dB over the median, and never at a one-off sound: it is the
  lake's own wash. The shore bed is compressed a little (`tame: 3`) to get there; before that it swung 11 dB.
- Stills at phone and wide shapes: dusk, evening, deep night, rain, everything that comes and goes at once, and both
  other vantages at dusk and at night; on the graphics chip, on the software renderer (`?gl=soft`), and the painting
  (`?gl=off`).
- In a test browser on the real graphics chip: a resize surveys again; picking a view dissolves to it and is
  remembered; Wander moves on by itself; wallpaper mode has no interface or pointer, is silent until clicked, and
  honours `fps=15`.
- The survey takes about 3 seconds on a desktop graphics chip at either shape. The shader builds in under 5 seconds.

### Not checked, and known limits

- **Frame rate and survey time on a phone.** Not measurable from here. `window.ambiance.painting.pacer` has the
  picture's size and `took` the survey's time in milliseconds.
- **Nothing was listened to.** Every recording was judged from spectrograms and measurements, and levels were set from
  renders.
- The painting has the shore view only, and its windows are its own (they follow the same rule but aren't the same ones).
- Close up, the pines are plain cones in tiers. From the shore they read as forest.
- The wake is faint by design, and easy to miss.
