// Lists the apps, plays the one on screen and pauses the rest, and lets the visitor stop all motion and turn on sound.
// Without this script the page still shows every app's picture, text and link.

const root = document.documentElement;
const panels = [...document.querySelectorAll("main > section")];
const list = document.querySelector("nav ol");
const button = document.getElementById("motion");
const drawings = new Map(); // section -> { start, stop }
const links = new Map(); // section -> its link in the list

let current = panels[0];
// Nothing moves or downloads for a visitor who has asked for less motion or less data, until they press Play.
let moving = !matchMedia("(prefers-reduced-motion: reduce)").matches && !navigator.connection?.saveData && sessionStorage.getItem("motion") !== "off";

for (const panel of panels) {
  panel.tabIndex = -1; // so a jump from the list moves keyboard focus here too
  const link = document.createElement("a");
  link.href = `#${panel.id}`;
  link.appendChild(document.createElement("span")).textContent = panel.querySelector("h2").textContent;
  list.appendChild(document.createElement("li")).append(link);
  links.set(panel, link);

  panel.querySelector("video")?.addEventListener("playing", () => panel.classList.add("live"), { once: true });
  // Films wait for the picture on screen: on a slow connection they share the line, and the picture is the page.
  const still = panel.querySelector("img");
  if (still && !still.complete) for (const type of ["load", "error"]) still.addEventListener(type, () => show(), { once: true });
  const canvas = panel.querySelector("canvas[data-draw]");
  if (canvas) import(new URL(canvas.dataset.draw, document.baseURI).href).then((drawing) => {
    drawings.set(panel, drawing.default(canvas));
    show();
  });
}

function show() {
  root.dataset.motion = moving ? "on" : "off";
  button.setAttribute("aria-label", moving ? "Pause motion" : "Play motion");
  root.dataset.app = current.id; // the frame takes this app's voice (style.css), and a phone's bars its shade
  document.querySelector("meta[name=theme-color]").content = `rgb(${getComputedStyle(current).getPropertyValue("--shade").trim().replace(/ /g, ", ")})`;
  const pictured = current.querySelector("img")?.complete !== false;
  for (const panel of panels) {
    const on = moving && panel === current;
    const video = panel.querySelector("video");
    if (video) on && pictured ? video.play().catch(() => {}) : video.pause();
    on ? drawings.get(panel)?.start() : drawings.get(panel)?.stop();
    // Start loading the apps either side, so moving to one does not wait on the network.
    if (video && moving && pictured && Math.abs(panels.indexOf(panel) - panels.indexOf(current)) === 1) video.preload = "auto";
    links.get(panel).toggleAttribute("aria-current", panel === current);
  }
}

// The app on screen. Chrome says which app a scroll will settle on as soon as it knows (a swipe that
// will carry on, a key, a wheel notch), so the next app is already playing when it arrives.
// Elsewhere, and after every scroll, it is the app nearest the top of the window.
// On a touch screen the apps scroll inside <main> (see style.css), elsewhere the page does, so the position is
// the sum of the two. Scroll events from <main> do not bubble, so they are caught on the way down.
const scrolled = () => scrollY + panels[0].parentElement.scrollTop;
function settle(panel = panels.reduce((a, b) => Math.abs(b.offsetTop - scrolled()) < Math.abs(a.offsetTop - scrolled()) ? b : a)) {
  if (panel === current || !panels.includes(panel)) return;
  current = panel;
  show();
}
for (const type of ["scrollsnapchanging", "scrollsnapchange"]) addEventListener(type, (event) => settle(event.snapTargetBlock), true);
addEventListener("scrollend", () => settle(), true);
addEventListener("scroll", () => { if (!("onscrollsnapchanging" in window)) settle(); }, { passive: true, capture: true });
addEventListener("load", () => settle());

// An app has landed once it fills the window, and stays so until it has left. Its words come in then (style.css).
const landing = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.intersectionRatio >= 0.98) entry.target.classList.add("landed");
    else if (entry.intersectionRatio < 0.02) entry.target.classList.remove("landed");
  }
}, { threshold: [0.02, 0.98] }); // not 0: an app lying just off the window still touches its edge
for (const panel of panels) landing.observe(panel);

// A name in the list goes straight to its app.
list.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link) return;
  event.preventDefault();
  const panel = document.querySelector(link.hash);
  const go = () => {
    panel.scrollIntoView({ behavior: "instant" });
    panel.focus({ preventScroll: true });
    history.replaceState(null, "", link.hash);
  };
  if (panel === current || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
  root.dataset.going = panels.indexOf(panel) > panels.indexOf(current) ? "down" : "up";
  document.startViewTransition(go).finished.finally(() => delete root.dataset.going);
});

// A wheel mouse scrolls a notch at a time, and the browser snaps a short scroll back to where it began.
// When that happens, finish the move the visitor started.
if ("onscrollend" in window) {
  let pushed = 0, from = current, last = 0, finishing = false;
  addEventListener("wheel", (event) => {
    if (event.timeStamp - last > 300) { pushed = 0; from = current; }
    last = event.timeStamp;
    pushed += event.deltaY;
  }, { passive: true });
  addEventListener("scrollend", () => {
    const next = panels[panels.indexOf(from) + Math.sign(pushed)];
    const snappedBack = !finishing && current === from && Math.abs(pushed) >= 80;
    pushed = 0;
    finishing = snappedBack && !!next;
    if (finishing) next.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  });
}

button.hidden = false; // without this script it would do nothing
button.addEventListener("click", () => {
  moving = !moving;
  sessionStorage.setItem("motion", moving ? "on" : "off");
  show();
});

// Sound is off until asked for, every visit. Its code loads then too (sound.js).
const speaker = document.getElementById("sound");
let mixer, loud = false;
function hear(on) {
  loud = on;
  speaker.setAttribute("aria-pressed", on);
  if (!mixer) {
    const context = new AudioContext(); // made in the press itself: Safari keeps one made any later silent
    context.resume();
    mixer = import("./sound.js").then((made) => made.default(context, panels, scrolled));
  }
  mixer.then((set) => set(loud && !document.hidden), () => { mixer = undefined; if (loud) hear(false); });
}
speaker.hidden = !window.AudioContext;
speaker.addEventListener("click", () => hear(!loud));
document.addEventListener("visibilitychange", () => { if (loud) hear(true); }); // quiet while another tab is in front

show();
