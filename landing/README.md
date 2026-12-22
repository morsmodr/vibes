# The vibes front page

One screen per app: a moving picture that fills the window, the app's name, one sentence and a link.
Plain HTML, CSS and small scripts. No build step, no dependencies.

## The rule: every app is its own place

Moving to an app should feel like arriving somewhere else, subtly and in every sense at once. Nothing is announced;
you notice that it feels different. Each app differs from its neighbours in all of these, and the list and the
buttons change with it. The page's own name, "vibes", never does: it belongs to all of them.

| | Watershed | Milky Way |
|---|---|---|
| Feeling | the last hour of sun on a valley: warm, alive, close | open space: cold, slow, far apart |
| Colour | cream words, gold marks, olive shade | blue-white words, ice-blue marks, night-blue shade |
| Type | Newsreader italic, National Park | Manrope, hairline thin, widely spaced |
| Motion | flows in from the left like water, quick to answer | comes into focus, coasts to rest, leans slowly after the pointer |
| Under a hand | the link's line fills with light like a channel, and drains after | a planet swings along a hairline, an orbit seen from the side, and coasts to a stop after |
| Mark in the list | a bar | a point of light |
| Sound | a bright morning: a brook, a light breeze, birds and far cowbells, the water rising with the film's floods | the planets: four chime once an orbit, four hold a low chord |

No pink, in either. What ties them together: the page's name, one layout, one vignette, and one musical root (D), so the sounds
cross without clashing.

## Add an app

1. Copy a `<section>` in `index.html` and change the `id`, the name, the sentence, the link and the words on the link.
   An app that is not online yet uses `<div class="about">` in place of the link.
2. Decide what the place feels like, then give it a voice: a block in `style.css` beside Watershed's and Milky Way's,
   with its typefaces, colours, motion and mark. The comment above them says what each setting does. An app's own
   typefaces go in `fonts/` with their licences. Give its link its own answer to a hand, too.
3. Give it a moving picture, one of:
   - **A recording.** No sound, ending where it began, and at most 17 MB a file. Files in `media/`, named after the app:
     - wide, 2560 × 1440: `name.av1.mp4` (AV1), `name.hevc.mp4` (HEVC, for Safari on Apple devices without AV1).
       Watershed's 36 seconds are 16.3 and 14.6 MB;
     - `name.mp4`, H.264 at 1600 × 900, for any browser that plays neither;
     - tall, 1080 × 1920 for AV1 and HEVC when available, then `name-tall.mp4` (H.264 at 720 × 1280);
     - stills of each video's first frame, shown until it plays: `name.avif` and `name.jpg` (wide),
       `name-tall.avif` and `name-tall.jpg` (tall), and the wide one again at 1920 and 1600 for screens that need
       no more: `name-1920.avif` and `name-1600.avif`. Remake those two whenever the still changes:
       `ffmpeg -i name.jpg -vf scale=1600:-2:flags=lanczos -c:v libaom-av1 -cpu-used 5 -crf 26 -still-picture 1 -pix_fmt yuv444p name-1600.avif`

     List the sources tall first, then AV1, HEVC and H.264, and the stills AVIF before JPEG, as in the Watershed section.
   - **A drawing.** `<canvas data-draw="media/name.js">`. The file exports one function that takes the canvas,
     draws a still frame, and returns `{ start, stop }`. See `media/milky-way.js`.
4. Give it a sound: `data-sound="media/name.sound.js"`. The file exports one function that takes the tools in
   `sound.js` (noise, loops, notes, an echo) and the section, and returns `{ output, start, stop }`. Keep it to a
   background, near -30 LUFS, and to notes that sit with D and A. Without one the app is silent.
5. Only the first section's picture has `fetchpriority="high"`. Every later one has `loading="lazy"`.
6. Add the app's address to `sitemap.xml`, and its name to the page's title and description.

The list of apps, the marks on a phone and the keyboard and wheel handling all come from the sections.

## See it

Any static server works, from this folder:

```bash
python3 -m http.server 8000
```

Open http://localhost:8000/. App links only work once the apps sit beside the page, as they do when published.

## Publishing

`.github/workflows/pages.yml` puts this folder at the site root and builds each static app into its own folder
(`watershed/` becomes `/watershed/`). It does nothing until the repository owner:

1. turns on GitHub Pages with **GitHub Actions** as the source (Settings, Pages), and
2. sets the repository variable `PAGES` to `on` (Settings, Secrets and variables, Actions, Variables).

After that every push to `main` publishes, unless the page has outgrown its size budget (`budget.sh`: 16 KB of
compressed code, 8 KB of sound code, 100 KB of fonts, 300 KB an AVIF still, 17 MB a film). Check with `sh budget.sh`. A Pages site is public even when the repository is private.

## What it holds to

- The app's picture is the page. What the app is sits in a small caption at the lower left, on one vignette:
  the picture darkens toward the corners that hold words, most at the caption, and nowhere has an edge.
- Each app speaks in its own voice, and the list and buttons take the voice of the app on screen. Watershed's typefaces
  are the game's. Every typeface is under the SIL Open Font License, texts in `fonts/`.
- One system of measures, whatever the typeface. All small text is one size. An app's name, sentence and link stand two
  lines of it apart, on the same baselines in every app, and the list's last line is level with the link. The ink of
  the logo and every line of the caption starts on the left margin; the pause bars and the list end on the right one.
- Sound is off until asked for, on every visit, and nothing of it is downloaded before then. It follows the scroll: an
  app grows quieter and duller as it leaves, as if the air were thinning, while the next comes through. It stops
  while another tab is in front. Pausing motion does not stop it: they are separate choices.
- An app arrives as a picture. Once it fills the window its words come in: the name in the app's own manner
  (Watershed's runs in from the left, Milky Way's comes into focus), then the sentence, then the link.
- Text passes contrast against a pure white picture: 3:1 for the large names and the marks, 4.5:1 for the rest.
- Only the app on screen plays. Pause stops everything and is remembered for the visit. With reduced motion
  or data saving set, no film plays or downloads until Play is pressed.
- Without JavaScript every picture, name, sentence and link is still there.
- Moving between apps, the next app rises over the one on screen behind a rough edge (`front.svg`, a ramp to the
  page colour broken up by noise and grain), while the one on screen sinks back at a quarter of the page's speed.
  It is driven by the scroll position, so it follows a wheel or trackpad exactly, both ways, and it only moves layers.
- On a touch screen a swipe moves a whole app at once, like a page, with none of that. The apps scroll inside a
  frame fixed to the screen, so the browser's bars stay put.
- A name in the list goes straight to its app, sliding the two screens past as one piece.
- The next app starts playing as soon as Chrome knows a scroll will land on it, and the apps either side start loading.

## Decided, and why

- **A caption, not a title.** The name was set at 56 to 140 pixels on a shade over the lower two thirds of the
  window, which hid Watershed's river and farms. It is now set at 30 to 44 pixels, scaled a little for each app's
  typeface, and the shade is sized from the caption.
  Two other places for the words were built and dropped: a band under the picture on the app's own colour, which
  covers nothing but costs 74 pixels of picture on a desktop and 22% on a phone, and a line along the top beside the
  page's name, which darkens the sky and fits on one line only from 1280 pixels wide.
- **The shade is one vignette, not a box under each block of words.** A box the size of the caption with a soft
  edge, and another under the list, read on a desktop as four squares in four corners. Each part is now a quarter
  ellipse centred on its corner of the screen, sized from the words there (the caption's is twice as wide and
  1.6 times as tall as the caption), deepest at the corner and eased out to nothing. A faint darkening of the
  whole edge joins the corners; its centre sits high, so the top between the corners stays clear for the sky.
  All 42 contrast readings pass, the tightest at 1.23 times what it needs; without the caption's part 22 fail,
  without the list's 8. A move between apps drew 2072 and 2183 frames a second against 2096 and 2507 for the page
  before, measured as below.
- **The top corners keep a wider, lighter fall than the caption's.** With the caption's fall they were two dark
  thumbs on a desktop, and on a phone they met across the top and left a bright notch in the middle.
- **The frame's shades are inside each app, not in the frame.** A shade fixed to the frame lies over an app's
  words wherever they come near, and dims them. The same on a phone: the marks lie on the caption's shade.
- **A phone's marks are in the ink, not the accent.** An accent can be as light as the half-shaded picture behind it, as
  Watershed's first one, a pink, was: 1.00:1.
- **The frame's colours change at once between apps, and the frame fades in over the change.** Fading the layer costs
  nothing. Fading the colours did: with a 500 ms fade, a move between apps drew 1435 to 1809
  frames a second, uncapped in headless Chrome at 2x scale, against 3128 to 4286 for the page before. Without it,
  4288 to 4321 against 4300 to 4307.
- **Nothing in an arriving name sets the text again.** Milky Way's name first closed up its letter spacing as it
  came into focus. In headless Chrome, uncapped, that held a single frame for 529 to 2603 ms in 5 of 12 runs,
  always among the first in a fresh browser. Without the spacing, the longest frame after landing in 10 runs was
  23 ms, against 20 ms in 4 runs of the page before.
- **An app has left once under 2% of it shows, not none.** An app lying just off the window still touches its edge,
  so it never counted as gone and its words did not come in again on the way back.
- **Contrast is measured on the page as drawn.** Two pictures of each screen on a white picture, with the words and
  without; where they differ is ink. Measuring only the ground behind the words missed a shade lying over them.

- **Sections written in HTML, not a list rendered by script.** The page works without JavaScript and the browser
  finds the first picture early.
- **No transition between this page and an app.** With `@view-transition { navigation: auto }` on this page,
  Watershed stopped drawing after the link was clicked (0 frames a second for 9 seconds, in headless Chrome, with
  or without the same rule on Watershed). Without the rule it ran at 60. Not tried in a visible browser.
- **Wide recordings at 2560 × 1440 in AV1.** At 1600 × 900, Chrome stretches the video 1.6 to 2.1 times on a
  1440p or Retina screen and it looks soft. Scored with VMAF against a near-lossless copy at 2560 (higher is
  sharper): H.264 at 1600, 2.5 MB, 75; H.264 at 2560, 5.9 MB, 86; HEVC at 2560, 5.0 MB, 90; AV1 at 2560,
  3.5 MB, 89. AV1 and HEVC at 2560 played with 0 dropped frames in headless Chrome at 2× scale.
- **The front is a moving picture, not a mask.** The first version cut the arriving app's top edge into
  billows with a CSS mask. With every effect on and off in turn, uncapped in headless Chrome at 2× scale, the mask
  version drew 210 to 338 frames a second against 740 to 1593 without effects, and missed frames at 60 Hz on a busy
  machine. The moving picture drew 662 to 2864 against 2240 to 3685, and 61 to 62 a second at 60 Hz either way.
- **The edge grows out of the join and flattens back onto it, rather than fading.** Fading it out as the join neared
  the top of the window uncovered a strip of the leaving app above the join, seen as a sharp line. It flattens over
  the last 4% of a move, the most that keeps that strip covered on a screen 1440 pixels tall.
- **No darkening of the leaving app.** A shade above the edge came in all at once at the start of a move.
- **An app's contents sink, not the app.** Chrome snaps to where an element is drawn, so moving the whole section
  made a scroll back up stop 120 to 160 pixels short.
- **The front's noise is filtered in sRGB.** In the default linear colour space the page's near-black came out
  lighter than the gradient below it, leaving a visible line.
- **Sounds are made in the browser, not recorded.** 7 KB of code, where two minutes of recording at 64 kbit/s is 1 MB, and
  Watershed's can follow its film: how much water, wind and rain there is comes from a table of the film's cuts
  (`FILM` in `media/watershed.sound.js`). Change it when the film changes. Recorded from the page in headless Chrome,
  the valley averages -33 LUFS (-37 in the dry desert, -29 at the flood's height) and space -32.
- **Watershed is nature, and cheerful.** Two versions were dropped. The first, a river with plucked notes and a steady
  hiss, was too much. The second, far dull water, low wind and one bird in a long echo, was grim. What made it so was
  the bottom: this one has 7 dB less below 250 Hz and 9 dB more above 2,500 Hz at the same loudness, wind that is
  leafy rather than moaning, a short echo, and birds that answer each other (a tit, a goldfinch, a thrush and a cuckoo
  in the mountains, a canyon wren in the desert).
- **The sums behind the sound are cut into pieces of 5 ms.** In one go, turning it on held the page for 65 to 80 ms three
  times over. What is left is the browser opening the speakers: about 155 ms, once in a fresh browser.
- **No two of Milky Way's outer planets drift alike.** With every pair of tones the same distance apart, the whole chord
  went silent together every seven seconds.
- **The list's shade is no app's own.** It lies over both apps on the way between them, and Watershed's olive showed as
  a stain on Milky Way's night. So, more faintly, did a neutral grey: it is a near-black blue, which neither app shows.
- **Boxes of type are cut to the baseline (`text-box`).** Typefaces sit differently in their boxes, so with equal
  margins the two names stood 10 pixels apart in height and the list 7 below the link. A browser without `text-box`
  (Firefox) shows slightly looser spacing. `--name-in` in each voice takes back the space before the name's first letter.
- **What answers a hand is drawn apart from the words.** An animation on the link itself replaced its arrival, so when the
  hand left, the link vanished and arrived again.
- **The front ends in the page's night, not the app's.** `front.svg` is `--night`; starting the fade below it in Milky Way's
  own near-black left a faint line across the window.
- **A film waits for the picture on screen.** On a slow connection they shared the line. With that, the smaller
  stills and the trimmed fonts, on an emulated slow 4G connection the picture arrives in 2.62 s instead of 4.07 on a
  Retina desktop, 2.08 instead of 4.06 on a plain one, and 1.64 instead of 2.29 on a phone, and the film starts 0.15 to 0.7 s sooner.
- **Watershed's two fonts are trimmed**, from 102 KB to 40: English letters and punctuation, Newsreader at the sizes the
  name is drawn at (34 to 52 pixels), National Park at weights 400 to 650. Widths match the full files to
  0.07 pixels. An accented letter, another size or another weight needs a new cut, made with fonttools from the
  full files in `watershed/src/hud/fonts/`: `pyftsubset` for the letters, then `fonttools varLib.instancer`.
- **`font-size-adjust` is a number, not `from-font`.** Set on `body`, `from-font` was worked out from whichever font had
  arrived, so Watershed's sentence grew from 378 to 417 pixels wide when Bricolage Grotesque came in.
- **The page's name stays the same in every app.** It took each app's typeface and colour for a while, which read as a
  logo that could not make up its mind. It is Bricolage Grotesque, cut to the five letters of "vibes" at one weight
  (1.2 KB, was 131): any other word needs a new cut, from the full file in `watershed/film/high-water/fonts/`.
- **No app uses the page's typeface.** Milky Way's words were Bricolage Grotesque too, thin and narrow. They are now
  Manrope at weights 200 to 500, trimmed to English like Watershed's (12.9 KB). Geist, Space Grotesk and Quicksand were
  tried in its place: too faint, too wide, too soft.
- **No front on touch screens.** On a phone the edge and the sinking got in the way of a plain swipe between apps.
- **On a touch screen the apps scroll inside `<main>`, not the page.** When the page scrolled, Chrome on an iPhone
  hid its bars during a swipe and every app grew from 713 to 758 pixels. Recorded frame by frame on the phone, the
  swipe crawled at a pixel a frame or less for half a second, short of the new end, then jumped 79 pixels in one
  frame. Inside a fixed `<main>` the window height never changed in 6 swipes and each one glided to its end.
  The cost: the bars no longer hide on a phone.
- **Milky Way's stars are drawn with WebGL.** Painted one by one on a 2D canvas, its 22,000 stars took 6 to 8 ms a
  frame in WebKit at phone size, and 95% of frames took up to 23 ms. Placed and shaded by the graphics chip, a frame
  takes under 1 ms and 95% of frames take 17 ms, the same as with the drawing paused. Each star is still a small
  square lit by how much of each pixel it covers, so the still frame matches the old one to within 3 of 255 levels
  in WebKit. Without WebGL the section shows its plain night colour.
- **The wheel.** One notch of a mouse wheel is shorter than half a screen, so the browser snaps it back.
  The script finishes the move instead.

## Watershed film

High Water III runs for 36 seconds. Keep the portrait sources ahead of landscape
in the video element and version the posters and videos together. The camera
and checked WebGPU export are documented in [the recording guide](../watershed/film/high-water/webgpu/README.md).
