import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

import type { PlanetarySystem } from "../astronomy/system";
import { SPEEDS, type CameraView } from "./simulation";

const compactQuery = "(max-width: 959px), (max-height: 599px), (pointer: coarse)";

function subscribe(notify: () => void) {
  const query = window.matchMedia(compactQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function useCompactControls() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(compactQuery).matches, () => false);
}

export type Panel = "body" | "camera" | "info";

type CompactProps = {
  system: PlanetarySystem;
  breadcrumb: ReactNode;
  view: CameraView;
  select: (id: string, mode?: CameraView["mode"]) => void;
  panel: Panel | null;
  setPanel: (panel: Panel | null) => void;
  details: ReactNode;
  camera: ReactNode;
  info: ReactNode;
  hint: ReactNode;
  date: string;
  paused: boolean;
  togglePlayback: () => void;
  speed: number;
  setSpeed: (speed: number) => void;
  today: () => void;
};

const iconButton = "grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/15 aria-expanded:bg-sky-200 aria-expanded:text-gray-950";
const glass = "border border-white/15 bg-gray-950/95 shadow-xl backdrop-blur-md";

export function CompactControls({
  system, breadcrumb, view, select, panel, setPanel, details, camera, info, hint,
  date, paused, togglePlayback, speed, setSpeed, today,
}: CompactProps) {
  const selected = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const toggle = (next: Panel) => setPanel(panel === next ? null : next);
  const bodies = [{ id: "host", name: system.host.name }, ...system.planets];

  useEffect(() => {
    const button = selected.current;
    if (!button) return;
    // Rotation and the wider “Following” label can both clip an active button.
    const observer = new ResizeObserver(() => {
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(button);
    if (button.parentElement) observer.observe(button.parentElement);
    return () => observer.disconnect();
  }, [view.selectedId]);

  useEffect(() => {
    if (!panel) return;
    const trigger = document.activeElement;
    close.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPanel(null);
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (trigger instanceof HTMLElement && document.activeElement === document.body) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [panel, setPanel]);

  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-between
      pt-[calc(env(safe-area-inset-top)+6px)] pr-[calc(env(safe-area-inset-right)+10px)]
      pb-[calc(env(safe-area-inset-bottom)+8px)] pl-[calc(env(safe-area-inset-left)+10px)]">
      <header className="flex shrink-0 items-center justify-between gap-1 bg-linear-to-b from-black to-black/60">
        <div className="pointer-events-auto min-w-0 pl-1">
          <p className="truncate text-xs tracking-wide text-gray-400">{breadcrumb}</p>
          <h1 className="text-base font-semibold tracking-tight sm:text-lg">{system.name}</h1>
        </div>
        <div className="pointer-events-auto flex shrink-0 gap-1.5">
          <button type="button" aria-label="About this view and data sources" aria-expanded={panel === "info"}
            className={iconButton} onClick={() => toggle("info")}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.2" />
            </svg>
          </button>
          <button type="button" aria-label="Camera controls" aria-expanded={panel === "camera"}
            className={iconButton} onClick={() => toggle("camera")}>
            <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9.5" /><path d="m17 7-3 7-7 3 3-7z" />
            </svg>
          </button>
          <button type="button" aria-label="Return to the Sun" title="Return to the Sun"
            className="grid size-11 place-items-center rounded-full bg-amber-200 text-gray-950 hover:bg-amber-100"
            onClick={() => select("host", "home")}>
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="12" cy="12" r="5" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
            </svg>
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-col items-center gap-2 pt-1">
        {panel ? (
          <section key={panel} aria-label={panel === "body" ? "Body details" : panel === "info" ? "About this view" : "Camera controls"}
            className={`pointer-events-auto relative w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl p-4 text-sm
              landscape:min-[600px]:w-[min(20rem,45%)] landscape:min-[600px]:self-end ${panel === "body" ? "pb-1" : ""} ${glass}`}>
            <button ref={close} type="button" aria-label="Close panel" onClick={() => setPanel(null)}
              className="absolute top-1 right-1 grid size-11 place-items-center rounded-full text-gray-300 hover:bg-white/10">
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                <path d="m5 5 10 10M5 15 15 5" />
              </svg>
            </button>
            {panel === "body" ? details : panel === "camera" ? (
              <>
                <h2 className="mb-3 text-base font-semibold">Camera controls</h2>
                <div className="flex flex-wrap gap-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:text-sm">{camera}</div>
                <p className="mt-3 text-gray-300">Hold the arrows to roll. Level aligns the orbits horizontally.</p>
                <p className="mt-2 text-gray-300 pointer-fine:hidden">Drag to orbit · Two fingers to pan · Pinch to zoom</p>
                <p className="mt-2 text-gray-300 pointer-coarse:hidden">Drag to look · Alt + drag to orbit · Right-drag to pan · Scroll to zoom</p>
              </>
            ) : (
              <>
                <h2 className="mb-3 text-base font-semibold">About this view</h2>
                <div className="space-y-3 text-gray-300 [&_span]:block [&_a]:py-1">{info}</div>
              </>
            )}
          </section>
        ) : hint}

        <footer className={`pointer-events-auto flex w-full max-w-4xl shrink-0 flex-col rounded-2xl p-1 text-sm min-[600px]:flex-row ${glass}`}>
          <nav aria-label="Bodies" className="flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain scroll-pr-5 pr-5 [scrollbar-width:none] [mask-image:linear-gradient(to_left,transparent,black_20px)]">
            {bodies.map(({ id, name }) => {
              const active = id === view.selectedId;
              return (
                <button key={id} ref={active ? selected : null} type="button" aria-pressed={active}
                  aria-expanded={active && panel === "body"}
                  onClick={() => active ? toggle("body") : select(id)}
                  className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-3 font-medium hover:bg-white/10 aria-pressed:bg-sky-200 aria-pressed:text-gray-950">
                  {active && view.mode === "follow" && "Following "}{name}
                  {active && (
                    <svg aria-hidden="true" className={panel === "body" ? "rotate-180" : ""} width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d="m3 9 4-4 4 4" />
                    </svg>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="flex shrink-0 items-center justify-between border-white/10 max-[600px]:mt-1 max-[600px]:border-t min-[600px]:ml-1 min-[600px]:border-l min-[600px]:gap-2">
            <button type="button" aria-label={paused ? "Play" : "Pause"} onClick={togglePlayback}
              className="grid size-11 place-items-center rounded-full hover:bg-white/10">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                <path d={paused ? "M6 3v18l15-9z" : "M5 4h5v16H5zM14 4h5v16h-5z"} />
              </svg>
            </button>
            <span className="whitespace-nowrap tabular-nums max-[360px]:text-xs">{date}</span>
            <select aria-label="Speed of time" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}
              className="min-h-11 rounded-xl bg-transparent px-1 text-base text-sky-200 scheme-dark hover:bg-white/10">
              {SPEEDS.map((item) => <option key={item.label} value={item.daysPerSecond}>{item.label}</option>)}
            </select>
            <button type="button" onClick={today} className="min-h-11 rounded-xl px-2 font-medium text-sky-200 hover:bg-white/10">Today</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
