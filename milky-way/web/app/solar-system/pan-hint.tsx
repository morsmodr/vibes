import { useEffect, useState, type RefObject } from "react";

const storageKey = "milky-way:pan-hint";

export function PanHint({ surface, mac }: {
  surface: RefObject<HTMLDivElement | null>;
  mac: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const [touch, setTouch] = useState(false);

  useEffect(() => {
    const scene = surface.current;
    if (!scene) return;
    try {
      if (sessionStorage.getItem(storageKey)) return;
    } catch {
      // Storage may be disabled. Still show the hint once per mount.
    }

    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    let timer: number | undefined;
    const stop = () => {
      listeners.abort();
      window.clearTimeout(timer);
    };
    const dismiss = () => {
      stop();
      setVisible(false);
    };
    const show = (isTouch: boolean) => {
      if (timer !== undefined) return;
      setTouch(isTouch);
      setVisible(true);
      timer = window.setTimeout(dismiss, 5000);
      try {
        sessionStorage.setItem(storageKey, "seen");
      } catch {
        // The timer still prevents repeat hints when storage is unavailable.
      }
    };

    // Observe the same bindings as OrbitControls without capturing its pointers.
    let mousePan: PointerEvent | undefined;
    scene.addEventListener("wheel", () => show(false), options);
    scene.addEventListener("pointerdown", (event) => {
      const touch = event.pointerType === "touch";
      show(touch);
      const modified = event.ctrlKey || event.metaKey || event.shiftKey;
      const pan = modified ? event.button === 0 : event.button === 2;
      mousePan = !touch && pan ? event : undefined;
    }, options);
    scene.addEventListener("pointermove", (event) => {
      if (!mousePan || !event.buttons || event.pointerId !== mousePan.pointerId) return;
      if (Math.hypot(event.clientX - mousePan.clientX, event.clientY - mousePan.clientY) > 4) dismiss();
    }, options);

    // A pinch changes finger spacing; a pan moves their midpoint.
    const midpoint = ([a, b]: TouchList) => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];
    let start: number[] | undefined;
    scene.addEventListener("touchstart", ({ touches }) => {
      start = touches.length === 2 ? midpoint(touches) : undefined;
    }, options);
    scene.addEventListener("touchmove", ({ touches }) => {
      if (!start || touches.length !== 2) return;
      const [x, y] = midpoint(touches);
      if (Math.hypot(x - start[0], y - start[1]) > 4) dismiss();
    }, options);
    return stop;
  }, [surface]);

  return (
    <div
      role="status"
      aria-hidden={!visible}
      className={`pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap
        rounded-full border border-white/15 bg-gray-950/85 px-4 py-2 text-sm shadow-lg backdrop-blur-sm
        motion-safe:transition-opacity motion-safe:duration-200 ${visible ? "opacity-100" : "opacity-0"}`}
    >
      {touch ? "Drag with two fingers to pan" : (
        <>
          Hold <kbd className="mx-1 rounded border border-sky-200/30 bg-sky-200/10 px-1.5 py-0.5 font-sans text-xs font-semibold text-sky-100">
            {mac ? "⌘ Cmd" : "Ctrl"}
          </kbd> and drag to pan
        </>
      )}
    </div>
  );
}
