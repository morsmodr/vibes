# The vibes front page

One screen per app: a moving picture that fills the window, the app's name, one sentence and a link.
Plain HTML, CSS and one small script. No build step, no dependencies.

## Add an app

1. Copy a `<section>` in `index.html` and change the `id`, the name, the sentence, the link and the words on the link.
   An app that is not online yet uses `<div class="about">` in place of the link.
2. Set `--accent` to one colour from the app.
3. Give it a moving picture, one of:
   - **A recording.** About 15 seconds, no sound, ending where it began. Files in `media/`, named after the app:
     - wide, 2560 × 1440: `name.av1.mp4` (AV1, near 3.5 MB), `name.hevc.mp4` (HEVC, for Safari on Apple devices
       without AV1, near 5 MB);
     - `name.mp4`, H.264 at 1600 × 900, for any browser that plays neither;
     - tall, 720 × 1280: `name-tall.mp4` (H.264, near 1.5 MB);
     - stills of each video's first frame, shown until it plays: `name.avif` and `name.jpg` (wide),
       `name-tall.avif` and `name-tall.jpg` (tall). AVIF 4:4:4 at crf 30 is near 90 KB wide.

     List the sources tall first, then AV1, HEVC and H.264, and the stills AVIF before JPEG, as in the Watershed section.
   - **A drawing.** `<canvas data-draw="media/name.js">`. The file exports one function that takes the canvas,
     draws a still frame, and returns `{ start, stop }`. See `media/milky-way.js`.
4. Only the first section's picture has `fetchpriority="high"`. Every later one has `loading="lazy"`.

The list of apps, the marks on a phone and the keyboard and wheel handling all come from the sections. Nothing else to edit.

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

After that every push to `main` publishes. A Pages site is public even when the repository is private.

## What it holds to

- The app's picture is the page. The frame adds one ink colour, one typeface (Bricolage Grotesque, SIL Open Font
  License, text in `fonts/`) and a shade along the bottom and in the two top corners.
- Text passes contrast against a pure white picture: 3:1 for the large names, 4.5:1 for the rest.
- Only the app on screen plays. Pause stops everything and is remembered for the visit. With reduced motion set,
  nothing plays or downloads until Play is pressed.
- Without JavaScript every picture, name, sentence and link is still there.
- Moving between apps, the next app rises over the one on screen behind a rough edge (`front.svg`, a ramp to the
  page colour broken up by noise and grain), while the one on screen sinks back at a quarter of the page's speed.
  It is driven by the scroll position, so it follows a wheel or trackpad exactly, both ways, and it only moves layers.
- On a touch screen a swipe moves a whole app at once, like a page, with none of that. The apps scroll inside a
  frame fixed to the screen, so the browser's bars stay put.
- A name in the list goes straight to its app, sliding the two screens past as one piece.
- The next app starts playing as soon as Chrome knows a scroll will land on it, and the apps either side start loading.

## Decided, and why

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
- **The font is not trimmed.** It already holds only Latin letters. Trimming it to the characters the page could use
  saved 9 to 15 KB of 131 KB.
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

## Branch-based Pages deployment

While Pages serves the repository from the root of main, the root entry forwards to
`landing/`. The Play link uses the relative Vite build in `landing/watershed/`.
To refresh it, run `npm ci` then `npm run build -- --base=./` inside `watershed/`.
Replace the previous contents of `landing/watershed/` with that clean dist folder.
Remove this generated copy when switching to the Actions workflow above, which
builds the game for each deployment.

High Water III runs for 36 seconds. Keep the portrait sources ahead of landscape
in the video element and version the posters and videos together. The camera
and checked WebGPU export are documented in [the recording guide](../watershed/film/high-water/webgpu/README.md).
