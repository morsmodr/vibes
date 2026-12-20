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
       without AV1, near 5 MB) and `name.jpg`;
     - `name.mp4`, H.264 at 1600 × 900, for any browser that plays neither;
     - tall, 720 × 1280: `name-tall.mp4` (H.264, near 1.5 MB) and `name-tall.jpg`.

     List the sources tall first, then AV1, HEVC and H.264, as in the Watershed section.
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
- Apps are peers, so they slide past as one piece. A name in the list goes straight to its app, with the same slide.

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
- **The wheel.** One notch of a mouse wheel is shorter than half a screen, so the browser snaps it back.
  The script finishes the move instead.
